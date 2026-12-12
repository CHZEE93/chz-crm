"""하네스 자체 검증: 실제 PostgreSQL 18, 매 실행 새 DB, 마이그레이션 적용됨."""

from __future__ import annotations

from alembic.script import ScriptDirectory
from sqlalchemy import Engine, text

from chz_crm.devtools import migrations_check as mc
from chz_crm.shared.db import Database


def test_runs_on_real_postgresql(database: Database, admin_engine: Engine) -> None:
    assert database.engine.dialect.name == "postgresql"
    assert database.engine.dialect.driver == "psycopg"
    with database.engine.connect() as conn:
        version_num = int(conn.execute(text("SHOW server_version_num")).scalar_one())
        dbname = conn.execute(text("SELECT current_database()")).scalar_one()
    with admin_engine.connect() as conn:  # crm_app은 alembic_version 권한이 없다(관찰은 관리자)
        head = conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()
    assert version_num >= 180000
    assert dbname.startswith("crm_test_")
    # 번호를 하드코딩하지 않는다(병행 브랜치 재번호): 저장소의 단일 head와 같으면 된다
    assert head == ScriptDirectory.from_config(mc.alembic_config()).get_current_head()


def test_default_harness_connects_as_crm_app(settings, runtime_credentials) -> None:  # type: ignore[no-untyped-def]
    """기본 하네스 접속 역할은 crm_app이다 (F-03 범위 6, rules §2 기준 8)."""
    user, _ = runtime_credentials
    assert user == "crm_app"
    db = Database(settings)
    try:
        with db.engine.connect() as conn:
            assert conn.execute(text("SELECT current_user")).scalar_one() == user
    finally:
        db.dispose()
