"""기업 테이블 규약 검사 (data-model §1.1, rules §1, F-02 인수 조건 7).

실제 DB 스키마(마이그레이션 적용 결과)를 읽어 검사한다. 기업 테이블마다:

1. `company_id` 컬럼이 있고 NOT NULL
2. `UNIQUE(company_id, id)` (하위 테이블의 복합 FK 대상)
3. 모든 유일 제약·유일 인덱스에 `company_id` 포함 (PK 제외)
4. `company_id`를 가진 테이블을 가리키는 FK는 복합 FK이고 `company_id → company_id`를 포함
5. 테이블 소유자가 `crm_owner` (런타임 역할이 소유자가 아님, rules §2)
6. `company_id → company(id)` FK가 있다 (F-03). 보류 FK 목록(`DEFERRED_FOREIGN_KEYS`)의 누락은 경고, 목록 밖 누락은 실패

제외: `PRE_COMPANY_TABLES`(rules §1 "RLS 제외", 명시 목록)와 `company`(기업 자체)는 1~4·6을,
`INFRASTRUCTURE_TABLES`는 전부. RLS 정책 검사는 `chz_crm.devtools.rls_check`.
`python -m chz_crm.devtools.migrations_check`가 이 검사를 함께 돈다.
"""

from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy import Connection, inspect, text

from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.model import COMPANY_TABLE, INFRASTRUCTURE_TABLES, PRE_COMPANY_TABLES

COMPANY_COLUMN = "company_id"

#: 대상 테이블이 아직 없어 뒤 Task가 붙이는 FK: (테이블, 컬럼) → (참조 테이블, 붙일 Task). 누락은 경고만.
#: 대상 테이블을 만드는 Task가 FK를 붙이고 이 목록에서 지운다.
DEFERRED_FOREIGN_KEYS: dict[tuple[str, str], tuple[str, str]] = {
    (COMPANY_TABLE, "base_currency"): ("currency", "F-08"),
    # 멱등 키 소유 사용자 (rules §7 저장소). F-04는 SET ROLE 없이 부트스트랩 관리자로 추가한다(RLS 테이블 FK 규칙).
    ("idempotency_record", "user_id"): ("app_user", "F-04"),
}


def check_schema_conventions(
    conn: Connection,
    *,
    schema: str = "public",
    pre_company_tables: Iterable[str] = PRE_COMPANY_TABLES,
    expected_owner: str | None = OWNER_ROLE,
    warnings: list[str] | None = None,
    deferred_foreign_keys: dict[tuple[str, str], tuple[str, str]] | None = None,
) -> list[str]:
    """문제 목록을 돌려준다. 보류 FK 누락은 `warnings`에 더한다(실패 아님)."""
    insp = inspect(conn)
    exempt = frozenset(pre_company_tables) | {COMPANY_TABLE}
    deferred = DEFERRED_FOREIGN_KEYS if deferred_foreign_keys is None else deferred_foreign_keys
    warn = warnings if warnings is not None else []
    tables = [t for t in insp.get_table_names(schema=schema) if t not in INFRASTRUCTURE_TABLES]
    columns = {t: {c["name"]: c for c in insp.get_columns(t, schema=schema)} for t in tables}
    problems: list[str] = []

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
        has_company_fk = any(
            fk["constrained_columns"] == [COMPANY_COLUMN]
            and fk["referred_table"] == COMPANY_TABLE
            and fk["referred_columns"] == ["id"]
            for fk in fks
        )
        if not has_company_fk:
            if (t, COMPANY_COLUMN) in deferred:
                warn.append(f"{t}: 보류 FK company_id → {COMPANY_TABLE}(id) 아직 없음")
            else:
                problems.append(f"{t}: FK company_id → {COMPANY_TABLE}(id) 없음")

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

    for (t, col), (referred, task) in sorted(deferred.items()):
        if t not in columns or col not in columns[t]:
            continue
        present = any(
            fk["constrained_columns"] == [col] and fk["referred_table"] == referred
            for fk in insp.get_foreign_keys(t, schema=schema)
        )
        if not present:
            warn.append(f"{t}: 보류 FK {col} → {referred} 아직 없음 ({task})")
    return problems
