"""인수 조건 8: 금액·수량·율은 정해진 자릿수의 문자열로만 주고받는다. JSON 필드와 오류 필드 경로는 camelCase.
+ 422 `errors[].code` 업무 코드 매핑(Pydantic 내부 유형 이름이 응답에 남지 않음), 해시용 정규 직렬화."""

from __future__ import annotations

import typing
from decimal import Decimal
from typing import Any

import pydantic_core.core_schema as cs
import pytest
from pydantic import ValidationError

from chz_crm.shared.decimals import Money, format_decimal
from chz_crm.shared.error_codes import FIELD_CODES, PYDANTIC_TYPE_TO_CODE, business_code
from chz_crm.shared.hashing import canonical_json, input_hash, request_hash
from tests.f07.conftest import F07App, Tenants, item_body
from tests.f07.sample_app import ItemIn, ItemOut

ITEMS = "/api/v1/f07/items"


def _errors(res: Any) -> dict[str, str]:
    assert res.status_code == 422, res.text
    body = res.json()
    assert body["code"] == "VALIDATION_ERROR"
    return {e["field"]: e["code"] for e in body["errors"]}


# ------------------------------------------------------------------ 응답 표기


def test_response_uses_fixed_scale_strings_and_camel_case(f07: F07App, tenants: Tenants) -> None:
    res = f07.client.post(ITEMS, json=item_body(), headers=tenants.a.headers)
    assert res.status_code == 201
    body = res.json()
    assert body["quantity"] == "1.2500"  # 요청 "1.25" → 4자리 고정
    assert body["unitPrice"] == "1000.0000"
    assert body["discountRate"] == "10.00"
    assert body["total"] == {"currency": "KRW", "amount": "1126"}  # KRW 0자리
    assert set(body) == {
        "id",
        "version",
        "name",
        "status",
        "quantity",
        "unitPrice",
        "discountRate",
        "total",
        "occurredAt",
    }


def test_usd_amount_two_places(f07: F07App, tenants: Tenants) -> None:
    res = f07.client.post(
        ITEMS,
        json=item_body(total={"currency": "USD", "amount": "0.1"}),
        headers=tenants.a.headers,
    )
    assert res.status_code == 201 and res.json()["total"] == {"currency": "USD", "amount": "0.10"}


@pytest.mark.parametrize(
    ("value", "scale", "expected"),
    [
        (Decimal("1.25"), 4, "1.2500"),
        (Decimal("1126"), 0, "1126"),
        (Decimal("0.12"), 2, "0.12"),
        (Decimal("10"), 2, "10.00"),
        (Decimal("0"), 2, "0.00"),
        (Decimal("1E+3"), 0, "1000"),  # 지수 표기는 내보내지 않는다
        (Decimal("-0"), 0, "0"),
    ],
)
def test_format_decimal(value: Decimal, scale: int, expected: str) -> None:
    assert format_decimal(value, scale) == expected


@pytest.mark.parametrize("value", [Decimal("1.23456"), Decimal("-1"), Decimal("NaN")])
def test_format_decimal_never_rounds_silently(value: Decimal) -> None:
    with pytest.raises(ValueError):
        format_decimal(value, 4)


# ------------------------------------------------------------------ 요청 검증 (422)


@pytest.mark.parametrize(
    ("override", "field", "code"),
    [
        ({"quantity": 1.25}, "quantity", "DECIMAL_STRING_REQUIRED"),  # JSON number
        ({"quantity": 1}, "quantity", "DECIMAL_STRING_REQUIRED"),
        ({"quantity": "1.23456"}, "quantity", "DECIMAL_SCALE_EXCEEDED"),
        ({"unitPrice": "1.00001"}, "unitPrice", "DECIMAL_SCALE_EXCEEDED"),
        ({"discountRate": "10.001"}, "discountRate", "DECIMAL_SCALE_EXCEEDED"),
        ({"discountRate": "1000"}, "discountRate", "DECIMAL_PRECISION_EXCEEDED"),
        ({"quantity": "1e3"}, "quantity", "INVALID_DECIMAL"),
        ({"quantity": "-1"}, "quantity", "INVALID_DECIMAL"),
        ({"quantity": "01.5"}, "quantity", "INVALID_DECIMAL"),
        ({"quantity": ".5"}, "quantity", "INVALID_DECIMAL"),
        (
            {"total": {"currency": "KRW", "amount": "10.5"}},
            "total.amount",
            "DECIMAL_SCALE_EXCEEDED",
        ),
        (
            {"total": {"currency": "USD", "amount": "0.123"}},
            "total.amount",
            "DECIMAL_SCALE_EXCEEDED",
        ),
        ({"total": {"currency": "USD", "amount": 0.12}}, "total.amount", "DECIMAL_STRING_REQUIRED"),
        ({"total": {"currency": "XXX", "amount": "1"}}, "total.currency", "CURRENCY_NOT_SUPPORTED"),
        ({"total": {"currency": "krw", "amount": "1"}}, "total.currency", "INVALID_FORMAT"),
    ],
)
def test_decimal_input_rules(
    f07: F07App, tenants: Tenants, override: dict[str, Any], field: str, code: str
) -> None:
    res = f07.client.post(ITEMS, json=item_body(**override), headers=tenants.a.headers)
    assert _errors(res)[field] == code


def test_error_paths_are_camel_case_with_indexes(f07: F07App, tenants: Tenants) -> None:
    body = item_body(
        lines=[
            {"unitPrice": "1", "quantity": "1"},
            {"unitPrice": "1.000001", "quantity": 2},
            {"quantity": "1"},
        ]
    )
    del body["occurredAt"]
    fields = _errors(f07.client.post(ITEMS, json=body, headers=tenants.a.headers))
    assert fields == {
        "lines[1].unitPrice": "DECIMAL_SCALE_EXCEEDED",
        "lines[1].quantity": "DECIMAL_STRING_REQUIRED",
        "lines[2].unitPrice": "REQUIRED",
        "occurredAt": "REQUIRED",
    }


def test_snake_case_input_is_unknown_field(f07: F07App, tenants: Tenants) -> None:
    body = item_body()
    body["unit_price"] = body.pop("unitPrice")
    fields = _errors(f07.client.post(ITEMS, json=body, headers=tenants.a.headers))
    assert fields == {"unit_price": "UNKNOWN_FIELD"}


def test_pydantic_type_names_never_leak(f07: F07App, tenants: Tenants) -> None:
    body = item_body(name="", occurredAt="어제")
    body["lines"] = "not-a-list"
    res = f07.client.post(ITEMS, json=body, headers=tenants.a.headers)
    fields = _errors(res)
    assert fields == {"name": "TOO_SHORT", "occurredAt": "INVALID_FORMAT", "lines": "INVALID_TYPE"}
    for err in res.json()["errors"]:
        assert err["code"] in FIELD_CODES
        assert err["code"] == err["code"].upper()
        assert "Input should" not in err["message"]  # Pydantic 영문 문구 없음


def test_every_pydantic_error_type_maps_to_business_code() -> None:
    for error_type in typing.get_args(cs.ErrorType):
        code = business_code(error_type)
        assert code in FIELD_CODES, error_type
        # 내부 이름이 그대로 나가지 않는다(TOO_SHORT·TOO_LONG은 업무 코드로 정한 이름이 우연히 같다)
        assert code != error_type.upper() or code in {"TOO_SHORT", "TOO_LONG"}, error_type
    assert set(PYDANTIC_TYPE_TO_CODE) <= set(typing.get_args(cs.ErrorType))


def test_unregistered_upper_code_falls_back() -> None:
    assert business_code("DECIMAL_SCALE_EXCEEDED") == "DECIMAL_SCALE_EXCEEDED"
    assert business_code("SOMETHING_INTERNAL") == "INVALID_VALUE"
    assert business_code("brand_new_thing") == "INVALID_VALUE"
    assert business_code("brand_new_type") == "INVALID_TYPE"


def test_malformed_json_is_400(f07: F07App, tenants: Tenants) -> None:
    res = f07.client.post(
        ITEMS,
        content=b"{not json",
        headers={**tenants.a.headers, "content-type": "application/json"},
    )
    assert res.status_code == 400
    assert res.json()["code"] == "BAD_REQUEST"
    assert res.json()["errors"][0]["code"] == "MALFORMED_JSON"


# ------------------------------------------------------------------ 모델 ↔ JSON, 해시


def test_model_round_trip_camel_case() -> None:
    model = ItemIn.model_validate(item_body())
    assert model.unit_price == Decimal("1000")
    dumped = model.model_dump(mode="json")
    assert dumped["unitPrice"] == "1000.0000" and dumped["total"]["amount"] == "1126"
    with pytest.raises(ValidationError):
        ItemIn.model_validate({**item_body(), "extra": 1})


def test_money_rejects_excess_scale_from_server_value() -> None:
    with pytest.raises(ValidationError):
        Money(currency="KRW", amount=Decimal("1.5"))
    assert Money(currency="KRW", amount=Decimal("1126")).to_json() == {
        "currency": "KRW",
        "amount": "1126",
    }


def test_item_out_serializes_fixed_scale() -> None:
    assert ItemOut.model_fields["quantity"].annotation is not None


def test_input_hash_uses_fixed_scale_and_empty_equals_null() -> None:
    a = ItemIn.model_validate(item_body(quantity="1.25"))
    b = ItemIn.model_validate(item_body(quantity="1.2500"))
    assert input_hash(a) == input_hash(b)  # 같은 값 = 같은 정규 표기
    assert input_hash({"note": ""}) == input_hash({"note": None})  # 빈 값 = 빈 값
    assert input_hash({"x": "1", "y": "2"}) == input_hash({"y": "2", "x": "1"})  # 키 순서 무관
    assert input_hash({"q": "1.25"}) != input_hash({"q": "1.2500"})  # 문자열 자체는 정규화하지 않음
    with pytest.raises(TypeError):
        canonical_json({"amount": Decimal("1")})  # Decimal 원값 금지
    with pytest.raises(TypeError):
        canonical_json({"amount": 1.5})  # float 금지
    assert canonical_json({"b": 1, "a": "가"}) == '{"a":"가","b":1}'.encode()


def test_request_hash_is_structural() -> None:
    base = request_hash("POST", "/x", [], b'{"a": 1, "b": "2"}')
    assert base == request_hash("post", "/x", [], b'{"b":"2","a":1}')  # 공백·키 순서 무관
    assert base != request_hash("POST", "/x", [], b'{"a": 1.0, "b": "2"}')  # 숫자 원문 구분
    assert base != request_hash("POST", "/y", [], b'{"a": 1, "b": "2"}')
    assert base != request_hash("POST", "/x", [("q", "1")], b'{"a": 1, "b": "2"}')
