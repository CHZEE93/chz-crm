"""V4 활동 조회 범위 (architecture §6.3, V-06): 공유 고객 경유 비노출, 자기 소유 기회·Lead 근거, 원본 Lead 근거와 이관,
목록·단건·relatedCounts가 같은 스코프 함수를 쓴다, 2개 기업 격리."""

from __future__ import annotations

from typing import Any

from tests.activity.conftest import (
    ACTIVITIES,
    TASKS,
    Rig,
    User,
    create_account,
    create_activity,
    create_contact,
    create_task,
    if_match,
)
from tests.lead.conftest import act as lead_act
from tests.lead.conftest import advance, convert_body, create_lead, key
from tests.sales.conftest import create_opportunity

OPPS = "/api/v1/opportunities"
LEADS = "/api/v1/leads"
ACCOUNTS = "/api/v1/accounts"
CONTACTS = "/api/v1/contacts"


def timeline_ids(user: User, **params: Any) -> list[str]:
    """cursor를 끝까지 따라가며 모은 활동 id."""
    ids: list[str] = []
    cursor: str | None = None
    while True:
        query = {**params, "limit": 2, **({"cursor": cursor} if cursor else {})}
        body = user.get(ACTIVITIES, **query).json()
        ids.extend(i["id"] for i in body["items"])
        cursor = body["nextCursor"]
        if cursor is None:
            return ids


def counts_of(user: User, resource: str, record_id: str) -> dict[str, Any]:
    res = user.get(f"{resource}/{record_id}")
    assert res.status_code == 200, res.text
    counts: dict[str, Any] = res.json()["relatedCounts"]
    return counts


# ---------------------------------------------------------------- 공유 고객 경유 비노출


def test_other_reps_activity_is_not_visible_through_a_shared_account(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    account = create_account(rep)  # rep 소유 고객 — rep2에게는 요약으로만 보인다
    contact = create_contact(rep, account["id"])
    mine = create_activity(rep, accountId=account["id"], subject="rep 활동")
    theirs = create_activity(rep2, accountId=account["id"], subject="rep2 활동")
    boss = create_activity(manager, contactId=contact["id"], subject="관리자 활동")
    by_id = {"rep": mine["id"], "rep2": theirs["id"], "manager": boss["id"]}

    # 고객 소유자도 남의 활동은 보지 못한다(고객 화면을 열어도 남의 활동은 없다)
    assert timeline_ids(rep, accountId=account["id"]) == [mine["id"]]
    assert timeline_ids(rep2, accountId=account["id"]) == [theirs["id"]]
    assert set(timeline_ids(manager, accountId=account["id"])) == set(by_id.values())
    for viewer, hidden in ((rep, ("rep2", "manager")), (rep2, ("rep", "manager"))):
        for name in hidden:
            res = viewer.get(f"{ACTIVITIES}/{by_id[name]}")
            assert res.status_code == 404, (name, res.text)
    # 담당자 타임라인도 같은 규칙
    assert timeline_ids(rep, contactId=contact["id"]) == []
    assert timeline_ids(manager, contactId=contact["id"]) == [boss["id"]]
    # relatedCounts = 같은 조회자의 목록 건수(목록·단건·건수가 한 스코프 함수)
    assert counts_of(rep, ACCOUNTS, account["id"])["activities"] == 1
    assert counts_of(manager, ACCOUNTS, account["id"])["activities"] == 3
    assert counts_of(rep, CONTACTS, contact["id"])["activities"] == 0
    assert counts_of(manager, CONTACTS, contact["id"])["activities"] == 1
    # rep2는 같은 고객을 요약으로만 본다 — 건수 자체가 응답에 없다
    summary = rep2.get(f"{ACCOUNTS}/{account['id']}").json()
    assert summary["accessLevel"] == "SUMMARY" and "relatedCounts" not in summary


def test_activity_linked_to_my_opportunity_or_lead_is_visible_to_me(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    lead = create_lead(rep)
    opp = create_opportunity(rep, create_account(rep)["id"])
    on_lead = create_activity(manager, leadId=lead["id"], subject="관리자가 Lead에 기록")
    on_opp = create_activity(manager, opportunityId=opp["id"], subject="관리자가 기회에 기록")
    assert on_lead["id"] in timeline_ids(rep, leadId=lead["id"])
    assert on_opp["id"] in timeline_ids(rep, opportunityId=opp["id"])
    assert rep.get(f"{ACTIVITIES}/{on_opp['id']}").status_code == 200
    assert counts_of(rep, LEADS, lead["id"])["activities"] == 1
    assert counts_of(rep, OPPS, opp["id"])["activities"] == 1
    # 소유하지 않은 기회·Lead의 활동은 같은 404
    assert rep2.get(f"{ACTIVITIES}/{on_opp['id']}").status_code == 404
    assert rep2.get(f"{ACTIVITIES}/{on_lead['id']}").status_code == 404
    assert timeline_ids(rep2, opportunityId=opp["id"]) == []
    # 그 기회가 속한 고객으로 걸러도 rep2에게는 보이지 않는다
    assert timeline_ids(rep2, accountId=on_opp["account"]["id"]) == []


# ---------------------------------------------------------------- 원본 Lead 근거와 기회 이관 (Architect 조건)


def test_source_lead_activity_follows_the_opportunity_owner_across_transfer(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    lead = create_lead(manager)  # Lead는 관리자 소유 — 전환한 기회만 rep 소유
    on_lead = create_activity(manager, leadId=lead["id"], subject="관리자 Lead 활동")
    ready = advance(manager, lead, "start-contact", "qualify")
    done = lead_act(
        manager,
        ready,
        "convert",
        convert_body(opportunity={"name": "전환 기회", "ownerUserId": str(rep.user_id)}),
        key(),
    )
    assert done.status_code == 200, done.text
    opp_id = done.json()["conversion"]["opportunity"]["id"]
    on_opp = create_activity(rep, opportunityId=opp_id, subject="rep 기회 활동")

    # 1) 근거는 조회자가 소유한 기회의 source_lead_id 하나뿐 — rep은 본다, 소유하지 않은 rep2는 못 본다
    assert rep.get(f"{ACTIVITIES}/{on_lead['id']}").status_code == 200
    assert rep2.get(f"{ACTIVITIES}/{on_lead['id']}").status_code == 404
    assert set(timeline_ids(rep, opportunityId=opp_id)) == {on_lead["id"], on_opp["id"]}
    assert on_lead["id"] in timeline_ids(
        rep, leadId=lead["id"]
    )  # 같은 스코프 함수라 Lead 필터에도 같은 결과
    assert timeline_ids(rep2, opportunityId=opp_id) == []
    # 4) 목록·단건·relatedCounts 일치
    assert counts_of(rep, OPPS, opp_id)["activities"] == 2
    # 다른 기업은 어떤 경로로도 못 본다
    assert rig.user("B", "manager").get(f"{ACTIVITIES}/{on_lead['id']}").status_code == 404

    # 3) 기회를 rep2에게 이관하면 노출도 새 소유자를 따른다
    opp = rep.get(f"{OPPS}/{opp_id}").json()
    moved = manager.post(
        f"{OPPS}/{opp_id}/actions/transfer",
        json={"ownerUserId": str(rep2.user_id)},
        headers=if_match(opp["version"]),
    )
    assert moved.status_code == 200, moved.text
    assert rep.get(f"{ACTIVITIES}/{on_lead['id']}").status_code == 404, (
        "이전 소유자는 그 근거로 더 보지 못한다"
    )
    # 이전 소유자는 자기가 쓴 기회 활동만 본다(작성자 근거) — 원본 Lead 활동은 사라진다
    assert timeline_ids(rep, opportunityId=opp_id) == [on_opp["id"]]
    assert timeline_ids(rep, leadId=lead["id"]) == []
    assert rep2.get(f"{ACTIVITIES}/{on_lead['id']}").status_code == 200, "새 소유자는 본다"
    assert set(timeline_ids(rep2, opportunityId=opp_id)) == {on_lead["id"], on_opp["id"]}
    assert counts_of(rep2, OPPS, opp_id)["activities"] == 2
    assert rep.get(f"{OPPS}/{opp_id}").status_code == 404  # 이전 소유자에게는 기회 자체가 안 보인다
    # 작성자는 자기 활동(rep의 기회 활동)을 계속 본다 — 소유 근거는 따로
    assert rep.get(f"{ACTIVITIES}/{on_opp['id']}").status_code == 200


# ---------------------------------------------------------------- 2개 기업 격리


def test_two_companies_are_isolated(rig: Rig) -> None:
    rep_a, mgr_a = rig.user("A", "rep"), rig.user("A", "manager")
    rep_b, mgr_b = rig.user("B", "rep"), rig.user("B", "manager")
    account_a = create_account(rep_a)
    activity_a = create_activity(rep_a, accountId=account_a["id"], subject="A사 활동")
    task_a = create_task(rep_a, accountId=account_a["id"])
    account_b = create_account(rep_b)
    activity_b = create_activity(rep_b, accountId=account_b["id"], subject="B사 활동")
    task_b = create_task(rep_b, accountId=account_b["id"])

    assert activity_a["id"] not in timeline_ids(mgr_b) and activity_b["id"] not in timeline_ids(
        mgr_a
    )
    assert task_a["id"] not in {t["id"] for t in mgr_b.get(TASKS, pageSize=200).json()["items"]}
    assert task_b["id"] not in {t["id"] for t in mgr_a.get(TASKS, pageSize=200).json()["items"]}
    missing = mgr_b.get(f"{ACTIVITIES}/00000000-0000-7000-8000-0000000000aa")
    foreign = mgr_b.get(f"{ACTIVITIES}/{activity_a['id']}")
    assert foreign.status_code == missing.status_code == 404
    assert {k: v for k, v in foreign.json().items() if k != "traceId"} == {
        k: v for k, v in missing.json().items() if k != "traceId"
    }
    assert mgr_b.get(f"{TASKS}/{task_a['id']}").status_code == 404
    # 다른 기업 id로는 연결할 수도 없다
    link = mgr_b.post(
        ACTIVITIES, json={"activityType": "CALL", "subject": "교차", "accountId": account_a["id"]}
    )
    assert link.status_code == 404
    task_link = mgr_b.post(
        TASKS, json={"title": "교차", "dueDate": "2026-12-10", "accountId": account_a["id"]}
    )
    assert task_link.status_code == 404
    assert counts_of(mgr_a, ACCOUNTS, account_a["id"])["activities"] >= 1


def test_task_counts_match_the_open_task_list(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    account = create_account(rep)
    opp = create_opportunity(rep, account["id"])
    open_one = create_task(rep, opportunityId=opp["id"])
    done = create_task(rep, opportunityId=opp["id"])
    assert (
        rep.post(
            f"{TASKS}/{done['id']}/actions/complete", headers=if_match(done["version"])
        ).status_code
        == 200
    )
    create_task(
        manager, opportunityId=opp["id"], ownerUserId=str(rep2.user_id)
    )  # rep2 담당 — rep에게 안 보인다
    listed = rep.get(TASKS, opportunityId=opp["id"], status="OPEN", pageSize=200).json()
    assert listed["total"] == 1 and listed["items"][0]["id"] == open_one["id"]
    assert counts_of(rep, OPPS, opp["id"])["openTasks"] == listed["total"]
    assert counts_of(rep, ACCOUNTS, account["id"])["openTasks"] == listed["total"]
    mgr_listed = manager.get(TASKS, accountId=account["id"], status="OPEN", pageSize=200).json()
    assert mgr_listed["total"] == 2
    assert counts_of(manager, ACCOUNTS, account["id"])["openTasks"] == 2
