"""F-05 인수 조건 7(백엔드 검토 §10.3): 소유자 지정은 같은 기업의 활성 membership만, 비활성화와 동시에 일어나도
비활성 소유자가 생기지 않는다 (독립 커넥션 동시성, `company_membership` 잠금 — rules §3.2).

동시성 판정 기준: 배정이 **성공했다면 그 커밋 시점에 대상 membership이 활성**이었다. 즉 두 순서만 가능하다.
- 비활성화가 먼저 잠그면(`FOR UPDATE`) 배정은 그 커밋을 기다린 뒤 최신 상태를 읽어 409 `INACTIVE_ASSIGNEE`.
- 배정이 먼저 잠그면(`FOR SHARE`) 비활성화가 배정의 커밋을 기다린다(배정은 활성 상태에서 끝난다).
대조군: 잠그지 않고 읽으면 비활성화 커밋 뒤에 배정이 성공해 비활성 소유자가 생긴다(이 테스트가 그 경합을 잡는다).
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import Engine, select, text
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0
from tests.rbac import sample
from tests.rbac.world import Member, Record, World

TIMEOUT = 15.0


def transfer(member: Member, record: Record, owner_user_id: UUID, version: int = 1) -> Any:
    return member.client.post(
        f"{sample.PREFIX}/{record.id}/actions/transfer",
        json={"ownerUserId": str(owner_user_id)},
        headers={"If-Match": f'"{version}"', "X-CSRF-Token": member.csrf},
    )


def owner_of(world: World, record: Record) -> UUID:
    tenant = TenantContext(company_id=record.company_id, user_id=world.system_user_id)
    owner: UUID = world.run_as(
        tenant,
        lambda s: s.scalars(
            select(sample.SampleAccount.owner_user_id).where(sample.SampleAccount.id == record.id)
        ).one(),
    )
    return owner


def membership_status(admin_engine: Engine, company_id: UUID, user_id: UUID) -> str:
    with admin_engine.connect() as conn:
        status: str = conn.execute(
            text("SELECT status FROM company_membership WHERE company_id = :c AND user_id = :u"),
            {"c": company_id, "u": user_id},
        ).scalar_one()
    return status


def lock_waiters(admin_engine: Engine) -> int:
    with admin_engine.connect() as conn:
        n: int = conn.execute(
            text(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                "AND wait_event_type = 'Lock'"
            )
        ).scalar_one()
    return n


def wait_for(predicate: Callable[[], bool], what: str) -> None:
    deadline = time.monotonic() + TIMEOUT
    while not predicate():
        if time.monotonic() > deadline:
            raise AssertionError(f"시간 초과: {what}")
        time.sleep(0.05)


def test_assignee_must_be_an_active_member_of_the_same_company(
    world: World, owner_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]]
) -> None:
    manager = world.member("A", "manager")
    record = world.make("f05_sample_account", manager.company_id, manager.user_id, "ACTIVE")
    inactive_id, _ = fresh_member("A", (iam.RoleCode.SALES_REP,))
    world.database.unit_of_work(now=T0, tenant=None).run(
        lambda s: iam.deactivate_membership(
            s, company_id=manager.company_id, user_id=inactive_id, now=T0
        )
    )
    other_company = world.member("B", "rep").user_id
    bodies = []
    unknown = UUID(int=7)
    for target in (other_company, inactive_id, unknown):
        res = transfer(manager, record, target)
        assert res.status_code == 409, (target, res.text)
        body = res.json()
        assert body["code"] == "INACTIVE_ASSIGNEE" and body["nextAction"] == "CHOOSE_ASSIGNEE"
        bodies.append({k: v for k, v in body.items() if k != "traceId"})
    # 다른 기업 사용자·비활성·없는 사용자를 구분하지 않는다(존재 노출 방지)
    assert bodies[0] == bodies[1] == bodies[2]
    assert owner_of(world, record) == manager.user_id

    rep2 = world.member("A", "rep2")
    res = transfer(manager, record, rep2.user_id)
    assert res.status_code == 200, res.text
    assert res.json()["ownerUserId"] == str(rep2.user_id)
    assert owner_of(world, record) == rep2.user_id


def test_deactivation_first_then_assignment_waits_and_is_rejected(
    world: World, admin_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]]
) -> None:
    """비활성화(FOR UPDATE)가 커밋 전에 잡고 있으면 배정은 기다렸다가 최신 상태(비활성)를 읽고 409."""
    manager = world.member("A", "manager")
    company = manager.company_id
    record = world.make("f05_sample_account", company, manager.user_id, "ACTIVE")
    target, _ = fresh_member("A", (iam.RoleCode.SALES_REP,))
    locked, release = threading.Event(), threading.Event()
    errors: list[BaseException] = []

    def deactivate() -> None:
        def fn(s: Session) -> None:
            assert iam.deactivate_membership(s, company_id=company, user_id=target, now=T0)
            locked.set()
            assert release.wait(TIMEOUT)

        try:
            world.database.unit_of_work(now=T0, tenant=None).run(fn)
        except BaseException as exc:
            errors.append(exc)
            locked.set()

    result: dict[str, Any] = {}
    t1 = threading.Thread(target=deactivate)
    t1.start()
    assert locked.wait(TIMEOUT) and not errors
    waiting_before = lock_waiters(admin_engine)
    t2 = threading.Thread(
        target=lambda: result.setdefault("res", transfer(manager, record, target))
    )
    t2.start()
    wait_for(lambda: lock_waiters(admin_engine) > waiting_before, "배정이 membership 잠금을 기다림")
    assert "res" not in result  # 아직 끝나지 않았다(잠금 대기)
    release.set()
    t1.join(TIMEOUT)
    t2.join(TIMEOUT)
    assert not errors, errors
    res = result["res"]
    assert res.status_code == 409 and res.json()["code"] == "INACTIVE_ASSIGNEE", res.text
    assert owner_of(world, record) == manager.user_id
    assert membership_status(admin_engine, company, target) == "INACTIVE"


def test_assignment_first_then_deactivation_waits_for_it(
    world: World, admin_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]]
) -> None:
    """배정(FOR SHARE)이 커밋 전에 잡고 있으면 비활성화가 기다린다 — 배정은 활성 상태에서 커밋된다."""
    manager = world.member("A", "manager")
    company = manager.company_id
    record = world.make("f05_sample_account", company, manager.user_id, "ACTIVE")
    target, _ = fresh_member("A", (iam.RoleCode.SALES_REP,))
    locked, release = threading.Event(), threading.Event()
    order: list[str] = []
    errors: list[BaseException] = []

    def assign() -> None:
        def fn(s: Session) -> None:
            iam.lock_assignable_member(s, company_id=company, user_id=target)
            obj = s.get(sample.SampleAccount, record.id)
            assert obj is not None
            obj.owner_user_id = target
            s.flush()
            locked.set()
            assert release.wait(TIMEOUT)
            order.append("assign-commit")

        try:
            world.run_as(TenantContext(company_id=company, user_id=manager.user_id), fn)
        except BaseException as exc:
            errors.append(exc)
            locked.set()

    def deactivate() -> None:
        try:
            done = world.database.unit_of_work(now=T0, tenant=None).run(
                lambda s: iam.deactivate_membership(s, company_id=company, user_id=target, now=T0)
            )
            order.append(f"deactivate-commit:{done}")
        except BaseException as exc:
            errors.append(exc)

    t1 = threading.Thread(target=assign)
    t1.start()
    assert locked.wait(TIMEOUT) and not errors
    waiting_before = lock_waiters(admin_engine)
    t2 = threading.Thread(target=deactivate)
    t2.start()
    wait_for(lambda: lock_waiters(admin_engine) > waiting_before, "비활성화가 배정 잠금을 기다림")
    assert order == []
    release.set()
    t1.join(TIMEOUT)
    t2.join(TIMEOUT)
    assert not errors, errors
    assert order == ["assign-commit", "deactivate-commit:True"]
    assert owner_of(world, record) == target


def test_control_unlocked_read_would_create_an_inactive_owner(
    world: World, admin_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]]
) -> None:
    """대조군: 잠그지 않고 상태만 읽으면(스냅샷 ACTIVE) 비활성화 커밋 뒤에도 배정이 성공한다 — 위 잠금이 막는 경합."""
    manager = world.member("A", "manager")
    company = manager.company_id
    record = world.make("f05_sample_account", company, manager.user_id, "ACTIVE")
    target, _ = fresh_member("A", (iam.RoleCode.SALES_REP,))
    read_done, deactivated = threading.Event(), threading.Event()
    errors: list[BaseException] = []

    def naive_assign() -> None:
        def fn(s: Session) -> None:
            status = s.execute(
                text(
                    "SELECT status FROM company_membership WHERE company_id = :c AND user_id = :u"
                ),
                {"c": company, "u": target},
            ).scalar_one()
            read_done.set()
            assert deactivated.wait(TIMEOUT)
            if status == "ACTIVE":  # 잠그지 않은 판정
                obj = s.get(sample.SampleAccount, record.id)
                assert obj is not None
                obj.owner_user_id = target
                s.flush()

        try:
            world.run_as(TenantContext(company_id=company, user_id=manager.user_id), fn)
        except BaseException as exc:
            errors.append(exc)
            read_done.set()

    t1 = threading.Thread(target=naive_assign)
    t1.start()
    assert read_done.wait(TIMEOUT) and not errors
    world.database.unit_of_work(now=T0, tenant=None).run(
        lambda s: iam.deactivate_membership(s, company_id=company, user_id=target, now=T0)
    )
    deactivated.set()
    t1.join(TIMEOUT)
    assert not errors, errors
    # 비활성화가 먼저 커밋됐는데도 배정이 성공했다 = 비활성 소유자
    assert owner_of(world, record) == target
    assert membership_status(admin_engine, company, target) == "INACTIVE"


@pytest.mark.parametrize("round_", range(5))
def test_concurrent_deactivation_and_assignment_never_leave_an_inactive_owner(
    world: World, admin_engine: Engine, fresh_member: Callable[..., tuple[UUID, str]], round_: int
) -> None:
    """동시에 출발시켜(순서 강제 없음) 결과가 두 가능한 순서 중 하나와 일치하는지 본다: 배정 409 + 소유자 그대로
    (비활성화가 먼저) 또는 배정 200 + 새 소유자(배정이 먼저, 비활성화는 그 커밋을 기다림). 교착·오류 없음.
    각 순서의 잠금 대기는 위 두 결정적 테스트가 보인다."""
    manager = world.member("A", "manager")
    company = manager.company_id
    record = world.make("f05_sample_account", company, manager.user_id, "ACTIVE")
    target, _ = fresh_member("A", (iam.RoleCode.SALES_REP,))
    start = threading.Barrier(2)
    result: dict[str, Any] = {}

    def assign() -> None:
        start.wait(TIMEOUT)
        result["res"] = transfer(manager, record, target)

    def deactivate() -> None:
        start.wait(TIMEOUT)
        world.database.unit_of_work(now=T0, tenant=None).run(
            lambda s: iam.deactivate_membership(s, company_id=company, user_id=target, now=T0)
        )

    threads = [threading.Thread(target=assign), threading.Thread(target=deactivate)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(TIMEOUT)
    res = result["res"]
    assert membership_status(admin_engine, company, target) == "INACTIVE"
    if res.status_code == 409:
        assert res.json()["code"] == "INACTIVE_ASSIGNEE"
        assert owner_of(world, record) == manager.user_id
    else:
        assert res.status_code == 200, res.text
        assert owner_of(world, record) == target
