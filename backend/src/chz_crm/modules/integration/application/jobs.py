"""Worker 연동 작업 묶음과 어댑터 선택 (V7 C-11·C-12). Worker 진입점이 `integration.public.delivery_jobs`로 만든다."""

from __future__ import annotations

import logging

from chz_crm.modules.integration.application.delivery import SalesOrderDelivery
from chz_crm.modules.integration.application.outbox import OutboxDelivery
from chz_crm.modules.integration.domain.erp import ErpPort
from chz_crm.modules.integration.domain.requests import RetryPolicy
from chz_crm.shared.clock import Clock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database

logger = logging.getLogger("chz_crm.integration.jobs")


def retry_policy(settings: Settings) -> RetryPolicy:
    """자동 재시도 3회(오너 결정 B-3 — 설정 아님), 지연·지터·점유 만료는 설정."""
    return RetryPolicy(
        backoff_seconds=tuple(settings.integration_retry_backoff_seconds),
        jitter_seconds=settings.integration_retry_jitter_seconds,
        claim_timeout_seconds=settings.integration_claim_timeout_seconds,
    )


def erp_adapter(settings: Settings, database: Database, clock: Clock) -> ErpPort:
    """설정 `CRM_ERP_ADAPTER`로 어댑터를 고른다. `http`는 아직 없다(실 ERP 연결 때 구현) — 시작 실패."""
    if settings.erp_adapter == "mock":
        from chz_crm.modules.integration.infrastructure.mock_erp import MockErpAdapter, MockScenario

        scenario = MockScenario.parse(settings.erp_mock_scenario)
        logger.info(
            "erp adapter: mock",
            extra={"fields": {"event": "integration.erp_adapter", "scenario": scenario.name}},
        )
        return MockErpAdapter(database, clock, scenario)
    raise RuntimeError(f"ERP 어댑터 {settings.erp_adapter!r}는 아직 구현되지 않았다(MVP는 mock)")


class IntegrationJobs:
    """폴링 1회 = 수주 요청 전달 → 알림 이벤트 전달. 한쪽 실패가 다른 쪽을 막지 않는다."""

    def __init__(self, sales_orders: SalesOrderDelivery, outbox: OutboxDelivery) -> None:
        self.sales_orders = sales_orders
        self.outbox = outbox

    def poll_once(self) -> None:
        for name, job in (("sales_order", self.sales_orders), ("outbox", self.outbox)):
            try:
                job.run_once()
            except Exception:
                logger.exception(
                    "integration job failed",
                    extra={"fields": {"event": "integration.job.error", "job": name}},
                )


def build_jobs(
    database: Database, settings: Settings, clock: Clock, erp: ErpPort | None = None
) -> IntegrationJobs:
    adapter = erp or erp_adapter(settings, database, clock)
    policy = retry_policy(settings)
    batch = settings.integration_batch_size
    return IntegrationJobs(
        SalesOrderDelivery(database, adapter, clock, policy, batch_size=batch),
        OutboxDelivery(database, adapter, clock, policy, batch_size=batch),
    )
