"""quotation 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

C-07 금액 계산 (순수 함수, `domain.pricing`):

| 진입점 | 용도 |
|---|---|
| `calculate_quotation(currency, [LineInput(...)])` | 검증 + 행·문서 금액 계산 → `QuotationPricing` |
| `ROUNDING_MODE` · `TAX_CALC_MODE` | 개정에 복사 저장하는 정책 값(`HALF_UP`·`LINE`) |
| `QUANTITY_MAX` 등 한도 상수 | D-9a 한도 |
"""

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
    "calculate_quotation",
]
