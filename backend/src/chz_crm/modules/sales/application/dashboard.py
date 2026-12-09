"""대시보드용 영업기회 집계 조회(읽기 전용, V8 C-13, dm §5).

- 행 범위는 영업기회 목록과 같은 스코프 함수(`OPPORTUNITY_SCOPE`, `opportunity.read`)를 거친다: 영업 담당자 OWN,
  영업 관리자 COMPANY. 기업 조건은 RLS·자동 기업 필터가 먼저 건다.
- 집계는 SQL `GROUP BY`. 금액은 기업 기준 통화(기회에는 통화 컬럼이 없다, dm §3.2)로 한 묶음이다.
- 기간 경계는 호출하는 쪽이 UTC로 계산해 넘긴다(시각은 바인드, SQL `now()` 없음).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, Select, func, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application.opportunity_access import OPPORTUNITY_SCOPE
from chz_crm.modules.sales.infrastructure.models import PipelineStage
from chz_crm.modules.sales.infrastructure.opportunity_models import LOST, OPEN, WON, Opportunity

ZERO = Decimal(0)

type AnySelect = Select[*tuple[Any, ...]]


@dataclass(frozen=True)
class StageTotal:
    stage_id: UUID
    stage_key: str
    label: str
    sort_order: int
    count: int
    amount: Decimal


@dataclass(frozen=True)
class LossReasonCount:
    code_id: UUID
    count: int


@dataclass(frozen=True)
class ClosedSummary:
    won_count: int
    won_amount: Decimal
    lost_count: int
    lost_amount: Decimal
    lost_reasons: list[LossReasonCount]


@dataclass(frozen=True)
class OwnerTotal:
    user_id: UUID
    won_count: int
    won_amount: Decimal
    open_count: int


def _scoped(session: Session, authorization: iam.Authorization, stmt: AnySelect) -> AnySelect:
    return OPPORTUNITY_SCOPE.resolve(authorization).apply(stmt)


def open_by_stage(
    session: Session,
    authorization: iam.Authorization,
    *,
    close_from: date | None,
    close_to: date | None,
) -> list[StageTotal]:
    """진행(OPEN) 기회의 현재 단계별 건수·예상 금액 합. 날짜 필터는 `expected_close_date`(양끝 포함).

    날짜 필터가 있으면 예상 수주일이 없는 기회는 빠진다. 단계 순서(`sort_order`)대로, 진행 단계는 건수 0도 포함한다.
    """
    stmt = (
        select(
            PipelineStage.id,
            PipelineStage.stage_key,
            PipelineStage.label,
            PipelineStage.sort_order,
            func.count(Opportunity.id),
            func.coalesce(func.sum(Opportunity.expected_amount), ZERO),
        )
        .select_from(PipelineStage)
        .join(
            Opportunity,
            (Opportunity.stage_id == PipelineStage.id)
            & (Opportunity.company_id == PipelineStage.company_id)
            & (Opportunity.status == OPEN)
            & _scope_condition(authorization)
            & _close_date_condition(close_from, close_to),
            isouter=True,
        )
        .where(PipelineStage.category == OPEN, PipelineStage.is_active.is_(True))
        .group_by(
            PipelineStage.id, PipelineStage.stage_key, PipelineStage.label, PipelineStage.sort_order
        )
        .order_by(PipelineStage.sort_order, PipelineStage.id)
    )
    return [
        StageTotal(sid, key, label, order, int(n), Decimal(total or 0))
        for sid, key, label, order, n, total in session.execute(stmt).all()
    ]


def _scope_condition(authorization: iam.Authorization) -> ColumnElement[bool]:
    return OPPORTUNITY_SCOPE.resolve(authorization).condition


def _close_date_condition(close_from: date | None, close_to: date | None) -> ColumnElement[bool]:
    cond = Opportunity.status == OPEN  # 항상 참인 자리(OPEN 외 조건은 위 join이 이미 건다)
    if close_from is not None:
        cond = cond & (Opportunity.expected_close_date >= close_from)
    if close_to is not None:
        cond = cond & (Opportunity.expected_close_date <= close_to)
    return cond


def closed_summary(
    session: Session,
    authorization: iam.Authorization,
    *,
    start: datetime | None,
    end: datetime | None,
) -> ClosedSummary:
    """종료(`closed_at` ∈ [start, end)) Won·Lost 건수·금액과 Lost 사유별 건수. Won 금액 = `won_amount`, Lost 금액 =
    `expected_amount`. 재개된 기회는 OPEN이라 자동 제외."""
    stmt = (
        select(
            Opportunity.status,
            func.count(Opportunity.id),
            func.coalesce(
                func.sum(func.coalesce(Opportunity.won_amount, Opportunity.expected_amount, ZERO)),
                ZERO,
            ),
        )
        .where(Opportunity.status.in_((WON, LOST)))
        .group_by(Opportunity.status)
    )
    stmt = _closed_window(_scoped(session, authorization, stmt), start, end)
    totals = {status: (int(n), Decimal(total)) for status, n, total in session.execute(stmt).all()}

    reasons_stmt = (
        select(Opportunity.loss_reason_code, func.count(Opportunity.id))
        .where(Opportunity.status == LOST)
        .group_by(Opportunity.loss_reason_code)
        .order_by(func.count(Opportunity.id).desc(), Opportunity.loss_reason_code)
    )
    reasons_stmt = _closed_window(_scoped(session, authorization, reasons_stmt), start, end)
    reasons = [
        LossReasonCount(code, int(n))
        for code, n in session.execute(reasons_stmt).all()
        if code is not None
    ]
    won = totals.get(WON, (0, ZERO))
    lost = totals.get(LOST, (0, ZERO))
    return ClosedSummary(won[0], won[1], lost[0], lost[1], reasons)


def _closed_window(stmt: AnySelect, start: datetime | None, end: datetime | None) -> AnySelect:
    if start is not None:
        stmt = stmt.where(Opportunity.closed_at >= start)
    if end is not None:
        stmt = stmt.where(Opportunity.closed_at < end)
    return stmt


def owner_totals(
    session: Session,
    authorization: iam.Authorization,
    *,
    start: datetime | None,
    end: datetime | None,
) -> list[OwnerTotal]:
    """담당자별 성공(Won) 건수·금액(종료 시 담당자 `closed_owner_user_id`, 기간 `closed_at`)과 현재 진행 건수
    (`owner_user_id`, 기간 무관). 두 값 중 하나라도 있는 담당자만."""
    won_stmt = (
        select(
            Opportunity.closed_owner_user_id,
            func.count(Opportunity.id),
            func.coalesce(func.sum(Opportunity.won_amount), ZERO),
        )
        .where(Opportunity.status == WON)
        .group_by(Opportunity.closed_owner_user_id)
    )
    won_stmt = _closed_window(_scoped(session, authorization, won_stmt), start, end)
    open_stmt = (
        select(Opportunity.owner_user_id, func.count(Opportunity.id))
        .where(Opportunity.status == OPEN)
        .group_by(Opportunity.owner_user_id)
    )
    open_stmt = _scoped(session, authorization, open_stmt)
    won = {uid: (int(n), Decimal(total or 0)) for uid, n, total in session.execute(won_stmt).all()}
    opened = {uid: int(n) for uid, n in session.execute(open_stmt).all()}
    return [
        OwnerTotal(uid, *won.get(uid, (0, ZERO)), opened.get(uid, 0))
        for uid in sorted(won.keys() | opened.keys(), key=str)
        if uid is not None
    ]
