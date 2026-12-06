"""견적 모델: Quotation(계보)·QuotationRevision(개정)·QuotationLine·QuotationStatusHistory (data-model §3.3, V6 C-08).

- 계보 ↔ 개정: 기회당 계보 1개 `UNIQUE(company_id, opportunity_id)`, 계보당 유효 개정 1개(부분 유일 인덱스
  `WHERE status IN (DRAFT, PENDING_APPROVAL, APPROVED, SENT, ACCEPTED)`), `UNIQUE(company_id, quotation_id,
  revision_no)`. 견적 번호 `UNIQUE(company_id, quote_number)`(결번 없음, rules §8).
- `opportunity_id`·`account_id`는 생성 후 바꾸지 않는다(rules §10, 수정 경로 없음). 담당자 복합 FK
  `(company_id, account_id, contact_id) → contact(company_id, account_id, id)` — 같은 고객 소속만.
- 소유자 FK `(company_id, owner_user_id) → company_membership` (V-26). 견적 소유자는 기회 소유자를 따른다.
- 목록용 파생 값(`latest_*`)은 최신 개정의 사본이고 같은 트랜잭션에서 함께 갱신한다(dm §3.3 v1.0.9).
- 수락 개정 FK `(company_id, id, accepted_revision_id) → quotation_revision(company_id, quotation_id, id)`는
  두 테이블이 서로를 가리켜 마이그레이션이 개정 테이블 뒤에 단다(같은 이름).
- 전이(C-09)·수락(C-10) 컬럼. 만료 기록은 거부 + 커밋에서 남을 수 있는 사실 기록이다(`_ExpiryFact`).
- 물리 삭제: DRAFT 개정의 라인만(개정 단위 일괄 교체, dm §1.1). 계보·개정은 DELETE 권한 회수, 상태 이력은 추가 전용.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    UniqueConstraint,
    Uuid,
    inspect,
)
from sqlalchemy.orm import Mapped, Session, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk

DRAFT = "DRAFT"
PENDING_APPROVAL = "PENDING_APPROVAL"
APPROVED = "APPROVED"
REJECTED = "REJECTED"
SENT = "SENT"
ACCEPTED = "ACCEPTED"
DECLINED = "DECLINED"
WITHDRAWN = "WITHDRAWN"
EXPIRED = "EXPIRED"
REVISION_STATUSES = (
    DRAFT,
    PENDING_APPROVAL,
    APPROVED,
    REJECTED,
    SENT,
    ACCEPTED,
    DECLINED,
    WITHDRAWN,
    EXPIRED,
)
#: 계보당 하나만 있을 수 있는 저장 상태(부분 유일 인덱스, dm §3.3)
ACTIVE_CANDIDATE_STATUSES = (DRAFT, PENDING_APPROVAL, APPROVED, SENT, ACCEPTED)
#: 저장 상태가 이것이고 `now >= expires_at`이면 유효 상태 EXPIRED (dm §3.3 만료)
EXPIRING_STATUSES = (PENDING_APPROVAL, APPROVED, SENT)
#: 새 개정(복사)의 원본이 될 수 있는 종결 저장 상태 (dm §3.3 "새 개정"). SENT 즉시 개정·만료본은 C-09가 따로 다룬다
REVISABLE_STATUSES = (REJECTED, WITHDRAWN, DECLINED, EXPIRED)
ACCEPTANCE_CHANNELS = ("EMAIL", "SIGNED_DOCUMENT", "PURCHASE_ORDER", "OTHER")

#: 이름이 63자를 넘거나 마이그레이션이 따로 다는 제약은 이름을 직접 준다(마이그레이션과 같은 이름).
CONTACT_FK = "fk_quotation_company_id_account_id_contact_id_contact"
ACCEPTED_REVISION_FK = "fk_quotation_accepted_revision"
COPIED_FROM_FK = "fk_quotation_revision_copied_from"
ACTIVE_REVISION_INDEX = "uq_quotation_revision_company_id_quotation_id_active"
HISTORY_REVISION_FK = "fk_quotation_status_history_revision"

#: 금액(통화 자릿수로 반올림된 값)·수량·단가 numeric(19,4), 율 numeric(5,2) (dm §1.2)
MONEY = Numeric(19, 4)
QUANTITY = Numeric(19, 4)
RATE = Numeric(5, 2)


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


# ---------------------------------------------------------------- 거부 + 커밋 (만료 기록, rules §5 방식 A)

#: 만료 기록으로 바뀐 행 `(클래스, PK)`. 거부 + 커밋에서 이 세 테이블은 **이 행들만** 남을 수 있다(행 단위 좁히기).
EXPIRY_FACT_ROWS = "quotation.expiry_fact_rows"


def row_key(obj: object) -> tuple[type, tuple[Any, ...]]:
    """Unit of Work가 flush 기록에 쓰는 것과 같은 행 키(`tenancy._row_key`)."""
    return type(obj), tuple(inspect(type(obj)).primary_key_from_instance(obj))


def mark_expiry_fact(session: Session, obj: object) -> None:
    """만료 기록이 바꾼(또는 만든) 행으로 표시한다. PK가 채워진 뒤(flush 뒤) 부른다."""
    session.info.setdefault(EXPIRY_FACT_ROWS, set()).add(row_key(obj))


class _ExpiryFact:
    """계보·개정·상태 이력은 거부 + 커밋에서 **만료 기록 행만** 남을 수 있다(그 밖의 변경이 섞이면 전체 롤백)."""

    __commit_on_rejection__ = True

    @classmethod
    def __rejection_offenders__(cls, session: Session, scope: Any) -> list[str]:
        allowed = session.info.get(EXPIRY_FACT_ROWS, set())
        net = (scope.inserted - scope.deleted) | (scope.updated - scope.deleted)
        net |= scope.deleted - scope.inserted
        return sorted(
            f"{cls.__name__}({key[1]})" for key in net if key[0] is cls and key not in allowed
        )


class Quotation(_ExpiryFact, CompanyScoped, Versioned, Base):
    """견적 계보. 원본은 개정이고 `latest_*`는 목록·패널 표시용 사본이다."""

    __tablename__ = "quotation"
    __company_table_args__ = (
        UniqueConstraint("company_id", "quote_number"),
        UniqueConstraint("company_id", "opportunity_id"),
        company_fk("opportunity_id", "opportunity"),
        company_fk("account_id", "account"),
        ForeignKeyConstraint(
            ["company_id", "account_id", "contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name=CONTACT_FK,
        ),
        company_fk("owner_user_id", "company_membership", "user_id"),
        ForeignKeyConstraint(
            ["company_id", "id", "accepted_revision_id"],
            [
                "quotation_revision.company_id",
                "quotation_revision.quotation_id",
                "quotation_revision.id",
            ],
            name=ACCEPTED_REVISION_FK,
            use_alter=True,
        ),
        CheckConstraint(_in("latest_status", REVISION_STATUSES), name="latest_status"),
        CheckConstraint("latest_revision_no >= 1", name="latest_revision_no"),
        CheckConstraint("latest_subtotal >= 0 AND latest_grand_total >= 0", name="latest_amounts"),
    )

    #: 견적 번호 `Q-2026-000123` (결번 없음, 업무 트랜잭션 안 채번)
    quote_number: Mapped[str] = mapped_column(String(30), nullable=False)
    #: 생성 후 변경 불가 (rules §10)
    opportunity_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 생성 후 변경 불가 — 기회의 고객 (rules §10)
    account_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 고객 담당자(그 고객 소속). 생성 시 기회의 고객 담당자가 기본값
    contact_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    latest_revision_no: Mapped[int] = mapped_column(Integer, nullable=False)
    accepted_revision_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    latest_status: Mapped[str] = mapped_column(String(20), nullable=False)
    latest_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    latest_subtotal: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    latest_grand_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    #: 기회 소유자를 따른다
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: TEAM 범위(P1) 예약 컬럼 (오너 결정 B-4)
    owner_team_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)


class QuotationRevision(_ExpiryFact, CompanyScoped, Versioned, Base):
    """견적 개정(버전). DRAFT만 내용을 고친다. 합계·정책 값은 서버가 금액 모듈로 계산해 저장한 정본이다."""

    __tablename__ = "quotation_revision"
    __company_table_args__ = (
        UniqueConstraint("company_id", "quotation_id", "revision_no"),
        UniqueConstraint("company_id", "quotation_id", "id"),
        company_fk("quotation_id", "quotation"),
        ForeignKeyConstraint(
            ["company_id", "quotation_id", "copied_from_revision_id"],
            [
                "quotation_revision.company_id",
                "quotation_revision.quotation_id",
                "quotation_revision.id",
            ],
            name=COPIED_FROM_FK,
        ),
        ForeignKeyConstraint(["currency"], ["currency.code"]),
        ForeignKeyConstraint(["submitted_by"], ["app_user.id"]),
        ForeignKeyConstraint(["decided_by"], ["app_user.id"]),
        ForeignKeyConstraint(["sent_recorded_by"], ["app_user.id"]),
        ForeignKeyConstraint(["accepted_recorded_by"], ["app_user.id"]),
        company_fk("accepted_contact_id", "contact"),
        CheckConstraint(_in("status", REVISION_STATUSES), name="status"),
        CheckConstraint("revision_no >= 1", name="revision_no"),
        CheckConstraint(
            "subtotal >= 0 AND tax_total >= 0 AND grand_total >= 0", name="amounts_non_negative"
        ),
        CheckConstraint("rounding_mode IN ('HALF_UP')", name="rounding_mode"),
        CheckConstraint("tax_calc_mode IN ('LINE')", name="tax_calc_mode"),
        # 자기 결정 금지: 승인·반려 모두 (dm §3.3, V-09)
        CheckConstraint(
            "decided_by IS NULL OR decided_by <> submitted_by",
            name="self_decision",
        ),
        CheckConstraint(
            "acceptance_channel IS NULL OR " + _in("acceptance_channel", ACCEPTANCE_CHANNELS),
            name="acceptance_channel",
        ),
        CheckConstraint(
            "(expired_effective_at IS NULL) = (expired_recorded_at IS NULL)", name="expired_pair"
        ),
        Index(
            ACTIVE_REVISION_INDEX,
            "company_id",
            "quotation_id",
            unique=True,
            postgresql_where=_in("status", ACTIVE_CANDIDATE_STATUSES),
        ),
    )

    quotation_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    revision_no: Mapped[int] = mapped_column(Integer, nullable=False)
    copied_from_revision_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    #: 기업 기준 통화(생성 시 복사)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    #: 유효일(업무 날짜, 기업 시간대)
    valid_until: Mapped[date] = mapped_column(Date, nullable=False)
    #: (valid_until + 1일) 00:00 기업 시간대 → UTC. valid_until과 함께 저장(rules §6)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    subtotal: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    tax_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    grand_total: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    rounding_mode: Mapped[str] = mapped_column(String(10), nullable=False)
    tax_calc_mode: Mapped[str] = mapped_column(String(10), nullable=False)
    #: 거래 조건
    terms: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    # ---- 제출·결정·발송 (C-09)
    submitted_by: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decided_by: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decision_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sent_channel: Mapped[str | None] = mapped_column(String(30), nullable=True)
    sent_recorded_by: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    # ---- 수락 (C-10)
    accepted_contact_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    acceptance_channel: Mapped[str | None] = mapped_column(String(20), nullable=True)
    acceptance_channel_note: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    acceptance_evidence_ref: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    customer_accepted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    accepted_recorded_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    accepted_recorded_by: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    acceptance_input_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # ---- 만료 기록 (C-09, dm §3.3 만료)
    expired_effective_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    expired_recorded_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    #: 철회·거절 등 종결 사유
    close_reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)


class QuotationLine(CompanyScoped, Base):
    """견적 행. 카탈로그 ID + 코드·명칭·단위·단가·할인·세율 스냅샷(E2). 금액은 서버 계산값."""

    __tablename__ = "quotation_line"
    __company_table_args__ = (
        UniqueConstraint("company_id", "revision_id", "line_no"),
        company_fk("revision_id", "quotation_revision"),
        company_fk("product_id", "product"),
        CheckConstraint("line_no >= 1", name="line_no"),
        CheckConstraint("quantity > 0", name="quantity"),
        CheckConstraint("unit_price >= 0", name="unit_price"),
        CheckConstraint("discount_rate >= 0 AND discount_rate <= 100", name="discount_rate"),
        CheckConstraint("tax_rate >= 0 AND tax_rate <= 100", name="tax_rate"),
        CheckConstraint("line_net >= 0 AND line_tax >= 0", name="amounts_non_negative"),
    )

    revision_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 1부터, 요청 순서
    line_no: Mapped[int] = mapped_column(Integer, nullable=False)
    product_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    product_code: Mapped[str] = mapped_column(String(50), nullable=False)
    product_name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    uom_code: Mapped[str] = mapped_column(String(20), nullable=False)
    quantity: Mapped[Decimal] = mapped_column(QUANTITY, nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(QUANTITY, nullable=False)
    discount_rate: Mapped[Decimal] = mapped_column(RATE, nullable=False)
    line_net: Mapped[Decimal] = mapped_column(MONEY, nullable=False)
    tax_rate: Mapped[Decimal] = mapped_column(RATE, nullable=False)
    line_tax: Mapped[Decimal] = mapped_column(MONEY, nullable=False)


class QuotationStatusHistory(_ExpiryFact, CompanyScoped, Base):
    """개정 상태 이력(추가 전용). 개정을 만들 때 `NULL → DRAFT` 한 행, 전이마다 한 행(C-09)."""

    __tablename__ = "quotation_status_history"
    __company_table_args__ = (
        ForeignKeyConstraint(
            ["company_id", "revision_id"],
            ["quotation_revision.company_id", "quotation_revision.id"],
            name=HISTORY_REVISION_FK,
        ),
        ForeignKeyConstraint(["actor_user_id"], ["app_user.id"]),
        CheckConstraint(_in("to_status", REVISION_STATUSES), name="to_status"),
        CheckConstraint(
            "from_status IS NULL OR " + _in("from_status", REVISION_STATUSES), name="from_status"
        ),
    )

    revision_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    from_status: Mapped[str | None] = mapped_column(String(20), nullable=True)
    to_status: Mapped[str] = mapped_column(String(20), nullable=False)
    reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    actor_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 효력 시각(만료는 자정, 그 밖은 기록 시각과 같다)
    effective_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


# 목록·관련 패널·소유자 범위 (모두 company_id 선두, rules §1)
Index("ix_quotation_company_id_owner_user_id", Quotation.company_id, Quotation.owner_user_id)
Index("ix_quotation_company_id_account_id", Quotation.company_id, Quotation.account_id)
Index("ix_quotation_company_id_latest_status", Quotation.company_id, Quotation.latest_status)
Index("ix_quotation_line_company_id_product_id", QuotationLine.company_id, QuotationLine.product_id)
Index(
    "ix_quotation_status_history_company_id_revision_id",
    QuotationStatusHistory.company_id,
    QuotationStatusHistory.revision_id,
    QuotationStatusHistory.recorded_at,
)
