"""같은 IP의 로그인 시도 제한 (owner-decisions §6: 분당 20회 초과 → 429 `RATE_LIMITED`).

프로세스 메모리의 고정 길이 슬라이딩 창이다. 시각은 요청의 업무 시각(Clock)을 받아 테스트에서 옮길 수 있다.
판단(F-04): API 프로세스가 여러 개면 프로세스마다 따로 센다(MVP는 단일 API 프로세스 가정, architecture §1).
여러 인스턴스에서 합산이 필요해지면 저장소를 DB로 옮긴다 — 계정 잠금(연속 실패)은 DB에 있어 영향이 없다.
"""

from __future__ import annotations

import math
import threading
from collections import deque
from datetime import datetime, timedelta

_MAX_TRACKED_KEYS = 10_000


class LoginRateLimiter:
    def __init__(self, *, max_attempts: int, window: timedelta) -> None:
        self.max_attempts = max_attempts
        self.window = window
        self._hits: dict[str, deque[datetime]] = {}
        self._lock = threading.Lock()

    def hit(self, key: str, now: datetime) -> int | None:
        """시도 1회를 센다. 허용이면 None, 초과면 다시 시도할 수 있을 때까지의 초(`Retry-After`)."""
        with self._lock:
            hits = self._hits.setdefault(key, deque())
            cutoff = now - self.window
            while hits and hits[0] <= cutoff:
                hits.popleft()
            if len(hits) >= self.max_attempts:
                wait = (hits[0] + self.window - now).total_seconds()
                return max(1, math.ceil(wait))
            hits.append(now)
            if len(self._hits) > _MAX_TRACKED_KEYS:
                self._prune(cutoff)
            return None

    def _prune(self, cutoff: datetime) -> None:
        for key in [k for k, v in self._hits.items() if not v or v[-1] <= cutoff]:
            del self._hits[key]
