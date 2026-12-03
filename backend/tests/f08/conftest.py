"""F-08 테스트 공용: 기업 생성 시드 함수 `provision_company`로 만드는 fixture, 런타임 역할 Database."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from uuid import UUID

import pytest
from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.modules.iam.public import ensure_system_user
from chz_crm.provisioning import provision_company
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0, guarded, make_settings, role_credentials, role_url
from tests.f04.conftest import (  # noqa: F401 - /auth/me 통합 테스트용 fixture 재사용
    AuthAppFactory,
    create_account,
    login,
    make_auth_app,
)

#: 동시성 테스트의 동시 트랜잭션 수
CONCURRENCY = 12


@dataclass(frozen=True)
class Seeded:
    company_a: UUID
    company_b: UUID
    system_user_id: UUID

    def tenant(self, company_id: UUID) -> TenantContext:
        return TenantContext(company_id=company_id, user_id=self.system_user_id)


def provision(owner_engine: Engine, name: str, **kwargs: object) -> UUID:
    """기업 생성 시드 함수 하나로 기업 + 기준 정보를 만든다 (`crm_owner` + 기업 컨텍스트)."""
    with owner_engine.begin() as conn:
        return provision_company(conn, name=name, now=T0, **kwargs)  # type: ignore[arg-type]


def system_user(owner_engine: Engine) -> UUID:
    with owner_engine.begin() as conn:
        return ensure_system_user(conn, now=T0)


@pytest.fixture(scope="session")
def seeded(test_db_url: URL) -> Seeded:
    """읽기 전용 테스트용 2개 기업(가상) + 시스템 사용자. 이 기업을 바꾸는 테스트는 만들지 않는다."""
    engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    try:
        a = provision(engine, "F08 가상기업 A")
        b = provision(engine, "F08 가상기업 B", timezone="Asia/Tokyo", locale="ja-JP")
        sys_id = system_user(engine)
    finally:
        engine.dispose()
    return Seeded(a, b, sys_id)


@pytest.fixture
def new_company(owner_engine: Engine) -> Callable[..., UUID]:
    """바꾸는 테스트용: 테스트마다 새 기업."""

    def make(name: str = "F08 가상기업", **kwargs: object) -> UUID:
        return provision(owner_engine, name, **kwargs)

    return make


@pytest.fixture
def actor(owner_engine: Engine) -> UUID:
    return system_user(owner_engine)


@pytest.fixture
def wide(test_db_url: URL) -> Iterator[list[Database]]:
    """런타임 역할(crm_app) Database 3개. 풀 크기 상한(보조 풀 5)이 있어 한 Database로는 `CONCURRENCY`개의 독립
    커넥션을 못 쓰므로, 스레드 i는 `wide[i % 3]`를 쓴다(주 풀·보조 풀 모두 스레드마다 별도 커넥션)."""
    databases = [
        guarded(
            Database(
                make_settings(
                    test_db_url,
                    role_credentials(APP_ROLE),
                    app_name=f"crm-test-f08-wide{n}",
                    db_pool_size=CONCURRENCY // 3,
                    db_pool_timeout_seconds=30.0,
                    db_aux_pool_size=CONCURRENCY // 3,
                    db_aux_pool_timeout_seconds=30.0,
                )
            )
        )
        for n in range(3)
    ]
    yield databases
    for db in databases:
        db.dispose()
