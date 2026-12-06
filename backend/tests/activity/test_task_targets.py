"""V4 연결 대상의 종결 상태 (Domain Expert 판정·PM 결정): 활동은 허용, 새 Task는 거부.

네 종결 상태 — 전환 완료(CONVERTED)·부적격(DISQUALIFIED) Lead, 성공(WON)·실패(LOST) 영업기회 — 마다
(활동 허용, 새 Task 409 `TASK_TARGET_CLOSED`)를 확인한다. 거부는 새 Task 생성에만 적용하고
이미 있던 Task는 그대로 처리한다.
연결 대상이 여럿이면 그중 하나라도 종결이면 거부한다.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest

from chz_crm.modules.sales import public as sales
from chz_crm.shared.model import new_id
from tests.activity.conftest import (
    ACTIVITIES,
    TASKS,
    Rig,
    User,
    create_account,
    create_activity,
    create_task,
    if_match,
)
from tests.lead.conftest import act as lead_act
from tests.lead.conftest import advance, code_id, convert_body, create_lead, key
from tests.sales.conftest import code_id as sales_code_id
from tests.sales.conftest import create_opportunity

OPPS = "/api/v1/opportunities"


def _closed_lead(rig: Rig, rep: User, state: str) -> tuple[dict[str, Any], str | None]:
    """(Lead, 전환으로 생긴 영업기회 id 또는 None)."""
    lead = create_lead(rep)
    if state == "DISQUALIFIED":
        reason = code_id(rig.env, "A", "DISQUALIFY_REASON", "NO_NEED")
        res = lead_act(rep, lead, "disqualify", {"reasonCode": reason})
        assert res.status_code == 200, res.text
        return res.json(), None
    ready = advance(rep, lead, "start-contact", "qualify")
    done = lead_act(rep, ready, "convert", convert_body(), key())
    assert done.status_code == 200, done.text
    body = done.json()
    assert body["status"] == "CONVERTED"
    return body, body["conversion"]["opportunity"]["id"]


def _closed_opportunity(rig: Rig, rep: User, state: str) -> dict[str, Any]:
    opp = create_opportunity(rep, create_account(rep)["id"])
    if state == "LOST":
        res = rep.post(
            f"{OPPS}/{opp['id']}/actions/lose",
            json={"lossReasonCode": sales_code_id(rig.env, rep, "LOSS_REASON", "PRICE")},
            headers=if_match(opp["version"]),
        )
        assert res.status_code == 200, res.text
    else:
        rig.env.database.unit_of_work(
            now=datetime(2026, 11, 30, tzinfo=UTC), tenant=rep.tenant
        ).run(
            lambda s: sales.mark_won(
                s, UUID(opp["id"]), won_quotation_revision_id=new_id(), won_amount=Decimal("1000")
            )
        )
    body: dict[str, Any] = rep.get(f"{OPPS}/{opp['id']}").json()
    assert body["status"] == state
    return body


def _task_body(**link: Any) -> dict[str, Any]:
    return {"title": "후속 작업", "dueDate": "2026-12-10", **link}


@pytest.mark.parametrize("state", ["CONVERTED", "DISQUALIFIED"])
def test_closed_lead_allows_activities_and_rejects_new_tasks(rig: Rig, state: str) -> None:
    rep = rig.user("A", "rep")
    lead, opp_id = _closed_lead(rig, rep, state)
    # 활동은 사후 기록할 수 있고 Lead 상태는 그대로다
    activity = create_activity(rep, leadId=lead["id"], subject=f"{state} 뒤 사후 기록")
    assert activity["lead"]["id"] == lead["id"]
    assert rep.get(f"/api/v1/leads/{lead['id']}").json()["status"] == state
    # 새 Task는 거부
    res = rep.post(TASKS, json=_task_body(leadId=lead["id"]))
    assert res.status_code == 409, res.text
    body = res.json()
    assert body["code"] == "TASK_TARGET_CLOSED" and body["nextAction"] == "CHOOSE_OPEN_TARGET"
    if state == "CONVERTED":
        # 전환된 Lead의 후속 작업은 연결된 진행 중 영업기회에 등록한다 — 그 기회를 안내한다
        assert [r["id"] for r in body["related"]] == [opp_id] and body["related"][0][
            "type"
        ] == "opportunity"
        ok = create_task(rep, opportunityId=opp_id)
        assert ok["opportunity"]["id"] == opp_id
    else:
        assert body["related"] == []
    # 거부된 요청은 아무 Task도 만들지 않는다
    listed = rep.get(TASKS, leadId=lead["id"], pageSize=200).json()
    assert listed["total"] == 0


@pytest.mark.parametrize("state", ["WON", "LOST"])
def test_closed_opportunity_allows_activities_and_rejects_new_tasks(rig: Rig, state: str) -> None:
    rep = rig.user("A", "rep")
    opp = _closed_opportunity(rig, rep, state)
    activity = create_activity(rep, opportunityId=opp["id"], subject=f"{state} 뒤 사후 기록")
    assert (
        activity["opportunity"]["id"] == opp["id"]
        and activity["account"]["id"] == opp["account"]["id"]
    )
    assert rep.get(f"{OPPS}/{opp['id']}").json()["status"] == state
    res = rep.post(TASKS, json=_task_body(opportunityId=opp["id"]))
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "TASK_TARGET_CLOSED"
    assert res.json()["nextAction"] == "CHOOSE_OPEN_TARGET"
    # 고객에 직접 거는 Task는 종결 기회와 무관하게 만들 수 있다(고객은 종결 상태가 없다)
    assert create_task(rep, accountId=opp["account"]["id"])["account"]["id"] == opp["account"]["id"]
    assert rep.get(TASKS, opportunityId=opp["id"], pageSize=200).json()["total"] == 0


def test_any_closed_target_among_several_rejects_the_new_task(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    lead, opp_id = _closed_lead(rig, rep, "CONVERTED")
    assert opp_id is not None
    res = rep.post(TASKS, json=_task_body(leadId=lead["id"], opportunityId=opp_id))
    assert res.status_code == 409 and res.json()["code"] == "TASK_TARGET_CLOSED"
    open_lead = create_lead(rep)
    lost = _closed_opportunity(rig, rep, "LOST")
    res = rep.post(TASKS, json=_task_body(leadId=open_lead["id"], opportunityId=lost["id"]))
    assert res.status_code == 409 and res.json()["code"] == "TASK_TARGET_CLOSED"
    # 진행 중인 대상끼리는 허용
    live = create_opportunity(rep, create_account(rep)["id"])
    ok = create_task(rep, leadId=open_lead["id"], opportunityId=live["id"])
    assert ok["lead"]["id"] == open_lead["id"] and ok["opportunity"]["id"] == live["id"]


def test_existing_tasks_stay_operable_after_the_target_closes(rig: Rig) -> None:
    rep, manager, rep2 = rig.user("A", "rep"), rig.user("A", "manager"), rig.user("A", "rep2")
    opp = create_opportunity(rep, create_account(rep)["id"])
    tasks = [create_task(rep, opportunityId=opp["id"]) for _ in range(4)]
    lost = rep.post(
        f"{OPPS}/{opp['id']}/actions/lose",
        json={"lossReasonCode": sales_code_id(rig.env, rep, "LOSS_REASON", "PRICE")},
        headers=if_match(opp["version"]),
    )
    assert lost.status_code == 200, lost.text
    complete, cancel, change_due, reassign = tasks
    assert (
        rep.post(
            f"{TASKS}/{complete['id']}/actions/complete", headers=if_match(complete["version"])
        ).status_code
        == 200
    )
    assert (
        rep.post(
            f"{TASKS}/{cancel['id']}/actions/cancel",
            json={"reason": "기회 종료"},
            headers=if_match(cancel["version"]),
        ).status_code
        == 200
    )
    assert (
        rep.post(
            f"{TASKS}/{change_due['id']}/actions/change-due",
            json={"dueDate": "2026-12-30"},
            headers=if_match(change_due["version"]),
        ).status_code
        == 200
    )
    moved = manager.post(
        f"{TASKS}/{reassign['id']}/actions/reassign",
        json={"ownerUserId": str(rep2.user_id)},
        headers=if_match(reassign["version"]),
    )
    assert moved.status_code == 200, moved.text


def test_open_targets_accept_both(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    lead = create_lead(rep)
    opp = create_opportunity(rep, create_account(rep)["id"])
    assert create_activity(rep, leadId=lead["id"])["lead"]["id"] == lead["id"]
    assert create_task(rep, leadId=lead["id"])["lead"]["id"] == lead["id"]
    assert create_activity(rep, opportunityId=opp["id"])["opportunity"]["id"] == opp["id"]
    assert create_task(rep, opportunityId=opp["id"])["opportunity"]["id"] == opp["id"]
    assert rep.get(ACTIVITIES, leadId=lead["id"]).json()["items"]
