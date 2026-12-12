"""연동 테이블 (data-model §3.4, rules §1·§9). 큐 2개 + 시도 이력·외부 매핑·Mock 주문(V7 C-11, 마이그레이션 0018).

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


ATTEMPT_TRIGGERS = ("AUTO", "MANUAL_RESUME")
ATTEMPT_RESULTS = (
    "ACCEPTED",
    "DUPLICATE",
    "RETRYABLE_ERROR",
    "PERMANENT_ERROR",
    "ACTION_REQUIRED",
    "CLAIM_EXPIRED",
)
EXTERNAL_SYSTEMS = ("ERP", "MES", "WMS")
EXTERNAL_ENTITY_TYPES = ("CUSTOMER", "PRODUCT", "SALES_ORDER")


class IntegrationAttempt(CompanyScoped, Base):
    """수주 요청 전달 시도 1건 (data-model §3.4, V7 C-11).

    Worker가 점유 트랜잭션에서 만든다(`started_at`·`trigger`·`resolved_mapping` — 그 시도에 쓴 매핑). 결과 기록
    트랜잭션이 `finished_at`·`result`·`error`를 채운다. 점유 만료 회수는 `result = CLAIM_EXPIRED`로 닫는다.
    결과가 비어 있는(`result IS NULL`) 시도는 요청이 PROCESSING인 동안 최대 1건이다.
    """

    __tablename__ = "integration_attempt"
    __company_table_args__ = (
        ForeignKeyConstraint(
            ["company_id", "request_id"],
            ["integration_request.company_id", "integration_request.id"],
            name="fk_integration_attempt_request",
        ),
        UniqueConstraint("company_id", "request_id", "attempt_no"),
        CheckConstraint("attempt_no >= 1", name="attempt_no"),
        CheckConstraint(_in("trigger", ATTEMPT_TRIGGERS), name="trigger"),
        CheckConstraint(f"result IS NULL OR {_in('result', ATTEMPT_RESULTS)}", name="result"),
        CheckConstraint("(result IS NULL) = (finished_at IS NULL)", name="finished"),
    )

    request_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    attempt_no: Mapped[int] = mapped_column(Integer, nullable=False)
    trigger: Mapped[str] = mapped_column(String(16), nullable=False)
    resolved_mapping: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result: Mapped[str | None] = mapped_column(String(32))
    #: 조치 사유 코드(결과가 ACTION_REQUIRED·PERMANENT_ERROR·재시도 소진일 때 요청에 남긴 값). 시도 이력 표시용
    action_code: Mapped[str | None] = mapped_column(String(64))
    error: Mapped[str | None] = mapped_column(Text)
    trace_id: Mapped[UUID | None] = mapped_column(Uuid)


class ExternalRef(CompanyScoped, Base):
    """외부 시스템 ID 매핑 (data-model §3.4, integration-contract §5.3·§7). 품목은 Item + UOM 조합.

    수주 요청의 상업 스냅샷에는 들어가지 않는다 — 전달 시점에 조회한다(V-17). 매핑 정정 API가 등록·정정한다.
    """

    __tablename__ = "external_ref"
    __company_table_args__ = (
        UniqueConstraint(
            "company_id",
            "system",
            "target_id",
            "entity_type",
            "external_id",
            name="uq_external_ref_external_id",
        ),
        UniqueConstraint(
            "company_id",
            "system",
            "target_id",
            "entity_type",
            "entity_id",
            name="uq_external_ref_entity",
        ),
        CheckConstraint(_in("system", EXTERNAL_SYSTEMS), name="system"),
        CheckConstraint(_in("entity_type", EXTERNAL_ENTITY_TYPES), name="entity_type"),
    )

    system: Mapped[str] = mapped_column(String(16), nullable=False)
    target_id: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(32), nullable=False)
    entity_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    external_id: Mapped[str] = mapped_column(String(100), nullable=False)
    external_code: Mapped[str | None] = mapped_column(String(100))
    external_uom: Mapped[str | None] = mapped_column(String(32))
    linked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    linked_by: Mapped[UUID] = mapped_column(Uuid, nullable=False)


class MockErpOrder(CompanyScoped, Base):
    """Mock ERP의 모의 주문 (integration-contract §6, data-model §3.4). 키당 1건(`UNIQUE(company_id, idempotency_key)`).

    Mock 어댑터(`integration.infrastructure.mock_erp`)만 쓴다. 운영 어댑터(`http`)에서는 쓰이지 않는다.
    """

    __tablename__ = "mock_erp_order"
    __company_table_args__ = (
        UniqueConstraint("company_id", "idempotency_key"),
        UniqueConstraint("company_id", "order_ref"),
    )

    idempotency_key: Mapped[str] = mapped_column(String(200), nullable=False)
    order_ref: Mapped[str] = mapped_column(String(40), nullable=False)
    commercial_snapshot_hash: Mapped[str] = mapped_column(String(64), nullable=False)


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


#: 연동 요청 목록(기업 범위, 생성 시각 순 cursor) — 인덱스 선두 규칙(rules §1) 그대로 `company_id` 선두
Index(
    "ix_integration_request_company_id_created_at",
    IntegrationRequest.company_id,
    IntegrationRequest.created_at,
    IntegrationRequest.id,
)
