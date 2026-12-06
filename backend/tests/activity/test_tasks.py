"""V4 Task API: 기한(기업 시간대 자정)·지연 경계·구간·완료/취소 종결·기한 변경·재배정·권한 (C-05)."""

from __future__ import annotations

import threading
import time
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest

from chz_crm.modules.iam import public as iam
from tests.activity.conftest import (
    NOW,
    TASKS,
    Rig,
    User,
    activity_audit,
    create_account,
    create_task,
    if_match,
    new_key,
    unique_name,
)
from tests.conftest import T0
from tests.rbac.conftest import add_member

# 2026-11-30 12:00 KST(월요일). 기업 시간대는 Asia/Seoul(UTC+9).


def _get(user: User, task: dict[str, Any]) -> dict[str, Any]:
    res = user.get(f"{TASKS}/{task['id']}")
    assert res.status_code == 200, res.text
    out: dict[str, Any] = res.json()
    return out


def _act(user: User, task: dict[str, Any], verb: str, body: Any = None) -> Any:
    return user.post(
        f"{TASKS}/{task['id']}/actions/{verb}", json=body, headers=if_match(task["version"])
    )


def _utc(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone(UTC)


# ---------------------------------------------------------------- 기한·지연 경계


def test_date_only_due_is_next_midnight_in_company_timezone(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    task = create_task(rep, dueDate="2026-11-29")
    # Asia/Seoul 11월 29일 기한 → 11월 30일 00:00 KST = 11월 29일 15:00Z부터 지연
    assert _utc(task["dueAt"]) == datetime(2026, 11, 29, 15, 0, tzinfo=UTC)
    assert task["dueDateOnly"] is True and task["dueDate"] == "2026-11-29"
    assert task["status"] == "OPEN" and task["completedAt"] is None and task["cancelReason"] is None
    try:
        rig.at(datetime(2026, 11, 29, 14, 59, 59, tzinfo=UTC))
        before = _get(rep, task)
        assert before["isOverdue"] is False and before["dueBucket"] == "TODAY"
        rig.at(datetime(2026, 11, 29, 15, 0, 0, tzinfo=UTC))
        at_boundary = _get(rep, task)
        assert at_boundary["isOverdue"] is True and at_boundary["dueBucket"] == "OVERDUE"
        # 목록의 서버 계산·필터도 같은 경계
        listed = rep.get(TASKS, dueBucket="OVERDUE", pageSize=200).json()["items"]
        assert task["id"] in {t["id"] for t in listed}
    finally:
        rig.reset()


def test_timed_due_is_overdue_exactly_at_the_time(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    task = create_task(rep, dueDate=None, dueAt="2026-12-01T05:00:00Z")
    assert task["dueDateOnly"] is False and task["dueDate"] is None
    assert _utc(task["dueAt"]) == datetime(2026, 12, 1, 5, 0, tzinfo=UTC)
    try:
        rig.at(datetime(2026, 12, 1, 4, 59, 59, tzinfo=UTC))
        assert _get(rep, task)["isOverdue"] is False
        rig.at(datetime(2026, 12, 1, 5, 0, 0, tzinfo=UTC))
        assert _get(rep, task)["isOverdue"] is True
    finally:
        rig.reset()


def test_due_input_must_be_exactly_one_of_date_or_time(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    neither = rep.post(TASKS, json={"title": "기한 없음"})
    assert neither.status_code == 422
    assert [(e["field"], e["code"]) for e in neither.json()["errors"]] == [("dueDate", "REQUIRED")]
    both = rep.post(
        TASKS, json={"title": "둘 다", "dueDate": "2026-12-01", "dueAt": "2026-12-01T00:00:00Z"}
    )
    assert both.status_code == 422
    assert [e["field"] for e in both.json()["errors"]] == ["dueAt"]
    naive = rep.post(TASKS, json={"title": "시간대 없음", "dueAt": "2026-12-01T00:00:00"})
    assert naive.status_code == 422
    blank = rep.post(TASKS, json={"title": "   ", "dueDate": "2026-12-01"})
    assert {(e["field"], e["code"]) for e in blank.json()["errors"]} == {("title", "REQUIRED")}


def test_due_bucket_filter_matches_the_computed_field(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    cases = {
        "overdue": ({"dueDate": "2026-11-29"}, "OVERDUE"),
        "today-date": ({"dueDate": "2026-11-30"}, "TODAY"),  # 12/1 00:00 KST부터 지연
        "today-late": ({"dueDate": None, "dueAt": "2026-11-30T14:59:59Z"}, "TODAY"),
        "today-midnight": ({"dueDate": None, "dueAt": "2026-11-30T15:00:00Z"}, "TODAY"),
        "week": ({"dueDate": "2026-12-01"}, "THIS_WEEK"),
        "week-end": (
            {"dueDate": "2026-12-06"},
            "THIS_WEEK",
        ),  # 일요일: 12/7 00:00 KST가 이번 주의 끝
        "later": ({"dueDate": "2026-12-07"}, "LATER"),
    }
    made = {
        name: create_task(rep, accountId=account["id"], title=name, **fields)
        for name, (fields, _) in cases.items()
    }
    closed = create_task(rep, accountId=account["id"], title="종결", dueDate="2026-11-20")
    assert _act(rep, closed, "complete").status_code == 200
    for name, (_, bucket) in cases.items():
        assert made[name]["dueBucket"] == bucket, name
        assert made[name]["isOverdue"] is (bucket == "OVERDUE")
    for bucket in ("OVERDUE", "TODAY", "THIS_WEEK", "LATER"):
        items = rep.get(TASKS, accountId=account["id"], dueBucket=bucket, pageSize=200).json()[
            "items"
        ]
        assert {i["title"] for i in items} == {n for n, (_, b) in cases.items() if b == bucket}
        assert all(i["dueBucket"] == bucket for i in items)
    done = rep.get(TASKS, accountId=account["id"], status="DONE").json()["items"]
    assert [t["title"] for t in done] == ["종결"]
    assert done[0]["isOverdue"] is False and done[0]["dueBucket"] is None
    assert rep.get(TASKS, dueBucket="SOON").status_code == 400
    # 정렬: 마감 시각 오름차순, 동률은 id 오름차순
    ordered = rep.get(TASKS, accountId=account["id"], status="OPEN", pageSize=200).json()["items"]
    keys = [(_utc(i["dueAt"]), i["id"]) for i in ordered]
    assert keys == sorted(keys)


# ---------------------------------------------------------------- 완료·취소·종결


def test_complete_records_server_time_and_closes_the_task(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    task = create_task(rep)
    try:
        rig.at(datetime(2026, 12, 2, 1, 2, 3, tzinfo=UTC))
        res = _act(rep, task, "complete")
    finally:
        rig.reset()
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "DONE" and _utc(body["completedAt"]) == datetime(
        2026, 12, 2, 1, 2, 3, tzinfo=UTC
    )
    assert body["isOverdue"] is False and body["dueBucket"] is None and body["version"] == 2
    assert {a["action"]: (a["enabled"], a["reasonCode"]) for a in body["availableActions"]} == {
        "update": (False, "TASK_CLOSED"),
        "complete": (False, "TASK_CLOSED"),
        "cancel": (False, "TASK_CLOSED"),
        "change-due": (False, "TASK_CLOSED"),
    }
    audit = activity_audit(rig.env, rep, task["id"])
    assert [a for a, _ in audit] == ["task.create", "task.complete"]
    assert audit[1][1]["status"] == ["OPEN", "DONE"]


def test_cancel_needs_a_reason_and_closed_tasks_reject_every_change(rig: Rig) -> None:
    rep, manager, rep2 = rig.user("A", "rep"), rig.user("A", "manager"), rig.user("A", "rep2")
    task = create_task(rep)
    for reason in (None, "", "   "):
        res = _act(rep, task, "cancel", {"reason": reason} if reason is not None else {})
        assert res.status_code == 422, res.text
    blank = _act(rep, task, "cancel", {"reason": "   "})
    assert blank.json()["errors"][0]["code"] == "REASON_REQUIRED"
    res = _act(rep, task, "cancel", {"reason": " 고객이 취소 "})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "CANCELLED" and body["cancelReason"] == "고객이 취소"
    assert body["completedAt"] is None
    assert [a for a, _ in activity_audit(rig.env, rep, task["id"])] == [
        "task.create",
        "task.cancel",
    ]
    closed = _get(rep, task)
    attempts = [
        _act(rep, closed, "complete"),
        _act(rep, closed, "cancel", {"reason": "또 취소"}),
        _act(rep, closed, "change-due", {"dueDate": "2026-12-20"}),
        _act(manager, closed, "reassign", {"ownerUserId": str(rep2.user_id)}),
        rep.patch(
            f"{TASKS}/{closed['id']}", json={"title": "수정"}, headers=if_match(closed["version"])
        ),
    ]
    for res in attempts:
        assert res.status_code == 409, res.text
        assert (
            res.json()["code"] == "TASK_CLOSED" and res.json()["nextAction"] == "CREATE_FOLLOW_UP"
        )
    assert _get(rep, closed)["version"] == closed["version"], "거부된 요청은 아무것도 바꾸지 않는다"
    # 다시 해야 하면 원본 참조를 남긴 새 Task
    follow = create_task(rep, reopenedFromTaskId=closed["id"])
    assert follow["reopenedFromTaskId"] == closed["id"] and follow["status"] == "OPEN"
    open_one = create_task(rep)
    bad = rep.post(
        TASKS,
        json={
            "title": "열린 것에서",
            "dueDate": "2026-12-20",
            "reopenedFromTaskId": open_one["id"],
        },
    )
    assert bad.status_code == 422
    assert bad.json()["errors"][0]["field"] == "reopenedFromTaskId"


def test_only_one_of_two_concurrent_closes_wins(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    other = rig.env.relogin(rep)
    task = create_task(rep)
    results: list[Any] = [None, None]

    def run(i: int, user: User, verb: str, body: Any) -> None:
        results[i] = _act(user, task, verb, body)

    threads = [
        threading.Thread(target=run, args=(0, rep, "complete", None)),
        threading.Thread(target=run, args=(1, other, "cancel", {"reason": "동시"})),
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    codes = sorted(r.status_code for r in results)
    assert codes[0] == 200 and codes[1] in (409, 412), [r.text for r in results]
    final = _get(rep, task)
    assert final["status"] in ("DONE", "CANCELLED") and final["version"] == 2


# ---------------------------------------------------------------- 기한 변경·제목 수정


def test_owner_changes_due_and_audit_keeps_old_and_new(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    task = create_task(rep, dueDate="2026-12-10")
    res = _act(rep, task, "change-due", {"dueAt": "2026-12-15T01:00:00Z"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["dueDateOnly"] is False and _utc(body["dueAt"]) == datetime(
        2026, 12, 15, 1, 0, tzinfo=UTC
    )
    audit = activity_audit(rig.env, rep, task["id"])
    assert audit[-1][0] == "task.change_due"
    old, new = audit[-1][1]["due_at"]
    assert _utc(old) == datetime(2026, 12, 10, 15, 0, tzinfo=UTC) and _utc(new) == datetime(
        2026, 12, 15, 1, 0, tzinfo=UTC
    )
    # 지연을 즉시 다시 판정한다: 과거로 바꾸면 곧바로 지연
    late = _act(rep, body, "change-due", {"dueDate": "2026-11-01"})
    assert late.json()["isOverdue"] is True and late.json()["dueBucket"] == "OVERDUE"
    # 남의 Task는 같은 404, 영업 관리자는 바꿀 수 있다. 두 값을 함께 보내면 422
    current = _get(rep, task)
    assert _act(rep2, current, "change-due", {"dueDate": "2026-12-20"}).status_code == 404
    assert _act(manager, current, "change-due", {"dueDate": "2026-12-20"}).status_code == 200
    both = _act(
        rep,
        _get(rep, task),
        "change-due",
        {"dueDate": "2026-12-20", "dueAt": "2026-12-20T00:00:00Z"},
    )
    assert both.status_code == 422


def test_title_and_description_patch_only_while_open(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    task = create_task(rep, description="처음 설명")
    url = f"{TASKS}/{task['id']}"
    res = rep.patch(url, json={"title": " 새 제목 ", "description": None}, headers=if_match(1))
    assert res.status_code == 200, res.text
    assert res.json()["title"] == "새 제목" and res.json()["description"] is None
    assert rep.patch(url, json={"title": "  "}, headers=if_match(2)).status_code == 422
    assert (
        rep.patch(url, json={"status": "DONE"}, headers=if_match(2)).status_code == 422
    )  # 상태는 PATCH 불가
    assert (
        rep.patch(url, json={"ownerUserId": str(rep.user_id)}, headers=if_match(2)).status_code
        == 422
    )


# ---------------------------------------------------------------- 담당자 지정·재배정


def _fresh_member(rig: Rig, company: str = "A") -> tuple[UUID, str]:
    env = rig.env
    return add_member(
        env.owner_engine,
        env.database,
        env.system_user_id,
        company_id=env.companies[company],
        roles=(iam.RoleCode.SALES_REP,),
        prefix=f"act-extra-{company.lower()}",
    )


def _deactivate(rig: Rig, company: str, user_id: UUID) -> None:
    rig.env.database.unit_of_work(now=T0, tenant=None).run(
        lambda s: iam.deactivate_membership(
            s, company_id=rig.env.companies[company], user_id=user_id, now=T0
        )
    )


def test_create_assignment_rules(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    own = create_task(rep)
    assert own["owner"]["id"] == str(rep.user_id) and own["owner"]["name"]
    # 영업 담당자는 본인 배정만
    denied = rep.post(
        TASKS, json={"title": "남에게", "dueDate": "2026-12-10", "ownerUserId": str(rep2.user_id)}
    )
    assert denied.status_code == 403 and denied.json()["code"] == "FORBIDDEN"
    # 영업 관리자는 같은 기업의 활성 사용자에게 배정
    given = create_task(manager, ownerUserId=str(rep2.user_id))
    assert given["owner"]["id"] == str(rep2.user_id)
    assert rep2.get(f"{TASKS}/{given['id']}").status_code == 200
    assert rep.get(f"{TASKS}/{given['id']}").status_code == 404, (
        "연결·소유와 무관하게 타인 Task는 보이지 않는다"
    )
    # 비활성 membership·다른 기업 사용자는 같은 409
    gone, _ = _fresh_member(rig)
    _deactivate(rig, "A", gone)
    for target in (gone, rig.user("B", "rep").user_id):
        res = manager.post(
            TASKS, json={"title": "배정 불가", "dueDate": "2026-12-10", "ownerUserId": str(target)}
        )
        assert res.status_code == 409, res.text
        assert (
            res.json()["code"] == "INACTIVE_ASSIGNEE"
            and res.json()["nextAction"] == "CHOOSE_ASSIGNEE"
        )


def test_reassign_is_manager_only_and_moves_visibility(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    task = create_task(rep)
    assert _act(rep, task, "reassign", {"ownerUserId": str(rep2.user_id)}).status_code == 403
    res = _act(manager, task, "reassign", {"ownerUserId": str(rep2.user_id)})
    assert res.status_code == 200, res.text
    assert res.json()["owner"]["id"] == str(rep2.user_id) and res.json()["version"] == 2
    assert rep.get(f"{TASKS}/{task['id']}").status_code == 404
    assert rep2.get(f"{TASKS}/{task['id']}").status_code == 200
    audit = activity_audit(rig.env, manager, task["id"])
    assert [a for a, _ in audit] == ["task.create", "task.reassign"]
    # 비활성 담당자 거부, 변경 없음
    gone, _ = _fresh_member(rig)
    _deactivate(rig, "A", gone)
    current = _get(manager, task)
    rejected = _act(manager, current, "reassign", {"ownerUserId": str(gone)})
    assert rejected.status_code == 409 and rejected.json()["code"] == "INACTIVE_ASSIGNEE"
    assert _get(manager, task)["owner"]["id"] == str(rep2.user_id)


def test_available_actions_follow_role_and_state(rig: Rig) -> None:
    rep, manager = rig.user("A", "rep"), rig.user("A", "manager")
    task = create_task(rep)
    assert {a["action"] for a in task["availableActions"]} == {
        "update",
        "complete",
        "cancel",
        "change-due",
    }
    seen = _get(manager, create_task(manager))
    assert {a["action"] for a in seen["availableActions"]} == {
        "update",
        "complete",
        "cancel",
        "change-due",
        "reassign",
    }
    listed = rep.get(TASKS, pageSize=5).json()["items"]
    assert listed and all("availableActions" not in i for i in listed), "목록 항목에는 넣지 않는다"
    assert all("version" in i for i in listed)


def test_idempotency_key_replays_the_first_creation(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    headers = new_key()
    body = {"title": unique_name("멱등 작업"), "dueDate": "2026-12-10"}
    first = rep.post(TASKS, json=body, headers=headers)
    second = rep.post(TASKS, json=body, headers=headers)
    assert first.status_code == 201 and second.status_code == 201
    assert first.json()["id"] == second.json()["id"]


# ---------------------------------------------------------------- 동시성: 비활성 배정·보관 고객 연결


def test_deactivation_holding_membership_lock_rejects_waiting_reassign(rig: Rig) -> None:
    """비활성화(`company_membership FOR UPDATE`)가 먼저 잡으면 재배정(FOR SHARE)은 기다렸다가 비활성을 보고 409."""
    manager, rep = rig.user("A", "manager"), rig.user("A", "rep")
    task = create_task(rep)
    target, _ = _fresh_member(rig)
    locked, release = threading.Event(), threading.Event()
    out: list[Any] = []

    def deactivate(s: Any) -> None:
        assert iam.deactivate_membership(s, company_id=manager.company_id, user_id=target, now=T0)
        locked.set()
        assert release.wait(30)

    t1 = threading.Thread(
        target=lambda: rig.env.database.unit_of_work(now=T0, tenant=None).run(deactivate)
    )
    t1.start()
    assert locked.wait(30)
    t2 = threading.Thread(
        target=lambda: out.append(_act(manager, task, "reassign", {"ownerUserId": str(target)}))
    )
    t2.start()
    time.sleep(1.0)
    assert t2.is_alive(), "재배정이 membership 잠금을 기다려야 한다"
    release.set()
    t1.join(30)
    t2.join(30)
    assert out[0].status_code == 409 and out[0].json()["code"] == "INACTIVE_ASSIGNEE", out[0].text
    assert _get(manager, task)["owner"]["id"] == str(rep.user_id)


def test_reassign_holding_membership_share_lock_makes_deactivation_wait(rig: Rig) -> None:
    """재배정(FOR SHARE)이 먼저 잡으면 비활성화는 기다린다 — 배정은 활성 상태에서 커밋된다."""
    manager, rep = rig.user("A", "manager"), rig.user("A", "rep")
    task = create_task(rep)
    target, _ = _fresh_member(rig)
    order: list[str] = []
    holding, release = threading.Event(), threading.Event()

    def hold_share(s: Any) -> None:
        iam.lock_assignable_member(s, company_id=manager.company_id, user_id=target)
        holding.set()
        assert release.wait(30)
        order.append("assigned")

    def deactivate() -> None:
        rig.env.database.unit_of_work(now=T0, tenant=None).run(
            lambda s: iam.deactivate_membership(
                s, company_id=manager.company_id, user_id=target, now=T0
            )
        )
        order.append("deactivated")

    t1 = threading.Thread(
        target=lambda: rig.env.database.unit_of_work(now=T0, tenant=None).run(hold_share)
    )
    t1.start()
    assert holding.wait(30)
    t2 = threading.Thread(target=deactivate)
    t2.start()
    time.sleep(1.0)
    assert t2.is_alive(), "비활성화가 공유 잠금을 기다려야 한다"
    release.set()
    t1.join(30)
    t2.join(30)
    assert order == ["assigned", "deactivated"]
    assert task["status"] == "OPEN"


@pytest.mark.parametrize("kind", ["activity", "task"])
def test_archive_holding_account_lock_rejects_waiting_link(rig: Rig, kind: str) -> None:
    """보관(`account FOR UPDATE`)이 먼저 잡으면 활동·Task 연결(`account FOR SHARE`)은 기다렸다가 보관을 보고 409."""
    from chz_crm.composition import build_hook_registry
    from chz_crm.modules.customer.application import accounts as account_service

    manager, rep = rig.user("A", "manager"), rig.user("A", "rep")
    account = create_account(rep)
    auth = iam.Authorization(
        company_id=manager.company_id,
        user_id=manager.user_id,
        roles=frozenset({iam.RoleCode.SALES_MANAGER.value}),
        grants=iam.grants_of_roles((iam.RoleCode.SALES_MANAGER,)),
    )
    out: list[Any] = []
    holder: dict[str, Any] = {}

    def link() -> Any:
        if kind == "activity":
            return rep.post(
                "/api/v1/activities",
                json={"activityType": "CALL", "subject": "경합 활동", "accountId": account["id"]},
            )
        return rep.post(
            TASKS, json={"title": "경합 작업", "dueDate": "2026-12-10", "accountId": account["id"]}
        )

    def archive(s: Any) -> None:
        target = account_service.load_for_command(s, auth, UUID(account["id"]), "account.archive")
        thread = threading.Thread(target=lambda: out.append(link()))
        thread.start()
        holder["thread"] = thread
        time.sleep(1.0)
        assert thread.is_alive(), "연결이 account 잠금을 기다려야 한다"
        account_service.archive_account(
            s, build_hook_registry(), auth, target, datetime(2026, 11, 30, tzinfo=UTC)
        )

    rig.env.run_as(manager.tenant, archive)
    holder["thread"].join(30)
    res = out[0]
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "ACCOUNT_ARCHIVED"


def test_link_holding_account_share_lock_makes_archive_wait_then_activity_survives(
    rig: Rig,
) -> None:
    """활동 연결(`account FOR SHARE`)이 먼저 잡으면 보관은 기다린다 — 활동은 활성 고객에 연결돼 커밋된다."""
    from chz_crm.modules.activity.application import activities
    from chz_crm.modules.activity.application.dto import ActivityCreateIn

    manager, rep = rig.user("A", "manager"), rig.user("A", "rep")
    account = create_account(rep)
    auth = iam.Authorization(
        company_id=rep.company_id,
        user_id=rep.user_id,
        roles=frozenset({iam.RoleCode.SALES_REP.value}),
        grants=iam.grants_of_roles((iam.RoleCode.SALES_REP,)),
    )
    out: list[Any] = []
    holder: dict[str, Any] = {}

    def create(s: Any) -> None:
        body = ActivityCreateIn.model_validate(
            {"activityType": "CALL", "subject": "선점 활동", "accountId": account["id"]}
        )
        activities.create_activity(s, auth, body, now=NOW)
        thread = threading.Thread(
            target=lambda: out.append(
                manager.post(
                    f"/api/v1/accounts/{account['id']}/actions/archive", headers=if_match(1)
                )
            )
        )
        thread.start()
        holder["thread"] = thread
        time.sleep(1.0)
        assert thread.is_alive(), "보관이 account 공유 잠금을 기다려야 한다"

    rig.env.run_as(rep.tenant, create)
    holder["thread"].join(30)
    assert out[0].status_code == 200, out[0].text  # 열린 기회가 없으니 활동 커밋 뒤 보관된다
    listed = rep.get("/api/v1/activities", accountId=account["id"]).json()["items"]
    assert [i["subject"] for i in listed] == ["선점 활동"]


# 422: 스키마 오류와 DB 없는 검증을 한 응답에 (semantic_errors)


def test_schema_and_semantic_errors_come_back_together(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    task = rep.post(TASKS, json={"title": "   ", "dueAt": "not-a-time", "dueDate": "2026-12-01"})
    assert task.status_code == 422
    assert {(e["field"], e["code"]) for e in task.json()["errors"]} == {
        ("title", "REQUIRED"),
        ("dueAt", "INVALID_FORMAT"),
    }
    none = rep.post(TASKS, json={"title": "  ", "description": 5})
    assert {(e["field"], e["code"]) for e in none.json()["errors"]} == {
        ("title", "REQUIRED"),
        ("description", "INVALID_TYPE"),
        ("dueDate", "REQUIRED"),
    }
    activity = rep.post(
        "/api/v1/activities",
        json={"activityType": "MEETING", "occurredAt": "내일", "durationMin": 5000},
    )
    assert {(e["field"], e["code"]) for e in activity.json()["errors"]} == {
        ("occurredAt", "INVALID_FORMAT"),
        ("durationMin", "OUT_OF_RANGE"),
        ("subject", "REQUIRED"),
        ("accountId", "REQUIRED"),
    }
    note = rep.post("/api/v1/activities", json={"activityType": "NOTE", "durationMin": "x"})
    assert {(e["field"], e["code"]) for e in note.json()["errors"]} == {
        ("durationMin", "INVALID_FORMAT"),
        ("body", "REQUIRED"),
        ("accountId", "REQUIRED"),
    }


def test_cancel_without_reason_is_reason_required_in_every_form(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    task = create_task(rep)
    for body in ({}, {"reason": ""}, {"reason": "   "}, {"reason": None}):  # 누락·빈 값·공백·null
        res = _act(rep, task, "cancel", body)
        assert res.status_code == 422, (body, res.text)
        assert [(e["field"], e["code"]) for e in res.json()["errors"]] == [
            ("reason", "REASON_REQUIRED")
        ]


def test_due_bucket_limits_results_to_open_tasks_and_rejects_other_status(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    open_task = create_task(rep, accountId=account["id"], dueDate="2026-11-20")
    done = create_task(rep, accountId=account["id"], dueDate="2026-11-20")
    assert _act(rep, done, "complete").status_code == 200
    ids = {
        t["id"]
        for t in rep.get(TASKS, accountId=account["id"], dueBucket="OVERDUE", pageSize=200).json()[
            "items"
        ]
    }
    assert ids == {open_task["id"]}, "status 없이도 열린 Task만"
    ok = rep.get(TASKS, accountId=account["id"], dueBucket="OVERDUE", status="OPEN")
    assert ok.status_code == 200 and [t["id"] for t in ok.json()["items"]] == [open_task["id"]]
    for status in ("DONE", "CANCELLED"):
        res = rep.get(TASKS, accountId=account["id"], dueBucket="OVERDUE", status=status)
        assert res.status_code == 400 and res.json()["code"] == "INVALID_FILTER", res.text
    assert rep.get(TASKS, dueBucket="OVERDUE", **{"status[ne]": "OPEN"}).status_code == 400
