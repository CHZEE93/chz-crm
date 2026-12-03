"""Worker 진입점: `python -m chz_crm.worker`."""

from __future__ import annotations

import signal
import threading
from types import FrameType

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
    database = Database(settings)
    leader = LeaderLock(settings)
    runner = WorkerRunner(settings, leader, PollingJobs(database).poll_once, SystemClock())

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
