"""큐 테이블 2개 (data-model §3.4, rules §1·§9). 정의만 있다 — 점유·전달 로직은 이후 Task.

- `integration_request`: 수주 요청의 유일한 전달 큐이자 업무 상태 (V-16). 집계 루트라 `version`.
  `UNIQUE(company_id, request_type, idempotency_key)`, 키 = 수락 버전 ID.
- `outbox_event`: 알림성 이벤트 전용. `id` = event_id. `UNIQUE(company_id, event_type, idempotency_key)` (V-01).

`next_attempt_at`(NOT NULL, 생성 시 Clock 값)은 `ClaimQueued` 믹스인, 점유 인덱스는 `claim_index`(F-02b).

Worker는 이 두 테이블에서만 기업 컨텍스트 없이 점유할 수 있다(`CROSS_COMPANY_CLAIM_TABLES`,
RLS 점유 정책은 F-03). `source_revision_id` → `quotation_revision` 복합 FK는 그 테이블을 만든 V6(C-08,
마이그레이션 0017)이 부트스트랩 관리자로 붙였다(rules §11). 테이블 이름 참조라 integration → quotation import 없음.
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
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    false,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import ClaimQueued, CompanyScoped, Versioned

#: 수락 개정 복합 FK (이름 63자 제한 — 마이그레이션 0017과 같은 이름)
SOURCE_REVISION_FK = "fk_integration_request_source_revision"

INTEGRATION_REQUEST_STATUSES = (
    "PENDING",
    "PROCESSING",
    "SUCCEEDED",
    "RETRYABLE_FAILURE",
    "ACTION_REQUIRED",
)
OUTBOX_EVENT_STATUSES = ("PENDING", "PROCESSING", "SENT", "FAILED", "DEAD")

# Worker 점유 대상 = 상태 머신에서 Worker가 next_attempt_at 도달로 PROCESSING으로 옮기는 상태
# (integration-contract §5.0·§5.1, rules §9). PROCESSING 점유 만료 회수는 claim_expires_at 기준이라 제외.
INTEGRATION_REQUEST_CLAIMABLE_STATUSES = ("PENDING", "RETRYABLE_FAILURE")
OUTBOX_EVENT_CLAIMABLE_STATUSES = ("PENDING", "FAILED")

#: Worker 점유 인덱스 이름. `company_id` 선두 규칙의 유일한 예외(rules §1·§9) — 규약 검사 허용 목록과 같다.
INTEGRATION_REQUEST_CLAIM_INDEX = "ix_integration_request_claim"
OUTBOX_EVENT_CLAIM_INDEX = "ix_outbox_event_claim"


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def claim_index(name: str, statuses: tuple[str, ...]) -> Index:
    """Worker 점유 부분 인덱스 `(status, next_attempt_at) WHERE status IN (점유 대상 상태)` (rules §9)."""
    return Index(name, "status", "next_attempt_at", postgresql_where=_in("status", statuses))


class IntegrationRequest(CompanyScoped, ClaimQueued, Versioned, Base):
    __tablename__ = "integration_request"
    __company_table_args__ = (
        UniqueConstraint("company_id", "request_type", "idempotency_key"),
        ForeignKeyConstraint(
            ["company_id", "source_revision_id"],
            ["quotation_revision.company_id", "quotation_revision.id"],
            name=SOURCE_REVISION_FK,
        ),
        CheckConstraint(_in("request_type", ("SALES_ORDER",)), name="request_type"),
        CheckConstraint(_in("target_system", ("ERP",)), name="target_system"),
        CheckConstraint(_in("status", INTEGRATION_REQUEST_STATUSES), name="status"),
        CheckConstraint("auto_attempts >= 0", name="auto_attempts"),
        claim_index(INTEGRATION_REQUEST_CLAIM_INDEX, INTEGRATION_REQUEST_CLAIMABLE_STATUSES),
    )

    request_type: Mapped[str] = mapped_column(String(32), nullable=False)
    target_system: Mapped[str] = mapped_column(String(32), nullable=False)
    target_id: Mapped[str] = mapped_column(String(64), nullable=False)
    source_revision_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(200), nullable=False)
    #: 고정 event_id (재시도해도 같다)
    event_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 상업 스냅샷 (불변, 해시 대상)
    commercial_snapshot: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    commercial_snapshot_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="PENDING", server_default="PENDING"
    )
    action_code: Mapped[str | None] = mapped_column(String(64))
    action_detail: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    auto_attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    claim_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    external_order_ref: Mapped[str | None] = mapped_column(String(200))
    is_mock: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )


class OutboxEvent(CompanyScoped, ClaimQueued, Base):
    __tablename__ = "outbox_event"
    __company_table_args__ = (
        UniqueConstraint("company_id", "event_type", "idempotency_key"),
        CheckConstraint(_in("status", OUTBOX_EVENT_STATUSES), name="status"),
        CheckConstraint("attempts >= 0", name="attempts"),
        claim_index(OUTBOX_EVENT_CLAIM_INDEX, OUTBOX_EVENT_CLAIMABLE_STATUSES),
    )

    event_type: Mapped[str] = mapped_column(String(100), nullable=False)
    event_version: Mapped[int] = mapped_column(Integer, nullable=False)
    aggregate_type: Mapped[str] = mapped_column(String(64), nullable=False)
    aggregate_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    aggregate_version: Mapped[int | None] = mapped_column(Integer)
    idempotency_key: Mapped[str] = mapped_column(String(200), nullable=False)
    correlation_id: Mapped[UUID | None] = mapped_column(Uuid)
    causation_id: Mapped[UUID | None] = mapped_column(Uuid)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="PENDING", server_default="PENDING"
    )
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    claim_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
