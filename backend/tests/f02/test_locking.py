"""상위 행 잠금 헬퍼 (F-02 인수 조건 6, rules §3.1·§3.2 T-1)."""

from __future__ import annotations

import logging
from uuid import UUID

import pytest
from sqlalchemy import Engine, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.locking import (
    GLOBAL_LOCK_ORDER,
    LockMode,
    LockOrderViolation,
    SharedLockedRowUpdate,
    UnregisteredLockTarget,
    lock_row,
    lock_rows,
)
from chz_crm.shared.uow import UnitOfWork
from tests.f02.conftest import Companies, UowFactory, seed_parent
from tests.f02.sample_models import (
    SAMPLE_LOCK_ORDER,
    SampleChild,
    SampleFact,
    SampleParent,
)


def _child(uow: UowFactory, companies: Companies, parent: UUID) -> UUID:
    def fn(s: Session) -> UUID:
        c = SampleChild(parent_id=parent, note="c")
        s.add(c)
        s.flush()
        return c.id

    result: UUID = uow(companies.a).run(fn)
    return result


def test_global_lock_order_matches_rules() -> None:
    assert GLOBAL_LOCK_ORDER == (
        "company_membership",
        "lead",
        "account",
        "opportunity",
        "quotation",
        "quotation_revision",
        "integration_request",
        "number_sequence",
    )


def test_correct_order_passes_and_takes_real_row_locks(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    pid = seed_parent(uow, companies.a, "P")
    cid = _child(uow, companies, pid)

    def probe(sql: str) -> str:
        """다른 커넥션에서 NOWAIT로 잠가 본다: 'ok' 또는 SQLSTATE."""
        with admin_engine.connect() as conn:
            try:
                conn.execute(text(sql), {"p": pid, "c": cid})
                return "ok"
            except DBAPIError as exc:
                return str(getattr(exc.orig, "sqlstate", exc))

    def fn(s: Session) -> dict[str, str]:
        assert lock_row(s, SampleParent, pid, LockMode.SHARE) is not None
        child = lock_row(s, SampleChild, cid, LockMode.UPDATE)
        assert child is not None
        child.note = "updated"  # FOR UPDATE로 잠근 하위 행 갱신은 허용
        s.flush()
        return {
            "parent_share": probe("SELECT 1 FROM f02_sample_parent WHERE id = :p FOR SHARE NOWAIT"),
            "parent_update": probe(
                "SELECT 1 FROM f02_sample_parent WHERE id = :p FOR UPDATE NOWAIT"
            ),
            "child_share": probe("SELECT 1 FROM f02_sample_child WHERE id = :c FOR SHARE NOWAIT"),
        }

    observed = uow(companies.a).run(fn)
    # FOR SHARE끼리는 막지 않고, FOR SHARE/UPDATE로 잡은 행은 배타 잠금을 막는다(실제 행 잠금)
    assert observed == {"parent_share": "ok", "parent_update": "55P03", "child_share": "55P03"}


def test_lock_order_violation_is_detected(uow: UowFactory, companies: Companies) -> None:
    pid = seed_parent(uow, companies.a, "P")
    cid = _child(uow, companies, pid)

    def wrong(s: Session) -> None:
        lock_row(s, SampleChild, cid, LockMode.UPDATE)
        lock_row(s, SampleParent, pid, LockMode.SHARE)  # 하위 → 상위: 역순

    with pytest.raises(LockOrderViolation, match="잠금 순서 위반"):
        uow(companies.a).run(wrong)


def test_same_table_must_be_locked_in_ascending_id_order(
    uow: UowFactory, companies: Companies
) -> None:
    ids = sorted(seed_parent(uow, companies.a, f"P{i}") for i in range(2))

    def one_call(s: Session) -> list[UUID]:
        rows = lock_rows(s, SampleParent, [ids[1], ids[0]], LockMode.UPDATE)  # 헬퍼가 정렬
        return [r.id for r in rows]

    assert uow(companies.a).run(one_call) == ids

    def two_calls_descending(s: Session) -> None:
        lock_row(s, SampleParent, ids[1], LockMode.UPDATE)
        lock_row(s, SampleParent, ids[0], LockMode.UPDATE)

    with pytest.raises(LockOrderViolation, match="오름차순"):
        uow(companies.a).run(two_calls_descending)


def test_unregistered_table_is_rejected(uow: UowFactory, companies: Companies) -> None:
    with pytest.raises(UnregisteredLockTarget):
        uow(companies.a).run(lambda s: lock_rows(s, SampleFact, [UUID(int=1)], LockMode.SHARE))


def test_updating_share_locked_row_is_detected_t1(uow: UowFactory, companies: Companies) -> None:
    pid = seed_parent(uow, companies.a, "P")

    def t1(s: Session) -> None:
        p = lock_row(s, SampleParent, pid, LockMode.SHARE)
        assert p is not None
        p.name = "changed"
        s.flush()

    with pytest.raises(SharedLockedRowUpdate, match="T-1"):
        uow(companies.a).run(t1)


def test_deleting_or_upgrading_share_locked_row_is_detected_t1(
    uow: UowFactory, companies: Companies
) -> None:
    pid = seed_parent(uow, companies.a, "P")

    def delete_shared(s: Session) -> None:
        p = lock_row(s, SampleParent, pid, LockMode.SHARE)
        s.delete(p)
        s.flush()

    def upgrade(s: Session) -> None:
        lock_row(s, SampleParent, pid, LockMode.SHARE)
        lock_row(s, SampleParent, pid, LockMode.UPDATE)

    def bulk_update(s: Session) -> None:
        lock_row(s, SampleParent, pid, LockMode.SHARE)
        s.execute(update(SampleParent).values(name="bulk"))

    for fn in (delete_shared, upgrade, bulk_update):
        with pytest.raises(SharedLockedRowUpdate):
            uow(companies.a).run(fn)


def test_update_locked_row_may_be_updated(uow: UowFactory, companies: Companies) -> None:
    pid = seed_parent(uow, companies.a, "P")

    def ok(s: Session) -> int:
        p = lock_row(s, SampleParent, pid, LockMode.UPDATE)
        assert p is not None
        p.name = "changed"
        s.flush()
        return p.version

    assert uow(companies.a).run(ok) == 2


def test_lock_helper_respects_company_filter(uow: UowFactory, companies: Companies) -> None:
    pid_b = seed_parent(uow, companies.b, "B")
    assert (
        uow(companies.a).run(lambda s: lock_rows(s, SampleParent, [pid_b], LockMode.UPDATE)) == []
    )


def test_non_strict_mode_logs_instead_of_raising(
    app_database: Database,
    clock: FrozenClock,
    companies: Companies,
    uow: UowFactory,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """운영(env=prod) 동작: 위반을 오류 로그로 남기고 계속한다."""
    pid = seed_parent(uow, companies.a, "P")
    cid = _child(uow, companies, pid)
    work = UnitOfWork(
        app_database.session_factory,
        now=clock.now(),
        tenant=companies.a,
        lock_order=SAMPLE_LOCK_ORDER,
        strict_locks=False,
    )

    def wrong(s: Session) -> None:
        lock_row(s, SampleChild, cid, LockMode.UPDATE)
        lock_row(s, SampleParent, pid, LockMode.SHARE)

    with caplog.at_level(logging.ERROR, logger="chz_crm.locking"):
        work.run(wrong)
    assert work.last_scope is not None and len(work.last_scope.locks.violations) == 1
    assert any("잠금 순서 위반" in r.getMessage() for r in caplog.records)


def test_database_unit_of_work_is_strict_outside_prod(
    app_database: Database, clock: FrozenClock
) -> None:
    assert app_database.settings.env == "test"
    work = app_database.unit_of_work(now=clock.now(), tenant=None)
    assert work._strict_locks is True


def test_lock_helper_outside_unit_of_work_is_refused(app_database: Database) -> None:
    with app_database.session_factory() as s, pytest.raises(RuntimeError, match="Unit of Work"):
        lock_rows(s, SampleParent, [UUID(int=1)], LockMode.SHARE)
