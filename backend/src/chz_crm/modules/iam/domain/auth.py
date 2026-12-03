"""인증 규칙 (ADR-012, owner-decisions §6). HTTP·DB를 모르는 순수 규칙.

- 세션: 유휴 만료(마지막 활동 + 유휴 시간)와 절대 만료(발급 + 절대 시간) 중 **먼저 닿는 쪽**.
  판정은 `now >= 만료 시각`(rules §6 경계 규칙과 같은 꼴).
- 로그인 실패 제한: 같은 계정 연속 `max_failures`회 실패 → `lock_duration` 잠금. 잠금 중에는 맞는 비밀번호도
  거부하고 횟수를 더하지 않는다. 잠금이 끝난 뒤 첫 시도에서 횟수를 0으로 되돌린다(해제). 성공하면 0.
"""

from __future__ import annotations

import enum
from dataclasses import dataclass
from datetime import datetime, timedelta


@dataclass(frozen=True)
class SessionPolicy:
    idle_timeout: timedelta
    absolute_timeout: timedelta

    def idle_expiry(self, now: datetime) -> datetime:
        return now + self.idle_timeout

    def absolute_expiry(self, issued_at: datetime) -> datetime:
        return issued_at + self.absolute_timeout


class SessionState(enum.StrEnum):
    VALID = "VALID"
    REVOKED = "REVOKED"
    IDLE_EXPIRED = "IDLE_EXPIRED"
    ABSOLUTE_EXPIRED = "ABSOLUTE_EXPIRED"


def session_state(
    *,
    now: datetime,
    revoked_at: datetime | None,
    idle_expires_at: datetime,
    absolute_expires_at: datetime,
) -> SessionState:
    if revoked_at is not None:
        return SessionState.REVOKED
    if now >= absolute_expires_at:
        return SessionState.ABSOLUTE_EXPIRED
    if now >= idle_expires_at:
        return SessionState.IDLE_EXPIRED
    return SessionState.VALID


@dataclass(frozen=True)
class LockoutPolicy:
    max_failures: int
    lock_duration: timedelta


@dataclass(frozen=True)
class LockoutState:
    failed_count: int
    locked_until: datetime | None

    def is_locked(self, now: datetime) -> bool:
        return self.locked_until is not None and now < self.locked_until

    def lock_expired(self, now: datetime) -> bool:
        """잠금이 걸려 있었고 지금 끝났다(해제 대상)."""
        return self.locked_until is not None and now >= self.locked_until


def after_failure(state: LockoutState, policy: LockoutPolicy, now: datetime) -> LockoutState:
    """잠기지 않은 상태에서 비밀번호가 틀렸을 때의 다음 상태. 횟수가 상한에 닿으면 잠근다."""
    count = state.failed_count + 1
    if count >= policy.max_failures:
        return LockoutState(failed_count=count, locked_until=now + policy.lock_duration)
    return LockoutState(failed_count=count, locked_until=None)


CLEARED = LockoutState(failed_count=0, locked_until=None)


def normalize_email(email: str) -> str:
    """로그인 ID 정규화: 앞뒤 공백 제거 + 소문자. 저장·조회가 같은 함수를 쓴다."""
    return email.strip().lower()


#: 마스킹 표시에 남기는 로컬부 앞 글자 수 (Architect 2026-12-01, F-06b)
MASK_VISIBLE_CHARS = 2
MASK = "***"


def _visible(local: str) -> str:
    """2자 이하면 앞 1자만, 3자 이상이면 앞 2자(원문이 통째로 드러나지 않게)."""
    return local[:1] if len(local) <= MASK_VISIBLE_CHARS else local[:MASK_VISIBLE_CHARS]


def mask_email(normalized_email: str) -> str:
    """보안 이벤트용 마스킹 표시: 로컬부 앞 2자(2자 이하면 앞 1자) + `***` + `@도메인` (F-06b).

    로컬부가 2자 이하면 앞 1자만 남긴다(`ab@x.io` → `a***@x.io`, `a@x.io` → `a***@x.io`, `@x.io` → `***@x.io`).
    `***`는 길이와 무관하게 고정이라 로컬부 길이를 드러내지 않는다. `@`가 없는 입력(형식 오류 시도)은
    앞 2자 + `***`. 도메인은 마지막 `@` 뒤 전체다. 입력은 정규화된 값(`normalize_email`)이다.
    """
    local, at, domain = normalized_email.rpartition("@")
    if not at:
        return _visible(normalized_email) + MASK
    return f"{_visible(local)}{MASK}@{domain}"
