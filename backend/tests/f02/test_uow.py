"""트랜잭션 경계·복합 FK·낙관적 잠금 (F-02 인수 조건 3·4·5, M-2)."""

from __future__ import annotations

import threading
import time

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from chz_crm.main import create_app
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.tenancy import set_db_company_context
from chz_crm.shared.uow import (
    Rejected,
    RejectionScopeViolation,
    UnitOfWorkDep,
    VersionConflict,
    ensure_version,
)
from tests.f02.conftest import Companies, UowFactory, admin_count, seed_parent
from tests.f02.sample_models import SampleChild, SampleFact, SampleParent

# ---------------------------------------------------------------- 인수 조건 3: 복합 FK


def test_child_pointing_to_other_company_parent_is_rejected_by_db(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    parent_a = seed_parent(uow, companies.a, "A")
    with pytest.raises(IntegrityError) as exc:
        uow(companies.b).run(
            lambda s: s.add(SampleChild(parent_id=parent_a, note="cross")) or s.flush()
        )
    assert exc.value.orig is not None
    assert exc.value.orig.sqlstate == "23503"  # foreign_key_violation
    assert admin_count(admin_engine, "f02_sample_child", companies.b.company_id) == 0


def test_db_rejects_cross_company_child_even_for_direct_sql(
    uow: UowFactory, companies: Companies, owner_engine: Engine
) -> None:
    """앱을 거치지 않은 삽입(소유 역할 직접 SQL)도 DB 제약이 막는다."""
    parent_a = seed_parent(uow, companies.a, "A")
    with owner_engine.connect() as conn, pytest.raises(IntegrityError) as exc:
        # F-03: 소유 역할도 FORCE RLS를 받으므로 B 컨텍스트로 넣는다(WITH CHECK 통과 → FK가 막는지 확인).
        conn.begin()
        set_db_company_context(conn, companies.b.company_id)
        conn.execute(
            text(
                "INSERT INTO f02_sample_child (id, company_id, parent_id, note, created_at, "
                "updated_at, created_by, updated_by) VALUES (gen_random_uuid(), :b, :p, 'x', "
                "'2026-11-30T00:00Z', '2026-11-30T00:00Z', :u, :u)"
            ),
            {"b": companies.b.company_id, "p": parent_a, "u": companies.b.user_id},
        )
    assert exc.value.orig is not None and exc.value.orig.sqlstate == "23503"


def test_same_company_child_is_accepted(uow: UowFactory, companies: Companies) -> None:
    parent_a = seed_parent(uow, companies.a, "A")
    uow(companies.a).run(lambda s: s.add(SampleChild(parent_id=parent_a, note="ok")) or s.flush())


# ---------------------------------------------------------------- 인수 조건 5: 예외·거부+커밋


def test_exception_rolls_back_everything(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    def fail(s: Session) -> None:
        p = SampleParent(name="doomed")
        s.add(p)
        s.flush()
        s.add(SampleChild(parent_id=p.id, note="doomed"))
        s.add(SampleFact(parent_id=p.id, event="doomed"))
        s.flush()
        raise RuntimeError("business failure")

    with pytest.raises(RuntimeError, match="business failure"):
        uow(companies.a).run(fail)
    for t in ("f02_sample_parent", "f02_sample_child", "f02_sample_fact"):
        assert admin_count(admin_engine, t, companies.a.company_id) == 0, t


def test_success_commits(uow: UowFactory, companies: Companies, admin_engine: Engine) -> None:
    seed_parent(uow, companies.a, "kept", children=1)
    assert admin_count(admin_engine, "f02_sample_parent", companies.a.company_id) == 1
    assert admin_count(admin_engine, "f02_sample_child", companies.a.company_id) == 1


def test_rejected_commits_only_fact_records(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    pid = seed_parent(uow, companies.a, "quote")

    def submit_expired(s: Session) -> Rejected:
        s.add(SampleFact(parent_id=pid, event="EXPIRED"))  # 사실 기록만
        return Rejected("QUOTATION_EXPIRED", detail="유효기간이 지났습니다.")

    result = uow(companies.a).run(submit_expired)
    assert isinstance(result, Rejected) and result.code == "QUOTATION_EXPIRED"
    err = result.to_api_error()
    assert err.status == 409 and err.code == "QUOTATION_EXPIRED"
    assert admin_count(admin_engine, "f02_sample_fact", companies.a.company_id) == 1
    parent = uow(companies.a).run(lambda s: s.get(SampleParent, pid))
    assert parent is not None and parent.version == 1 and parent.name == "quote"


def test_rejected_with_business_change_is_rolled_back(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    pid = seed_parent(uow, companies.a, "quote")

    def bad(s: Session) -> Rejected:
        p = s.get(SampleParent, pid)
        assert p is not None
        p.name = "transitioned"  # 업무 전이 — 거부+커밋에서 금지
        s.add(SampleFact(parent_id=pid, event="EXPIRED"))
        return Rejected("QUOTATION_EXPIRED")

    with pytest.raises(RejectionScopeViolation, match="SampleParent"):
        uow(companies.a).run(bad)
    assert admin_count(admin_engine, "f02_sample_fact", companies.a.company_id) == 0
    parent = uow(companies.a).run(lambda s: s.get(SampleParent, pid))
    assert parent is not None and parent.name == "quote"


def test_rejected_without_effects_leaves_nothing(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    pid = seed_parent(uow, companies.a, "quote")

    def reject(s: Session) -> Rejected:
        s.add(SampleFact(parent_id=pid, event="EXPIRED"))
        return Rejected("NOPE", effects_committed=False)

    assert isinstance(uow(companies.a).run(reject), Rejected)
    assert admin_count(admin_engine, "f02_sample_fact", companies.a.company_id) == 0


def test_rejected_commit_hook_runs_in_same_transaction_and_can_remove_rows(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    """F-07 연동 자리: 거부+커밋 직전에 같은 트랜잭션에서 IN_PROGRESS 행을 지운다(T-3).

    여기서는 SampleChild가 멱등 기록 역할을 한다. 삽입 후 훅에서 삭제되므로 남는 변경이 아니다.
    """
    pid = seed_parent(uow, companies.a, "quote")
    work = uow(companies.a)
    calls: list[str] = []

    def drop_in_progress(s: Session, rejected: Rejected) -> None:
        calls.append(rejected.code)
        for row in s.scalars(select(SampleChild).where(SampleChild.note == "IN_PROGRESS")):
            s.delete(row)

    work.on_rejected_commit(drop_in_progress)

    def fn(s: Session) -> Rejected:
        s.add(SampleChild(parent_id=pid, note="IN_PROGRESS"))
        s.flush()
        s.add(SampleFact(parent_id=pid, event="EXPIRED"))
        return Rejected("QUOTATION_EXPIRED")

    assert isinstance(work.run(fn), Rejected)
    assert calls == ["QUOTATION_EXPIRED"]
    assert admin_count(admin_engine, "f02_sample_child", companies.a.company_id) == 0
    assert admin_count(admin_engine, "f02_sample_fact", companies.a.company_id) == 1


def test_unit_of_work_session_cannot_commit_itself(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    def sneaky(s: Session) -> None:
        s.add(SampleParent(name="half"))
        s.commit()

    with pytest.raises(RuntimeError, match="commit"):
        uow(companies.a).run(sneaky)
    assert admin_count(admin_engine, "f02_sample_parent", companies.a.company_id) == 0


# ---------------------------------------------------------------- 인수 조건 4: 동시 수정 → 하나만 성공


def _wait_until_blocked(admin_engine: Engine, pid: int, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    with admin_engine.connect() as conn:
        while time.monotonic() < deadline:
            wait = conn.execute(
                text("SELECT wait_event_type FROM pg_stat_activity WHERE pid = :p"), {"p": pid}
            ).scalar_one_or_none()
            if wait == "Lock":
                return
            time.sleep(0.05)
    raise AssertionError("두 번째 트랜잭션이 행 잠금 대기에 들어가지 않았다")


def test_concurrent_update_of_same_row_one_wins_other_version_conflict(
    app_database: Database,
    uow: UowFactory,
    companies: Companies,
    admin_engine: Engine,
) -> None:
    """독립 커넥션 2개(crm_app)가 같은 행(version 1)을 읽고 동시에 고친다."""
    pid = seed_parent(uow, companies.a, "base")
    both_read = threading.Barrier(2, timeout=10)
    first_flushed = threading.Event()
    release_first = threading.Event()
    second_pid: list[int] = []
    outcome: dict[str, object] = {}

    def writer(label: str, first: bool) -> None:
        def fn(s: Session) -> int:
            backend = s.execute(text("SELECT pg_backend_pid()")).scalar_one()
            p = s.get(SampleParent, pid)
            assert p is not None and p.version == 1
            both_read.wait()
            p.name = label
            if first:
                s.flush()  # UPDATE … WHERE version = 1 — 행 잠금을 쥔다
                first_flushed.set()
                assert release_first.wait(10)
            else:
                assert first_flushed.wait(10)
                second_pid.append(backend)
                s.flush()  # 첫 트랜잭션 커밋까지 대기 → 0행 → 충돌
            return p.version

        try:
            outcome[label] = uow(companies.a).run(fn)
        except Exception as exc:
            outcome[label] = exc

    t1 = threading.Thread(target=writer, args=("first", True))
    t2 = threading.Thread(target=writer, args=("second", False))
    t1.start()
    t2.start()
    assert first_flushed.wait(10)
    deadline = time.monotonic() + 10
    while not second_pid and time.monotonic() < deadline:
        time.sleep(0.01)
    _wait_until_blocked(admin_engine, second_pid[0])
    release_first.set()
    t1.join(15)
    t2.join(15)

    assert outcome["first"] == 2
    assert isinstance(outcome["second"], VersionConflict), outcome["second"]
    final = uow(companies.a).run(lambda s: s.get(SampleParent, pid))
    assert final is not None and final.name == "first" and final.version == 2
    # 두 트랜잭션은 서로 다른 DB 세션이었다
    assert app_database.engine.pool.checkedout() == 0  # type: ignore[attr-defined]


def test_stale_read_then_update_is_version_conflict(uow: UowFactory, companies: Companies) -> None:
    pid = seed_parent(uow, companies.a, "base")
    stale = uow(companies.a).run(lambda s: s.get(SampleParent, pid))
    assert stale is not None

    def bump(s: Session) -> None:
        p = s.get(SampleParent, pid)
        assert p is not None
        p.name = "newer"

    uow(companies.a).run(bump)

    def overwrite(s: Session) -> None:
        p = s.merge(stale, load=False)  # 옛 버전(1)으로 갱신 시도
        p.name = "older"

    with pytest.raises(VersionConflict):
        uow(companies.a).run(overwrite)


def test_ensure_version(uow: UowFactory, companies: Companies) -> None:
    pid = seed_parent(uow, companies.a, "base")

    def check(s: Session) -> None:
        p = s.get(SampleParent, pid)
        ensure_version(p, 1)
        with pytest.raises(VersionConflict):
            ensure_version(p, 2)

    uow(companies.a).run(check)


def test_parent_unique_company_id_id_enables_fk(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        cols = conn.execute(
            text(
                "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
                "WHERE conrelid = 'f02_sample_child'::regclass AND contype = 'f'"
            )
        ).scalars()
        defs = set(cols)
    assert defs == {
        "FOREIGN KEY (company_id, parent_id) REFERENCES f02_sample_parent(company_id, id)",
        "FOREIGN KEY (company_id) REFERENCES company(id)",  # F-03: 믹스인이 붙이는 기업 FK
        "FOREIGN KEY (created_by) REFERENCES app_user(id)",  # F-04: 믹스인이 붙이는 사용자 FK
        "FOREIGN KEY (updated_by) REFERENCES app_user(id)",
    }


def test_fastapi_dependency_builds_request_scoped_unit_of_work(
    app_database: Database, clock: FrozenClock, companies: Companies
) -> None:
    """요청 시작 시 1회 얻은 업무 시각과 인증(F-04)이 넣을 기업 컨텍스트로 UoW를 만든다."""
    app = create_app(
        app_database.settings, clock=clock, database=app_database, configure_logs=False
    )
    seen: dict[str, object] = {}

    @app.get("/api/v1/_f02_probe")
    def probe(request: Request, uow: UnitOfWorkDep) -> dict[str, str]:
        seen["now"] = uow.now
        seen["tenant"] = uow.tenant
        return {"ok": "1"}

    @app.middleware("http")
    async def fake_auth(request: Request, call_next):  # type: ignore[no-untyped-def]
        request.state.tenant = companies.a
        return await call_next(request)

    with TestClient(app) as client:
        assert client.get("/api/v1/_f02_probe").status_code == 200
    assert seen == {"now": clock.now(), "tenant": companies.a}
