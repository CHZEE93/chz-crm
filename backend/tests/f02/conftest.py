"""F-02 테스트 공용: 샘플 테이블, 2개 기업 컨텍스트, Unit of Work 생성."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from uuid import UUID

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.migration_ops import enable_tenant_rls
from chz_crm.shared.tenancy import TenantContext
from chz_crm.shared.uow import UnitOfWork
from tests.conftest import create_companies, create_users
from tests.f02.sample_models import (
    SAMPLE_LOCK_ORDER,
    SAMPLE_TABLES,
    SampleBase,
    SampleChild,
    SampleParent,
)
from tests.revision_rows import insert_revision


@pytest.fixture(scope="session", autouse=True)
def sample_tables(test_db_url: URL) -> Iterator[None]:
    """샘플 테이블을 crm_owner 소유로 만들고 RLS를 붙인다(관리자 접속 → SET LOCAL ROLE crm_owner).

    F-03부터 기업 테이블은 모두 RLS 대상이다. 샘플도 마이그레이션과 같은 헬퍼(`enable_tenant_rls`)를 쓴다.
    """
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        SampleBase.metadata.create_all(conn, tables=SAMPLE_TABLES)
        for table in SAMPLE_TABLES:
            enable_tenant_rls(table.name, conn)
    yield
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        SampleBase.metadata.drop_all(conn, tables=SAMPLE_TABLES)
    engine.dispose()


@dataclass(frozen=True)
class Companies:
    a: TenantContext
    b: TenantContext


@pytest.fixture
def companies(owner_engine: Engine) -> Companies:
    """매 테스트 새 기업 2개(가상 데이터, 시드 경로로 생성). 테스트 간 데이터가 섞이지 않는다."""
    a, b = create_companies(owner_engine, "샘플 A", "샘플 B")
    ua, ub = create_users(owner_engine, 2)
    return Companies(
        a=TenantContext(company_id=a, user_id=ua),
        b=TenantContext(company_id=b, user_id=ub),
    )


@pytest.fixture
def revisions(owner_engine: Engine, companies: Companies) -> dict[UUID, UUID]:
    """기업 id → 그 기업의 견적 개정 id. `integration_request.source_revision_id` FK(0017) 대상(가상 데이터)."""
    return {t.company_id: insert_revision(owner_engine, t) for t in (companies.a, companies.b)}


UowFactory = Callable[[TenantContext | None], UnitOfWork]


@pytest.fixture
def uow(app_database: Database, clock: FrozenClock) -> UowFactory:
    """crm_app 역할 Unit of Work. 잠금 순서는 샘플 순서."""

    def make(tenant: TenantContext | None) -> UnitOfWork:
        return app_database.unit_of_work(
            now=clock.now(), tenant=tenant, lock_order=SAMPLE_LOCK_ORDER
        )

    return make


def seed_parent(make: UowFactory, tenant: TenantContext, name: str, children: int = 0) -> UUID:
    def fn(s):  # type: ignore[no-untyped-def]
        p = SampleParent(name=name)
        s.add(p)
        s.flush()
        for i in range(children):
            s.add(SampleChild(parent_id=p.id, note=f"{name}-c{i}"))
        return p.id

    result: UUID = make(tenant).run(fn)
    return result


def admin_count(admin_engine: Engine, table: str, company_id: UUID) -> int:
    with admin_engine.connect() as conn:
        value: int = conn.execute(
            text(f"SELECT count(*) FROM {table} WHERE company_id = :c"), {"c": company_id}
        ).scalar_one()
        return value
