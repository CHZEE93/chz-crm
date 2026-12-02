"""RLS 제외 신원 테이블의 키 조건 강제 (rules §1 "RLS 제외 — 쿼리에 `company_id` 또는 `user_id` 조건을 코드로 강제").

`app_user`·`company_membership`·`user_session`에는 RLS가 없다. 그래서 Unit of Work 세션(`CrmSession`)의
ORM 문장(SELECT·UPDATE·DELETE)이 이 테이블을 건드리면, WHERE 절에 **그 테이블의 키 컬럼 = 바인드 값**
(또는 `IN (바인드 값)`) 조건이 있어야 한다. 없으면 `UnscopedIdentityQuery` 오류 — 빈 결과가 아니다.

| 테이블 | 키 컬럼 |
|---|---|
| `app_user` | `id`, `email` |
| `company_membership` | `id`, `user_id`, `company_id` |
| `user_session` | `id`, `token_hash`, `user_id`, `company_id` |
| `login_throttle` | `key_hash` |

- 컬럼끼리 비교(`user_session.user_id = app_user.id`)는 조건으로 치지 않는다(범위를 좁히지 않으므로).
- 관계·지연 컬럼 로드는 원 조회의 PK로 돈다 — 검사하지 않는다.
- flush의 INSERT·UPDATE(행 단위 PK)는 ORM 실행 이벤트를 거치지 않는다 — 대상 행이 이미 키로 정해져 있다.
- 직접 SQL은 `raw_sql_check`가 막는다. 접근 경로는 `identity_repository` 하나다(모듈 밖은 import-linter가 막는다).
"""

from __future__ import annotations

import operator
from typing import Any

from sqlalchemy import event
from sqlalchemy.orm import ORMExecuteState
from sqlalchemy.sql import operators, visitors
from sqlalchemy.sql.elements import BinaryExpression, BindParameter, ColumnClause
from sqlalchemy.sql.expression import TableClause

from chz_crm.shared.tenancy import CrmSession

#: 테이블 → 범위를 좁히는 키 컬럼
IDENTITY_KEYS: dict[str, frozenset[str]] = {
    "app_user": frozenset({"id", "email"}),
    "company_membership": frozenset({"id", "user_id", "company_id"}),
    "user_session": frozenset({"id", "token_hash", "user_id", "company_id"}),
    "login_throttle": frozenset({"key_hash"}),
}
#: 실행 옵션: 키 조건 없는 정리 문장을 이름 단위로 허용한다. 값은 `ALLOWED_SCANS` 중 하나.
IDENTITY_SCAN = "crm_identity_scan"
#: 허용된 정리 문장 → 근거
ALLOWED_SCANS: dict[str, str] = {
    "login_throttle.purge_expired": "끝난 잠금 행·24시간 지난 부분 실패 행 정리, 한 번에 설정 값(기본 100)건",
}

_KEY_OPERATORS = (operator.eq, operators.eq, operators.in_op)


class UnscopedIdentityQuery(RuntimeError):
    """키 조건 없이 RLS 제외 신원 테이블을 조회·갱신·삭제했다."""


def _identity_tables(statement: Any) -> set[str]:
    return {
        elem.name
        for elem in visitors.iterate(statement)
        if isinstance(elem, TableClause) and elem.name in IDENTITY_KEYS
    }


def _is_bind(elem: Any) -> bool:
    if isinstance(elem, BindParameter):
        return True
    # IN (:a, :b) — 바인드 값 목록(Grouping/ClauseList)
    clauses: Any = getattr(getattr(elem, "element", elem), "clauses", None)
    if not clauses:
        return False
    return all(isinstance(c, BindParameter) for c in clauses)


def _key_column(elem: Any, table: str) -> bool:
    return (
        isinstance(elem, ColumnClause)
        and isinstance(elem.table, TableClause)
        and elem.table.name == table
        and elem.name in IDENTITY_KEYS[table]
    )


def scoped_tables(whereclause: Any) -> set[str]:
    """WHERE 절에서 `키 컬럼 = 바인드`(또는 IN) 조건이 걸린 신원 테이블."""
    found: set[str] = set()
    if whereclause is None:
        return found
    for elem in visitors.iterate(whereclause):
        if not isinstance(elem, BinaryExpression) or elem.operator not in _KEY_OPERATORS:
            continue
        for column, value in ((elem.left, elem.right), (elem.right, elem.left)):
            for table in IDENTITY_KEYS:
                if _key_column(column, table) and _is_bind(value):
                    found.add(table)
    return found


def check_statement(statement: Any) -> None:
    tables = _identity_tables(statement)
    if not tables:
        return
    missing = tables - scoped_tables(getattr(statement, "whereclause", None))
    if missing:
        raise UnscopedIdentityQuery(
            f"RLS 제외 테이블 {sorted(missing)}를 키 조건 없이 접근했다 (rules §1: user_id·company_id 등 "
            "키 = 값 조건 필수, iam identity_repository만 사용)"
        )


@event.listens_for(CrmSession, "do_orm_execute")
def _guard_identity_tables(state: ORMExecuteState) -> None:
    if state.is_column_load or state.is_relationship_load:
        return
    if state.is_select or state.is_update or state.is_delete:
        if state.execution_options.get(IDENTITY_SCAN) in ALLOWED_SCANS:
            return
        check_statement(state.statement)
