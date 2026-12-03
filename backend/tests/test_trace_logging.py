"""인수 조건 4: 응답 헤더 X-Trace-Id와 같은 값이 구조화(JSON) 로그에 남는다."""

from __future__ import annotations

import io
import json
import logging
from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from chz_crm.shared.logging import configure_logging


@pytest.fixture
def log_stream() -> Iterator[io.StringIO]:
    root = logging.getLogger()
    saved_handlers, saved_level = list(root.handlers), root.level
    stream = io.StringIO()
    configure_logging("INFO", stream=stream)
    yield stream
    root.handlers[:] = saved_handlers
    root.setLevel(saved_level)


def records(stream: io.StringIO) -> list[dict]:  # type: ignore[type-arg]
    return [json.loads(line) for line in stream.getvalue().splitlines() if line.strip()]


def test_trace_id_in_header_matches_json_logs(app: FastAPI, log_stream: io.StringIO) -> None:
    biz_logger = logging.getLogger("chz_crm.test.business")

    @app.get("/test/log")
    def log_something() -> dict[str, str]:  # sync → threadpool에서도 컨텍스트 유지
        biz_logger.info("doing business", extra={"fields": {"event": "test.business"}})
        return {"ok": "yes"}

    with TestClient(app) as c:
        res1 = c.get("/test/log")
        res2 = c.get("/test/log")

    t1, t2 = res1.headers["X-Trace-Id"], res2.headers["X-Trace-Id"]
    assert t1 != t2
    assert len(t1) == 32 and int(t1, 16) >= 0

    logs = records(log_stream)
    for rec in logs:
        assert {"ts", "level", "logger", "message", "traceId"} <= set(rec)
    access = [r for r in logs if r.get("event") == "http.request"]
    business = [r for r in logs if r.get("event") == "test.business"]
    assert [r["traceId"] for r in access] == [t1, t2]
    assert [r["traceId"] for r in business] == [t1, t2]
    assert access[0]["path"] == "/test/log" and access[0]["status"] == 200


def test_500_logs_stack_with_same_trace_id(app: FastAPI, log_stream: io.StringIO) -> None:
    @app.get("/test/explode")
    def explode() -> None:
        raise ValueError("kaboom-internal")

    with TestClient(app, raise_server_exceptions=False) as c:
        res = c.get("/test/explode")

    trace = res.headers["X-Trace-Id"]
    assert res.json()["traceId"] == trace
    errors = [r for r in records(log_stream) if r.get("event") == "request.unhandled_exception"]
    assert len(errors) == 1
    assert errors[0]["traceId"] == trace
    assert "kaboom-internal" in errors[0]["exception"]  # 스택은 로그에만
    assert "kaboom-internal" not in res.text
