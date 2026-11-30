"""Worker 폴링 본체 자리.

F-01에는 큐 테이블이 없으므로 비어 있다. F-02에서 `integration_request`·`outbox_event`가 생긴 뒤
`FOR UPDATE SKIP LOCKED` 점유, 점유 만료 회수, 멱등 기록 정리(rules §9)를 여기에 붙인다.
"""

from __future__ import annotations

from datetime import datetime

from chz_crm.shared.db import Database


class PollingJobs:
    def __init__(self, database: Database) -> None:
        self.database = database

    def poll_once(self, now: datetime) -> None:
        """한 번의 폴링. `now`는 이 반복의 업무 시각(Clock)이다."""
        return None
