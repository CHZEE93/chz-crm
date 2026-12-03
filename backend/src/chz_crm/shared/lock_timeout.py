"""구간 한정 `lock_timeout` (rules §7 T-3, backend-risk-review §10.5 M-3, 기술 사실 PG-6).

```python
with lock_timeout_window(session, 5000):   # 이 구간의 잠금 대기만 5초 상한
    session.add(record); session.flush()
# 구간이 끝나면 이전 값(기본 0 = 무제한)으로 되돌린다 → 이후 상위 행 잠금 대기(rules §3)에는 적용되지 않는다
```

- `set_config('lock_timeout', …, true)` = `SET LOCAL`: 현재 트랜잭션에만 적용된다.
- **트랜잭션 전체에 걸지 않는다**(M-3): 업무 행 잠금(`FOR UPDATE`/`FOR SHARE`) 대기까지 끊긴다.
- 구간 안에서 상한을 넘기면 `55P03`(lock_not_available)이 나고 **트랜잭션 전체가 중단**된다(이후 문장 `25P02`).
  그래서 예외가 나면 값을 되돌리지 않고(되돌리는 문장도 실패한다) 그대로 올린다 — 호출자는 업무 트랜잭션을
  롤백해야 한다. 같은 트랜잭션에서 계속해야 하면 구간을 SAVEPOINT 안에 둔다.
- 구간에 들어가기 전에 세션의 대기 중 변경을 먼저 flush한다. 구간 안의 flush만 상한을 받는다.

직접 SQL이므로 `raw_sql_check` 허용 목록에 근거와 함께 올라 있다.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

LOCK_NOT_AVAILABLE = "55P03"


@contextmanager
def lock_timeout_window(session: Session, timeout_ms: int) -> Iterator[None]:
    if timeout_ms <= 0:
        raise ValueError("lock_timeout 구간 상한은 양수(ms)여야 한다")
    session.flush()  # 구간 밖 변경이 구간 안에서 나가지 않게
    with session.no_autoflush:
        previous = session.execute(text("SELECT current_setting('lock_timeout')")).scalar_one()
        session.execute(
            text("SELECT set_config('lock_timeout', :value, true)"), {"value": f"{timeout_ms}ms"}
        )
    yield
    with session.no_autoflush:
        session.execute(
            text("SELECT set_config('lock_timeout', :value, true)"), {"value": str(previous)}
        )


def current_lock_timeout(session: Session) -> str:
    """현재 트랜잭션의 `lock_timeout` (검증·로그용)."""
    with session.no_autoflush:
        return str(session.execute(text("SELECT current_setting('lock_timeout')")).scalar_one())


def is_lock_timeout(exc: BaseException) -> bool:
    """`lock_timeout` 초과(55P03)인지."""
    return isinstance(exc, DBAPIError) and _sqlstate(exc) == LOCK_NOT_AVAILABLE


def _sqlstate(exc: DBAPIError) -> str | None:
    orig = exc.orig
    return getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)
