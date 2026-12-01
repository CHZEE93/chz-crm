"""기업 테이블 규약 검사 (data-model §1.1, rules §1, F-02 인수 조건 7).

실제 DB 스키마(마이그레이션 적용 결과)를 읽어 검사한다. 기업 테이블마다:

1. `company_id` 컬럼이 있고 NOT NULL
2. `UNIQUE(company_id, id)` (하위 테이블의 복합 FK 대상)
3. 모든 유일 제약·유일 인덱스에 `company_id` 포함 (PK 제외)
4. `company_id`를 가진 테이블을 가리키는 FK는 복합 FK이고 `company_id → company_id`를 포함
5. 테이블 소유자가 `crm_owner` (런타임 역할이 소유자가 아님, rules §2)
6. 규약 FK(`CONVENTION_FOREIGN_KEYS`: `company_id → company`, `created_by`/`updated_by → app_user`)가 있다.
   누락은 실패. 단 보류 FK 목록(`DEFERRED_FOREIGN_KEYS`, phase2-foundation-tasks §2 F-02)에 있으면 경고.
   목록의 개별 항목(예: `integration_request.source_revision_id`)은 누락이면 경고, 이미 걸렸으면
   "목록에서 지울 것" 경고.
7. 모든 인덱스(유일 제약·유일 인덱스 포함)의 선두 컬럼이 `company_id` (rules §1, F-02b).
   - 예외는 이름 단위 허용 목록(`COMPANY_LEADING_EXEMPT_INDEXES`)의 큐 점유 부분 인덱스뿐이다. 목록의 이름은
     정해진 테이블·키 컬럼·부분 인덱스 형태여야 한다(이름만 빌린 다른 인덱스는 실패).
   - PK `(id)`는 이 검사 대상이 아니다: `id uuid PK`는 data-model §1.1이 정한 필수 제약이다.
     `UNIQUE(company_id, id)`는 선두가 `company_id`라 그대로 통과한다. PK가 `(id)`가 아니면 일반 인덱스처럼 검사한다.

제외: `PRE_COMPANY_TABLES`(rules §1 "RLS 제외", 명시 목록)와 `company`(기업 자체)는 1~4·6·7을,
`INFRASTRUCTURE_TABLES`는 전부. RLS 정책 검사는 `chz_crm.devtools.rls_check`.
`python -m chz_crm.devtools.migrations_check`가 이 검사를 함께 돈다.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from sqlalchemy import Connection, inspect, text

from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.model import COMPANY_TABLE, INFRASTRUCTURE_TABLES, PRE_COMPANY_TABLES

COMPANY_COLUMN = "company_id"
#: 보류 FK 목록에서 "모든 기업 테이블"을 뜻하는 자리표시자.
ANY_COMPANY_TABLE = "*"

#: 기업 테이블 규약 FK (data-model §1.1): 컬럼 → 참조 테이블(`id`, 단순 FK).
CONVENTION_FOREIGN_KEYS: dict[str, str] = {
    COMPANY_COLUMN: COMPANY_TABLE,
    "created_by": "app_user",
    "updated_by": "app_user",
}

#: 보류 FK 목록 (phase2-foundation-tasks §2 F-02 "보류 FK 목록"): (테이블, 컬럼) → (참조 테이블, 거는 Task).
#: 이 목록의 누락은 경고만, 목록 밖 누락은 실패. FK를 건 Task가 항목을 지운다.
DEFERRED_FOREIGN_KEYS: dict[tuple[str, str], tuple[str, str]] = {
    (ANY_COMPANY_TABLE, "created_by"): ("app_user", "F-04"),
    (ANY_COMPANY_TABLE, "updated_by"): ("app_user", "F-04"),
    ("integration_request", "source_revision_id"): ("quotation_revision", "PHASE 3"),
    (COMPANY_TABLE, "base_currency"): ("currency", "F-08"),
    # 멱등 키 소유 사용자 (rules §7 저장소). F-04는 SET ROLE 없이 부트스트랩 관리자로 추가한다(RLS 테이블 FK 규칙).
    ("idempotency_record", "user_id"): ("app_user", "F-04"),
}

#: `company_id` 선두 규칙의 예외 — 인덱스 이름 단위 허용 목록 (rules §1·§9, data-model §3.4).
#: 큐 테이블 Worker 교차 기업 점유용 `(status, next_attempt_at)` 부분 인덱스만. 이름 → (테이블, 키 컬럼).
#: 늘리려면 rules §1과 함께 Architect 검토를 받는다.
COMPANY_LEADING_EXEMPT_INDEXES: dict[str, tuple[str, tuple[str, ...]]] = {
    "ix_integration_request_claim": ("integration_request", ("status", "next_attempt_at")),
    "ix_outbox_event_claim": ("outbox_event", ("status", "next_attempt_at")),
}

# 인덱스 키 컬럼(INCLUDE 제외)을 순서대로. 식 컬럼은 NULL.
_INDEX_SQL = text(
    """
    SELECT t.relname AS table_name,
           i.relname AS index_name,
           ix.indisprimary AS is_primary,
           ix.indpred IS NOT NULL AS is_partial,
           ARRAY(
               SELECT a.attname
               FROM unnest((ix.indkey::int2[])[0:ix.indnkeyatts - 1])
                    WITH ORDINALITY AS k(attnum, ord)
               LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
               ORDER BY k.ord
           ) AS columns
    FROM pg_index ix
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = :s
    ORDER BY t.relname, i.relname
    """
)


def _deferred_task(
    deferred: Mapping[tuple[str, str], tuple[str, str]], table: str, column: str, referred: str
) -> str | None:
    for key in ((table, column), (ANY_COMPANY_TABLE, column)):
        entry = deferred.get(key)
        if entry is not None and entry[0] == referred:
            return entry[1]
    return None


def _has_simple_fk(fks: Sequence[Any], column: str, referred: str) -> bool:
    return any(
        fk["constrained_columns"] == [column]
        and fk["referred_table"] == referred
        and fk["referred_columns"] == ["id"]
        for fk in fks
    )


def _index_problems(
    conn: Connection,
    schema: str,
    company_tables: set[str],
    exempt_indexes: Mapping[str, tuple[str, tuple[str, ...]]],
) -> list[str]:
    problems: list[str] = []
    for row in conn.execute(_INDEX_SQL, {"s": schema}):
        table, name = str(row.table_name), str(row.index_name)
        columns = tuple(row.columns)
        allowed = exempt_indexes.get(name)
        if allowed is not None:
            if (table, columns) != allowed or not row.is_partial:
                kind = "부분" if row.is_partial else "전체"
                problems.append(
                    f"{table}: 허용 목록 인덱스 {name}의 형태가 다름 (기대 {allowed[0]}{allowed[1]} "
                    f"부분 인덱스, 실제 {table}{columns} {kind} 인덱스)"
                )
            continue
        if table not in company_tables:
            continue
        if row.is_primary and columns == ("id",):
            continue  # data-model §1.1 `id uuid PK` — 규약상 필수 제약
        if not columns or columns[0] != COMPANY_COLUMN:
            problems.append(f"{table}: 인덱스 {name}{columns}의 선두가 company_id가 아님")
    return problems


def check_schema_conventions(
    conn: Connection,
    *,
    schema: str = "public",
    pre_company_tables: Iterable[str] = PRE_COMPANY_TABLES,
    expected_owner: str | None = OWNER_ROLE,
    warnings: list[str] | None = None,
    deferred_foreign_keys: Mapping[tuple[str, str], tuple[str, str]] | None = None,
    exempt_indexes: Mapping[str, tuple[str, tuple[str, ...]]] | None = None,
) -> list[str]:
    """문제 목록을 돌려준다. 보류 FK 누락은 `warnings`에 더한다(실패 아님)."""
    insp = inspect(conn)
    exempt = frozenset(pre_company_tables) | {COMPANY_TABLE}
    deferred = DEFERRED_FOREIGN_KEYS if deferred_foreign_keys is None else deferred_foreign_keys
    exempt_ix = COMPANY_LEADING_EXEMPT_INDEXES if exempt_indexes is None else exempt_indexes
    warn = warnings if warnings is not None else []
    tables = [t for t in insp.get_table_names(schema=schema) if t not in INFRASTRUCTURE_TABLES]
    columns = {t: {c["name"]: c for c in insp.get_columns(t, schema=schema)} for t in tables}
    problems: list[str] = []
    company_tables: set[str] = set()

    if expected_owner is not None:
        rows = conn.execute(
            text("SELECT tablename, tableowner FROM pg_tables WHERE schemaname = :s"),
            {"s": schema},
        )
        owners = {str(r[0]): str(r[1]) for r in rows}
        for t in tables:
            if owners.get(t) != expected_owner:
                problems.append(f"{t}: 소유자가 {owners.get(t)} (기대 {expected_owner})")

    for t in tables:
        if t in exempt:
            continue
        cols = columns[t]
        company = cols.get(COMPANY_COLUMN)
        if company is None:
            problems.append(f"{t}: company_id 컬럼 없음")
            continue
        company_tables.add(t)
        if company["nullable"]:
            problems.append(f"{t}: company_id가 NULL 허용")

        # 유일 제약은 같은 이름의 유일 인덱스로도 보이므로 컬럼 조합으로 중복을 없앤다.
        uniques = {tuple(u["column_names"]) for u in insp.get_unique_constraints(t, schema=schema)}
        uniques |= {
            tuple(c for c in i["column_names"] if c is not None)
            for i in insp.get_indexes(t, schema=schema)
            if i["unique"]
        }
        if not any(set(u) == {COMPANY_COLUMN, "id"} for u in uniques):
            problems.append(f"{t}: UNIQUE(company_id, id) 없음")
        for u in sorted(uniques):
            if COMPANY_COLUMN not in u:
                problems.append(f"{t}: 유일 제약 {u}에 company_id 없음")

        fks = insp.get_foreign_keys(t, schema=schema)
        for col, referred in CONVENTION_FOREIGN_KEYS.items():
            if col not in cols or _has_simple_fk(fks, col, referred):
                continue
            task = _deferred_task(deferred, t, col, referred)
            if task is not None:
                warn.append(f"{t}: 보류 FK {col} → {referred}(id) 아직 없음 ({task})")
            else:
                problems.append(f"{t}: FK {col} → {referred}(id) 없음")

        for fk in fks:
            referred = fk["referred_table"]
            # PostgreSQL 방언은 기본 스키마(search_path)의 참조 테이블이면 referred_schema가 None이다.
            referred_schema = fk.get("referred_schema") or insp.default_schema_name
            referred_cols = columns.get(referred) if referred_schema == schema else None
            if referred_cols is None:
                referred_cols = {
                    c["name"]: c for c in insp.get_columns(referred, schema=referred_schema)
                }
            if COMPANY_COLUMN not in referred_cols:
                continue  # 기업 컬럼이 없는 전역 테이블(app_user, currency)
            pairs = dict(zip(fk["constrained_columns"], fk["referred_columns"], strict=True))
            if pairs.get(COMPANY_COLUMN) != COMPANY_COLUMN or len(pairs) < 2:
                problems.append(
                    f"{t}: FK {fk['constrained_columns']} → {referred}{fk['referred_columns']}가 "
                    "복합 FK (company_id, …)가 아님"
                )

    # 목록의 개별 항목 (기업 테이블의 규약 FK는 위에서 처리했다)
    for (t, col), (referred, task) in sorted(deferred.items()):
        if t == ANY_COMPANY_TABLE or (t in company_tables and col in CONVENTION_FOREIGN_KEYS):
            continue
        if t not in columns or col not in columns[t]:
            continue
        present = any(
            col in fk["constrained_columns"] and fk["referred_table"] == referred
            for fk in insp.get_foreign_keys(t, schema=schema)
        )
        if present:
            warn.append(f"{t}: 보류 FK {col} → {referred}가 이미 있음 — 보류 목록에서 지울 것")
        else:
            warn.append(f"{t}: 보류 FK {col} → {referred} 아직 없음 ({task})")

    problems.extend(_index_problems(conn, schema, company_tables, exempt_ix))
    return problems
