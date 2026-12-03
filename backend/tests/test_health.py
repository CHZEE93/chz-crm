"""인수 조건 1: 헬스 체크가 DB 연결까지 확인해 200."""

from __future__ import annotations

from fastapi.testclient import TestClient

from chz_crm.main import create_app
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from tests.conftest import make_settings


def test_health_ok_with_db(client: TestClient) -> None:
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "database": "ok"}
    assert res.headers["X-Trace-Id"]


def test_health_503_problem_when_db_unreachable(test_db_url, runtime_credentials, clock) -> None:  # type: ignore[no-untyped-def]
    broken: Settings = make_settings(
        test_db_url, runtime_credentials, db_name="crm_db_that_does_not_exist"
    )
    db = Database(broken)
    app = create_app(broken, clock=clock, database=db, configure_logs=False)
    try:
        with TestClient(app, raise_server_exceptions=False) as c:
            res = c.get("/api/v1/health")
    finally:
        db.dispose()
    assert res.status_code == 503
    assert res.headers["content-type"].startswith("application/problem+json")
    body = res.json()
    assert body["code"] == "SERVICE_UNAVAILABLE"
    assert body["traceId"] == res.headers["X-Trace-Id"]
    assert "crm_db_that_does_not_exist" not in res.text  # 접속 정보 비노출
