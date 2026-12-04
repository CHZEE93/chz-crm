"""F-06 보안 이벤트 (§10.3 F-06 인수 조건 4, F-04 훅 연결, 연속 실패 관측, 보조 풀 고갈, 전용 리포지토리).

기록기(`SecurityEventWriter`)는 iam의 `SECURITY_EVENT_RECORDER` 훅 구현이다. iam이 연 보조 풀 독립 트랜잭션의
세션에 추가만 하고, 세션이 없는 호출자는 `record_security_event`가 보조 풀 트랜잭션을 연다.
"""

from __future__ import annotations

import ast
import logging
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import Engine, exc, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import DBAPIError

from chz_crm.composition import build_hook_registry
from chz_crm.modules.audit.application import security_events
from chz_crm.modules.audit.application.security_events import (
    SecurityEventWriter,
    record_security_event,
)
from chz_crm.modules.iam.public import (
    SECURITY_EVENT_RECORDER,
    SecurityEvent,
    SecurityEventReason,
    SecurityEventType,
)
from chz_crm.shared.audit import record_audit
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from chz_crm.shared.context import trace_id_var
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE
from chz_crm.shared.model import PRE_COMPANY_TABLES, new_id
from tests.conftest import guarded, make_settings, role_credentials
from tests.f04.conftest import (
    Account,
    AuthAppFactory,
    create_account,
    login,
    throttle_key,
)
from tests.f06.conftest import Companies, UowFactory, admin_audit_count
from tests.f06.sample_models import CREATE, SAMPLE_CATALOG, SampleAccount

INSUFFICIENT_PRIVILEGE = "42501"
SRC = Path(__file__).resolve().parents[2] / "src" / "chz_crm"


def admin_event(admin_engine: Engine, event_id: UUID) -> dict[str, Any] | None:
    with admin_engine.connect() as conn:
        row = (
            conn.execute(text("SELECT * FROM security_event WHERE id = :i"), {"i": event_id})
            .mappings()
            .first()
        )
        return dict(row) if row else None


def admin_events(admin_engine: Engine, **where: Any) -> list[dict[str, Any]]:
    cond = " AND ".join(f"{k} = :{k}" for k in where)
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text(f"SELECT * FROM security_event WHERE {cond} ORDER BY occurred_at, id"), where
        ).mappings()
        return [dict(r) for r in rows]


# ------------------------------------------------------------------ 훅 구현 (iam 세션에 기록)


def test_hook_records_in_given_aux_session_without_company_context(
    app_database: Database, clock: FrozenClock, admin_engine: Engine
) -> None:
    """iam 경로 그대로: 보조 풀 독립 트랜잭션(기업 컨텍스트 없음)의 세션을 받아 기록한다."""
    writer = SecurityEventWriter()
    email = f"nobody-{new_id()}@example.invalid"
    token = trace_id_var.set("c" * 32)
    try:
        app_database.unit_of_work(now=clock.now(), tenant=None, aux=True).run(
            lambda s: writer.record(
                s,
                SecurityEvent(
                    event_type=SecurityEventType.LOGIN_FAILED,
                    occurred_at=clock.now(),
                    email_hmac="a" * 64,
                    email_masked=email,
                    client_ip="198.51.100.4",
                    reason=SecurityEventReason.UNKNOWN_ACCOUNT,
                ),
            )
        )
    finally:
        trace_id_var.reset(token)
    (row,) = admin_events(admin_engine, email_masked=email)
    assert row["email_hmac"] == "a" * 64
    assert row["company_id"] is None and row["user_id"] is None
    assert (row["event_type"], row["outcome"], row["reason"]) == (
        "LOGIN_FAILED",
        "FAILED",
        "UNKNOWN_ACCOUNT",
    )
    assert row["ip"] == "198.51.100.4" and row["trace_id"] == "c" * 32
    assert row["occurred_at"] == clock.now() and row["detail"] == {}


def test_hook_does_not_open_its_own_transaction(
    app_database: Database, clock: FrozenClock, admin_engine: Engine
) -> None:
    """기록기는 넘겨받은 세션에만 쓴다: 그 트랜잭션이 롤백되면 기록도 없다(따로 커밋하지 않음)."""
    writer = SecurityEventWriter()
    email = f"rollback-{new_id()}@example.invalid"

    class Abort(Exception):
        pass

    def fn(s):  # type: ignore[no-untyped-def]
        writer.record(
            s,
            SecurityEvent(
                event_type=SecurityEventType.LOGIN_FAILED,
                occurred_at=clock.now(),
                email_masked=email,
            ),
        )
        raise Abort

    with pytest.raises(Abort):
        app_database.unit_of_work(now=clock.now(), tenant=None, aux=True).run(fn)
    assert admin_events(admin_engine, email_masked=email) == []


def test_hook_maps_every_iam_event_type_and_fields(
    app_database: Database, clock: FrozenClock, admin_engine: Engine, companies: Companies
) -> None:
    writer = SecurityEventWriter()
    sid = new_id()
    expected = {
        SecurityEventType.LOGIN_SUCCEEDED: "SUCCEEDED",
        SecurityEventType.LOGOUT: "SUCCEEDED",
        SecurityEventType.ACCOUNT_UNLOCKED: "SUCCEEDED",
        SecurityEventType.PASSWORD_RESET: "SUCCEEDED",
        SecurityEventType.PASSWORD_RESET_FAILED: "FAILED",
        SecurityEventType.LOGIN_FAILED: "FAILED",
        SecurityEventType.ACCOUNT_LOCKED: "BLOCKED",
    }
    assert set(expected) == set(SecurityEventType)  # iam이 유형을 늘리면 여기서 드러난다
    for event_type in SecurityEventType:
        app_database.unit_of_work(now=clock.now(), tenant=None, aux=True).run(
            lambda s, t=event_type: writer.record(
                s,
                SecurityEvent(
                    event_type=t,
                    occurred_at=clock.now(),
                    user_id=companies.a.user_id,
                    company_id=companies.a.company_id,
                    session_id=sid,
                    actor_user_id=companies.b.user_id,
                ),
            )
        )
    rows = admin_events(admin_engine, session_id=sid)
    assert {r["event_type"]: r["outcome"] for r in rows} == {
        k.value: v for k, v in expected.items()
    }
    for r in rows:
        assert (r["user_id"], r["company_id"], r["actor_user_id"]) == (
            companies.a.user_id,
            companies.a.company_id,
            companies.b.user_id,
        )


def test_composition_registers_writer_for_iam_hook() -> None:
    registry = build_hook_registry()
    registry.validate()
    assert "audit" in registry.providers(SECURITY_EVENT_RECORDER)
    writers = [
        w
        for w in registry.implementations(SECURITY_EVENT_RECORDER)
        if isinstance(w, SecurityEventWriter)
    ]
    assert len(writers) == 1 and writers[0].alert_after_failures == 3


def test_composition_uses_alert_threshold_setting(settings: Settings) -> None:
    registry = build_hook_registry(
        settings.model_copy(update={"security_event_alert_after_failures": 7})
    )
    (writer,) = [
        w
        for w in registry.implementations(SECURITY_EVENT_RECORDER)
        if isinstance(w, SecurityEventWriter)
    ]
    assert writer.alert_after_failures == 7


# ------------------------------------------------------------------ 연속 실패 관측 (Architect 공백 A)


def _fields(caplog: pytest.LogCaptureFixture, event: str) -> list[tuple[int, dict[str, Any]]]:
    return [
        (r.levelno, r.fields)  # type: ignore[attr-defined]
        for r in caplog.records
        if getattr(r, "fields", {}).get("event") == event
    ]


def test_consecutive_failures_are_logged_and_flagged_for_alert(
    app_database: Database, clock: FrozenClock, caplog: pytest.LogCaptureFixture
) -> None:
    writer = SecurityEventWriter(alert_after_failures=2)

    def attempt(event_type: str) -> None:
        app_database.unit_of_work(now=clock.now(), tenant=None, aux=True).run(
            lambda s: writer.write(
                s, occurred_at=clock.now(), event_type=event_type, outcome="FAILED"
            )
        )

    caplog.set_level(logging.INFO, logger="chz_crm.security_event")
    token = trace_id_var.set("d" * 32)
    try:
        for _ in range(2):
            with pytest.raises(ValueError):
                attempt("X" * 100)  # 길이 초과 → 기록 실패
    finally:
        trace_id_var.reset(token)
    failed = _fields(caplog, "security_event.write_failed")
    assert [(lvl, f["consecutiveFailures"]) for lvl, f in failed] == [
        (logging.ERROR, 1),
        (logging.ERROR, 2),
    ]
    assert all(f["traceId"] == "d" * 32 and f["securityEventType"] == "X" * 100 for _, f in failed)
    (alert,) = _fields(caplog, "security_event.write_failing")
    assert alert[0] == logging.CRITICAL and alert[1]["alert"] is True
    assert alert[1]["consecutiveFailures"] == 2 and alert[1]["alertThreshold"] == 2
    assert writer.consecutive_failures == 2

    attempt("LOGIN_FAILED")  # 성공하면 0으로
    assert writer.consecutive_failures == 0


# ------------------------------------------------------------------ 인수 조건 4: 업무 롤백 뒤에도 남음


def test_survives_business_transaction_rollback(
    uow: UowFactory,
    companies: Companies,
    app_database: Database,
    clock: FrozenClock,
    admin_engine: Engine,
) -> None:
    """세션 없는 호출자 경로(record_security_event): 보조 풀 독립 트랜잭션이라 업무 롤백과 무관하다."""

    class Denied(Exception):
        pass

    writer = SecurityEventWriter()
    recorded: list[UUID] = []

    def business(s):  # type: ignore[no-untyped-def]
        acc = SampleAccount(name="롤백될 업무")
        s.add(acc)
        record_audit(s, CREATE, acc, catalog=SAMPLE_CATALOG)
        s.flush()
        recorded.append(
            record_security_event(
                app_database,
                writer,
                occurred_at=clock.now(),
                event_type="PERMISSION_DENIED",
                outcome="DENIED",
                company_id=companies.a.company_id,
                user_id=companies.a.user_id,
                detail={"path": "/x", "password": "hunter2", "nested": {"token": "t"}},
            )
        )
        raise Denied

    with pytest.raises(Denied):
        uow(companies.a).run(business)
    row = admin_event(admin_engine, recorded[0])
    assert row is not None and row["company_id"] == companies.a.company_id
    assert row["detail"] == {"path": "/x", "nested": {}}  # 민감 키 제외
    assert admin_audit_count(admin_engine, companies.a.company_id) == 0


# ------------------------------------------------------------------ 로그인 통합 (F-04 엔드포인트)


def test_login_success_failure_and_lock_leave_security_events(
    make_auth_app: AuthAppFactory,
    owner_engine: Engine,
    admin_engine: Engine,
) -> None:
    auth = make_auth_app(login_max_failures=2)
    account: Account = create_account(owner_engine)

    assert login(auth.client, account).status_code == 200
    (ok,) = admin_events(admin_engine, email_hmac=throttle_key(account.email))
    assert (ok["event_type"], ok["outcome"]) == ("LOGIN_SUCCEEDED", "SUCCEEDED")
    assert (ok["user_id"], ok["company_id"]) == (account.user_id, account.company_id)

    assert login(auth.new_client(), account, "wrong-password-1").status_code == 401
    assert login(auth.new_client(), account, "wrong-password-2").status_code == 401
    assert login(auth.new_client(), account).status_code == 429  # 잠금 중엔 맞는 비밀번호도 거부
    rows = admin_events(admin_engine, email_hmac=throttle_key(account.email))
    assert [(r["event_type"], r["outcome"], r["reason"]) for r in rows[1:]] == [
        ("LOGIN_FAILED", "FAILED", "WRONG_PASSWORD"),
        ("LOGIN_FAILED", "FAILED", "WRONG_PASSWORD"),
        ("ACCOUNT_LOCKED", "BLOCKED", "TOO_MANY_FAILURES"),
        ("LOGIN_FAILED", "FAILED", "ACCOUNT_LOCKED"),
    ]
    # 업무 트랜잭션 없이(기업 컨텍스트 없는 실패) 남았다. 잠금 상태 자체는 login_throttle에 있다.
    assert all(r["company_id"] is None for r in rows[1:])

    unknown = f"ghost-{new_id()}@example.invalid"
    r = auth.new_client().post("/api/v1/auth/login", json={"email": unknown, "password": "x" * 12})
    assert r.status_code == 401
    (ghost,) = admin_events(admin_engine, email_hmac=throttle_key(unknown))
    assert ghost["user_id"] is None and ghost["reason"] == "UNKNOWN_ACCOUNT"


def test_login_continues_when_security_event_write_fails(
    make_auth_app: AuthAppFactory,
    owner_engine: Engine,
    admin_engine: Engine,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """기록 실패는 요청을 실패시키지 않는다(iam SAVEPOINT). 기록기는 연속 실패를 센다."""
    auth = make_auth_app()
    account: Account = create_account(owner_engine)
    (writer,) = [
        w
        for w in auth.app.state.hooks.implementations(SECURITY_EVENT_RECORDER)
        if isinstance(w, SecurityEventWriter)
    ]

    def broken(*_: Any, **__: Any) -> UUID:
        raise RuntimeError("security_event 저장 실패(테스트)")

    monkeypatch.setattr(security_events.security_event_repository, "add", broken)
    assert login(auth.client, account).status_code == 200
    assert writer.consecutive_failures == 1
    assert admin_events(admin_engine, email_hmac=throttle_key(account.email)) == []


# ------------------------------------------------------------------ 추가 전용·RLS 제외·전용 리포지토리


@pytest.mark.parametrize("which", ["app", "worker"])
@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE security_event SET outcome = 'X'",
        "DELETE FROM security_event",
        "TRUNCATE security_event",
    ],
)
def test_runtime_roles_cannot_update_or_delete_security_event(
    which: str, statement: str, app_database: Database, worker_database: Database
) -> None:
    engine = (app_database if which == "app" else worker_database).engine
    with engine.connect() as conn, conn.begin():
        with pytest.raises(DBAPIError) as caught:
            conn.execute(text(statement))
    assert caught.value.orig.sqlstate == INSUFFICIENT_PRIVILEGE  # type: ignore[union-attr]


def test_security_event_is_rls_exempt(admin_engine: Engine) -> None:
    assert "security_event" in PRE_COMPANY_TABLES
    with admin_engine.connect() as conn:
        rls_on = conn.execute(
            text("SELECT relrowsecurity FROM pg_class WHERE relname = 'security_event'")
        ).scalar_one()
        policies = conn.execute(
            text("SELECT count(*) FROM pg_policies WHERE tablename = 'security_event'")
        ).scalar_one()
    assert rls_on is False and policies == 0


def test_only_dedicated_repository_uses_security_event_model() -> None:
    """RLS 제외 테이블은 전용 리포지토리만 접근한다(rules §1): 모델 import는 정해진 파일뿐."""
    allowed = {
        "modules/audit/infrastructure/models.py",
        "modules/audit/infrastructure/security_event_repository.py",
        "models.py",  # metadata 등록
    }
    users: set[str] = set()
    for path in SRC.rglob("*.py"):
        rel = path.relative_to(SRC).as_posix()
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module in {
                "chz_crm.modules.audit.infrastructure.models",
            }:
                users.add(rel)
            elif (
                isinstance(node, ast.ImportFrom)
                and node.module == "chz_crm.modules.audit.infrastructure"
                and any(a.name == "models" for a in node.names)
            ):
                users.add(rel)
    assert users <= allowed, users - allowed


# ------------------------------------------------------------------ 추가: 보조 풀 고갈이 주 풀을 막지 않는다


@pytest.fixture
def small_aux_database(test_db_url: URL) -> Iterator[Database]:
    db = guarded(
        Database(
            make_settings(
                test_db_url,
                role_credentials(APP_ROLE),
                app_name="crm-test-f06-aux",
                db_aux_pool_size=1,
                db_aux_pool_max_overflow=0,
                db_aux_pool_timeout_seconds=0.5,
            )
        )
    )
    yield db
    db.dispose()


def test_aux_pool_exhaustion_does_not_block_main_pool(
    small_aux_database: Database, companies: Companies, clock: FrozenClock
) -> None:
    db = small_aux_database
    writer = SecurityEventWriter()
    held = db.aux_engine.connect()  # 보조 풀(크기 1)을 모두 점유
    try:
        t0 = time.perf_counter()

        def business(s):  # type: ignore[no-untyped-def]
            acc = SampleAccount(name="주 풀 업무")
            s.add(acc)
            record_audit(s, CREATE, acc, catalog=SAMPLE_CATALOG)
            return acc.id

        assert db.unit_of_work(now=clock.now(), tenant=companies.a).run(business) is not None
        assert time.perf_counter() - t0 < 0.5  # 주 풀 요청은 보조 풀을 기다리지 않는다

        # 보조 풀이 고갈되면 기록은 무한 대기하지 않고 보조 풀 시간 제한으로 실패한다
        t1 = time.perf_counter()
        with pytest.raises(exc.TimeoutError):
            record_security_event(
                db, writer, occurred_at=clock.now(), event_type="LOGIN_FAILED", outcome="FAILED"
            )
        assert time.perf_counter() - t1 < 3
    finally:
        held.close()
    assert isinstance(
        record_security_event(
            db, writer, occurred_at=clock.now(), event_type="LOGIN_FAILED", outcome="FAILED"
        ),
        UUID,
    )
