"""테스트 하네스: 실제 PostgreSQL (SQLite 금지, architecture §7).

- 세션 시작 시 빈 테스트 데이터베이스를 새로 만들고 `alembic upgrade head`를 적용한다. 끝나면 지운다.
- 관리자 접속(`CRM_TEST_DB_ADMIN_*`)은 DB 생성·관찰(pg_stat_activity, pg_terminate_backend)용이다.
- 기본 `settings`/`database` 픽스처의 접속 역할은 `CRM_TEST_DB_RUNTIME_USER/PASSWORD`(비우면 관리자).
- **런타임 역할 픽스처 (F-02, M-1)**: `app_database`(crm_app), `worker_database`(crm_worker),
  `app_engine`, `worker_engine`. 관리자 접속은 슈퍼유저라 RLS·격리 검증 근거가 될 수 없다(기술 사실 PG-3,
  rules §2 기준 8). 격리·권한 테스트는 반드시 이 픽스처를 쓴다.
- 역할 비밀번호(`CRM_DB_OWNER/APP/WORKER_PASSWORD`)가 환경 변수에 없으면 실행마다 무작위 값을 만들어 쓴다.
  역할은 클러스터 전역이므로, 같은 클러스터의 개발 DB와 함께 쓸 때는 .env 값을 그대로 넘긴다(compose test).
"""

from __future__ import annotations

import os
import secrets
from collections.abc import Iterator
from datetime import UTC, datetime

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url, temporary_database, upgrade_head
from chz_crm.main import create_app
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE, PASSWORD_ENV, WORKER_ROLE

T0 = datetime(2026, 11, 30, 0, 0, tzinfo=UTC)

for _env in PASSWORD_ENV.values():
    if not os.environ.get(_env):
        os.environ[_env] = secrets.token_urlsafe(24)


def _require_env() -> None:
    missing = [
        k for k in ("CRM_TEST_DB_ADMIN_USER", "CRM_TEST_DB_ADMIN_PASSWORD") if k not in os.environ
    ]
    if missing:
        pytest.exit(
            f"테스트는 실제 PostgreSQL이 필요하다. 환경 변수 누락: {missing}. "
            "`docker compose --profile test run --rm test` 로 실행한다.",
            returncode=2,
        )


@pytest.fixture(scope="session")
def test_db_url() -> Iterator[URL]:
    _require_env()
    with temporary_database(prefix="crm_test") as url:
        upgrade_head(url)
        yield url


@pytest.fixture(scope="session")
def runtime_credentials() -> tuple[str, str]:
    """런타임 역할 접속 자리 (F-02에서 crm_app / crm_worker로 채운다)."""
    user = os.environ.get("CRM_TEST_DB_RUNTIME_USER") or os.environ["CRM_TEST_DB_ADMIN_USER"]
    password = (
        os.environ.get("CRM_TEST_DB_RUNTIME_PASSWORD") or os.environ["CRM_TEST_DB_ADMIN_PASSWORD"]
    )
    return user, password


def make_settings(url: URL, credentials: tuple[str, str], **overrides: object) -> Settings:
    user, password = credentials
    values: dict[str, object] = {
        "env": "test",
        "app_name": "crm-test",
        "db_host": url.host,
        "db_port": url.port,
        "db_name": url.database,
        "db_user": user,
        "db_password": password,
        "db_migration_user": os.environ["CRM_TEST_DB_ADMIN_USER"],
        "db_migration_password": os.environ["CRM_TEST_DB_ADMIN_PASSWORD"],
        "db_pool_size": 3,
        "db_pool_max_overflow": 0,
        "db_pool_timeout_seconds": 2.0,
        "db_aux_pool_size": 2,
        "db_aux_pool_max_overflow": 0,
        "db_aux_pool_timeout_seconds": 2.0,
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


@pytest.fixture
def settings(test_db_url: URL, runtime_credentials: tuple[str, str]) -> Settings:
    return make_settings(test_db_url, runtime_credentials)


@pytest.fixture
def database(settings: Settings) -> Iterator[Database]:
    db = Database(settings)
    yield db
    db.dispose()


@pytest.fixture
def admin_engine(test_db_url: URL) -> Iterator[Engine]:
    """관찰용 관리자 커넥션 (테스트 DB)."""
    engine = create_engine(
        admin_url(test_db_url.database), poolclass=NullPool, isolation_level="AUTOCOMMIT"
    )
    yield engine
    engine.dispose()


@pytest.fixture
def clock() -> FrozenClock:
    return FrozenClock(T0)


@pytest.fixture
def app(settings: Settings, clock: FrozenClock, database: Database) -> FastAPI:
    return create_app(settings, clock=clock, database=database, configure_logs=False)


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


def role_credentials(role: str) -> tuple[str, str]:
    return role, os.environ[PASSWORD_ENV[role]]


def role_url(test_db_url: URL, role: str) -> URL:
    user, password = role_credentials(role)
    return test_db_url.set(username=user, password=password)


@pytest.fixture
def app_database(test_db_url: URL) -> Iterator[Database]:
    """런타임 역할 crm_app으로 접속하는 Database (주 풀 + 보조 풀)."""
    db = Database(make_settings(test_db_url, role_credentials(APP_ROLE), app_name="crm-test-app"))
    yield db
    db.dispose()


@pytest.fixture
def worker_database(test_db_url: URL) -> Iterator[Database]:
    """런타임 역할 crm_worker로 접속하는 Database."""
    db = Database(
        make_settings(test_db_url, role_credentials(WORKER_ROLE), app_name="crm-test-worker")
    )
    yield db
    db.dispose()


@pytest.fixture
def app_engine(app_database: Database) -> Engine:
    return app_database.engine


@pytest.fixture
def worker_engine(worker_database: Database) -> Engine:
    return worker_database.engine


@pytest.fixture
def owner_engine(test_db_url: URL) -> Iterator[Engine]:
    """소유 역할 crm_owner 직접 접속 (DDL 확인용)."""
    engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    yield engine
    engine.dispose()


def backend_pids(engine: Engine, application_name: str) -> list[int]:
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT pid FROM pg_stat_activity "
                "WHERE application_name = :n AND datname = current_database() ORDER BY pid"
            ),
            {"n": application_name},
        ).scalars()
        return list(rows)
