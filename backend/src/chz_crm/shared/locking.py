"""상위 행 잠금 헬퍼와 잠금 규칙 검사 (rules §3).

- 전역 잠금 순서(rules §3.1)대로만 잠근다. 같은 테이블의 행 여러 개는 `id` 오름차순.
- **T-1**: `FOR SHARE`로 잠근 행은 같은 트랜잭션에서 갱신하지 않는다. 갱신할 행은 처음부터 `FOR UPDATE`.
- 위반은 `strict`(운영 외 환경 기본값)이면 예외, 아니면 오류 로그만 남긴다(Unit of Work가 정한다).

사용: `lock_rows(session, Opportunity, [opp_id], LockMode.SHARE)`.
잠금 기록은 Unit of Work 세션의 `session.info[LOCK_TRACKER_KEY]`에 있다. 같은 트랜잭션 안에서만 유효하다.
"""

from __future__ import annotations

import enum
import logging
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

logger = logging.getLogger("chz_crm.locking")

LOCK_TRACKER_KEY = "crm.lock_tracker"

#: rules §3.1 전역 잠금 순서. 앞쪽부터 잠근다. 채번(`number_sequence`)은 항상 마지막.
GLOBAL_LOCK_ORDER: tuple[str, ...] = (
    "company_membership",
    "lead",
    "account",
    "opportunity",
    "quotation",
    "quotation_revision",
    "integration_request",
    "number_sequence",
)


class LockMode(enum.StrEnum):
    SHARE = "SHARE"
    UPDATE = "UPDATE"


class LockRuleViolation(RuntimeError):
    """잠금 규칙 위반의 공통 기반."""


class LockOrderViolation(LockRuleViolation):
    """전역 잠금 순서(rules §3.1) 또는 같은 테이블의 id 오름차순을 벗어난 잠금."""


class SharedLockedRowUpdate(LockRuleViolation):
    """T-1: `FOR SHARE`로 잠근 행을 같은 트랜잭션에서 갱신·삭제하거나 `FOR UPDATE`로 승격."""


class UnregisteredLockTarget(LockRuleViolation):
    """잠금 순서에 없는 테이블을 잠그려 함. 순서는 rules §3.1을 고쳐서 넓힌다."""


class LockOrder:
    def __init__(self, tables: Sequence[str]) -> None:
        if len(set(tables)) != len(tables):
            raise ValueError("잠금 순서에 중복 테이블이 있다")
        self.tables = tuple(tables)
        self._rank = {t: i for i, t in enumerate(tables)}

    def rank(self, table: str) -> int:
        try:
            return self._rank[table]
        except KeyError:
            raise UnregisteredLockTarget(
                f"'{table}'은 잠금 순서에 없다 (rules §3.1): {self.tables}"
            ) from None


DEFAULT_LOCK_ORDER = LockOrder(GLOBAL_LOCK_ORDER)


@dataclass
class LockTracker:
    """한 트랜잭션에서 잡은 행 잠금 기록."""

    order: LockOrder = DEFAULT_LOCK_ORDER
    strict: bool = True
    held: dict[tuple[str, UUID], LockMode] = field(default_factory=dict)
    #: 마지막으로 새 잠금을 잡은 위치 (순위, 테이블, 그 호출의 최대 id)
    last: tuple[int, str, UUID] | None = None
    violations: list[str] = field(default_factory=list)

    def violate(self, exc: LockRuleViolation) -> None:
        self.violations.append(str(exc))
        if self.strict:
            raise exc
        logger.error(
            str(exc), extra={"fields": {"event": "lock.rule_violation", "kind": type(exc).__name__}}
        )

    def acquire(self, table: str, ids: Iterable[UUID], mode: LockMode) -> list[UUID]:
        """잠금 전 규칙 검사 후 기록한다. 잠글 id를 오름차순으로 돌려준다."""
        ordered = sorted(set(ids))
        rank = self.order.rank(table)
        new_ids: list[UUID] = []
        for row_id in ordered:
            held = self.held.get((table, row_id))
            if held is None:
                new_ids.append(row_id)
            elif held is LockMode.SHARE and mode is LockMode.UPDATE:
                self.violate(
                    SharedLockedRowUpdate(
                        f"T-1: {table}({row_id})를 FOR SHARE로 잠근 뒤 FOR UPDATE로 승격"
                    )
                )
        if new_ids and self.last is not None:
            last_rank, last_table, last_max = self.last
            if rank < last_rank:
                self.violate(
                    LockOrderViolation(
                        f"잠금 순서 위반: {last_table} 다음에 {table} (rules §3.1 순서 {self.order.tables})"
                    )
                )
            elif rank == last_rank and new_ids[0] <= last_max:
                self.violate(
                    LockOrderViolation(
                        f"잠금 순서 위반: {table}의 행을 id 오름차순으로 잠그지 않음 "
                        f"({new_ids[0]} <= 앞서 잠근 {last_max})"
                    )
                )
        for row_id in new_ids:
            self.held[(table, row_id)] = mode
        if new_ids:
            self.last = (rank, table, new_ids[-1])
        return ordered

    def shared_rows(self, table: str) -> set[UUID]:
        return {i for (t, i), m in self.held.items() if t == table and m is LockMode.SHARE}

    def is_shared(self, table: str, row_id: Any) -> bool:
        return self.held.get((table, row_id)) is LockMode.SHARE


def tracker_of(session: Session) -> LockTracker:
    tracker = session.info.get(LOCK_TRACKER_KEY)
    if not isinstance(tracker, LockTracker):
        raise RuntimeError("행 잠금은 Unit of Work 세션 안에서만 쓴다 (chz_crm.shared.uow)")
    return tracker


def lock_rows[M](session: Session, model: type[M], ids: Iterable[UUID], mode: LockMode) -> list[M]:
    """`SELECT … ORDER BY id FOR SHARE|FOR UPDATE`. 기업 자동 필터가 함께 걸린다.

    돌려주는 행은 잠근 뒤 다시 읽은 값이다(`populate_existing`). 없는 id(다른 기업 포함)는 빠진다.
    """
    table: str = model.__table__.name  # type: ignore[attr-defined]
    ordered = tracker_of(session).acquire(table, ids, mode)
    if not ordered:
        return []
    id_col = model.id  # type: ignore[attr-defined]
    stmt = (
        select(model)
        .where(id_col.in_(ordered))
        .order_by(id_col)
        .with_for_update(read=mode is LockMode.SHARE)
        .execution_options(populate_existing=True)
    )
    return list(session.scalars(stmt).all())


def lock_row[M](session: Session, model: type[M], row_id: UUID, mode: LockMode) -> M | None:
    rows = lock_rows(session, model, [row_id], mode)
    return rows[0] if rows else None
