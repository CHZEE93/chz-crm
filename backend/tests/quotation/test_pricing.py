"""견적 금액 계산 모듈 (C-07) — 고정 케이스·한도 경계·정밀도·속성 검증.

근거: functional-requirements D4·D5·"QA 인수 기준 보완" D, data-model §1.2~§1.4, owner-decisions D-9·D-9a,
api-conventions §3 `calculate`. DB 없이 순수 함수만 부른다.
"""

from __future__ import annotations

import random
import subprocess
import sys
from decimal import ROUND_HALF_EVEN, Decimal, getcontext
from fractions import Fraction
from pathlib import Path

import pytest

from chz_crm.devtools.float_check import check_paths
from chz_crm.modules.quotation.domain import pricing
from chz_crm.modules.quotation.domain.pricing import (
    LineInput,
    PricingPrecisionError,
    QuotationPricing,
    calculate_quotation,
    compute_line_amounts,
    round_currency,
)
from chz_crm.shared.error_codes import FIELD_CODES
from chz_crm.shared.hashing import canonical_json, sha256_hex

D = Decimal


def line(q: object = "1", p: object = "0", t: object = "10", d: object = "0") -> LineInput:
    return LineInput(quantity=q, unit_price=p, tax_rate=t, discount_rate=d)


def codes(result: QuotationPricing) -> list[tuple[str, str]]:
    return [(e.field, e.code) for e in result.errors]


def assert_totals(result: QuotationPricing, subtotal: str, tax: str, grand: str) -> None:
    assert result.errors == ()
    assert (result.subtotal, result.tax_total, result.grand_total) == (
        D(subtotal),
        D(tax),
        D(grand),
    )


# ------------------------------------------------------------------ 고정 케이스 (DE S06, 인수 기준 D)


def test_krw_fixed_case_1239() -> None:
    result = calculate_quotation("KRW", [line("1.25", "1001", "10", "10")])
    (row,) = result.lines
    assert (row.line_net, row.line_tax, row.line_total) == (D("1126"), D("113"), D("1239"))
    assert_totals(result, "1126", "113", "1239")
    assert (result.rounding_mode, result.tax_calc_mode) == ("HALF_UP", "LINE")
    payload = result.to_payload()
    assert payload["lines"] == [
        {
            "quantity": "1.2500",
            "unitPrice": "1001.0000",
            "discountRate": "10.00",
            "taxRate": "10.00",
            "lineNet": "1126",
            "lineTax": "113",
            "lineTotal": "1239",
        }
    ]
    assert (payload["subtotal"], payload["taxTotal"], payload["grandTotal"]) == (
        "1126",
        "113",
        "1239",
    )
    assert payload["pricing"] == {"roundingMode": "HALF_UP", "taxCalcMode": "LINE"}
    assert payload["errors"] == []


def test_usd_two_lines_tax_rounded_per_line() -> None:
    result = calculate_quotation("USD", [line("1", "0.05", "10"), line("1", "0.05", "10")])
    assert [r.line_tax for r in result.lines] == [D("0.01"), D("0.01")]
    assert_totals(result, "0.10", "0.02", "0.12")
    payload = result.to_payload()
    assert [r["lineTax"] for r in payload["lines"]] == ["0.01", "0.01"]
    assert (payload["subtotal"], payload["taxTotal"], payload["grandTotal"]) == (
        "0.10",
        "0.02",
        "0.12",
    )


def test_payload_hashes_with_shared_rules() -> None:
    """직렬화는 shared.decimals 고정 자릿수, 해시는 shared.hashing 그대로(새 규칙 없음)."""
    a = calculate_quotation("KRW", [line("1.25", "1001", "10", "10")])
    b = calculate_quotation("KRW", [line(D("1.2500"), D("1001.0000"), D("10.00"), D("10.00"))])
    assert canonical_json(a.to_payload()) == canonical_json(b.to_payload())
    assert len(sha256_hex(canonical_json(a.to_payload()))) == 64


# ------------------------------------------------------------------ 반올림·0 경계


@pytest.mark.parametrize(
    ("currency", "q", "p", "t", "net", "tax"),
    [
        ("KRW", "1", "2.5", "0", "3", "0"),  # HALF_EVEN이면 2
        ("KRW", "1", "0.5", "0", "1", "0"),
        ("KRW", "1", "2.4999", "0", "2", "0"),
        ("KRW", "1", "5", "10", "5", "1"),  # 세액 0.5 → 1
        ("KRW", "1", "25", "10", "25", "3"),  # 세액 2.5 → 3
        ("USD", "1", "0.125", "0", "0.13", "0.00"),
        ("USD", "1", "0.1249", "0", "0.12", "0.00"),
        ("USD", "1", "0.05", "10", "0.05", "0.01"),  # 세액 0.005 → 0.01
    ],
)
def test_half_up_boundaries(currency: str, q: str, p: str, t: str, net: str, tax: str) -> None:
    (row,) = calculate_quotation(currency, [line(q, p, t)]).lines
    assert (row.line_net, row.line_tax) == (D(net), D(tax))


def test_round_currency_is_half_up() -> None:
    assert round_currency(D("1126.5"), 0) == D("1127")
    assert round_currency(D("1126.4999999"), 0) == D("1126")
    assert round_currency(D("0.005"), 2) == D("0.01")


def test_discount_100_gives_zero_net() -> None:
    result = calculate_quotation("KRW", [line("3", "1000", "10", "100")])
    assert (result.lines[0].line_net, result.lines[0].line_tax) == (D("0"), D("0"))
    assert_totals(result, "0", "0", "0")
    assert result.to_payload()["grandTotal"] == "0"


def test_unit_price_zero_and_tax_zero() -> None:
    result = calculate_quotation("USD", [line("2", "0", "10"), line("2", "10", "0")])
    assert [(r.line_net, r.line_tax) for r in result.lines] == [(D("0"), D("0")), (D("20"), D("0"))]
    assert_totals(result, "20.00", "0.00", "20.00")


def test_no_lines_gives_zero_totals() -> None:
    result = calculate_quotation("KRW", [])
    assert_totals(result, "0", "0", "0")


def test_global_decimal_context_untouched() -> None:
    before = getcontext().copy()
    calculate_quotation("KRW", [line("1.25", "1001", "10", "10")])
    after = getcontext()
    assert (after.prec, after.rounding) == (before.prec, before.rounding) == (28, ROUND_HALF_EVEN)
    assert after.traps == before.traps


# ------------------------------------------------------------------ 입력 한도 경계 (D-9a)


def test_quantity_limit_boundary() -> None:
    ok = calculate_quotation("KRW", [line("999999.9999", "1", "0")])
    assert ok.errors == () and ok.lines[0].line_net == D("1000000")
    bad = calculate_quotation("KRW", [line("1000000.0000", "1", "0")])
    assert codes(bad) == [("lines[0].quantity", "QUANTITY_LIMIT_EXCEEDED")]
    assert bad.lines[0].line_net is None and bad.grand_total is None


def test_unit_price_limit_boundary() -> None:
    ok = calculate_quotation("KRW", [line("1", "999999999.9999", "0")])
    assert ok.errors == () and ok.lines[0].line_net == D("1000000000")
    bad = calculate_quotation("KRW", [line("1", "1000000000.0000", "0")])
    assert codes(bad) == [("lines[0].unitPrice", "PRICE_LIMIT_EXCEEDED")]


def test_krw_amount_limit_boundary() -> None:
    ok = calculate_quotation("KRW", [line("1000", "999999999.999", "0")])
    assert_totals(ok, "999999999999", "0", "999999999999")
    bad = calculate_quotation("KRW", [line("2000", "500000000", "0")])  # 1,000,000,000,000
    assert codes(bad) == [("lines[0].lineNet", "AMOUNT_LIMIT_EXCEEDED")]
    assert bad.lines[0].line_net is None and bad.subtotal is None


def test_usd_amount_limit_boundary() -> None:
    ok = calculate_quotation("USD", [line("1000", "999999999.999", "0")])
    assert_totals(ok, "999999999999.00", "0.00", "999999999999.00")
    assert ok.to_payload()["grandTotal"] == "999999999999.00"
    # 1000.0003 × 999999699.9991 = 999,999,999,999.00999973 → 999,999,999,999.01
    bad = calculate_quotation("USD", [line("1000.0003", "999999699.9991", "0")])
    assert codes(bad) == [("lines[0].lineNet", "AMOUNT_LIMIT_EXCEEDED")]
    # 행은 각각 유효, 합계가 0.01 초과
    over = calculate_quotation("USD", [line("1000", "999999999.999", "0"), line("1", "0.01", "0")])
    assert codes(over) == [("totals", "AMOUNT_LIMIT_EXCEEDED")]  # 공급가 합계(총액은 중복이라 생략)
    assert [r.line_net for r in over.lines] == [D("999999999999.00"), D("0.01")]
    assert over.subtotal is None and over.grand_total is None


def test_line_total_including_tax_limit() -> None:
    """행 세포함액도 한도 검사 (인수 기준 D): 공급가·세액은 각각 유효해도 합이 넘으면 거부."""
    result = calculate_quotation("KRW", [line("1000", "909090909.091", "10")])
    assert codes(result) == [("lines[0].lineTotal", "AMOUNT_LIMIT_EXCEEDED")]


def test_lines_each_valid_but_document_total_exceeds() -> None:
    result = calculate_quotation("KRW", [line("1000", "500000000", "0")] * 2)
    assert all(r.line_net == D("500000000000") for r in result.lines)
    assert codes(result) == [("totals", "AMOUNT_LIMIT_EXCEEDED")]
    assert result.subtotal is None and result.tax_total is None and result.grand_total is None
    # 세액 합계만으로 넘는 경우 — 총액 기준
    taxed = calculate_quotation(
        "KRW", [line("1000", "500000000", "0"), line("1000", "454545454.546", "10")]
    )
    assert [e.field for e in taxed.errors] == ["totals"]
    assert "총액" in taxed.errors[0].message


def test_line_count_boundary() -> None:
    ok = calculate_quotation("KRW", [line("1", "10", "10")] * 200)
    assert_totals(ok, "2000", "200", "2200")
    bad = calculate_quotation("KRW", [line("1", "10", "10")] * 201)
    assert codes(bad) == [("lines", "LINE_COUNT_EXCEEDED")]
    assert bad.grand_total is None and len(bad.lines) == 201 and bad.lines[0].line_net == D("10")


# ------------------------------------------------------------------ 자릿수·형식·범위 거부


@pytest.mark.parametrize(
    ("field", "value", "code"),
    [
        ("quantity", "1.00001", "DECIMAL_SCALE_EXCEEDED"),
        ("unitPrice", "1.00001", "DECIMAL_SCALE_EXCEEDED"),
        ("discountRate", "10.001", "DECIMAL_SCALE_EXCEEDED"),
        ("taxRate", "10.001", "DECIMAL_SCALE_EXCEEDED"),
        ("quantity", D("1.00001"), "DECIMAL_SCALE_EXCEEDED"),
        ("taxRate", D("10.001"), "DECIMAL_SCALE_EXCEEDED"),
        ("quantity", "0", "OUT_OF_RANGE"),
        ("quantity", D("0"), "OUT_OF_RANGE"),
        ("quantity", D("-1"), "OUT_OF_RANGE"),
        ("unitPrice", D("-0.0001"), "OUT_OF_RANGE"),
        ("discountRate", "100.01", "OUT_OF_RANGE"),
        ("taxRate", "100.01", "OUT_OF_RANGE"),
        ("discountRate", D("-1"), "OUT_OF_RANGE"),
        ("taxRate", D("101"), "OUT_OF_RANGE"),
        ("quantity", "-1", "INVALID_DECIMAL"),  # 문자열 부호는 표기 오류 (shared.decimals)
        ("unitPrice", "1e3", "INVALID_DECIMAL"),
        ("unitPrice", "abc", "INVALID_DECIMAL"),
        ("unitPrice", "01", "INVALID_DECIMAL"),
        ("quantity", D("NaN"), "INVALID_DECIMAL"),
        ("quantity", D("Infinity"), "INVALID_DECIMAL"),
        ("quantity", 1, "DECIMAL_STRING_REQUIRED"),
        ("quantity", 1.5, "DECIMAL_STRING_REQUIRED"),  # float: allow — float 입력 거부 확인
        ("quantity", None, "REQUIRED"),
        ("taxRate", "", "REQUIRED"),
        ("discountRate", None, "REQUIRED"),
        ("discountRate", "1000", "DECIMAL_PRECISION_EXCEEDED"),
        ("quantity", "1" + "0" * 15, "DECIMAL_PRECISION_EXCEEDED"),
        ("quantity", D("1E+15"), "DECIMAL_PRECISION_EXCEEDED"),
        ("quantity", "10000000", "QUANTITY_LIMIT_EXCEEDED"),
        ("unitPrice", D("1000000000"), "PRICE_LIMIT_EXCEEDED"),
    ],
)
def test_invalid_field_rejected(field: str, value: object, code: str) -> None:
    values: dict[str, object] = {"q": "1", "p": "100", "t": "10", "d": "0"}
    values[{"quantity": "q", "unitPrice": "p", "taxRate": "t", "discountRate": "d"}[field]] = value
    result = calculate_quotation("KRW", [line(**values)])
    assert codes(result) == [(f"lines[0].{field}", code)]
    assert result.lines[0].line_net is None
    assert result.subtotal is None and result.grand_total is None
    assert code in FIELD_CODES  # 등록된 코드만 낸다
    assert result.errors[0].message


def test_trailing_zero_decimal_inputs_accepted() -> None:
    result = calculate_quotation(
        "KRW", [line(D("1.250000"), D("1001.00000"), D("10.000"), D("-0"))]
    )
    assert_totals(result, "1251", "125", "1376")
    assert result.lines[0].discount_rate == D("0") and not result.lines[0].discount_rate.is_signed()


def test_discount_omitted_defaults_to_zero() -> None:
    result = calculate_quotation("KRW", [LineInput(quantity="2", unit_price="50", tax_rate="10")])
    assert_totals(result, "100", "10", "110")


# ------------------------------------------------------------------ 부분 결과 (api §3 calculate)


def test_invalid_rows_keep_other_rows_and_report_all_field_errors() -> None:
    result = calculate_quotation(
        "KRW",
        [
            line("1.25", "1001", "10", "10"),
            line("abc", "1.00001", "10", "101"),
            line("2", "500", "10"),
        ],
    )
    assert codes(result) == [
        ("lines[1].quantity", "INVALID_DECIMAL"),
        ("lines[1].unitPrice", "DECIMAL_SCALE_EXCEEDED"),
        ("lines[1].discountRate", "OUT_OF_RANGE"),
    ]
    assert [r.line_net for r in result.lines] == [D("1126"), None, D("1000")]
    assert [r.line_tax for r in result.lines] == [D("113"), None, D("100")]
    assert result.lines[1].tax_rate == D("10") and result.lines[1].quantity is None
    assert (result.subtotal, result.tax_total, result.grand_total) == (None, None, None)
    payload = result.to_payload()
    assert payload["lines"][1]["lineNet"] is None and payload["lines"][1]["taxRate"] == "10.00"
    assert payload["grandTotal"] is None
    assert [e["field"] for e in payload["errors"]] == [f for f, _ in codes(result)]


def test_document_limit_reported_together_with_row_errors() -> None:
    result = calculate_quotation(
        "KRW", [line("1000", "999999999.999", "0"), line("1", "1", "0"), line("x", "1", "0")]
    )
    assert codes(result) == [
        ("lines[2].quantity", "INVALID_DECIMAL"),
        ("totals", "AMOUNT_LIMIT_EXCEEDED"),
    ]


def test_unsupported_currency() -> None:
    result = calculate_quotation("XXX", [line("1", "1", "10")])
    assert codes(result) == [("currency", "CURRENCY_NOT_SUPPORTED")]
    assert result.lines[0].quantity == D("1") and result.lines[0].line_net is None
    assert result.to_payload()["grandTotal"] is None


# ------------------------------------------------------------------ 정밀도


def _half_up(value: Fraction, minor_unit: int) -> Fraction:
    """기대값 계산용 — Decimal을 쓰지 않는 정수 HALF_UP (값은 0 이상)."""
    scale = 10**minor_unit
    scaled = value * scale
    floor = scaled.numerator // scaled.denominator
    return Fraction(floor + (1 if scaled - floor >= Fraction(1, 2) else 0), scale)


def _reference(q: str, p: str, d: str, t: str, minor_unit: int) -> tuple[Fraction, Fraction]:
    net = _half_up(Fraction(q) * Fraction(p) * (1 - Fraction(d) / 100), minor_unit)
    tax = _half_up(net * Fraction(t) / 100, minor_unit)
    return net, tax


@pytest.mark.parametrize("minor_unit", [0, 2])
@pytest.mark.parametrize(
    ("d", "t"), [("0", "100"), ("0.01", "99.99"), ("33.33", "10"), ("99.99", "0.01")]
)
def test_max_limit_products_are_exact(minor_unit: int, d: str, t: str) -> None:
    q, p = "999999.9999", "999999999.9999"
    amounts = compute_line_amounts(D(q), D(p), D(d), D(t), minor_unit)
    net, tax = _reference(q, p, d, t, minor_unit)
    assert Fraction(amounts.line_net) == net
    assert Fraction(amounts.line_tax) == tax
    assert Fraction(amounts.line_total) == net + tax
    assert amounts.line_net.as_tuple().exponent == -minor_unit


def test_max_limit_product_rejected_by_amount_limit() -> None:
    result = calculate_quotation("USD", [line("999999.9999", "999999999.9999", "100")])
    assert codes(result) == [
        ("lines[0].lineNet", "AMOUNT_LIMIT_EXCEEDED"),
        ("lines[0].lineTax", "AMOUNT_LIMIT_EXCEEDED"),
    ]


def test_precision_loss_is_an_error_not_silent_rounding() -> None:
    """한도 검증을 거치지 않은 50자리 초과 곱은 조용히 반올림하지 않고 오류."""
    long = D("1." + "1" * 40)
    with pytest.raises(PricingPrecisionError):
        compute_line_amounts(long, long, D("0"), D("0"), 2)


def test_random_valid_inputs_totals_are_sums() -> None:
    """속성 검증(고정 시드 무작위).

    합계 = 행 공급가 합 + 행 세액 합, 모든 금액이 통화 자릿수, 행 값은 기준 계산(Fraction)과 같다.
    """
    rng = random.Random(20261206)

    def dec(max_units: int, scale: int) -> str:
        units = rng.randint(0, max_units * 10**scale)
        text = str(D(units).scaleb(-scale))
        return text

    for _ in range(400):
        currency = rng.choice(["KRW", "USD", "JPY", "EUR"])
        minor_unit = 0 if currency in {"KRW", "JPY"} else 2
        rows = []
        for _ in range(rng.randint(0, 12)):
            q = dec(9999, 4)
            if D(q) == 0:
                q = "0.0001"
            rows.append(
                (q, dec(999_999, 4), dec(100, 2) if rng.random() < 0.8 else "0", dec(100, 2))
            )  # float: allow
        result = calculate_quotation(currency, [line(q, p, t, d) for q, p, d, t in rows])
        assert result.errors == ()
        nets = [r.line_net for r in result.lines]
        taxes = [r.line_tax for r in result.lines]
        assert result.subtotal == sum(nets, D(0))
        assert result.tax_total == sum(taxes, D(0))
        assert result.grand_total == result.subtotal + result.tax_total
        for (q, p, d, t), row in zip(rows, result.lines, strict=True):
            net, tax = _reference(q, p, d, t, minor_unit)
            assert (Fraction(row.line_net), Fraction(row.line_tax)) == (net, tax)
        payload = result.to_payload()
        for text in [payload["subtotal"], payload["taxTotal"], payload["grandTotal"]] + [
            r[k] for r in payload["lines"] for k in ("lineNet", "lineTax", "lineTotal")
        ]:
            assert len(text.partition(".")[2]) == minor_unit


# ------------------------------------------------------------------ 순수 모듈 검사


def test_pricing_module_float_check_clean() -> None:
    assert check_paths([Path(pricing.__file__)]) == []


def test_pricing_module_imports_no_db_or_http() -> None:
    code = (
        "import sys, chz_crm.modules.quotation.domain.pricing; "
        "bad = sorted(m for m in sys.modules if m.split('.')[0] in "
        "{'fastapi', 'starlette', 'sqlalchemy', 'psycopg', 'alembic', 'httpx'}); "
        "print(bad); sys.exit(1 if bad else 0)"
    )
    proc = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=False)
    assert proc.returncode == 0, proc.stdout + proc.stderr


def test_public_reexports() -> None:
    from chz_crm.modules.quotation import public

    assert public.calculate_quotation is calculate_quotation
    assert (public.ROUNDING_MODE, public.TAX_CALC_MODE) == ("HALF_UP", "LINE")
    assert (public.QUANTITY_MAX, public.UNIT_PRICE_MAX, public.AMOUNT_MAX, public.MAX_LINES) == (
        D("999999.9999"),
        D("999999999.9999"),
        D("999999999999"),
        200,
    )
