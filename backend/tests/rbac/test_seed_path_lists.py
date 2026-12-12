"""FIX-sales-manager-perm: README 시드 절차를 그대로 실행한 기업에서 역할별 사용자가 자기 메뉴를 쓸 수 있는가.

교차 권한 스위트(`world`)는 기업을 `provision_company`로 만들고 역할을 `iam.assign_roles`로 붙인다. 오너가 쓰는 명령
경로(옛 `seed_admin` → `seed_dev_users`, provisioning 없이)는 거치지 않아 "기업은 있는데 코드셋·파이프라인이 없는"
상태를 한 번도 만들지 않았다. 이 파일은 README 절차를 명령 진입점(`chz_crm.provisioning.main`) 그대로 실행한다.

README 절차(빈 DB, migrate 뒤):
    python -m chz_crm.provisioning admin       (CRM_SEED_ADMIN_EMAIL·CRM_SEED_ADMIN_PASSWORD)
    python -m chz_crm.provisioning dev-users   (CRM_SEED_ADMIN_EMAIL·CRM_SEED_DEV_PASSWORD)

역할마다: 로그인 → `/auth/me` 권한 = 권한표(`ROLE_GRANTS`) → 목록 5종이 권한표대로 200 / 403, 메뉴 목록(ui-sitemap
§2.3, 고정 기대값)은 200 → 화면이 함께 부르는 조회(/lookups 4종 + /pipeline-stages)는 200이고 비어 있지 않음.
"""

from __future__ import annotations

from os import environ
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm import provisioning
from chz_crm.devtools.migrations_check import admin_url
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.application import seed_admin as admin_seed
from chz_crm.shared.model import new_id
from tests.conftest import T0, create_companies
from tests.rbac.conftest import login_client
from tests.rbac.world import World, unique_email

ME = "/api/v1/auth/me"
Role = iam.RoleCode
THROTTLE_KEY = "test-only-login-throttle-key-0123456789abcdef"

#: 목록 API → 그 목록의 조회 권한 (api-conventions §3.2)
LISTS: dict[str, str] = {
    "/api/v1/leads": "lead.read",
    "/api/v1/opportunities": "opportunity.read",
    "/api/v1/accounts": "account.read",
    "/api/v1/contacts": "contact.read",
    "/api/v1/products": "catalog.read",
    "/api/v1/quotations": "quotation.read",  # V6 견적 목록 (영업 역할 메뉴)
    "/api/v1/integration/requests": "integration.read",  # V7 연동 요청 목록 (연동 운영자 메뉴)
}
#: 영업 역할 메뉴의 목록(연동 요청 제외)
SALES_LISTS = tuple(p for p, perm in LISTS.items() if not perm.startswith("integration."))

#: 역할별 메뉴의 목록 화면(ui-sitemap §2.3). 권한표와 별개로 고정한다(표 자체가 틀어져도 잡는다).
MENU_LISTS: dict[Role, tuple[str, ...]] = {
    Role.SALES_REP: SALES_LISTS,
    Role.SALES_MANAGER: SALES_LISTS,
    Role.ADMIN: ("/api/v1/accounts", "/api/v1/contacts", "/api/v1/products"),
    Role.INTEGRATION_OPERATOR: ("/api/v1/products", "/api/v1/integration/requests"),
}

#: 입력 폼·필터가 쓰는 코드셋(비어 있으면 화면 선택지가 없다)
CODE_SETS = ("ACCOUNT_CLASS", "LEAD_SOURCE", "DISQUALIFY_REASON", "LOSS_REASON")

#: 모든 역할이 읽는 조회(인증만 라우트) — 비어 있지 않아야 한다
LOOKUPS: tuple[str, ...] = (
    "/api/v1/pipeline-stages",
    "/api/v1/lookups/assignable-members",
    "/api/v1/lookups/units-of-measure",
    "/api/v1/lookups/tax-rates",
    *(f"/api/v1/lookups/code-sets/{code_set}/values" for code_set in CODE_SETS),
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


def _command_env(monkeypatch: pytest.MonkeyPatch, test_db_url: URL, **extra: str) -> None:
    """`docker compose run migrate`가 주는 환경: 마이그레이션 접속(부트스트랩 관리자) + 시드 변수."""
    for key in list(environ):
        if key.startswith("CRM_SEED_"):
            monkeypatch.delenv(key)
    monkeypatch.setenv("CRM_DB_HOST", str(test_db_url.host))
    monkeypatch.setenv("CRM_DB_PORT", str(test_db_url.port))
    monkeypatch.setenv("CRM_DB_NAME", str(test_db_url.database))
    monkeypatch.setenv("CRM_DB_USER", environ["CRM_TEST_DB_ADMIN_USER"])
    monkeypatch.setenv("CRM_DB_PASSWORD", environ["CRM_TEST_DB_ADMIN_PASSWORD"])
    monkeypatch.setenv("CRM_DB_MIGRATION_USER", environ["CRM_TEST_DB_ADMIN_USER"])
    monkeypatch.setenv("CRM_DB_MIGRATION_PASSWORD", environ["CRM_TEST_DB_ADMIN_PASSWORD"])
    monkeypatch.setenv("CRM_LOGIN_THROTTLE_KEY", THROTTLE_KEY)
    for key, value in extra.items():
        monkeypatch.setenv(key, value)


def _readme_procedure(
    monkeypatch: pytest.MonkeyPatch, test_db_url: URL, *, company_id: UUID | None = None
) -> dict[Role, tuple[str, str]]:
    """README 절차를 명령 진입점으로 실행한다. 역할 → (이메일, 비밀번호)."""
    tag = new_id().hex[-12:]
    admin_email = unique_email(f"readme-admin-{tag}")
    admin_password = new_id().hex
    dev_password = new_id().hex
    dev_emails = {
        Role.SALES_REP: unique_email(f"readme-rep-{tag}"),
        Role.SALES_MANAGER: unique_email(f"readme-mgr-{tag}"),
        Role.INTEGRATION_OPERATOR: unique_email(f"readme-ops-{tag}"),
    }
    common = {"CRM_SEED_ADMIN_EMAIL": admin_email}
    if company_id is not None:
        common["CRM_SEED_COMPANY_ID"] = str(company_id)
    _command_env(
        monkeypatch,
        test_db_url,
        **common,
        CRM_SEED_ADMIN_PASSWORD=admin_password,
        CRM_SEED_COMPANY_NAME=f"README 절차 가상기업 {tag}",
    )
    assert provisioning.main(["admin"]) == 0
    _command_env(
        monkeypatch,
        test_db_url,
        **common,
        CRM_SEED_DEV_PASSWORD=dev_password,
        CRM_SEED_SALES_REP_EMAIL=dev_emails[Role.SALES_REP],
        CRM_SEED_SALES_MANAGER_EMAIL=dev_emails[Role.SALES_MANAGER],
        CRM_SEED_INTEGRATION_OPERATOR_EMAIL=dev_emails[Role.INTEGRATION_OPERATOR],
    )
    assert provisioning.main(["dev-users"]) == 0
    return {
        Role.ADMIN: (admin_email, admin_password),
        **{role: (email, dev_password) for role, email in dev_emails.items()},
    }


def _get(client: TestClient, path: str) -> tuple[int, Any]:
    res = client.get(path)
    return res.status_code, res.json()


def _assert_roles_can_use_their_menus(world: World, users: dict[Role, tuple[str, str]]) -> None:
    for role, (email, password) in users.items():
        client, _ = login_client(world.app, email, password)
        me = client.get(ME).json()
        assert me["roles"] == [role.value], role
        got = sorted(
            me["permissions"], key=lambda d: (d["permission"], d["scope"], d["accessLevel"])
        )
        assert got == _me_permissions(role), role
        assert me["stages"], role  # /auth/me 단계 목록(파이프라인)
        granted = {g.permission for g in iam.ROLE_GRANTS[role]}

        for path in MENU_LISTS[role]:
            status, body = _get(client, path)
            assert status == 200, (role, path, body)
        for path, permission in LISTS.items():
            status, body = _get(client, path)
            if permission in granted:
                assert status == 200, (role, path, body)
            else:
                assert (status, body["code"]) == (403, "FORBIDDEN"), (role, path)
        for path in LOOKUPS:
            status, body = _get(client, path)
            assert status == 200 and body["items"], (role, path, body)


def test_readme_procedure_new_company(
    world: World, test_db_url: URL, monkeypatch: pytest.MonkeyPatch
) -> None:
    """빈 상태에서 README 절차(admin → dev-users) — 새 기업."""
    _assert_roles_can_use_their_menus(world, _readme_procedure(monkeypatch, test_db_url))


def test_readme_procedure_into_bare_existing_company(
    world: World, test_db_url: URL, monkeypatch: pytest.MonkeyPatch, owner_engine: Engine
) -> None:
    """기업 행만 있는(기준 정보·역할 없는) 기업에 붙여도 명령이 빠진 것을 채운다(`CRM_SEED_COMPANY_ID`)."""
    (company,) = create_companies(owner_engine, "기준 정보 없는 가상기업")
    users = _readme_procedure(monkeypatch, test_db_url, company_id=company)
    _assert_roles_can_use_their_menus(world, users)


def test_existing_half_seeded_company_is_filled_by_rerun(
    world: World, test_db_url: URL, monkeypatch: pytest.MonkeyPatch, owner_engine: Engine
) -> None:
    """수정 전 명령으로 만든 기업(오너의 지금 DB: 기업·사용자·역할은 있고 코드셋·파이프라인은 없음)을 시드 명령
    재실행이 채운다. 재실행은 멱등(두 번 돌려도 요약이 같다)."""
    (company,) = create_companies(owner_engine, "옛 시드 경로 가상기업")
    email = unique_email("legacy-admin")
    password = new_id().hex
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    try:
        with (
            engine.begin() as conn
        ):  # 옛 seed_admin: 기업에 역할만 시드하고 기준 정보는 넣지 않았다
            assert admin_seed.seed_admin(
                conn,
                admin_seed.SeedAdminSettings(
                    admin_email=email,
                    admin_password=password,
                    company_id=company,
                ),
                now=T0,
                prepare_company=lambda conn, *, company_id, name, now: company_id or company,
            )
        with engine.connect() as conn:
            stages = conn.execute(
                text("SELECT count(*) FROM pipeline_stage WHERE company_id = :c"), {"c": company}
            ).scalar_one()
        assert stages == 0  # 오너 DB와 같은 반쪽 상태

        # 오너용 복구: 같은 명령을 다시 돌리면(관리자는 그대로) 그 기업이 채워진다. 두 번 돌려도 같다.
        _command_env(
            monkeypatch,
            test_db_url,
            CRM_SEED_ADMIN_EMAIL=email,
            CRM_SEED_ADMIN_PASSWORD="ignored-on-rerun-123",
        )
        assert provisioning.main(["admin"]) == 0
        with engine.begin() as conn:
            first = provisioning.company_summary(conn, company)
        assert provisioning.main(["admin"]) == 0
        with engine.begin() as conn:
            assert provisioning.company_summary(conn, company) == first
    finally:
        engine.dispose()
    assert all(first[key] > 0 for key in provisioning.REQUIRED_SUMMARY_KEYS), first
    client, _ = login_client(world.app, email, password)  # 비밀번호는 바뀌지 않았다
    for path in LOOKUPS:
        status, body = _get(client, path)
        assert status == 200 and body["items"], (path, body)
