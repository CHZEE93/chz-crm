"""영업기회 모델: Opportunity·OpportunityStageHistory (data-model §3.2 영업기회, ADR-007, V3 C-04).

- `(company_id, stage_id, status) → pipeline_stage(company_id, id, category)` 복합 FK: 상태와 단계 범주의 일치를
  DB가 강제한다(V-20, rules §10). status 값 집합은 category와 같다(OPEN/WON/LOST).
- `account_id`는 생성 후 바꾸지 않는다(rules §10, API에 수정 경로가 없다). 주요 담당자 복합 FK
  `(company_id, account_id, primary_contact_id) → contact(company_id, account_id, id)` — 같은 고객 소속만.
- 소유자 FK `(company_id, owner_user_id) → company_membership(company_id, user_id)` (V-26). 종료 시 담당자
  `closed_owner_user_id`도 같은 FK(실적 귀속, DE 인수 기준 F).
- `won_quotation_revision_id`: 역방향 참조라 FK 없음(rules §4). `source_lead_id`: lead 테이블은 V2(Lead)가 만들고
  그때 FK를 건다(부트스트랩 관리자, rules §11).
- 종료·재개 불변식은 CHECK로 둔다: OPEN ⇔ `closed_at` 없음, `closed_at` ⇔ `closed_owner_user_id`,
  LOST ⇔ `loss_reason_code`, WON ⇔ `won_amount`.
- 물리 삭제 없음(dm §1.1): 런타임 역할의 opportunity DELETE·TRUNCATE, 이력의 UPDATE·DELETE·TRUNCATE 권한을
  마이그레이션이 회수한다(이력은 추가 전용).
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
    Numeric,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk

OPEN = "OPEN"
WON = "WON"
LOST = "LOST"
OPPORTUNITY_STATUSES = (OPEN, WON, LOST)

#: 이력 전이 종류 (dm §3.2 `opportunity_stage_history.transition`)
ADVANCE = "ADVANCE"
REGRESS = "REGRESS"
WIN = "WIN"
LOSE = "LOSE"
REOPEN = "REOPEN"
TRANSFER = "TRANSFER"
TRANSITIONS = (ADVANCE, REGRESS, WIN, LOSE, REOPEN, TRANSFER)

#: 손실 사유 코드셋 (iam F-08 시드 `LOSS_REASON`, `requires_note`로 메모 필수 판단)
LOSS_REASON_CODE_SET = "LOSS_REASON"

#: 이름이 63자를 넘는 제약은 이름을 직접 준다(마이그레이션과 같은 이름).
STAGE_STATUS_FK = "fk_opportunity_company_id_stage_id_status_pipeline_stage"
PRIMARY_CONTACT_FK = "fk_opportunity_company_id_account_id_primary_contact_id_contact"
CLOSED_OWNER_FK = "fk_opportunity_closed_owner_company_membership"
LAST_OPEN_STAGE_FK = "fk_opportunity_last_open_stage_pipeline_stage"
HISTORY_OPPORTUNITY_FK = "fk_opp_stage_history_opportunity"
HISTORY_FROM_STAGE_FK = "fk_opp_stage_history_from_stage"
HISTORY_TO_STAGE_FK = "fk_opp_stage_history_to_stage"
HISTORY_LOSS_REASON_FK = "fk_opp_stage_history_loss_reason_code"

#: 금액 컬럼: 통화 표시 자릿수로 반올림된 값만 저장 (dm §1.2)
MONEY = Numeric(19, 4)


class Opportunity(CompanyScoped, Versioned, Base):
    __tablename__ = "opportunity"
    __audit_exclude__ = frozenset({"custom_fields"})
    __company_table_args__ = (
        UniqueConstraint("company_id", "opportunity_number"),
        company_fk("account_id", "account"),
        ForeignKeyConstraint(
            ["company_id", "account_id", "primary_contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name=PRIMARY_CONTACT_FK,
        ),
        company_fk("pipeline_id", "pipeline"),
        ForeignKeyConstraint(
            ["company_id", "stage_id", "status"],
            ["pipeline_stage.company_id", "pipeline_stage.id", "pipeline_stage.category"],
            name=STAGE_STATUS_FK,
        ),
        ForeignKeyConstraint(
            ["company_id", "last_open_stage_id"],
            ["pipeline_stage.company_id", "pipeline_stage.id"],
            name=LAST_OPEN_STAGE_FK,
        ),
        company_fk("owner_user_id", "company_membership", "user_id"),
        ForeignKeyConstraint(
            ["company_id", "closed_owner_user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
            name=CLOSED_OWNER_FK,
        ),
        company_fk("loss_reason_code", "code_value"),
        # V2: 원본 Lead (FK는 lead 테이블을 만드는 V2 마이그레이션이 부트스트랩 관리자로 건다)
        company_fk("source_lead_id", "lead"),
        CheckConstraint("status IN ('OPEN', 'WON', 'LOST')", name="status"),
        CheckConstraint("(status = 'OPEN') = (closed_at IS NULL)", name="closed_at"),
        CheckConstraint(
            "(closed_at IS NULL) = (closed_owner_user_id IS NULL)", name="closed_owner"
        ),
        CheckConstraint("(status = 'LOST') = (loss_reason_code IS NOT NULL)", name="loss_reason"),
        CheckConstraint("(status = 'WON') = (won_amount IS NOT NULL)", name="won_amount"),
        CheckConstraint(
            "expected_amount IS NULL OR expected_amount >= 0", name="expected_amount_non_negative"
        ),
        CheckConstraint("won_amount IS NULL OR won_amount >= 0", name="won_amount_non_negative"),
    )

    #: 기회 번호 `O-2026-000045` (F-08 사전 할당, 결번 허용)
    opportunity_number: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    #: 생성 후 변경 불가 (rules §10)
    account_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    primary_contact_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    pipeline_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    stage_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default=OPEN)
    #: 예상 공급가액(기업 기준 통화, 통화 자릿수로 반올림된 값)
    expected_amount: Mapped[Decimal | None] = mapped_column(MONEY, nullable=True)
    expected_close_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    #: 종료 직전의 진행 단계(재개 기본 복귀 단계)
    last_open_stage_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 종료 기록 시각(앱 Clock). 재개하면 NULL
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: 종료 시 담당자(실적 귀속). 재개하면 NULL
    closed_owner_user_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 수락 순공급가액(견적 수락 트랜잭션이 `mark_won`으로 기록)
    won_amount: Mapped[Decimal | None] = mapped_column(MONEY, nullable=True)
    #: 수락 개정(FK 없음, rules §4 역방향 참조)
    won_quotation_revision_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    loss_reason_code: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    close_note: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    #: 전환 원본 Lead(V2가 FK를 건다)
    source_lead_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: TEAM 범위(P1) 예약 컬럼 (오너 결정 B-4)
    owner_team_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    custom_fields: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )


class OpportunityStageHistory(CompanyScoped, Base):
    """단계·상태 전이와 이관 이력(추가 전용). 조회만으로는 생기지 않는다."""

    __tablename__ = "opportunity_stage_history"
    __company_table_args__ = (
        ForeignKeyConstraint(
            ["company_id", "opportunity_id"],
            ["opportunity.company_id", "opportunity.id"],
            name=HISTORY_OPPORTUNITY_FK,
        ),
        ForeignKeyConstraint(
            ["company_id", "from_stage_id"],
            ["pipeline_stage.company_id", "pipeline_stage.id"],
            name=HISTORY_FROM_STAGE_FK,
        ),
        ForeignKeyConstraint(
            ["company_id", "to_stage_id"],
            ["pipeline_stage.company_id", "pipeline_stage.id"],
            name=HISTORY_TO_STAGE_FK,
        ),
        ForeignKeyConstraint(
            ["company_id", "loss_reason_code"],
            ["code_value.company_id", "code_value.id"],
            name=HISTORY_LOSS_REASON_FK,
        ),
        ForeignKeyConstraint(["changed_by"], ["app_user.id"]),
        CheckConstraint(
            "transition IN ('ADVANCE', 'REGRESS', 'WIN', 'LOSE', 'REOPEN', 'TRANSFER')",
            name="transition",
        ),
        CheckConstraint("to_status IN ('OPEN', 'WON', 'LOST')", name="to_status"),
        CheckConstraint(
            "from_status IS NULL OR from_status IN ('OPEN', 'WON', 'LOST')", name="from_status"
        ),
    )

    opportunity_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    from_stage_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    to_stage_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    from_status: Mapped[str | None] = mapped_column(String(10), nullable=True)
    to_status: Mapped[str] = mapped_column(String(10), nullable=False)
    transition: Mapped[str] = mapped_column(String(10), nullable=False)
    #: 역행·재개 사유, Lost 메모
    reason: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    #: Lost 사유 코드(LOSE 행). 재개 뒤에도 이력에 남는다 (설계 추가: dm 이력 컬럼 목록에 없음)
    loss_reason_code: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 전이 후 소유자(종료 실적 귀속·이관 추적)
    owner_user_id_snapshot: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 전이 시점 예상 공급가액
    amount_snapshot: Mapped[Decimal | None] = mapped_column(MONEY, nullable=True)
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    changed_by: Mapped[UUID] = mapped_column(Uuid, nullable=False)


# 목록·Kanban·관련 패널 조회 (모두 company_id 선두, rules §1)
Index("ix_opportunity_company_id_owner_user_id", Opportunity.company_id, Opportunity.owner_user_id)
Index("ix_opportunity_company_id_account_id", Opportunity.company_id, Opportunity.account_id)
Index(
    "ix_opportunity_company_id_stage_id_expected_close_date",
    Opportunity.company_id,
    Opportunity.stage_id,
    Opportunity.expected_close_date,
)
Index("ix_opportunity_company_id_status", Opportunity.company_id, Opportunity.status)
Index(
    "ix_opportunity_company_id_closed_at",
    Opportunity.company_id,
    Opportunity.closed_at,
    postgresql_where=Opportunity.closed_at.isnot(None),
)
Index(
    "ix_opportunity_stage_history_company_id_opportunity_id",
    OpportunityStageHistory.company_id,
    OpportunityStageHistory.opportunity_id,
    OpportunityStageHistory.changed_at,
)
