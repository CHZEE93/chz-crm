"""마이그레이션 검사 (rules §11, F-01 인수 조건 6): 빈 DB에 전체 적용 + 모델·스키마 일치.

1. 임시 빈 데이터베이스를 만든다(관리자 역할: CREATEDB 권한 필요).
2. `alembic upgrade head`를 적용한다.
3. Alembic 자동 비교(`compare_metadata`)로 ORM metadata와 실제 스키마의 차이를 구한다. 차이가 있으면 실패.
4. 기업 테이블 규약 검사(`schema_conventions`: company_id·UNIQUE(company_id, id)·복합 FK·소유자·company FK)
   와 RLS 메타 검사(`rls_check`: 정책 누락·정책 식 형태·FORCE·Worker 점유 정책). 보류 FK는 경고만 출력.
5. forward-only: 모든 리비전의 `downgrade()`가 NotImplementedError인지, head가 하나인지 확인한다.
6. 임시 데이터베이스를 지운다.

마이그레이션 0002가 DB 역할을 만들므로 `CRM_DB_OWNER_PASSWORD`·`CRM_DB_APP_PASSWORD`·
`CRM_DB_WORKER_PASSWORD`가 필요하다.

실행(CI·로컬): `python -m chz_crm.devtools.migrations_check`
접속: `CRM_TEST_DB_HOST/PORT/ADMIN_USER/ADMIN_PASSWORD/ADMIN_DB` (테스트 하네스와 같은 변수)
"""

from __future__ import annotations

import os
import secrets
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.rls_check import check_rls
from chz_crm.devtools.schema_conventions import check_schema_conventions
from chz_crm.models import target_metadata

BACKEND_ROOT = Path(__file__).resolve().parents[3]
COMPARE_OPTS: dict[str, Any] = {"compare_type": True, "compare_server_default": True}


def admin_url(database: str | None = None) -> URL:
    env = os.environ
    return URL.create(
        "postgresql+psycopg",
        username=env["CRM_TEST_DB_ADMIN_USER"],
        password=env["CRM_TEST_DB_ADMIN_PASSWORD"],
        host=env.get("CRM_TEST_DB_HOST", "localhost"),
        port=int(env.get("CRM_TEST_DB_PORT", "5432")),
        database=database or env.get("CRM_TEST_DB_ADMIN_DB", "postgres"),
    )


def alembic_config(connection: Connection | None = None) -> Config:
    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "migrations"))
    cfg.attributes["configure_logger"] = False
    if connection is not None:
        cfg.attributes["connection"] = connection
    return cfg


@contextmanager
def temporary_database(prefix: str = "crm_migcheck") -> Iterator[URL]:
    name = f"{prefix}_{secrets.token_hex(4)}"
    admin = create_engine(admin_url(), poolclass=NullPool, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    try:
        yield admin_url(name)
    finally:
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


def upgrade_head(url: URL) -> None:
    engine = create_engine(url, poolclass=NullPool)
    with engine.begin() as conn:
        command.upgrade(alembic_config(conn), "head")
    engine.dispose()


def schema_diff(url: URL) -> list[Any]:
    engine = create_engine(url, poolclass=NullPool)
    with engine.connect() as conn:
        mc = MigrationContext.configure(conn, opts=COMPARE_OPTS)
        diff = list(compare_metadata(mc, target_metadata))
    engine.dispose()
    return diff


def forward_only_problems() -> list[str]:
    script = ScriptDirectory.from_config(alembic_config())
    problems: list[str] = []
    heads = script.get_heads()
    if len(heads) != 1:
        problems.append(f"head가 {len(heads)}개: {heads}")
    for rev in script.walk_revisions():
        module = rev.module
        try:
            module.downgrade()
        except NotImplementedError:
            continue
        except Exception as exc:  # pragma: no cover - 예상 밖 구현
            problems.append(f"{rev.revision}: downgrade()가 예외 {type(exc).__name__}")
            continue
        problems.append(f"{rev.revision}: downgrade()가 구현되어 있음 (forward-only 위반)")
    return problems


def convention_problems(url: URL, warnings: list[str] | None = None) -> list[str]:
    engine = create_engine(url, poolclass=NullPool)
    with engine.connect() as conn:
        problems = check_schema_conventions(conn, warnings=warnings)
        problems += [f"rls: {p}" for p in check_rls(conn)]
    engine.dispose()
    return problems


def run_check(warnings: list[str] | None = None) -> list[str]:
    problems = forward_only_problems()
    with temporary_database() as url:
        upgrade_head(url)
        diff = schema_diff(url)
        problems.extend(f"schema diff: {d}" for d in diff)
        problems.extend(f"convention: {p}" for p in convention_problems(url, warnings))
    return problems


def main() -> int:
    warnings: list[str] = []
    problems = run_check(warnings)
    for w in warnings:
        print(f"warning: {w}")
    for p in problems:
        print(p)
    print(f"migrations check: {len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
