"""ERP 수주 요청 생성 (V6 C-10, data-model §3.3 수락 트랜잭션·§3.4, integration-contract §3.1~§3.3·§5.0·§5.2).

`quotation.QuotationAcceptedHandler`(필수 훅) 구현 — 수락 트랜잭션 안에서(같은 세션) 다음을 삽입한다:
- `integration_request`(SALES_ORDER, PENDING): 키 `sales_order_request:{수락 개정 id}`
  (`UNIQUE(company_id, request_type, idempotency_key)` — 수락 개정당 1건, 영구), `event_id` 고정,
  **상업 스냅샷**(불변)과 그 해시. 매핑(ERP 고객·품목·단위)은 넣지 않는다 — 전달 시점에 조회한다(V-17).
  해시 = SHA-256(정규 JSON, data-model §1.4 고정 자릿수 문자열).
- Outbox `crm.quotation.accepted`(v1, 키 `quotation_revision:{id}`). 수주 요청은 Outbox에 넣지 않는다(전달 경로는
  `integration_request` 하나, V-16).
점유·전달·재시도·Mock은 C-11. 요약(`IntegrationSummaryProvider`)은 견적·기회 단건 `integration`에 쓴다.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.integration.infrastructure.models import IntegrationRequest, OutboxEvent
from chz_crm.modules.quotation import public as quotation
from chz_crm.shared.api_model import IntegrationSummary
from chz_crm.shared.decimals import currency_minor_unit, format_decimal
from chz_crm.shared.hashing import canonical_json, sha256_hex
from chz_crm.shared.model import new_id

SALES_ORDER = "SALES_ORDER"
ERP = "ERP"
#: 연동 대상 ERP 식별자. MVP는 기업당 ERP 1개(Mock) — 다중 대상은 P2
DEFAULT_TARGET_ID = "default"
QUOTATION_ACCEPTED_EVENT = "crm.quotation.accepted"
EVENT_VERSION = 1


def request_key(revision_id: UUID) -> str:
    return f"sales_order_request:{revision_id}"


def _money(value: Decimal, currency: str) -> str:
    return format_decimal(value, currency_minor_unit(currency))


def commercial_snapshot(
    event: quotation.QuotationAccepted, *, request_id: UUID, customer_part: dict[str, Any]
) -> dict[str, Any]:
    """상업 스냅샷(integration-contract §3.2 `commercial`) — 수락 시점 값만, 매핑 없음. 같은 입력이면 같은 JSON."""
    currency = event.currency
    return {
        "request": {
            "requestId": str(request_id),
            "requestedAt": event.accepted_recorded_at.isoformat(),
            "requestedBy": str(event.accepted_by),
        },
        "customer": customer_part,
        "quotation": {
            "crmId": str(event.quotation_id),
            "quoteNumber": event.quote_number,
            "revisionId": str(event.revision_id),
            "revisionNo": event.revision_no,
        },
        "currency": currency,
        "pricing": {"roundingMode": event.rounding_mode, "taxCalcMode": event.tax_calc_mode},
        "lines": [
            {
                "lineNo": line.line_no,
                "productCrmId": str(line.product_id),
                "productCode": line.product_code,
                "productName": line.product_name,
                "uomCode": line.uom_code,
                "quantity": format_decimal(line.quantity, 4),
                "unitPrice": format_decimal(line.unit_price, 4),
                "discountRate": format_decimal(line.discount_rate, 2),
                "lineNet": _money(line.line_net, currency),
                "taxRate": format_decimal(line.tax_rate, 2),
                "lineTax": _money(line.line_tax, currency),
            }
            for line in event.lines
        ],
        "totals": {
            "subtotal": _money(event.subtotal, currency),
            "taxTotal": _money(event.tax_total, currency),
            "grandTotal": _money(event.grand_total, currency),
        },
    }


def snapshot_hash(snapshot: dict[str, Any]) -> str:
    """`commercialHash`(16진 64자). 정규 JSON(키 정렬·공백 없음) → SHA-256."""
    return sha256_hex(canonical_json(snapshot))


def accepted_payload(event: quotation.QuotationAccepted) -> dict[str, Any]:
    """`crm.quotation.accepted` v1 페이로드. 수락 담당자·증빙은 넣지 않는다(개인정보 최소화, FR 인수 기준 G)."""
    currency = event.currency
    return {
        "quotation": {
            "crmId": str(event.quotation_id),
            "quoteNumber": event.quote_number,
            "revisionId": str(event.revision_id),
            "revisionNo": event.revision_no,
            "opportunityId": str(event.opportunity_id),
            "customerCrmId": str(event.account_id),
            "erpCustomerId": None,
            "currency": currency,
            "subtotal": _money(event.subtotal, currency),
            "taxTotal": _money(event.tax_total, currency),
            "grandTotal": _money(event.grand_total, currency),
            "customerAcceptedAt": event.customer_accepted_at.isoformat(),
            "acceptedRecordedAt": event.accepted_recorded_at.isoformat(),
            "acceptanceChannel": event.acceptance_channel,
            "validUntil": event.valid_until.isoformat(),
        }
    }


class SalesOrderRequestWriter:
    """`quotation.QuotationAcceptedHandler` 구현. 같은 세션에서 삽입만 한다(잠금 순서상 `integration_request`는
    `quotation_revision` 다음, rules §3.1). 예외는 그대로 올려 수락 트랜잭션 전체를 롤백한다."""

    def handle(self, session: Session, event: quotation.QuotationAccepted) -> None:
        request_id = new_id()
        snapshot = commercial_snapshot(
            event,
            request_id=request_id,
            customer_part=customer.account_commercial_snapshot(session, event.account_id),
        )
        session.add(
            IntegrationRequest(
                id=request_id,
                request_type=SALES_ORDER,
                target_system=ERP,
                target_id=DEFAULT_TARGET_ID,
                source_revision_id=event.revision_id,
                idempotency_key=request_key(event.revision_id),
                event_id=new_id(),
                commercial_snapshot=snapshot,
                commercial_snapshot_hash=snapshot_hash(snapshot),
                status="PENDING",
                auto_attempts=0,
                is_mock=False,
            )
        )
        session.add(
            OutboxEvent(
                id=new_id(),
                event_type=QUOTATION_ACCEPTED_EVENT,
                event_version=EVENT_VERSION,
                aggregate_type="quotation_revision",
                aggregate_id=event.revision_id,
                aggregate_version=event.revision_version,
                idempotency_key=f"quotation_revision:{event.revision_id}",
                correlation_id=event.revision_id,
                payload=accepted_payload(event),
                status="PENDING",
                attempts=0,
                occurred_at=event.accepted_recorded_at,
            )
        )
        session.flush()


class SalesOrderSummary:
    """`sales.IntegrationSummaryProvider` 구현(견적·기회 단건 `integration`). 읽기만 한다."""

    def summary(self, session: Session, *, source_revision_id: UUID) -> IntegrationSummary | None:
        row = session.scalars(
            select(IntegrationRequest).where(
                IntegrationRequest.request_type == SALES_ORDER,
                IntegrationRequest.source_revision_id == source_revision_id,
            )
        ).one_or_none()
        if row is None:
            return None
        return IntegrationSummary(
            request_id=row.id,
            status=row.status,
            action_code=row.action_code,
            external_order_ref=row.external_order_ref,
            is_mock=row.is_mock,
        )
