"""마이그레이션 공통 작업 (rules §2·§11).

- `ensure_roles(conn)`: DB 역할 3종을 만들거나 속성·비밀번호를 환경 변수 값으로 맞춘다(0002).
  역할 생성은 부트스트랩 관리자(슈퍼유저) 접속으로 실행한다.
- `run_as_owner()`: 이후 DDL을 `crm_owner` 역할로 실행한다(`SET LOCAL ROLE`). 테이블을 만드는 모든
  마이그레이션은 `upgrade()` 첫 줄에서 부른다. 그래야 테이블 소유자가 `crm_owner`가 되고, 0002의 기본 권한
  (`ALTER DEFAULT PRIVILEGES FOR ROLE crm_owner`)으로 런타임 역할에 DML 권한이 붙는다.
  빠뜨리면 규약 검사(`schema_conventions`, 소유자 검사)가 실패한다.
- `enable_tenant_rls(table)`: 새 기업 테이블에 RLS 정책 + FORCE를 붙인다(F-03). `create_table` 직후 한 줄.
- `enable_company_rls()`, `enable_worker_claim(table)`: `company`·큐 테이블 전용(F-03 마이그레이션 0004).
- `enable_idempotency_purge()`: `idempotency_record` 전용 crm_worker 만료 정리 정책(F-07 마이그레이션 0005).
- `make_append_only(table)`: 런타임 역할의 UPDATE·DELETE·TRUNCATE 권한 회수
  (추가 전용, F-06 0008: `audit_log`·`security_event`).
- `create_company(conn, …)`: 기업 생성(마이그레이션·시드 경로, `crm_owner` + 그 기업 컨텍스트).
- `add_foreign_keys_as_bootstrap(...)`: 이미 있는 RLS 테이블에 FK 추가(rules §11 — `SET ROLE` 없이 부트스트랩 관리자).
- `assume_owner_role(conn)`: 시드 명령이 부트스트랩 관리자로 접속했을 때 `SET LOCAL ROLE crm_owner`.
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from alembic import op
from psycopg import sql
from sqlalchemy import Connection, text

from chz_crm.shared import rls
from chz_crm.shared.db_roles import (
    OWNER_ROLE,
    ROLE_ATTRIBUTES,
    RUNTIME_ROLES,
    WORKER_ROLE,
    role_secrets_from_env,
)
from chz_crm.shared.tenancy import set_db_company_context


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


def assume_owner_role(conn: Connection) -> None:
    """열린 트랜잭션에서 `crm_owner`로 전환한다(이미 `crm_owner` 접속이면 그대로). 시드 경로 전용."""
    if not conn.in_transaction():
        raise RuntimeError("SET LOCAL ROLE은 트랜잭션 안에서만 효과가 있다")
    if conn.execute(text("SELECT current_user")).scalar_one() != OWNER_ROLE:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))


def add_foreign_keys_as_bootstrap(foreign_keys: Sequence[tuple[str, str, str, str]]) -> None:
    """이미 만들어진 RLS 테이블에 단순 FK `(name, table, column, referred_table)` → `referred_table(id)`를 건다.

    rules §11 "나중에 추가하는 FK의 검증": 기존 행 검증 쿼리도 FORCE RLS를 받으므로 **`SET ROLE` 없이
    부트스트랩 관리자(슈퍼유저, RLS 우회)로** 실행해 모든 기업 행을 검증한다. 기업 컨텍스트를 설정해 통과시키면
    다른 기업의 고아 행이 있어도 검증된 것으로 표시된다(F-03 보고서 §5-2) — 그 방식은 쓰지 않는다.
    앞에서 `run_as_owner()`를 불렀으면 역할을 되돌리고(`RESET ROLE`), 슈퍼유저가 아니면 실패한다.
    호출 뒤 테이블 DDL을 더 하려면 `run_as_owner()`를 다시 부른다.
    """
    op.execute("RESET ROLE")
    bind = op.get_bind()
    is_super = bind.execute(
        text(
            "SELECT r.rolsuper FROM pg_roles r "
            "WHERE r.rolname = current_user AND current_user = session_user"
        )
    ).scalar_one_or_none()
    if not is_super:
        raise RuntimeError(
            "기존 RLS 테이블의 FK 추가는 부트스트랩 관리자(슈퍼유저) 접속으로 실행한다 (rules §11)"
        )
    for name, table, column, referred in foreign_keys:
        op.create_foreign_key(name, table, referred, [column], ["id"])


# ---------------------------------------------------------------- RLS (F-03)


def _run_statements(statements: list[str], conn: Connection | None) -> None:
    for stmt in statements:
        if conn is None:
            op.execute(stmt)
        else:
            conn.execute(text(stmt))


def enable_tenant_rls(table: str, conn: Connection | None = None) -> None:
    """기업 테이블에 RLS를 붙인다: ENABLE + FORCE + `tenant_isolation`(USING·WITH CHECK).

    새 기업 테이블을 만드는 마이그레이션에서 `create_table` 직후 한 줄로 부른다::

        op.create_table("quotation", ...)
        enable_tenant_rls("quotation")

    `conn`을 주면 그 커넥션에서 실행한다(테스트 샘플 테이블용). 소유자(`crm_owner`)로 실행해야 한다.

    주의(F-03 실행 확인): RLS가 붙은 테이블에 **기존 행이 있는 상태로 FK를 나중에 추가**하면, 기존 행 검증
    쿼리가 FORCE RLS를 받는다. 컨텍스트가 없으면 42704로 실패하고, 어떤 기업 컨텍스트를 설정해 통과시키면
    **다른 기업 행은 검증되지 않은 채 `convalidated = true`가 된다**. FK는 `create_table` 안에서 함께 만들거나,
    기존 테이블이면 `SET ROLE` 없이 부트스트랩 관리자(슈퍼유저, RLS 우회)로 추가한다.
    """
    _run_statements(rls.tenant_rls_statements(table), conn)


def enable_company_rls(conn: Connection | None = None) -> None:
    """`company` 테이블 RLS (정책 식 `id = current_setting('app.company_id')::uuid`)."""
    _run_statements(rls.company_rls_statements(), conn)


def enable_idempotency_purge(conn: Connection | None = None) -> None:
    """`idempotency_record`에 crm_worker 만료 정리 정책(SELECT·DELETE `expires_at < now()`)을 더한다.

    `enable_tenant_rls("idempotency_record")` 뒤에 부른다. 다른 테이블에는 쓰지 않는다(`rls_check`가 이름·식
    단위 허용 목록으로 검사한다).
    """
    _run_statements(rls.idempotency_purge_statements(), conn)


def enable_worker_claim(table: str, conn: Connection | None = None) -> None:
    """큐 테이블에 crm_worker 점유 정책(교차 기업 SELECT/UPDATE)을 더하고,
    crm_worker의 UPDATE 권한을 `id`·`company_id`를 뺀 컬럼으로 좁힌다(점유 UPDATE로 기업 변경 차단).

    큐 테이블에 컬럼을 더하는 마이그레이션은 이 함수를 다시 불러 컬럼 권한을 맞춘다
    (`rls_check`가 crm_worker의 테이블 수준 UPDATE·`company_id` UPDATE 권한을 실패로 잡는다).

    멱등이다(F-02c): 점유 정책은 지우고(`DROP POLICY IF EXISTS`) 다시 만들어 항상 한 벌이고, UPDATE 권한은
    테이블 수준 REVOKE(컬럼 권한까지 회수) 뒤 현재 컬럼 목록으로 다시 준다. 처음 부를 때(0004)는 지울 정책이
    없어 결과가 이전과 같다.

    **열린 트랜잭션 안에서만** 부른다(Architect 권고, V6 C-10): 정책 삭제·재생성과 권한 회수·재부여가 한 트랜잭션이어야
    중간 상태(정책 없음·UPDATE 권한 없음)가 다른 세션에 보이지 않는다. 트랜잭션 밖(autocommit)이면 실패한다.
    """
    bind_check = conn if conn is not None else op.get_bind()
    if not bind_check.in_transaction():
        raise RuntimeError(f"enable_worker_claim({table})는 열린 트랜잭션 안에서만 부른다")
    _run_statements(rls.worker_claim_reset_statements(table), conn)
    _run_statements(rls.worker_claim_statements(table), conn)
    bind = conn if conn is not None else op.get_bind()
    columns = [
        str(r[0])
        for r in bind.execute(
            text(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND table_name = :t ORDER BY ordinal_position"
            ),
            {"t": table},
        )
    ]
    updatable = [c for c in columns if c not in rls.CLAIM_IMMUTABLE_COLUMNS]
    if not updatable:
        raise RuntimeError(f"{table}: 컬럼을 찾지 못했다")
    _exec(
        bind,
        sql.SQL("REVOKE UPDATE ON {} FROM {}").format(
            sql.Identifier(table), sql.Identifier(WORKER_ROLE)
        ),
    )
    _exec(
        bind,
        sql.SQL("GRANT UPDATE ({}) ON {} TO {}").format(
            sql.SQL(", ").join(sql.Identifier(c) for c in updatable),
            sql.Identifier(table),
            sql.Identifier(WORKER_ROLE),
        ),
    )


APPEND_ONLY_PRIVILEGES = ("UPDATE", "DELETE", "TRUNCATE")


def make_append_only(table: str, conn: Connection | None = None) -> None:
    """추가 전용 테이블: 런타임 역할(crm_app·crm_worker)의 UPDATE·DELETE·TRUNCATE 권한을 회수한다.

    0002의 기본 권한(`ALTER DEFAULT PRIVILEGES`)이 새 테이블에 UPDATE·DELETE를 붙이므로 `create_table` 뒤에
    명시적으로 부른다. 소유자(`crm_owner`)로 실행한다. 대상은 `model.APPEND_ONLY_TABLES`이고
    `rls_check`가 권한이 남아 있으면 실패로 잡는다.
    """
    bind = conn if conn is not None else op.get_bind()
    _exec(
        bind,
        sql.SQL("REVOKE {} ON {} FROM {}").format(
            sql.SQL(", ").join(sql.SQL(p) for p in APPEND_ONLY_PRIVILEGES),
            sql.Identifier(table),
            sql.SQL(", ").join(sql.Identifier(r) for r in RUNTIME_ROLES),
        ),
    )


# ---------------------------------------------------------------- 기업 생성 (마이그레이션·시드 경로)


def create_company(
    conn: Connection,
    *,
    company_id: UUID,
    name: str,
    base_currency: str = "KRW",
    timezone: str = "Asia/Seoul",
    locale: str = "ko-KR",
) -> None:
    """기업 행을 만든다. 마이그레이션·시드 경로 전용 (런타임 역할은 company INSERT 권한이 없다).

    - 열린 트랜잭션 안에서 `crm_owner`로 실행한다(부트스트랩 관리자 접속이면 먼저 `SET LOCAL ROLE crm_owner`).
      `crm_owner`도 FORCE RLS를 받으므로(BYPASSRLS 없음), 이 함수가 그 기업의 컨텍스트
      (`set_config('app.company_id', …, true)`)를 설정한 뒤 INSERT한다. 정책 `WITH CHECK`를 그대로 통과한다.
    - 반환 뒤에도 트랜잭션의 기업 컨텍스트는 이 기업이다. 같은 트랜잭션에서 그 기업의 시드 행을 이어서 넣을
      수 있다. 다른 기업으로 넘어가면 다시 컨텍스트를 설정한다(`create_company` 또는 `set_db_company_context`).
    """
    role = conn.execute(text("SELECT current_user")).scalar_one()
    if role != OWNER_ROLE:
        raise RuntimeError(f"기업 생성은 {OWNER_ROLE}로 실행한다 (현재 {role})")
    set_db_company_context(conn, company_id)
    conn.execute(
        text(
            "INSERT INTO company (id, name, base_currency, timezone, locale) "
            "VALUES (:id, :name, :cur, :tz, :loc)"
        ),
        {"id": company_id, "name": name, "cur": base_currency, "tz": timezone, "loc": locale},
    )
