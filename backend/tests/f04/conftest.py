"""F-04 테스트 공용: crm_app 런타임 역할 앱(https TestClient — Secure 쿠키), 사용자 시드, 보안 이벤트 기록 대역."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session

from chz_crm.composition import build_hook_registry
from chz_crm.main import create_app
from chz_crm.modules.iam.application.tokens import login_key
from chz_crm.modules.iam.domain.auth import normalize_email
from chz_crm.modules.iam.infrastructure.passwords import hash_password
from chz_crm.modules.iam.public import (
    SECURITY_EVENT_RECORDER,
    SecurityEvent,
    SecurityEventType,
)
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.model import new_id
from tests.conftest import T0, create_companies, guarded, make_settings, role_credentials

PASSWORD = "correct horse battery staple"  # 테스트용 가상 비밀번호
LOGIN = "/api/v1/auth/login"
LOGOUT = "/api/v1/auth/logout"
ME = "/api/v1/auth/me"
#: 브라우저가 같은 출처 POST에 붙이는 Origin (로그인 자기 출처 확인)
SAME_ORIGIN = {"Origin": "https://testserver"}
#: tests.conftest.make_settings의 테스트 전용 실패 제한 키
TEST_THROTTLE_KEY = "test-only-login-throttle-key-0123456789abcdef"


@dataclass
class RecordingRecorder:
    """보안 이벤트 기록 대역(F-06 자리). 받은 세션이 보조 풀인지도 남긴다."""

    events: list[SecurityEvent] = field(default_factory=list)
    engines: list[Any] = field(default_factory=list)
    fail: bool = False

    def record(self, session: Session, event: SecurityEvent) -> None:
        self.engines.append(session.connection().engine)
        if self.fail:
            raise RuntimeError("security_event 기록 실패(대역)")
        self.events.append(event)

    def types(self) -> list[SecurityEventType]:
        return [e.event_type for e in self.events]


@dataclass
class AuthApp:
    app: FastAPI
    client: TestClient
    database: Database
    clock: FrozenClock
    recorder: RecordingRecorder

    def new_client(self) -> TestClient:
        return TestClient(
            self.app,
            base_url="https://testserver",
            headers=SAME_ORIGIN,
            raise_server_exceptions=False,
        )


AuthAppFactory = Callable[..., AuthApp]


@pytest.fixture
def make_auth_app(test_db_url: URL, clock: FrozenClock) -> Iterator[AuthAppFactory]:
    created: list[tuple[Database, TestClient]] = []

    def make(hooks: HookRegistry | None = None, **overrides: Any) -> AuthApp:
        values: dict[str, Any] = {"app_name": "crm-test-f04", "login_ip_max_attempts": 1000}
        values.update(overrides)
        settings = make_settings(test_db_url, role_credentials(APP_ROLE), **values)
        database = guarded(Database(settings))
        recorder = RecordingRecorder()
        if hooks is None:
            hooks = build_hook_registry()
            hooks.register(SECURITY_EVENT_RECORDER, recorder, provider="test")
        app = create_app(
            settings, clock=clock, database=database, configure_logs=False, hooks=hooks
        )
        client = TestClient(
            app, base_url="https://testserver", headers=SAME_ORIGIN, raise_server_exceptions=False
        )
        created.append((database, client))
        return AuthApp(app, client, database, clock, recorder)

    yield make
    for database, client in created:
        client.close()
        database.dispose()


@pytest.fixture
def auth(make_auth_app: AuthAppFactory) -> AuthApp:
    return make_auth_app()


@dataclass(frozen=True)
class Account:
    user_id: UUID
    company_id: UUID
    email: str
    password: str = PASSWORD


def create_account(
    owner_engine: Engine,
    *,
    company_id: UUID | None = None,
    email: str | None = None,
    password: str | None = PASSWORD,
    user_status: str = "ACTIVE",
    membership_status: str = "ACTIVE",
    is_system: bool = False,
    is_default: bool = True,
) -> Account:
    """가상 사용자 + 기본 membership. app_user·company_membership은 RLS 제외라 crm_owner로 바로 넣는다."""
    if company_id is None:
        (company_id,) = create_companies(owner_engine, "F04 가상기업")
    uid = new_id()
    email = email or f"user-{uid}@f04.test"
    with owner_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO app_user (id, email, password_hash, display_name, status, is_system, "
                "created_at, updated_at) VALUES (:id, :e, :h, '가상 사용자', :s, :sys, :t, :t)"
            ),
            {
                "id": uid,
                "e": email,
                "h": hash_password(password) if password is not None else None,
                "s": user_status,
                "sys": is_system,
                "t": T0,
            },
        )
        conn.execute(
            text(
                "INSERT INTO company_membership (id, company_id, user_id, status, is_default, "
                "deactivated_at, created_at, updated_at) VALUES (:id, :c, :u, :s, :d, :da, :t, :t)"
            ),
            {
                "id": new_id(),
                "c": company_id,
                "u": uid,
                "s": membership_status,
                "d": is_default,
                "da": None if membership_status == "ACTIVE" else T0,
                "t": T0,
            },
        )
    return Account(user_id=uid, company_id=company_id, email=email, password=password or "")


@pytest.fixture
def account(owner_engine: Engine) -> Account:
    return create_account(owner_engine)


def login(client: TestClient, account: Account, password: str | None = None) -> Any:
    return client.post(
        LOGIN, json={"email": account.email, "password": password or account.password}
    )


def user_row(admin_engine: Engine, user_id: UUID) -> dict[str, Any]:
    with admin_engine.connect() as conn:
        row = conn.execute(text("SELECT * FROM app_user WHERE id = :id"), {"id": user_id})
        return dict(row.mappings().one())


def sessions_of(admin_engine: Engine, user_id: UUID) -> list[dict[str, Any]]:
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text("SELECT * FROM user_session WHERE user_id = :u ORDER BY created_at"),
            {"u": user_id},
        )
        return [dict(r) for r in rows.mappings()]


def throttle_key(email: str) -> str:
    return login_key(TEST_THROTTLE_KEY, normalize_email(email))


def throttle_row(admin_engine: Engine, email: str) -> dict[str, Any]:
    """그 이메일 키의 실패 제한 상태. 행이 없으면 횟수 0·잠금 없음."""
    with admin_engine.connect() as conn:
        row = (
            conn.execute(
                text("SELECT * FROM login_throttle WHERE key_hash = :k"), {"k": throttle_key(email)}
            )
            .mappings()
            .one_or_none()
        )
    return dict(row) if row is not None else {"failed_count": 0, "locked_until": None}
