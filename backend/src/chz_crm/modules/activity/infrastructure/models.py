"""activity 모델: 활동·Task (data-model §3.2 "Activity·Task", C-05).

**활동**
- 연결: 명시적 nullable FK 4개(고객·담당자·Lead·영업기회) + `CHECK (num_nonnulls(...) >= 1)`. 기회에 연결하면 고객도
  채운다(기회의 고객은 바뀌지 않는다, V-20). 담당자는 같은 고객 소속만 — 복합 FK
  `(company_id, account_id, contact_id) → contact(company_id, account_id, id)`(담당자만 연결해도 서비스가 고객을
  채운다).
- 유형은 고정 열거(`CALL|EMAIL|VISIT|MEETING|NOTE`, 코드셋 아님). 제목은 메모(NOTE)만 선택, 본문은 메모만 필수.
- 소유자 = 작성자. 소유자 변경(이관) 행위는 없다.
- 물리 삭제 없음: 런타임 역할의 DELETE·TRUNCATE 권한을 회수한다(마이그레이션).

**Task**
- 기한: `due_at`은 UTC 순간. 날짜만 입력하면 기업 시간대 선택일 다음 날 00:00(`due_date_only = true`).
  지연은 저장하지 않는다 — `status = 'OPEN' AND now >= due_at`(앱 주입 시각)로 계산한다.
- 상태 `OPEN → DONE | CANCELLED`(종결). 완료는 `completed_at` 필수, 취소는 `cancel_reason` 필수·`completed_at` 공란을
  CHECK로 묶는다. 다시 해야 하면 `reopened_from_task_id`로 원본을 남긴 새 Task.
- 연결(고객·Lead·영업기회)은 선택. 기회에 연결하면 고객도 채운다. 담당자(Contact) 연결 컬럼은 없다(api §5).
- 소유자 = 담당자(`owner_user_id` → `company_membership`).
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk

ACTIVITY_TYPES = ("CALL", "EMAIL", "VISIT", "MEETING", "NOTE")
NOTE = "NOTE"
TASK_OPEN = "OPEN"
TASK_DONE = "DONE"
TASK_CANCELLED = "CANCELLED"
TASK_STATUSES = (TASK_OPEN, TASK_DONE, TASK_CANCELLED)
#: 활동 담당자 복합 FK 이름 (담당자는 연결 고객 소속)
ACTIVITY_CONTACT_FK = "fk_activity_contact_contact"


class Activity(CompanyScoped, Versioned, Base):
    __tablename__ = "activity"
    __company_table_args__ = (
        company_fk("owner_user_id", "company_membership", "user_id"),
        company_fk("account_id", "account"),
        ForeignKeyConstraint(
            ["company_id", "account_id", "contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name=ACTIVITY_CONTACT_FK,
        ),
        company_fk("lead_id", "lead"),
        company_fk("opportunity_id", "opportunity"),
        CheckConstraint(
            "activity_type IN ('CALL', 'EMAIL', 'VISIT', 'MEETING', 'NOTE')", name="activity_type"
        ),
        CheckConstraint(
            "num_nonnulls(account_id, contact_id, lead_id, opportunity_id) >= 1", name="link"
        ),
        CheckConstraint(
            "(contact_id IS NULL AND opportunity_id IS NULL) OR account_id IS NOT NULL",
            name="account_filled",
        ),
        CheckConstraint("activity_type = 'NOTE' OR subject IS NOT NULL", name="subject"),
        CheckConstraint("activity_type <> 'NOTE' OR body IS NOT NULL", name="note_body"),
        CheckConstraint(
            "duration_min IS NULL OR (duration_min BETWEEN 0 AND 1440 AND activity_type <> 'NOTE')",
            name="duration",
        ),
    )

    activity_type: Mapped[str] = mapped_column(String(8), nullable=False)
    subject: Mapped[str | None] = mapped_column(String(200), nullable=True)
    body: Mapped[str | None] = mapped_column(Text, nullable=True)
    #: 업무 발생 시각(UTC 순간). 타임라인 정렬 키
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    duration_min: Mapped[int | None] = mapped_column(Integer, nullable=True)
    account_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    contact_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    lead_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    opportunity_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 작성자 = 소유자
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: TEAM 범위(P1) 예약 컬럼 (오너 결정 B-4)
    owner_team_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)


# 타임라인(발생 시각 내림차순 + id)과 연결 대상별 조회 (모두 company_id 선두, rules §1)
Index("ix_activity_company_id_occurred_at", Activity.company_id, Activity.occurred_at, Activity.id)
Index(
    "ix_activity_company_id_owner_user_id_occurred_at",
    Activity.company_id,
    Activity.owner_user_id,
    Activity.occurred_at,
)
for _column in ("account_id", "contact_id", "lead_id", "opportunity_id"):
    Index(
        f"ix_activity_company_id_{_column}_occurred_at",
        Activity.company_id,
        getattr(Activity, _column),
        Activity.occurred_at,
    )


class Task(CompanyScoped, Versioned, Base):
    __tablename__ = "task"
    __company_table_args__ = (
        company_fk("owner_user_id", "company_membership", "user_id"),
        company_fk("account_id", "account"),
        company_fk("lead_id", "lead"),
        company_fk("opportunity_id", "opportunity"),
        company_fk("reopened_from_task_id", "task"),
        CheckConstraint("status IN ('OPEN', 'DONE', 'CANCELLED')", name="status"),
        CheckConstraint("(status = 'DONE') = (completed_at IS NOT NULL)", name="completed_at"),
        CheckConstraint(
            "(status = 'CANCELLED') = (cancel_reason IS NOT NULL)", name="cancel_reason"
        ),
        CheckConstraint("opportunity_id IS NULL OR account_id IS NOT NULL", name="account_filled"),
    )

    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    #: 지연 시작 시각(UTC). 날짜만 입력했으면 기업 시간대 선택일 다음 날 00:00
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    due_date_only: Mapped[bool] = mapped_column(Boolean, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancel_reason: Mapped[str | None] = mapped_column(String(500), nullable=True)
    #: 다시 해야 하는 종결 Task의 원본(새 Task에만 있다)
    reopened_from_task_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    account_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    lead_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    opportunity_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)
    #: 담당자
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    owner_team_id: Mapped[UUID | None] = mapped_column(Uuid, nullable=True)


# 예정 작업(마감 시각 오름차순 + id), 담당자별 큐, 연결 대상별 열린 Task
Index("ix_task_company_id_status_due_at", Task.company_id, Task.status, Task.due_at, Task.id)
Index(
    "ix_task_company_id_owner_user_id_status_due_at",
    Task.company_id,
    Task.owner_user_id,
    Task.status,
    Task.due_at,
)
for _column in ("account_id", "lead_id", "opportunity_id"):
    Index(
        f"ix_task_company_id_{_column}_status",
        Task.company_id,
        getattr(Task, _column),
        Task.status,
    )
Index("ix_task_company_id_reopened_from_task_id", Task.company_id, Task.reopened_from_task_id)
