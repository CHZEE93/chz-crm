"""PostgreSQL 동작 확인 (rules §2·§3·§7·§9 [미확인] 항목)."""

from __future__ import annotations

import secrets
import threading
import time
from collections.abc import Iterator
from typing import Any

import psycopg
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL

from chz_crm.devtools.migrations_check import admin_url

A = "11111111-1111-1111-1111-111111111111"
B = "22222222-2222-2222-2222-222222222222"


def test_pg0_server_version(sessions: Any) -> None:
    s = sessions("PG-0 서버 버전", "s1")
    assert int(s.one("SHOW server_version_num")) >= 180000
    s.one("SELECT version()")


# ------------------------------------------------------------------ current_setting


def test_pg1_current_setting_unset(sessions: Any) -> None:
    s = sessions("PG-1 current_setting: 한 번도 설정하지 않은 세션", "s1")
    err = s.error("SELECT current_setting('app.company_id')")
    assert err.sqlstate == "42704"  # undefined_object: unrecognized configuration parameter
    assert s.one("SELECT current_setting('app.company_id', true)") is None


def test_pg2_set_local_then_reused_connection(sessions: Any, test_db_url: URL) -> None:
    fact = "PG-2 SET LOCAL 이후 같은 커넥션 재사용 (RLS 기준 1·9)"
    s = sessions(fact, "s1")
    s.run("BEGIN")
    s.run(f"SET LOCAL app.company_id = '{A}'")
    assert s.one("SELECT current_setting('app.company_id')") == A
    s.run("COMMIT")
    # 트랜잭션이 끝난 뒤: 오류가 아니라 빈 문자열
    assert s.one("SELECT current_setting('app.company_id')") == ""
    assert s.one("SELECT current_setting('app.company_id', true)") == ""
    err = s.error("SELECT current_setting('app.company_id')::uuid")
    assert err.sqlstate == "22P02"  # invalid_text_representation (uuid 변환 실패)
    assert s.one("SELECT NULLIF(current_setting('app.company_id', true), '')::uuid") is None
    s.note("트랜잭션 밖 SET LOCAL은 경고만 내고 효과가 없다")
    s.run(f"SET LOCAL app.company_id = '{B}'")
    assert any("SET LOCAL can only be used in transaction blocks" in n for n in s.notices)
    assert s.one("SELECT current_setting('app.company_id')") == ""

    s.note(
        "SQLAlchemy QueuePool: 커넥션 반환(reset-on-return = ROLLBACK) 후 같은 DBAPI 커넥션 재사용"
    )
    engine = create_engine(admin_url(test_db_url.database), pool_size=1, max_overflow=0)
    try:
        with engine.connect() as c:
            pid1 = c.execute(text("SELECT pg_backend_pid()")).scalar_one()
            c.execute(text(f"SET LOCAL app.company_id = '{A}'"))
            v_in = c.execute(text("SELECT current_setting('app.company_id')")).scalar_one()
            c.commit()
        with engine.connect() as c:
            pid2 = c.execute(text("SELECT pg_backend_pid()")).scalar_one()
            v_after = c.execute(text("SELECT current_setting('app.company_id')")).scalar_one()
            v_bad = None
            try:
                c.execute(text("SELECT current_setting('app.company_id')::uuid"))
            except Exception as exc:
                v_bad = type(exc.__cause__ or exc).__name__
        s.note(
            f"pid1={pid1} pid2={pid2} same={pid1 == pid2} in_txn={v_in!r} after={v_after!r} "
            f"cast_error={v_bad}"
        )
        assert pid1 == pid2 and v_in == A and v_after == "" and v_bad == "InvalidTextRepresentation"
    finally:
        engine.dispose()


# ------------------------------------------------------------------ RLS


@pytest.fixture
def rls_env(sessions: Any) -> Iterator[dict[str, Any]]:
    suffix = secrets.token_hex(3)
    owner, app, bypass = f"tf_owner_{suffix}", f"tf_app_{suffix}", f"tf_bypass_{suffix}"
    su = sessions("PG-3 RLS 준비", "su")
    for r in (owner, app):
        su.run(f"CREATE ROLE {r} NOLOGIN")
    su.run(f"CREATE ROLE {bypass} NOLOGIN BYPASSRLS")
    su.run(f"CREATE SCHEMA tf_{suffix} AUTHORIZATION {owner}")
    su.run(f"GRANT USAGE ON SCHEMA tf_{suffix} TO {app}, {bypass}")
    su.run(f"SET ROLE {owner}")
    t = f"tf_{suffix}.item"
    su.run(f"CREATE TABLE {t} (company_id uuid NOT NULL, name text NOT NULL)")
    su.run(f"INSERT INTO {t} VALUES ('{A}', 'a1'), ('{B}', 'b1')")
    su.run(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {t} TO {app}, {bypass}")
    su.run(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY")
    su.run(
        f"CREATE POLICY company_isolation ON {t} "
        "USING (company_id = current_setting('app.company_id')::uuid)"
    )
    su.run("RESET ROLE")
    yield {"owner": owner, "app": app, "bypass": bypass, "table": t, "su": su}
    su.run("RESET ROLE")
    su.run(f"DROP SCHEMA tf_{suffix} CASCADE")
    for r in (owner, app, bypass):
        su.run(f"DROP OWNED BY {r}")
        su.run(f"DROP ROLE {r}")


def test_pg3_force_row_level_security(sessions: Any, rls_env: dict[str, Any]) -> None:
    fact = "PG-3 FORCE ROW LEVEL SECURITY · 소유자·슈퍼유저·BYPASSRLS"
    s = sessions(fact, "s1")
    t, owner, app, bypass = rls_env["table"], rls_env["owner"], rls_env["app"], rls_env["bypass"]

    s.note("ENABLE만: 소유자는 정책을 우회(컨텍스트 없이도 전 행, 오류 없음)")
    s.run(f"SET ROLE {owner}")
    assert s.one(f"SELECT count(*) FROM {t}") == 2
    s.run("RESET ROLE")

    s.note("비소유자 런타임 역할: 컨텍스트 없으면 오류, 있으면 자기 기업 행만")
    s.run(f"SET ROLE {app}")
    assert s.error(f"SELECT count(*) FROM {t}").sqlstate == "42704"
    s.run("BEGIN")
    s.run(f"SET LOCAL app.company_id = '{A}'")
    assert s.one(f"SELECT count(*) FROM {t}") == 1
    s.run("COMMIT")
    s.run("RESET ROLE")

    s.note(
        "같은 세션에서 SET LOCAL을 한 번 쓴 뒤에는 미설정 값이 ''이므로 오류 코드가 22P02로 바뀐다(PG-2)"
    )
    s.run(f"SET ROLE {app}")
    assert s.error(f"SELECT count(*) FROM {t}").sqlstate == "22P02"
    s.run("RESET ROLE")

    s.note("FORCE 적용 후: 소유자도 정책 적용 (새 세션 s2)")
    s2 = sessions(fact, "s2")
    s2.run(f"SET ROLE {owner}")
    s2.run(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY")
    assert s2.error(f"SELECT count(*) FROM {t}").sqlstate == "42704"
    s2.run("BEGIN")
    s2.run(f"SET LOCAL app.company_id = '{A}'")
    assert s2.one(f"SELECT count(*) FROM {t}") == 1
    s2.run("COMMIT")
    s2.run("RESET ROLE")

    s.note("슈퍼유저는 FORCE여도 우회, BYPASSRLS 역할도 우회")
    assert s.one("SELECT rolsuper FROM pg_roles WHERE rolname = current_user") is True
    assert s.one(f"SELECT count(*) FROM {t}") == 2
    s.run(f"SET ROLE {bypass}")
    assert s.one(f"SELECT count(*) FROM {t}") == 2
    s.run("RESET ROLE")

    s.note("row_security = off: 정책 영향을 받는 역할은 0행이 아니라 오류")
    s.run(f"SET ROLE {app}")
    s.run("SET row_security = off")
    assert s.error(f"SELECT count(*) FROM {t}").sqlstate == "42501"
    s.run("RESET row_security")
    s.run("RESET ROLE")


def test_pg4_with_check_write_isolation(sessions: Any, rls_env: dict[str, Any]) -> None:
    fact = "PG-4 WITH CHECK · 쓰기 격리 (RLS 기준 6)"
    s = sessions(fact, "s1")
    t, app = rls_env["table"], rls_env["app"]
    s.note("정책은 USING만 지정(WITH CHECK 생략). 기업 A 컨텍스트의 비소유자 역할")
    s.run(f"SET ROLE {app}")

    def in_a(sql: str) -> Any:
        s.run("BEGIN")
        s.run(f"SET LOCAL app.company_id = '{A}'")
        res = s.run(sql)
        s.run("ROLLBACK")
        return res

    r = in_a(f"INSERT INTO {t} VALUES ('{B}', 'x')")
    assert isinstance(r, psycopg.Error) and r.sqlstate == "42501"
    r = in_a(f"UPDATE {t} SET company_id = '{B}' WHERE company_id = '{A}'")
    assert isinstance(r, psycopg.Error) and r.sqlstate == "42501"
    s.note("다른 기업 행 UPDATE·DELETE는 오류가 아니라 0행 처리(보이지 않음)")
    assert in_a(f"UPDATE {t} SET name = 'hacked' WHERE company_id = '{B}'") == []
    assert in_a(f"DELETE FROM {t} WHERE company_id = '{B}'") == []
    s.run("BEGIN")
    s.run(f"SET LOCAL app.company_id = '{A}'")
    s.run(f"UPDATE {t} SET name = 'hacked' WHERE company_id = '{B}'")
    s.run(f"DELETE FROM {t} WHERE company_id = '{B}'")
    s.run("COMMIT")
    s.run("RESET ROLE")
    assert s.one(f"SELECT name FROM {t} WHERE company_id = '{B}'") == "b1"  # 슈퍼유저로 확인


# ------------------------------------------------------------------ 잠금


@pytest.fixture
def lock_table(sessions: Any) -> Iterator[str]:
    su = sessions("PG-5 준비", "su")
    name = f"tf_lock_{secrets.token_hex(3)}"
    su.run(f"CREATE TABLE {name} (id int PRIMARY KEY, v int NOT NULL)")
    su.run(f"INSERT INTO {name} VALUES (1, 0)")
    yield name
    su.run(f"DROP TABLE {name}")


def test_pg5_row_lock_compatibility(sessions: Any, lock_table: str) -> None:
    fact = "PG-5 행 잠금 호환 (FOR SHARE / FOR UPDATE)"
    s1, s2, s3 = (sessions(fact, n) for n in ("s1", "s2", "s3"))
    t = lock_table
    for s in (s1, s2, s3):
        s.run("BEGIN")
    s1.run(f"SELECT id FROM {t} WHERE id = 1 FOR SHARE")
    assert s2.run(f"SELECT id FROM {t} WHERE id = 1 FOR SHARE NOWAIT") == [(1,)]
    assert s3.error(f"SELECT id FROM {t} WHERE id = 1 FOR UPDATE NOWAIT").sqlstate == "55P03"
    s3.run("ROLLBACK")
    s3.run("BEGIN")
    assert s3.error(f"SELECT id FROM {t} WHERE id = 1 FOR NO KEY UPDATE NOWAIT").sqlstate == "55P03"
    s3.run("ROLLBACK")
    s3.run("BEGIN")
    assert s3.run(f"SELECT id FROM {t} WHERE id = 1 FOR KEY SHARE NOWAIT") == [(1,)]
    s3.run("ROLLBACK")
    s3.run("BEGIN")
    s3.run("SET LOCAL lock_timeout = '200ms'")
    assert s3.error(f"UPDATE {t} SET v = v + 1 WHERE id = 1").sqlstate == "55P03"
    for s in (s1, s2, s3):
        s.run("ROLLBACK")


def test_pg5b_share_then_update_deadlocks(sessions: Any, lock_table: str) -> None:
    fact = "PG-5b T-1: 같은 행을 FOR SHARE로 잡은 두 트랜잭션이 둘 다 갱신 → 교착"
    s1, s2 = sessions(fact, "s1"), sessions(fact, "s2")
    t = lock_table
    for s in (s1, s2):
        s.run("BEGIN")
        s.run(f"SELECT id FROM {t} WHERE id = 1 FOR SHARE")
    results: dict[str, Any] = {}

    def upd(s: Any) -> None:
        results[s.name] = s.run(f"UPDATE {t} SET v = v + 1 WHERE id = 1")

    th = threading.Thread(target=upd, args=(s1,))
    th.start()
    time.sleep(0.3)  # s1이 s2의 공유 잠금을 기다리게
    upd(s2)
    th.join(10)
    codes = sorted(r.sqlstate if isinstance(r, psycopg.Error) else "OK" for r in results.values())
    s1.note(f"결과: {codes}")
    assert codes == ["40P01", "OK"]  # 하나는 deadlock_detected
    for s in (s1, s2):
        s.run("ROLLBACK")


def test_pg6_lock_timeout_scope(sessions: Any) -> None:
    fact = "PG-6 lock_timeout 범위 (M-3: 멱등 행 삽입 구간만)"
    s1, s2 = sessions(fact, "s1"), sessions(fact, "s2")
    t = f"tf_idem_{secrets.token_hex(3)}"
    s1.run(f"CREATE TABLE {t} (k text PRIMARY KEY)")
    assert s1.one("SHOW lock_timeout") == "0"

    s1.note("SET LOCAL lock_timeout은 트랜잭션 안에서만, DEFAULT로 되돌릴 수 있다")
    s2.run("BEGIN")
    s2.run("SET LOCAL lock_timeout = '300ms'")
    assert s2.one("SHOW lock_timeout") == "300ms"
    s2.run("SET LOCAL lock_timeout = DEFAULT")
    assert s2.one("SHOW lock_timeout") == "0"
    s2.run("COMMIT")

    s1.note(
        "같은 키 미커밋 INSERT가 있으면 뒤 INSERT는 유일 인덱스에서 대기 → lock_timeout으로 중단"
    )
    s1.run("BEGIN")
    s1.run(f"INSERT INTO {t} VALUES ('key-1')")
    s2.run("BEGIN")
    s2.run("SET LOCAL lock_timeout = '300ms'")
    t0 = time.monotonic()
    err = s2.error(f"INSERT INTO {t} VALUES ('key-1')")
    waited = time.monotonic() - t0
    s2.note(f"대기 {waited:.2f}s")
    assert err.sqlstate == "55P03" and 0.25 < waited < 3
    s2.note("오류 뒤 트랜잭션은 중단 상태 → ROLLBACK 필요")
    assert s2.error("SELECT 1").sqlstate == "25P02"
    s2.run("ROLLBACK")

    s1.note("앞 트랜잭션 커밋 → 대기하던 뒤 INSERT는 유일 제약 위반(23505)")
    s2.run("BEGIN")
    res: dict[str, Any] = {}
    th = threading.Thread(target=lambda: res.update(r=s2.run(f"INSERT INTO {t} VALUES ('key-1')")))
    th.start()
    time.sleep(0.3)
    s1.run("COMMIT")
    th.join(10)
    assert isinstance(res["r"], psycopg.Error) and res["r"].sqlstate == "23505"
    s2.run("ROLLBACK")

    s1.note("앞 트랜잭션 롤백 → 대기하던 뒤 INSERT 성공")
    s1.run("BEGIN")
    s1.run(f"INSERT INTO {t} VALUES ('key-2')")
    s2.run("BEGIN")
    res.clear()
    th = threading.Thread(target=lambda: res.update(r=s2.run(f"INSERT INTO {t} VALUES ('key-2')")))
    th.start()
    time.sleep(0.3)
    s1.run("ROLLBACK")
    th.join(10)
    assert not isinstance(res["r"], psycopg.Error)
    s2.run("COMMIT")
    s1.run(f"DROP TABLE {t}")


# ------------------------------------------------------------------ advisory lock


def test_pg7_advisory_lock_session_lifetime(
    sessions: Any, test_db_url: URL, admin_engine: Any
) -> None:
    fact = "PG-7 세션 수준 advisory lock 수명"
    key = 424242
    s1, s2 = sessions(fact, "s1"), sessions(fact, "s2")
    assert s1.one("SELECT pg_try_advisory_lock(424242)") is True
    assert s2.one("SELECT pg_try_advisory_lock(424242)") is False
    s1.note("트랜잭션 롤백·커밋으로 풀리지 않는다")
    s1.run("BEGIN")
    s1.run("SELECT 1")
    s1.run("ROLLBACK")
    assert s2.one("SELECT pg_try_advisory_lock(424242)") is False
    s1.note("같은 세션에서 두 번 잡으면 두 번 풀어야 한다(재진입 카운트)")
    assert s1.one("SELECT pg_try_advisory_lock(424242)") is True
    assert s1.one("SELECT pg_advisory_unlock(424242)") is True
    assert s2.one("SELECT pg_try_advisory_lock(424242)") is False
    s1.note("세션 종료(pg_terminate_backend)로 풀린다")
    s3 = sessions(fact, "s3")
    assert s3.one("SELECT pg_terminate_backend(%s)", (s1.pid,)) is True
    time.sleep(0.3)
    assert s2.one("SELECT pg_try_advisory_lock(424242)") is True
    s2.note("커넥션 close로 풀린다")
    s2.close()
    time.sleep(0.3)
    assert s3.one("SELECT pg_try_advisory_lock(424242)") is True
    assert s3.one("SELECT pg_advisory_unlock(424242)") is True

    s3.note("xact 수준(pg_advisory_xact_lock)은 트랜잭션 끝에 풀린다 (대조)")
    s4 = sessions(fact, "s4")
    s3.run("BEGIN")
    s3.run("SELECT pg_advisory_xact_lock(424242)")
    assert s4.one("SELECT pg_try_advisory_lock(424242)") is False
    s3.run("COMMIT")
    assert s4.one("SELECT pg_try_advisory_lock(424242)") is True
    s4.run("SELECT pg_advisory_unlock(424242)")

    s4.note("풀 커넥션의 위험: QueuePool 커넥션으로 잡고 반환(close)해도 잠금이 남는다")
    engine = create_engine(admin_url(test_db_url.database), pool_size=1, max_overflow=0)
    try:
        with engine.connect() as c:
            got = c.execute(text(f"SELECT pg_try_advisory_lock({key})")).scalar_one()
            c.commit()
        held_after_return = s4.one(f"SELECT pg_try_advisory_lock({key})") is False
        s4.note(f"pooled acquire={got} still_held_after_return={held_after_return}")
        assert got is True and held_after_return
        engine.dispose()  # 실제 커넥션을 닫으면 풀린다
        time.sleep(0.3)
        assert s4.one(f"SELECT pg_try_advisory_lock({key})") is True
        s4.run(f"SELECT pg_advisory_unlock({key})")
    finally:
        engine.dispose()

    s4.note("pg_locks 표현: bigint 키 → classid=상위 32비트, objid=하위 32비트, objsubid=1")
    big = -1234567890123456789
    s4.run(f"SELECT pg_try_advisory_lock({big})")
    row = s4.run(
        "SELECT classid::bigint, objid::bigint, objsubid FROM pg_locks "
        "WHERE locktype = 'advisory' AND pid = pg_backend_pid()"
    )
    unsigned = big & 0xFFFFFFFFFFFFFFFF
    assert row == [(unsigned >> 32, unsigned & 0xFFFFFFFF, 1)]
    s4.run(f"SELECT pg_advisory_unlock({big})")


# ------------------------------------------------------------------ UUIDv7


def test_pg8_uuidv7_builtin(sessions: Any) -> None:
    s = sessions("PG-8 UUIDv7 (PostgreSQL 18 내장)", "s1")
    assert s.one("SELECT uuid_extract_version(uuidv7())") == 7
    s.run("SELECT uuidv7(), uuid_extract_timestamp(uuidv7())")
    ordered = s.one(
        "SELECT bool_and(a < b) FROM (SELECT u AS a, lead(u) OVER (ORDER BY n) AS b "
        "FROM (SELECT n, uuidv7() AS u FROM generate_series(1, 10000) n) x) y WHERE b IS NOT NULL"
    )
    assert ordered is True
    assert s.one("SELECT pg_typeof(uuidv7())::text") == "uuid"
