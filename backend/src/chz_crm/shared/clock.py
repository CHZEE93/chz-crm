"""업무 시각 (rules §6).

- 업무 규칙과 기록 시각(`created_at` 등)은 `Clock.now()`(UTC, tz-aware)로 얻어 SQL에 바인드 파라미터로 넘긴다.
- SQL의 현재 시각 함수와 `datetime.now()` 직접 호출은 금지한다. 검사: `chz_crm.devtools.business_time_check`
  (SQL), ruff `TID251` banned-api (Python).
- 한 요청 안에서는 요청 시작 시 1회 얻은 값을 쓴다 (`chz_crm.shared.request_context`).
- 테스트는 `FrozenClock`으로 시각을 고정·이동한다.

이 파일만 벽시계에 접근할 수 있다.
"""

from __future__ import annotations

import threading
from datetime import UTC, datetime, timedelta
from typing import Protocol, runtime_checkable


@runtime_checkable
class Clock(Protocol):
    def now(self) -> datetime:
        """현재 업무 시각 (UTC, tz-aware)."""
        ...


class SystemClock:
    """운영용: 시스템 시계."""

    def now(self) -> datetime:
        return datetime.now(UTC)


class FrozenClock:
    """테스트용: 명시적으로 옮기기 전에는 움직이지 않는 시계. 스레드 안전."""

    def __init__(self, at: datetime) -> None:
        self._lock = threading.Lock()
        self._now = _as_utc(at)

    def now(self) -> datetime:
        with self._lock:
            return self._now

    def set(self, at: datetime) -> None:
        with self._lock:
            self._now = _as_utc(at)

    def advance(self, delta: timedelta) -> datetime:
        with self._lock:
            self._now = self._now + delta
            return self._now


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Clock에는 시간대가 있는(tz-aware) datetime만 쓴다")
    return value.astimezone(UTC)
