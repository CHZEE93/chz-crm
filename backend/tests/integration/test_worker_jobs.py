"""V7 C-11: Worker 연결 — 리더 잠금 아래에서만 연동 작업이 돈다(rules §9 T-4), 큐 테이블 점유 권한,
어댑터·시나리오 설정(integration-contract §6). 가상 데이터."""

from __future__ import annotations

import threading
import time
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.engine import URL

from chz_crm.modules.integration.application.jobs import IntegrationJobs, build_jobs, erp_adapter
from chz_crm.modules.integration.infrastructure.mock_erp import MockErpAdapter, MockScenario
from chz_crm.shared.db_roles import WORKER_ROLE
from chz_crm.shared.model import CROSS_COMPANY_CLAIM_TABLES
from chz_crm.worker.jobs import PollingJobs
from chz_crm.worker.leader import LeaderLock
from chz_crm.worker.runner import WorkerRunner, WorkerState
from tests.conftest import make_settings, role_credentials
from tests.integration.conftest import Rig


class CountingJobs:
    def __init__(self, inner: IntegrationJobs) -> None:
        self.inner = inner
        self.calls = 0

    def poll_once(self) -> None:
        self.calls += 1
        self.inner.poll_once()


def _wait(cond: Any, timeout: float = 15.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if cond():
            return
        time.sleep(0.05)
    raise AssertionError("condition not met within timeout")


def test_only_leader_runs_integration_jobs(rig: Rig, test_db_url: URL) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    settings = make_settings(
        test_db_url,
        role_credentials(WORKER_ROLE),
        worker_poll_interval_seconds=0.05,
        worker_leader_retry_seconds=0.1,
        integration_retry_jitter_seconds=0,
    )
    jobs_a = CountingJobs(build_jobs(rig.worker, settings, rig.clock, rig.adapter()))
    jobs_b = CountingJobs(build_jobs(rig.worker, settings, rig.clock, rig.adapter()))
    la = LeaderLock(settings, application_name="crm-v7-leader-a")
    lb = LeaderLock(settings, application_name="crm-v7-leader-b")
    ra = WorkerRunner(settings, la, PollingJobs(rig.worker, jobs_a).poll_once, rig.clock)
    rb = WorkerRunner(settings, lb, PollingJobs(rig.worker, jobs_b).poll_once, rig.clock)
    stop = threading.Event()
    ta = threading.Thread(target=ra.run, args=(stop,), daemon=True)
    ta.start()
    try:
        _wait(lambda: ra.state is WorkerState.LEADER)
        tb = threading.Thread(target=rb.run, args=(stop,), daemon=True)
        tb.start()
        _wait(lambda: rig.row(request_id).status == "SUCCEEDED")
        time.sleep(0.3)
        assert rb.state is WorkerState.STANDBY
        assert jobs_a.calls > 0 and jobs_b.calls == 0
    finally:
        stop.set()
        ta.join(5)
        la.dispose()
        lb.dispose()
    assert len(rig.mock_orders(request_id)) == 1


def test_worker_can_update_every_queue_column_but_keys(rig: Rig) -> None:
    """큐 테이블 컬럼을 바꾸는 마이그레이션은 `enable_worker_claim()`을 다시 불러야 한다(rules §1) — 빠뜨리면 새 컬럼
    갱신이 런타임 42501. 현재 head에서 crm_worker는 id·company_id 밖 모든 컬럼을 UPDATE할 수 있어야 한다."""
    with rig.env.owner_engine.connect() as conn:
        for table in sorted(CROSS_COMPANY_CLAIM_TABLES):
            columns = conn.execute(
                text(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_schema = 'public' AND table_name = :t"
                ),
                {"t": table},
            ).scalars()
            for column in columns:
                allowed = conn.execute(
                    text("SELECT has_column_privilege(:r, :t, :c, 'UPDATE')"),
                    {"r": WORKER_ROLE, "t": table, "c": column},
                ).scalar_one()
                assert allowed is (column not in ("id", "company_id")), (table, column)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("ACCEPT", MockScenario("ACCEPT")),
        (" fail_n_times:4 ", MockScenario("FAIL_N_TIMES", 4)),
        ("REJECT", MockScenario("REJECT")),
        ("CRASH_DURING_PROCESSING", MockScenario("CRASH_DURING_PROCESSING")),
    ],
)
def test_mock_scenario_parse(raw: str, expected: MockScenario) -> None:
    assert MockScenario.parse(raw) == expected


@pytest.mark.parametrize("raw", ["NOPE", "FAIL_N_TIMES", "FAIL_N_TIMES:0", "REJECT:1"])
def test_mock_scenario_parse_rejects(raw: str) -> None:
    with pytest.raises(ValueError):
        MockScenario.parse(raw)


def test_adapter_selection_by_setting(rig: Rig, test_db_url: URL) -> None:
    mock = make_settings(
        test_db_url, role_credentials(WORKER_ROLE), erp_mock_scenario="FAIL_N_TIMES:2"
    )
    adapter = erp_adapter(mock, rig.worker, rig.clock)
    assert isinstance(adapter, MockErpAdapter)
    assert adapter.scenario == MockScenario("FAIL_N_TIMES", 2)
    http = make_settings(test_db_url, role_credentials(WORKER_ROLE), erp_adapter="http")
    with pytest.raises(RuntimeError, match="구현"):
        erp_adapter(http, rig.worker, rig.clock)
