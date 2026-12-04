"""customer 모델: Account·Contact·AccountAddress (data-model §3.2, C-01·C-02).

- 소유자 FK `(company_id, owner_user_id) → company_membership(company_id, user_id)` (V-26).
- Contact는 한 Account에 속하고 `account_id`는 생성 후 바꾸지 않는다(V-20, API에 수정 경로가 없다).
- 주요 담당자 `account.primary_contact_id`: 복합 FK `account(company_id, id, primary_contact_id)
  → contact(company_id, account_id, id)` — 같은 고객 소속 Contact만(dm §3.2 v1.0.9). account ↔ contact가 서로를
  가리키므로 이 FK는 마이그레이션에서 contact 생성 뒤에 붙인다(`use_alter`).
- 확정 키 부분 유일 인덱스 `uq_account_registration_key`(보관 고객 포함). 동시 등록의 제약 위반은 이 이름으로
  오류 코드를 정한다(V-08, `application.duplicates.CONSTRAINT_CODES`).
- 주소는 Account 집계의 일부다(자체 version 없음). 주소를 바꾸면 Account `version`이 오른다(rules §10).
- 물리 삭제 없음: 런타임 역할의 account·contact DELETE 권한을 회수한다(마이그레이션 0013). 주소는 개정 단위
  일괄 교체라 지울 수 있다.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk

ACTIVE = "ACTIVE"
ARCHIVED = "ARCHIVED"
INACTIVE = "INACTIVE"
ACCOUNT_STATUSES = (ACTIVE, ARCHIVED)
CONTACT_STATUSES = (ACTIVE, INACTIVE)
ADDRESS_TYPES = ("BILLING", "SHIPPING", "OTHER")

#: 확정 키 부분 유일 인덱스 이름 (제약 이름 → 오류 코드 매핑, V-08)
REGISTRATION_KEY_INDEX = "uq_account_registration_key"
#: 주요 담당자 복합 FK 이름
PRIMARY_CONTACT_FK = "fk_account_company_id_id_primary_contact_id_contact"
#: 고객 분류 코드셋 (iam F-08 시드 `ACCOUNT_CLASS`)
ACCOUNT_CLASS_CODE_SET = "ACCOUNT_CLASS"

#: 감사 변경 요약에서 빼는 파생 값(원본 필드의 변경으로 충분하다)
_DERIVED = frozenset(
    {"name_normalized", "registration_no_normalized", "phone_e164", "email_normalized"}
)


class Account(CompanyScoped, Versioned, Base):
    __tablename__ = "account"
    __audit_exclude__ = _DERIVED | frozenset({"custom_fields"})
    __company_table_args__ = (
        UniqueConstraint("company_id", "account_number"),
        company_fk("owner_user_id", "company_membership", "user_id"),
        company_fk("classification_code", "code_value"),
        ForeignKeyConstraint(
            ["company_id", "id", "primary_contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name=PRIMARY_CONTACT_FK,
            use_alter=True,
        ),
        CheckConstraint("status IN ('ACTIVE', 'ARCHIVED')", name="status"),
        CheckConstraint("(status = 'ARCHIVED') = (archived_at IS NOT NULL)", name="archived_at"),
        CheckConstraint(
            "(jurisdiction IS NULL AND registration_type IS NULL AND registration_no IS NULL "
            "AND registration_no_normalized IS NULL) OR (jurisdiction IS NOT NULL AND "
            "registration_type IS NOT NULL AND registration_no IS NOT NULL AND "
            "registration_no_normalized IS NOT NULL)",
            name="registration_complete",
        ),
    )

    #: 고객 번호 `C-000123` (F-08 사전 할당, 결번 허용)
    account_number: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    name_normalized: Mapped[str] = mapped_column(String(200), nullable=False)
    jurisdiction: Mapped[str | None] = mapped_column(String(10), nullable=True)
    registration_type: Mapped[str | None] = mapped_column(String(20), nullable=True)
    registration_no: Mapped[str | None] = mapped_column(String(50), nullable=True)
    registration_no_normalized: Mapped[str | None] = mapped_column(String(50), nullable=True)
    classification_code: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    phone_e164: Mapped[str | None] = mapped_column(String(20), nullable=True)
    website_domain: Mapped[str | None] = mapped_column(String(253), nullable=True)
    primary_contact_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ACTIVE)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: TEAM 범위(P1) 예약 컬럼 (오너 결정 B-4)
    owner_team_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 사용자 정의 필드(P2, ADR-006) 자리
    custom_fields: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )


class Contact(CompanyScoped, Versioned, Base):
    __tablename__ = "contact"
    __audit_exclude__ = _DERIVED | frozenset({"custom_fields"})
    __company_table_args__ = (
        company_fk("account_id", "account"),
        company_fk("owner_user_id", "company_membership", "user_id"),
        # account.primary_contact_id 복합 FK 대상 (같은 고객 소속만)
        UniqueConstraint("company_id", "account_id", "id"),
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="status"),
    )

    account_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    business_email: Mapped[str | None] = mapped_column(String(254), nullable=True)
    email_normalized: Mapped[str | None] = mapped_column(String(254), nullable=True)
    business_phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    phone_e164: Mapped[str | None] = mapped_column(String(20), nullable=True)
    job_title: Mapped[str | None] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ACTIVE)
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    owner_team_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    custom_fields: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )


class AccountAddress(CompanyScoped, Base):
    __tablename__ = "account_address"
    __company_table_args__ = (
        company_fk("account_id", "account"),
        CheckConstraint("type IN ('BILLING', 'SHIPPING', 'OTHER')", name="type"),
    )

    account_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    type: Mapped[str] = mapped_column(String(16), nullable=False)
    line1: Mapped[str] = mapped_column(String(200), nullable=False)
    line2: Mapped[str | None] = mapped_column(String(200), nullable=True)
    city: Mapped[str | None] = mapped_column(String(100), nullable=True)
    postal_code: Mapped[str | None] = mapped_column(String(20), nullable=True)
    #: ISO 3166-1 alpha-2
    country: Mapped[str] = mapped_column(String(2), nullable=False)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


# 확정 키: 보관 고객 포함 부분 유일 (dm §3.2). company_id 선두.
Index(
    REGISTRATION_KEY_INDEX,
    Account.company_id,
    Account.jurisdiction,
    Account.registration_type,
    Account.registration_no_normalized,
    unique=True,
    postgresql_where=Account.registration_no_normalized.isnot(None),
)
# 후보 신호·목록 조회 (모두 company_id 선두, rules §1)
Index("ix_account_company_id_name_normalized", Account.company_id, Account.name_normalized)
Index("ix_account_company_id_website_domain", Account.company_id, Account.website_domain)
Index("ix_account_company_id_phone_e164", Account.company_id, Account.phone_e164)
Index("ix_account_company_id_owner_user_id", Account.company_id, Account.owner_user_id)
Index("ix_contact_company_id_account_id", Contact.company_id, Contact.account_id)
Index("ix_contact_company_id_email_normalized", Contact.company_id, Contact.email_normalized)
Index("ix_contact_company_id_owner_user_id", Contact.company_id, Contact.owner_user_id)
Index(
    "ix_account_address_company_id_account_id", AccountAddress.company_id, AccountAddress.account_id
)
# 유형별 기본 주소는 하나
Index(
    "uq_account_address_default",
    AccountAddress.company_id,
    AccountAddress.account_id,
    AccountAddress.type,
    unique=True,
    postgresql_where=AccountAddress.is_default,
)
