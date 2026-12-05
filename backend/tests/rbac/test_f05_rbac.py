"""F-05 인수 조건 1·2·5·6(F-04 연결)·7: 권한표·시드·TEAM 거부·`/auth/me`·요청 시 조회·스코프 함수·선언 검사."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

import pytest
from fastapi import APIRouter, Depends, FastAPI
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import DBAPIError, IntegrityError, ProgrammingError
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url
from chz_crm.main import AUTHENTICATED_ROUTES, DOC_ROUTES, public_routes
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.application import seed_admin as seed_module
from chz_crm.provisioning import ROLE_SEEDERS, prepare_company, provision_company, seed_company
from chz_crm.shared.db_roles import APP_ROLE
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext, set_db_company_context
from tests.conftest import T0, role_url
from tests.rbac import sample
from tests.rbac.conftest import login_client, new_client
from tests.rbac.world import World, unique_email

ME = "/api/v1/auth/me"
SALES_RECORDS = ("lead.", "opportunity.", "activity.", "task.", "quotation.", "report.")


def _me_permissions(grants: tuple[iam.Grant, ...]) -> list[dict[str, str]]:
    return sorted(
        (
            {
                "permission": g.permission,
                "scope": g.scope.value,
                "accessLevel": g.access_level.value,
            }
            for g in grants
        ),
        key=lambda d: (d["permission"], d["scope"], d["accessLevel"]),
    )


# ---------------------------------------------------------------- 1. 권한표 한 곳 (api-conventions §3.2)


def test_role_table_is_in_one_place_and_follows_the_catalog() -> None:
    assert set(iam.ROLE_GRANTS) == set(iam.RoleCode)
    for role, grants in iam.ROLE_GRANTS.items():
        assert grants, role
        for g in grants:
            assert g.permission in iam.PERMISSIONS
            assert g.scope in iam.SUPPORTED_SCOPES, (role, g)  # TEAM 없음
    by = {
        r: {(g.permission, g.scope, g.access_level) for g in gs}
        for r, gs in iam.ROLE_GRANTS.items()
    }
    own, company = iam.Scope.OWN, iam.Scope.COMPANY
    full, summary = iam.AccessLevel.FULL, iam.AccessLevel.SUMMARY
    # 영업 담당자 O + S (D-11 A-1안), 연동 운영자 S
    assert {(p, s, a) for p, s, a in by[iam.RoleCode.SALES_REP] if p == "account.read"} == {
        ("account.read", own, full),
        ("account.read", company, summary),
    }
    assert {
        (p, s, a) for p, s, a in by[iam.RoleCode.INTEGRATION_OPERATOR] if p.startswith("account.")
    } == {("account.read", company, summary)}
    # 영업 관리자는 모두 COMPANY 전체
    assert all(s is company and a is full for _, s, a in by[iam.RoleCode.SALES_MANAGER])
    # 이관·승인·재개는 영업 관리자만
    for perm in (
        "account.transfer",
        "quotation.approve",
        "lead.reopen",
        "opportunity.reopen",
        "task.reassign",
    ):
        holders = {r for r, gs in by.items() if any(p == perm for p, _, _ in gs)}
        assert holders == {iam.RoleCode.SALES_MANAGER}, perm
    # 연동 권한은 연동 운영자만
    for perm in ("integration.read", "integration.retry", "integration.mapping.manage"):
        holders = {r for r, gs in by.items() if any(p == perm for p, _, _ in gs)}
        assert holders == {iam.RoleCode.INTEGRATION_OPERATOR}, perm
    # catalog.read는 모든 역할, catalog.manage는 운영 관리자만
    assert all(("catalog.read", company, full) in gs for gs in by.values())
    assert {r for r, gs in by.items() if any(p == "catalog.manage" for p, _, _ in gs)} == {
        iam.RoleCode.ADMIN
    }


def test_admin_sees_no_quotation_evidence_or_sales_records_without_a_sales_role() -> None:
    """조건 7: 운영 관리자는 견적 본문·수락 증빙·영업 거래를 영업 역할을 따로 받았을 때만 본다."""
    admin = {g.permission for g in iam.ROLE_GRANTS[iam.RoleCode.ADMIN]}
    assert not {p for p in admin if p.startswith(SALES_RECORDS)}
    assert "quotation.read" not in admin and "quotation.evidence.read" not in admin
    both = {g.permission for g in iam.grants_of_roles((iam.RoleCode.ADMIN, iam.RoleCode.SALES_REP))}
    assert {"quotation.read", "quotation.evidence.read", "opportunity.read"} <= both


def test_unknown_permission_is_rejected_at_declaration() -> None:
    with pytest.raises(iam.UnknownPermission):
        iam.Permission("account.raed")


# ---------------------------------------------------------------- 1. TEAM 거부 (P1)


def test_team_scope_is_rejected_in_code() -> None:
    with pytest.raises(iam.ScopeNotSupported):
        iam.parse_scope("TEAM")
    with pytest.raises(iam.ScopeNotSupported):
        iam.Authorization(
            company_id=new_id(),
            user_id=new_id(),
            grants=(iam.Grant("account.read", iam.Scope.TEAM),),
        )
    with pytest.raises(iam.ScopeNotSupported):
        iam.parse_scope("DEPARTMENT")


def test_team_scope_is_rejected_by_the_database(world: World, owner_engine: Engine) -> None:
    company = world.companies["A"]
    with (
        pytest.raises(IntegrityError, match="ck_role_permission_scope"),
        owner_engine.begin() as conn,
    ):
        set_db_company_context(conn, company)
        role_id = conn.execute(text("SELECT id FROM role WHERE code = 'SALES_REP'")).scalar_one()
        conn.execute(
            text(
                "INSERT INTO role_permission (id, company_id, created_at, updated_at, created_by, "
                "updated_by, role_id, permission, scope, access_level) VALUES (:id, :c, :t, :t, :u, :u, "
                ":r, 'account.read', 'TEAM', 'FULL')"
            ),
            {"id": new_id(), "c": company, "t": T0, "u": world.system_user_id, "r": role_id},
        )


# ---------------------------------------------------------------- 1. 시드 (기업 생성 시)


def _role_rows(owner_engine: Engine, company_id: UUID) -> list[tuple[Any, ...]]:
    with owner_engine.begin() as conn:
        set_db_company_context(conn, company_id)
        return [
            tuple(r)
            for r in conn.execute(
                text(
                    "SELECT r.id, r.code, r.name, r.is_system, p.id, p.permission, p.scope, p.access_level "
                    "FROM role r LEFT JOIN role_permission p ON p.role_id = r.id "
                    "ORDER BY r.code, p.permission, p.scope"
                )
            )
        ]


def test_company_provisioning_seeds_four_roles_and_the_table(owner_engine: Engine) -> None:
    assert iam.role_seeder in ROLE_SEEDERS
    with owner_engine.begin() as conn:
        company = provision_company(conn, name="F05 시드 가상기업", now=T0)
    rows = _role_rows(owner_engine, company)
    assert {r[1] for r in rows} == {c.value for c in iam.RoleCode}
    got = {
        (code, perm, scope, level)
        for _, code, _, is_system, _, perm, scope, level in rows
        if is_system
    }
    want = {
        (role.value, g.permission, g.scope.value, g.access_level.value)
        for role, grants in iam.ROLE_GRANTS.items()
        for g in grants
    }
    assert got == want
    # 멱등: 다시 돌려도 같은 행(같은 id)
    with owner_engine.begin() as conn:
        seed_company(conn, company_id=company, now=T0)
    assert _role_rows(owner_engine, company) == rows


def test_roles_are_company_scoped_and_read_only_for_runtime(world: World, test_db_url: URL) -> None:
    engine = create_engine(role_url(test_db_url, APP_ROLE), poolclass=NullPool)
    try:
        with engine.begin() as conn:
            set_db_company_context(conn, world.companies["A"])
            ids = set(conn.execute(text("SELECT DISTINCT company_id FROM role")).scalars())
            assert ids == {world.companies["A"]}  # RLS: 다른 기업 역할은 보이지 않는다
        for stmt in (
            "UPDATE role_permission SET scope = 'COMPANY'",
            "INSERT INTO role (id, company_id, created_at, updated_at, created_by, updated_by, code, "
            "name, is_system) VALUES (gen_random_uuid(), :c, now(), now(), :u, :u, 'X', 'X', false)",
            "DELETE FROM role_permission",
        ):
            with pytest.raises(ProgrammingError, match="permission denied"), engine.begin() as conn:
                set_db_company_context(conn, world.companies["A"])
                conn.execute(text(stmt), {"c": world.companies["A"], "u": world.system_user_id})
    finally:
        engine.dispose()


# ---------------------------------------------------------------- 6. F-04 연결: /auth/me·최초 관리자·역할 변경


def test_me_returns_roles_permissions_scope_and_access_level_from_the_database(
    world: World,
) -> None:
    for member in world.members:
        body = member.client.get(ME).json()
        assert body["roles"] == [r.value for r in member.roles], member.label
        got = sorted(
            body["permissions"], key=lambda d: (d["permission"], d["scope"], d["accessLevel"])
        )
        assert got == _me_permissions(iam.grants_of_roles(member.roles)), member.label


def test_seed_admin_gets_admin_role(world: World, test_db_url: URL) -> None:
    email = unique_email("seed-admin")
    password = new_id().hex  # 실행마다 새 값(가상)
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    try:
        with engine.begin() as conn:
            user_id = seed_module.seed_admin(
                conn,
                seed_module.SeedAdminSettings(
                    admin_email=email, admin_password=password, company_name="F05 시드 관리자 기업"
                ),
                now=T0,
                prepare_company=prepare_company,
            )
    finally:
        engine.dispose()
    assert user_id is not None
    client, _ = login_client(world.app, email, password)
    body = client.get(ME).json()
    assert body["roles"] == ["ADMIN"]
    assert {p["permission"] for p in body["permissions"]} == {
        g.permission for g in iam.ROLE_GRANTS[iam.RoleCode.ADMIN]
    }


def test_permissions_are_read_per_request_not_copied_into_the_session(
    world: World, owner_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]]
) -> None:
    user_id, email = fresh_member("A", (iam.RoleCode.SALES_REP,))
    client, _ = login_client(world.app, email)
    assert client.get(sample.PREFIX).status_code == 200
    # 역할 행을 DB에서 직접 지운다(세션 무효화 없이) → 같은 세션의 다음 요청이 바로 403
    with owner_engine.begin() as conn:
        set_db_company_context(conn, world.companies["A"])
        conn.execute(
            text(
                "DELETE FROM membership_role WHERE membership_id = (SELECT id FROM company_membership "
                "WHERE company_id = :c AND user_id = :u)"
            ),
            {"c": world.companies["A"], "u": user_id},
        )
    assert client.get(ME).status_code == 200  # 세션은 그대로 유효
    res = client.get(sample.PREFIX)
    assert res.status_code == 403 and res.json()["code"] == "FORBIDDEN"
    assert client.get(ME).json()["roles"] == []


def test_role_change_revokes_sessions_of_that_membership(
    world: World, admin_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]]
) -> None:
    user_id, email = fresh_member("A", (iam.RoleCode.SALES_REP,))
    client, _ = login_client(world.app, email)
    other, _ = login_client(world.app, email)
    tenant = TenantContext(company_id=world.companies["A"], user_id=world.system_user_id)

    def assign(roles: tuple[iam.RoleCode, ...]) -> bool:
        changed: bool = world.run_as(
            tenant,
            lambda s: iam.assign_roles(
                s, company_id=world.companies["A"], user_id=user_id, roles=roles, now=T0
            ),
        )
        return changed

    assert assign((iam.RoleCode.SALES_REP,)) is False  # 같은 역할: 변경·무효화 없음
    assert client.get(ME).status_code == 200
    assert assign((iam.RoleCode.SALES_MANAGER,)) is True
    for c in (client, other):
        res = c.get(ME)
        assert res.status_code == 401 and res.json()["code"] == "UNAUTHENTICATED"
    with admin_engine.connect() as conn:
        reasons = set(
            conn.execute(
                text("SELECT revoked_reason FROM user_session WHERE user_id = :u"), {"u": user_id}
            ).scalars()
        )
    assert reasons == {iam.RevokeReason.ROLES_CHANGED.value}
    again, _ = login_client(world.app, email)
    assert again.get(ME).json()["roles"] == ["SALES_MANAGER"]


def test_inactive_membership_has_no_permissions(
    world: World, owner_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]]
) -> None:
    user_id, _ = fresh_member("A", (iam.RoleCode.SALES_MANAGER,))
    company = world.companies["A"]
    tenant = TenantContext(company_id=company, user_id=world.system_user_id)
    loaded = world.run_as(
        tenant, lambda s: iam.load_authorization(s, company_id=company, user_id=user_id)
    )
    assert loaded.roles == {"SALES_MANAGER"} and loaded.has("account.transfer")
    world.database.unit_of_work(now=T0, tenant=None).run(
        lambda s: iam.deactivate_membership(s, company_id=company, user_id=user_id, now=T0)
    )
    loaded = world.run_as(
        tenant, lambda s: iam.load_authorization(s, company_id=company, user_id=user_id)
    )
    assert loaded.roles == frozenset() and loaded.grants == ()


# ---------------------------------------------------------------- 2. 스코프 함수 하나를 목록·단건·검색·집계·행위가 쓴다


def test_list_detail_search_aggregate_and_commands_use_the_same_scope_function(
    world: World,
) -> None:
    rep = world.member("A", "rep")
    own = next(
        r
        for r in world.records_of("f05_sample_account")
        if r.owner_user_id == rep.user_id and r.status == "ACTIVE"
    )
    calls = [
        ("GET", sample.PREFIX, None, "account.read"),
        ("GET", sample.PREFIX + "?q=S-", None, "account.read"),
        ("GET", f"{sample.PREFIX}/aggregate", None, "account.read"),
        ("GET", f"{sample.PREFIX}/{own.id}", None, "account.read"),
    ]
    for method, path, body, permission in calls:
        sample.SCOPE_CALLS.clear()
        res = rep.client.request(method, path, json=body)
        assert res.status_code == 200, (path, res.text)
        assert sample.SCOPE_CALLS == [permission], path
    assert iam.RESOURCE_SCOPES["f05_sample_account"] is sample.SAMPLE_SCOPE

    fresh = world.make("f05_sample_account", rep.company_id, rep.user_id, "ACTIVE")
    sample.SCOPE_CALLS.clear()
    res = rep.client.patch(
        f"{sample.PREFIX}/{fresh.id}",
        json={"name": "새 이름"},
        headers={"If-Match": '"1"', "X-CSRF-Token": rep.csrf},
    )
    assert res.status_code == 200, res.text
    assert sample.SCOPE_CALLS == ["account.update"]


def test_summary_rows_for_rep_and_integration_operator(world: World) -> None:
    """영업 담당자: 자기 레코드 FULL + 다른 담당자의 활성 레코드 SUMMARY, 보관 레코드는 안 보인다.
    연동 운영자: 활성 레코드 SUMMARY만. 운영 관리자·영업 관리자: 기업 전체 FULL."""
    company = world.companies["A"]
    base = {r.id: r for r in world.records_of("f05_sample_account") if r.company_id == company}

    def levels(key: str) -> dict[UUID, str]:
        items = (
            world.member("A", key)
            .client.get(sample.PREFIX, params={"pageSize": "200"})
            .json()["items"]
        )
        return {UUID(i["id"]): i["accessLevel"] for i in items if UUID(i["id"]) in base}

    rep = world.member("A", "rep")
    want_rep = {
        rid: ("FULL" if r.owner_user_id == rep.user_id else "SUMMARY")
        for rid, r in base.items()
        if r.owner_user_id == rep.user_id or r.status == "ACTIVE"
    }
    assert levels("rep") == want_rep
    assert levels("integration") == {
        rid: "SUMMARY" for rid, r in base.items() if r.status == "ACTIVE"
    }
    assert levels("manager") == dict.fromkeys(base, "FULL")
    assert levels("admin") == dict.fromkeys(base, "FULL")


def test_permission_check_precedes_scope_403_even_for_other_company_records(world: World) -> None:
    operator = world.member("A", "integration")
    other = next(
        r for r in world.records_of("f05_sample_account") if r.company_id == world.companies["B"]
    )
    res = operator.client.patch(
        f"{sample.PREFIX}/{other.id}",
        json={"name": "x"},
        headers={"If-Match": '"1"', "X-CSRF-Token": operator.csrf},
    )
    assert res.status_code == 403 and res.json()["code"] == "FORBIDDEN"


# ---------------------------------------------------------------- 5. 라우트 권한 선언 검사


def _app_with(router: APIRouter) -> FastAPI:
    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    return app


def test_route_without_declaration_fails_the_check() -> None:
    router = APIRouter()

    @router.get("/undeclared")
    def undeclared() -> dict[str, str]:
        return {}

    with pytest.raises(iam.RouteAccessUndeclared, match="GET /api/v1/undeclared: 선언 없음"):
        iam.check_route_access(_app_with(router), public={}, authenticated={})
    # 공개 목록에 명시하면 통과 (FastAPI 문서 라우트도 목록에 있어야 한다)
    docs = dict(DOC_ROUTES)
    iam.check_route_access(
        _app_with(router),
        public={**docs, ("GET", "/api/v1/undeclared"): "테스트"},
        authenticated={},
    )


def test_route_with_two_declarations_or_stale_list_fails() -> None:
    router = APIRouter()
    read = iam.Permission("account.read")

    @router.get("/both")
    def both(auth: iam.Authorization = Depends(read)) -> dict[str, str]:
        return {}

    docs = dict(DOC_ROUTES)
    with pytest.raises(iam.RouteAccessUndeclared, match="선언 \\['PUBLIC', 'PERMISSION'\\]"):
        iam.check_route_access(
            _app_with(router), public={**docs, ("GET", "/api/v1/both"): "x"}, authenticated={}
        )
    with pytest.raises(iam.RouteAccessUndeclared, match="목록에 있지만 라우트가 없다"):
        iam.check_route_access(
            _app_with(router), public={**docs, ("GET", "/api/v1/gone"): "x"}, authenticated={}
        )
    declared = iam.route_access(_app_with(router), public=docs, authenticated={})
    assert [d for d in declared if d.path == "/api/v1/both"] == [
        iam.RouteAccess("GET", "/api/v1/both", "PERMISSION", ("account.read",))
    ]


def test_app_routes_are_all_declared(world: World) -> None:
    """앱(create_app)은 시작할 때 이미 검사를 통과했다. 공개 라우트는 명시 목록과 정확히 같다."""
    declared = iam.route_access(
        world.app, public=public_routes(True), authenticated=AUTHENTICATED_ROUTES
    )
    assert {(d.method, d.path) for d in declared if d.kind == "PUBLIC"} == set(public_routes(True))
    assert {(d.method, d.path) for d in declared if d.kind == "AUTHENTICATED"} == set(
        AUTHENTICATED_ROUTES
    )


def test_anonymous_client_cannot_reach_permission_routes(world: World) -> None:
    res = new_client(world.app).get(sample.PREFIX)
    assert res.status_code == 401


def test_owner_fk_rejects_other_company_owner_at_the_database(world: World) -> None:
    b_rep = world.member("B", "rep")
    with pytest.raises((IntegrityError, DBAPIError)):
        world.make("f05_sample_account", world.companies["A"], b_rep.user_id, "ACTIVE")


def test_visibility_check_catches_a_scope_that_ignores_ownership(
    world: World, monkeypatch: pytest.MonkeyPatch
) -> None:
    """대조군: 소유 조건을 빼먹은 스코프(기업 전체 FULL)라면 영업 담당자의 목록이 기대값과 달라진다."""
    from sqlalchemy import literal, true

    from tests.rbac.endpoints import SAMPLE
    from tests.rbac.world import expected_level

    def broken(*args: Any, **kwargs: Any) -> iam.RowScope:
        return iam.RowScope(condition=true(), level=literal("FULL"))

    rep = world.member("A", "rep")
    want = {
        r.id: expected_level(rep, "account.read", r, summary_eligible=SAMPLE.summary_eligible).value
        for r in world.records_of("f05_sample_account")
    }
    want = {k: v for k, v in want.items() if v != "NONE"}

    def got() -> dict[UUID, str]:
        items = rep.client.get(sample.PREFIX, params={"pageSize": "200"}).json()["items"]
        return {
            UUID(i["id"]): i["accessLevel"]
            for i in items
            if UUID(i["id"]) in want
            or any(UUID(i["id"]) == r.id for r in world.records_of("f05_sample_account"))
        }

    assert got() == want
    monkeypatch.setattr(iam, "owner_scope", broken)
    leaked = got()
    assert leaked != want
    # 기업 경계는 여전히 RLS·자동 기업 필터가 지킨다(다른 기업 레코드는 없다)
    assert all(
        r.company_id == rep.company_id
        for r in world.records_of("f05_sample_account")
        if r.id in leaked
    )


def test_runtime_role_can_write_membership_role_but_not_role_tables(
    world: World, test_db_url: URL
) -> None:
    """회수는 role·role_permission에만: crm_app은 기업 컨텍스트 안에서 membership_role을 쓴다(실제 접속)."""
    company = world.companies["A"]
    engine = create_engine(role_url(test_db_url, APP_ROLE), poolclass=NullPool)
    try:
        with engine.begin() as conn:
            set_db_company_context(conn, company)
            membership_id, role_id = conn.execute(
                text(
                    "SELECT mr.membership_id, r.id FROM membership_role mr "
                    "JOIN role r ON r.company_id = mr.company_id AND r.id <> mr.role_id LIMIT 1"
                )
            ).one()
            row_id = new_id()
            args = {"i": row_id, "c": company, "u": world.system_user_id, "m": membership_id}
            args["r"] = role_id
            conn.execute(
                text(
                    "INSERT INTO membership_role (id, company_id, created_at, updated_at, created_by, "
                    "updated_by, membership_id, role_id) VALUES (:i, :c, now(), now(), :u, :u, :m, :r)"
                ),
                args,
            )
            conn.execute(
                text("UPDATE membership_role SET updated_at = now() WHERE id = :i"), {"i": row_id}
            )
            deleted = conn.execute(text("DELETE FROM membership_role WHERE id = :i"), {"i": row_id})
            assert deleted.rowcount == 1
        for stmt in ("UPDATE role SET name = name", "DELETE FROM role_permission"):
            with pytest.raises(ProgrammingError, match="permission denied"), engine.begin() as conn:
                set_db_company_context(conn, company)
                conn.execute(text(stmt))
    finally:
        engine.dispose()
