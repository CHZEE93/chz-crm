"""sales 모델 (F-08: 파이프라인·단계, data-model §3.2). 영업기회는 `opportunity_models`(V3)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, company_fk

#: 고정 단계 키(ADR-007). 로직은 `category`·`allows_quote_send`에 건다 — 표시명(`label`)에 걸지 않는다.
STAGE_KEYS = ("QUALIFICATION", "PROPOSAL", "NEGOTIATION", "WON", "LOST")
STAGE_CATEGORIES = ("OPEN", "WON", "LOST")


class Pipeline(CompanyScoped, Base):
    __tablename__ = "pipeline"
    __company_table_args__ = (UniqueConstraint("company_id", "name"),)

    name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class PipelineStage(CompanyScoped, Base):
    __tablename__ = "pipeline_stage"
    __company_table_args__ = (
        company_fk("pipeline_id", "pipeline"),
        UniqueConstraint("company_id", "pipeline_id", "stage_key"),
        # opportunity (company_id, stage_id, status) 복합 FK 대상 (V-20, rules §10. V3 0014)
        UniqueConstraint("company_id", "id", "category"),
        CheckConstraint(
            "stage_key IN ('QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST')",
            name="stage_key",
        ),
        CheckConstraint("category IN ('OPEN', 'WON', 'LOST')", name="category"),
        # 단계 키와 범주의 일치 (V-20): WON·LOST 키는 같은 이름의 범주, 나머지는 OPEN
        CheckConstraint(
            "category = CASE WHEN stage_key IN ('WON', 'LOST') THEN stage_key ELSE 'OPEN' END",
            name="category_matches_key",
        ),
    )

    pipeline_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    stage_key: Mapped[str] = mapped_column(String(20), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)
    category: Mapped[str] = mapped_column(String(10), nullable=False)
    #: 견적 발송은 이 플래그가 true인 단계에서만 (DE 화면 규칙 4)
    allows_quote_send: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


# 기업당 기본 파이프라인은 하나 (부분 유일 인덱스. `company_id` 선두)
Index(
    "uq_pipeline_company_id_default",
    Pipeline.company_id,
    unique=True,
    postgresql_where=Pipeline.is_default,
)
