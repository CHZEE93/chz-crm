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
C-09 상태 전이(`application.transitions`)와 보관 가드·Lost 훅·이관 훅 구현. 수락은 C-10.
"""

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


__all__ = [
    "AMOUNT_MAX",
    "MAX_LINES",
    "QUANTITY_MAX",
    "RATE_MAX",
    "ROUNDING_MODE",
    "TAX_CALC_MODE",
    "UNIT_PRICE_MAX",
    "LineInput",
    "PricedLine",
    "PricingFieldError",
    "PricingPrecisionError",
    "QuotationPricing",
    "account_archive_guard",
    "account_related_counter",
    "base_currency_change_guard",
    "calculate_quotation",
    "opportunity_lose_hook",
    "opportunity_owner_changed_hook",
    "opportunity_related_counter",
    "sales_related_actions",
]
