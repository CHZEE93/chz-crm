"""FIX-sales-manager-perm: 오너 시드 절차를 그대로 거친 역할별 사용자가 자기 메뉴의 목록을 불러오는가.

교차 권한 스위트(`world`)는 기업을 `provision_company`로 만들고 역할을 `iam.assign_roles`로 붙인다 — 오너가 쓰는
명령 경로(`seed_admin`이 새 기업을 만들고 → `seed_dev_users`가 역할별 사용자를 붙임, `provisioning`은 실행할 수도 안 할
수도 있음)를 거치지 않는다. 이 파일은 그 경로를 명령 함수 그대로 실행한다(CLI `main()`이 부르는 함수와 같은 함수).

- 세 순서: provisioning 없음 / seed_admin 직후(ci.sh live 순서) / seed_dev_users 뒤(이미 만든 DB에 나중에 실행).
- 역할마다: 로그인 → `/auth/me` 역할·권한이 권한표(`ROLE_GRANTS`)와 같다 → 목록 API 5종이 권한표대로 200 / 403.
- 메뉴 목록(ui-sitemap §2.3 역할별 메뉴)은 표에서 계산하지 않고 고정 기대값으로도 확인한다(표 자체가 틀어져도 잡는다).
- provisioning을 실행한 경우: 목록 화면의 필터가 부르는 조회(단계·코드값·구성원)도 200.
  실행하지 않으면 기업에 파이프라인·코드셋이 없어 이 조회들이 실패한다(500·404) — 목록 자체는 된다. 알려진 상태라
  여기서 기대값으로 고정하지 않는다(backend/README "이미 있는 기업에 시드").
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.application import seed_admin as admin_seed
from chz_crm.modules.iam.application import seed_dev_users as dev_seed
from chz_crm.provisioning import seed_company
from chz_crm.shared.model import new_id
from tests.conftest import T0
from tests.rbac.conftest import login_client
from tests.rbac.world import World, unique_email

ME = "/api/v1/auth/me"
Role = iam.RoleCode

#: 목록 API → 그 목록의 조회 권한 (api-conventions §3.2)
LISTS: dict[str, str] = {
    "/api/v1/leads": "lead.read",
    "/api/v1/opportunities": "opportunity.read",
    "/api/v1/accounts": "account.read",
    "/api/v1/contacts": "contact.read",
    "/api/v1/products": "catalog.read",
}

#: 역할별 메뉴의 목록 화면(ui-sitemap §2.3). 권한표와 별개로 고정한다.
MENU_LISTS: dict[Role, tuple[str, ...]] = {
    Role.SALES_REP: tuple(LISTS),
    Role.SALES_MANAGER: tuple(LISTS),
    Role.ADMIN: ("/api/v1/accounts", "/api/v1/contacts", "/api/v1/products"),
    Role.INTEGRATION_OPERATOR: ("/api/v1/products",),
}

#: 화면이 목록과 함께 부르는 조회(필터 선택지·단계). provisioning이 기준 정보를 넣은 뒤에만 기대한다.
SCREEN_LOOKUPS: tuple[str, ...] = (
    "/api/v1/pipeline-stages",
    "/api/v1/lookups/assignable-members",
    "/api/v1/lookups/code-sets/LEAD_SOURCE/values",
    "/api/v1/lookups/code-sets/ACCOUNT_CLASS/values",
)


def _me_permissions(role: Role) -> list[dict[str, str]]:
    return sorted(
        (
            {
                "permission": g.permission,
                "scope": g.scope.value,
                "accessLevel": g.access_level.value,
            }
            for g in iam.ROLE_GRANTS[role]
        ),
        key=lambda d: (d["permission"], d["scope"], d["accessLevel"]),
    )


def _run_owner_seed_procedure(test_db_url: URL, provisioning: str) -> dict[Role, tuple[str, str]]:
    """빈 기업에서 오너 절차를 실행한다: seed_admin(새 기업) → [provisioning] → seed_dev_users.

    seed_dev_users는 오너처럼 관리자 이메일로 기업을 찾는다. 역할 → (이메일, 비밀번호).
    접속은 CLI와 같은 부트스트랩 관리자(마이그레이션 접속).
    """
    tag = new_id().hex[-12:]
    admin_email = unique_email(f"seedpath-admin-{tag}")
    admin_password = new_id().hex
    dev_password = new_id().hex
    dev = dev_seed.DevUserSettings(
        dev_password=dev_password,
        admin_email=admin_email,
        sales_rep_email=unique_email(f"seedpath-rep-{tag}"),
        sales_manager_email=unique_email(f"seedpath-mgr-{tag}"),
        integration_operator_email=unique_email(f"seedpath-ops-{tag}"),
    )
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    try:
        with engine.begin() as conn:
            user_id = admin_seed.seed_admin(
                conn,
                admin_seed.SeedAdminSettings(
                    admin_email=admin_email,
                    admin_password=admin_password,
                    company_name=f"시드 경로 가상기업 {tag}",
                ),
                now=T0,
            )
        assert user_id is not None
        with engine.connect() as conn:
            company_id = conn.exec_driver_sql(
                "SELECT company_id FROM company_membership WHERE user_id = %(u)s", {"u": user_id}
            ).scalar_one()
        if provisioning == "before":
            with engine.begin() as conn:
                seed_company(conn, company_id=company_id, now=T0)
        with engine.begin() as conn:
            assert len(dev_seed.seed_dev_users(conn, dev, env="dev", now=T0)) == 3
        if provisioning == "after":
            with engine.begin() as conn:
                seed_company(conn, company_id=company_id, now=T0)
    finally:
        engine.dispose()
    return {
        Role.ADMIN: (admin_email, admin_password),
        Role.SALES_REP: (dev.sales_rep_email, dev_password),
        Role.SALES_MANAGER: (dev.sales_manager_email, dev_password),
        Role.INTEGRATION_OPERATOR: (dev.integration_operator_email, dev_password),
    }


def _get(client: TestClient, path: str) -> tuple[int, Any]:
    res = client.get(path)
    return res.status_code, res.json()


@pytest.mark.parametrize("provisioning", ["none", "before", "after"])
def test_seeded_roles_load_their_menu_lists(
    world: World, test_db_url: URL, provisioning: str
) -> None:
    users = _run_owner_seed_procedure(test_db_url, provisioning)
    for role, (email, password) in users.items():
        client, _ = login_client(world.app, email, password)
        me = client.get(ME).json()
        assert me["roles"] == [role.value], (provisioning, role)
        got = sorted(
            me["permissions"], key=lambda d: (d["permission"], d["scope"], d["accessLevel"])
        )
        assert got == _me_permissions(role), (provisioning, role)
        granted = {g.permission for g in iam.ROLE_GRANTS[role]}

        for path in MENU_LISTS[role]:
            status, body = _get(client, path)
            assert status == 200, (provisioning, role, path, body)
            assert body["items"] == [] and body["total"] == 0, (provisioning, role, path)

        for path, permission in LISTS.items():
            status, body = _get(client, path)
            if permission in granted:
                assert status == 200, (provisioning, role, path, body)
            else:
                assert (status, body["code"]) == (403, "FORBIDDEN"), (provisioning, role, path)

        if provisioning != "none":
            for path in SCREEN_LOOKUPS:
                status, body = _get(client, path)
                assert status == 200 and body["items"], (provisioning, role, path, body)
