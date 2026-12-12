"""기준 정보 모델 (F-08, data-model §3.1): 통화·코드셋·세율·단위·채번.

- `currency`: 전역 기준 정보(기업 컬럼 없음, RLS 제외 — `PRE_COMPANY_TABLES`). 런타임 역할은 읽기만 한다.
  행은 마이그레이션이 넣는다(ISO 4217 minor unit, 기술 사실 확인서 §3.12).
- 나머지는 기업 테이블(`CompanyScoped`, RLS). 기업 생성 때 시드 함수가 복사해 넣는다
  (`chz_crm.modules.iam.application.reference_seed`).
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk


class Currency(Base):
    __tablename__ = "currency"
    __table_args__ = (CheckConstraint("minor_unit BETWEEN 0 AND 4", name="minor_unit"),)

    #: ISO 4217 알파벳 코드
    code: Mapped[str] = mapped_column(String(3), primary_key=True)
    minor_unit: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)


class CodeSet(CompanyScoped, Base):
    """코드셋. `is_system`이면 값의 `code`·`requires_note`는 바꿀 수 없고 값은 지울 수 없다(표시명만 변경)."""

    __tablename__ = "code_set"
    __company_table_args__ = (UniqueConstraint("company_id", "code"),)

    code: Mapped[str] = mapped_column(String(50), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_system: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class CodeValue(CompanyScoped, Versioned, Base):
    __tablename__ = "code_value"
    __company_table_args__ = (
        company_fk("code_set_id", "code_set"),
        UniqueConstraint("company_id", "code_set_id", "code"),
    )

    code_set_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    label: Mapped[str] = mapped_column(String(100), nullable=False)
    #: 손실 사유 "기타"처럼 메모가 필수인 코드. 화면과 서버가 같은 속성으로 판단한다(Frontend §2.6).
    requires_note: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class TaxRate(CompanyScoped, Base):
    __tablename__ = "tax_rate"
    __company_table_args__ = (
        UniqueConstraint("company_id", "code"),
        CheckConstraint("rate >= 0 AND rate <= 100", name="rate"),
    )

    code: Mapped[str] = mapped_column(String(30), nullable=False)
    #: 퍼센트, 소수 2자리 (ADR-008)
    rate: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class UnitOfMeasure(CompanyScoped, Base):
    __tablename__ = "unit_of_measure"
    __company_table_args__ = (
        UniqueConstraint("company_id", "code"),
        CheckConstraint("decimal_places BETWEEN 0 AND 4", name="decimal_places"),
    )

    code: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    decimal_places: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class NumberSequence(CompanyScoped, Base):
    """업무 번호 채번 행 (rules §8). 견적만 결번 없음(업무 트랜잭션 안 FOR UPDATE), 고객·기회는 결번 허용."""

    __tablename__ = "number_sequence"
    __company_table_args__ = (
        UniqueConstraint("company_id", "doc_type", "year"),
        CheckConstraint("year >= 0", name="year"),
        CheckConstraint("next_value >= 1", name="next_value"),
    )

    doc_type: Mapped[str] = mapped_column(String(30), nullable=False)
    prefix: Mapped[str] = mapped_column(String(10), nullable=False)
    #: 연도 없는 유형은 0
    year: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    next_value: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)


# 기업당 기본 세율은 하나 (부분 유일 인덱스. `company_id` 선두)
Index(
    "uq_tax_rate_company_id_default",
    TaxRate.company_id,
    unique=True,
    postgresql_where=TaxRate.is_default,
)
