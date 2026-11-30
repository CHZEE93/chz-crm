"""Worker 폴링 본체 자리.

큐 테이블(`integration_request`·`outbox_event`)은 F-02에서 정의됐다. 점유(`FOR UPDATE SKIP LOCKED`,
`CROSS_COMPANY_CLAIM` 실행 옵션 + Worker 점유 RLS 정책 F-03), 점유 만료 회수, 멱등 기록 정리(rules §9)는
이후 Task에서 여기에 붙인다. 점유 후 건별 처리는 행의 company_id로 새 Unit of Work를 연다.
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
