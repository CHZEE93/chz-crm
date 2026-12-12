"""ERP 포트(전송 수단은 포트 뒤로 숨긴다) — integration-contract §2·§3.1·§6.

MVP 구현은 Mock(`integration.infrastructure.mock_erp`)뿐이다. 실 ERP가 생기면 같은 포트의 HTTP·브로커 어댑터로
바꾼다(설정 `CRM_ERP_ADAPTER`). 포트는 DB·HTTP를 모른다.

- `deliver(envelope)`: 결과 종류 ACCEPTED·DUPLICATE·RETRYABLE_ERROR·PERMANENT_ERROR·ACTION_REQUIRED.
  네트워크 오류·타임아웃·응답 유실은 `ErpTransientError`로 올려도 된다(= RETRYABLE_ERROR).
- `lookup(company_id, idempotency_key)`: 응답 유실·점유 만료·수동 재개 뒤 **다시 보내기 전에** 먼저 조회한다(§5.0).
- `deliver_event(envelope)`: 알림성 이벤트(`crm.customer.*`·`crm.quotation.accepted`, §5.1) 전달.
"""

from __future__ import annotations

import enum
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Protocol, runtime_checkable
from uuid import UUID

SOURCE = "chz-crm"
SALES_ORDER_REQUESTED = "crm.sales_order.requested"


class DeliveryKind(enum.StrEnum):
    ACCEPTED = "ACCEPTED"
    DUPLICATE = "DUPLICATE"
    RETRYABLE_ERROR = "RETRYABLE_ERROR"
    PERMANENT_ERROR = "PERMANENT_ERROR"
    ACTION_REQUIRED = "ACTION_REQUIRED"


@dataclass(frozen=True)
class DeliveryResult:
    kind: DeliveryKind
    #: ERP 주문 참조(ACCEPTED·DUPLICATE)
    external_ref: str | None = None
    #: ACTION_REQUIRED의 사유 코드(§5.0 표 6종 중 하나)
    action_code: str | None = None
    #: `{"message": str | None, "items": [{"target": "CUSTOMER"|"LINE", "lineNo": int|None, "code": str}]}`
    action_detail: dict[str, Any] | None = None
    #: 오류 요약(사람이 읽는 문장 — 내부 스택 없음)
    message: str | None = None


@dataclass(frozen=True)
class LookupResult:
    found: bool
    external_ref: str | None = None
    #: ERP가 그 키로 받은 상업 스냅샷 해시(`sha256:<hex>`) — 다르면 충돌
    commercial_hash: str | None = None


class ErpTransientError(Exception):
    """네트워크 오류·5xx·타임아웃·응답 유실 — 같은 요청을 나중에 다시 보낸다(RETRYABLE_ERROR)."""


@dataclass(frozen=True)
class Envelope:
    """§3.1 공통 Envelope(CloudEvents 1.0 참고 자체 형식). JSON 필드는 camelCase."""

    event_id: UUID
    event_type: str
    event_version: int
    occurred_at: datetime
    company_id: UUID
    aggregate_type: str
    aggregate_id: UUID
    aggregate_version: int | None
    idempotency_key: str
    payload: dict[str, Any]
    correlation_id: UUID | None = None
    causation_id: UUID | None = None
    actor: dict[str, Any] | None = field(default=None)
    source: str = SOURCE

    def to_json(self) -> dict[str, Any]:
        return {
            "eventId": str(self.event_id),
            "eventType": self.event_type,
            "eventVersion": self.event_version,
            "source": self.source,
            "occurredAt": self.occurred_at.isoformat(),
            "companyId": str(self.company_id),
            "aggregateType": self.aggregate_type,
            "aggregateId": str(self.aggregate_id),
            "aggregateVersion": self.aggregate_version,
            "idempotencyKey": self.idempotency_key,
            "correlationId": str(self.correlation_id) if self.correlation_id else None,
            "causationId": str(self.causation_id) if self.causation_id else None,
            "actor": self.actor,
            "payload": self.payload,
        }


@runtime_checkable
class ErpPort(Protocol):
    #: Mock 결과면 True(요청의 `is_mock`, 화면 "모의 주문")
    is_mock: bool

    def deliver(self, envelope: Envelope) -> DeliveryResult: ...

    def lookup(self, company_id: UUID, idempotency_key: str) -> LookupResult: ...

    def deliver_event(self, envelope: Envelope) -> DeliveryResult: ...
