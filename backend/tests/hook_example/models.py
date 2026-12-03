"""예시 훅 전용 샘플 기업 테이블 (업무 엔터티 아님, tests/f02/sample_models.py와 같은 방식).

앱의 `Base.metadata`와 분리된 metadata라 마이그레이션·스키마 일치 검사에 섞이지 않는다. 테스트 DB에
`crm_owner`로 만들고 `enable_tenant_rls`로 RLS를 붙인다(tests/test_sync_hooks.py의 `hook_tables`).
"""

from __future__ import annotations

from typing import cast
from uuid import UUID

from sqlalchemy import Boolean, Column, MetaData, String, Table, Uuid
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from chz_crm.shared.db import NAMING_CONVENTION
from chz_crm.shared.locking import LockOrder
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk


class HookBase(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


#: `company_id → company(id)` FK 해석용 자리표시. 실제 테이블은 마이그레이션이 만든 `company`.
COMPANY_STUB = Table("company", HookBase.metadata, Column("id", Uuid, primary_key=True))
#: `created_by`·`updated_by` → app_user(id) FK(믹스인, F-04) 해석용 자리표시. 실제 테이블은 마이그레이션의 app_user.
APP_USER_STUB = Table("app_user", HookBase.metadata, Column("id", Uuid, primary_key=True))


class HookItem(CompanyScoped, Versioned, HookBase):
    """상류 모듈의 집계 루트 역할 (예: 고객)."""

    __tablename__ = "f09_hook_item"

    status: Mapped[str] = mapped_column(String(20), nullable=False, default="ACTIVE")


class HookChild(CompanyScoped, HookBase):
    """하류 모듈의 행 역할 (예: 열린 기회)."""

    __tablename__ = "f09_hook_child"
    __company_table_args__ = (company_fk("item_id", "f09_hook_item"),)

    item_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    is_open: Mapped[bool] = mapped_column(Boolean, nullable=False)


class HookLog(CompanyScoped, HookBase):
    """하류 훅이 같은 트랜잭션에서 남기는 기록 (사실 기록: 거부+커밋에서 남을 수 있다)."""

    __tablename__ = "f09_hook_log"
    __company_table_args__ = (company_fk("item_id", "f09_hook_item"),)
    __commit_on_rejection__ = True

    item_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)


HOOK_LOCK_ORDER = LockOrder(["f09_hook_item", "f09_hook_child"])
HOOK_TABLES: list[Table] = [cast(Table, m.__table__) for m in (HookItem, HookChild, HookLog)]
