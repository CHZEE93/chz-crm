"""F-03 RLS 스파이크 테스트 공용.

- 모든 판정 쿼리는 런타임 역할(crm_app·crm_worker)로 실행한다(기준 8). 관리자 접속은 샘플 테이블 준비와
  "대상 행이 바뀌지 않았는지" 확인(검증 보조)에만 쓴다.
- 판정 쿼리는 ORM 자동 필터가 붙지 않는 직접 SQL(`text`)로 실행한다 — DB(RLS)만으로 격리되는지 본다.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import Connection, Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import DBAPIError
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE, WORKER_ROLE
from chz_crm.shared.migration_ops import enable_tenant_rls
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext, set_db_company_context
from tests.conftest import (
    T0,
    assert_runtime_role_engine,
    create_companies,
    create_users,
    guarded,
    make_settings,
    role_credentials,
    role_url,
)
from tests.f03.sample_models import F03_TABLES, F03Base
from tests.revision_rows import insert_revision

NOTE = "f03_rls_note"
#: 기업 id → `seeded`가 만든 견적 개정 id(`integration_request.source_revision_id` FK 대상)
SEEDED_REVISIONS: dict[UUID, UUID] = {}
#: 미설정 오류 코드 (rules §2 기준 2·9): 첫 사용 42704, 재사용 커넥션 22P02
NO_CONTEXT_CODES = frozenset({"42704", "22P02"})
INSUFFICIENT_PRIVILEGE = "42501"


@pytest.fixture(scope="session", autouse=True)
def f03_tables(test_db_url: URL) -> Iterator[None]:
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        F03Base.metadata.create_all(conn, tables=F03_TABLES)
        for table in F03_TABLES:
            enable_tenant_rls(table.name, conn)
    yield
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        F03Base.metadata.drop_all(conn, tables=F03_TABLES)
    engine.dispose()


@dataclass(frozen=True)
class Seeded:
    a: TenantContext
    b: TenantContext
    #: 기업별 노트 id
    notes: dict[UUID, list[UUID]]
    #: 기업별 integration_request id
    requests: dict[UUID, list[UUID]]


def _insert_note(conn: Connection, company: TenantContext, body: str) -> UUID:
    nid = new_id()
    conn.execute(
        text(
            f"INSERT INTO {NOTE} (id, company_id, body, created_at, updated_at, created_by, "
            "updated_by) VALUES (:id, :c, :b, :t, :t, :u, :u)"
        ),
        {"id": nid, "c": company.company_id, "b": body, "t": T0, "u": company.user_id},
    )
    return nid


def insert_request(
    conn: Connection, company: TenantContext, key: str, revision_id: UUID | None = None
) -> UUID:
    """큐 행 하나. `revision_id`는 그 기업의 견적 개정(FK, 0017) — 없으면 `seeded`가 만든 개정."""
    rid = new_id()
    conn.execute(
        text(
            "INSERT INTO integration_request (id, company_id, created_at, updated_at, created_by, "
            "updated_by, request_type, target_system, target_id, source_revision_id, "
            "idempotency_key, event_id, commercial_snapshot, commercial_snapshot_hash, "
            "next_attempt_at) VALUES (:id, :c, :t, :t, :u, :u, 'SALES_ORDER', 'ERP', 'erp', "
            ":rev, :k, :ev, '{}'::jsonb, :h, :t)"
        ),
        {
            "id": rid,
            "c": company.company_id,
            "t": T0,
            "u": company.user_id,
            "rev": revision_id or SEEDED_REVISIONS[company.company_id],
            "k": key,
            "ev": new_id(),
            "h": "0" * 64,
        },
    )
    return rid


@pytest.fixture
def seeded(owner_engine: Engine, app_engine: Engine) -> Seeded:
    """기업 2개(시드 경로) + 기업별 노트 3건·큐 행 2건. 업무 행은 crm_app이 자기 기업 컨텍스트로 넣는다."""
    a_id, b_id = create_companies(owner_engine, "RLS 가상기업 A", "RLS 가상기업 B")
    ua, ub = create_users(owner_engine, 2)
    a = TenantContext(company_id=a_id, user_id=ua)
    b = TenantContext(company_id=b_id, user_id=ub)
    for company in (a, b):
        SEEDED_REVISIONS[company.company_id] = insert_revision(owner_engine, company)
    notes: dict[UUID, list[UUID]] = {}
    requests: dict[UUID, list[UUID]] = {}
    for company in (a, b):
        with app_engine.begin() as conn:
            set_db_company_context(conn, company.company_id)
            notes[company.company_id] = [_insert_note(conn, company, f"note-{i}") for i in range(3)]
            requests[company.company_id] = [
                insert_request(conn, company, f"req-{i}") for i in range(2)
            ]
    return Seeded(a=a, b=b, notes=notes, requests=requests)


def sqlstate_of(
    conn: Connection, sql: str, params: Mapping[str, Any] | None = None
) -> tuple[str | None, int | None]:
    """SAVEPOINT 안에서 실행해 (오류 SQLSTATE, 영향 행 수)를 돌려준다. 성공이면 (None, rowcount)."""
    sp = conn.begin_nested()
    try:
        result = conn.execute(text(sql), dict(params or {}))
        rows = result.rowcount
        if result.returns_rows:
            rows = len(result.all())
        sp.commit()
        return None, rows
    except DBAPIError as exc:
        sp.rollback()
        orig = exc.orig
        return (getattr(orig, "sqlstate", None) if orig is not None else None), None


def admin_rows(
    admin_engine: Engine, sql: str, params: Mapping[str, Any] | None = None
) -> list[Any]:
    """검증 보조(슈퍼유저 = RLS 우회): 대상 행이 실제로 바뀌지 않았는지 본다. 판정 쿼리에는 쓰지 않는다."""
    with admin_engine.connect() as conn:
        return list(conn.execute(text(sql), dict(params or {})).all())


SmallDb = Callable[[str, str], Database]


@pytest.fixture
def small_db(test_db_url: URL) -> Iterator[SmallDb]:
    """풀 크기 1(같은 백엔드 PID 재사용 강제)의 런타임 역할 Database 팩토리."""
    made: list[Database] = []

    def make(role: str, app_name: str) -> Database:
        settings: Settings = make_settings(
            test_db_url,
            role_credentials(role),
            app_name=app_name,
            db_pool_size=1,
            db_pool_max_overflow=0,
            db_aux_pool_size=1,
        )
        db = guarded(Database(settings))
        made.append(db)
        return db

    yield make
    for db in made:
        db.dispose()


@pytest.fixture
def fresh_engine(test_db_url: URL) -> Iterator[Callable[[str], Engine]]:
    """매 커넥션이 새 세션(NullPool)인 런타임 역할 엔진 — 컨텍스트를 한 번도 설정하지 않은 세션."""
    made: list[Engine] = []

    def make(role: str) -> Engine:
        engine = assert_runtime_role_engine(
            create_engine(role_url(test_db_url, role), poolclass=NullPool)
        )
        made.append(engine)
        return engine

    yield make
    for e in made:
        e.dispose()


RUNTIME = [APP_ROLE, WORKER_ROLE]


@pytest.fixture
def frozen() -> FrozenClock:
    return FrozenClock(T0)
