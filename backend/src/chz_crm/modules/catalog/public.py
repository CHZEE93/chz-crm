"""catalog 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

- `require_selectable_product`: 견적 라인 등 **새 라인에서 품목을 고를 때** 쓴다(E1: 비활성·선택 불가 품목은 선택 불가).
  이전 견적의 값은 스냅샷이라 이 함수와 무관하다(E2, V6 소관).
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.shared.errors import ApiError, FieldError


@dataclass(frozen=True)
class ProductRef:
    """새 라인에 쓸 수 있는 품목의 현재 값(스냅샷 원본)."""

    id: UUID
    code: str
    name: str
    type: str
    uom_id: UUID
    base_price: Decimal
    default_tax_rate_id: UUID | None


@dataclass(frozen=True)
class ProductState:
    """품목의 지금 값과 선택 가능 여부(여러 행을 한 번에 검사하는 견적 행 검증·응답용, V6)."""

    id: UUID
    code: str
    name: str
    type: str
    uom_id: UUID
    base_price: Decimal
    default_tax_rate_id: UUID | None
    is_active: bool
    is_sellable: bool

    @property
    def is_selectable(self) -> bool:
        """새 라인에서 고를 수 있는가(E1: 활성이고 선택 가능)."""
        return self.is_active and self.is_sellable


def product_states(session: Session, ids: Collection[UUID]) -> dict[UUID, ProductState]:
    """품목 id → 지금 값(현재 기업, 자동 기업 필터). 없는 id·다른 기업 id는 빠진다. 선택 가능 여부는 호출자가 판단한다
    (`require_selectable_product`와 같은 규칙 `is_selectable`) — 한 요청의 모든 행 오류를 한 번에 모으기 위해서다."""
    from chz_crm.modules.catalog.application.product_service import products_by_id

    return {
        p.id: ProductState(
            id=p.id,
            code=p.code,
            name=p.name,
            type=p.type,
            uom_id=p.uom_id,
            base_price=p.base_price,
            default_tax_rate_id=p.default_tax_rate_id,
            is_active=p.is_active,
            is_sellable=p.is_sellable,
        )
        for p in products_by_id(session, ids)
    }


def require_selectable_product(
    session: Session, product_id: UUID, *, field: str = "productId"
) -> ProductRef:
    """활성이고 선택 가능한 품목을 돌려준다. 없음·다른 기업 404, 비활성·선택 불가 422 `INACTIVE_PRODUCT`."""
    from chz_crm.modules.catalog.application.product_service import get_product

    product = get_product(session, product_id)
    if product is None:
        raise ApiError(404, "NOT_FOUND", "Not Found")
    if not (product.is_active and product.is_sellable):
        raise ApiError(
            422,
            "VALIDATION_ERROR",
            "Validation failed",
            detail="1개 항목을 확인해 주세요.",
            errors=[
                FieldError(
                    field=field,
                    code="INACTIVE_PRODUCT",
                    message="비활성이거나 선택할 수 없는 품목입니다.",
                )
            ],
            next_action="FIX_FIELDS",
        )
    return ProductRef(
        id=product.id,
        code=product.code,
        name=product.name,
        type=product.type,
        uom_id=product.uom_id,
        base_price=product.base_price,
        default_tax_rate_id=product.default_tax_rate_id,
    )
