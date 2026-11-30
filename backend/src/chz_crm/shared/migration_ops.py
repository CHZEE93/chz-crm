"""마이그레이션 공통 작업 (rules §2·§11).

- `ensure_roles(conn)`: DB 역할 3종을 만들거나 속성·비밀번호를 환경 변수 값으로 맞춘다(0002).
  역할 생성은 부트스트랩 관리자(슈퍼유저) 접속으로 실행한다.
- `run_as_owner()`: 이후 DDL을 `crm_owner` 역할로 실행한다(`SET LOCAL ROLE`). 테이블을 만드는 모든
  마이그레이션은 `upgrade()` 첫 줄에서 부른다. 그래야 테이블 소유자가 `crm_owner`가 되고, 0002의 기본 권한
  (`ALTER DEFAULT PRIVILEGES FOR ROLE crm_owner`)으로 런타임 역할에 DML 권한이 붙는다.
  빠뜨리면 규약 검사(`schema_conventions`, 소유자 검사)가 실패한다.
"""

from __future__ import annotations

from alembic import op
from psycopg import sql
from sqlalchemy import Connection, text

from chz_crm.shared.db_roles import (
    OWNER_ROLE,
    ROLE_ATTRIBUTES,
    RUNTIME_ROLES,
    role_secrets_from_env,
)


def _exec(conn: Connection, statement: sql.Composable) -> None:
    """비밀번호처럼 바인드 파라미터를 받지 않는 유틸리티 문장을 클라이언트 측 인용으로 실행한다."""
    raw = conn.connection.dbapi_connection
    if raw is None:
        raise RuntimeError("DBAPI 커넥션이 없다")
    with raw.cursor() as cur:  # type: ignore[attr-defined]
        cur.execute(statement)


def ensure_roles(conn: Connection) -> None:
    existing = {
        row[0]
        for row in conn.execute(
            text("SELECT rolname FROM pg_roles WHERE rolname = ANY(:names)"),
            {"names": [OWNER_ROLE, *RUNTIME_ROLES]},
        )
    }
    for secret in role_secrets_from_env():
        verb = "ALTER" if secret.role in existing else "CREATE"
        _exec(
            conn,
            sql.SQL(f"{verb} ROLE {{}} WITH {ROLE_ATTRIBUTES} PASSWORD {{}}").format(
                sql.Identifier(secret.role), sql.Literal(secret.password)
            ),
        )
    # 런타임 역할이 소유자 역할을 상속·전환하지 못하게 한다(이전에 부여됐더라도 제거).
    for runtime in RUNTIME_ROLES:
        _exec(
            conn,
            sql.SQL("REVOKE {} FROM {}").format(
                sql.Identifier(OWNER_ROLE), sql.Identifier(runtime)
            ),
        )


def run_as_owner() -> None:
    op.execute(f"SET LOCAL ROLE {OWNER_ROLE}")
