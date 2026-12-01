"""RLS 메타 검사 (F-03 범위 5, rules §1·§2).

실제 DB 카탈로그(`pg_class`·`pg_policies`·권한)를 읽어 검사한다. 대상 스키마의 테이블마다:

1. **RLS 제외 목록**(rules §1 `PRE_COMPANY_TABLES` + F-04 `login_throttle`, Architect 확정)과 도구 테이블
   (`alembic_version`) 밖의 모든 테이블은
   `ENABLE` + `FORCE ROW LEVEL SECURITY`.
2. 기업 테이블(`company_id` 보유)은 `tenant_isolation` FOR ALL 정책이 있고, `USING`·`WITH CHECK` 식이
   **정확히** `company_id = current_setting('app.company_id')::uuid` (deparse 형태 문자열 일치).
   `company`는 `id = current_setting('app.company_id')::uuid`.
   `missing_ok`·`NULLIF`·`COALESCE`·text 비교로 감싼 식, `TO PUBLIC`이 아닌 대상, RESTRICTIVE는 실패.
3. 그 밖의 정책은 **큐 테이블**(`CROSS_COMPANY_CLAIM_TABLES`)의 Worker 점유 정책 2개만 허용한다
   (`worker_claim_select` FOR SELECT TO crm_worker USING true, `worker_claim_update` FOR UPDATE TO crm_worker
   USING true WITH CHECK true). 목록 밖 정책은 실패 — 허용 정책은 OR로 합쳐져 격리를 넓히기 때문이다.
   예외: 이름 단위 허용 목록 `NAMED_WORKER_POLICIES`(F-07 `idempotency_record` 만료 정리 SELECT·DELETE
   TO crm_worker USING (expires_at < now())).
4. 큐 테이블에서 crm_worker는 테이블 수준 UPDATE 권한이 없고 `id`·`company_id` 컬럼 UPDATE 권한도 없다
   (점유 UPDATE로 기업을 바꾸지 못함).
5. `company`: 런타임 역할에 INSERT·DELETE 권한 없음.
6. 런타임 역할은 SUPERUSER·BYPASSRLS가 아니고 어떤 대상 테이블의 소유자도 아니다.
7. 추가 전용 테이블(`APPEND_ONLY_TABLES`: `audit_log`·`security_event`, F-06): 런타임 역할에 UPDATE·DELETE·TRUNCATE
   권한이 없다(INSERT·SELECT만).

`python -m chz_crm.devtools.migrations_check`가 이 검사를 함께 돈다. 메타 테스트: tests/f03/test_rls_meta.py.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

from sqlalchemy import Connection, text

from chz_crm.shared import rls
from chz_crm.shared.db_roles import RUNTIME_ROLES, WORKER_ROLE
from chz_crm.shared.model import (
    APPEND_ONLY_TABLES,
    COMPANY_TABLE,
    CROSS_COMPANY_CLAIM_TABLES,
    INFRASTRUCTURE_TABLES,
    PRE_COMPANY_TABLES,
)


@dataclass(frozen=True)
class Policy:
    name: str
    permissive: str
    roles: tuple[str, ...]
    cmd: str
    qual: str | None
    with_check: str | None


#: 큐 테이블에 추가로 허용하는 Worker 점유 정책 (이름 → (cmd, qual, with_check))
CLAIM_POLICIES: dict[str, tuple[str, str, str | None]] = {
    rls.CLAIM_SELECT_POLICY: ("SELECT", rls.CLAIM_EXPR_DEPARSED, None),
    rls.CLAIM_UPDATE_POLICY: ("UPDATE", rls.CLAIM_EXPR_DEPARSED, rls.CLAIM_EXPR_DEPARSED),
}

#: 큐 밖 테이블에 이름 단위로 허용하는 Worker 정책 (테이블, 정책 이름) → (cmd, qual, with_check).
#: F-07: `idempotency_record` 만료 정리(rules §7 방식 (a)). 다른 테이블·다른 이름·다른 식은 계속 실패한다.
NAMED_WORKER_POLICIES: dict[tuple[str, str], tuple[str, str, str | None]] = {
    (rls.IDEMPOTENCY_PURGE_TABLE, rls.IDEMPOTENCY_PURGE_SELECT_POLICY): (
        "SELECT",
        rls.IDEMPOTENCY_PURGE_EXPR_DEPARSED,
        None,
    ),
    (rls.IDEMPOTENCY_PURGE_TABLE, rls.IDEMPOTENCY_PURGE_DELETE_POLICY): (
        "DELETE",
        rls.IDEMPOTENCY_PURGE_EXPR_DEPARSED,
        None,
    ),
}


def _policies(conn: Connection, schema: str) -> dict[str, list[Policy]]:
    rows = conn.execute(
        text(
            "SELECT tablename, policyname, permissive, roles::text[] AS roles, cmd, qual, with_check "
            "FROM pg_policies WHERE schemaname = :s ORDER BY tablename, policyname"
        ),
        {"s": schema},
    )
    out: dict[str, list[Policy]] = {}
    for r in rows:
        out.setdefault(str(r.tablename), []).append(
            Policy(
                name=str(r.policyname),
                permissive=str(r.permissive),
                roles=tuple(sorted(r.roles)),
                cmd=str(r.cmd),
                qual=r.qual,
                with_check=r.with_check,
            )
        )
    return out


def check_rls(
    conn: Connection,
    *,
    schema: str = "public",
    rls_exempt_tables: Iterable[str] = PRE_COMPANY_TABLES,
) -> list[str]:
    exempt = frozenset(rls_exempt_tables) | INFRASTRUCTURE_TABLES
    tables = conn.execute(
        text(
            "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity, "
            "pg_get_userbyid(c.relowner) AS owner, "
            "EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid "
            "        AND a.attname = 'company_id' AND NOT a.attisdropped) AS has_company "
            "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE n.nspname = :s AND c.relkind IN ('r', 'p') ORDER BY c.relname"
        ),
        {"s": schema},
    ).all()
    policies = _policies(conn, schema)
    problems: list[str] = []

    for t in tables:
        name = str(t.relname)
        if name in exempt:
            continue
        if not t.relrowsecurity:
            problems.append(f"{name}: ROW LEVEL SECURITY가 꺼져 있다")
        if not t.relforcerowsecurity:
            problems.append(f"{name}: FORCE ROW LEVEL SECURITY가 없다 (소유자 우회)")
        if t.owner in RUNTIME_ROLES:
            problems.append(f"{name}: 런타임 역할 {t.owner}이 소유자다")

        if name == COMPANY_TABLE:
            expected = rls.COMPANY_EXPR_DEPARSED
        elif t.has_company:
            expected = rls.TENANT_EXPR_DEPARSED
        else:
            problems.append(f"{name}: company_id가 없고 RLS 제외 목록에도 없다")
            continue

        table_policies = {p.name: p for p in policies.get(name, [])}
        tenant = table_policies.pop(rls.TENANT_POLICY, None)
        if tenant is None:
            problems.append(f"{name}: 기업 정책 {rls.TENANT_POLICY}이 없다")
        else:
            if tenant.permissive != "PERMISSIVE" or tenant.cmd != "ALL":
                problems.append(f"{name}: {rls.TENANT_POLICY}는 PERMISSIVE FOR ALL이어야 한다")
            if tenant.roles != ("public",):
                problems.append(
                    f"{name}: {rls.TENANT_POLICY} 대상이 PUBLIC이 아니다: {tenant.roles}"
                )
            if tenant.qual != expected:
                problems.append(
                    f"{name}: USING 식이 확정 형태가 아니다: {tenant.qual!r} (기대 {expected!r})"
                )
            if tenant.with_check != expected:
                problems.append(
                    f"{name}: WITH CHECK 식이 확정 형태가 아니다: {tenant.with_check!r} (기대 {expected!r})"
                )

        for p in table_policies.values():
            allowed = (
                CLAIM_POLICIES.get(p.name)
                if name in CROSS_COMPANY_CLAIM_TABLES
                else NAMED_WORKER_POLICIES.get((name, p.name))
            )
            if allowed is None:
                problems.append(
                    f"{name}: 허용 목록 밖 정책 {p.name} ({p.cmd} {p.roles} {p.qual!r})"
                )
                continue
            cmd, qual, with_check = allowed
            if (p.permissive, p.cmd, p.roles, p.qual, p.with_check) != (
                "PERMISSIVE",
                cmd,
                (WORKER_ROLE,),
                qual,
                with_check,
            ):
                problems.append(f"{name}: Worker 정책 {p.name}의 형태가 다르다: {p}")

    present = {str(t.relname) for t in tables}
    for queue in sorted(CROSS_COMPANY_CLAIM_TABLES & present):
        problems.extend(_worker_claim_privilege_problems(conn, schema, queue))
    if COMPANY_TABLE in present:
        for role in RUNTIME_ROLES:
            for priv in ("INSERT", "DELETE", "TRUNCATE"):
                if conn.execute(
                    text("SELECT has_table_privilege(:r, :t, :p)"),
                    {"r": role, "t": f"{schema}.{COMPANY_TABLE}", "p": priv},
                ).scalar_one():
                    problems.append(f"{COMPANY_TABLE}: {role}에 {priv} 권한이 있다")
    for table in sorted(APPEND_ONLY_TABLES & present):
        for role in RUNTIME_ROLES:
            for priv in ("UPDATE", "DELETE", "TRUNCATE"):
                if conn.execute(
                    text("SELECT has_table_privilege(:r, :t, :p)"),
                    {"r": role, "t": f"{schema}.{table}", "p": priv},
                ).scalar_one():
                    problems.append(f"{table}: 추가 전용인데 {role}에 {priv} 권한이 있다")
    problems.extend(_runtime_role_problems(conn))
    return problems


def _worker_claim_privilege_problems(conn: Connection, schema: str, table: str) -> list[str]:
    problems: list[str] = []
    qualified = f"{schema}.{table}"
    table_level = conn.execute(
        text(
            "SELECT EXISTS (SELECT 1 FROM information_schema.table_privileges "
            "WHERE grantee = :r AND table_schema = :s AND table_name = :t "
            "AND privilege_type = 'UPDATE')"
        ),
        {"r": WORKER_ROLE, "s": schema, "t": table},
    ).scalar_one()
    if table_level:
        problems.append(
            f"{table}: {WORKER_ROLE}에 테이블 수준 UPDATE 권한이 있다 (컬럼 권한이어야 한다)"
        )
    for col in rls.CLAIM_IMMUTABLE_COLUMNS:
        if conn.execute(
            text("SELECT has_column_privilege(:r, :t, :c, 'UPDATE')"),
            {"r": WORKER_ROLE, "t": qualified, "c": col},
        ).scalar_one():
            problems.append(
                f"{table}: {WORKER_ROLE}에 {col} UPDATE 권한이 있다 (점유 UPDATE로 기업 변경 가능)"
            )
    return problems


def _runtime_role_problems(conn: Connection) -> list[str]:
    rows = conn.execute(
        text("SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = ANY(:n)"),
        {"n": list(RUNTIME_ROLES)},
    ).all()
    return [
        f"{r.rolname}: SUPERUSER 또는 BYPASSRLS (RLS 우회)"
        for r in rows
        if r.rolsuper or r.rolbypassrls
    ]
