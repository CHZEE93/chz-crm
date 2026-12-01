"""Decimal 직렬화 공통 타입 (data-model §1.2·§1.4, api-conventions §5, ADR-008).

| 값 | 표기 | 타입 |
|---|---|---|
| 금액 | 통화 소수 자릿수 고정 (KRW `"1126"`, USD `"0.12"`) | `Money` (`currency` + `amount`) |
| 수량·단가 | 소수 4자리 고정 (`"1.2500"`) | `Quantity`, `UnitPrice` |
| 할인율·세율(%) | 소수 2자리 고정 (`"10.00"`) | `Rate` |

- **요청**: 문자열만 받는다. JSON number는 422 `DECIMAL_STRING_REQUIRED`. 자릿수 **이하**의 값은 받고
  (`"1.25"` → 수량 1.2500), 넘으면 422 `DECIMAL_SCALE_EXCEEDED`. 지수 표기·부호·앞자리 0은 422 `INVALID_DECIMAL`.
  정수부가 DB 정밀도(`numeric(19,4)` → 15자리, `numeric(5,2)` → 3자리)를 넘으면 422 `DECIMAL_PRECISION_EXCEEDED`.
  업무 한도(수량 ≤ 999,999.9999 등, §1.2)는 업무 규칙(C-07)이 검사한다 — 여기서는 표기와 저장 가능성만 본다.
- **응답**: 항상 고정 자릿수 문자열. 값이 자릿수를 넘으면(반올림이 필요하면) 조용히 반올림하지 않고 오류 —
  반올림은 계산 모듈의 일이다(§1.3).
- **해시**: 같은 표기를 쓴다(`chz_crm.shared.hashing`이 `model_dump(mode="json")` 결과를 해시한다).

통화 자릿수는 `currency.minor_unit`이 원본이다(F-08). 그 전에는 `CURRENCY_MINOR_UNITS`(기술 사실 확인서 §3.12의
ISO 4217 값)를 쓰고, F-08이 `set_currency_minor_units()`로 바꾼다.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from decimal import Decimal, Inexact, InvalidOperation, localcontext
from types import MappingProxyType
from typing import Annotated, Any

from pydantic import (
    BeforeValidator,
    PlainSerializer,
    ValidationInfo,
    WithJsonSchema,
    field_serializer,
    field_validator,
)
from pydantic_core import PydanticCustomError

from chz_crm.shared.api_model import ApiModel

_DECIMAL_TEXT = re.compile(r"^(0|[1-9][0-9]*)(\.([0-9]+))?$")


@dataclass(frozen=True)
class DecimalKind:
    """고정 자릿수 Decimal 종류. `scale`은 소수 자릿수, `integer_digits`는 DB 정밀도의 정수부."""

    name: str
    scale: int
    integer_digits: int


QUANTITY = DecimalKind("quantity", scale=4, integer_digits=15)  # numeric(19,4)
UNIT_PRICE = DecimalKind("unitPrice", scale=4, integer_digits=15)  # numeric(19,4)
RATE = DecimalKind("rate", scale=2, integer_digits=3)  # numeric(5,2)
#: 금액 저장 정밀도 numeric(19,4)의 정수부. 소수 자릿수는 통화마다 다르다.
MONEY_INTEGER_DIGITS = 15


class DecimalFormatError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def parse_decimal_text(value: object, *, scale: int, integer_digits: int) -> Decimal:
    """API 입력 문자열 → Decimal. 규칙 위반은 `DecimalFormatError(code, 문구)`."""
    if isinstance(value, bool) or isinstance(value, int | float):
        raise DecimalFormatError(
            "DECIMAL_STRING_REQUIRED", '숫자는 문자열로 보내야 합니다(예: "1.25").'
        )
    if not isinstance(value, str):
        raise DecimalFormatError("INVALID_DECIMAL", "숫자 형식이 아닙니다.")
    m = _DECIMAL_TEXT.match(value)
    if m is None:
        raise DecimalFormatError(
            "INVALID_DECIMAL", "숫자 형식이 아닙니다(부호·지수 표기·앞자리 0 없이 입력)."
        )
    whole, fraction = m.group(1), m.group(3) or ""
    if len(fraction) > scale:
        raise DecimalFormatError(
            "DECIMAL_SCALE_EXCEEDED",
            "소수점 이하 숫자는 입력할 수 없습니다."
            if scale == 0
            else f"소수점 이하 {scale}자리까지 입력할 수 있습니다.",
        )
    if len(whole) > integer_digits:
        raise DecimalFormatError(
            "DECIMAL_PRECISION_EXCEEDED", f"정수부는 {integer_digits}자리까지 입력할 수 있습니다."
        )
    return Decimal(value)


def format_decimal(value: Decimal, scale: int) -> str:
    """Decimal → 고정 자릿수 문자열. 자릿수를 넘는 값·음수·비유한 값은 오류(조용한 반올림 금지)."""
    if not isinstance(value, Decimal) or not value.is_finite():
        raise ValueError(f"고정 자릿수 직렬화 대상은 유한한 Decimal이어야 한다: {value!r}")
    if value < 0:
        raise ValueError(f"음수는 직렬화하지 않는다 (data-model §1.4): {value}")
    with localcontext() as ctx:
        ctx.prec = 60
        ctx.traps[Inexact] = True
        try:
            quantized = value.quantize(Decimal(1).scaleb(-scale))
        except (Inexact, InvalidOperation) as exc:
            raise ValueError(f"{value}는 소수 {scale}자리로 표현할 수 없다(반올림 필요)") from exc
    text = format(quantized, "f")
    return "0" if text == "-0" else text


def _validator(kind: DecimalKind) -> Any:
    def validate(value: object) -> object:
        if isinstance(value, Decimal):  # 서버 코드가 만든 값(응답 모델 생성)
            return value
        try:
            return parse_decimal_text(value, scale=kind.scale, integer_digits=kind.integer_digits)
        except DecimalFormatError as exc:
            raise PydanticCustomError(exc.code, exc.message) from None

    return validate


def _fixed_type(kind: DecimalKind, example: str) -> Any:
    pattern = rf"^(0|[1-9][0-9]{{0,{kind.integer_digits - 1}}})(\.[0-9]{{1,{kind.scale}}})?$"
    return Annotated[
        Decimal,
        BeforeValidator(_validator(kind)),
        PlainSerializer(lambda v: format_decimal(v, kind.scale), return_type=str),
        WithJsonSchema(
            {
                "type": "string",
                "pattern": pattern,
                "examples": [example],
                "description": (
                    f"Decimal 문자열. 응답은 소수 {kind.scale}자리 고정, "
                    f"요청은 {kind.scale}자리 이하(JSON number 불가)."
                ),
            }
        ),
    ]


Quantity = _fixed_type(QUANTITY, "1.2500")
UnitPrice = _fixed_type(UNIT_PRICE, "1000.0000")
Rate = _fixed_type(RATE, "10.00")


# ------------------------------------------------------------------ 금액

#: ISO 4217 minor unit (기술 사실 확인서 §3.12, SIX 목록 1 2026-09-17). F-08이 currency 테이블로 바꾼다.
_DEFAULT_MINOR_UNITS: Mapping[str, int] = {"KRW": 0, "USD": 2, "JPY": 0, "EUR": 2, "CNY": 2}
_minor_units: Mapping[str, int] = MappingProxyType(dict(_DEFAULT_MINOR_UNITS))


def set_currency_minor_units(units: Mapping[str, int]) -> None:
    """통화 자릿수 원본 교체 (F-08 기준 정보 연결 지점)."""
    global _minor_units
    _minor_units = MappingProxyType(dict(units))


def currency_minor_unit(currency: str) -> int:
    try:
        return _minor_units[currency]
    except KeyError:
        raise PydanticCustomError("CURRENCY_NOT_SUPPORTED", "지원하지 않는 통화입니다.") from None


def format_money(amount: Decimal, currency: str) -> str:
    return format_decimal(amount, currency_minor_unit(currency))


class Money(ApiModel):
    """금액 + 통화 (api §5 "금액에는 통화 코드 동반"). 자릿수는 통화의 minor unit 고정.

    필드 순서가 중요하다: `currency`를 먼저 검증해야 `amount`의 자릿수를 안다.
    """

    currency: Annotated[
        str,
        WithJsonSchema({"type": "string", "pattern": "^[A-Z]{3}$", "examples": ["KRW"]}),
    ]
    amount: Annotated[
        Decimal,
        WithJsonSchema(
            {
                "type": "string",
                "pattern": r"^(0|[1-9][0-9]*)(\.[0-9]+)?$",
                "examples": ["1126", "0.12"],
                "description": "통화 소수 자릿수 고정 Decimal 문자열(KRW 0, USD 2). JSON number 불가.",
            }
        ),
    ]

    @field_validator("currency", mode="before")
    @classmethod
    def _currency(cls, value: object) -> object:
        if not isinstance(value, str) or not re.fullmatch(r"[A-Z]{3}", value):
            raise PydanticCustomError("INVALID_FORMAT", "통화 코드는 대문자 3자리입니다.")
        currency_minor_unit(value)
        return value

    @field_validator("amount", mode="before")
    @classmethod
    def _amount(cls, value: object, info: ValidationInfo) -> object:
        currency = info.data.get("currency")
        if currency is None:  # 통화 오류는 통화 필드에서 이미 보고됨
            raise PydanticCustomError("INVALID_VALUE", "통화를 먼저 확인해 주세요.")
        scale = currency_minor_unit(currency)
        if isinstance(value, Decimal):
            format_decimal(value, scale)  # 서버 값도 자릿수 검사
            return value
        try:
            return parse_decimal_text(value, scale=scale, integer_digits=MONEY_INTEGER_DIGITS)
        except DecimalFormatError as exc:
            raise PydanticCustomError(exc.code, exc.message) from None

    @field_serializer("amount")
    def _ser_amount(self, value: Decimal) -> str:
        return format_money(value, self.currency)
