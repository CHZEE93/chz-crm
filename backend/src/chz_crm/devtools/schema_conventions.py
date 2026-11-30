"""기업 테이블 규약 검사 (data-model §1.1, rules §1, F-02 인수 조건 7).

실제 DB 스키마(마이그레이션 적용 결과)를 읽어 검사한다. 기업 테이블마다:

1. `company_id` 컬럼이 있고 NOT NULL
2. `UNIQUE(company_id, id)` (하위 테이블의 복합 FK 대상)
3. 모든 유일 제약·유일 인덱스에 `company_id` 포함 (PK 제외)
4. `company_id`를 가진 테이블을 가리키는 FK는 복합 FK이고 `company_id → company_id`를 포함
5. 테이블 소유자가 `crm_owner` (런타임 역할이 소유자가 아님, rules §2)

제외: `PRE_COMPANY_TABLES`(rules §1 "RLS 제외", 명시 목록)는 1~4를, `INFRASTRUCTURE_TABLES`는 전부.
`python -m chz_crm.devtools.migrations_check`가 이 검사를 함께 돈다.
"""

from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy import Connection, inspect, text

from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.model import INFRASTRUCTURE_TABLES, PRE_COMPANY_TABLES

COMPANY_COLUMN = "company_id"


def check_schema_conventions(
    conn: Connection,
    *,
    schema: str = "public",
    pre_company_tables: Iterable[str] = PRE_COMPANY_TABLES,
    expected_owner: str | None = OWNER_ROLE,
) -> list[str]:
    insp = inspect(conn)
    exempt = frozenset(pre_company_tables)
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

        for fk in insp.get_foreign_keys(t, schema=schema):
            referred = fk["referred_table"]
            referred_cols = columns.get(referred)
            if referred_cols is None:
                referred_cols = {c["name"]: c for c in insp.get_columns(referred, schema=schema)}
            if COMPANY_COLUMN not in referred_cols:
                continue  # 기업 컬럼이 없는 전역 테이블(app_user, currency)
            pairs = dict(zip(fk["constrained_columns"], fk["referred_columns"], strict=True))
            if pairs.get(COMPANY_COLUMN) != COMPANY_COLUMN or len(pairs) < 2:
                problems.append(
                    f"{t}: FK {fk['constrained_columns']} → {referred}{fk['referred_columns']}가 "
                    "복합 FK (company_id, …)가 아님"
                )
    return problems
