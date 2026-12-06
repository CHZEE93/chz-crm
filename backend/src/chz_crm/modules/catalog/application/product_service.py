"""상품 생성·수정·활성/비활성 (V5, E1). 모든 변경은 감사를 남긴다(`catalog` 소유 행위).

- 코드는 기업 안에서 유일 — DB 제약이 최종 방어선이고, 경합으로 걸리면 422 `INVALID_VALUE`(code 필드)다.
- 물리 삭제는 없다. 비활성은 새 견적 라인 선택만 막고 기존 값(스냅샷)은 그대로다.
- 활성/비활성은 이미 그 상태면 아무것도 바꾸지 않고(감사·버전 증가 없음) 현재 상태를 돌려준다(재시도 안전).
- ERP가 원본(`master_source='ERP'`)이면 ERP 원본 필드(`ERP_OWNED_FIELDS`)는 바꿀 수 없다(ADR-015).
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from chz_crm.modules.catalog.domain.product import ERP_OWNED_FIELDS, MasterSource, ProductType
from chz_crm.modules.catalog.infrastructure.models import Product
from chz_crm.modules.iam import public as iam
from chz_crm.shared.audit import record_audit
from chz_crm.shared.command import CommandContext
from chz_crm.shared.errors import ApiError, FieldError
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, SortField

#: 요청 필드 이름(snake_case) → JSON 필드 이름 (오류 `errors[].field`)
JSON_NAME = {
    "code": "code",
    "name": "name",
    "type": "type",
    "uom_id": "uomId",
    "base_price": "basePrice",
    "default_tax_rate_id": "defaultTaxRateId",
    "is_sellable": "isSellable",
}


@dataclass(frozen=True)
class ProductInput:
    code: str
    name: str
    type: str
    uom_id: UUID
    base_price: Decimal
    default_tax_rate_id: UUID | None = None
    is_sellable: bool = True


def invalid(field: str, message: str) -> ApiError:
    return ApiError(
        422,
        "VALIDATION_ERROR",
        "Validation failed",
        detail="1개 항목을 확인해 주세요.",
        errors=[FieldError(field=field, code="INVALID_VALUE", message=message)],
        next_action="FIX_FIELDS",
    )


def _check_references(session: Session, uom_id: UUID | None, tax_rate_id: UUID | None) -> None:
    """참조 값 두 개를 모두 확인해 오류를 한 번에 낸다(코드 중복은 flush 시점 — `_flush_unique_code`)."""
    problems: list[FieldError] = []
    if uom_id is not None and uom_id not in iam.unit_of_measure_refs(session, [uom_id]):
        problems.append(
            FieldError(
                field="uomId", code="INVALID_VALUE", message="존재하지 않는 판매 단위입니다."
            )
        )
    if tax_rate_id is not None:
        rate = iam.tax_rate_refs(session, [tax_rate_id]).get(tax_rate_id)
        if rate is None or not rate.is_active:
            problems.append(
                FieldError(
                    field="defaultTaxRateId",
                    code="INVALID_VALUE",
                    message="존재하지 않거나 비활성인 세율입니다.",
                )
            )
    if problems:
        raise ApiError(
            422,
            "VALIDATION_ERROR",
            "Validation failed",
            detail=f"{len(problems)}개 항목을 확인해 주세요.",
            errors=problems,
            next_action="FIX_FIELDS",
        )


def _flush_unique_code(session: Session) -> None:
    """SAVEPOINT 안에서 flush — 코드 중복(경합 포함)을 422로 바꾸고 트랜잭션은 살린다."""
    try:
        with session.begin_nested():
            session.flush()
    except IntegrityError as exc:
        if "uq_product_company_id_code" in str(exc.orig):
            raise invalid("code", "이미 사용 중인 상품 코드입니다.") from None
        raise


def create_product(session: Session, data: ProductInput) -> Product:
    _check_references(session, data.uom_id, data.default_tax_rate_id)
    product = Product(
        code=data.code,
        name=data.name,
        type=data.type,
        uom_id=data.uom_id,
        base_price=data.base_price,
        default_tax_rate_id=data.default_tax_rate_id,
        is_active=True,
        is_sellable=data.is_sellable,
        master_source=MasterSource.CRM.value,
    )
    session.add(product)
    _flush_unique_code(session)
    record_audit(session, "product.create", product)
    return product


def update_product(session: Session, product: Product, changes: Mapping[str, Any]) -> Product:
    """`changes`: 바꿀 필드만(키는 `JSON_NAME`의 snake_case). 값이 같으면 건너뛴다."""
    if product.master_source == MasterSource.ERP.value:
        locked = sorted(k for k in changes if k in ERP_OWNED_FIELDS)
        if locked:
            raise invalid(JSON_NAME[locked[0]], "ERP가 원본인 필드는 CRM에서 수정할 수 없습니다.")
    effective = {k: v for k, v in changes.items() if getattr(product, k) != v}
    _check_references(session, effective.get("uom_id"), effective.get("default_tax_rate_id"))
    for key, value in effective.items():
        setattr(product, key, value)
    if effective:
        _flush_unique_code(session)
        record_audit(session, "product.update", product)
    return product


def set_active(session: Session, product: Product, *, active: bool) -> Product:
    if product.is_active == active:
        return product
    product.is_active = active
    session.flush()
    record_audit(session, "product.activate" if active else "product.deactivate", product)
    return product


def products_by_id(session: Session, ids: Collection[UUID]) -> list[Product]:
    wanted = sorted(set(ids))
    if not wanted:
        return []
    return list(session.scalars(select(Product).where(Product.id.in_(wanted))).all())


def get_product(session: Session, product_id: UUID, *, for_update: bool = False) -> Product | None:
    stmt = select(Product).where(Product.id == product_id)
    if for_update:
        stmt = stmt.with_for_update()
    return session.scalars(stmt).one_or_none()


def load_target(ctx: CommandContext, product_id: UUID) -> None:
    """명령의 범위 단계: 대상 상품을 `FOR UPDATE`로 잠그고 `ctx.target`에 둔다(없음·다른 기업 = 404)."""
    ctx.load_target(Product, product_id)


def list_products(session: Session, query: ListQuery) -> tuple[list[Product], int]:
    rows, total = query.fetch_offset(session, select(Product))
    return list(rows), total


#: 목록 선언(검색·필터·정렬·페이지, api-conventions §4)
PRODUCT_LIST = ListSpec(
    id_column=Product.id,
    filters={
        "code": FilterField(Product.code, FieldType.STRING),
        "name": FilterField(Product.name, FieldType.STRING),
        "type": FilterField(
            Product.type, FieldType.ENUM, choices=tuple(t.value for t in ProductType)
        ),
        "uomId": FilterField(Product.uom_id, FieldType.UUID),
        "isActive": FilterField(Product.is_active, FieldType.BOOLEAN),
        "isSellable": FilterField(Product.is_sellable, FieldType.BOOLEAN),
        "masterSource": FilterField(
            Product.master_source, FieldType.ENUM, choices=tuple(m.value for m in MasterSource)
        ),
    },
    sorts={
        "code": SortField(Product.code, FieldType.STRING),
        "name": SortField(Product.name, FieldType.STRING),
        "basePrice": SortField(Product.base_price, FieldType.DECIMAL),
        "createdAt": SortField(Product.created_at, FieldType.DATETIME),
    },
    default_sort=("code",),
    search=lambda q: (
        Product.code.icontains(q, autoescape=True) | Product.name.icontains(q, autoescape=True)
    ),
)
