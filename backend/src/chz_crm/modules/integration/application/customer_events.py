"""고객 이벤트 Outbox 기록 (integration-contract §3·§3.2·§5.1, rules §4 표, V7 C-12).

`customer.CustomerChangedHandler`(필수 훅) 구현 — 고객 변경 트랜잭션 안에서(같은 세션) `outbox_event`를 삽입한다.

| 사실 | type | 멱등 키 |
|---|---|---|
| 생성 | `crm.customer.created` | `account:{id}:v{version}` |
| 연동 대상 필드 변경·재활성화 | `crm.customer.updated` (+ `changedFields`) | `account:{id}:v{version}` |
| 보관(비활성화) | `crm.customer.deactivated` | `account:{id}:v{version}` |

페이로드 `customer`는 자기 완결형 스냅샷(§3.1) — ERP 고객 ID는 현재 매핑(`external_ref`)에서 읽는다(없으면 null).
aggregate = `account`(id·version), 같은 aggregate는 `aggregate_version` 순으로 전달된다(§2, Worker).
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.integration.application import mappings
from chz_crm.modules.integration.infrastructure.models import ExternalRef, OutboxEvent
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import scope_of

EVENT_VERSION = 1
AGGREGATE_TYPE = "account"
EVENT_TYPES: dict[str, str] = {
    "CREATED": "crm.customer.created",
    "UPDATED": "crm.customer.updated",
    "DEACTIVATED": "crm.customer.deactivated",
}


def event_key(event: customer.CustomerChanged) -> str:
    return f"account:{event.account_id}:v{event.account_version}"


class CustomerEventWriter:
    """`customer.CustomerChangedHandler` 구현. 삽입만 한다. 예외는 그대로 올려 고객 변경 전체를 롤백한다."""

    def handle(self, session: Session, event: customer.CustomerChanged) -> None:
        scope = scope_of(session)
        if scope is None:  # pragma: no cover - 업무 트랜잭션 세션만 부른다
            raise RuntimeError("Unit of Work 세션에서만 고객 이벤트를 기록한다")
        part: dict[str, Any] = customer.account_event_snapshot(session, event.account_id)
        part["erpCustomerId"] = session.scalar(
            select(ExternalRef.external_id).where(
                ExternalRef.system == mappings.ERP,
                ExternalRef.target_id == mappings.DEFAULT_TARGET_ID,
                ExternalRef.entity_type == mappings.CUSTOMER,
                ExternalRef.entity_id == event.account_id,
            )
        )
        payload: dict[str, Any] = {"customer": part}
        if event.kind == "UPDATED":
            payload["changedFields"] = list(event.changed_fields)
        session.add(
            OutboxEvent(
                id=new_id(),
                event_type=EVENT_TYPES[event.kind],
                event_version=EVENT_VERSION,
                aggregate_type=AGGREGATE_TYPE,
                aggregate_id=event.account_id,
                aggregate_version=event.account_version,
                idempotency_key=event_key(event),
                payload=payload,
                status="PENDING",
                attempts=0,
                occurred_at=scope.now,
            )
        )
        session.flush()
