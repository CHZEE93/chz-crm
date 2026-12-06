"""트랜잭션 경계 — Unit of Work (rules §5, ADR-009).

**요청 1건 = 트랜잭션 1건.** application 서비스는 `uow.run(fn)` 안에서만 DB를 쓴다.

- `fn`이 값을 돌려주면 커밋한다.
- `fn`이 예외를 던지면 전체 롤백하고 예외를 그대로 올린다. 아무것도 남지 않는다.
- `fn`이 `Rejected`를 돌려주면 **거부 결과 + 커밋**(rules §5 방식 A): 업무 전이 없이 "사실 기록"만 커밋하고
  `Rejected`를 돌려준다. API 계층이 커밋 뒤에 409(기본)로 바꾼다(`Rejected.to_api_error()`).
  커밋 직전 콜백(`on_rejected_commit`)이 먼저 돈다 — 멱등 `IN_PROGRESS` 행 삭제(rules §7 T-3, F-07)를
  붙이는 자리다. 그 뒤 트랜잭션에 **실제로 남는 변경**(같은 트랜잭션에서 삽입 후 삭제한 행은 제외)이 모두
  `__commit_on_rejection__ = True`(사실 기록) 엔터티인지 검사하고, 아니면 `RejectionScopeViolation`으로
  전체 롤백한다. 사실 기록 클래스가 `__rejection_offenders__(session, scope)`를 두면 행 단위로 더 좁힌다
  (`audit_log`: `commit_on_rejection` 행위의 감사만 남을 수 있다, F-06 `chz_crm.shared.audit`).
- 낙관적 잠금 충돌(`version`)은 `VersionConflict`로 바꿔 올린다. HTTP 변환(412)은
  `chz_crm.shared.concurrency`(F-07).
- 세션을 직접 `commit()`할 수 없다(`CrmSession`).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, TypeVar

from fastapi import Depends, Request
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.orm.exc import StaleDataError

from chz_crm.shared.errors import ApiError
from chz_crm.shared.locking import DEFAULT_LOCK_ORDER, LockOrder, LockTracker
from chz_crm.shared.tenancy import SessionScope, TenantContext, bind_scope

T = TypeVar("T")


class VersionConflict(RuntimeError):
    """낙관적 잠금 충돌: 읽은 뒤 다른 트랜잭션이 같은 행을 바꿨다."""

    def __init__(
        self,
        message: str,
        *,
        entity: str | None = None,
        entity_id: Any = None,
        current_version: int | None = None,
    ) -> None:
        super().__init__(message)
        self.entity = entity
        self.entity_id = entity_id
        #: 알 수 있을 때만 채운다. flush 시점 경합(StaleDataError)에서는 None. HTTP 412 `currentVersion`.
        self.current_version = current_version


class _RollbackSignal(Exception):  # 내부 제어 흐름 전용
    pass


class RejectionScopeViolation(RuntimeError):
    """거부+커밋에서 사실 기록이 아닌 엔터티가 바뀌었다(업무 전이 금지)."""


@dataclass(frozen=True)
class Rejected:
    """거부 결과 + 커밋 (rules §5 방식 A). 예: 만료된 견적에 제출 → 만료 이력 커밋 후 409."""

    code: str
    detail: str | None = None
    status: int = 409
    title: str = "Conflict"
    #: True: 사실 기록을 커밋한다. False: 아무것도 남기지 않고(롤백) 거부만 돌려준다.
    effects_committed: bool = True
    #: api §6.2 `nextAction`(예: `QUOTATION_EXPIRED` → `REVISE`)
    next_action: str | None = None

    def to_api_error(self) -> ApiError:
        return ApiError(
            self.status, self.code, self.title, detail=self.detail, next_action=self.next_action
        )


RejectedCommitHook = Callable[[Session, Rejected], None]


def ensure_version(obj: Any, expected: int) -> None:
    """요청이 들고 온 버전과 현재 버전이 다르면 `VersionConflict` (If-Match 해석은 F-07)."""
    current = obj.version
    if current != expected:
        raise VersionConflict(
            f"{type(obj).__name__} 버전 불일치: 현재 {current}, 요청 {expected}",
            entity=type(obj).__name__,
            entity_id=getattr(obj, "id", None),
            current_version=current,
        )


class UnitOfWork:
    def __init__(
        self,
        session_factory: sessionmaker[Session],
        *,
        now: datetime,
        tenant: TenantContext | None,
        lock_order: LockOrder = DEFAULT_LOCK_ORDER,
        strict_locks: bool = True,
    ) -> None:
        if now.tzinfo is None:
            raise ValueError("업무 시각은 tz-aware(UTC) Clock 값이어야 한다")
        self._factory = session_factory
        self.now = now
        self.tenant = tenant
        self._lock_order = lock_order
        self._strict_locks = strict_locks
        self._rejected_hooks: list[RejectedCommitHook] = []
        self.last_scope: SessionScope | None = None

    def on_rejected_commit(self, hook: RejectedCommitHook) -> None:
        """거부+커밋 직전(사실 기록 검사 뒤)에 같은 트랜잭션에서 호출된다."""
        self._rejected_hooks.append(hook)

    def run(self, fn: Callable[[Session], T]) -> T:
        session = self._factory()
        scope = SessionScope(
            tenant=self.tenant,
            now=self.now,
            locks=LockTracker(order=self._lock_order, strict=self._strict_locks),
        )
        bind_scope(session, scope)
        self.last_scope = scope
        result: T
        try:
            with session.begin():
                result = fn(session)
                if isinstance(result, Rejected):
                    if not result.effects_committed:
                        raise _RollbackSignal
                    for hook in self._rejected_hooks:
                        hook(session, result)
                    session.flush()
                    _check_rejection_scope(session, scope)
            return result
        except _RollbackSignal:
            return result
        except StaleDataError as exc:
            raise VersionConflict(str(exc)) from exc
        finally:
            session.close()


def _check_rejection_scope(session: Session, scope: SessionScope) -> None:
    classes = scope.net_changed_classes()
    offenders = [c.__name__ for c in classes if not getattr(c, "__commit_on_rejection__", False)]
    # 사실 기록 테이블이 행 단위로 더 좁힐 수 있다(예: audit_log는 commit_on_rejection 행위의 감사만, F-06)
    for c in classes:
        row_check = getattr(c, "__rejection_offenders__", None)
        if row_check is not None and getattr(c, "__commit_on_rejection__", False):
            offenders.extend(row_check(session, scope))
    offenders.sort()
    if offenders:
        raise RejectionScopeViolation(
            f"거부+커밋에서 사실 기록이 아닌 엔터티가 바뀌었다: {offenders} (rules §5 방식 A)"
        )


def get_unit_of_work(request: Request) -> UnitOfWork:
    """FastAPI 의존성. 기업 컨텍스트는 인증(F-04)이 `request.state.tenant`에 넣는다."""
    from chz_crm.shared.db import Database  # 순환 import 방지

    database: Database = request.app.state.database
    tenant: TenantContext | None = getattr(request.state, "tenant", None)
    return database.unit_of_work(now=request.state.business_now, tenant=tenant)


UnitOfWorkDep = Annotated[UnitOfWork, Depends(get_unit_of_work)]
