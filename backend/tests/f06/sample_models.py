"""F-06 테스트 전용 샘플 엔터티와 샘플 감사 행위 목록. 업무 엔터티가 아니다.

앱 `Base.metadata`와 분리된 metadata라 마이그레이션·스키마 일치 검사에 섞이지 않는다.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import Column, MetaData, Numeric, String, Table, Uuid
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from chz_crm.shared.audit import AuditAction, AuditCatalog
from chz_crm.shared.db import NAMING_CONVENTION
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk


class F06Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


COMPANY_STUB = Table("company", F06Base.metadata, Column("id", Uuid, primary_key=True))
APP_USER_STUB = Table("app_user", F06Base.metadata, Column("id", Uuid, primary_key=True))


class SampleAccount(CompanyScoped, Versioned, F06Base):
    """감사 대상 샘플 엔터티. 민감 필드(password_hash, api_token)와 엔터티별 제외 필드(internal_note)를 가진다."""

    __tablename__ = "f06_sample_account"
    __audit_exclude__ = frozenset({"internal_note"})

    name: Mapped[str] = mapped_column(String(100), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ACTIVE")
    credit_limit: Mapped[Decimal | None] = mapped_column(Numeric(19, 4))
    password_hash: Mapped[str | None] = mapped_column(String(200))
    api_token: Mapped[str | None] = mapped_column(String(200))
    internal_note: Mapped[str | None] = mapped_column(String(200))


class SampleExpiry(CompanyScoped, F06Base):
    """거부 + 커밋에서 남는 사실 기록(만료 이력 역할)."""

    __tablename__ = "f06_sample_expiry"
    __company_table_args__ = (company_fk("account_id", "f06_sample_account"),)
    __commit_on_rejection__ = True

    account_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)


F06_TABLES = [SampleAccount.__table__, SampleExpiry.__table__]

ACCOUNT = SampleAccount.__tablename__
#: 소유 모듈은 샘플이라 임의로 customer
OWNER = "customer"
CREATE = AuditAction(f"{ACCOUNT}.create", ACCOUNT, "샘플 생성", owner_module=OWNER)
UPDATE = AuditAction(f"{ACCOUNT}.update", ACCOUNT, "샘플 수정", owner_module=OWNER)
ARCHIVE = AuditAction(f"{ACCOUNT}.archive", ACCOUNT, "샘플 보관(상태 전이)", owner_module=OWNER)
EXPIRE = AuditAction(
    f"{ACCOUNT}.expire", ACCOUNT, "샘플 만료 기록", owner_module=OWNER, commit_on_rejection=True
)

#: 테스트 전용 행위 목록 (업무 목록 `AUDIT_ACTIONS`의 자리)
SAMPLE_CATALOG = AuditCatalog([CREATE, UPDATE, ARCHIVE, EXPIRE])
