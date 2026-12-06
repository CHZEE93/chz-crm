"""V4 활동 API: 기록·연결 규칙·타임라인 cursor·원본 Lead 포함·수정·감사 (C-05, 요구사항 C1)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy.exc import IntegrityError

from chz_crm.modules.activity.infrastructure.models import Activity
from tests.activity.conftest import (
    ACTIVITIES,
    Rig,
    User,
    activity_audit,
    create_account,
    create_activity,
    create_contact,
    if_match,
)
from tests.lead.conftest import act as lead_act
from tests.lead.conftest import advance, convert_body, create_lead, key
from tests.sales.conftest import create_opportunity

ACCOUNTS = "/api/v1/accounts"


def _convert(user: User, lead: dict[str, Any], **overrides: Any) -> dict[str, Any]:
    ready = advance(user, lead, "start-contact", "qualify")
    res = lead_act(user, ready, "convert", convert_body(**overrides), key())
    assert res.status_code == 200, res.text
    out: dict[str, Any] = res.json()
    return out


def _converted_pair(rig: Rig, company: str = "A") -> tuple[dict[str, Any], dict[str, Any]]:
    """(Lead, 전환으로 생긴 영업기회) — 영업 담당자 소유."""
    rep = rig.user(company, "rep")
    lead = create_lead(rep)
    done = _convert(rep, lead)
    opp = rep.get(f"/api/v1/opportunities/{done['conversion']['opportunity']['id']}").json()
    return lead, opp


# ---------------------------------------------------------------- 기록


@pytest.mark.parametrize("kind", ["CALL", "EMAIL", "VISIT", "MEETING"])
def test_create_each_manual_type_with_account_link(rig: Rig, kind: str) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    when = "2026-11-29T05:30:00Z"
    res = rep.post(
        ACTIVITIES,
        json={
            "activityType": kind,
            "subject": "  첫 접촉  ",
            "body": "견적 요청 확인",
            "occurredAt": when,
            "durationMin": 25,
            "accountId": account["id"],
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert res.headers["Location"] == f"{ACTIVITIES}/{body['id']}" and res.headers["ETag"] == '"1"'
    assert body["activityType"] == kind and body["subject"] == "첫 접촉"
    assert body["occurredAt"].startswith("2026-11-29T05:30:00")
    assert body["durationMin"] == 25 and body["fromLead"] is False
    assert body["author"]["id"] == str(rep.user_id) and body["author"]["name"]
    assert body["account"]["id"] == account["id"]
    assert body["contact"] is None and body["lead"] is None and body["opportunity"] is None
    assert [a["action"] for a in body["availableActions"]] == ["update"]
    assert [a for a, _ in activity_audit(rig.env, rep, body["id"])] == ["activity.create"]


def test_note_needs_a_body_and_has_no_title_or_duration_requirement(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    ok = rep.post(
        ACTIVITIES,
        json={"activityType": "NOTE", "body": "방문 전 메모", "accountId": account["id"]},
    )
    assert ok.status_code == 201, ok.text
    assert ok.json()["subject"] is None and ok.json()["occurredAt"].startswith("2026-11-30T03:00")
    res = rep.post(
        ACTIVITIES,
        json={"activityType": "NOTE", "durationMin": 5, "accountId": account["id"]},
    )
    assert res.status_code == 422
    assert {(e["field"], e["code"]) for e in res.json()["errors"]} == {
        ("body", "REQUIRED"),
        ("durationMin", "INVALID_VALUE"),
    }


def test_validation_errors_are_reported_all_at_once(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    res = rep.post(ACTIVITIES, json={"activityType": "MEETING", "subject": "   "})
    assert res.status_code == 422, res.text
    body = res.json()
    assert body["code"] == "VALIDATION_ERROR" and body["nextAction"] == "FIX_FIELDS"
    assert {(e["field"], e["code"]) for e in body["errors"]} == {
        ("subject", "REQUIRED"),
        ("accountId", "REQUIRED"),  # 연결 대상이 하나도 없다
    }


def test_link_check_rejects_an_activity_without_any_link_in_the_database(rig: Rig) -> None:
    """API가 아니라 DB가 막는다: `num_nonnulls(account_id, contact_id, lead_id, opportunity_id) >= 1`."""
    rep = rig.user("A", "rep")

    def fn(s: Any) -> None:
        s.add(
            Activity(
                activity_type="CALL",
                subject="연결 없음",
                occurred_at=datetime(2026, 11, 30, tzinfo=UTC),
                owner_user_id=rep.user_id,
            )
        )
        s.flush()

    with pytest.raises(IntegrityError) as info:
        rig.env.run_as(rep.tenant, fn)
    assert "ck_activity_link" in str(info.value)


def test_opportunity_link_fills_the_account_and_contact_only_fills_its_account(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])
    opp = create_opportunity(rep, account["id"])
    by_opp = create_activity(rep, opportunityId=opp["id"])
    assert by_opp["account"]["id"] == account["id"]
    assert by_opp["opportunity"]["id"] == opp["id"]
    assert by_opp["opportunity"]["opportunityNumber"] == opp["opportunityNumber"]
    by_contact = create_activity(rep, contactId=contact["id"])
    assert by_contact["account"]["id"] == account["id"]
    assert by_contact["contact"] == {"id": contact["id"], "name": contact["name"]}
    # 같은 활동이 고객 타임라인에 보인다
    listed = rep.get(ACTIVITIES, accountId=account["id"]).json()["items"]
    assert {i["id"] for i in listed} == {by_opp["id"], by_contact["id"]}
    # 기회와 다른 고객을 함께 보내면 입력 오류
    other = create_account(rep)
    res = rep.post(
        ACTIVITIES,
        json={
            "activityType": "CALL",
            "subject": "불일치",
            "accountId": other["id"],
            "opportunityId": opp["id"],
        },
    )
    assert res.status_code == 422
    assert [(e["field"], e["code"]) for e in res.json()["errors"]] == [
        ("accountId", "INVALID_CHOICE")
    ]


def test_contact_of_another_account_is_rejected_and_inactive_contact_too(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account, other = create_account(rep), create_account(rep)
    foreign = create_contact(rep, other["id"])
    res = rep.post(
        ACTIVITIES,
        json={
            "activityType": "CALL",
            "subject": "담당자 불일치",
            "accountId": account["id"],
            "contactId": foreign["id"],
        },
    )
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"
    assert res.json()["nextAction"] == "CHOOSE_CONTACT"
    # 비활성 담당자는 새로 연결할 수 없다(기존 활동은 보존)
    contact = create_contact(rep, account["id"])
    before = create_activity(rep, contactId=contact["id"])
    off = rep.post(
        f"/api/v1/contacts/{contact['id']}/actions/deactivate",
        json={"reason": "이직"},
        headers=if_match(1),
    )
    assert off.status_code == 200, off.text
    again = rep.post(
        ACTIVITIES, json={"activityType": "CALL", "subject": "비활성", "contactId": contact["id"]}
    )
    assert again.status_code == 409 and again.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"
    assert rep.get(f"{ACTIVITIES}/{before['id']}").status_code == 200


def test_archived_account_blocks_new_links_of_every_kind(rig: Rig) -> None:
    rep, manager = rig.user("A", "rep"), rig.user("A", "manager")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])
    opp = create_opportunity(rep, account["id"])
    # 열린 기회가 있으면 보관할 수 없으니 먼저 종료한다
    lost = rep.post(
        f"/api/v1/opportunities/{opp['id']}/actions/lose",
        json={"lossReasonCode": _loss_code(rig, rep)},
        headers=if_match(opp["version"]),
    )
    assert lost.status_code == 200, lost.text
    archived = manager.post(f"{ACCOUNTS}/{account['id']}/actions/archive", headers=if_match(1))
    assert archived.status_code == 200, archived.text
    for link in (
        {"accountId": account["id"]},
        {"contactId": contact["id"]},
        {"opportunityId": opp["id"]},
    ):
        res = rep.post(ACTIVITIES, json={"activityType": "CALL", "subject": "보관 고객", **link})
        assert res.status_code == 409, (link, res.text)
        assert res.json()["code"] == "ACCOUNT_ARCHIVED"
        assert res.json()["nextAction"] == "CHOOSE_ACTIVE_ACCOUNT"


def _loss_code(rig: Rig, user: User) -> str:
    from sqlalchemy import select

    from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue

    def fn(s: Any) -> UUID:
        value: UUID = s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == "LOSS_REASON", CodeValue.code == "PRICE")
        )
        return value

    return str(rig.env.run_as(user.tenant, fn))


def test_links_outside_the_viewers_scope_are_the_same_404(rig: Rig) -> None:
    rep, rep2, rep_b = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("B", "rep")
    lead = create_lead(rep2)
    opp = create_opportunity(rep2, create_account(rep2)["id"])
    other_company = create_account(rep_b)
    missing = rep.post(
        ACTIVITIES,
        json={
            "activityType": "CALL",
            "subject": "없음",
            "leadId": "00000000-0000-7000-8000-000000000001",
        },
    )
    assert missing.status_code == 404
    reference = {k: v for k, v in missing.json().items() if k != "traceId"}
    for link in (
        {"leadId": lead["id"]},  # 다른 담당자의 Lead
        {"opportunityId": opp["id"]},  # 다른 담당자의 기회
        {"accountId": other_company["id"]},  # 다른 기업의 고객
    ):
        res = rep.post(ACTIVITIES, json={"activityType": "CALL", "subject": "범위 밖", **link})
        assert res.status_code == 404, (link, res.text)
        assert {k: v for k, v in res.json().items() if k != "traceId"} == reference


def test_shared_active_account_can_be_linked_but_only_own_activity_shows(rig: Rig) -> None:
    """다른 담당자의 활성 고객(요약으로만 보임)에 내 활동을 기록할 수 있다 — 내 활동만 내게 보인다."""
    rep, rep2 = rig.user("A", "rep"), rig.user("A", "rep2")
    shared = create_account(rep2)
    mine = create_activity(rep, accountId=shared["id"])
    assert rep.get(f"{ACTIVITIES}/{mine['id']}").status_code == 200
    # 고객 소유자도 남의 활동은 못 본다
    assert rep2.get(f"{ACTIVITIES}/{mine['id']}").status_code == 404


# ---------------------------------------------------------------- 수정


def test_update_by_author_or_manager_only_with_if_match(rig: Rig) -> None:
    rep, rep2, manager = rig.user("A", "rep"), rig.user("A", "rep2"), rig.user("A", "manager")
    account = create_account(rep)
    activity = create_activity(rep, accountId=account["id"], body="원문")
    url = f"{ACTIVITIES}/{activity['id']}"
    no_header = rep.patch(url, json={"subject": "수정"})
    assert no_header.status_code == 428
    res = rep.patch(url, json={"subject": " 수정된 제목 ", "durationMin": 40}, headers=if_match(1))
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["subject"] == "수정된 제목" and out["durationMin"] == 40 and out["version"] == 2
    assert out["body"] == "원문" and res.headers["ETag"] == '"2"'
    assert rep.patch(url, json={"subject": "x"}, headers=if_match(1)).status_code == 412
    # 작성자가 아닌 영업 담당자는 같은 404, 영업 관리자는 수정할 수 있다
    assert rep2.patch(url, json={"subject": "남의 활동"}, headers=if_match(2)).status_code == 404
    by_manager = manager.patch(url, json={"body": "관리자 보강"}, headers=if_match(2))
    assert by_manager.status_code == 200 and by_manager.json()["body"] == "관리자 보강"
    # 수정 결과: 제목은 지울 수 없고(메모 아님), 연결·유형은 요청에 없다
    cleared = rep.patch(url, json={"subject": None}, headers=if_match(3))
    assert cleared.status_code == 422
    assert [(e["field"], e["code"]) for e in cleared.json()["errors"]] == [("subject", "REQUIRED")]
    unknown = rep.patch(url, json={"accountId": account["id"]}, headers=if_match(3))
    assert unknown.status_code == 422 and unknown.json()["errors"][0]["code"] == "UNKNOWN_FIELD"
    assert [a for a, _ in activity_audit(rig.env, rep, activity["id"])] == [
        "activity.create",
        "activity.update",
        "activity.update",
    ]


# ---------------------------------------------------------------- 타임라인 cursor


def _timeline(user: User, **params: Any) -> tuple[list[dict[str, Any]], str | None]:
    res = user.get(ACTIVITIES, **params)
    assert res.status_code == 200, res.text
    body = res.json()
    return body["items"], body["nextCursor"]


def test_timeline_is_ordered_and_cursor_pages_have_no_duplicates_or_gaps(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    base = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)
    created = []
    for i in range(8):
        # 같은 발생 시각 3건(동률은 id 오름차순) + 서로 다른 시각 5건
        at = base if i < 3 else base + timedelta(hours=i)
        created.append(
            create_activity(
                rep, accountId=account["id"], occurredAt=at.isoformat().replace("+00:00", "Z")
            )
        )
    expected = sorted(
        created, key=lambda a: (-datetime.fromisoformat(a["occurredAt"]).timestamp(), a["id"])
    )
    seen: list[str] = []
    cursor: str | None = None
    arrivals: list[dict[str, Any]] = []
    for page in range(10):
        params: dict[str, Any] = {"accountId": account["id"], "limit": 3}
        if cursor:
            params["cursor"] = cursor
        items, cursor = _timeline(rep, **params)
        seen.extend(i["id"] for i in items)
        if page == 0:
            # 조회 중 추가: 이미 지나온 쪽(더 최근)과 아직 오지 않은 쪽(더 오래됨) 한 건씩
            arrivals.append(
                create_activity(
                    rep,
                    accountId=account["id"],
                    occurredAt="2026-12-01T00:00:00Z",
                    subject="새 최근 활동",
                )
            )
            arrivals.append(
                create_activity(
                    rep,
                    accountId=account["id"],
                    occurredAt="2026-10-01T00:00:00Z",
                    subject="새 오래된 활동",
                )
            )
        if cursor is None:
            break
    assert len(seen) == len(set(seen)), "중복 없음"
    original = [a["id"] for a in expected]
    assert [i for i in seen if i in set(original)] == original, (
        "기존 활동은 하나도 빠지지 않고 정렬 순서대로"
    )
    assert arrivals[0]["id"] not in seen, (
        "이미 지나온 쪽에 추가된 활동은 다음 페이지에 끼어들지 않는다"
    )
    assert arrivals[1]["id"] in seen, "아직 오지 않은 쪽에 추가된 활동은 한 번 나온다"
    # 정렬 계약: 발생 시각 내림차순, 동률은 id 오름차순
    full, none = _timeline(rep, accountId=account["id"], limit=200)
    assert none is None
    keys = [(-datetime.fromisoformat(i["occurredAt"]).timestamp(), i["id"]) for i in full]
    assert keys == sorted(keys)


def test_cursor_misuse_and_filters(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    account = create_account(rep)
    create_activity(rep, accountId=account["id"], activityType="EMAIL", subject="메일")
    create_activity(rep, accountId=account["id"], activityType="NOTE", subject=None, body="메모")
    bad = rep.get(ACTIVITIES, cursor="not-a-cursor")
    assert bad.status_code == 400
    only_notes, _ = _timeline(rep, accountId=account["id"], activityType="NOTE")
    assert [i["activityType"] for i in only_notes] == ["NOTE"]
    found, _ = _timeline(rep, accountId=account["id"], q="메일")
    assert [i["subject"] for i in found] == ["메일"]
    wrong_uuid = rep.get(ACTIVITIES, opportunityId="not-a-uuid")
    assert wrong_uuid.status_code == 400
    assert rep.get(ACTIVITIES, bogus="x").status_code == 400


# ---------------------------------------------------------------- 영업기회 타임라인 = 기회 + 원본 Lead


def test_opportunity_timeline_includes_activities_of_the_source_lead(rig: Rig) -> None:
    rep = rig.user("A", "rep")
    lead = create_lead(rep)
    on_lead = create_activity(rep, leadId=lead["id"], subject="Lead 시절 통화")
    done = _convert(rep, lead)
    opp_id = done["conversion"]["opportunity"]["id"]
    on_opp = create_activity(
        rep, opportunityId=opp_id, subject="기회 후 방문", activityType="VISIT"
    )
    items, _ = _timeline(rep, opportunityId=opp_id)
    assert {i["id"] for i in items} == {on_lead["id"], on_opp["id"]}
    flags = {i["id"]: i["fromLead"] for i in items}
    assert flags == {on_lead["id"]: True, on_opp["id"]: False}
    # Lead 타임라인에는 Lead 활동만, fromLead는 기회 타임라인에서만 의미가 있다
    lead_items, _ = _timeline(rep, leadId=lead["id"])
    assert [i["id"] for i in lead_items] == [on_lead["id"]]
    assert lead_items[0]["fromLead"] is False
    # 전환된 기회의 relatedCounts도 같은 건수(원본 Lead 활동 포함)
    detail = rep.get(f"/api/v1/opportunities/{opp_id}").json()
    assert detail["relatedCounts"]["activities"] == 2
    assert rep.get(f"/api/v1/leads/{lead['id']}").json()["relatedCounts"]["activities"] == 1
    # Lead는 전환 완료 상태여도 사후 활동 기록이 허용된다(Domain Expert 판정)
    late = create_activity(rep, leadId=lead["id"], subject="전환 뒤 사후 기록")
    assert late["lead"]["id"] == lead["id"]
