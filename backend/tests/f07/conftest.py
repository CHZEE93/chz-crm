"""F-07 테스트 공용: 샘플 테이블, crm_app 역할 앱, 기업 2개 헤더."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url
from chz_crm.main import create_app
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.command import RequestGuards, install_request_guards
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE
from chz_crm.shared.migration_ops import enable_tenant_rls
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import create_companies, create_users, make_settings, role_credentials
from tests.f07.sample_app import F07_TABLES, F07Base, Hooks, build_router

APP_NAME = "crm-test-f07"


@pytest.fixture(scope="session", autouse=True)
def f07_tables(test_db_url: URL) -> Iterator[None]:
    """샘플 테이블을 crm_owner 소유로 만들고 RLS를 붙인다(기본 권한으로 crm_app이 쓴다)."""
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        F07Base.metadata.create_all(conn, tables=F07_TABLES)
        for table in F07_TABLES:
            enable_tenant_rls(table.name, conn)
    yield
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        F07Base.metadata.drop_all(conn, tables=F07_TABLES)
    engine.dispose()


@dataclass(frozen=True)
class Tenant:
    ctx: TenantContext

    @property
    def headers(self) -> dict[str, str]:
        return {
            "X-Test-Company": str(self.ctx.company_id),
            "X-Test-User": str(self.ctx.user_id),
        }


@dataclass(frozen=True)
class Tenants:
    a: Tenant
    b: Tenant


@pytest.fixture
def tenants(owner_engine: Engine) -> Tenants:
    """매 테스트 새 기업 2개(시드 경로로 만든 실제 company 행, 가상 데이터)."""
    a, b = create_companies(owner_engine, "F07 기업 A", "F07 기업 B")
    ua, ub = create_users(owner_engine, 2)
    return Tenants(
        a=Tenant(TenantContext(company_id=a, user_id=ua)),
        b=Tenant(TenantContext(company_id=b, user_id=ub)),
    )


@dataclass
class F07App:
    app: FastAPI
    hooks: Hooks
    database: Database
    client: TestClient

    def new_client(self) -> TestClient:
        """독립 클라이언트(동시 요청용). 요청마다 별도 DB 커넥션(주 풀)을 쓴다."""
        return TestClient(self.app, raise_server_exceptions=False)


AppFactory = Callable[..., F07App]


@pytest.fixture
def make_f07_app(test_db_url: URL, clock: FrozenClock) -> Iterator[AppFactory]:
    """crm_app 런타임 역할로 접속하는 앱 + 샘플 라우터."""
    created: list[tuple[Database, TestClient]] = []

    def make(*, lock_timeout_ms: int = 5000, guards: RequestGuards | None = None) -> F07App:
        settings = make_settings(
            test_db_url,
            role_credentials(APP_ROLE),
            app_name=APP_NAME,
            db_pool_size=5,
            idempotency_lock_timeout_ms=lock_timeout_ms,
        )
        database = Database(settings)
        app = create_app(settings, clock=clock, database=database, configure_logs=False)
        hooks = Hooks()
        app.state.f07_hooks = hooks
        app.include_router(build_router())
        # 인증은 테스트 헤더 대역(sample_app.tenant_from_headers) — 앱의 세션 쿠키 가드(F-04) 대신 상태 기반 기본 가드
        install_request_guards(app, guards or RequestGuards())
        client = TestClient(app, raise_server_exceptions=False)
        created.append((database, client))
        return F07App(app=app, hooks=hooks, database=database, client=client)

    yield make
    for database, client in created:
        client.close()
        database.dispose()


@pytest.fixture
def f07(make_f07_app: AppFactory) -> F07App:
    return make_f07_app()


def item_body(name: str = "샘플", **overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "name": name,
        "quantity": "1.25",
        "unitPrice": "1000",
        "discountRate": "10",
        "total": {"currency": "KRW", "amount": "1126"},
        "occurredAt": "2026-11-30T00:00:00Z",
    }
    body.update(overrides)
    return body


def count_rows(admin: Engine, table: str, company_id: Any, where: str = "") -> int:
    """관찰용 관리자 조회(격리 근거가 아니라 결과 확인)."""
    sql = f"SELECT count(*) FROM {table} WHERE company_id = :c" + (f" AND {where}" if where else "")
    with admin.connect() as conn:
        return int(conn.execute(text(sql), {"c": company_id}).scalar_one())
