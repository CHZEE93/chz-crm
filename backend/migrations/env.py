"""Alembic 환경. forward-only (rules §11).

접속: 기본은 환경 변수의 마이그레이션 역할(`CRM_DB_MIGRATION_*`, F-02 이후 crm_owner).
테스트는 `config.attributes["connection"]`으로 열린 커넥션을 넘긴다.
"""

from __future__ import annotations

from logging.config import fileConfig

from alembic import context
from sqlalchemy import Connection, create_engine
from sqlalchemy.pool import NullPool

from chz_crm.models import target_metadata
from chz_crm.shared.config import Settings

config = context.config
if config.config_file_name is not None and config.attributes.get("configure_logger", True):
    fileConfig(config.config_file_name, disable_existing_loggers=False)

COMPARE_OPTS = {"compare_type": True, "compare_server_default": True}


def _run(connection: Connection) -> None:
    context.configure(connection=connection, target_metadata=target_metadata, **COMPARE_OPTS)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    connection = config.attributes.get("connection")
    if connection is not None:
        _run(connection)
        return
    settings = Settings()  # type: ignore[call-arg]
    engine = create_engine(settings.migration_database_url(), poolclass=NullPool)
    with engine.connect() as conn:
        _run(conn)
    engine.dispose()


if context.is_offline_mode():
    raise SystemExit("offline(SQL 생성) 모드는 쓰지 않는다")
run_migrations_online()
