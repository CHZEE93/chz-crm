"""구조화(JSON) 로그. 한 줄에 JSON 객체 하나 (architecture §5 관측성).

모든 레코드에 현재 컨텍스트의 `traceId`를 넣는다. 추가 필드는 `extra={"fields": {...}}`로 넘긴다.
"""

from __future__ import annotations

import json
import logging
import sys
from datetime import UTC, datetime
from typing import IO, Any

from chz_crm.shared.context import current_trace_id

_HANDLER_NAME = "chz-crm-json"


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            # 로그 기록 시각은 업무 시각이 아니므로 Clock을 쓰지 않는다.
            "ts": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
            "traceId": getattr(record, "traceId", None) or current_trace_id(),
        }
        fields = getattr(record, "fields", None)
        if isinstance(fields, dict):
            payload.update(fields)
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, ensure_ascii=False, default=str)


def configure_logging(level: str = "INFO", stream: IO[str] | None = None) -> None:
    """루트 로거에 JSON 핸들러를 하나만 단다(여러 번 불러도 중복 없음)."""
    root = logging.getLogger()
    root.setLevel(level.upper())
    for handler in list(root.handlers):
        if handler.get_name() == _HANDLER_NAME:
            root.removeHandler(handler)
    handler = logging.StreamHandler(stream or sys.stdout)
    handler.set_name(_HANDLER_NAME)
    handler.setFormatter(JsonFormatter())
    root.addHandler(handler)
    # SQLAlchemy는 INFO에서 모든 SQL을 남긴다. SQL·바인드 값 노출을 막기 위해 항상 WARNING 이상만.
    logging.getLogger("sqlalchemy").setLevel(logging.WARNING)
    # uvicorn 기본 접근 로그는 끄고(--no-access-log) 요청 로그는 미들웨어가 남긴다.
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        lg = logging.getLogger(name)
        lg.handlers.clear()
        lg.propagate = True
    # 요청 로그는 RequestContextMiddleware가 남긴다(중복 방지).
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)
