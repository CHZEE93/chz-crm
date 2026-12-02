"""테스트 하네스: 실제 PostgreSQL (SQLite 금지, architecture §7).

- 세션 시작 시 빈 테스트 데이터베이스를 새로 만들고 `alembic upgrade head`를 적용한다. 끝나면 지운다.
- 관리자 접속(`CRM_TEST_DB_ADMIN_*`)은 DB 생성·관찰(pg_stat_activity, pg_terminate_backend)용이다.
- **기본 접속은 런타임 역할이다 (F-03, rules §2 기준 8).** 기본 `settings`/`database` 픽스처는 `crm_app`,
  `app_database`/`app_engine`은 `crm_app`, `worker_database`/`worker_engine`은 `crm_worker`로 접속한다.
  이 픽스처들의 엔진은 커넥션을 열 때마다 접속 역할을 검사해, 슈퍼유저·BYPASSRLS·`crm_owner`(또는 그 멤버)면
  즉시 실패한다(`assert_runtime_role_engine`). 관리자 접속은 슈퍼유저라 RLS를 우회한다(기술 사실 PG-3) —
  DB 생성·스키마 준비·관찰(pg_stat_activity, 검증용 행 수 확인)에만 쓰고 격리 판정 근거로 쓰지 않는다.
- 기업 행은 시드 경로(`migration_ops.create_company`: `crm_owner` + 기업 컨텍스트)로만 만든다
  (`create_companies`). 런타임 역할은 `company` INSERT 권한이 없다.
- 역할 비밀번호(`CRM_DB_OWNER/APP/WORKER_PASSWORD`)가 환경 변수에 없으면 실행마다 무작위 값을 만들어 쓴다.
  역할은 클러스터 전역이므로, 같은 클러스터의 개발 DB와 함께 쓸 때는 .env 값을 그대로 넘긴다(compose test).
"""

from __future__ import annotations

import os
import secrets
from collections.abc import Iterator
from datetime import UTC, datetime
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url, temporary_database, upgrade_head
from chz_crm.main import create_app
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE, PASSWORD_ENV, RUNTIME_ROLES, WORKER_ROLE
from chz_crm.shared.migration_ops import create_company
from chz_crm.shared.model import new_id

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
    """기본 하네스 접속 역할 = crm_app (F-03 범위 6, 기준 8). 관리자로 되돌리는 설정은 없다."""
    return role_credentials(APP_ROLE)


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
        # 테스트 전용 값(가상). 실제 키는 환경 변수로만 받는다.
        "login_throttle_key": "test-only-login-throttle-key-0123456789abcdef",
    }
    values.update(overrides)
    return Settings(**values)  # type: ignore[arg-type]


@pytest.fixture
def settings(test_db_url: URL, runtime_credentials: tuple[str, str]) -> Settings:
    return make_settings(test_db_url, runtime_credentials)


@pytest.fixture
def database(settings: Settings) -> Iterator[Database]:
    db = guarded(Database(settings))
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
    db = guarded(
        Database(make_settings(test_db_url, role_credentials(APP_ROLE), app_name="crm-test-app"))
    )
    yield db
    db.dispose()


@pytest.fixture
def worker_database(test_db_url: URL) -> Iterator[Database]:
    """런타임 역할 crm_worker로 접속하는 Database."""
    db = guarded(
        Database(
            make_settings(test_db_url, role_credentials(WORKER_ROLE), app_name="crm-test-worker")
        )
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


# ---------------------------------------------------------------- 런타임 역할 강제 (기준 8)

RUNTIME_ROLE_PROBE = (
    "SELECT current_user, session_user, current_setting('is_superuser'), "
    "(SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user), "
    f"pg_has_role(current_user, '{OWNER_ROLE}', 'MEMBER')"
)


class NotRuntimeRole(AssertionError):
    pass


def check_runtime_role(row: tuple[object, ...]) -> None:
    current, session, is_super, bypass, owner_member = row
    if (
        current not in RUNTIME_ROLES
        or session != current
        or is_super != "off"
        or bypass is not False
        or owner_member is not False
    ):
        raise NotRuntimeRole(
            f"격리 테스트 접속이 런타임 역할이 아니다: current={current} session={session} "
            f"superuser={is_super} bypassrls={bypass} owner_member={owner_member}"
        )


def assert_runtime_role_engine(engine: Engine) -> Engine:
    """엔진이 새 커넥션을 열 때마다 접속 역할을 검사한다(슈퍼유저·BYPASSRLS·소유자면 실패)."""

    @event.listens_for(engine, "connect")
    def _probe(dbapi_conn, _record):  # type: ignore[no-untyped-def]
        with dbapi_conn.cursor() as cur:
            cur.execute(RUNTIME_ROLE_PROBE)
            row = cur.fetchone()
        dbapi_conn.rollback()
        check_runtime_role(tuple(row))

    return engine


def guarded(db: Database) -> Database:
    assert_runtime_role_engine(db.engine)
    assert_runtime_role_engine(db.aux_engine)
    return db


# ---------------------------------------------------------------- 최소 시드: 기업 (F-03 범위 1)


def create_companies(owner_engine: Engine, *names: str) -> list[UUID]:
    """시드 경로로 기업을 만든다: crm_owner 접속 + 기업마다 컨텍스트 설정 후 INSERT (FORCE RLS 통과)."""
    ids = [new_id() for _ in names]
    with owner_engine.begin() as conn:
        for cid, name in zip(ids, names, strict=True):
            create_company(conn, company_id=cid, name=name)
    return ids


@pytest.fixture(scope="session")
def seed_companies(test_db_url: URL) -> tuple[UUID, UUID]:
    """테스트용 최소 시드: 기업 2개 (가상 데이터). 세션 동안 유지된다."""
    engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    try:
        a, b = create_companies(engine, "가상기업 A", "가상기업 B")
    finally:
        engine.dispose()
    return a, b


# ---------------------------------------------------------------- 최소 시드: 사용자 (F-04)


def create_users(owner_engine: Engine, count: int = 1) -> list[UUID]:
    """`app_user` 행을 만든다(로그인 불가: 비밀번호 해시 없음). 기업 테이블의 `created_by`·`updated_by`·
    멱등 기록 `user_id`가 `app_user`를 가리키므로(F-04 FK) 테스트 행위자는 실제 사용자여야 한다.
    `app_user`는 RLS 제외라 기업 컨텍스트 없이 crm_owner로 넣는다."""
    ids = [new_id() for _ in range(count)]
    with owner_engine.begin() as conn:
        for uid in ids:
            conn.execute(
                text(
                    "INSERT INTO app_user (id, email, display_name, status, is_system, "
                    "created_at, updated_at) VALUES (:id, :email, '테스트 사용자', 'ACTIVE', false, :t, :t)"
                ),
                {"id": uid, "email": f"user-{uid}@test.invalid", "t": T0},
            )
    return ids


@pytest.fixture(scope="session")
def seed_user(test_db_url: URL) -> UUID:
    """세션 동안 유지되는 테스트 행위자 1명 (가상 데이터)."""
    engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    try:
        (uid,) = create_users(engine, 1)
    finally:
        engine.dispose()
    return uid


@pytest.fixture(autouse=True)
def _test_only_problem_codes(request: pytest.FixtureRequest) -> Iterator[None]:
    """테스트 전용 코드를 등록 목록에 임시로 더하고 끝나면 되돌린다(OpenAPI 스냅샷에 새지 않게)."""
    from chz_crm.shared import error_codes

    codes, actions = set(error_codes.PROBLEM_CODES), set(error_codes.NEXT_ACTIONS)
    if request.node.get_closest_marker("registry_baseline") is None:
        error_codes.register_problem_codes(
            "SAMPLE_REJECTED",
            "SAMPLE_EXPIRED",
            "QUOTATION_EXPIRED",
            "EXAMPLE_HAS_OPEN_CHILDREN",
            "ACCOUNT_HAS_OPEN_WORK",
            next_actions=["RESOLVE_OPEN_WORK"],
        )
    try:
        yield
    finally:
        error_codes.PROBLEM_CODES.clear()
        error_codes.PROBLEM_CODES.update(codes)
        error_codes.NEXT_ACTIONS.clear()
        error_codes.NEXT_ACTIONS.update(actions)
