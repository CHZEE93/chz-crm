"""DB 엔진·세션.

- **주 풀**: 요청 1건 = 트랜잭션 1건(Unit of Work, F-02)이 쓰는 풀.
- **보조 풀** (rules §5 T-2): 주 풀과 독립된 작은 풀. 업무 트랜잭션이 주 풀 커넥션을 쥔 채
  독립 트랜잭션(security_event 기록, 채번 사전 할당)을 열 때 쓴다. 주 풀이 가득 차도 막히지 않는다.
  같은 런타임 역할로 접속한다.
- Worker 리더 잠금용 커넥션은 여기가 아니라 `chz_crm.worker.leader`의 풀 밖 전용 커넥션이다 (T-4).

두 풀은 서로 다른 `Engine`(= 서로 다른 `QueuePool`)이고, PostgreSQL `application_name`으로
구분된다(`<app_name>`, `<app_name>-aux`).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import Engine, MetaData, create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from chz_crm.shared.config import Settings
from chz_crm.shared.locking import DEFAULT_LOCK_ORDER, LockOrder
from chz_crm.shared.tenancy import CrmSession, TenantContext
from chz_crm.shared.uow import UnitOfWork

#: 제약 이름 규칙. Alembic 자동 비교가 이름 차이로 흔들리지 않게 고정한다.
NAMING_CONVENTION: dict[str, str] = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    """모든 ORM 모델의 기반. 기업 테이블은 `chz_crm.shared.model.CompanyScoped`를 함께 상속한다."""

    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def _connect_args(settings: Settings, application_name: str) -> dict[str, Any]:
    return {
        "application_name": application_name,
        "connect_timeout": settings.db_connect_timeout_seconds,
    }


def create_main_engine(settings: Settings) -> Engine:
    return create_engine(
        settings.database_url(),
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_pool_max_overflow,
        pool_timeout=settings.db_pool_timeout_seconds,
        pool_pre_ping=True,
        connect_args=_connect_args(settings, settings.app_name),
    )


def create_aux_engine(settings: Settings) -> Engine:
    return create_engine(
        settings.database_url(),
        pool_size=settings.db_aux_pool_size,
        max_overflow=settings.db_aux_pool_max_overflow,
        pool_timeout=settings.db_aux_pool_timeout_seconds,
        pool_pre_ping=True,
        connect_args=_connect_args(settings, f"{settings.app_name}-aux"),
    )


class Database:
    """프로세스당 1개. 주 풀과 보조 풀을 함께 들고 있다.

    업무 코드는 세션을 직접 만들지 않고 `unit_of_work(...)`로 트랜잭션 경계를 연다 (F-02).
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.engine: Engine = create_main_engine(settings)
        self.aux_engine: Engine = create_aux_engine(settings)
        self.session_factory: sessionmaker[Session] = sessionmaker(
            self.engine, class_=CrmSession, expire_on_commit=False
        )
        self.aux_session_factory: sessionmaker[Session] = sessionmaker(
            self.aux_engine, class_=CrmSession, expire_on_commit=False
        )

    def unit_of_work(
        self,
        *,
        now: datetime,
        tenant: TenantContext | None,
        aux: bool = False,
        lock_order: LockOrder = DEFAULT_LOCK_ORDER,
    ) -> UnitOfWork:
        """트랜잭션 1건. `aux=True`는 보조 풀(T-2: security_event·채번 사전 할당의 독립 트랜잭션).

        잠금 규칙 위반은 운영(`env=prod`)에서는 오류 로그, 그 밖에서는 예외로 잡는다.
        """
        return UnitOfWork(
            self.aux_session_factory if aux else self.session_factory,
            now=now,
            tenant=tenant,
            lock_order=lock_order,
            strict_locks=self.settings.env != "prod",
        )

    def dispose(self) -> None:
        self.engine.dispose()
        self.aux_engine.dispose()
