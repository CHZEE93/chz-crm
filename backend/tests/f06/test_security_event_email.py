"""F-06b security_event 이메일 원문 제거 (Architect 2026-12-01, Item 23).

인수 조건
1. security_event에 이메일 원문이 저장되지 않는다.
2. 같은 입력 이메일의 login_throttle 키와 security_event.email_hmac이 같다.
3. 마스킹 형식(짧은 로컬부 포함).
+ 마이그레이션 0009: 기존 email_attempted 행을 같은 HMAC·마스킹으로 바꾸고 컬럼을 지운다.
"""

from __future__ import annotations

import dataclasses
from datetime import UTC, datetime
from types import ModuleType

import pytest
from alembic import command
from alembic.script import ScriptDirectory
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.pool import NullPool

from chz_crm.devtools import migrations_check as mc
from chz_crm.modules.audit.infrastructure.models import SecurityEventRecord
from chz_crm.modules.iam.application.tokens import login_key
from chz_crm.modules.iam.domain.auth import mask_email, normalize_email
from chz_crm.modules.iam.public import SecurityEvent
from chz_crm.shared.model import new_id
from tests.f04.conftest import (
    TEST_THROTTLE_KEY,
    Account,
    AuthAppFactory,
    create_account,
    login,
    throttle_key,
)

# ------------------------------------------------------------------ 인수 조건 3: 마스킹 형식


@pytest.mark.parametrize(
    ("email", "masked"),
    [
        ("hong.gildong@example.com", "ho***@example.com"),
        ("abc@x.io", "ab***@x.io"),
        ("ab@x.io", "a***@x.io"),  # 로컬부 2자: 앞 1자만
        ("a@x.io", "a***@x.io"),  # 로컬부 1자
        ("@x.io", "***@x.io"),  # 로컬부 없음
        ("a@b@sub.x.io", "a@***@sub.x.io"),  # 도메인은 마지막 @ 뒤
        ("not-an-email", "no***"),  # @ 없는 시도
        ("x", "x***"),
        ("ab", "a***"),
        ("", "***"),
    ],
)
def test_mask_email_format(email: str, masked: str) -> None:
    assert mask_email(email) == masked


def test_mask_hides_local_part_length() -> None:
    assert mask_email("abcdefghij@x.io") == mask_email("abc@x.io") == "ab***@x.io"


# ------------------------------------------------------------------ 계약: 원문 필드 없음


def test_contract_and_model_carry_no_raw_email() -> None:
    fields = {f.name for f in dataclasses.fields(SecurityEvent)}
    assert "email" not in fields and {"email_hmac", "email_masked"} <= fields
    columns = set(SecurityEventRecord.__table__.columns.keys())
    assert "email_attempted" not in columns and {"email_hmac", "email_masked"} <= columns


# ------------------------------------------------------------------ 인수 조건 1·2: 로그인 경로


def _events(admin_engine: Engine, key: str) -> list[dict[str, object]]:
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text("SELECT * FROM security_event WHERE email_hmac = :k ORDER BY occurred_at, id"),
            {"k": key},
        ).mappings()
        return [dict(r) for r in rows]


def _raw_hits(admin_engine: Engine, raw: str) -> int:
    """어느 컬럼에든 원문(정규화·입력 그대로 모두)이 들어 있는 security_event 행 수."""
    with admin_engine.connect() as conn:
        return int(
            conn.execute(
                text(
                    "SELECT count(*) FROM security_event e"
                    " WHERE e::text ILIKE '%' || :a || '%' OR e::text ILIKE '%' || :b || '%'"
                ),
                {"a": raw, "b": normalize_email(raw)},
            ).scalar_one()
        )


def _throttle_keys(admin_engine: Engine, key: str) -> int:
    with admin_engine.connect() as conn:
        return int(
            conn.execute(
                text("SELECT count(*) FROM login_throttle WHERE key_hash = :k"), {"k": key}
            ).scalar_one()
        )


def test_login_events_store_hmac_and_mask_not_raw_email(
    make_auth_app: AuthAppFactory, owner_engine: Engine, admin_engine: Engine
) -> None:
    auth = make_auth_app(login_max_failures=2)
    account: Account = create_account(owner_engine)
    key = throttle_key(account.email)

    assert login(auth.client, account).status_code == 200  # LOGIN_SUCCEEDED
    assert login(auth.new_client(), account, "wrong-password-1").status_code == 401
    assert login(auth.new_client(), account, "wrong-password-2").status_code == 401  # + LOCKED
    events = _events(admin_engine, key)
    assert [e["event_type"] for e in events] == [
        "LOGIN_SUCCEEDED",
        "LOGIN_FAILED",
        "LOGIN_FAILED",
        "ACCOUNT_LOCKED",
    ]
    # 인수 조건 2: 같은 입력 이메일의 login_throttle 키 = email_hmac
    assert _throttle_keys(admin_engine, key) == 1
    # 계정이 있으면 user_id, 마스킹 표시
    assert all(e["user_id"] == account.user_id for e in events)
    assert all(e["email_masked"] == mask_email(normalize_email(account.email)) for e in events)
    # 인수 조건 1: 원문이 어느 컬럼에도 없다
    assert _raw_hits(admin_engine, account.email) == 0


def test_unknown_account_with_unnormalized_input_uses_throttle_key(
    make_auth_app: AuthAppFactory, admin_engine: Engine
) -> None:
    """없는 계정·대소문자·공백이 섞인 입력: 정규화가 같아 login_throttle 키와 email_hmac이 같다."""
    auth = make_auth_app()
    typed = f"  Ghost-{new_id()}@Example.INVALID "
    r = auth.client.post("/api/v1/auth/login", json={"email": typed, "password": "x" * 12})
    assert r.status_code == 401
    key = login_key(TEST_THROTTLE_KEY, normalize_email(typed))
    assert _throttle_keys(admin_engine, key) == 1
    (event,) = _events(admin_engine, key)
    assert event["user_id"] is None and event["reason"] == "UNKNOWN_ACCOUNT"
    assert event["email_masked"] == "gh***@example.invalid"
    assert _raw_hits(admin_engine, typed.strip()) == 0


def test_security_event_has_no_email_attempted_column(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        cols = conn.execute(
            text(
                "SELECT column_name FROM information_schema.columns"
                " WHERE table_name = 'security_event'"
            )
        ).scalars()
        names = set(cols)
    assert "email_attempted" not in names and {"email_hmac", "email_masked"} <= names


# ------------------------------------------------------------------ 마이그레이션 0009


def _migration_0009() -> ModuleType:
    script = ScriptDirectory.from_config(mc.alembic_config())
    rev = script.get_revision("0009")
    assert rev is not None
    return rev.module


@pytest.mark.parametrize(
    "raw", ["hong@example.com", " Mixed.Case@Example.COM ", "a@x.io", "abc@x.io", "no-at-sign"]
)
def test_migration_functions_match_app(raw: str) -> None:
    """마이그레이션에 고정한 정규화·HMAC·마스킹이 앱(login_throttle 키·mask_email)과 같다.
    (2자 로컬부는 F-06c에서 앱 규칙만 바뀌어 비교 대상이 아니다.)
    """
    m = _migration_0009()
    n = normalize_email(raw)
    assert m._normalize(raw) == n
    assert m._hmac(TEST_THROTTLE_KEY, n) == login_key(TEST_THROTTLE_KEY, n)
    assert m._mask(n) == mask_email(n)


def _upgrade(url: object, target: str) -> None:
    engine = create_engine(url, poolclass=NullPool)  # type: ignore[call-overload]
    try:
        with engine.begin() as conn:
            command.upgrade(mc.alembic_config(conn), target)
    finally:
        engine.dispose()


def _insert_legacy(url: object, emails: list[str | None]) -> None:
    engine = create_engine(url, poolclass=NullPool)  # type: ignore[call-overload]
    try:
        with engine.begin() as conn:
            for i, email in enumerate(emails):
                conn.execute(
                    text(
                        "INSERT INTO security_event (id, occurred_at, event_type, outcome,"
                        " email_attempted, detail) VALUES (:id, :at, 'LOGIN_FAILED', 'FAILED',"
                        " :e, '{}'::jsonb)"
                    ),
                    {"id": new_id(), "at": datetime(2026, 12, 1, 0, i, tzinfo=UTC), "e": email},
                )
    finally:
        engine.dispose()


def test_migration_converts_existing_rows_and_drops_column(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CRM_LOGIN_THROTTLE_KEY", TEST_THROTTLE_KEY)
    legacy = ["hong.gildong@example.com", "a@x.io", None]
    with mc.temporary_database(prefix="crm_f06b") as url:
        _upgrade(url, "0008")
        _insert_legacy(url, legacy)
        _upgrade(url, "head")
        engine = create_engine(url, poolclass=NullPool)
        try:
            with engine.connect() as conn:
                rows = conn.execute(
                    text("SELECT e.*, e::text AS whole FROM security_event e ORDER BY occurred_at")
                ).mappings()
                got = [dict(r) for r in rows]
        finally:
            engine.dispose()
        assert mc.schema_diff(url) == []
    assert "email_attempted" not in got[0]
    assert [(r["email_hmac"], r["email_masked"]) for r in got] == [
        (throttle_key("hong.gildong@example.com"), "ho***@example.com"),
        (throttle_key("a@x.io"), "a***@x.io"),
        (None, None),
    ]
    assert not any("hong.gildong" in str(r["whole"]) for r in got)


def test_migration_refuses_to_convert_without_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """변환할 행이 있는데 키가 없으면 실패한다(원문을 남기거나 다른 키로 바꾸지 않는다)."""
    monkeypatch.delenv("CRM_LOGIN_THROTTLE_KEY", raising=False)
    with mc.temporary_database(prefix="crm_f06b") as url:
        _upgrade(url, "0008")
        _insert_legacy(url, ["hong@example.com"])
        with pytest.raises(RuntimeError, match="CRM_LOGIN_THROTTLE_KEY"):
            _upgrade(url, "head")
        engine = create_engine(url, poolclass=NullPool)
        try:
            with engine.connect() as conn:
                version = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
                kept = conn.execute(text("SELECT email_attempted FROM security_event")).scalar_one()
        finally:
            engine.dispose()
    assert version == "0008" and kept == "hong@example.com"  # 트랜잭션 롤백, 그대로
