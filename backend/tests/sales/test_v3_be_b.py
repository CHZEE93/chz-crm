"""V3-BE-b 후속: 사유 누락 코드 통일, stage-summary 범주 필터, 등록·수정 422가 모든 필드 오류를 한 번에."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from tests.customer.conftest import create_account, create_contact, if_match
from tests.lead.conftest import LEADS, create_lead
from tests.lead.conftest import act as lead_act
from tests.sales.conftest import (
    OPPS,
    Env,
    act,
    code_id,
    create_opportunity,
    stage_ids,
)


def _codes(res: Any) -> dict[str, str]:
    assert res.status_code == 422, res.text
    return {e["field"]: e["code"] for e in res.json()["errors"]}


def _stage_keys(res: Any) -> list[str]:
    assert res.status_code == 200, res.text
    return [i["stage"]["stageKey"] for i in res.json()["items"]]


# ---------------------------------------------------------------- 2. 사유 누락은 REASON_REQUIRED


def test_missing_reason_is_reason_required_everywhere(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    account = create_account(rep)
    price = code_id(env, rep, "LOSS_REASON", "PRICE")

    # 영업기회 재개: 누락·빈값·공백
    opp = create_opportunity(rep, account["id"])
    lost = act(rep, opp, "lose", {"lossReasonCode": price}).json()
    for body in ({}, {"reason": ""}, {"reason": "   "}):
        assert _codes(act(manager, lost, "reopen", body)) == {"reason": "REASON_REQUIRED"}, body

    # 단계 역행(선택 필드라 서비스가 판정) — 기존과 같은 코드
    stages = stage_ids(rep)
    open_opp = create_opportunity(rep, account["id"])
    moved = act(rep, open_opp, "change-stage", {"stageId": stages["NEGOTIATION"]}).json()
    back = act(rep, moved, "change-stage", {"stageId": stages["PROPOSAL"]})
    assert _codes(back) == {"reason": "REASON_REQUIRED"}

    # lose의 견적 철회 사유도 같은 코드
    withdraw = act(rep, moved, "lose", {"lossReasonCode": price, "withdrawQuotation": {}})
    assert _codes(withdraw) == {"withdrawQuotation.reason": "REASON_REQUIRED"}

    # 담당자 비활성화
    contact = create_contact(rep, account["id"])
    res = rep.post(
        f"/api/v1/contacts/{contact['id']}/actions/deactivate", json={}, headers=if_match(1)
    )
    assert _codes(res) == {"reason": "REASON_REQUIRED"}

    # Lead 재개
    lead = create_lead(rep)
    lead = lead_act(rep, lead, "start-contact").json()
    reason = code_id(env, rep, "DISQUALIFY_REASON", "NO_CONTACT")
    lead = lead_act(rep, lead, "disqualify", {"reasonCode": reason}).json()
    for body in ({}, {"reason": ""}, {"reason": " "}):
        assert _codes(lead_act(manager, lead, "reopen", body)) == {"reason": "REASON_REQUIRED"}


# ---------------------------------------------------------------- 3. stage-summary 범주 필터


def test_stage_summary_drops_categories_outside_the_status_filter(env: Env) -> None:
    manager = env.user("A", "manager")
    url = f"{OPPS}/stage-summary"
    assert _stage_keys(manager.get(url)) == [
        "QUALIFICATION",
        "PROPOSAL",
        "NEGOTIATION",
        "WON",
        "LOST",
    ]
    assert _stage_keys(manager.get(url, status="OPEN")) == [
        "QUALIFICATION",
        "PROPOSAL",
        "NEGOTIATION",
    ]
    assert _stage_keys(manager.get(url, status="WON")) == ["WON"]
    assert _stage_keys(manager.get(url, status="LOST")) == ["LOST"]
    assert _stage_keys(manager.get(url, **{"status[ne]": "OPEN"})) == ["WON", "LOST"]
    # 다른 필터(소유자 등)는 단계를 줄이지 않는다
    other = manager.get(url, ownerUserId=str(uuid4()))
    assert len(_stage_keys(other)) == 5 and other.json()["total"] == 0


# ---------------------------------------------------------------- 4. 422가 모든 필드 오류를 한 번에


def test_lead_create_and_update_return_all_field_errors_at_once(env: Env) -> None:
    rep = env.user("A", "rep")
    # 스키마 오류(빈 회사명)와 서비스 검증(이메일·전화 형식)이 같은 응답에
    res = rep.post(LEADS, json={"companyName": "", "email": "not-an-email", "phone": "abc"})
    assert _codes(res) == {
        "companyName": "TOO_SHORT",
        "email": "INVALID_FORMAT",
        "phone": "INVALID_FORMAT",
    }
    # 공백뿐인 회사명(서비스 규칙) + 스키마 오류(너무 긴 이름) + 형식 오류
    res = rep.post(
        LEADS, json={"companyName": "  ", "contactName": "x" * 101, "email": "bad@", "phone": "?"}
    )
    assert _codes(res) == {
        "companyName": "REQUIRED",
        "contactName": "TOO_LONG",
        "email": "INVALID_FORMAT",
        "phone": "INVALID_FORMAT",
    }
    lead = create_lead(rep)
    patch = rep.patch(
        f"{LEADS}/{lead['id']}",
        json={"companyName": "", "email": "nope", "phone": "x"},
        headers=if_match(lead["version"]),
    )
    assert _codes(patch) == {
        "companyName": "TOO_SHORT",
        "email": "INVALID_FORMAT",
        "phone": "INVALID_FORMAT",
    }


def test_account_and_contact_return_all_field_errors_at_once(env: Env) -> None:
    rep = env.user("A", "rep")
    res = rep.post(
        "/api/v1/accounts", json={"name": "", "websiteDomain": "not a domain!", "phone": "abc"}
    )
    assert _codes(res) == {
        "name": "TOO_SHORT",
        "websiteDomain": "INVALID_FORMAT",
        "phone": "INVALID_FORMAT",
    }
    account = create_account(rep)
    patch = rep.patch(
        f"/api/v1/accounts/{account['id']}",
        json={"name": "", "phone": "abc"},
        headers=if_match(account["version"]),
    )
    assert _codes(patch) == {"name": "TOO_SHORT", "phone": "INVALID_FORMAT"}

    res = rep.post(
        "/api/v1/contacts",
        json={
            "accountId": account["id"],
            "name": "",
            "businessEmail": "nope@",
            "businessPhone": "abc",
        },
    )
    assert _codes(res) == {
        "name": "TOO_SHORT",
        "businessEmail": "INVALID_FORMAT",
        "businessPhone": "INVALID_FORMAT",
    }


def test_opportunity_returns_all_field_errors_at_once(env: Env) -> None:
    rep = env.user("A", "rep")
    account = create_account(rep)
    res = rep.post(
        OPPS, json={"accountId": account["id"], "name": "   ", "expectedCloseDate": "내일"}
    )
    assert _codes(res) == {"name": "REQUIRED", "expectedCloseDate": "INVALID_FORMAT"}
    opp = create_opportunity(rep, account["id"])
    patch = rep.patch(
        f"{OPPS}/{opp['id']}",
        json={"name": " ", "expectedCloseDate": "내일"},
        headers=if_match(opp["version"]),
    )
    assert _codes(patch) == {"name": "REQUIRED", "expectedCloseDate": "INVALID_FORMAT"}


def test_product_errors_are_returned_together(env: Env) -> None:
    admin = env.user("A", "admin")
    res = admin.post(
        "/api/v1/products",
        json={
            "code": f"V3B-{uuid4().hex[-10:]}",
            "name": "참조 오류 상품",
            "type": "GOODS",
            "uomId": str(uuid4()),
            "basePrice": "1000",
            "defaultTaxRateId": str(uuid4()),
        },
    )
    assert _codes(res) == {"uomId": "INVALID_VALUE", "defaultTaxRateId": "INVALID_VALUE"}
    # 스키마 오류 여러 개도 한 번에
    bad = admin.post(
        "/api/v1/products", json={"code": "", "name": " x", "type": "NOPE", "basePrice": "1"}
    )
    assert len(_codes(bad)) >= 3
