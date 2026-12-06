"""견적 금액 계산 (C-07). 순수 Python — HTTP·DB를 모른다.

근거: functional-requirements D4·D5·"QA 인수 기준 보완" D, data-model §1.2~§1.4, ADR-008,
owner-decisions D-9·D-9a, api-conventions §3 `calculate`.

```
line_net    = round_currency(quantity × unit_price × (1 − discount_rate/100))
line_tax    = round_currency(line_net × tax_rate/100)
line_total  = line_net + line_tax                         (행 세포함액 — 한도 검사 대상)
subtotal    = Σ line_net ;  tax_total = Σ line_tax ;  grand_total = subtotal + tax_total
round_currency = ROUND_HALF_UP, 통화 소수 자릿수(KRW 0, USD 2)
```

- **입력 검증이 계산보다 먼저**다. 자릿수·범위·한도를 넘는 입력은 반올림하지 않고 필드별 오류로 거부한다.
  문자열 입력은 `shared.decimals.parse_decimal_text`(API 공용 표기 규칙)를 그대로 쓰고, 서버가 만든 `Decimal`
  (예: 품목·기업 기본 세율)도 같은 자릿수 규칙으로 검사한다.
- 결과는 저장 API(422 `errors[]`)와 `POST /quotations/calculate`(200 + `errors[]`)가 같은 함수로 쓴다.
  잘못된 행이 있어도 나머지 행은 계산해 돌려주고, 잘못된 행의 행별 값과 문서 합계는 `None`이다(api §3).
- 오류 `field`는 API 경로(`lines[2].quantity`, 문서 한도는 `totals`·`lines`, 통화는 `currency`)다.
- 고정 자릿수 문자열 직렬화는 `shared.decimals.format_decimal`을 쓴다(`QuotationPricing.to_payload`).
  해시는 그 결과를 `shared.hashing`에 넘긴다(새 규칙 없음).
- 전역(스레드) Decimal 컨텍스트는 쓰지도 바꾸지도 않는다 — 모든 연산을 아래 전용 `Context`의 메서드로 한다.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import (
    ROUND_HALF_UP,
    Context,
    Decimal,
    DivisionByZero,
    Inexact,
    InvalidOperation,
    Overflow,
)
from typing import Any

from pydantic_core import PydanticCustomError

from chz_crm.shared.decimals import (
    QUANTITY,
    RATE,
    UNIT_PRICE,
    DecimalFormatError,
    DecimalKind,
    currency_minor_unit,
    format_decimal,
    parse_decimal_text,
)

# ------------------------------------------------------------------ 정책·한도 (D-9, D-9a)

#: 개정에 복사 저장하는 정책 값 (data-model §1.2, `quotation_revision.rounding_mode`·`tax_calc_mode`)
ROUNDING_MODE = "HALF_UP"
TAX_CALC_MODE = "LINE"

QUANTITY_MAX = Decimal("999999.9999")
UNIT_PRICE_MAX = Decimal("999999999.9999")
RATE_MAX = Decimal("100")
#: 행(공급가·세액·세포함액)과 문서(공급가 합·세액 합·총액) 금액 각각의 한도, 통화 단위
AMOUNT_MAX = Decimal("999999999999")
MAX_LINES = 200

_ZERO = Decimal("0")
_HUNDRED = Decimal("100")

# 계산 전용 컨텍스트: 유효 자릿수 50, HALF_UP. 중간 곱셈·나눗셈은 Inexact 트랩을 켠 `_EXACT`로 해 50자리에
# 정확히 담기지 않으면 조용히 반올림하지 않고 `PricingPrecisionError`(내부 오류)로 멈춘다 — 입력 한도 검증 뒤의
# 최대 중간값은 약 30자리라 정상 입력에서는 생기지 않고, 생기면 한도 검증이 뚫린 버그다(data-model §1.3, V-14).
# 통화 반올림(quantize)만 Inexact 트랩을 끈 `_ROUNDING`으로 명시적으로 한다.
_EXACT = Context(
    prec=50,
    rounding=ROUND_HALF_UP,
    traps=[InvalidOperation, DivisionByZero, Overflow, Inexact],
)
_ROUNDING = Context(
    prec=50, rounding=ROUND_HALF_UP, traps=[InvalidOperation, DivisionByZero, Overflow]
)


class PricingPrecisionError(ArithmeticError):
    """계산 중 정밀도 손실(부정확 연산). 입력 오류가 아니라 내부 오류(500)다."""


# ------------------------------------------------------------------ 입력·출력 타입


@dataclass(frozen=True)
class LineInput:
    """견적 한 행의 계산 입력. 세율은 서버가 채운 값(행 세율 읽기 전용, data-model §1.3).

    각 값은 API가 받은 값 그대로(Decimal 문자열·`None`·빈 문자열·JSON number 등 — 형식 오류도 이 모듈이
    필드 오류로 돌려준다) 또는 서버가 만든 `Decimal`이다. 할인율을 생략하면 0%.
    """

    quantity: object
    unit_price: object
    tax_rate: object
    discount_rate: object = _ZERO


@dataclass(frozen=True)
class PricingFieldError:
    """필드 오류 — API `errors[]` 항목(`field`·`code`·`message`)과 같은 모양."""

    field: str
    code: str
    message: str


@dataclass(frozen=True)
class LineAmounts:
    line_net: Decimal
    line_tax: Decimal
    line_total: Decimal


@dataclass(frozen=True)
class PricedLine:
    """행 결과. 입력 필드는 검증을 통과한 값(아니면 `None`), 금액은 행 전체가 유효할 때만 채운다."""

    index: int
    quantity: Decimal | None
    unit_price: Decimal | None
    discount_rate: Decimal | None
    tax_rate: Decimal | None
    line_net: Decimal | None
    line_tax: Decimal | None
    line_total: Decimal | None

    @property
    def is_valid(self) -> bool:
        return self.line_net is not None


@dataclass(frozen=True)
class QuotationPricing:
    """문서 계산 결과. `errors`가 비어 있을 때만 합계가 있고 저장할 수 있다."""

    currency: str
    minor_unit: int | None
    rounding_mode: str
    tax_calc_mode: str
    lines: tuple[PricedLine, ...]
    subtotal: Decimal | None
    tax_total: Decimal | None
    grand_total: Decimal | None
    errors: tuple[PricingFieldError, ...]

    @property
    def is_valid(self) -> bool:
        return not self.errors

    def to_payload(self) -> dict[str, Any]:
        """고정 자릿수 문자열 표현 (data-model §1.4). `shared.hashing.canonical_json`에 그대로 넘길 수 있다."""

        def amount(value: Decimal | None) -> str | None:
            if value is None or self.minor_unit is None:
                return None
            return format_decimal(value, self.minor_unit)

        def fixed(value: Decimal | None, kind: DecimalKind) -> str | None:
            return None if value is None else format_decimal(value, kind.scale)

        return {
            "currency": self.currency,
            "pricing": {"roundingMode": self.rounding_mode, "taxCalcMode": self.tax_calc_mode},
            "lines": [
                {
                    "quantity": fixed(line.quantity, QUANTITY),
                    "unitPrice": fixed(line.unit_price, UNIT_PRICE),
                    "discountRate": fixed(line.discount_rate, RATE),
                    "taxRate": fixed(line.tax_rate, RATE),
                    "lineNet": amount(line.line_net),
                    "lineTax": amount(line.line_tax),
                    "lineTotal": amount(line.line_total),
                }
                for line in self.lines
            ],
            "subtotal": amount(self.subtotal),
            "taxTotal": amount(self.tax_total),
            "grandTotal": amount(self.grand_total),
            "errors": [
                {"field": e.field, "code": e.code, "message": e.message} for e in self.errors
            ],
        }


# ------------------------------------------------------------------ 계산 (검증 없음)


def round_currency(value: Decimal, minor_unit: int) -> Decimal:
    """통화 소수 자릿수로 ROUND_HALF_UP 반올림 (`round_currency`, data-model §1.3)."""
    return _ROUNDING.quantize(value, Decimal((0, (1,), -minor_unit)))


def compute_line_amounts(
    quantity: Decimal,
    unit_price: Decimal,
    discount_rate: Decimal,
    tax_rate: Decimal,
    minor_unit: int,
) -> LineAmounts:
    """검증된 입력으로 행 금액을 계산한다(한도 검사는 하지 않는다). 정밀도 손실은 `PricingPrecisionError`."""
    try:
        gross = _EXACT.multiply(quantity, unit_price)
        net_raw = _EXACT.divide(
            _EXACT.multiply(gross, _EXACT.subtract(_HUNDRED, discount_rate)), _HUNDRED
        )
        line_net = round_currency(net_raw, minor_unit)
        tax_raw = _EXACT.divide(_EXACT.multiply(line_net, tax_rate), _HUNDRED)
        line_tax = round_currency(tax_raw, minor_unit)
        line_total = _EXACT.add(line_net, line_tax)
    except Inexact as exc:
        raise PricingPrecisionError("견적 금액 중간 계산에서 정밀도 손실") from exc
    return LineAmounts(line_net=line_net, line_tax=line_tax, line_total=line_total)


# ------------------------------------------------------------------ 검증 + 계산


def _decimal_places(value: Decimal) -> int:
    """유효 소수 자릿수(끝의 0 제외). 유한한 값만 받는다."""
    if value.is_zero():
        return 0
    _, digits, exponent = value.as_tuple()
    places = max(0, -int(exponent))
    for digit in reversed(digits):
        if places == 0 or digit != 0:
            break
        places -= 1
    return places


def _parse(value: object, kind: DecimalKind) -> Decimal:
    """표기·저장 가능성 검사 (shared.decimals 규칙). 위반은 `DecimalFormatError`."""
    if value is None or (isinstance(value, str) and value == ""):
        raise DecimalFormatError("REQUIRED", "필수 항목입니다.")
    if not isinstance(value, Decimal):
        return parse_decimal_text(value, scale=kind.scale, integer_digits=kind.integer_digits)
    if not value.is_finite():
        raise DecimalFormatError("INVALID_DECIMAL", "숫자 형식이 아닙니다.")
    if _decimal_places(value) > kind.scale:
        raise DecimalFormatError(
            "DECIMAL_SCALE_EXCEEDED", f"소수점 이하 {kind.scale}자리까지 입력할 수 있습니다."
        )
    if not value.is_zero() and value.adjusted() >= kind.integer_digits:
        raise DecimalFormatError(
            "DECIMAL_PRECISION_EXCEEDED",
            f"정수부는 {kind.integer_digits}자리까지 입력할 수 있습니다.",
        )
    return value.copy_abs() if value.is_zero() else value  # -0 → 0


def _check_range(name: str, value: Decimal) -> DecimalFormatError | None:
    """업무 범위·한도 (D4, D-9a). 한도 초과는 반올림하지 않고 거부."""
    if name == "quantity":
        if value <= 0:
            return DecimalFormatError("OUT_OF_RANGE", "수량은 0보다 커야 합니다.")
        if value > QUANTITY_MAX:
            return DecimalFormatError(
                "QUANTITY_LIMIT_EXCEEDED", f"수량은 {QUANTITY_MAX:,}까지 입력할 수 있습니다."
            )
    elif name == "unitPrice":
        if value < 0:
            return DecimalFormatError("OUT_OF_RANGE", "단가는 0 이상이어야 합니다.")
        if value > UNIT_PRICE_MAX:
            return DecimalFormatError(
                "PRICE_LIMIT_EXCEEDED", f"단가는 {UNIT_PRICE_MAX:,}까지 입력할 수 있습니다."
            )
    elif value < 0 or value > RATE_MAX:
        label = "할인율" if name == "discountRate" else "세율"
        return DecimalFormatError("OUT_OF_RANGE", f"{label}은 0~100% 사이여야 합니다.")
    return None


def _validate_field(
    raw: object, api_name: str, kind: DecimalKind, index: int, errors: list[PricingFieldError]
) -> Decimal | None:
    try:
        value = _parse(raw, kind)
        problem = _check_range(api_name, value)
    except DecimalFormatError as exc:
        problem = exc
    if problem is None:
        return value
    errors.append(PricingFieldError(f"lines[{index}].{api_name}", problem.code, problem.message))
    return None


_Checked = tuple[Decimal, str, str]  # (값, 필드 이름, 표시 이름)


def _limit_errors(
    prefix: str, net: _Checked, tax: _Checked, total: _Checked
) -> list[PricingFieldError]:
    """공급가·세액·세포함액 한도 (인수 기준 D). 세포함액은 공급가·세액이 한도 안일 때만 따로 알린다(중복 방지)."""
    found = [
        PricingFieldError(
            prefix + name,
            "AMOUNT_LIMIT_EXCEEDED",
            f"{label} 한도({AMOUNT_MAX:,} 통화 단위)를 넘습니다.",
        )
        for value, name, label in (net, tax, total)
        if value > AMOUNT_MAX
    ]
    return found[:-1] if len(found) > 1 and total[0] > AMOUNT_MAX else found


def calculate_quotation(currency: str, lines: Sequence[LineInput]) -> QuotationPricing:
    """견적 금액을 검증·계산한다. 저장(422)과 `calculate`(200) 미리보기가 같이 쓴다.

    - 행 입력 오류·행 금액 한도 초과 → 그 행의 금액은 `None`, 다른 행은 계속 계산.
    - 200행 초과(`lines`)·문서 합계 한도 초과(`totals`)·오류가 하나라도 있으면 문서 합계는 `None`.
    """
    errors: list[PricingFieldError] = []
    minor_unit: int | None
    try:
        minor_unit = currency_minor_unit(currency)
    except PydanticCustomError as exc:
        errors.append(PricingFieldError("currency", exc.type, exc.message()))
        minor_unit = None

    if len(lines) > MAX_LINES:
        errors.append(
            PricingFieldError(
                "lines", "LINE_COUNT_EXCEEDED", f"견적 행은 {MAX_LINES}개까지 입력할 수 있습니다."
            )
        )

    priced: list[PricedLine] = []
    subtotal = tax_total = _ZERO
    for index, line in enumerate(lines):
        before = len(errors)
        q = _validate_field(line.quantity, "quantity", QUANTITY, index, errors)
        p = _validate_field(line.unit_price, "unitPrice", UNIT_PRICE, index, errors)
        d = _validate_field(line.discount_rate, "discountRate", RATE, index, errors)
        t = _validate_field(line.tax_rate, "taxRate", RATE, index, errors)
        amounts: LineAmounts | None = None
        if (
            q is not None
            and p is not None
            and d is not None
            and t is not None
            and minor_unit is not None
        ):
            amounts = compute_line_amounts(q, p, d, t, minor_unit)
            errors.extend(
                _limit_errors(
                    f"lines[{index}].",
                    (amounts.line_net, "lineNet", "행 공급가"),
                    (amounts.line_tax, "lineTax", "행 세액"),
                    (amounts.line_total, "lineTotal", "행 세포함액"),
                )
            )
            if len(errors) != before:
                amounts = None
        if amounts is not None:
            subtotal = _EXACT.add(subtotal, amounts.line_net)
            tax_total = _EXACT.add(tax_total, amounts.line_tax)
        priced.append(
            PricedLine(
                index=index,
                quantity=q,
                unit_price=p,
                discount_rate=d,
                tax_rate=t,
                line_net=amounts.line_net if amounts else None,
                line_tax=amounts.line_tax if amounts else None,
                line_total=amounts.line_total if amounts else None,
            )
        )

    # 문서 한도: 금액은 모두 0 이상이라 유효한 행만의 합이 이미 넘으면 다른 오류가 있어도 함께 알린다
    # (저장 422는 모든 오류를 한 번에 — api §6).
    grand_total = _EXACT.add(subtotal, tax_total)
    if minor_unit is not None:
        errors.extend(
            _limit_errors(
                "",
                (subtotal, "totals", "공급가 합계"),
                (tax_total, "totals", "세액 합계"),
                (grand_total, "totals", "견적 총액"),
            )
        )
    totals = (subtotal, tax_total, grand_total) if not errors else None

    return QuotationPricing(
        currency=currency,
        minor_unit=minor_unit,
        rounding_mode=ROUNDING_MODE,
        tax_calc_mode=TAX_CALC_MODE,
        lines=tuple(priced),
        subtotal=totals[0] if totals else None,
        tax_total=totals[1] if totals else None,
        grand_total=totals[2] if totals else None,
        errors=tuple(errors),
    )
