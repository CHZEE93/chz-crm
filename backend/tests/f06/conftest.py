"""F-06 테스트 공용: 샘플 테이블, 2개 기업, crm_app Unit of Work, 감사 행 조회."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from uuid import UUID

import pytest
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url
from chz_crm.shared.audit import AuditLog
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.migration_ops import enable_tenant_rls
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from chz_crm.shared.uow import UnitOfWork
from tests.conftest import T0, create_companies, create_users
from tests.f04.conftest import make_auth_app  # noqa: F401 - F-04 로그인 앱 픽스처 재사용(F-06 통합 테스트)
from tests.f06.sample_models import F06_TABLES, F06Base


@pytest.fixture(scope="session", autouse=True)
def f06_tables(test_db_url: URL) -> Iterator[None]:
    """샘플 테이블을 crm_owner 소유로 만들고 RLS를 붙인다(마이그레이션과 같은 헬퍼)."""
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        F06Base.metadata.create_all(conn, tables=F06_TABLES)
        for table in F06_TABLES:
            enable_tenant_rls(table.name, conn)
    yield
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        F06Base.metadata.drop_all(conn, tables=F06_TABLES)
    engine.dispose()


@dataclass(frozen=True)
class Companies:
    a: TenantContext
    b: TenantContext
    #: 기업 A의 다른 활성 구성원(이관 시나리오의 새 소유자, V1)
    a_peer: UUID | None = None


def add_memberships(owner_engine: Engine, pairs: list[tuple[UUID, UUID]]) -> None:
    """(기업, 사용자) 활성 membership. 고객 소유자 FK·`lock_assignable_member`가 요구한다(V1 감사 시나리오)."""
    with owner_engine.begin() as conn:
        for company_id, user_id in pairs:
            conn.execute(
                text(
                    "INSERT INTO company_membership (id, company_id, user_id, status, is_default, "
                    "created_at, updated_at) VALUES (:id, :c, :u, 'ACTIVE', false, :t, :t)"
                ),
                {"id": new_id(), "c": company_id, "u": user_id, "t": T0},
            )


@pytest.fixture
def companies(owner_engine: Engine) -> Companies:
    a, b = create_companies(owner_engine, "감사 샘플 A", "감사 샘플 B")
    ua, ub, peer = create_users(owner_engine, 3)
    add_memberships(owner_engine, [(a, ua), (b, ub), (a, peer)])
    return Companies(
        a=TenantContext(company_id=a, user_id=ua),
        b=TenantContext(company_id=b, user_id=ub),
        a_peer=peer,
    )


UowFactory = Callable[[TenantContext | None], UnitOfWork]


@pytest.fixture
def uow(app_database: Database, clock: FrozenClock) -> UowFactory:
    """crm_app 역할 Unit of Work (주 풀)."""

    def make(tenant: TenantContext | None) -> UnitOfWork:
        return app_database.unit_of_work(now=clock.now(), tenant=tenant)

    return make


def audit_rows(
    make: UowFactory, tenant: TenantContext, entity_id: UUID | None = None
) -> list[AuditLog]:
    """런타임 역할 + 기업 컨텍스트로 감사 행을 읽는다(RLS·자동 필터 적용)."""

    def fn(s):  # type: ignore[no-untyped-def]
        q = select(AuditLog).order_by(AuditLog.occurred_at, AuditLog.id)
        if entity_id is not None:
            q = q.where(AuditLog.entity_id == entity_id)
        return list(s.scalars(q))

    rows: list[AuditLog] = make(tenant).run(fn)
    return rows


def admin_audit_count(admin_engine: Engine, company_id: UUID) -> int:
    """검증 보조(관리자, RLS 우회): 실제로 남은 행 수."""
    with admin_engine.connect() as conn:
        value: int = conn.execute(
            text("SELECT count(*) FROM audit_log WHERE company_id = :c"), {"c": company_id}
        ).scalar_one()
        return value


@pytest.fixture(autouse=True)
def _admin_audit_owner_engine(owner_engine: Engine) -> Iterator[None]:
    """V9 관리 감사 시나리오가 기본 역할을 시드하는 데 쓴다(시드 경로 전용 연결)."""
    from tests.admin import audit_scenarios

    audit_scenarios.OWNER_ENGINE = owner_engine
    yield
    audit_scenarios.OWNER_ENGINE = None
