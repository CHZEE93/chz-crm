"""integration 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

V6 C-10: 상류 훅 구현(composition root가 `provider="integration"`으로 등록한다).

| 진입점 | 훅 |
|---|---|
| `quotation_accepted_handler()` | `quotation.QUOTATION_ACCEPTED_HANDLER`(필수) — 수주 요청 + Outbox |
| `sales_order_summary()` | 견적·기회 단건 `integration` 요약(quotation·sales 요약 훅 둘 다) |
"""

from chz_crm.modules.quotation import public as quotation
from chz_crm.modules.sales import public as sales


def quotation_accepted_handler() -> quotation.QuotationAcceptedHandler:
    from chz_crm.modules.integration.application.sales_order_requests import (
        SalesOrderRequestWriter,
    )

    return SalesOrderRequestWriter()


def sales_order_summary() -> sales.IntegrationSummaryProvider:
    from chz_crm.modules.integration.application.sales_order_requests import SalesOrderSummary

    return SalesOrderSummary()


__all__ = ["quotation_accepted_handler", "sales_order_summary"]
