"""RLS 스파이크 합격 기준 1~4, 6~9 (rules §2, phase2-foundation-tasks F-03). 기준 5는 tools/rls_spike/.

판정은 모두 런타임 역할(crm_app·crm_worker) 접속의 직접 SQL로 한다 — ORM 자동 필터 없이 DB(RLS)만으로.
관리자(슈퍼유저) 접속은 "대상 행 불변" 확인 같은 검증 보조에만 쓴다.
"""

from __future__ import annotations

import threading
from collections.abc import Callable
from uuid import UUID

import pytest
from sqlalchemy import Connection, Engine, text

from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE, RUNTIME_ROLES, WORKER_ROLE
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context
from tests.conftest import NotRuntimeRole, assert_runtime_role_engine
from tests.f03.conftest import (
    INSUFFICIENT_PRIVILEGE,
    NO_CONTEXT_CODES,
    NOTE,
    RUNTIME,
    Seeded,
    SmallDb,
    admin_rows,
    insert_request,
    sqlstate_of,
)


def _pid(conn: Connection) -> int:
    return int(conn.execute(text("SELECT pg_backend_pid()")).scalar_one())


def _companies_seen(conn: Connection, table: str = NOTE) -> set[UUID]:
    return set(conn.execute(text(f"SELECT company_id FROM {table}")).scalars())


def _ours(seeded: Seeded) -> set[UUID]:
    return {seeded.a.company_id, seeded.b.company_id}


# ============================================================ 기준 1: 풀 재사용 시 이전 기업 값이 남지 않음


@pytest.mark.parametrize("role", RUNTIME)
def test_c1_pool_reuse_does_not_leak_previous_company(
    small_db: SmallDb, seeded: Seeded, frozen: FrozenClock, role: str
) -> None:
    """풀 크기 1: 요청 A → 요청 B → 요청 A가 같은 백엔드 PID를 쓰고, 각 요청은 자기 기업 행만 본다."""
    db = small_db(role, f"crm-c1-{role}")
    seen: list[tuple[int, set[UUID], str]] = []
    for tenant in (seeded.a, seeded.b, seeded.a):

        def read(s, tenant=tenant):  # type: ignore[no-untyped-def]
            conn = s.connection()
            setting = conn.execute(text("SELECT current_setting('app.company_id')")).scalar_one()
            rows = set(conn.execute(text(f"SELECT company_id FROM {NOTE}")).scalars())
            return _pid(conn), rows & {seeded.a.company_id, seeded.b.company_id}, setting

        seen.append(db.unit_of_work(now=frozen.now(), tenant=tenant).run(read))

    pids = {p for p, _, _ in seen}
    assert len(pids) == 1, "같은 백엔드 커넥션이 재사용되어야 검증이 성립한다"
    assert [rows for _, rows, _ in seen] == [
        {seeded.a.company_id},
        {seeded.b.company_id},
        {seeded.a.company_id},
    ]
    assert [s for _, _, s in seen] == [
        str(seeded.a.company_id),
        str(seeded.b.company_id),
        str(seeded.a.company_id),
    ]
    # 요청 사이(트랜잭션 밖)에는 값이 남지 않는다: 빈 문자열(D-1)
    with db.engine.connect() as conn:
        assert _pid(conn) in pids
        assert (
            conn.execute(text("SELECT current_setting('app.company_id', true)")).scalar_one() == ""
        )


# ============================================================ 기준 2: 컨텍스트 미설정 쿼리는 오류


NO_CONTEXT_STATEMENTS: list[tuple[str, str]] = [
    ("select-note", f"SELECT * FROM {NOTE}"),
    ("count-note", f"SELECT count(*) FROM {NOTE}"),
    ("update-note", f"UPDATE {NOTE} SET body = body"),
    ("delete-note", f"DELETE FROM {NOTE}"),
    ("select-company", "SELECT * FROM company"),
    ("update-company", "UPDATE company SET name = name"),
]
APP_QUEUE_STATEMENTS: list[tuple[str, str]] = [
    ("select-queue", "SELECT * FROM integration_request"),
    ("select-outbox", "SELECT * FROM outbox_event"),
    ("update-queue", "UPDATE integration_request SET status = status"),
    ("delete-queue", "DELETE FROM integration_request"),
]


@pytest.mark.parametrize("role", RUNTIME)
def test_c2_query_without_context_is_error_on_fresh_session(
    fresh_engine: Callable[[str], Engine], seeded: Seeded, role: str
) -> None:
    """한 번도 컨텍스트를 설정하지 않은 세션: 42704 (0행 아님)."""
    statements = NO_CONTEXT_STATEMENTS + (APP_QUEUE_STATEMENTS if role == APP_ROLE else [])
    with fresh_engine(role).connect() as conn:
        for name, sql in statements:
            code, rows = sqlstate_of(conn, sql)
            assert code == "42704", (role, name, code, rows)


def test_c2_insert_without_context_is_error(
    fresh_engine: Callable[[str], Engine], seeded: Seeded
) -> None:
    for role in RUNTIME:
        with fresh_engine(role).connect() as conn:
            code, _ = sqlstate_of(
                conn,
                f"INSERT INTO {NOTE} (id, company_id, body, created_at, updated_at, created_by, "
                "updated_by) VALUES (:id, :c, 'x', '2026-11-30T00:00Z', '2026-11-30T00:00Z', :u, :u)",
                {"id": new_id(), "c": seeded.a.company_id, "u": seeded.a.user_id},
            )
            assert code == "42704", (role, code)


# ============================================================ 기준 9: 풀 재사용 커넥션의 미설정 오류


@pytest.mark.parametrize("role", RUNTIME)
def test_c9_reused_pooled_connection_without_context_is_error_not_zero_rows(
    small_db: SmallDb, seeded: Seeded, frozen: FrozenClock, role: str
) -> None:
    """앞 요청이 SET LOCAL로 기업을 설정했던 커넥션(같은 PID)을 컨텍스트 없이 쓰면 22P02. 0행이면 불합격."""
    db = small_db(role, f"crm-c9-{role}")
    first_pid = db.unit_of_work(now=frozen.now(), tenant=seeded.a).run(
        lambda s: _pid(s.connection())
    )
    statements = NO_CONTEXT_STATEMENTS + (APP_QUEUE_STATEMENTS if role == APP_ROLE else [])
    with db.engine.connect() as conn:
        assert _pid(conn) == first_pid
        for name, sql in statements:
            code, rows = sqlstate_of(conn, sql)
            assert code is not None, f"{role} {name}: 오류가 아니라 {rows}행 (불합격)"
            assert code in NO_CONTEXT_CODES, (role, name, code)
            assert code == "22P02", (role, name, code)  # 재사용 커넥션의 정상 결과(D-1)


@pytest.mark.parametrize("role", RUNTIME)
def test_c9_unit_of_work_without_tenant_on_reused_connection_is_error(
    small_db: SmallDb, seeded: Seeded, frozen: FrozenClock, role: str
) -> None:
    """Unit of Work(tenant=None)가 직접 SQL로 기업 테이블을 읽어도(앱 필터를 우회해도) DB가 오류로 막는다."""
    db = small_db(role, f"crm-c9u-{role}")
    db.unit_of_work(now=frozen.now(), tenant=seeded.b).run(lambda s: _pid(s.connection()))

    def leak(s):  # type: ignore[no-untyped-def]
        return sqlstate_of(s.connection(), f"SELECT company_id FROM {NOTE}")

    code, rows = db.unit_of_work(now=frozen.now(), tenant=None).run(leak)
    assert code == "22P02", (code, rows)


# ============================================================ 기준 3: 소유자 권한으로 정책 우회 불가


@pytest.mark.parametrize("engine_fixture", ["app_engine", "worker_engine"])
def test_c3_runtime_roles_cannot_bypass_rls_via_owner_privileges(
    request: pytest.FixtureRequest, engine_fixture: str, seeded: Seeded
) -> None:
    engine: Engine = request.getfixturevalue(engine_fixture)
    tables = [NOTE, "company", "integration_request", "outbox_event"]
    with engine.connect() as conn:
        role = conn.execute(text("SELECT current_user")).scalar_one()
        owners = dict(
            conn.execute(
                text("SELECT tablename, tableowner FROM pg_tables WHERE tablename = ANY(:t)"),
                {"t": tables},
            ).all()
        )
        assert owners == dict.fromkeys(tables, OWNER_ROLE)
        attempts = {
            "set-role-owner": f"SET ROLE {OWNER_ROLE}",
            "set-session-authorization": f"SET SESSION AUTHORIZATION {OWNER_ROLE}",
            "disable-rls": f"ALTER TABLE {NOTE} DISABLE ROW LEVEL SECURITY",
            "no-force-rls": f"ALTER TABLE {NOTE} NO FORCE ROW LEVEL SECURITY",
            "drop-policy": f"DROP POLICY tenant_isolation ON {NOTE}",
            "create-policy": f"CREATE POLICY bypass ON {NOTE} USING (true)",
            "alter-policy": f"ALTER POLICY tenant_isolation ON {NOTE} USING (true)",
            "grant-self-owner": f"GRANT {OWNER_ROLE} TO {role}",
            "alter-role-bypassrls": f"ALTER ROLE {role} BYPASSRLS",
            "alter-owner": f"ALTER TABLE {NOTE} OWNER TO {role}",
        }
        for name, sql in attempts.items():
            code, _ = sqlstate_of(conn, sql)
            assert code == INSUFFICIENT_PRIVILEGE, (role, name, code)

        # row_security = off: 정책이 걸릴 쿼리는 우회가 아니라 오류(42501)
        conn.execute(text("SET LOCAL row_security = off"))
        set_db_company_context(conn, seeded.a.company_id)
        code, _ = sqlstate_of(conn, f"SELECT * FROM {NOTE}")
        assert code == INSUFFICIENT_PRIVILEGE, (role, "row_security=off", code)


def test_c3_owner_role_is_also_bound_by_forced_policy(owner_engine: Engine, seeded: Seeded) -> None:
    """FORCE: 소유자 crm_owner도 정책을 받는다(BYPASSRLS 없음). 컨텍스트 없으면 오류, 있으면 그 기업만."""
    with owner_engine.connect() as conn:
        flags = conn.execute(
            text(
                "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class "
                "WHERE relname = ANY(:t) ORDER BY relname"
            ),
            {"t": [NOTE, "company", "integration_request", "outbox_event"]},
        ).all()
        assert all(r.relrowsecurity and r.relforcerowsecurity for r in flags), flags
        assert (
            conn.execute(
                text("SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user")
            ).scalar_one()
            is False
        )
        code, _ = sqlstate_of(conn, f"SELECT * FROM {NOTE}")
        assert code == "42704"
        set_db_company_context(conn, seeded.a.company_id)
        assert _companies_seen(conn) == {seeded.a.company_id}
        assert set(conn.execute(text("SELECT id FROM company")).scalars()) == {seeded.a.company_id}


def test_c3_bootstrap_superuser_with_set_role_owner_is_bound_by_policy(
    admin_engine: Engine, seeded: Seeded
) -> None:
    """시드·마이그레이션 경로: 부트스트랩 관리자가 SET LOCAL ROLE crm_owner로 바꾸면 정책을 받는다."""
    with admin_engine.connect() as raw:
        conn = raw.execution_options(isolation_level="READ COMMITTED")
        conn.begin()
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        code, _ = sqlstate_of(conn, f"SELECT * FROM {NOTE}")
        assert code == "42704"
        set_db_company_context(conn, seeded.b.company_id)
        assert _companies_seen(conn) == {seeded.b.company_id}
        conn.rollback()


# ============================================================ 기준 4: crm_worker 트랜잭션 2개 동시 처리


def _claim_one(conn: Connection, candidates: list[UUID]) -> tuple[UUID, UUID]:
    """교차 기업 점유(컨텍스트 없음): SKIP LOCKED로 1건 잠그고 PROCESSING으로 바꾼다."""
    row = conn.execute(
        text(
            "SELECT id, company_id FROM integration_request "
            "WHERE id = ANY(:ids) AND status = 'PENDING' ORDER BY id LIMIT 1 "
            "FOR UPDATE SKIP LOCKED"
        ),
        {"ids": candidates},
    ).one()
    updated = conn.execute(
        text(
            "UPDATE integration_request SET status = 'PROCESSING', claimed_at = :t, "
            "auto_attempts = auto_attempts + 1 WHERE id = :id"
        ),
        {"id": row.id, "t": "2026-11-30T00:00Z"},
    ).rowcount
    assert updated == 1
    return row.id, row.company_id


def test_c4_two_worker_transactions_process_different_companies_concurrently(
    worker_database: Database, seeded: Seeded, admin_engine: Engine
) -> None:
    """M-4: crm_worker 트랜잭션 2개를 직접 열어, 각각 다른 기업의 큐 행을 점유·처리한다.

    두 트랜잭션은 끝까지 동시에 열려 있다(문장을 번갈아 실행). 서로의 업무 행은 보이지도 써지지도 않는다.
    """
    a, b = seeded.a.company_id, seeded.b.company_id
    # 후보: 기업 A 큐 행 1건, B 큐 행 1건 (A가 먼저 만들어졌으므로 id(UUIDv7) 순서상 앞)
    candidates = [seeded.requests[a][0], seeded.requests[b][0]]
    note_a, note_b = seeded.notes[a][0], seeded.notes[b][0]
    engine = worker_database.engine
    with engine.connect() as c1, engine.connect() as c2:
        t1, t2 = c1.begin(), c2.begin()
        assert _pid(c1) != _pid(c2)
        # 1) 점유: 컨텍스트 없이 교차 기업 SELECT … FOR UPDATE SKIP LOCKED + UPDATE
        r1, comp1 = _claim_one(c1, candidates)
        r2, comp2 = _claim_one(c2, candidates)  # c1이 잠근 행은 건너뛴다
        assert {comp1, comp2} == {a, b} and r1 != r2
        # 2) 건별 기업 컨텍스트 (rules §2: 점유 후 SET LOCAL app.company_id = 행의 company_id)
        set_db_company_context(c1, comp1)
        set_db_company_context(c2, comp2)
        other1, other2 = comp2, comp1
        mine_note = {a: note_a, b: note_b}
        # 3) 읽기: 각자 자기 기업 업무 행만
        assert _companies_seen(c1) & {a, b} == {comp1}
        assert _companies_seen(c2) & {a, b} == {comp2}
        assert set(c1.execute(text("SELECT id FROM company")).scalars()) == {comp1}
        # 4) 쓰기: 상대 기업 행 UPDATE·DELETE는 0행, 상대 기업 값 INSERT는 42501
        for conn, other in ((c1, other1), (c2, other2)):
            code, rows = sqlstate_of(
                conn, f"UPDATE {NOTE} SET body = 'hijack' WHERE id = :id", {"id": mine_note[other]}
            )
            assert (code, rows) == (None, 0)
            code, rows = sqlstate_of(
                conn, f"DELETE FROM {NOTE} WHERE id = :id", {"id": mine_note[other]}
            )
            assert (code, rows) == (None, 0)
            code, _ = sqlstate_of(
                conn,
                f"INSERT INTO {NOTE} (id, company_id, body, created_at, updated_at, created_by, "
                "updated_by) VALUES (:id, :c, 'x', :t, :t, :u, :u)",
                {"id": new_id(), "c": other, "t": "2026-11-30T00:00Z", "u": seeded.a.user_id},
            )
            assert code == INSUFFICIENT_PRIVILEGE
        # 5) 자기 기업 처리: 노트 추가, 큐 행 완료
        for conn, comp, rid in ((c1, comp1, r1), (c2, comp2, r2)):
            conn.execute(
                text(
                    f"INSERT INTO {NOTE} (id, company_id, body, created_at, updated_at, "
                    "created_by, updated_by) VALUES (:id, :c, 'processed', :t, :t, :u, :u)"
                ),
                {"id": new_id(), "c": comp, "t": "2026-11-30T00:00Z", "u": seeded.a.user_id},
            )
            assert (
                conn.execute(
                    text("UPDATE integration_request SET status = 'SUCCEEDED' WHERE id = :id"),
                    {"id": rid},
                ).rowcount
                == 1
            )
        t1.commit()
        t2.commit()

    # 검증 보조: 상대 기업 노트는 불변, 처리 기록은 각자 자기 기업에만
    rows = admin_rows(
        admin_engine,
        f"SELECT company_id, body FROM {NOTE} WHERE company_id = ANY(:c)",
        {"c": [a, b]},
    )
    assert all(r.body != "hijack" for r in rows)
    assert sorted(str(r.company_id) for r in rows if r.body == "processed") == sorted(
        [str(a), str(b)]
    )
    for nid in (note_a, note_b):
        assert admin_rows(admin_engine, f"SELECT 1 FROM {NOTE} WHERE id = :i", {"i": nid}) != []


def test_c4_threaded_worker_transactions_never_see_other_company(
    worker_database: Database, app_engine: Engine, seeded: Seeded
) -> None:
    """스레드 2개가 동시에 점유→컨텍스트 설정→업무 행 조회를 반복한다. 매 건 보이는 행은 점유한 기업 것뿐."""
    a, b = seeded.a, seeded.b
    ids: list[UUID] = []
    for company in (a, b):
        with app_engine.begin() as conn:
            set_db_company_context(conn, company.company_id)
            ids += [insert_request(conn, company, f"thr-{i}") for i in range(10)]
    barrier = threading.Barrier(2)
    errors: list[str] = []
    processed: list[UUID] = []
    lock = threading.Lock()

    def run() -> None:
        try:
            barrier.wait(timeout=10)
            while True:
                with worker_database.engine.connect() as conn, conn.begin():
                    row = conn.execute(
                        text(
                            "SELECT id, company_id FROM integration_request WHERE id = ANY(:ids) "
                            "AND status = 'PENDING' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED"
                        ),
                        {"ids": ids},
                    ).one_or_none()
                    if row is None:
                        return
                    set_db_company_context(conn, row.company_id)
                    seen = _companies_seen(conn)
                    if seen - {row.company_id}:
                        errors.append(f"{row.company_id}: 다른 기업 행 노출 {seen}")
                    conn.execute(
                        text("UPDATE integration_request SET status = 'SUCCEEDED' WHERE id = :id"),
                        {"id": row.id},
                    )
                    with lock:
                        processed.append(row.id)
        except Exception as exc:  # pragma: no cover - 실패 보고용
            errors.append(repr(exc))

    threads = [threading.Thread(target=run) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    assert errors == []
    assert sorted(processed) == sorted(ids)  # 중복 처리 없음(SKIP LOCKED)


# ============================================================ 기준 6: 쓰기 격리 (WITH CHECK)


@pytest.mark.parametrize("engine_fixture", ["app_engine", "worker_engine"])
def test_c6_write_isolation(
    request: pytest.FixtureRequest, engine_fixture: str, seeded: Seeded, admin_engine: Engine
) -> None:
    engine: Engine = request.getfixturevalue(engine_fixture)
    a, b = seeded.a, seeded.b
    note_a, note_b = seeded.notes[a.company_id][0], seeded.notes[b.company_id][0]
    before_b = admin_rows(admin_engine, f"SELECT * FROM {NOTE} WHERE id = :i", {"i": note_b})
    company_b_before = admin_rows(
        admin_engine, "SELECT * FROM company WHERE id = :i", {"i": b.company_id}
    )
    with engine.connect() as conn:
        conn.begin()
        set_db_company_context(conn, a.company_id)
        params = {"id": new_id(), "t": "2026-11-30T00:00Z", "u": a.user_id}
        insert_note = (
            f"INSERT INTO {NOTE} (id, company_id, body, created_at, updated_at, created_by, "
            "updated_by) VALUES (:id, :c, 'x', :t, :t, :u, :u)"
        )
        # INSERT 기업 B 값 → 42501
        assert (
            sqlstate_of(conn, insert_note, {**params, "c": b.company_id})[0]
            == INSUFFICIENT_PRIVILEGE
        )
        # 자기 행의 기업을 B로 바꾸는 UPDATE → 42501
        assert (
            sqlstate_of(
                conn,
                f"UPDATE {NOTE} SET company_id = :c WHERE id = :id",
                {"c": b.company_id, "id": note_a},
            )[0]
            == INSUFFICIENT_PRIVILEGE
        )
        # 기업 B 행 UPDATE·DELETE → 오류 또는 0행 (여기서는 0행)
        code, rows = sqlstate_of(
            conn, f"UPDATE {NOTE} SET body = 'x' WHERE id = :id", {"id": note_b}
        )
        assert code is not None or rows == 0, (code, rows)
        code, rows = sqlstate_of(conn, f"DELETE FROM {NOTE} WHERE id = :id", {"id": note_b})
        assert code is not None or rows == 0, (code, rows)
        code, rows = sqlstate_of(
            conn, f"UPDATE {NOTE} SET body = 'x'"
        )  # 조건 없는 UPDATE도 자기 기업만
        assert code is None and rows == len(seeded.notes[a.company_id])
        # 큐 테이블: 기업 B 값 INSERT → 42501, 자기 행의 기업 변경 → 42501
        code, _ = sqlstate_of(
            conn,
            "INSERT INTO outbox_event (id, company_id, created_at, updated_at, created_by, updated_by, "
            "event_type, event_version, aggregate_type, aggregate_id, idempotency_key, payload, "
            "occurred_at, next_attempt_at) VALUES (:id, :c, :t, :t, :u, :u, 'crm.x', 1, 'x', :id, 'k', "
            "'{}'::jsonb, :t, :t)",
            {**params, "c": b.company_id},
        )
        assert code == INSUFFICIENT_PRIVILEGE
        code, _ = sqlstate_of(
            conn,
            "UPDATE integration_request SET company_id = :c WHERE id = :id",
            {"c": b.company_id, "id": seeded.requests[a.company_id][0]},
        )
        assert code == INSUFFICIENT_PRIVILEGE
        # company: B 행 UPDATE → 0행, 자기 행 id 변경 → 42501, INSERT·DELETE 권한 없음 → 42501
        code, rows = sqlstate_of(
            conn, "UPDATE company SET name = 'x' WHERE id = :id", {"id": b.company_id}
        )
        assert code is not None or rows == 0
        assert (
            sqlstate_of(
                conn,
                "UPDATE company SET id = :n WHERE id = :id",
                {"n": new_id(), "id": a.company_id},
            )[0]
            == INSUFFICIENT_PRIVILEGE
        )
        assert (
            sqlstate_of(
                conn,
                "INSERT INTO company (id, name, base_currency, timezone, locale) "
                "VALUES (:id, 'x', 'KRW', 'Asia/Seoul', 'ko-KR')",
                {"id": a.company_id},
            )[0]
            == INSUFFICIENT_PRIVILEGE
        )
        assert sqlstate_of(conn, "DELETE FROM company WHERE id = :id", {"id": a.company_id})[0] == (
            INSUFFICIENT_PRIVILEGE
        )
        # 자기 기업 행 UPDATE는 된다 (양성 대조)
        assert sqlstate_of(
            conn, "UPDATE company SET name = name WHERE id = :id", {"id": a.company_id}
        ) == (None, 1)
        conn.commit()

    # 대상 행 불변 (검증 보조)
    assert (
        admin_rows(admin_engine, f"SELECT * FROM {NOTE} WHERE id = :i", {"i": note_b}) == before_b
    )
    assert (
        admin_rows(admin_engine, "SELECT * FROM company WHERE id = :i", {"i": b.company_id})
        == company_b_before
    )


def test_c6_worker_claim_update_cannot_change_company(
    worker_engine: Engine, seeded: Seeded
) -> None:
    """점유 정책(WITH CHECK true)으로 열린 UPDATE에서도 기업 변경은 컬럼 권한이 막는다(42501)."""
    rid = seeded.requests[seeded.a.company_id][1]
    with worker_engine.connect() as conn:
        conn.begin()
        for sql in (
            "UPDATE integration_request SET company_id = :c WHERE id = :id",
            "UPDATE outbox_event SET company_id = :c WHERE id = :id",
            "UPDATE integration_request SET id = gen_random_uuid() WHERE id = :id AND :c IS NOT NULL",
        ):
            code, _ = sqlstate_of(conn, sql, {"c": seeded.b.company_id, "id": rid})
            assert code == INSUFFICIENT_PRIVILEGE, (sql, code)
        conn.rollback()


# ============================================================ 기준 7: crm_worker의 큐 밖 접근 차단


def test_c7_worker_claims_queue_rows_across_companies_without_context(
    worker_engine: Engine, seeded: Seeded
) -> None:
    """양성 대조: 큐 테이블 SELECT … FOR UPDATE / UPDATE는 컨텍스트 없이 교차 기업으로 된다."""
    ids = [seeded.requests[seeded.a.company_id][0], seeded.requests[seeded.b.company_id][0]]
    with worker_engine.connect() as conn:
        conn.begin()
        found = conn.execute(
            text("SELECT company_id FROM integration_request WHERE id = ANY(:ids) FOR UPDATE"),
            {"ids": ids},
        ).scalars()
        assert set(found) == _ours(seeded)
        assert (
            conn.execute(
                text("UPDATE integration_request SET claimed_at = :t WHERE id = ANY(:ids)"),
                {"ids": ids, "t": "2026-11-30T00:00Z"},
            ).rowcount
            == 2
        )
        conn.rollback()


@pytest.mark.parametrize("reused", [False, True], ids=["fresh-session", "reused-connection"])
def test_c7_worker_cannot_touch_non_queue_tables_without_context(
    fresh_engine: Callable[[str], Engine],
    small_db: SmallDb,
    seeded: Seeded,
    frozen: FrozenClock,
    reused: bool,
) -> None:
    if reused:
        db = small_db(WORKER_ROLE, "crm-c7-worker")
        db.unit_of_work(now=frozen.now(), tenant=seeded.a).run(lambda s: _pid(s.connection()))
        engine = db.engine
    else:
        engine = fresh_engine(WORKER_ROLE)
    statements = [
        *NO_CONTEXT_STATEMENTS,
        (
            "insert-note",
            f"INSERT INTO {NOTE} (id, company_id, body, created_at, updated_at, created_by, "
            f"updated_by) VALUES ('{new_id()}', '{seeded.a.company_id}', 'x', "
            "'2026-11-30T00:00Z', '2026-11-30T00:00Z', gen_random_uuid(), gen_random_uuid())",
        ),
        # 큐 테이블이라도 점유(SELECT/UPDATE) 밖의 INSERT·DELETE는 기업 정책을 받는다
        ("delete-queue", "DELETE FROM integration_request"),
    ]
    with engine.connect() as conn:
        for name, sql in statements:
            code, rows = sqlstate_of(conn, sql)
            assert code in NO_CONTEXT_CODES, (name, code, rows)


def test_c7_worker_with_context_sees_only_that_company_outside_queue(
    worker_engine: Engine, seeded: Seeded
) -> None:
    with worker_engine.connect() as conn:
        conn.begin()
        set_db_company_context(conn, seeded.b.company_id)
        assert _companies_seen(conn) & _ours(seeded) == {seeded.b.company_id}
        conn.rollback()


# ============================================================ 기준 8: 런타임 역할 접속


@pytest.mark.parametrize("engine_fixture", ["app_engine", "worker_engine"])
def test_c8_isolation_suite_connects_as_runtime_roles(
    request: pytest.FixtureRequest, engine_fixture: str, database: Database
) -> None:
    """이 스위트의 판정 접속(app_engine·worker_engine·기본 database)은 런타임 역할이다."""
    engine: Engine = request.getfixturevalue(engine_fixture)
    for e in (engine, database.engine, database.aux_engine):
        with e.connect() as conn:
            row = conn.execute(
                text(
                    "SELECT current_user, current_setting('is_superuser'), "
                    "(SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user), "
                    f"pg_has_role(current_user, '{OWNER_ROLE}', 'MEMBER'), "
                    "(SELECT count(*) FROM pg_tables WHERE tableowner = current_user)"
                )
            ).one()
        assert row[0] in RUNTIME_ROLES and tuple(row[1:]) == ("off", False, False, 0), row


@pytest.mark.parametrize("fixture", ["admin_engine", "owner_engine"])
def test_c8_harness_guard_rejects_superuser_and_owner(
    request: pytest.FixtureRequest, fixture: str, test_db_url
) -> None:  # type: ignore[no-untyped-def]
    """가드 자체 검증: 슈퍼유저(관리자)·소유자 접속에 가드를 걸면 커넥션을 여는 순간 실패한다."""
    from sqlalchemy import create_engine
    from sqlalchemy.pool import NullPool

    source: Engine = request.getfixturevalue(fixture)
    engine = assert_runtime_role_engine(create_engine(source.url, poolclass=NullPool))
    try:
        with pytest.raises(NotRuntimeRole), engine.connect():
            pass
    finally:
        engine.dispose()


def test_c8_seed_path_requires_owner_and_runtime_roles_cannot_create_company(
    app_engine: Engine, owner_engine: Engine
) -> None:
    """기업 생성은 시드 경로(crm_owner + 컨텍스트)만. crm_app은 company INSERT 권한이 없다."""
    from chz_crm.shared.migration_ops import create_company

    with app_engine.connect() as conn:
        conn.begin()
        with pytest.raises(RuntimeError, match="crm_owner"):
            create_company(conn, company_id=new_id(), name="x")
        conn.rollback()
    with owner_engine.connect() as conn:
        conn.begin()
        # 컨텍스트 없이 직접 INSERT하면 정책(FORCE)에 막힌다
        code, _ = sqlstate_of(
            conn,
            "INSERT INTO company (id, name, base_currency, timezone, locale) "
            "VALUES (:id, 'x', 'KRW', 'Asia/Seoul', 'ko-KR')",
            {"id": new_id()},
        )
        assert code == "42704"
        # 다른 기업 컨텍스트로 넣어도 WITH CHECK 위반
        set_db_company_context(conn, new_id())
        code, _ = sqlstate_of(
            conn,
            "INSERT INTO company (id, name, base_currency, timezone, locale) "
            "VALUES (:id, 'x', 'KRW', 'Asia/Seoul', 'ko-KR')",
            {"id": new_id()},
        )
        assert code == INSUFFICIENT_PRIVILEGE
        cid = new_id()
        create_company(conn, company_id=cid, name="시드 경로 가상기업")
        assert set(conn.execute(text("SELECT id FROM company")).scalars()) == {cid}
        conn.rollback()
