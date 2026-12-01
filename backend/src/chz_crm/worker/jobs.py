"""Worker 폴링 본체.

큐 테이블(`integration_request`·`outbox_event`)은 F-02에서 정의됐다. 점유(`FOR UPDATE SKIP LOCKED`,
`CROSS_COMPANY_CLAIM` 실행 옵션 + Worker 점유 RLS 정책 F-03), 점유 만료 회수는 이후 Task에서 여기에 붙인다.
점유 후 건별 처리는 행의 company_id로 새 Unit of Work를 연다.

멱등 기록 정리(rules §7·§9, F-07): `idempotency_purge_interval_seconds`(기본 1일)마다 한 번,
배치 상한씩 반복해 지운다. `poll_once`는 리더 인스턴스만 부르므로 정리도 리더만 한다.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

from chz_crm.shared.db import Database
from chz_crm.worker.idempotency_purge import purge_expired_records

logger = logging.getLogger("chz_crm.worker")


class PollingJobs:
    def __init__(self, database: Database) -> None:
        self.database = database
        self._next_purge_at: datetime | None = None

    def poll_once(self, now: datetime) -> None:
        """한 번의 폴링. `now`는 이 반복의 업무 시각(Clock)이다."""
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
