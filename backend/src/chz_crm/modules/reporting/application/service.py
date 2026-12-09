"""대시보드 집계 서비스 (V8 C-13). 각 모듈의 `public` 집계 함수를 부르고 응답으로 바꾼다. 읽기 전용(쓰기·감사 없음).

- 기간 `from`/`to`는 기업 시간대의 날짜이고 양끝 포함이다. 종료일 기준 집계는 `[from 00:00, to+1일 00:00)`을 UTC로
  바꿔 바인드한다(dm §5의 "시작 포함·종료 미포함"과 같다). 예상 수주일은 날짜 컬럼이라 그대로 비교한다.
- 금액은 기업 기준 통화 한 묶음의 `Money` 목록(통화 간 합산 없음).
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation import public as quotation
from chz_crm.modules.reporting.application.dto import (
    CLOSE_DEFINITION,
    OWNER_DEFINITION,
    PIPELINE_DEFINITION,
    QUOTATION_DEFINITION,
    ClosedBucket,
    CloseSummary,
    LossReasonSummary,
    OwnerPerformance,
    OwnerSummary,
    PipelineSummary,
    QuotationStatusCount,
    QuotationSummary,
    StageSummary,
)
from chz_crm.modules.sales import public as sales
from chz_crm.shared.api_model import UserRef
from chz_crm.shared.decimals import Money, currency_minor_unit
from chz_crm.shared.errors import ApiError, FieldError
from chz_crm.shared.tenancy import require_tenant, scope_of


def check_period(start: date | None, end: date | None) -> None:
    if start is not None and end is not None and start > end:
        raise ApiError(
            422,
            "VALIDATION_ERROR",
            "Validation failed",
            detail="1개 항목을 확인해 주세요.",
            errors=[
                FieldError(
                    field="from",
                    code="OUT_OF_RANGE",
                    message="시작일은 종료일보다 늦을 수 없습니다.",
                )
            ],
            next_action="FIX_FIELDS",
        )


def _now(session: Session) -> datetime:
    scope = scope_of(session)
    if scope is None:  # pragma: no cover - require_tenant가 먼저 거부
        raise RuntimeError("Unit of Work 세션이 아니다")
    return scope.now


def _bounds(
    session: Session, start: date | None, end: date | None
) -> tuple[datetime | None, datetime | None]:
    """기업 시간대 날짜 [start, end](양끝 포함) → UTC [시작, 종료+1일) 경계."""
    tz = ZoneInfo(iam.company_timezone(session, company_id=require_tenant(session).company_id))

    def midnight(day: date) -> datetime:
        return datetime.combine(day, time(0, 0), tzinfo=tz).astimezone(UTC)

    return (
        midnight(start) if start is not None else None,
        midnight(end + timedelta(days=1)) if end is not None else None,
    )


def _currency(session: Session) -> str:
    return iam.company_base_currency(session, company_id=require_tenant(session).company_id)


def _money(currency: str, value: Decimal) -> list[Money]:
    scale = Decimal(1).scaleb(-currency_minor_unit(currency))
    return [Money(currency=currency, amount=value.quantize(scale))]


def pipeline_summary(
    session: Session, auth: iam.Authorization, start: date | None, end: date | None
) -> PipelineSummary:
    check_period(start, end)
    currency = _currency(session)
    rows = sales.dashboard_open_by_stage(session, auth, close_from=start, close_to=end)
    return PipelineSummary(
        as_of=_now(session),
        definition=PIPELINE_DEFINITION,
        period_from=start,
        period_to=end,
        stages=[
            StageSummary(
                stage_id=r.stage_id,
                stage_key=r.stage_key,
                label=r.label,
                sort_order=r.sort_order,
                count=r.count,
                amounts=_money(currency, r.amount),
            )
            for r in rows
        ],
        total_count=sum(r.count for r in rows),
        total_amounts=_money(currency, sum((r.amount for r in rows), Decimal(0))),
    )


def close_performance(
    session: Session, auth: iam.Authorization, start: date | None, end: date | None
) -> CloseSummary:
    check_period(start, end)
    currency = _currency(session)
    lo, hi = _bounds(session, start, end)
    closed = sales.dashboard_closed_summary(session, auth, start=lo, end=hi)
    codes = iam.code_values(session, [r.code_id for r in closed.lost_reasons])
    decided = closed.won_count + closed.lost_count
    rate = (
        None
        if decided == 0
        else str((Decimal(closed.won_count) / Decimal(decided)).quantize(Decimal("0.0001")))
    )
    return CloseSummary(
        as_of=_now(session),
        definition=CLOSE_DEFINITION,
        period_from=start,
        period_to=end,
        won=ClosedBucket(count=closed.won_count, amounts=_money(currency, closed.won_amount)),
        lost=ClosedBucket(count=closed.lost_count, amounts=_money(currency, closed.lost_amount)),
        success_rate=rate,
        lost_reasons=[
            LossReasonSummary(
                code_id=r.code_id,
                code=codes[r.code_id].code,
                label=codes[r.code_id].label,
                count=r.count,
            )
            for r in closed.lost_reasons
        ],
    )


def owner_performance(
    session: Session, auth: iam.Authorization, start: date | None, end: date | None
) -> OwnerSummary:
    check_period(start, end)
    currency = _currency(session)
    lo, hi = _bounds(session, start, end)
    rows = sales.dashboard_owner_totals(session, auth, start=lo, end=hi)
    names = iam.member_display_names(
        session, company_id=auth.company_id, user_ids=[r.user_id for r in rows]
    )
    owners = [
        OwnerPerformance(
            user=UserRef(id=r.user_id, name=names.get(r.user_id)),
            won_count=r.won_count,
            won_amounts=_money(currency, r.won_amount),
            open_count=r.open_count,
        )
        for r in rows
    ]
    owners.sort(key=lambda o: (-o.won_count, o.user.name or "", str(o.user.id)))
    return OwnerSummary(
        as_of=_now(session),
        definition=OWNER_DEFINITION,
        period_from=start,
        period_to=end,
        owners=owners,
    )


def quotation_summary(session: Session, auth: iam.Authorization) -> QuotationSummary:
    now = _now(session)
    counts = quotation.dashboard_status_counts(session, auth, now)
    return QuotationSummary(
        as_of=now,
        definition=QUOTATION_DEFINITION,
        statuses=[QuotationStatusCount(status=k, count=v) for k, v in counts.items()],
        total_count=sum(counts.values()),
    )
