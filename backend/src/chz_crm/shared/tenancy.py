"""기업 컨텍스트와 세션 수준 자동 처리 (data-model §2, rules §1·§2·§6).

Unit of Work 세션(`CrmSession`)에 아래를 건다. 개별 쿼리·개별 서비스는 신경 쓰지 않는다.

1. **자동 기업 필터** (`do_orm_execute`): ORM 조회·갱신·삭제에 `company_id = <컨텍스트 기업>` 조건을
   붙인다(`with_loader_criteria`, 조인·별칭·하위 쿼리·관계 로드 포함). 기업 컨텍스트 없이 기업 테이블을
   조회하면 빈 결과가 아니라 `TenantContextMissing` 오류. ORM 일괄 INSERT(`insert(Model)`)는 금지(`session.add`).
   한계: 엔터티가 아닌 Core 테이블 객체(`Model.__table__`)로 만든 FROM에는 조건이 붙지 않는다 — 컨텍스트
   없으면 오류는 나지만, 있으면 걸러지지 않는다. 그래서 `__table__` 직접 사용은 `raw_sql_check`가 잡는다.
2. **DB 기업 컨텍스트** (`after_begin`): 트랜잭션이 시작된 **뒤에** `set_config('app.company_id', …, true)`
   (= `SET LOCAL`)를 실행한다. 세션 수준 `SET`은 쓰지 않는다. 트랜잭션이 끝나면 값이 사라진다.
3. **공통 컬럼** (`before_flush`): 새 행의 `id`(UUIDv7)·`company_id`·`created_*`·`updated_*`
   (큐 테이블은 비어 있는 `next_attempt_at`도), 변경 행의 `updated_*`를 컨텍스트·Clock 값으로 채운다.
   `company_id`가 컨텍스트와 다르거나 바뀌면 오류.
4. **T-1 검사** (`before_flush`, `do_orm_execute`): `FOR SHARE`로 잠근 행의 갱신·삭제를 잡는다.
5. 거부+커밋 검사용으로 flush된 엔터티 종류를 기록한다(`chz_crm.shared.uow`).

RLS 정책(F-03)의 식은 `company_id = current_setting('app.company_id')::uuid` 그대로 쓴다.
`missing_ok`·`NULLIF`·`COALESCE`·text 비교로 감싸지 않는다(기술 사실 확인서 D-1: 감싸면 미설정이 0행으로
조용히 통과한다). 이 모듈은 그 식을 만들거나 감싸는 헬퍼를 제공하지 않는다.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, cast
from uuid import UUID

from sqlalchemy import Connection, event, inspect, text
from sqlalchemy.orm import ORMExecuteState, Session, SessionTransaction, with_loader_criteria
from sqlalchemy.orm.unitofwork import UOWTransaction
from sqlalchemy.sql import visitors
from sqlalchemy.sql.expression import TableClause

from chz_crm.shared.locking import LOCK_TRACKER_KEY, LockTracker, SharedLockedRowUpdate
from chz_crm.shared.model import (
    CROSS_COMPANY_CLAIM_TABLES,
    PRE_COMPANY_TABLES,
    ClaimQueued,
    CompanyScoped,
    new_id,
)

logger = logging.getLogger("chz_crm.tenancy")

SCOPE_KEY = "crm.scope"
#: 실행 옵션: Worker 큐 점유(교차 기업). 큐 테이블(CROSS_COMPANY_CLAIM_TABLES)에만 허용된다.
CROSS_COMPANY_CLAIM = "crm_cross_company_claim"
#: DB 기업 컨텍스트 GUC 이름 (rules §2). F-03 RLS 정책이 같은 이름을 읽는다.
DB_COMPANY_SETTING = "app.company_id"


class TenantError(RuntimeError):
    """기업 경계 규칙 위반의 공통 기반."""


class TenantContextMissing(TenantError):
    """기업 컨텍스트 없이 기업 테이블에 접근."""


class CompanyMismatch(TenantError):
    """행의 company_id가 컨텍스트 기업과 다르거나, 기존 행의 company_id를 바꾸려 함."""


class TenantGuardError(TenantError):
    """자동 필터를 우회하는 사용(ORM 일괄 INSERT, 큐 밖 교차 기업 점유 등)."""


@dataclass(frozen=True)
class TenantContext:
    """요청(또는 Worker 작업 1건)의 기업과 행위자. 행위자는 시스템 작업이면 시드된 시스템 사용자."""

    company_id: UUID
    user_id: UUID


@dataclass
class SessionScope:
    tenant: TenantContext | None
    #: 이 작업 단위의 업무 시각 (rules §6: 요청 시작 시 1회 취득한 Clock 값)
    now: datetime
    locks: LockTracker
    #: 이 트랜잭션에서 flush된 행 (클래스, PK). 거부+커밋 검사용.
    inserted: set[tuple[type, tuple[Any, ...]]] = field(default_factory=set)
    updated: set[tuple[type, tuple[Any, ...]]] = field(default_factory=set)
    deleted: set[tuple[type, tuple[Any, ...]]] = field(default_factory=set)
    #: ORM 일괄 UPDATE/DELETE 문장이 건드린 클래스(행 단위로 알 수 없어 그대로 변경으로 본다)
    bulk_changed: set[type] = field(default_factory=set)

    def net_changed_classes(self) -> set[type]:
        """트랜잭션 끝에 실제로 남는 변경의 클래스. 같은 트랜잭션에서 삽입 후 삭제한 행은 제외."""
        net = (self.inserted - self.deleted) | (self.updated - self.deleted)
        net |= self.deleted - self.inserted
        return {cls for cls, _ in net} | self.bulk_changed


class CrmSession(Session):
    """Unit of Work가 만드는 세션. 직접 `commit()`할 수 없다(요청 1건 = 트랜잭션 1건)."""

    def commit(self) -> None:
        if SCOPE_KEY in self.info:
            raise RuntimeError(
                "Unit of Work 세션은 직접 commit하지 않는다. UnitOfWork.run()이 끝날 때 커밋된다."
            )
        super().commit()


def scope_of(session: Session) -> SessionScope | None:
    scope = session.info.get(SCOPE_KEY)
    return scope if isinstance(scope, SessionScope) else None


def bind_scope(session: Session, scope: SessionScope) -> None:
    session.info[SCOPE_KEY] = scope
    session.info[LOCK_TRACKER_KEY] = scope.locks


def require_tenant(session: Session) -> TenantContext:
    scope = scope_of(session)
    if scope is None or scope.tenant is None:
        raise TenantContextMissing("기업 컨텍스트가 없다")
    return scope.tenant


def set_db_company_context(connection: Connection, company_id: UUID) -> None:
    """현재 트랜잭션에만 `app.company_id`를 설정한다 (`SET LOCAL`과 같은 `set_config(…, true)`).

    트랜잭션 밖(AUTOCOMMIT)에서는 효과가 없으므로 오류로 막는다(기술 사실 확인서 PG-2).
    """
    if connection.get_isolation_level() == "AUTOCOMMIT":
        raise TenantError("AUTOCOMMIT 커넥션에는 기업 컨텍스트를 설정할 수 없다 (SET LOCAL 무효)")
    if not connection.in_transaction():
        raise TenantError("기업 컨텍스트는 트랜잭션 시작 뒤에만 설정한다")
    if company_id.int == 0:
        # nil UUID는 Worker 멱등 정리 전용 sentinel이다(worker/idempotency_purge.py). 기업 컨텍스트로 쓰지 않는다.
        raise TenantError("nil UUID는 기업 컨텍스트로 설정할 수 없다")
    connection.execute(
        text("SELECT set_config(:name, :value, true)"),
        {"name": DB_COMPANY_SETTING, "value": str(company_id)},
    )


def _tenant_mappers(state: ORMExecuteState) -> list[Any]:
    return [m for m in state.all_mappers if issubclass(m.class_, CompanyScoped)]


def _tenant_tables(state: ORMExecuteState, mappers: list[Any]) -> set[str]:
    """문장이 건드리는 기업 테이블. 열 목록에 엔터티가 없는 경우(`select(func.count()).select_from(M)`,
    하위 쿼리·EXISTS 등)도 잡으려고 문장 트리 전체에서 `company_id` 컬럼이 있는 테이블을 찾는다."""
    names = {m.local_table.name for m in mappers}
    if state.is_column_load or state.is_relationship_load:
        return names
    for elem in visitors.iterate(cast(visitors.ExternallyTraversible, state.statement)):
        if (
            isinstance(elem, TableClause)
            and elem.name not in PRE_COMPANY_TABLES
            and "company_id" in elem.c
        ):
            names.add(elem.name)
    return names


@event.listens_for(CrmSession, "do_orm_execute")
def _tenant_filter(state: ORMExecuteState) -> None:
    mappers = _tenant_mappers(state)
    tables = _tenant_tables(state, mappers)
    if not tables:
        return
    session = state.session
    scope = scope_of(session)

    if state.is_insert:
        raise TenantGuardError(
            f"기업 테이블 ORM 일괄 INSERT 금지 ({sorted(tables)}): session.add()를 쓴다"
        )

    if scope is not None and (state.is_update or state.is_delete):
        scope.bulk_changed.update(m.class_ for m in mappers)
        shared = [t for t in tables if scope.locks.shared_rows(t)]
        if shared:
            scope.locks.violate(
                SharedLockedRowUpdate(f"T-1: FOR SHARE로 잠근 행이 있는 {shared}에 일괄 갱신·삭제")
            )

    tenant = scope.tenant if scope is not None else None
    if tenant is None:
        if state.execution_options.get(CROSS_COMPANY_CLAIM):
            outside = tables - CROSS_COMPANY_CLAIM_TABLES
            if outside or not (state.is_select or state.is_update):
                raise TenantGuardError(
                    f"교차 기업 점유는 큐 테이블 SELECT/UPDATE만 허용: {sorted(tables)}"
                )
            return
        raise TenantContextMissing(
            f"기업 컨텍스트 없이 기업 테이블 접근: {sorted(tables)} (빈 결과가 아니라 오류)"
        )

    if state.is_column_load or state.is_relationship_load:
        return  # 원 조회의 조건이 propagate_to_loaders로 전파된다
    company_id = tenant.company_id
    state.statement = state.statement.options(
        with_loader_criteria(
            CompanyScoped,
            lambda cls: cls.company_id == company_id,
            include_aliases=True,
        )
    )


@event.listens_for(CrmSession, "after_begin")
def _set_db_context(
    session: Session, transaction: SessionTransaction, connection: Connection
) -> None:
    scope = scope_of(session)
    if scope is not None and scope.tenant is not None:
        set_db_company_context(connection, scope.tenant.company_id)


@event.listens_for(CrmSession, "before_flush")
def _fill_common_columns(
    session: Session, flush_context: UOWTransaction, instances: object
) -> None:
    scope = scope_of(session)
    for obj in session.new:
        if not isinstance(obj, CompanyScoped):
            continue
        if scope is None or scope.tenant is None:
            raise TenantContextMissing(f"기업 컨텍스트 없이 {type(obj).__name__} 삽입")
        tenant = scope.tenant
        if obj.company_id is None:
            obj.company_id = tenant.company_id
        elif obj.company_id != tenant.company_id:
            raise CompanyMismatch(
                f"{type(obj).__name__}.company_id({obj.company_id})가 컨텍스트 기업과 다르다"
            )
        if obj.id is None:
            obj.id = new_id()
        obj.created_at = obj.updated_at = scope.now
        obj.created_by = obj.updated_by = tenant.user_id
        if isinstance(obj, ClaimQueued) and obj.next_attempt_at is None:
            obj.next_attempt_at = scope.now  # 생성 시각(Clock) — data-model §3.4

    for obj in session.dirty:
        if not session.is_modified(obj):
            continue
        if not isinstance(obj, CompanyScoped):
            continue
        if scope is None or scope.tenant is None:
            raise TenantContextMissing(f"기업 컨텍스트 없이 {type(obj).__name__} 변경")
        if inspect(obj).attrs.company_id.history.has_changes():
            raise CompanyMismatch(f"{type(obj).__name__}.company_id는 바꿀 수 없다")
        _check_shared(scope, obj, "갱신")
        obj.updated_at = scope.now
        obj.updated_by = scope.tenant.user_id

    for obj in session.deleted:
        if scope is not None and isinstance(obj, CompanyScoped):
            _check_shared(scope, obj, "삭제")


def _row_key(obj: object) -> tuple[type, tuple[Any, ...]]:
    mapper = inspect(type(obj))
    return type(obj), tuple(mapper.primary_key_from_instance(obj))


@event.listens_for(CrmSession, "after_flush")
def _record_flushed_rows(session: Session, flush_context: UOWTransaction) -> None:
    # after_flush에서 new/dirty/deleted는 flush 전 상태이고 PK는 채워져 있다.
    scope = scope_of(session)
    if scope is None:
        return
    scope.inserted.update(_row_key(o) for o in session.new)
    scope.updated.update(_row_key(o) for o in session.dirty if session.is_modified(o))
    scope.deleted.update(_row_key(o) for o in session.deleted)


def _check_shared(scope: SessionScope, obj: CompanyScoped, verb: str) -> None:
    table: str = obj.__table__.name  # type: ignore[attr-defined]
    if scope.locks.is_shared(table, obj.id):
        scope.locks.violate(
            SharedLockedRowUpdate(f"T-1: FOR SHARE로 잠근 {table}({obj.id})를 {verb}")
        )
