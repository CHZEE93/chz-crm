"""요청·작업 단위 컨텍스트 변수."""

from __future__ import annotations

import secrets
from contextvars import ContextVar

#: 현재 요청(또는 Worker 작업)의 추적 ID. 로그와 오류 본문·`X-Trace-Id` 헤더에 같은 값이 나간다.
trace_id_var: ContextVar[str | None] = ContextVar("trace_id", default=None)


def new_trace_id() -> str:
    """요청 추적용 난수(32 hex, W3C trace-id 길이). 내부 정보를 담지 않는다 (api §6)."""
    return secrets.token_hex(16)


def current_trace_id() -> str | None:
    return trace_id_var.get()
