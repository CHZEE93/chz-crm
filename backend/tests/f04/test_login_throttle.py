"""로그인 실패 제한 — 계정 존재 노출 방지 (Architect 검수 반영) + 로그인 자기 출처 확인.

실패 횟수·잠금은 정규화 이메일의 HMAC 키(`login_throttle`) 기준이다. 없는 계정도 같은 규칙으로 잠기고,
있는 계정과 없는 계정의 응답은 상태 코드·본문·헤더(추적 ID 제외)가 모든 단계에서 같다.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import Engine, text

from chz_crm.modules.iam.application.auth_service import LoginThrottleKeyMissing
from chz_crm.modules.iam.infrastructure import passwords
from chz_crm.shared.model import new_id
from tests.f04.conftest import (
    LOGIN,
    PASSWORD,
    Account,
    AuthApp,
    AuthAppFactory,
    login,
    throttle_key,
    throttle_row,
)


def _unknown() -> str:
    """테스트마다 새 (없는) 이메일 — 같은 세션 DB의 다른 테스트 실패 기록과 섞이지 않게."""
    return f"nobody-{new_id()}@f04.test"


VOLATILE_HEADERS = {"x-trace-id"}


def _attempt(client: Any, email: str, password: str) -> Any:
    return client.post(LOGIN, json={"email": email, "password": password})


def _shape(res: Any) -> tuple[int, dict[str, Any], dict[str, str]]:
    body = dict(res.json())
    body.pop("traceId")
    headers = {k.lower(): v for k, v in res.headers.items() if k.lower() not in VOLATILE_HEADERS}
    return res.status_code, body, headers


def test_unknown_and_existing_accounts_get_identical_responses_at_every_step(
    auth: AuthApp, account: Account
) -> None:
    """1~20번째 실패(401), 21번째(429·Retry-After), 1분 뒤 첫 실패(401)까지 단계마다 같은 응답."""
    UNKNOWN = _unknown()
    for i in range(20):
        known = _attempt(auth.client, account.email, f"bad-{i}")
        unknown = _attempt(auth.client, UNKNOWN, f"bad-{i}")
        assert _shape(known) == _shape(unknown), i
        assert known.status_code == 401
    known = _attempt(auth.client, account.email, PASSWORD)  # 맞는 비밀번호도 잠금
    unknown = _attempt(auth.client, UNKNOWN, PASSWORD)
    assert _shape(known) == _shape(unknown)
    assert known.status_code == 429 and known.json()["code"] == "ACCOUNT_LOCKED"
    assert known.headers["retry-after"] == unknown.headers["retry-after"] == "60"

    auth.clock.advance(timedelta(minutes=1))  # 해제
    known = _attempt(auth.client, account.email, "bad-after")
    unknown = _attempt(auth.client, UNKNOWN, "bad-after")
    assert _shape(known) == _shape(unknown) and known.status_code == 401


def test_unknown_account_locks_after_20_and_unlocks_after_one_minute(
    auth: AuthApp, admin_engine: Engine
) -> None:
    UNKNOWN = _unknown()
    for i in range(19):
        assert _attempt(auth.client, UNKNOWN, f"bad-{i}").status_code == 401
    assert throttle_row(admin_engine, UNKNOWN)["failed_count"] == 19
    assert _attempt(auth.client, UNKNOWN, "bad-19").status_code == 401  # 20번째 → 잠금
    assert throttle_row(admin_engine, UNKNOWN)["locked_until"] is not None
    locked = _attempt(auth.client, UNKNOWN, "x")
    assert locked.status_code == 429 and locked.headers["retry-after"] == "60"
    auth.clock.advance(timedelta(seconds=59))
    assert _attempt(auth.client, UNKNOWN, "x").headers["retry-after"] == "1"
    auth.clock.advance(timedelta(seconds=1))
    assert _attempt(auth.client, UNKNOWN, "x").status_code == 401  # 해제 뒤 첫 실패
    row = throttle_row(admin_engine, UNKNOWN)
    assert row["failed_count"] == 1 and row["locked_until"] is None


def test_email_variants_share_one_key(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    variants = [
        account.email,
        account.email.upper(),
        f"  {account.email}  ",
        f"\t{account.email.title()} ",
    ]
    for i, email in enumerate(variants * 5):  # 20회
        assert _attempt(auth.client, email, f"bad-{i}").status_code == 401
    assert throttle_row(admin_engine, account.email)["locked_until"] is not None
    assert _attempt(auth.client, f" {account.email.upper()}", PASSWORD).status_code == 429
    with admin_engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM login_throttle")).scalar_one() >= 1
        keys = conn.execute(text("SELECT key_hash FROM login_throttle")).scalars().all()
    assert throttle_key(account.email) in keys


def test_throttle_table_stores_no_email(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    UNKNOWN = _unknown()
    _attempt(auth.client, account.email, "bad")
    _attempt(auth.client, UNKNOWN, "bad")
    with admin_engine.connect() as conn:
        columns = [
            r[0]
            for r in conn.execute(
                text(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_name = 'login_throttle' ORDER BY ordinal_position"
                )
            )
        ]
        dump = " ".join(
            str(v) for row in conn.execute(text("SELECT * FROM login_throttle")).all() for v in row
        )
    assert columns == ["key_hash", "failed_count", "locked_until", "updated_at"]
    for email in (account.email, UNKNOWN):
        assert email not in dump and email.split("@")[0] not in dump
    assert throttle_key(UNKNOWN) in dump  # HMAC 키만
    assert len(throttle_key(UNKNOWN)) == 64


def test_unknown_account_path_runs_argon2_verify(
    auth: AuthApp, monkeypatch: pytest.MonkeyPatch
) -> None:
    UNKNOWN = _unknown()
    calls: list[str] = []
    real = passwords._HASHER

    class Spy:
        def verify(self, hash_: str, password: str) -> bool:
            calls.append(hash_)
            return real.verify(hash_, password)

        def __getattr__(self, name: str) -> Any:
            return getattr(real, name)

    monkeypatch.setattr(passwords, "_HASHER", Spy())
    assert _attempt(auth.client, UNKNOWN, "whatever").status_code == 401
    assert len(calls) == 1
    # 더미 해시는 실제 해시와 같은 파라미터(Argon2id, m·t·p)
    dummy_params = calls[0].split("$")[1:4]
    real_params = passwords.hash_password("anything-else").split("$")[1:4]
    assert dummy_params == real_params and dummy_params[0] == "argon2id"


def test_success_deletes_throttle_row_and_expired_locks_are_purged(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    UNKNOWN = _unknown()
    _attempt(auth.client, account.email, "bad")
    assert throttle_row(admin_engine, account.email)["failed_count"] == 1
    assert login(auth.client, account).status_code == 200
    with admin_engine.connect() as conn:  # 성공 = 그 키 행 삭제
        assert (
            conn.execute(
                text("SELECT count(*) FROM login_throttle WHERE key_hash = :k"),
                {"k": throttle_key(account.email)},
            ).scalar_one()
            == 0
        )
    # 잠긴 뒤 다시 오지 않는 이메일의 행은 잠금이 끝난 뒤 다른 로그인 시도 때 지워진다
    stale = _unknown()
    for i in range(20):
        _attempt(auth.client, stale, f"bad-{i}")
    assert throttle_row(admin_engine, stale)["locked_until"] is not None
    auth.clock.advance(timedelta(minutes=1))
    _attempt(auth.client, UNKNOWN, "other")
    with admin_engine.connect() as conn:
        assert (
            conn.execute(
                text("SELECT count(*) FROM login_throttle WHERE key_hash = :k"),
                {"k": throttle_key(stale)},
            ).scalar_one()
            == 0
        )


def test_api_refuses_to_start_without_throttle_key(make_auth_app: AuthAppFactory) -> None:
    for value in (None, "too-short"):
        with pytest.raises(LoginThrottleKeyMissing) as exc:
            make_auth_app(login_throttle_key=value)
        if value is not None:
            assert value not in str(exc.value)


def test_throttle_key_is_not_in_responses_or_logs(
    auth: AuthApp, account: Account, caplog: pytest.LogCaptureFixture
) -> None:
    from tests.f04.conftest import TEST_THROTTLE_KEY

    caplog.set_level("DEBUG")
    res = _attempt(auth.client, account.email, "bad")
    assert TEST_THROTTLE_KEY not in res.text and TEST_THROTTLE_KEY not in caplog.text
    assert TEST_THROTTLE_KEY not in repr(auth.app.state.settings)


# ---------------------------------------------------------------- 로그인 자기 출처 확인 (Origin → Referer)


def _bare(auth: AuthApp, **headers: str) -> Any:
    client = auth.new_client()
    client.headers.pop("Origin", None)
    return client.post(LOGIN, json={"email": _unknown(), "password": "x"}, headers=headers)


def test_login_origin_check(auth: AuthApp, account: Account) -> None:
    assert _bare(auth, Origin="https://testserver").status_code == 401  # 자기 출처 → 검증 진행
    assert _bare(auth, Referer="https://testserver/login?next=/").status_code == 401
    for headers in (
        {},  # 둘 다 없음 → 거부(근거 문서 없음, 보수적)
        {"Origin": "https://evil.example"},
        {"Origin": "null"},
        {"Origin": "http://testserver"},  # scheme 다름
        {"Referer": "https://evil.example/login"},
        {"Origin": "https://evil.example", "Referer": "https://testserver/"},  # Origin 우선
    ):
        res = _bare(auth, **headers)
        assert res.status_code == 403 and res.json()["code"] == "CSRF_FAILED", headers


def test_login_origin_allowlist_is_a_setting(
    make_auth_app: AuthAppFactory, account: Account
) -> None:
    app = make_auth_app(auth_allowed_origins=["https://crm.example.com"])
    client = app.new_client()
    ok = client.post(
        LOGIN,
        json={"email": account.email, "password": PASSWORD},
        headers={"Origin": "https://crm.example.com"},
    )
    assert ok.status_code == 200
    same_host = client.post(  # 목록이 있으면 요청 자신의 출처도 목록에 있어야 한다
        LOGIN, json={"email": account.email, "password": PASSWORD}
    )
    assert same_host.status_code == 403


def _count_rows(admin_engine: Engine, *emails: str) -> int:
    with admin_engine.connect() as conn:
        return int(
            conn.execute(
                text("SELECT count(*) FROM login_throttle WHERE key_hash = ANY(:k)"),
                {"k": [throttle_key(e) for e in emails]},
            ).scalar_one()
        )


def _throttle_dump(admin_engine: Engine, auth: AuthApp) -> dict[str, Any]:
    """실패 진단: 앱 Clock, DB 시각, `login_throttle` 전 행(키 앞 12자·횟수·잠금·updated_at), 통계(계획을 바꾼다)."""
    with admin_engine.connect() as conn:
        db_now = conn.execute(text("SELECT clock_timestamp()")).scalar_one()
        rows = conn.execute(
            text(
                "SELECT left(key_hash, 12), failed_count, locked_until, updated_at "
                "FROM login_throttle ORDER BY updated_at"
            )
        ).all()
        stats = conn.execute(
            text(
                "SELECT c.reltuples, s.last_analyze, s.last_autoanalyze FROM pg_class c "
                "JOIN pg_stat_user_tables s ON s.relid = c.oid WHERE c.relname = 'login_throttle'"
            )
        ).one()
    return {
        "clock": auth.clock.now(),
        "db_now": db_now,
        "rows": [tuple(r) for r in rows],
        "stats": tuple(stats),
    }


def _clear_throttle_rows(admin_engine: Engine) -> None:
    """정리는 테이블 전체에서 대상을 고른다(순서 없음). 이 테스트가 보는 행이 자기 것뿐이어야 건수가 결정적이다."""
    with admin_engine.begin() as conn:
        conn.execute(text("DELETE FROM login_throttle"))


def test_stale_partial_failure_rows_are_purged_after_24h(
    auth: AuthApp, admin_engine: Engine
) -> None:
    _clear_throttle_rows(admin_engine)
    old, fresh, locked = _unknown(), _unknown(), _unknown()
    _attempt(auth.client, old, "bad")
    for i in range(20):
        _attempt(auth.client, locked, f"bad-{i}")
    auth.clock.advance(timedelta(hours=23))
    _attempt(auth.client, fresh, "bad")
    # old: 24시간 1분 전 실패, fresh: 1시간 1분 전
    auth.clock.advance(timedelta(hours=1, minutes=1))
    _attempt(auth.client, _unknown(), "other")
    assert _count_rows(admin_engine, old) == 0  # (1) 24시간 지난 부분 실패 행 삭제
    assert throttle_row(admin_engine, fresh)["failed_count"] == 1  # (2) 24시간 이내는 남는다
    _attempt(auth.client, fresh, "bad")
    assert throttle_row(admin_engine, fresh)["failed_count"] == 2  # 횟수가 이어진다


def test_locked_rows_survive_while_locked_even_if_old(
    make_auth_app: AuthAppFactory, admin_engine: Engine
) -> None:
    auth = make_auth_app(login_lock_seconds=3 * 24 * 3600)
    locked = _unknown()
    for i in range(20):
        _attempt(auth.client, locked, f"bad-{i}")
    auth.clock.advance(timedelta(hours=25))
    _attempt(auth.client, _unknown(), "other")
    assert throttle_row(admin_engine, locked)["locked_until"] is not None  # (3)
    assert _count_rows(admin_engine, locked) == 1


def test_stale_purge_is_bounded_by_batch_size(
    make_auth_app: AuthAppFactory, admin_engine: Engine
) -> None:
    _clear_throttle_rows(admin_engine)
    # 빈 테이블 통계(자동 ANALYZE가 비운 직후에 돈 상태)를 일부러 만든다. 이때 한 문장 DELETE … IN (SELECT …
    # LIMIT n FOR UPDATE SKIP LOCKED)은 Nested Loop Semi Join으로 계획되어 대상 전부를 지웠다(FIX-flaky:
    # 전체 실행에서 간헐 `0 == 3`). 통계와 무관하게 상한이 지켜지는지 매번 이 조건에서 본다.
    with admin_engine.connect() as conn:
        conn.execute(text("ANALYZE login_throttle"))
    auth = make_auth_app(login_throttle_purge_batch=2)
    emails = [_unknown() for _ in range(5)]
    statuses = [_attempt(auth.client, e, "bad").status_code for e in emails]
    before = _throttle_dump(admin_engine, auth)
    auth.clock.advance(timedelta(hours=25))
    statuses.append(_attempt(auth.client, _unknown(), "other").status_code)
    assert _count_rows(admin_engine, *emails) == 3, (  # (4) 한 번에 2건만
        statuses,
        [throttle_key(e)[:12] for e in emails],
        before,
        _throttle_dump(admin_engine, auth),
    )
