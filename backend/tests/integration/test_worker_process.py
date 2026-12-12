"""배포용 Worker 진입점(`python -m chz_crm.worker`)을 **별도 프로세스**로 띄워 확인한다 (V7 결함 재현·회귀).

compose `worker` 서비스와 같은 명령·환경(CRM_* 접속 = crm_worker, `CRM_APP_NAME`)으로 띄우고, 수주 요청 1건과 고객
이벤트 1건이 실제로 전달될 때까지 기다린 뒤 **자기가 띄운 프로세스만** 종료한다(SIGTERM → 정상 종료, 안 되면 kill).

같은 프로세스에서 Worker 로직을 직접 부르는 다른 테스트는 모든 ORM 모델이 이미 로드된 상태라 진입점의 조립 누락
(예: `quotation_revision` 모델 미등록 → `NoReferencedTableError`)을 잡지 못한다.
"""

from __future__ import annotations

import os
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select, text
from sqlalchemy.engine import URL

from chz_crm.modules.integration.infrastructure.models import OutboxEvent
from chz_crm.shared.db_roles import WORKER_ROLE
from chz_crm.shared.model import new_id
from tests.conftest import T0, role_credentials
from tests.customer.conftest import create_account
from tests.integration.conftest import Rig

BACKEND = Path(__file__).resolve().parents[2]


@pytest.fixture
def worker_process(rig: Rig, test_db_url: URL) -> Iterator[tuple[subprocess.Popen[str], str]]:
    user, password = role_credentials(WORKER_ROLE)
    app_name = f"crm-worker-proc-{new_id().hex[-8:]}"
    env = {
        k: v for k, v in os.environ.items() if not k.startswith("CRM_") or k.startswith("CRM_TEST_")
    }
    env.update(
        {
            # compose.yaml worker 서비스와 같은 변수(값만 테스트 DB)
            "CRM_ENV": "dev",
            "CRM_LOG_LEVEL": "INFO",
            "CRM_DB_HOST": str(test_db_url.host),
            "CRM_DB_PORT": str(test_db_url.port),
            "CRM_DB_NAME": str(test_db_url.database),
            "CRM_APP_NAME": app_name,
            "CRM_DB_USER": user,
            "CRM_DB_PASSWORD": password,
            # 테스트 속도·격리: 빠른 폴링, 지터 없음, 이 테스트만의 리더 잠금 키
            "CRM_WORKER_POLL_INTERVAL_SECONDS": "0.2",
            "CRM_INTEGRATION_RETRY_JITTER_SECONDS": "0",
            "CRM_WORKER_LEADER_LOCK_KEY": str(new_id().int % (2**62)),
        }
    )
    proc = subprocess.Popen(
        [sys.executable, "-m", "chz_crm.worker"],
        cwd=BACKEND,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    try:
        yield proc, app_name
    finally:
        if proc.poll() is None:
            proc.terminate()  # 자기 PID만
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)


def _output(proc: subprocess.Popen[str]) -> str:
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            proc.kill()
    assert proc.stdout is not None
    return proc.stdout.read()


def _wait(proc: subprocess.Popen[str], cond: Callable[[], bool], timeout: float = 180.0) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if cond():
            return
        if proc.poll() is not None:
            break
        time.sleep(0.3)
    out = _output(proc)
    tail = "\n".join(out.splitlines()[-40:])
    raise AssertionError(f"Worker 프로세스가 조건을 만들지 못했다. 출력 끝:\n{tail}")


def _first_in_queue(rig: Rig, request_id: Any, account_id: str) -> None:
    """전체 pytest에서는 같은 세션 DB에 앞 모듈들의 큐 행(수백~수천 건, 일부는 일부러 깨진 스냅샷)이
    남아 있다. 이 테스트의 요청·이벤트가 첫 묶음에 들도록 점유 순서 키만 앞당긴다
    (`next_attempt_at`·`occurred_at` — 업무 값 아님)."""
    from chz_crm.modules.integration.infrastructure.models import IntegrationRequest

    earlier = T0 - timedelta(days=1)

    def fn(s: Any) -> None:
        s.get(IntegrationRequest, request_id).next_attempt_at = earlier
        for event in s.scalars(select(OutboxEvent).where(OutboxEvent.aggregate_id == account_id)):
            event.next_attempt_at = earlier
            event.occurred_at = earlier

    rig.env.run_as(rig.tenant(), fn)


def test_worker_entrypoint_delivers_order_and_customer_event(
    rig: Rig, worker_process: tuple[subprocess.Popen[str], str]
) -> None:
    proc, app_name = worker_process
    request_id = rig.accepted()
    rig.map_all(request_id)
    account = create_account(rig.env.user("A", "rep"))
    _first_in_queue(rig, request_id, account["id"])

    _wait(proc, lambda: rig.row(request_id).status == "SUCCEEDED")
    row = rig.row(request_id)
    assert row.is_mock is True and (row.external_order_ref or "").startswith("SO-MOCK-")
    [attempt] = rig.attempts(request_id)
    assert attempt.result == "ACCEPTED"
    assert attempt.created_by == rig.env.system_user_id  # Worker 행위자 = 시스템 사용자

    def event_sent() -> bool:
        def fn(s: Any) -> Any:
            return s.scalar(
                select(OutboxEvent.status).where(
                    OutboxEvent.aggregate_id == account["id"],
                    OutboxEvent.event_type == "crm.customer.created",
                )
            )

        return bool(rig.env.run_as(rig.tenant(), fn) == "SENT")

    _wait(proc, event_sent)

    # 런타임 역할 crm_worker로 접속(소유자·슈퍼유저 아님 → RLS 적용)
    with rig.env.owner_engine.connect() as conn:
        users = set(
            conn.execute(
                text("SELECT usename FROM pg_stat_activity WHERE application_name LIKE :n"),
                {"n": f"{app_name}%"},
            ).scalars()
        )
    assert users == {WORKER_ROLE}, users
    assert proc.poll() is None, _output(proc)


# ---------------------------------------------------------------- 진입점 조립 점검 (같은 종류의 구멍)

#: 새 프로세스에서 그 진입점 모듈만 import한 뒤, 이미 올라간 모델의 FK가 가리키는 테이블이 모두 metadata에 있는지 본다.
_FK_PROBE = """
import importlib, sys
importlib.import_module(sys.argv[1])
from chz_crm.shared.db import Base
missing = sorted(
    f"{t.name}.{fk.parent.name} -> {fk.target_fullname}"
    for t in Base.metadata.tables.values()
    for fk in t.foreign_keys
    if fk.target_fullname.split(".")[0] not in Base.metadata.tables
)
print(*missing, sep=chr(10))
sys.exit(1 if missing else 0)
"""


@pytest.mark.parametrize(
    "entrypoint",
    [
        "chz_crm.worker.__main__",  # Worker (compose worker)
        "chz_crm.main",  # API (compose api, uvicorn chz_crm.main:create_app)
        "chz_crm.provisioning",  # 시드 명령
        "chz_crm.reset_password",  # 관리자 비밀번호 재설정
        "migrations.env",  # 마이그레이션은 chz_crm.models를 직접 쓴다
    ],
)
def test_entrypoint_process_has_every_fk_target_model(entrypoint: str) -> None:
    if entrypoint == "migrations.env":
        entrypoint = (
            "chz_crm.models"  # env.py는 alembic 컨텍스트 밖에서 import할 수 없다 — 같은 import 대상
        )
    res = subprocess.run(
        [sys.executable, "-c", _FK_PROBE, entrypoint],
        cwd=BACKEND,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert res.returncode == 0, f"{entrypoint}: 등록되지 않은 FK 대상\n{res.stdout}{res.stderr}"


def test_worker_entrypoint_refuses_to_start_without_required_hooks(
    monkeypatch: pytest.MonkeyPatch, test_db_url: URL
) -> None:
    """필수 훅이 빠지면 API와 같이 Worker도 시작하지 않는다(조립 지점 `composition.assemble`)."""
    from chz_crm import composition
    from chz_crm.shared.hooks import MissingHookError
    from chz_crm.worker import __main__ as worker_main

    user, password = role_credentials(WORKER_ROLE)
    for key, value in {
        "CRM_DB_HOST": str(test_db_url.host),
        "CRM_DB_NAME": str(test_db_url.database),
        "CRM_DB_USER": user,
        "CRM_DB_PASSWORD": password,
    }.items():
        monkeypatch.setenv(key, value)
    monkeypatch.setattr(worker_main, "configure_logging", lambda level: None)
    monkeypatch.setattr(
        composition, "register_hook_implementations", lambda registry, settings=None: None
    )
    with pytest.raises(MissingHookError):
        worker_main.main()
