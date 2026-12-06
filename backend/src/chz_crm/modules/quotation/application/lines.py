"""견적 행 검증 — 저장(`PUT …/lines`, 생성)과 미리보기(`POST /quotations/calculate`)가 **같이 쓰는 한 함수**.

api §3 calculate: `errors[]`의 형태·필드 경로·코드는 저장 API의 422와 같다. 그래서 행의 모든 검사(구조·선언 밖 필드·
행 세율 읽기 전용·품목·수량/단가/할인율·금액 한도)를 여기 한 곳에서 하고, 저장은 오류가 있으면 422, calculate는 200 +
같은 `errors[]`로 낸다.

- 행 세율(읽기 전용, dm §1.3): 기존 행(같은 개정의 `id`, 같은 품목)은 저장된 스냅샷 세율, 새 행은 품목 기본 세율 →
  없으면 기업 기본 세율 → 없으면 10%(오너 결정 기본 부가세).
- 새 행은 활성·선택 가능 품목만(`INACTIVE_PRODUCT`, E1). 기존 행은 품목이 비활성이 돼도 유지할 수 있다(스냅샷, E2).
  `id`가 그 개정의 행이 아니거나 품목이 바뀌었으면 새 행으로 본다(오류 아님).
- 금액은 `quotation.domain.pricing`(C-07)이 검증·계산한다. 클라이언트가 보낸 금액·합계 필드는 받지 않는다(선언 밖 필드).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.catalog import public as catalog
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application.dto import (
    DESCRIPTION_MAX,
    STRUCTURE_ERRORS,
    QuotationLineIn,
)
from chz_crm.modules.quotation.domain.pricing import (
    LineInput,
    PricedLine,
    QuotationPricing,
    calculate_quotation,
)
from chz_crm.shared.errors import FieldError

#: 기업 기본 세율 행이 없을 때의 행 세율(오너 결정: 기본 부가세 10%)
FALLBACK_TAX_RATE = Decimal("10.00")
_ZERO = Decimal("0")
#: 행 모델에서 선언 밖 필드로 보지 않는 내부 표시(구조 오류 행)
_INVALID_MARK = "_invalid"


@dataclass(frozen=True)
class ExistingLine:
    """편집 중인 개정의 저장된 행(스냅샷)."""

    id: UUID
    product_id: UUID
    product_code: str
    product_name: str
    uom_code: str
    tax_rate: Decimal


@dataclass(frozen=True)
class CheckedLine:
    """저장할 수 있는 행(검증 통과). `kept_id`는 유지하는 기존 행 id(새 행이면 None)."""

    kept_id: UUID | None
    product_id: UUID
    product_code: str
    product_name: str
    uom_code: str
    description: str | None
    quantity: Decimal
    unit_price: Decimal
    discount_rate: Decimal
    tax_rate: Decimal
    line_net: Decimal
    line_tax: Decimal


@dataclass(frozen=True)
class RowResult:
    product_id: UUID | None
    quantity: Decimal | None
    unit_price: Decimal | None
    discount_rate: Decimal | None
    tax_rate: Decimal | None
    line_net: Decimal | None
    line_tax: Decimal | None
    line_total: Decimal | None


@dataclass(frozen=True)
class LineCheck:
    currency: str
    pricing: QuotationPricing
    rows: tuple[RowResult, ...]
    errors: tuple[FieldError, ...]
    #: 오류가 없을 때만 — 저장할 행(요청 순서)
    lines: tuple[CheckedLine, ...] | None
    subtotal: Decimal | None
    tax_total: Decimal | None
    grand_total: Decimal | None

    @property
    def is_valid(self) -> bool:
        return not self.errors

    def valid(self) -> ValidLines | None:
        """오류가 없으면 저장할 행과 합계(모두 값이 있다), 아니면 None."""
        if self.errors or self.lines is None:
            return None
        if self.subtotal is None or self.tax_total is None or self.grand_total is None:
            return None  # pragma: no cover - 오류가 없으면 합계가 있다
        return ValidLines(self.lines, self.subtotal, self.tax_total, self.grand_total)


@dataclass(frozen=True)
class ValidLines:
    lines: tuple[CheckedLine, ...]
    subtotal: Decimal
    tax_total: Decimal
    grand_total: Decimal


@dataclass
class _Row:
    index: int
    errors: list[FieldError]
    #: 행이 객체가 아니었다(구조 오류는 `lines[i]` 하나로만 알린다 — 칸별 오류를 덧붙이지 않는다)
    malformed: bool = False
    #: 요청 행의 `id`(같은 요청에서 처음 나온 것만)
    requested_id: UUID | None = None
    product_id: UUID | None = None
    kept: ExistingLine | None = None
    product: catalog.ProductState | None = None
    description: str | None = None
    tax_rate: Decimal | None = None


def _error(field: str, code: str, message: str) -> FieldError:
    return FieldError(field=field, code=code, message=message)


def _uuid(value: Any) -> UUID | None:
    if isinstance(value, UUID):
        return value
    if not isinstance(value, str):
        raise ValueError
    return UUID(value)


def _parse_row(index: int, line: QuotationLineIn, seen_kept: set[UUID]) -> _Row:
    row = _Row(index=index, errors=[])
    prefix = f"lines[{index}]."
    extras = dict(line.model_extra or {})
    if extras.pop(_INVALID_MARK, None):
        row.malformed = True  # 구조 오류(행이 객체가 아님)는 이미 보고했다
        return row
    raw_id = line.id
    if raw_id is not None:
        try:
            parsed = _uuid(raw_id)
        except ValueError:
            row.errors.append(_error(prefix + "id", "INVALID_FORMAT", "행 id 형식이 아닙니다."))
        else:
            if parsed is not None and parsed not in seen_kept:
                row.requested_id = parsed
                seen_kept.add(parsed)
    if line.product_id is None:
        row.errors.append(_error(prefix + "productId", "REQUIRED", "품목을 선택해 주세요."))
    else:
        try:
            row.product_id = _uuid(line.product_id)
        except ValueError:
            row.errors.append(
                _error(prefix + "productId", "INVALID_FORMAT", "품목 id 형식이 아닙니다.")
            )
    raw_desc = line.description
    if raw_desc is not None:
        if not isinstance(raw_desc, str):
            row.errors.append(
                _error(prefix + "description", "INVALID_TYPE", "문자열이어야 합니다.")
            )
        elif len(raw_desc) > DESCRIPTION_MAX:
            row.errors.append(
                _error(
                    prefix + "description",
                    "TOO_LONG",
                    f"{DESCRIPTION_MAX}자까지 입력할 수 있습니다.",
                )
            )
        else:
            row.description = raw_desc.strip() or None
    for key in sorted(extras):
        if key == "taxRate":
            row.errors.append(
                _error(
                    prefix + "taxRate",
                    "TAX_RATE_READ_ONLY",
                    "행 세율은 서버가 정합니다(읽기 전용).",
                )
            )
        else:
            row.errors.append(_error(prefix + key, "UNKNOWN_FIELD", "알 수 없는 항목입니다."))
    return row


def _must[T](value: T | None) -> T:
    if value is None:  # pragma: no cover - 오류가 없을 때만 부른다(검증을 통과한 행)
        raise RuntimeError("검증을 통과한 행에 값이 없다")
    return value


def _checked(row: _Row, priced: PricedLine, uoms: Mapping[UUID, Any]) -> CheckedLine:
    """오류가 없는 요청의 행 → 저장할 행. 유지한 행은 스냅샷, 새 행은 지금의 카탈로그 값."""
    if row.kept is not None:
        code, name, uom = row.kept.product_code, row.kept.product_name, row.kept.uom_code
    else:
        product = _must(row.product)
        code, name, uom = product.code, product.name, uoms[product.uom_id].code
    return CheckedLine(
        kept_id=row.kept.id if row.kept is not None else None,
        product_id=_must(row.product_id),
        product_code=code,
        product_name=name,
        uom_code=uom,
        description=row.description,
        quantity=_must(priced.quantity),
        unit_price=_must(priced.unit_price),
        discount_rate=_must(priced.discount_rate),
        tax_rate=_must(row.tax_rate),
        line_net=_must(priced.line_net),
        line_tax=_must(priced.line_tax),
    )


def _discount(raw: Any) -> Any:
    """할인율은 생략·빈 칸이면 0%(입력 중 미리보기도 같은 규칙)."""
    return _ZERO if raw is None or raw == "" else raw


def check_lines(
    session: Session,
    *,
    currency: str,
    lines: Sequence[QuotationLineIn],
    extras: Mapping[str, Any] | None = None,
    existing: Mapping[UUID, ExistingLine] | None = None,
) -> LineCheck:
    """행 목록을 검증·계산한다. `extras`는 본문 모델의 선언 밖 최상위 필드(구조 오류 포함)."""
    existing = existing or {}
    head: list[FieldError] = []
    for item in (extras or {}).get(STRUCTURE_ERRORS, []) or []:
        field, code, message = item
        head.append(_error(field, code, message))
    for key in sorted(k for k in (extras or {}) if k != STRUCTURE_ERRORS):
        head.append(_error(key, "UNKNOWN_FIELD", "알 수 없는 항목입니다."))

    seen: set[UUID] = set()
    rows = [_parse_row(i, line, seen) for i, line in enumerate(lines)]

    products = catalog.product_states(session, [r.product_id for r in rows if r.product_id])
    uoms = iam.unit_of_measure_refs(session, {p.uom_id for p in products.values()})
    product_taxes = iam.tax_rate_refs(
        session, {p.default_tax_rate_id for p in products.values() if p.default_tax_rate_id}
    )
    default_tax = iam.default_tax_rate(session)
    company_rate = default_tax.rate if default_tax is not None else FALLBACK_TAX_RATE

    for row in rows:
        prefix = f"lines[{row.index}]."
        if row.product_id is None:
            continue
        stored = existing.get(row.requested_id) if row.requested_id is not None else None
        if stored is not None and stored.product_id == row.product_id:
            row.kept = stored
            row.tax_rate = stored.tax_rate
            row.product = products.get(row.product_id)
            continue
        product = products.get(row.product_id)
        if product is None:
            row.errors.append(_error(prefix + "productId", "INVALID_VALUE", "없는 품목입니다."))
            continue
        if not product.is_selectable:
            row.errors.append(
                _error(
                    prefix + "productId",
                    "INACTIVE_PRODUCT",
                    "비활성이거나 선택할 수 없는 품목입니다.",
                )
            )
            continue
        row.product = product
        tax = (
            product_taxes.get(product.default_tax_rate_id) if product.default_tax_rate_id else None
        )
        row.tax_rate = tax.rate if tax is not None else company_rate

    pricing = calculate_quotation(
        currency,
        [
            LineInput(
                quantity=line.quantity,
                unit_price=line.unit_price,
                discount_rate=_discount(line.discount_rate),
                tax_rate=row.tax_rate if row.tax_rate is not None else _ZERO,
            )
            for row, line in zip(rows, lines, strict=True)
        ],
    )

    by_row: dict[int, list[FieldError]] = {r.index: list(r.errors) for r in rows}
    document: list[FieldError] = []
    for e in pricing.errors:
        target = document
        if e.field.startswith("lines["):
            index = int(e.field[len("lines[") : e.field.index("]")])
            if rows[index].malformed:
                continue
            target = by_row[index]
        target.append(_error(e.field, e.code, e.message))
    errors: list[FieldError] = list(head)
    for row in rows:
        errors.extend(by_row[row.index])
    errors.extend(document)

    results: list[RowResult] = []
    for row, priced in zip(rows, pricing.lines, strict=True):
        ok = not by_row[row.index] and row.tax_rate is not None and priced.is_valid
        results.append(
            RowResult(
                product_id=row.product_id,
                quantity=priced.quantity,
                unit_price=priced.unit_price,
                discount_rate=priced.discount_rate,
                tax_rate=row.tax_rate,
                line_net=priced.line_net if ok else None,
                line_tax=priced.line_tax if ok else None,
                line_total=priced.line_total if ok else None,
            )
        )

    checked = (
        None
        if errors
        else tuple(_checked(r, p, uoms) for r, p in zip(rows, pricing.lines, strict=True))
    )
    return LineCheck(
        currency=currency,
        pricing=pricing,
        rows=tuple(results),
        errors=tuple(errors),
        lines=checked,
        subtotal=pricing.subtotal if not errors else None,
        tax_total=pricing.tax_total if not errors else None,
        grand_total=pricing.grand_total if not errors else None,
    )
