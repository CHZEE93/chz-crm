"""요청 컨텍스트 미들웨어 (pure ASGI).

요청마다:
1. 추적 ID를 만들어 컨텍스트 변수에 넣고, 응답 헤더 `X-Trace-Id`로 내보낸다.
2. 업무 시각을 Clock에서 **1회** 얻어 `request.state.business_now`에 둔다 (rules §6).
3. 끝나면 같은 추적 ID로 구조화 접근 로그 1줄을 남긴다.
4. 처리되지 않은 예외는 스택을 로그에만 남기고 500 problem+json(내부 정보 없음)으로 응답한다.
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime
from typing import Annotated

from fastapi import Depends, Request
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from chz_crm.shared.clock import Clock
from chz_crm.shared.context import new_trace_id, trace_id_var
from chz_crm.shared.errors import PROBLEM_JSON, internal_error_body

TRACE_HEADER = "X-Trace-Id"

access_logger = logging.getLogger("chz_crm.access")
error_logger = logging.getLogger("chz_crm.error")


class RequestContextMiddleware:
    def __init__(self, app: ASGIApp, clock: Clock) -> None:
        self.app = app
        self.clock = clock

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        trace_id = new_trace_id()
        token = trace_id_var.set(trace_id)
        state = scope.setdefault("state", {})
        state["trace_id"] = trace_id
        state["business_now"] = self.clock.now()

        started = False
        status_code = 500
        t0 = time.perf_counter()

        async def send_wrapper(message: Message) -> None:
            nonlocal started, status_code
            if message["type"] == "http.response.start":
                started = True
                status_code = int(message["status"])
                headers = MutableHeaders(scope=message)
                headers[TRACE_HEADER] = trace_id
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            error_logger.exception(
                "unhandled exception",
                extra={"fields": {"event": "request.unhandled_exception"}},
            )
            if started:
                raise
            body = json.dumps(internal_error_body(), ensure_ascii=False).encode()
            await send_wrapper(
                {
                    "type": "http.response.start",
                    "status": 500,
                    "headers": [
                        (b"content-type", PROBLEM_JSON.encode()),
                        (b"content-length", str(len(body)).encode()),
                    ],
                }
            )
            await send_wrapper({"type": "http.response.body", "body": body})
        finally:
            access_logger.info(
                "request",
                extra={
                    "fields": {
                        "event": "http.request",
                        "method": scope.get("method"),
                        "path": scope.get("path"),
                        "status": status_code,
                        "durationMs": round((time.perf_counter() - t0) * 1000, 2),
                    }
                },
            )
            trace_id_var.reset(token)


def get_business_now(request: Request) -> datetime:
    """요청 시작 시 1회 얻은 업무 시각. 업무 코드는 이 값을 SQL 바인드 파라미터로 넘긴다."""
    value: datetime = request.state.business_now
    return value


BusinessNow = Annotated[datetime, Depends(get_business_now)]
