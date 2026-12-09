"""quotation 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

C-07 금액 계산 (순수 함수, `domain.pricing`):

| 진입점 | 용도 |
|---|---|
| `calculate_quotation(currency, [LineInput(...)])` | 검증 + 행·문서 금액 계산 → `QuotationPricing` |
| `ROUNDING_MODE` · `TAX_CALC_MODE` | 개정에 복사 저장하는 정책 값(`HALF_UP`·`LINE`) |
| `QUANTITY_MAX` 등 한도 상수 | D-9a 한도 |

C-08 견적 계보·개정·라인: API는 `quotation.api.routes`, 상류 훅 구현(탭 건수·`create-quotation`·기준 통화 가드)은
아래 함수로 composition root가 등록한다.
C-09 상태 전이(`application.transitions`)와 보관 가드·Lost 훅·이관 훅 구현.
C-10 수락(`application.acceptance`): 이벤트 `QuotationAccepted`·필수 훅 `QUOTATION_ACCEPTED_HANDLER`(연동이 구현),
단건 연동 요약 훅 `INTEGRATION_SUMMARY_PROVIDER`.
"""

from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.customer.public import AccountArchiveGuard, AccountRelatedCounter
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.domain.pricing import (
    AMOUNT_MAX,
    MAX_LINES,
    QUANTITY_MAX,
    RATE_MAX,
    ROUNDING_MODE,
    TAX_CALC_MODE,
    UNIT_PRICE_MAX,
    LineInput,
    PricedLine,
    PricingFieldError,
    PricingPrecisionError,
    QuotationPricing,
    calculate_quotation,
)
from chz_crm.modules.sales import public as sales
from chz_crm.shared.hooks import HookPoint

# ---------------------------------------------------------------- V6 C-10: 수락 이벤트·훅 (하류 integration이 구현)


@dataclass(frozen=True)
class AcceptedLine:
    """수락 개정의 행(스냅샷 값 그대로). 금액은 저장된 정본(통화 자릿수로 반올림된 값)."""

    line_no: int
    product_id: UUID
    product_code: str
    product_name: str
    uom_code: str
    quantity: Decimal
    unit_price: Decimal
    discount_rate: Decimal
    line_net: Decimal
    tax_rate: Decimal
    line_tax: Decimal


@dataclass(frozen=True)
class QuotationAccepted:
    """도메인 이벤트: 견적 개정 수락(dm §3.3 수락 트랜잭션, rules §4). 상업 스냅샷을 만드는 데 필요한 값을 담는다.

    수락 고객 담당자·증빙 참조는 담지 않는다(이벤트·ERP 요청에 넣지 않는다, FR 인수 기준 D·G)."""

    quotation_id: UUID
    quote_number: str
    revision_id: UUID
    revision_no: int
    revision_version: int
    opportunity_id: UUID
    account_id: UUID
    currency: str
    subtotal: Decimal
    tax_total: Decimal
    grand_total: Decimal
    rounding_mode: str
    tax_calc_mode: str
    valid_until: date
    acceptance_channel: str
    customer_accepted_at: datetime
    accepted_recorded_at: datetime
    accepted_by: UUID
    lines: tuple[AcceptedLine, ...]


@runtime_checkable
class QuotationAcceptedHandler(Protocol):
    """수락 트랜잭션 안에서(같은 세션) ERP 수주 요청(`integration_request`, 상업 스냅샷·`event_id` 고정)과 Outbox
    `crm.quotation.accepted`를 기록한다. 예외를 내면 수락·Won 전체가 롤백된다(DE D6 원자성)."""

    def handle(self, session: Session, event: QuotationAccepted) -> None: ...


#: 필수 훅(rules §4, v1.0.5): 연동이 구현한다. 미등록이면 앱 시작 실패(수락 기록이 조용히 빠지지 않게)
QUOTATION_ACCEPTED_HANDLER: HookPoint[QuotationAcceptedHandler] = HookPoint(
    "quotation.QuotationAcceptedHandler",
    QuotationAcceptedHandler,
    required=True,
    required_providers=("integration",),
)

#: 선택 훅(V6 C-10): 견적 단건 `integration`(수락 개정의 수주 요청 요약). Protocol은 sales와 같다
INTEGRATION_SUMMARY_PROVIDER: HookPoint[sales.IntegrationSummaryProvider] = HookPoint(
    "quotation.IntegrationSummaryProvider", sales.IntegrationSummaryProvider
)


# ---------------------------------------------------------------- V6 C-08: 상류 훅 구현 (composition root가 등록)


def account_related_counter() -> AccountRelatedCounter:
    """`customer.ACCOUNT_RELATED_COUNTER` 구현(고객 단건 `relatedCounts.quotations`)."""
    from chz_crm.modules.quotation.application.hooks import AccountCounter

    return AccountCounter()


def opportunity_related_counter() -> sales.OpportunityRelatedCounter:
    """`sales.OPPORTUNITY_RELATED_COUNTER` 구현(영업기회 단건 `relatedCounts.quotations`)."""
    from chz_crm.modules.quotation.application.hooks import OpportunityCounter

    return OpportunityCounter()


def sales_related_actions() -> sales.RelatedActionProvider:
    """`sales.RELATED_ACTION_PROVIDER` 구현(영업기회 단건 `create-quotation`)."""
    from chz_crm.modules.quotation.application.hooks import RelatedActions

    return RelatedActions()


def account_archive_guard() -> AccountArchiveGuard:
    """`customer.ACCOUNT_ARCHIVE_GUARD` 구현(유효한 미결 견적, 필수 구현 모듈 `quotation`) — V6 C-09."""
    from chz_crm.modules.quotation.application.hooks import QuotationArchiveGuard

    return QuotationArchiveGuard()


def opportunity_lose_hook() -> sales.OpportunityLoseHook:
    """`sales.OPPORTUNITY_LOSE_HOOK` 구현(Lost 전 견적 정리) — V6 C-09."""
    from chz_crm.modules.quotation.application.hooks import QuotationLoseHook

    return QuotationLoseHook()


def opportunity_owner_changed_hook() -> sales.OpportunityOwnerChangedHook:
    """`sales.OPPORTUNITY_OWNER_CHANGED_HOOK` 구현(견적 소유자 동기화) — V6 C-09."""
    from chz_crm.modules.quotation.application.hooks import QuotationOwnerSync

    return QuotationOwnerSync()


def base_currency_change_guard() -> iam.BaseCurrencyChangeGuard:
    """iam `BASE_CURRENCY_CHANGE_GUARD` 구현(견적이 있으면 기준 통화 변경 거부)."""
    from chz_crm.modules.quotation.application.hooks import QuotationBaseCurrencyGuard

    return QuotationBaseCurrencyGuard()


def dashboard_status_counts(
    session: Session, authorization: iam.Authorization, now: datetime
) -> dict[str, int]:
    """대시보드: 계보별 최신 개정의 유효 상태(만료 반영, 목록 `effectiveStatus`와 같은 식)별 건수(V8 C-13)."""
    from chz_crm.modules.quotation.application import dashboard

    return dashboard.effective_status_counts(session, authorization, now)


__all__ = [
    "AMOUNT_MAX",
    "INTEGRATION_SUMMARY_PROVIDER",
    "MAX_LINES",
    "QUANTITY_MAX",
    "QUOTATION_ACCEPTED_HANDLER",
    "RATE_MAX",
    "ROUNDING_MODE",
    "TAX_CALC_MODE",
    "UNIT_PRICE_MAX",
    "AcceptedLine",
    "LineInput",
    "PricedLine",
    "PricingFieldError",
    "PricingPrecisionError",
    "QuotationAccepted",
    "QuotationAcceptedHandler",
    "QuotationPricing",
    "account_archive_guard",
    "account_related_counter",
    "base_currency_change_guard",
    "calculate_quotation",
    "dashboard_status_counts",
    "opportunity_lose_hook",
    "opportunity_owner_changed_hook",
    "opportunity_related_counter",
    "sales_related_actions",
]
