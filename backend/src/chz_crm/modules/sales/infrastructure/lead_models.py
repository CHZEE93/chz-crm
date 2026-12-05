"""Lead 모델 (data-model §3.2 "Lead", C-03). Lead 전용 파일 — 영업기회 모델(V3)과 파일을 나눈다.

- 상태: `NEW → CONTACTING → QUALIFIED → CONVERTED`(종결), `NEW|CONTACTING|QUALIFIED → DISQUALIFIED`(사유 필수),
  `DISQUALIFIED → CONTACTING`(영업 관리자 + 사유). 전이표는 `domain.lead_states`에 고정한다.
- 상태와 함께 채워져야 하는 값은 CHECK로 묶는다: 부적격 사유(DISQUALIFIED일 때만), 전환 결과(CONVERTED일 때만).
- 전환 결과 연결: `converted_account_id → account`, `(converted_account_id, converted_contact_id) →
  contact(account_id, id)`(담당자는 전환 고객 소속만, V-20), `converted_opportunity_id → opportunity`.
  opportunity ↔ lead가 서로를 가리키므로(`opportunity.source_lead_id`) 이 FK는 `use_alter`로 둔다.
- 업무 멱등(rules §7): `conversion_input_hash`(정규화 입력 해시) + `conversion_result`(첫 요청에서 확정한 결과·기본값).
- 물리 삭제 없음: 런타임 역할의 lead DELETE 권한을 회수한다(마이그레이션).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, ForeignKeyConstraint, Index, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk

#: 부적격 사유 코드셋 (iam F-08 시드, 시스템 코드셋 — `OTHER`는 메모 필수)
DISQUALIFY_REASON_CODE_SET = "DISQUALIFY_REASON"
#: 유입 경로 코드셋 (iam F-08 시드)
LEAD_SOURCE_CODE_SET = "LEAD_SOURCE"
#: 전환 담당자 복합 FK 이름 (담당자는 전환 고객 소속)
CONVERTED_CONTACT_FK = "fk_lead_converted_contact_contact"


class Lead(CompanyScoped, Versioned, Base):
    __tablename__ = "lead"
    __audit_exclude__ = frozenset({"custom_fields", "conversion_input_hash", "conversion_result"})
    __company_table_args__ = (
        company_fk("owner_user_id", "company_membership", "user_id"),
        company_fk("source_code", "code_value"),
        company_fk("disqualify_reason_code", "code_value"),
        company_fk("converted_account_id", "account"),
        ForeignKeyConstraint(
            ["company_id", "converted_account_id", "converted_contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name=CONVERTED_CONTACT_FK,
        ),
        ForeignKeyConstraint(
            ["company_id", "converted_opportunity_id"],
            ["opportunity.company_id", "opportunity.id"],
            name="fk_lead_company_id_converted_opportunity_id_opportunity",
            use_alter=True,
        ),
        CheckConstraint(
            "status IN ('NEW', 'CONTACTING', 'QUALIFIED', 'CONVERTED', 'DISQUALIFIED')",
            name="status",
        ),
        CheckConstraint(
            "(status = 'DISQUALIFIED') = (disqualify_reason_code IS NOT NULL)",
            name="disqualify_reason",
        ),
        CheckConstraint(
            "status = 'DISQUALIFIED' OR disqualify_note IS NULL", name="disqualify_note"
        ),
        CheckConstraint("(status = 'CONVERTED') = (converted_at IS NOT NULL)", name="converted_at"),
        CheckConstraint(
            "status <> 'CONVERTED' OR (conversion_input_hash IS NOT NULL AND "
            "conversion_result IS NOT NULL AND converted_account_id IS NOT NULL AND "
            "converted_contact_id IS NOT NULL AND converted_opportunity_id IS NOT NULL)",
            name="conversion_complete",
        ),
    )

    company_name: Mapped[str] = mapped_column(String(200), nullable=False)
    contact_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    email: Mapped[str | None] = mapped_column(String(254), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(50), nullable=True)
    #: 유입 경로 코드값(`LEAD_SOURCE`)
    source_code: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    #: 부적격 사유 코드값(`DISQUALIFY_REASON`). DISQUALIFIED일 때만 있다
    disqualify_reason_code: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    disqualify_note: Mapped[str | None] = mapped_column(String(1000), nullable=True)
    #: 업무 멱등: 정규화한 전환 입력의 해시(rules §7)
    conversion_input_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    #: 첫 전환에서 확정한 결과(생성 방식·결과 ID·확정한 기본값)
    conversion_result: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    converted_account_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    converted_contact_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 전환으로 만든 영업기회
    converted_opportunity_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    converted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: TEAM 범위(P1) 예약 컬럼 (오너 결정 B-4)
    owner_team_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 사용자 정의 필드(P2, ADR-006) 자리
    custom_fields: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )


# 목록 조회·필터 (모두 company_id 선두, rules §1)
Index("ix_lead_company_id_owner_user_id", Lead.company_id, Lead.owner_user_id)
Index("ix_lead_company_id_status", Lead.company_id, Lead.status)
# 코드 사용 여부 확인(코드값 삭제 가드)·전환 결과 역참조
Index("ix_lead_company_id_source_code", Lead.company_id, Lead.source_code)
Index("ix_lead_company_id_disqualify_reason_code", Lead.company_id, Lead.disqualify_reason_code)
Index("ix_lead_company_id_converted_account_id", Lead.company_id, Lead.converted_account_id)
