"""Task 기한·지연·구간 규칙 (data-model §3.2 "Task", functional-requirements 인수 기준 C, rules §6).

- 날짜만 입력하면 그날 기업 시간대 **다음 날 00:00**이 `due_at`(지연 시작 시각). 시각을 입력하면 그 시각.
- 지연은 저장하지 않는다: `status = 'OPEN' AND now >= due_at` (now = 앱이 주입한 업무 시각 — SQL `now()` 금지).
- 기한 구간(열린 Task만): 기한이 지났으면 `OVERDUE`, 아니면 **기한 시각 직전의 기업 시간대 날짜**로 오늘 = `TODAY`,
  이번 주(월~일) 남은 날 = `THIS_WEEK`, 그 뒤 = `LATER`. 날짜만 입력한 Task의 기한 날짜와 시각 입력의 날짜가 같은
  규칙이다
  (자정 정각 기한은 그 전날의 마감). 구간 경계는 모두 UTC 순간이라 SQL 필터(`due_at`의 구간)와 같은 결과를 낸다.
- 상태 `OPEN → DONE | CANCELLED`(종결). 종결 Task는 수정·재배정·재종결할 수 없다.
"""

from __future__ import annotations

import enum
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

OPEN = "OPEN"
DONE = "DONE"
CANCELLED = "CANCELLED"

_EPSILON = timedelta(microseconds=1)


class DueBucket(enum.StrEnum):
    OVERDUE = "OVERDUE"
    TODAY = "TODAY"
    THIS_WEEK = "THIS_WEEK"
    LATER = "LATER"


def due_at_from_date(day: date, tz: ZoneInfo) -> datetime:
    """날짜만 입력: 그날의 기업 시간대 다음 날 00:00(UTC로 변환)."""
    return datetime.combine(day + timedelta(days=1), time(0, 0), tzinfo=tz).astimezone(UTC)


def due_date_of(due_at: datetime, tz: ZoneInfo) -> date:
    """`due_at` 직전의 기업 시간대 날짜. 날짜만 입력한 Task는 입력한 날짜."""
    return (due_at.astimezone(tz) - _EPSILON).date()


def is_overdue(status: str, due_at: datetime, now: datetime) -> bool:
    return status == OPEN and now >= due_at


@dataclass(frozen=True)
class DueBounds:
    """구간 경계(UTC 순간). 열린 Task 기준: `due_at <= now` 지연, `now < due_at <= end_of_today` 오늘,
    `end_of_today < due_at <= end_of_week` 이번 주, 그 뒤 나중."""

    now: datetime
    end_of_today: datetime
    end_of_week: datetime
    tz: ZoneInfo

    def bucket(self, due_at: datetime) -> DueBucket:
        if due_at <= self.now:
            return DueBucket.OVERDUE
        if due_at <= self.end_of_today:
            return DueBucket.TODAY
        if due_at <= self.end_of_week:
            return DueBucket.THIS_WEEK
        return DueBucket.LATER


def due_bounds(now: datetime, tz: ZoneInfo) -> DueBounds:
    local_today = now.astimezone(tz).date()
    end_of_today = datetime.combine(local_today + timedelta(days=1), time(0, 0), tzinfo=tz)
    # 이번 주 = 월요일 시작. 다음 월요일 00:00이 이번 주의 끝
    days_to_monday = 7 - local_today.weekday()
    end_of_week = datetime.combine(
        local_today + timedelta(days=days_to_monday), time(0, 0), tzinfo=tz
    )
    return DueBounds(
        now=now,
        end_of_today=end_of_today.astimezone(UTC),
        end_of_week=end_of_week.astimezone(UTC),
        tz=tz,
    )


def is_closed(status: str) -> bool:
    return status in (DONE, CANCELLED)
