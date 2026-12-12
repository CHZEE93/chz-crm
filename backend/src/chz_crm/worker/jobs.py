"""Worker 폴링 본체.

- **ERP 연동 전달**(V7 C-11·C-12): 수주 요청(`integration_request`)과 알림 이벤트(`outbox_event`) — 점유
  (`FOR UPDATE SKIP LOCKED`, 후보 키는 교차 기업 SELECT로 먼저 고른다), 트랜잭션 밖 전달, 조건부 결과 기록,
  점유 만료 회수. 처리는 `chz_crm.modules.integration.public.delivery_jobs`가 만든 작업이 한다.
- **멱등 기록 정리**(rules §7·§9, F-07): `idempotency_purge_interval_seconds`(기본 1일)마다 한 번, 배치 상한씩 반복.

`poll_once`는 리더 인스턴스만 부른다(rules §9 T-4). 한 작업의 실패가 다른 작업을 막지 않는다.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Protocol

from chz_crm.shared.db import Database
from chz_crm.worker.idempotency_purge import purge_expired_records

logger = logging.getLogger("chz_crm.worker")


class PollJob(Protocol):
    def poll_once(self) -> None: ...


class PollingJobs:
    def __init__(self, database: Database, integration: PollJob | None = None) -> None:
        self.database = database
        self.integration = integration
        self._next_purge_at: datetime | None = None

    def poll_once(self, now: datetime) -> None:
        """한 번의 폴링. `now`는 이 반복의 업무 시각(Clock)이다."""
        if self.integration is not None:
            try:
                self.integration.poll_once()
            except Exception:
                logger.exception(
                    "integration delivery failed",
                    extra={"fields": {"event": "worker.integration.error"}},
                )
        self._purge_if_due(now)

    def _purge_if_due(self, now: datetime) -> None:
        if self._next_purge_at is not None and now < self._next_purge_at:
            return
        settings = self.database.settings
        self._next_purge_at = now + timedelta(seconds=settings.idempotency_purge_interval_seconds)
        try:
            purge_expired_records(
                self.database.engine,
                now=now,
                batch_size=settings.idempotency_purge_batch_size,
                max_batches=settings.idempotency_purge_max_batches,
            )
        except Exception:
            logger.exception(
                "idempotency purge failed",
                extra={"fields": {"event": "worker.idempotency_purge.error"}},
            )
