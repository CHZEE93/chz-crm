"""Worker 리더 잠금 (rules §9 T-4).

- 두 인스턴스를 띄우면 하나만 활성(폴링)이다.
- 활성 쪽 커넥션이 끊기면(pg_terminate_backend) 다른 쪽이 이어받는다.
- 활성 프로세스가 죽어도 다른 쪽이 이어받는다.
- 잠금 커넥션은 풀 밖 전용 커넥션이다.
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any

import pytest
from sqlalchemy import Engine, text

from chz_crm.devtools import migrations_check as mc
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from chz_crm.shared.db_roles import WORKER_ROLE
from chz_crm.worker.leader import LeaderLock
from chz_crm.worker.runner import WorkerRunner, WorkerState
from tests.conftest import T0, backend_pids, role_credentials


def advisory_holders(admin: Engine, key: int) -> list[tuple[int, str]]:
    unsigned = key & 0xFFFFFFFFFFFFFFFF
    with admin.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT l.pid, a.application_name FROM pg_locks l "
                "JOIN pg_stat_activity a ON a.pid = l.pid "
                "WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1 "
                "AND l.classid = CAST(:hi AS oid) AND l.objid = CAST(:lo AS oid)"
            ),
            {"hi": unsigned >> 32, "lo": unsigned & 0xFFFFFFFF},
        ).all()
    return [(r[0], r[1]) for r in rows]


def terminate(admin: Engine, pid: int) -> None:
    with admin.connect() as conn:
        assert conn.execute(text("SELECT pg_terminate_backend(:p)"), {"p": pid}).scalar_one()


def wait_until(cond: Callable[[], bool], timeout: float = 15.0, step: float = 0.05) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if cond():
            return
        time.sleep(step)
    raise AssertionError("condition not met within timeout")


# ---------------------------------------------------------------- LeaderLock 단위


def test_only_one_lock_holder_and_takeover_on_disconnect(
    settings: Settings, admin_engine: Engine
) -> None:
    a = LeaderLock(settings, application_name="crm-leader-a")
    b = LeaderLock(settings, application_name="crm-leader-b")
    try:
        assert a.try_acquire() is True
        assert b.try_acquire() is False
        assert a.is_held() is True and b.is_held() is False
        holders = advisory_holders(admin_engine, settings.worker_leader_lock_key)
        assert [h[1] for h in holders] == ["crm-leader-a"]

        pid = a.backend_pid
        assert pid is not None
        terminate(admin_engine, pid)
        wait_until(lambda: not advisory_holders(admin_engine, settings.worker_leader_lock_key))
        assert a.is_held() is False  # 끊긴 것을 감지

        assert b.try_acquire() is True
        assert b.is_held() is True
        assert a.try_acquire() is False
    finally:
        a.dispose()
        b.dispose()


def test_leader_connection_is_outside_application_pools(
    settings: Settings, database: Any, admin_engine: Engine
) -> None:
    lock = LeaderLock(settings, application_name="crm-leader-dedicated")
    try:
        assert lock.try_acquire()
        pid = lock.backend_pid
        with database.engine.connect() as c1, database.aux_engine.connect() as c2:
            pool_pids = {
                c1.execute(text("SELECT pg_backend_pid()")).scalar_one(),
                c2.execute(text("SELECT pg_backend_pid()")).scalar_one(),
            }
        assert pid not in pool_pids
        assert backend_pids(admin_engine, "crm-leader-dedicated") == [pid]
        # 전용 커넥션은 트랜잭션을 열어 두지 않는다(AUTOCOMMIT)
        with admin_engine.connect() as conn:
            state = conn.execute(
                text("SELECT state FROM pg_stat_activity WHERE pid = :p"), {"p": pid}
            ).scalar_one()
        assert state == "idle"
    finally:
        lock.dispose()


# ---------------------------------------------------------------- 러너 2개 (스레드)


@dataclass
class Probe:
    polls: list[float] = field(default_factory=list)

    def __call__(self, now: Any) -> None:
        self.polls.append(time.monotonic())


def test_two_runners_only_one_polls_then_takeover(
    test_db_url: Any, runtime_credentials: Any, admin_engine: Engine
) -> None:
    from tests.conftest import make_settings

    s = make_settings(
        test_db_url,
        runtime_credentials,
        worker_poll_interval_seconds=0.05,
        worker_leader_retry_seconds=0.1,
        worker_leader_lost_cooldown_seconds=1.0,
    )
    clock = FrozenClock(T0)
    la = LeaderLock(s, application_name="crm-runner-a")
    lb = LeaderLock(s, application_name="crm-runner-b")
    pa, pb = Probe(), Probe()
    ra, rb = WorkerRunner(s, la, pa, clock), WorkerRunner(s, lb, pb, clock)
    stop = threading.Event()
    ta = threading.Thread(target=ra.run, args=(stop,), daemon=True)
    ta.start()
    wait_until(lambda: ra.state is WorkerState.LEADER)
    tb = threading.Thread(target=rb.run, args=(stop,), daemon=True)
    tb.start()
    try:
        time.sleep(0.6)
        assert ra.state is WorkerState.LEADER and rb.state is WorkerState.STANDBY
        assert len(pa.polls) > 3 and pb.polls == []

        pid = la.backend_pid
        assert pid is not None
        terminate(admin_engine, pid)
        wait_until(lambda: rb.state is WorkerState.LEADER)
        polls_a_at_loss = len(pa.polls)
        wait_until(lambda: len(pb.polls) > 3)
        assert ra.state is WorkerState.STANDBY
        assert len(pa.polls) <= polls_a_at_loss + 1  # 잃은 뒤에는 폴링하지 않는다
        assert [h[1] for h in advisory_holders(admin_engine, s.worker_leader_lock_key)] == [
            "crm-runner-b"
        ]
    finally:
        stop.set()
        ta.join(5)
        tb.join(5)
        la.dispose()
        lb.dispose()


# ---------------------------------------------------------------- 실제 프로세스 2개


class WorkerProcess:
    def __init__(self, name: str, env: dict[str, str]) -> None:
        self.name = name
        self.events: queue.Queue[dict[str, Any]] = queue.Queue()
        self.seen: list[dict[str, Any]] = []
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "chz_crm.worker"],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        self._reader = threading.Thread(target=self._read, daemon=True)
        self._reader.start()

    def _read(self) -> None:
        assert self.proc.stdout is not None
        for line in self.proc.stdout:
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                rec = {"event": "raw", "message": line.rstrip()}
            self.events.put(rec)

    def drain(self) -> list[dict[str, Any]]:
        while True:
            try:
                self.seen.append(self.events.get_nowait())
            except queue.Empty:
                return self.seen

    def has(self, event: str) -> bool:
        return any(r.get("event") == event for r in self.drain())

    def count(self, event: str) -> int:
        return sum(1 for r in self.drain() if r.get("event") == event)

    def stop(self) -> None:
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait(10)


@pytest.fixture
def leader_db(test_db_url: Any) -> Iterator[str]:
    """리더 잠금만 보는 프로세스 테스트용 빈 DB(같은 서버, head까지 적용). Worker는 폴링마다 실제 연동 전달(V7)을 하므로
    세션 DB에 앞 모듈들의 큐 행이 쌓여 있으면 한 번의 폴링이 길어져 폴링 횟수 기대가 흔들린다 —
    잠금 동작과 무관한 부하를 뺀다."""
    with mc.temporary_database(prefix="crm_leader") as url:
        mc.upgrade_head(url)
        yield str(url.database)


@pytest.fixture
def worker_env(test_db_url: Any, leader_db: str) -> Callable[[str], dict[str, str]]:
    user, password = role_credentials(WORKER_ROLE)  # Worker 프로세스는 crm_worker (F-03 기준 8)

    def make(app_name: str) -> dict[str, str]:
        env = {k: v for k, v in os.environ.items() if not k.startswith("CRM_")}
        env.update(
            {
                "CRM_ENV": "test",
                "CRM_LOG_LEVEL": "DEBUG",
                "CRM_APP_NAME": app_name,
                "CRM_DB_HOST": str(test_db_url.host),
                "CRM_DB_PORT": str(test_db_url.port),
                "CRM_DB_NAME": leader_db,
                "CRM_DB_USER": user,
                "CRM_DB_PASSWORD": password,
                "CRM_WORKER_POLL_INTERVAL_SECONDS": "0.1",
                "CRM_WORKER_LEADER_RETRY_SECONDS": "0.2",
                "CRM_WORKER_LEADER_LOST_COOLDOWN_SECONDS": "2.0",
            }
        )
        return env

    return make


@pytest.fixture
def two_workers(
    worker_env: Callable[[str], dict[str, str]],
) -> Iterator[tuple[WorkerProcess, WorkerProcess]]:
    a = WorkerProcess("a", worker_env("crm-worker-a"))
    b: WorkerProcess | None = None
    try:
        wait_until(lambda: a.has("worker.leader.acquired"), timeout=30)
        b = WorkerProcess("b", worker_env("crm-worker-b"))
        wait_until(lambda: b.has("worker.leader.standby"), timeout=30)
        yield a, b
    finally:
        a.stop()
        if b is not None:
            b.stop()


@pytest.mark.slow
def test_two_worker_processes_single_active_and_failover(
    two_workers: tuple[WorkerProcess, WorkerProcess], admin_engine: Engine, settings: Settings
) -> None:
    a, b = two_workers
    key = settings.worker_leader_lock_key

    # 1) 하나만 활성: 잠금 보유자는 a의 전용 커넥션 하나, b는 폴링하지 않는다
    time.sleep(1.0)
    assert [h[1] for h in advisory_holders(admin_engine, key)] == ["crm-worker-a-leader"]
    assert a.count("worker.poll") > 3
    assert b.count("worker.poll") == 0
    assert not b.has("worker.leader.acquired")

    # 2) 활성 쪽 커넥션 끊김 → b가 이어받는다
    leader_pid = advisory_holders(admin_engine, key)[0][0]
    terminate(admin_engine, leader_pid)
    wait_until(lambda: a.has("worker.leader.lost"))
    wait_until(lambda: b.has("worker.leader.acquired"))
    wait_until(
        lambda: [h[1] for h in advisory_holders(admin_engine, key)] == ["crm-worker-b-leader"]
    )
    polls_b = b.count("worker.poll")
    wait_until(lambda: b.count("worker.poll") > polls_b + 3)

    # 3) 활성 프로세스가 죽으면 → a가 다시 이어받는다
    a_acquired_before = a.count("worker.leader.acquired")
    b.proc.kill()
    b.proc.wait(10)
    wait_until(lambda: a.count("worker.leader.acquired") == a_acquired_before + 1, timeout=30)
    wait_until(
        lambda: [h[1] for h in advisory_holders(admin_engine, key)] == ["crm-worker-a-leader"]
    )
    assert a.proc.poll() is None
