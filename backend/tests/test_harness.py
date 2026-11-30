"""하네스 자체 검증: 실제 PostgreSQL 18, 매 실행 새 DB, 마이그레이션 적용됨."""

from __future__ import annotations

from sqlalchemy import text

from chz_crm.shared.db import Database


def test_runs_on_real_postgresql(database: Database) -> None:
    assert database.engine.dialect.name == "postgresql"
    assert database.engine.dialect.driver == "psycopg"
    with database.engine.connect() as conn:
        version_num = int(conn.execute(text("SHOW server_version_num")).scalar_one())
        dbname = conn.execute(text("SELECT current_database()")).scalar_one()
        head = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
    assert version_num >= 180000
    assert dbname.startswith("crm_test_")
    assert head == "0001"


def test_runtime_role_is_configurable(settings, runtime_credentials) -> None:  # type: ignore[no-untyped-def]
    """접속 역할이 설정 값에서 온다 (F-02에서 crm_app/crm_worker로 바꿀 자리)."""
    user, _ = runtime_credentials
    db = Database(settings)
    try:
        with db.engine.connect() as conn:
            assert conn.execute(text("SELECT current_user")).scalar_one() == user
    finally:
        db.dispose()
