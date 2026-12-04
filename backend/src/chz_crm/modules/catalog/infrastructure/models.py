"""catalog 모델: `product` (V5, data-model §3.3)."""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, Numeric, String, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk


class Product(CompanyScoped, Versioned, Base):
    __tablename__ = "product"
    __company_table_args__ = (
        UniqueConstraint("company_id", "code"),
        company_fk("uom_id", "unit_of_measure"),
        company_fk("default_tax_rate_id", "tax_rate"),
        CheckConstraint("type IN ('GOODS', 'SERVICE')", name="type"),
        CheckConstraint("master_source IN ('CRM', 'ERP')", name="master_source"),
        CheckConstraint("base_price >= 0", name="base_price"),
    )

    code: Mapped[str] = mapped_column(String(50), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    type: Mapped[str] = mapped_column(String(10), nullable=False)
    uom_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    base_price: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    default_tax_rate_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    #: 활성이어도 새 견적 라인에서 고르지 못하게 할 수 있다(영업 선택 여부)
    is_sellable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    master_source: Mapped[str] = mapped_column(String(10), nullable=False, default="CRM")
    #: P2 예약(ADR-006)
    custom_fields: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
