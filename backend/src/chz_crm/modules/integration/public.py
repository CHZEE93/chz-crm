"""integration 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

상류 훅 구현(composition root가 `provider="integration"`으로 등록한다):

| 진입점 | 훅 |
|---|---|
| `quotation_accepted_handler()` | `quotation.QUOTATION_ACCEPTED_HANDLER`(필수) — 수주 요청 + Outbox (V6 C-10) |
| `sales_order_summary()` | 견적·기회 단건 `integration` 요약(quotation·sales 요약 훅 둘 다) (V6 C-10) |
| `customer_changed_handler()` | `customer.CUSTOMER_CHANGED_HANDLER`(필수) — Outbox `crm.customer.*` (V7 C-12) |

Worker 진입점(V7 C-11·C-12): `delivery_jobs(database, settings, clock)` — 수주 요청 전달·알림 이벤트 전달.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from chz_crm.modules.customer import public as customer
from chz_crm.modules.quotation import public as quotation
from chz_crm.modules.sales import public as sales
from chz_crm.shared.clock import Clock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database

if TYPE_CHECKING:
    from chz_crm.modules.integration.application.jobs import IntegrationJobs


def quotation_accepted_handler() -> quotation.QuotationAcceptedHandler:
    from chz_crm.modules.integration.application.sales_order_requests import (
        SalesOrderRequestWriter,
    )

    return SalesOrderRequestWriter()


def sales_order_summary() -> sales.IntegrationSummaryProvider:
    from chz_crm.modules.integration.application.sales_order_requests import SalesOrderSummary

    return SalesOrderSummary()


def customer_changed_handler() -> customer.CustomerChangedHandler:
    from chz_crm.modules.integration.application.customer_events import CustomerEventWriter

    return CustomerEventWriter()


def delivery_jobs(database: Database, settings: Settings, clock: Clock) -> IntegrationJobs:
    """Worker 리더의 폴링마다 부를 연동 작업(`poll_once()`). 어댑터는 설정 `CRM_ERP_ADAPTER`로 고른다."""
    from chz_crm.modules.integration.application.jobs import build_jobs

    return build_jobs(database, settings, clock)


__all__ = [
    "customer_changed_handler",
    "delivery_jobs",
    "quotation_accepted_handler",
    "sales_order_summary",
]
