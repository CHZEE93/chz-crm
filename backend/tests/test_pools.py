"""보조 풀(rules §5 T-2)이 주 풀과 독립임을 보인다."""

from __future__ import annotations

import time
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import TimeoutError as PoolTimeout

from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import OWNER_ROLE
from tests.conftest import backend_pids, make_settings


@pytest.fixture
def small_db(test_db_url, runtime_credentials) -> Iterator[Database]:  # type: ignore[no-untyped-def]
    settings = make_settings(
        test_db_url,
        runtime_credentials,
        app_name="crm-pooltest",
        db_pool_size=2,
        db_pool_max_overflow=1,
        db_pool_timeout_seconds=0.5,
        db_aux_pool_size=2,
        db_aux_pool_max_overflow=0,
        db_aux_pool_timeout_seconds=0.5,
    )
    db = Database(settings)
    yield db
    db.dispose()


@pytest.fixture
def scratch_table(admin_engine: Engine) -> Iterator[str]:
    """기업 무관 임시 테이블. crm_owner 소유로 만들어 기본 권한으로 런타임 역할(crm_app)이 쓴다."""
    name = "f01_pool_probe"
    with admin_engine.connect() as conn:
        conn.execute(text(f"SET ROLE {OWNER_ROLE}"))
        conn.execute(text(f"CREATE TABLE {name} (src text NOT NULL)"))
    yield name
    with admin_engine.connect() as conn:
        conn.execute(text(f"DROP TABLE {name}"))


def test_pools_are_distinct_objects_and_sizes(small_db: Database) -> None:
    assert small_db.engine is not small_db.aux_engine
    assert small_db.engine.pool is not small_db.aux_engine.pool
    assert small_db.engine.pool.size() == 2  # type: ignore[attr-defined]
    assert small_db.aux_engine.pool.size() == 2  # type: ignore[attr-defined]


def test_aux_pool_works_when_main_pool_exhausted(small_db: Database, admin_engine: Engine) -> None:
    held = [small_db.engine.connect() for _ in range(3)]  # pool_size 2 + overflow 1 = 가득
    try:
        for c in held:
            c.execute(text("SELECT 1"))
        t0 = time.monotonic()
        with pytest.raises(PoolTimeout):
            small_db.engine.connect()
        assert time.monotonic() - t0 < 3

        t0 = time.monotonic()
        with small_db.aux_engine.connect() as aux:
            assert aux.execute(text("SELECT 1")).scalar_one() == 1
        assert time.monotonic() - t0 < 1.0  # 주 풀을 기다리지 않는다

        assert len(backend_pids(admin_engine, "crm-pooltest")) == 3
        assert len(backend_pids(admin_engine, "crm-pooltest-aux")) == 1
    finally:
        for c in held:
            c.close()


def test_main_pool_works_when_aux_pool_exhausted(small_db: Database) -> None:
    held = [small_db.aux_engine.connect() for _ in range(2)]
    try:
        for c in held:
            c.execute(text("SELECT 1"))
        with pytest.raises(PoolTimeout):
            small_db.aux_engine.connect()
        with small_db.engine.connect() as main:
            assert main.execute(text("SELECT 1")).scalar_one() == 1
    finally:
        for c in held:
            c.close()


def test_aux_transaction_commits_independently_of_main_rollback(
    small_db: Database, scratch_table: str, admin_engine: Engine
) -> None:
    """업무 트랜잭션이 롤백돼도 보조 풀 트랜잭션(security_event 용도)의 기록은 남는다."""
    with small_db.session_factory() as main:
        main.execute(text(f"INSERT INTO {scratch_table} VALUES ('main')"))
        main_pid = main.execute(text("SELECT pg_backend_pid()")).scalar_one()
        with small_db.aux_session_factory.begin() as aux:
            aux.execute(text(f"INSERT INTO {scratch_table} VALUES ('aux')"))
            aux_pid = aux.execute(text("SELECT pg_backend_pid()")).scalar_one()
        main.rollback()
    assert main_pid != aux_pid
    with admin_engine.connect() as conn:
        rows = conn.execute(text(f"SELECT src FROM {scratch_table}")).scalars().all()
    assert rows == ["aux"]
