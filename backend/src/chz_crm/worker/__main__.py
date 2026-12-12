"""Worker 진입점: `python -m chz_crm.worker`."""

from __future__ import annotations

import signal
import threading
from types import FrameType

from chz_crm.composition import assemble
from chz_crm.modules.integration import public as integration
from chz_crm.shared.clock import SystemClock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.logging import configure_logging
from chz_crm.worker.jobs import PollingJobs
from chz_crm.worker.leader import LeaderLock
from chz_crm.worker.runner import WorkerRunner


def main() -> None:
    settings = Settings()  # 값은 환경 변수에서
    configure_logging(settings.log_level)
    # API와 같은 조립 지점: ORM 모델 전체 등록 + 훅 등록 + 필수 훅 검사(빠지면 시작하지 않는다)
    assemble(settings)
    database = Database(settings)
    leader = LeaderLock(settings)
    clock = SystemClock()
    # ERP 연동 전달(V7): 어댑터는 설정 CRM_ERP_ADAPTER(mock|http), Mock 시나리오는 CRM_ERP_MOCK_SCENARIO
    jobs = PollingJobs(database, integration.delivery_jobs(database, settings, clock))
    runner = WorkerRunner(settings, leader, jobs.poll_once, clock)

    stop = threading.Event()

    def _on_signal(signum: int, _frame: FrameType | None) -> None:
        stop.set()

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)
    try:
        runner.run(stop)
    finally:
        leader.dispose()
        database.dispose()


if __name__ == "__main__":
    main()
