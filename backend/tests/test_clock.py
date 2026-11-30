"""인수 조건 5(앞): 업무 시각은 앱 Clock에서 요청당 1회 얻고, 테스트에서 고정·이동할 수 있다."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from chz_crm.main import create_app
from chz_crm.shared.clock import Clock, FrozenClock, SystemClock
from chz_crm.shared.request_context import BusinessNow, get_business_now
from tests.conftest import T0


class CountingClock:
    def __init__(self, inner: Clock) -> None:
        self.inner = inner
        self.calls = 0

    def now(self) -> datetime:
        self.calls += 1
        return self.inner.now()


def test_frozen_clock_fixed_and_movable() -> None:
    c = FrozenClock(T0)
    assert c.now() == T0 and c.now() == T0
    assert c.advance(timedelta(minutes=30)) == T0 + timedelta(minutes=30)
    c.set(datetime(2027, 1, 1, 9, 0, tzinfo=timezone(timedelta(hours=9))))
    assert c.now() == datetime(2027, 1, 1, 0, 0, tzinfo=UTC)
    assert c.now().tzinfo == UTC


def test_clock_rejects_naive_datetime() -> None:
    with pytest.raises(ValueError):
        FrozenClock(datetime(2026, 1, 1))


def test_system_clock_is_utc_aware() -> None:
    assert SystemClock().now().tzinfo == UTC


def test_business_now_taken_once_per_request_and_bound_to_sql(settings, database) -> None:  # type: ignore[no-untyped-def]
    frozen = FrozenClock(T0)
    counting = CountingClock(frozen)
    app: FastAPI = create_app(settings, clock=counting, database=database, configure_logs=False)

    def other_dep(now: datetime = Depends(get_business_now)) -> datetime:
        return now

    @app.get("/test/now")
    def read_now(now: BusinessNow, again: datetime = Depends(other_dep)) -> dict[str, str]:
        # 업무 시각은 SQL now()가 아니라 바인드 파라미터로 넘긴다
        with database.engine.connect() as conn:
            db_value = conn.execute(
                text("SELECT CAST(:now AS timestamptz)"), {"now": now}
            ).scalar_one()
        return {"now": now.isoformat(), "again": again.isoformat(), "db": db_value.isoformat()}

    with TestClient(app) as c:
        r1 = c.get("/test/now").json()
        assert counting.calls == 1  # 요청당 1회
        frozen.advance(timedelta(days=1, hours=2))  # 시각 이동
        r2 = c.get("/test/now").json()
        assert counting.calls == 2

    assert r1["now"] == r1["again"] == T0.isoformat()
    assert datetime.fromisoformat(r1["db"]) == T0
    assert datetime.fromisoformat(r2["now"]) == T0 + timedelta(days=1, hours=2)
