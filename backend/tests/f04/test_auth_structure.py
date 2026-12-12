"""F-04 구조 검사: 요청 가드 순서(F-07 실행기), RLS 제외 테이블 키 조건, 로그인 순서, 시드 명령(인수 조건 9),
보류 FK 추가(rules §11)."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from alembic import command
from fastapi import APIRouter, Request
from pydantic import ValidationError
from sqlalchemy import Engine, create_engine, event, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import NullPool

from chz_crm import provisioning
from chz_crm.devtools import migrations_check as mc
from chz_crm.modules.iam.application import seed_admin as seed_module
from chz_crm.modules.iam.infrastructure.identity_guard import UnscopedIdentityQuery
from chz_crm.modules.iam.infrastructure.models import AppUser, CompanyMembership, UserSession
from chz_crm.shared.command import Command, CommandContext, CommandResult, CommandRunnerDep
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.migration_ops import create_company
from chz_crm.shared.model import new_id
from tests.conftest import T0, create_users, role_url
from tests.f04.conftest import LOGIN, ME, Account, AuthApp, AuthAppFactory, login

SRC = Path(__file__).resolve().parents[2] / "src" / "chz_crm"

# ---------------------------------------------------------------- 요청 가드 순서 (F-07 실행기와 함께)


def _probe_router() -> APIRouter:
    router = APIRouter()

    @router.post("/api/v1/f04-probe")
    def probe(request: Request, runner: CommandRunnerDep) -> Any:
        def authorize(ctx: CommandContext) -> None:
            request.app.state.f04_seen.append(ctx.tenant)

        return runner.run(
            Command(
                authorize=authorize,
                execute=lambda ctx: CommandResult({"user": str(ctx.tenant.user_id)}, status=201),
            )
        )

    return router


@pytest.fixture
def probe(make_auth_app: AuthAppFactory) -> AuthApp:
    app = make_auth_app()
    app.app.state.f04_seen = []
    app.app.include_router(_probe_router())
    return app


def _idem_rows(admin_engine: Engine, user_id: UUID) -> int:
    with admin_engine.connect() as conn:
        return int(
            conn.execute(
                text("SELECT count(*) FROM idempotency_record WHERE user_id = :u"), {"u": user_id}
            ).scalar_one()
        )


def test_guard_order_authenticate_csrf_then_idempotency(
    probe: AuthApp, account: Account, admin_engine: Engine
) -> None:
    """실제 F-04 가드로 rules §7 순서: 인증 → CSRF → 전송 멱등 재생 → 권한 → 실행."""
    path = "/api/v1/f04-probe"
    anon = probe.new_client().post(path, json={}, headers={"Idempotency-Key": "k-anon"})
    assert anon.status_code == 401

    csrf = login(probe.client, account).json()["csrfToken"]
    no_csrf = probe.client.post(path, json={}, headers={"Idempotency-Key": "k-1"})
    assert no_csrf.status_code == 403 and no_csrf.json()["code"] == "CSRF_FAILED"
    assert probe.app.state.f04_seen == []  # 권한 단계 전에 멈췄다
    assert _idem_rows(admin_engine, account.user_id) == 0  # 멱등 기록 전에 멈췄다

    headers = {"Idempotency-Key": "k-1", "X-CSRF-Token": csrf}
    ok = probe.client.post(path, json={}, headers=headers)
    assert ok.status_code == 201 and ok.json() == {"user": str(account.user_id)}
    (tenant,) = probe.app.state.f04_seen
    assert (tenant.company_id, tenant.user_id) == (account.company_id, account.user_id)
    assert _idem_rows(admin_engine, account.user_id) == 1  # user_id FK → 실제 사용자

    replay = probe.client.post(path, json={}, headers=headers)
    assert replay.status_code == 201 and replay.json() == ok.json()
    assert len(probe.app.state.f04_seen) == 2  # 재생 때도 권한 재검사


def test_safe_methods_skip_csrf(auth: AuthApp, account: Account) -> None:
    login(auth.client, account)
    assert auth.client.get(ME).status_code == 200  # X-CSRF-Token 없이


# ---------------------------------------------------------------- RLS 제외 테이블: 키 조건 강제 (rules §1)


def test_identity_queries_without_key_condition_fail(auth: AuthApp, account: Account) -> None:
    uow = auth.database.unit_of_work(now=T0, tenant=None)
    for stmt in (
        select(AppUser),
        select(AppUser).where(AppUser.status == "ACTIVE"),
        select(CompanyMembership).where(CompanyMembership.is_default.is_(True)),
        select(UserSession).where(UserSession.revoked_at.is_(None)),
        # 컬럼끼리 비교는 범위를 좁히지 않는다
        select(UserSession).join(AppUser, AppUser.id == UserSession.user_id),
    ):
        with pytest.raises(UnscopedIdentityQuery):
            uow.run(lambda s, q=stmt: s.execute(q).all())
    # 키 조건이 있으면 통과
    assert (
        uow.run(
            lambda s: s.scalars(select(AppUser).where(AppUser.id == account.user_id)).one().email
        )
        == account.email
    )
    assert uow.run(
        lambda s: s.scalars(
            select(CompanyMembership).where(CompanyMembership.company_id == account.company_id)
        ).all()
    )
    assert (
        uow.run(
            lambda s: s.scalars(
                select(UserSession).where(UserSession.user_id.in_([account.user_id]))
            ).all()
        )
        == []
    )


def test_identity_models_are_used_only_inside_iam() -> None:
    """RLS 제외 신원 테이블 모델은 iam 안(전용 리포지토리·시드)에서만 쓴다. 다른 모듈은 import-linter가 막는다."""
    pattern = re.compile(r"\b(AppUser|CompanyMembership|UserSession)\b")
    allowed = {
        "modules/iam/infrastructure/models.py",
        "modules/iam/infrastructure/identity_repository.py",
        "modules/iam/application/auth_service.py",  # 새 세션 행 생성·타입 표기
        "modules/iam/application/seed_admin.py",  # 시드 경로(crm_owner)
        "modules/iam/application/seed_dev_users.py",  # 개발·CI 전용 시드 경로(crm_owner, P3-0b)
        "modules/iam/application/reference_seed.py",  # 시스템 사용자 시드(F-08, crm_owner)
        "modules/iam/application/admin_users.py",  # 운영 관리자 사용자 관리(V9): 키 조건 쿼리·membership 잠금
    }
    users = {
        str(p.relative_to(SRC)).replace("\\", "/")
        for p in SRC.rglob("*.py")
        if pattern.search(p.read_text(encoding="utf-8"))
    }
    assert users <= allowed, users - allowed
    # 런타임 조회·갱신(select·update·delete)은 리포지토리 한 곳 (시드 명령은 crm_owner 일회성 경로)
    query = re.compile(r"\b(select|update|delete)\((AppUser|CompanyMembership|UserSession)\b")
    source = (SRC / "modules/iam/application/auth_service.py").read_text(encoding="utf-8")
    assert not query.search(source)


# ---------------------------------------------------------------- 로그인 순서 (rules §1): 컨텍스트 → company


def test_login_reads_company_only_after_setting_company_context(
    auth: AuthApp, account: Account
) -> None:
    log: list[tuple[int, str]] = []
    ctx_set: set[int] = set()

    def before(conn: Any, cursor: Any, statement: str, *args: Any) -> None:
        key = id(conn.connection.dbapi_connection)
        if "set_config" in statement:
            ctx_set.add(key)
        if re.search(r"\bFROM company\b", statement):
            log.append((key, "company" if key in ctx_set else "company-without-context"))

    def reset(conn: Any) -> None:
        ctx_set.discard(id(conn.connection.dbapi_connection))

    engine = auth.database.engine
    event.listen(engine, "before_cursor_execute", before)
    event.listen(engine, "commit", reset)
    event.listen(engine, "rollback", reset)
    try:
        assert login(auth.client, account).status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", before)
        event.remove(engine, "commit", reset)
        event.remove(engine, "rollback", reset)
    assert log and all(kind == "company" for _, kind in log), log


# ---------------------------------------------------------------- 9. 최초 관리자 시드 (비밀번호는 환경 변수)


def _seed_env(monkeypatch: pytest.MonkeyPatch, test_db_url: Any, **extra: str) -> None:
    from os import environ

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
    for k, v in extra.items():
        monkeypatch.setenv(k, v)


def test_c9_seed_admin_from_environment(
    auth: AuthApp, test_db_url: Any, monkeypatch: pytest.MonkeyPatch, admin_engine: Engine
) -> None:
    import secrets

    password = secrets.token_urlsafe(18)  # 실행마다 새 값: 코드·저장소에 고정 비밀번호가 없다
    email = f"admin-{new_id()}@f04.test"
    _seed_env(
        monkeypatch,
        test_db_url,
        CRM_SEED_ADMIN_EMAIL=email.upper(),
        CRM_SEED_ADMIN_PASSWORD=password,
        CRM_SEED_COMPANY_NAME="시드 가상기업",
    )
    assert provisioning.main(["admin"], auth.clock) == 0
    res = auth.client.post(LOGIN, json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    assert res.json()["company"]["name"] == "시드 가상기업"
    with admin_engine.connect() as conn:
        (hash_,) = conn.execute(
            text("SELECT password_hash FROM app_user WHERE email = :e"), {"e": email}
        ).one()
    assert str(hash_).startswith("$argon2id$")

    # 다시 돌려도 바뀌지 않는다(비밀번호 덮어쓰기 없음)
    monkeypatch.setenv("CRM_SEED_ADMIN_PASSWORD", "another-password-123")
    assert provisioning.main(["admin"], auth.clock) == 0
    with admin_engine.connect() as conn:
        assert (
            conn.execute(
                text("SELECT count(*) FROM app_user WHERE email = :e"), {"e": email}
            ).scalar_one()
            == 1
        )
    assert auth.client.post(LOGIN, json={"email": email, "password": password}).status_code == 200


def test_c9_seed_admin_into_existing_company(
    auth: AuthApp, test_db_url: Any, monkeypatch: pytest.MonkeyPatch, owner_engine: Engine
) -> None:
    from tests.conftest import create_companies

    (company,) = create_companies(owner_engine, "기존 가상기업")
    email = f"admin-{new_id()}@f04.test"
    _seed_env(
        monkeypatch,
        test_db_url,
        CRM_SEED_ADMIN_EMAIL=email,
        CRM_SEED_ADMIN_PASSWORD="long-enough-password",
        CRM_SEED_COMPANY_ID=str(company),
    )
    assert provisioning.main(["admin"], auth.clock) == 0
    res = auth.client.post(LOGIN, json={"email": email, "password": "long-enough-password"})
    assert res.json()["company"]["id"] == str(company)


def test_c9_old_seed_admin_command_points_to_provisioning(
    test_db_url: Any, monkeypatch: pytest.MonkeyPatch, admin_engine: Engine
) -> None:
    """옛 명령(`python -m chz_crm.modules.iam.application.seed_admin`)은 기준 정보 없는 기업을 만들 수 있어 아무것도
    하지 않고 종료 코드 2로 새 명령을 알린다."""
    email = f"admin-{new_id()}@f04.test"
    _seed_env(
        monkeypatch, test_db_url, CRM_SEED_ADMIN_EMAIL=email, CRM_SEED_ADMIN_PASSWORD="x" * 16
    )
    assert seed_module.main() == 2
    with admin_engine.connect() as conn:
        assert (
            conn.execute(
                text("SELECT count(*) FROM app_user WHERE email = :e"), {"e": email}
            ).scalar_one()
            == 0
        )


def test_c9_seed_requires_password_from_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for key in ("CRM_SEED_ADMIN_PASSWORD",):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("CRM_SEED_ADMIN_EMAIL", "a@f04.test")
    with pytest.raises(ValidationError):
        seed_module.SeedAdminSettings()
    monkeypatch.setenv("CRM_SEED_ADMIN_PASSWORD", "short")
    with pytest.raises(ValidationError):  # 12자 미만 거부
        seed_module.SeedAdminSettings()


def test_c9_no_password_literal_in_seed_code() -> None:
    source = (SRC / "modules/iam/application/seed_admin.py").read_text(encoding="utf-8")
    assert "admin_password: SecretStr = Field(min_length" in source  # 기본값 없음(필수)
    assert not re.search(r"admin_password[^\n]*default=", source)


# ---------------------------------------------------------------- 보류 FK: 부트스트랩 관리자로 모든 기업 행 검증


def test_deferred_app_user_fk_validates_rows_of_every_company() -> None:
    """0007은 SET ROLE 없이 부트스트랩 관리자로 FK를 건다(rules §11). 기업 컨텍스트로 통과시키면 다른 기업의
    고아 행이 검증된 것으로 표시되는데, 이 방식은 B 기업의 고아 행까지 잡아 실패한다."""
    with mc.temporary_database(prefix="crm_f04") as url:
        engine = create_engine(url, poolclass=NullPool)
        with engine.begin() as conn:
            command.upgrade(mc.alembic_config(conn), "0006")
        a, b = new_id(), new_id()
        with engine.begin() as conn:
            conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
            create_company(conn, company_id=a, name="A")
            create_company(conn, company_id=b, name="B")
            conn.execute(  # B 기업에 존재하지 않는 사용자를 가리키는 큐 행
                text(
                    "INSERT INTO outbox_event (id, company_id, created_at, updated_at, created_by, "
                    "updated_by, event_type, event_version, aggregate_type, aggregate_id, "
                    "idempotency_key, payload, occurred_at, next_attempt_at) VALUES "
                    "(:id, :c, :t, :t, :u, :u, 'crm.x', 1, 'x', :id, 'k', '{}'::jsonb, :t, :t)"
                ),
                {"id": new_id(), "c": b, "t": T0, "u": new_id()},
            )
        with pytest.raises(IntegrityError) as exc, engine.begin() as conn:
            command.upgrade(mc.alembic_config(conn), "head")
        assert getattr(exc.value.orig, "sqlstate", None) == "23503"
        engine.dispose()


def test_fk_rows_reference_real_users(owner_engine: Engine, test_db_url: Any) -> None:
    """기업 테이블의 created_by는 실제 사용자만(FK). 런타임 역할로 확인."""
    (user,) = create_users(owner_engine, 1)
    engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    try:
        with pytest.raises(IntegrityError), engine.begin() as conn:
            company = new_id()
            create_company(conn, company_id=company, name="FK")
            conn.execute(
                text(
                    "INSERT INTO idempotency_record (id, company_id, created_at, updated_at, "
                    "created_by, updated_by, user_id, idem_key, request_hash, status, expires_at) "
                    "VALUES (:id, :c, :t, :t, :u, :u, :x, 'k', :h, 'IN_PROGRESS', :t)"
                ),
                {"id": new_id(), "c": company, "t": T0, "u": user, "x": new_id(), "h": "0" * 64},
            )
    finally:
        engine.dispose()
