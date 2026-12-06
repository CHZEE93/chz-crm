"""로그인 실패 제한 행의 생성·잠금 경합 — 같은 계정의 동시 로그인이 500(`NoResultFound`)을 내던 결함.

`lock_throttle`이 `INSERT … ON CONFLICT DO NOTHING` 뒤 별도 문장 `SELECT … FOR UPDATE … .one()`으로 쓰이던 때,
이미 커밋돼 있던 행(충돌해서 아무것도 안 넣음)을 다른 트랜잭션이 잠가 둔 채 지우면(성공 로그인의 초기화 = 행 삭제,
`purge_expired_locks`) 기다리던 쪽의 SELECT가 행 없음으로 끝나 `NoResultFound`가 났다.

- 결정적 재현: 한 트랜잭션이 행을 잠근 채 두고, 다른 트랜잭션이 잠금에서 기다리는 것을 확인한 뒤 지운다.
- 스트레스: 독립 커넥션(스레드 + 배리어)으로 같은 계정에 동시 로그인(성공·실패 · 행이 있을 때·없을 때)을 반복.
- 카운트: 동시 실패 N건 → `failed_count` 정확히 N (유실 없음).
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from chz_crm.modules.iam.infrastructure import identity_repository as repo
from chz_crm.shared.model import new_id
from tests.conftest import T0
from tests.f04.conftest import (
    LOGIN,
    PASSWORD,
    SAME_ORIGIN,
    Account,
    AuthApp,
    AuthAppFactory,
    create_account,
    throttle_key,
    throttle_row,
)

WIDE_POOLS = {
    "db_pool_size": 5,
    "db_aux_pool_size": 5,
    "db_aux_pool_timeout_seconds": 30.0,
}
LONG_WAIT = 30


def _seed_row(admin_engine: Engine, key: str, *, failed: int = 1, locked: bool = False) -> None:
    locked_until = T0 - timedelta(seconds=5) if locked else None
    with admin_engine.connect() as conn:
        conn.execute(text("DELETE FROM login_throttle WHERE key_hash = :k"), {"k": key})
        conn.execute(
            text(
                "INSERT INTO login_throttle (key_hash, failed_count, locked_until, updated_at) "
                "VALUES (:k, :f, :l, :t)"
            ),
            {"k": key, "f": failed, "l": locked_until, "t": T0},
        )


def _wait_blocked_on_throttle(admin_engine: Engine) -> None:
    """`login_throttle` 행 잠금을 기다리는 세션이 생길 때까지."""
    sql = text(
        "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' "
        "AND query ILIKE '%login_throttle%'"
    )
    deadline = threading.Event()
    for _ in range(LONG_WAIT * 50):
        with admin_engine.connect() as conn:
            if conn.execute(sql).scalar_one() > 0:
                return
        if deadline.wait(0.02):
            break
    raise AssertionError("잠금 대기 세션이 나타나지 않았다")


def _purge_own_row(session: Session, key: str) -> None:
    """잠근 행을 정리 대상으로 지우는 쪽(다른 키의 시도가 하는 일)을 한 트랜잭션에서 흉내 낸다."""
    assert repo.purge_expired_locks(session, now=T0, keep="some-other-key") >= 1


@pytest.mark.parametrize(
    "deleter",
    [
        pytest.param(lambda s, k: repo.delete_throttle(s, k), id="success-reset"),
        pytest.param(_purge_own_row, id="purge-expired"),
    ],
)
def test_lock_waiter_survives_row_deleted_by_lock_holder(
    auth: AuthApp,
    admin_engine: Engine,
    deleter: Callable[[Session, str], None],
) -> None:
    """A가 행을 잠근 채 지우고 커밋하는 동안 B가 같은 키로 `lock_throttle`: B는 새 행을 얻는다(예외 없음)."""
    key = throttle_key(f"race-{new_id()}@f04.test")
    _seed_row(admin_engine, key, locked=True)  # 잠금이 끝난 행: 정리 대상이기도 하다
    holding = threading.Event()
    release = threading.Event()

    def holder(session: Session) -> None:
        repo.lock_throttle(session, key, T0)
        holding.set()
        assert release.wait(LONG_WAIT)
        deleter(session, key)

    def waiter(session: Session) -> int:
        return repo.lock_throttle(session, key, T0).failed_count

    with ThreadPoolExecutor(max_workers=2) as pool:
        a = pool.submit(
            lambda: auth.database.unit_of_work(now=T0, tenant=None, aux=True).run(holder)
        )
        assert holding.wait(LONG_WAIT)
        b = pool.submit(
            lambda: auth.database.unit_of_work(now=T0, tenant=None, aux=True).run(waiter)
        )
        _wait_blocked_on_throttle(admin_engine)
        release.set()
        a.result(LONG_WAIT)
        assert b.result(LONG_WAIT) == 0  # 지워진 뒤 새 행(횟수 0)


def _client(auth: AuthApp) -> TestClient:
    return TestClient(
        auth.app, base_url="https://testserver", headers=SAME_ORIGIN, raise_server_exceptions=False
    )


def _concurrent(auth: AuthApp, n: int, attempts: list[tuple[str, str]]) -> list[int]:
    """`n`개 스레드(각자 클라이언트)가 배리어에서 동시에 한 번씩 POST. 상태 코드 목록."""
    barrier = threading.Barrier(len(attempts))
    clients = [_client(auth) for _ in attempts]

    def go(i: int) -> int:
        email, pw = attempts[i]
        barrier.wait(LONG_WAIT)
        return int(clients[i].post(LOGIN, json={"email": email, "password": pw}).status_code)

    try:
        with ThreadPoolExecutor(max_workers=len(attempts)) as pool:
            return list(pool.map(go, range(len(attempts))))
    finally:
        for c in clients:
            c.close()


ROUNDS = 12


@pytest.mark.parametrize("row_exists", [False, True], ids=["no-row", "row-exists"])
@pytest.mark.parametrize("outcome", ["success", "failure", "mixed"])
def test_concurrent_logins_same_account_never_500(
    make_auth_app: AuthAppFactory,
    owner_engine: Engine,
    admin_engine: Engine,
    outcome: str,
    row_exists: bool,
) -> None:
    auth = make_auth_app(**WIDE_POOLS)
    for _ in range(ROUNDS):
        acct: Account = create_account(owner_engine)
        if row_exists:
            _seed_row(admin_engine, throttle_key(acct.email), failed=1)
        pws = {
            "success": [PASSWORD, PASSWORD],
            "failure": ["bad-1", "bad-2"],
            "mixed": [PASSWORD, "bad-1"],
        }[outcome]
        codes = _concurrent(auth, 2, [(acct.email, pw) for pw in pws])
        expected = [200 if pw == PASSWORD else 401 for pw in pws]
        assert codes == expected, (outcome, row_exists, codes)


def test_concurrent_failures_are_all_counted(
    make_auth_app: AuthAppFactory, admin_engine: Engine
) -> None:
    """동시 실패 N건 → 횟수 정확히 N, 한도(20) 안에서는 전부 401."""
    n = 5
    auth = make_auth_app(**WIDE_POOLS)
    for _ in range(ROUNDS):
        email = f"count-{new_id()}@f04.test"
        codes = _concurrent(auth, n, [(email, f"bad-{i}") for i in range(n)])
        assert codes == [401] * n
        assert throttle_row(admin_engine, email)["failed_count"] == n


def test_concurrent_failures_never_pass_the_limit(
    make_auth_app: AuthAppFactory, admin_engine: Engine
) -> None:
    """20회 한도: 19회 쌓인 상태에서 동시 실패 4건 → 정확히 1건만 401(20번째·잠금), 나머지는 429."""
    auth = make_auth_app(**WIDE_POOLS)
    for _ in range(ROUNDS):
        email = f"limit-{new_id()}@f04.test"
        _seed_row(admin_engine, throttle_key(email), failed=19)
        codes = sorted(_concurrent(auth, 4, [(email, f"bad-{i}") for i in range(4)]))
        assert codes == [401, 429, 429, 429], codes
        assert throttle_row(admin_engine, email)["locked_until"] is not None


def test_concurrent_logins_with_background_purge_never_500(
    make_auth_app: AuthAppFactory, owner_engine: Engine, admin_engine: Engine
) -> None:
    """정리 작업(다른 키의 시도마다 `purge_expired_locks`)이 이 계정의 만료 행을 지우는 사이의 동시 로그인."""
    auth = make_auth_app(**WIDE_POOLS)
    other = create_account(owner_engine)
    for _ in range(ROUNDS):
        acct = create_account(owner_engine)
        # 잠금 만료 행 = 정리 대상
        _seed_row(admin_engine, throttle_key(acct.email), failed=3, locked=True)
        codes = _concurrent(
            auth,
            3,
            [(acct.email, PASSWORD), (other.email, "bad"), (acct.email, "bad")],
        )
        assert codes[1] == 401 and codes[0] in (200, 401) and codes[2] == 401, codes
