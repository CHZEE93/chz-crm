"""V4-BE-b 단건 `availableActions`의 `log-activity`·`add-task` (api §3.1).

핵심 계약: **가능이라고 한 것은 실제 요청도 통과하고, 불가라고 한 것은 실제 요청이 같은 코드로 거부된다.**
대상 종류(고객·담당자·Lead·영업기회) × 상태 전수로 단건 응답의 행위와 실제 `POST /activities`·`POST /tasks`를 대조한다.
권한이 없는 행위는 목록에서 빠지고, 훅 구현이 없으면 두 행위는 나타나지 않는다.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import event
from sqlalchemy.engine import Engine

from chz_crm.composition import HOOK_POINTS
from chz_crm.modules.customer.application import present as customer_present
from chz_crm.modules.sales import public as sales
from chz_crm.modules.sales.application import lead_present, opportunity_present
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.model import new_id
from tests.activity.conftest import (
    ACTIVITIES,
    TASKS,
    Rig,
    User,
    create_account,
    create_contact,
    if_match,
)
from tests.activity.test_task_targets import _closed_lead, _closed_opportunity
from tests.lead.conftest import advance, create_lead
from tests.sales.conftest import create_opportunity

ACCOUNTS = "/api/v1/accounts"
CONTACTS = "/api/v1/contacts"
LEADS = "/api/v1/leads"
OPPS = "/api/v1/opportunities"
LOG, ADD = "log-activity", "add-task"


def _actions(res: Any) -> dict[str, tuple[bool, str | None]]:
    assert res.status_code == 200, res.text
    return {a["action"]: (a["enabled"], a["reasonCode"]) for a in res.json()["availableActions"]}


def _archive(rig: Rig, account_id: str) -> None:
    manager = rig.user("A", "manager")
    res = manager.post(f"{ACCOUNTS}/{account_id}/actions/archive", headers=if_match(1))
    assert res.status_code == 200, res.text


def _verify(
    user: User,
    link: dict[str, Any],
    actions: dict[str, tuple[bool, str | None]],
    *,
    with_task: bool = True,
) -> None:
    """단건이 말한 행위를 실제 생성 요청으로 대조한다."""
    requests: list[tuple[str, str, dict[str, Any]]] = [
        (LOG, ACTIVITIES, {"activityType": "CALL", "subject": "가상 통화", **link})
    ]
    if with_task:
        requests.append((ADD, TASKS, {"title": "가상 작업", "dueDate": "2026-12-10", **link}))
    else:
        assert ADD not in actions
    for action, path, body in requests:
        enabled, reason = actions[action]
        res = user.post(path, json=body)
        if enabled:
            assert reason is None
            assert res.status_code == 201, (action, link, res.text)
        else:
            assert reason is not None
            assert res.status_code == 409, (action, link, res.text)
            assert res.json()["code"] == reason, (action, link, res.json())


# ---------------------------------------------------------------- 고객


def test_account_states(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    active = create_account(rep)
    actions = _actions(rep.get(f"{ACCOUNTS}/{active['id']}"))
    assert actions[LOG] == (True, None) and actions[ADD] == (True, None)
    _verify(rep, {"accountId": active["id"]}, actions)

    archived = create_account(rep)
    _archive(rig, archived["id"])
    actions = _actions(rep.get(f"{ACCOUNTS}/{archived['id']}"))
    assert actions[LOG] == (False, "ACCOUNT_ARCHIVED") and actions[ADD] == (
        False,
        "ACCOUNT_ARCHIVED",
    )
    _verify(rep, {"accountId": archived["id"]}, actions)


# ---------------------------------------------------------------- 담당자 (활동만)


def test_contact_states(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    active = create_contact(rep, account["id"])
    actions = _actions(rep.get(f"{CONTACTS}/{active['id']}"))
    assert actions[LOG] == (True, None) and ADD not in actions
    _verify(rep, {"contactId": active["id"]}, actions, with_task=False)

    inactive = create_contact(rep, account["id"])
    off = rep.post(
        f"{CONTACTS}/{inactive['id']}/actions/deactivate",
        json={"reason": "이직"},
        headers=if_match(1),
    )
    assert off.status_code == 200, off.text
    actions = _actions(rep.get(f"{CONTACTS}/{inactive['id']}"))
    assert actions[LOG] == (False, "CONTACT_NOT_IN_ACCOUNT") and ADD not in actions
    _verify(rep, {"contactId": inactive["id"]}, actions, with_task=False)

    # 보관 고객이 담당자 상태보다 먼저 거부된다(잠금 단계)
    gone = create_account(rep)
    c_active = create_contact(rep, gone["id"])
    c_off = create_contact(rep, gone["id"])
    assert (
        rep.post(
            f"{CONTACTS}/{c_off['id']}/actions/deactivate",
            json={"reason": "이직"},
            headers=if_match(1),
        ).status_code
        == 200
    )
    _archive(rig, gone["id"])
    for contact in (c_active, c_off):
        actions = _actions(rep.get(f"{CONTACTS}/{contact['id']}"))
        assert actions[LOG] == (False, "ACCOUNT_ARCHIVED") and ADD not in actions
        _verify(rep, {"contactId": contact["id"]}, actions, with_task=False)


# ---------------------------------------------------------------- Lead


@pytest.mark.parametrize("state", ["NEW", "CONTACTING", "QUALIFIED", "CONVERTED", "DISQUALIFIED"])
def test_lead_states(rig: Rig, state: str) -> None:
    rep = rig.user("A", "rep")
    if state in ("CONVERTED", "DISQUALIFIED"):
        lead, _ = _closed_lead(rig, rep, state)
    else:
        lead = create_lead(rep)
        steps = {
            "NEW": (),
            "CONTACTING": ("start-contact",),
            "QUALIFIED": ("start-contact", "qualify"),
        }
        lead = advance(rep, lead, *steps[state]) if steps[state] else lead
    res = rep.get(f"{LEADS}/{lead['id']}")
    assert res.json()["status"] == state
    actions = _actions(res)
    closed = state in ("CONVERTED", "DISQUALIFIED")
    assert actions[LOG] == (True, None)  # 종결 Lead에도 활동은 사후 기록한다
    assert actions[ADD] == ((False, "TASK_TARGET_CLOSED") if closed else (True, None))
    _verify(rep, {"leadId": lead["id"]}, actions)


# ---------------------------------------------------------------- 영업기회 × 고객 상태


def _won(rig: Rig, rep: User, opp: dict[str, Any]) -> None:
    rig.env.database.unit_of_work(now=datetime(2026, 11, 30, tzinfo=UTC), tenant=rep.tenant).run(
        lambda s: sales.mark_won(
            s, UUID(opp["id"]), won_quotation_revision_id=new_id(), won_amount=Decimal("1000")
        )
    )


@pytest.mark.parametrize("archived", [False, True], ids=["active-account", "archived-account"])
@pytest.mark.parametrize("state", ["OPEN", "WON", "LOST"])
def test_opportunity_states(rig: Rig, state: str, archived: bool) -> None:
    rep = rig.user("A", "rep")
    if state == "OPEN":
        if archived:
            pytest.skip("열린 기회가 있으면 고객을 보관할 수 없다(ACCOUNT_HAS_OPEN_WORK)")
        opp = create_opportunity(rep, create_account(rep)["id"])
    else:
        opp = _closed_opportunity(rig, rep, state)
    if archived:
        _archive(rig, opp["account"]["id"])
    res = rep.get(f"{OPPS}/{opp['id']}")
    assert res.json()["status"] == state
    actions = _actions(res)
    if archived:
        assert actions[LOG] == (False, "ACCOUNT_ARCHIVED")
        assert actions[ADD] == (False, "ACCOUNT_ARCHIVED")  # 보관이 종결 상태보다 먼저 거부된다
    else:
        assert actions[LOG] == (True, None)
        assert actions[ADD] == ((True, None) if state == "OPEN" else (False, "TASK_TARGET_CLOSED"))
    _verify(rep, {"opportunityId": opp["id"]}, actions)


# ---------------------------------------------------------------- 권한·훅·쿼리 수


def test_missing_permission_removes_the_actions(rig: Rig) -> None:
    """운영 관리자·연동 운영자는 활동·Task 생성 권한이 없다 → 목록에서 빠지고 실제 요청은 403."""
    rep, admin = rig.user("A", "rep"), rig.user("A", "admin")
    account = create_account(rep)
    for user in (admin, rig.user("A", "integration")):
        res = user.get(f"{ACCOUNTS}/{account['id']}")
        if res.status_code == 200 and res.json().get("accessLevel") == "FULL":
            names = {a["action"] for a in res.json()["availableActions"]}
            assert LOG not in names and ADD not in names
        res = user.post(
            ACTIVITIES, json={"activityType": "CALL", "subject": "x", "accountId": account["id"]}
        )
        assert res.status_code == 403, res.text
    # 영업 관리자(COMPANY 범위)는 남의 고객에도 둘 다 받는다
    manager = rig.user("A", "manager")
    actions = _actions(manager.get(f"{ACCOUNTS}/{account['id']}"))
    assert actions[LOG] == (True, None) and actions[ADD] == (True, None)


def test_without_hook_implementation_the_actions_do_not_appear() -> None:
    empty = HookRegistry(HOOK_POINTS)
    none: Any = None
    assert customer_present.related_actions(none, none, empty, account=none) == []
    assert customer_present.related_actions(none, none, empty, contact=none) == []
    assert lead_present.related_actions(none, none, none, empty) == []
    assert opportunity_present.related_actions(none, none, none, empty) == []
    # 훅 레지스트리가 없는 호출(예: 도구)도 마찬가지
    assert customer_present.related_actions(none, none, None, account=none) == []


def _count(fn: Callable[[], Any]) -> int:
    statements: list[str] = []

    def before(*args: Any) -> None:
        statements.append(str(args[2]))

    event.listen(Engine, "before_cursor_execute", before)
    try:
        fn()
    finally:
        event.remove(Engine, "before_cursor_execute", before)
    return len(statements)


def test_extra_queries_per_detail(rig: Rig, monkeypatch: pytest.MonkeyPatch) -> None:
    """단건에 더해지는 쿼리: 고객·담당자·Lead 0건, 영업기회 1건(고객 보관 확인). 목록은 훅을 부르지 않는다."""
    from chz_crm.modules.activity.application.hooks import RelatedActions

    rep = rig.user("A", "rep")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])
    lead = create_lead(rep)
    opp = create_opportunity(rep, account["id"])
    paths = {
        "account": f"{ACCOUNTS}/{account['id']}",
        "contact": f"{CONTACTS}/{contact['id']}",
        "lead": f"{LEADS}/{lead['id']}",
        "opportunity": f"{OPPS}/{opp['id']}",
    }
    with_hook = {k: _count(lambda p=p: rep.get(p)) for k, p in paths.items()}
    for name in ("account_actions", "contact_actions", "lead_actions", "opportunity_actions"):
        monkeypatch.setattr(RelatedActions, name, lambda *a, **k: [])
    without = {k: _count(lambda p=p: rep.get(p)) for k, p in paths.items()}
    extra = {k: with_hook[k] - without[k] for k in paths}
    assert extra == {"account": 0, "contact": 0, "lead": 0, "opportunity": 1}, extra
    # 목록은 훅 유무와 무관
    for path in (ACCOUNTS, CONTACTS, LEADS, OPPS):
        assert "availableActions" not in str(rep.get(path).json()["items"])
