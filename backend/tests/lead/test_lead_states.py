"""Lead CRUD·상태 머신 (C-03, functional-requirements B1, api §3 Lead 행위).

전이표의 허용·거부를 상태 × 행위 전수로 API에서 확인한다. 기대값은 이 파일의 표(요구사항에서 옮긴 것)로 따로
계산한다 — 구현의 전이표(`domain.lead_states`)를 그대로 쓰지 않는다.
"""

from __future__ import annotations

from typing import Any

import pytest

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam import public as iam
from tests.customer.conftest import Env, if_match
from tests.lead.conftest import (
    LEADS,
    act,
    advance,
    audit_actions,
    code_id,
    convert_body,
    create_lead,
    key,
    qualified_lead,
)

# ---------------------------------------------------------------- 요구사항의 전이표 (B1, 화면 규칙 3)

STATUSES = ("NEW", "CONTACTING", "QUALIFIED", "CONVERTED", "DISQUALIFIED")
ALLOWED: dict[tuple[str, str], str] = {
    ("NEW", "start-contact"): "CONTACTING",
    ("CONTACTING", "qualify"): "QUALIFIED",
    ("NEW", "disqualify"): "DISQUALIFIED",
    ("CONTACTING", "disqualify"): "DISQUALIFIED",
    ("QUALIFIED", "disqualify"): "DISQUALIFIED",
    ("DISQUALIFIED", "reopen"): "CONTACTING",
    ("QUALIFIED", "convert"): "CONVERTED",
}
ACTIONS = ("start-contact", "qualify", "disqualify", "reopen", "convert")
#: 상태를 만드는 경로
PATHS: dict[str, tuple[str, ...]] = {
    "NEW": (),
    "CONTACTING": ("start-contact",),
    "QUALIFIED": ("start-contact", "qualify"),
}


def _body(env: Env, action: str) -> tuple[Any, dict[str, str]]:
    if action == "disqualify":
        return {"reasonCode": code_id(env, "A", "DISQUALIFY_REASON", "NO_NEED")}, {}
    if action == "reopen":
        return {"reason": "재검토 요청"}, {}
    if action == "convert":
        return convert_body(), key()
    return None, {}


def _lead_in(env: Env, status: str) -> dict[str, Any]:
    manager = env.user("A", "manager")
    lead = create_lead(manager)
    if status in PATHS:
        return advance(manager, lead, *PATHS[status])
    if status == "DISQUALIFIED":
        body, _ = _body(env, "disqualify")
        res = act(manager, lead, "disqualify", body)
        assert res.status_code == 200, res.text
        return dict(res.json())
    assert status == "CONVERTED"
    lead = advance(manager, lead, "start-contact", "qualify")
    res = act(manager, lead, "convert", convert_body(), key())
    assert res.status_code == 200, res.text
    return dict(res.json())


@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize("status", STATUSES)
def test_transition_table_exhaustive(env: Env, status: str, action: str) -> None:
    manager = env.user("A", "manager")
    lead = _lead_in(env, status)
    assert lead["status"] == status
    before = audit_actions(env, "A", lead["id"])
    body, headers = _body(env, action)
    res = act(manager, lead, action, body, headers)
    target = ALLOWED.get((status, action))
    after = manager.get(f"{LEADS}/{lead['id']}").json()
    if target is not None:
        assert res.status_code == 200, res.text
        assert res.json()["status"] == target and after["status"] == target
        assert after["version"] == lead["version"] + 1
        return
    if status == "CONVERTED" and action == "convert":
        # 이미 전환: 다른 입력이므로 409 ALREADY_CONVERTED (업무 멱등, test_lead_conversion)
        assert res.status_code == 409 and res.json()["code"] == "ALREADY_CONVERTED", res.text
    else:
        expected = (
            "LEAD_STEP_SKIPPED"
            if (status, action) == ("NEW", "qualify")
            else "INVALID_STATE_TRANSITION"
        )
        assert res.status_code == 409, res.text
        assert res.json()["code"] == expected
    # 거부: 상태·버전·이력(감사) 변화 없음
    assert after["status"] == status and after["version"] == lead["version"]
    assert audit_actions(env, "A", lead["id"]) == before


def test_create_detail_and_available_actions(env: Env) -> None:
    rep = env.user("A", "rep")
    res = rep.post(
        LEADS,
        json={
            "companyName": "  가상 리드사 상세  ",
            "contactName": "김가상",
            "email": "lead@virtual.example",
            "phone": "02-000-0000",
            "sourceCode": code_id(env, "A", "LEAD_SOURCE", "WEB"),
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert res.headers["Location"] == f"{LEADS}/{body['id']}" and res.headers["ETag"] == '"1"'
    assert body["companyName"] == "가상 리드사 상세" and body["status"] == "NEW"
    assert body["source"]["code"] == "WEB" and body["owner"]["id"] == str(rep.user_id)
    assert body["conversion"] is None and body["disqualifyReason"] is None
    assert body["relatedCounts"] == {"activities": 0, "openTasks": 0}  # V4 훅
    # 영업 담당자: 재개·이관 권한 없음 → 목록에 없다. NEW에서 적격은 LEAD_STEP_SKIPPED
    assert body["availableActions"] == [
        {"action": "update", "enabled": True, "reasonCode": None},
        {"action": "start-contact", "enabled": True, "reasonCode": None},
        {"action": "qualify", "enabled": False, "reasonCode": "LEAD_STEP_SKIPPED"},
        {"action": "disqualify", "enabled": True, "reasonCode": None},
        {"action": "convert", "enabled": False, "reasonCode": "INVALID_STATE_TRANSITION"},
        {"action": "log-activity", "enabled": True, "reasonCode": None},
        {"action": "add-task", "enabled": True, "reasonCode": None},
    ]
    detail = rep.get(f"{LEADS}/{body['id']}")
    assert detail.status_code == 200 and detail.headers["ETag"] == '"1"'
    assert audit_actions(env, "A", body["id"]) == ["lead.create"]
    manager_view = env.user("A", "manager").get(f"{LEADS}/{body['id']}").json()
    assert {a["action"] for a in manager_view["availableActions"]} == {
        "update",
        "start-contact",
        "qualify",
        "disqualify",
        "reopen",
        "convert",
        "transfer",
        "log-activity",
        "add-task",
    }


def test_create_validation_and_owner_rules(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    bad = rep.post(
        LEADS,
        json={
            "companyName": "   ",
            "email": "not-an-email",
            "sourceCode": code_id(env, "A", "DISQUALIFY_REASON", "NO_NEED"),
        },
    )
    assert bad.status_code == 422, bad.text
    assert {(e["field"], e["code"]) for e in bad.json()["errors"]} == {
        ("companyName", "REQUIRED"),
        ("email", "INVALID_FORMAT"),
        ("sourceCode", "INVALID_CHOICE"),
    }
    # 다른 기업 코드값도 INVALID_CHOICE
    other = rep.post(
        LEADS,
        json={"companyName": "x", "sourceCode": code_id(env, "B", "LEAD_SOURCE", "WEB")},
    )
    assert other.status_code == 422 and other.json()["errors"][0]["code"] == "INVALID_CHOICE"
    # 영업 담당자는 남의 소유로 만들 수 없다
    assert (
        rep.post(LEADS, json={"companyName": "x", "ownerUserId": str(rep2.user_id)}).status_code
        == 403
    )
    manager = env.user("A", "manager")
    assigned = create_lead(manager, ownerUserId=str(rep2.user_id))
    assert assigned["owner"]["id"] == str(rep2.user_id)
    # 다른 기업 사용자를 소유자로: INACTIVE_ASSIGNEE(존재 비노출)
    cross = manager.post(
        LEADS, json={"companyName": "x", "ownerUserId": str(env.user("B", "rep").user_id)}
    )
    assert cross.status_code == 409 and cross.json()["code"] == "INACTIVE_ASSIGNEE"


def test_update_only_open_leads_and_if_match(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = create_lead(rep)
    url = f"{LEADS}/{lead['id']}"
    assert rep.patch(url, json={"phone": "010"}).status_code == 428
    stale = rep.patch(url, json={"phone": "010"}, headers=if_match(9))
    assert stale.status_code == 412 and stale.json()["currentVersion"] == 1
    ok = rep.patch(url, json={"phone": "010-1111-2222", "contactName": None}, headers=if_match(1))
    assert ok.status_code == 200, ok.text
    assert ok.json()["phone"] == "010-1111-2222" and ok.json()["version"] == 2
    status = rep.patch(url, json={"status": "QUALIFIED"}, headers=if_match(2))
    assert status.status_code == 422 and status.json()["errors"][0]["code"] == "UNKNOWN_FIELD"
    reason = code_id(env, "A", "DISQUALIFY_REASON", "NO_NEED")
    closed = act(rep, ok.json(), "disqualify", {"reasonCode": reason}).json()
    res = rep.patch(url, json={"phone": "011"}, headers=if_match(closed["version"]))
    assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION"


def test_new_to_qualified_is_blocked_without_history(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = create_lead(rep)
    res = act(rep, lead, "qualify")
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "LEAD_STEP_SKIPPED" and res.json()["nextAction"] == "START_CONTACT"
    assert audit_actions(env, "A", lead["id"]) == ["lead.create"]
    # 접촉 시작 후 연속으로 적격 처리 가능
    lead = advance(rep, lead, "start-contact", "qualify")
    assert lead["status"] == "QUALIFIED"
    assert audit_actions(env, "A", lead["id"]) == [
        "lead.create",
        "lead.start_contact",
        "lead.qualify",
    ]


def test_disqualify_requires_reason_and_note_when_code_requires(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = create_lead(rep)
    missing = act(rep, lead, "disqualify", {})
    assert missing.status_code == 422 and missing.json()["errors"][0] == {
        "field": "reasonCode",
        "code": "REQUIRED",
        "message": "필수 항목입니다.",
    }
    wrong_set = act(
        rep, lead, "disqualify", {"reasonCode": code_id(env, "A", "LEAD_SOURCE", "WEB")}
    )
    assert wrong_set.status_code == 422
    assert wrong_set.json()["errors"][0]["code"] == "INVALID_CHOICE"
    other = code_id(env, "A", "DISQUALIFY_REASON", "OTHER")
    no_note = act(rep, lead, "disqualify", {"reasonCode": other, "note": " "})
    assert no_note.status_code == 422, no_note.text
    assert no_note.json()["errors"][0]["code"] == "NOTE_REQUIRED"
    ok = act(rep, lead, "disqualify", {"reasonCode": other, "note": "예산 동결"})
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["status"] == "DISQUALIFIED" and body["disqualifyReason"]["code"] == "OTHER"
    assert body["disqualifyNote"] == "예산 동결"
    # 영업 담당자: 재개 권한 없음(목록에서 빠짐)
    assert "reopen" not in {a["action"] for a in body["availableActions"]}


def test_reopen_by_manager_with_reason(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    lead = create_lead(rep)
    reason = code_id(env, "A", "DISQUALIFY_REASON", "NO_CONTACT")
    lead = act(rep, lead, "disqualify", {"reasonCode": reason}).json()
    assert act(rep, lead, "reopen", {"reason": "재접촉"}).status_code == 403
    blank = act(manager, lead, "reopen", {"reason": "   "})
    assert blank.status_code == 422 and blank.json()["errors"][0]["code"] == "REASON_REQUIRED"
    res = act(manager, lead, "reopen", {"reason": "고객 재문의"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "CONTACTING"
    assert body["disqualifyReason"] is None and body["disqualifyNote"] is None
    assert audit_actions(env, "A", lead["id"])[-1] == "lead.reopen"


def test_transfer_by_manager_open_leads_only(env: Env) -> None:
    rep, rep2, manager = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    lead = create_lead(rep)
    body = {"ownerUserId": str(rep2.user_id)}
    assert act(rep, lead, "transfer", body).status_code == 403
    res = act(manager, lead, "transfer", body)
    assert res.status_code == 200, res.text
    assert res.json()["owner"]["id"] == str(rep2.user_id)
    # 이전 소유자는 더 이상 볼 수 없다(OWN 범위 → 404)
    assert rep.get(f"{LEADS}/{lead['id']}").status_code == 404
    assert rep2.get(f"{LEADS}/{lead['id']}").status_code == 200
    converted = qualified_lead(manager)
    converted = act(manager, converted, "convert", convert_body(), key()).json()
    closed = act(manager, converted, "transfer", body)
    assert closed.status_code == 409 and closed.json()["code"] == "INVALID_STATE_TRANSITION"


def test_two_company_isolation(env: Env) -> None:
    a_rep, b_manager = env.user("A", "rep"), env.user("B", "manager")
    lead = create_lead(a_rep)
    for user in (b_manager, env.user("B", "rep")):
        res = user.get(f"{LEADS}/{lead['id']}")
        assert res.status_code == 404 and res.json()["code"] == "NOT_FOUND"
        listed = user.get(LEADS, pageSize="200").json()
        assert lead["id"] not in {i["id"] for i in listed["items"]}
        assert act(user, lead, "start-contact").status_code == 404
    # 같은 기업 다른 담당자도 404 (요약 수준 없음)
    assert env.user("A", "rep2").get(f"{LEADS}/{lead['id']}").status_code == 404
    # 운영 관리자·연동 운영자는 Lead 권한이 없다
    assert env.user("A", "admin").get(LEADS).status_code == 403
    assert env.user("A", "integration").get(LEADS).status_code == 403


def test_list_search_and_filters(env: Env) -> None:
    rep = env.user("A", "rep")
    marker = "검색표식리드"
    first = create_lead(rep, companyName=f"{marker} 하나")
    second = advance(rep, create_lead(rep, companyName=f"{marker} 둘"), "start-contact")
    found = rep.get(LEADS, q=marker, sort="companyName").json()
    assert [i["id"] for i in found["items"]] == [second["id"], first["id"]]
    contacting = rep.get(LEADS, q=marker, status="CONTACTING").json()
    assert [i["id"] for i in contacting["items"]] == [second["id"]]
    item = contacting["items"][0]
    assert "availableActions" not in item and "relatedCounts" not in item
    assert item["version"] == 2


def test_lead_codes_in_use_cannot_be_deleted(env: Env) -> None:
    rep = env.user("A", "rep")
    source = code_id(env, "A", "LEAD_SOURCE", "EVENT")
    create_lead(rep, sourceCode=source)
    admin = env.user("A", "admin")
    hooks = build_hook_registry()
    from uuid import UUID

    with pytest.raises(iam.ReferenceDataError) as exc:
        env.run_as(
            admin.tenant,
            lambda s: iam.delete_code_value(s, hooks, code_value_id=UUID(source)),
        )
    assert exc.value.code == iam.CODE_IN_USE


def test_sales_code_guard_checks_lead_codes_and_loss_reasons(env: Env) -> None:
    """sales의 CODE_USAGE_GUARD 구현은 하나(모듈당 하나)다 — Lead 코드와 손실 사유(V3)를 모두 검사한다."""
    from uuid import UUID

    from chz_crm.modules.sales import public as sales

    manager = env.user("A", "manager")
    guard = sales.code_usage_guard()
    source = code_id(env, "A", "LEAD_SOURCE", "REFERRAL")
    reason = code_id(env, "A", "DISQUALIFY_REASON", "DUPLICATE")
    loss = code_id(env, "A", "LOSS_REASON", "HOLD")

    def check(code_set: str, value: str) -> bool:
        def fn(s: Any) -> bool:
            rejection = guard.check(s, code_set_code=code_set, code_value_id=UUID(value))
            return rejection is not None

        result: bool = env.run_as(manager.tenant, fn)
        return result

    assert not check("LEAD_SOURCE", source) and not check("LOSS_REASON", loss)
    create_lead(manager, sourceCode=source)
    act(manager, create_lead(manager), "disqualify", {"reasonCode": reason})
    lead = act(manager, qualified_lead(manager), "convert", convert_body(), key()).json()
    opportunity_id = lead["conversion"]["opportunity"]["id"]
    opportunity = manager.get(f"/api/v1/opportunities/{opportunity_id}").json()
    lost = manager.post(
        f"/api/v1/opportunities/{opportunity_id}/actions/lose",
        json={"lossReasonCode": loss},
        headers=if_match(opportunity["version"]),
    )
    assert lost.status_code == 200, lost.text
    assert check("LEAD_SOURCE", source)
    assert check("DISQUALIFY_REASON", reason)
    assert check("LOSS_REASON", loss)
