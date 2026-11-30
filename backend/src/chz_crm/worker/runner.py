"""Worker 루프: 리더 잠금을 쥔 인스턴스만 폴링한다 (rules §9 T-4).

상태:
- STANDBY: `worker_leader_retry_seconds`마다 잠금을 비차단 시도.
- LEADER: 매 반복 전에 잠금이 아직 내 세션에 있는지 확인하고, 있으면 `poll_once(now)` 실행.
  잃었으면(커넥션 끊김) 즉시 폴링을 멈추고 `worker_leader_lost_cooldown_seconds` 동안 쉰 뒤 STANDBY로 돌아간다.
  쉬는 동안 대기 중인 다른 인스턴스가 이어받는다.
"""

from __future__ import annotations

import enum
import logging
import threading
from collections.abc import Callable
from datetime import datetime

from sqlalchemy.exc import SQLAlchemyError

from chz_crm.shared.clock import Clock
from chz_crm.shared.config import Settings
from chz_crm.shared.context import new_trace_id, trace_id_var
from chz_crm.worker.leader import LeaderLock

logger = logging.getLogger("chz_crm.worker")

PollFn = Callable[[datetime], None]


class WorkerState(enum.StrEnum):
    STANDBY = "STANDBY"
    LEADER = "LEADER"


def _log(event: str, message: str, **fields: object) -> None:
    logger.info(message, extra={"fields": {"event": event, **fields}})


class WorkerRunner:
    def __init__(
        self,
        settings: Settings,
        leader: LeaderLock,
        poll_once: PollFn,
        clock: Clock,
    ) -> None:
        self.settings = settings
        self.leader = leader
        self.poll_once = poll_once
        self.clock = clock
        self.state = WorkerState.STANDBY
        self.polls = 0

    def run(self, stop: threading.Event) -> None:
        _log("worker.started", "worker started", lockKey=self.leader.key)
        announced_standby = False
        try:
            while not stop.is_set():
                if self.state is WorkerState.STANDBY:
                    if self._try_become_leader():
                        announced_standby = False
                        continue
                    if not announced_standby:
                        _log("worker.leader.standby", "standby: leader lock held elsewhere")
                        announced_standby = True
                    stop.wait(self.settings.worker_leader_retry_seconds)
                    continue

                if not self.leader.is_held():
                    self.state = WorkerState.STANDBY
                    _log("worker.leader.lost", "leader lock lost; polling stopped")
                    stop.wait(self.settings.worker_leader_lost_cooldown_seconds)
                    continue

                self._poll()
                stop.wait(self.settings.worker_poll_interval_seconds)
        finally:
            self.leader.release()
            self.state = WorkerState.STANDBY
            _log("worker.stopped", "worker stopped")

    def _try_become_leader(self) -> bool:
        try:
            acquired = self.leader.try_acquire()
        except SQLAlchemyError as exc:
            logger.warning(
                "leader lock attempt failed",
                extra={"fields": {"event": "worker.leader.error", "error": type(exc).__name__}},
            )
            return False
        if acquired:
            self.state = WorkerState.LEADER
            _log(
                "worker.leader.acquired", "leader lock acquired", backendPid=self.leader.backend_pid
            )
        return acquired

    def _poll(self) -> None:
        token = trace_id_var.set(new_trace_id())
        try:
            self.poll_once(self.clock.now())  # 반복(작업 묶음)마다 업무 시각 1회 취득
            self.polls += 1
            logger.debug("poll", extra={"fields": {"event": "worker.poll", "n": self.polls}})
        except Exception:
            logger.exception("poll failed", extra={"fields": {"event": "worker.poll.error"}})
        finally:
            trace_id_var.reset(token)
