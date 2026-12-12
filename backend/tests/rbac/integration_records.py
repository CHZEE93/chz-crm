"""교차 권한 스위트의 연동 요청 레코드 생성기 (V7-BE C-11, 가상 데이터).

레코드마다 견적 생성기(quotation_records)로 기회·계보·개정을 만들고 그 개정을 가리키는 수주 요청을 큐 테이블에 직접
넣는다(수락 경로는 tests/integration). 연동 요청에는 소유자가 없다 — 권한표 C(연동 운영자)만 같은 기업 전체를 본다.
상태는 공용 레코드 `ACTION_REQUIRED`(재개·매핑 정정 모두 가능한 상태).
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from chz_crm.modules.integration.infrastructure.models import IntegrationRequest
from chz_crm.modules.quotation.infrastructure.models import Quotation, QuotationRevision
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.rbac import quotation_records
from tests.rbac.world import Record, World

INTEGRATION_REQUEST = "integration_request"


def insert_request(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    quotation = quotation_records.insert_quotation(world, company_id, owner_user_id, "DRAFT")
    tenant = TenantContext(company_id=company_id, user_id=owner_user_id)

    def add(s: Any) -> UUID:
        from sqlalchemy import select

        q = s.get(Quotation, quotation.id)
        rev = s.scalars(
            select(QuotationRevision).where(QuotationRevision.quotation_id == q.id)
        ).one()
        request_id = new_id()
        snapshot = {
            "request": {"requestId": str(request_id), "requestedAt": "2026-12-01T00:00:00+00:00"},
            "customer": {"crmId": str(q.account_id), "accountNumber": "RB-A", "name": "RBAC 고객"},
            "quotation": {
                "crmId": str(q.id),
                "quoteNumber": q.quote_number,
                "revisionId": str(rev.id),
                "revisionNo": 1,
            },
            "currency": "KRW",
            "pricing": {"roundingMode": "HALF_UP", "taxCalcMode": "LINE"},
            "lines": [],
            "totals": {"subtotal": "1000", "taxTotal": "100", "grandTotal": "1100"},
        }
        s.add(
            IntegrationRequest(
                id=request_id,
                request_type="SALES_ORDER",
                target_system="ERP",
                target_id="default",
                source_revision_id=rev.id,
                idempotency_key=f"sales_order_request:{rev.id}",
                event_id=new_id(),
                commercial_snapshot=snapshot,
                commercial_snapshot_hash="0" * 64,
                status=status,
                action_code="UNMAPPED_CUSTOMER" if status == "ACTION_REQUIRED" else None,
                auto_attempts=0,
                is_mock=False,
            )
        )
        s.flush()
        return request_id

    request_id: UUID = world.run_as(tenant, add)
    return Record(INTEGRATION_REQUEST, request_id, company_id, owner_user_id, status)


def seed(world: World, owners: list[tuple[UUID, UUID]]) -> None:
    """(기업, 소유자)마다 연동 요청 1건(ACTION_REQUIRED). 견적 레코드(quotation_records.seed) 뒤에 부른다."""
    world.makers[INTEGRATION_REQUEST] = insert_request
    for company_id, owner in owners:
        world.records.append(insert_request(world, company_id, owner, "ACTION_REQUIRED"))
