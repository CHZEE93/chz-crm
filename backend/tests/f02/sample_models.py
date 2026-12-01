"""테스트 전용 샘플 테이블(부모·자식·사실 기록). 업무 엔터티가 아니다.

앱의 `Base.metadata`와 분리된 metadata를 써서 마이그레이션·스키마 일치 검사에 섞이지 않는다.
테이블은 테스트 DB에 `crm_owner` 역할로 만들어(소유자 = crm_owner) 기본 권한으로 런타임 역할이 쓴다.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import Column, MetaData, String, Table, Uuid
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from chz_crm.shared.db import NAMING_CONVENTION
from chz_crm.shared.locking import LockOrder
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk


class SampleBase(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


#: `company_id → company(id)` FK(믹스인) 해석용 자리표시. 실제 테이블은 마이그레이션이 만든 `company`다.
#: create_all/drop_all에서는 `SAMPLE_TABLES`만 다룬다.
COMPANY_STUB = Table("company", SampleBase.metadata, Column("id", Uuid, primary_key=True))
#: `created_by`·`updated_by` → app_user(id) FK(믹스인, F-04) 해석용 자리표시. 실제 테이블은 마이그레이션의 app_user.
APP_USER_STUB = Table("app_user", SampleBase.metadata, Column("id", Uuid, primary_key=True))


class SampleParent(CompanyScoped, Versioned, SampleBase):
    """집계 루트 역할 (version 있음)."""

    __tablename__ = "f02_sample_parent"

    name: Mapped[str] = mapped_column(String(100), nullable=False)
    children: Mapped[list[SampleChild]] = relationship(
        viewonly=True, order_by="SampleChild.id", lazy="select"
    )


class SampleChild(CompanyScoped, SampleBase):
    __tablename__ = "f02_sample_child"
    __company_table_args__ = (company_fk("parent_id", "f02_sample_parent"),)

    parent_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    note: Mapped[str] = mapped_column(String(100), nullable=False)


class SampleFact(CompanyScoped, SampleBase):
    """거부+커밋에서 남겨도 되는 사실 기록 (예: 만료 이력)."""

    __tablename__ = "f02_sample_fact"
    __company_table_args__ = (company_fk("parent_id", "f02_sample_parent"),)
    __commit_on_rejection__ = True

    parent_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    event: Mapped[str] = mapped_column(String(50), nullable=False)


#: 테스트용 잠금 순서 (부모 → 자식). SampleFact는 일부러 넣지 않는다.
SAMPLE_LOCK_ORDER = LockOrder(["f02_sample_parent", "f02_sample_child"])

#: 테스트 DB에 만들 샘플 테이블 (company 자리표시 제외)
SAMPLE_TABLES = [SampleParent.__table__, SampleChild.__table__, SampleFact.__table__]
