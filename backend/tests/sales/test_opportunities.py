"""V3 영업기회 API: 생성·조회·수정·단계 이동·Lost·재개·이관·이력 (DE B3·B4·B5, dm §3.2, api §3)."""

from __future__ import annotations

from typing import Any

from tests.customer.conftest import create_contact
from tests.sales.conftest import (
    OPPS,
    Env,
    act,
    code_id,
    create_account,
    create_opportunity,
    if_match,
    stage_ids,
)


def _actions(body: dict[str, Any]) -> dict[str, tuple[bool, str | None]]:
    return {a["action"]: (a["enabled"], a["reasonCode"]) for a in body["availableActions"]}


def test_create_defaults_first_open_stage_and_returns_detail(env: Env) -> None:
    rep = env.user("A", "rep")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])
    res = rep.post(
        OPPS,
        json={
            "accountId": account["id"],
            "name": "  라인 증설  ",
            "primaryContactId": contact["id"],
            "expectedAmount": {"currency": "KRW", "amount": "150000"},
            "expectedCloseDate": "2026-12-20",
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert res.headers["ETag"] == f'"{body["version"]}"'
    assert res.headers["Location"] == f"{OPPS}/{body['id']}"
    assert body["name"] == "라인 증설"
    assert body["status"] == "OPEN"
    assert body["stage"]["stageKey"] == "QUALIFICATION"
    assert body["stage"]["category"] == "OPEN"
    assert body["opportunityNumber"].startswith("O-")
    assert body["expectedAmount"] == {"currency": "KRW", "amount": "150000"}
    assert body["account"] == {
        "id": account["id"],
        "name": account["name"],
        "accountNumber": account["accountNumber"],
    }
    assert body["primaryContact"] == {"id": contact["id"], "name": contact["name"]}
    assert body["owner"]["id"] == str(rep.user_id)
    assert body["closedAt"] is None and body["closedOwner"] is None
    # V6: 견적 건수(조회자 범위)
    assert body["relatedCounts"] == {"activities": 0, "openTasks": 0, "quotations": 0}
    # 영업 담당자: 수정·단계 이동·Lost (재개·이관 권한 없음 → 목록에 없음)
    assert _actions(body) == {
        "update": (True, None),
        "change-stage": (True, None),
        "lose": (True, None),
        "log-activity": (True, None),  # V4-BE-b
        "add-task": (True, None),
        "create-quotation": (True, None),  # V6 C-08
    }
    got = rep.get(f"{OPPS}/{body['id']}")
    assert got.status_code == 200
    assert got.json() == body


def test_create_validation_and_link_rules(env: Env) -> None:
    rep = env.user("A", "rep")
    manager = env.user("A", "manager")
    account = create_account(rep)
    other_account = create_account(rep)
    other_contact = create_contact(rep, other_account["id"])

    blank = rep.post(OPPS, json={"accountId": account["id"], "name": "   "})
    assert blank.status_code == 422
    assert blank.json()["errors"][0]["field"] == "name"

    currency = rep.post(
        OPPS,
        json={
            "accountId": account["id"],
            "name": "통화 오류",
            "expectedAmount": {"currency": "USD", "amount": "10.00"},
        },
    )
    assert currency.status_code == 422
    assert currency.json()["errors"][0] == {
        "field": "expectedAmount.currency",
        "code": "INVALID_CHOICE",
        "message": "기업 기준 통화(KRW)만 쓸 수 있습니다.",
    }

    scale = rep.post(
        OPPS,
        json={
            "accountId": account["id"],
            "name": "자릿수",
            "expectedAmount": {"currency": "KRW", "amount": "10.5"},
        },
    )
    assert scale.status_code == 422
    assert scale.json()["errors"][0]["code"] == "DECIMAL_SCALE_EXCEEDED"

    limit = rep.post(
        OPPS,
        json={
            "accountId": account["id"],
            "name": "한도",
            "expectedAmount": {"currency": "KRW", "amount": "1000000000000"},
        },
    )
    assert limit.status_code == 422
    assert limit.json()["errors"][0]["code"] == "AMOUNT_LIMIT_EXCEEDED"

    wrong_contact = rep.post(
        OPPS,
        json={
            "accountId": account["id"],
            "name": "담당자",
            "primaryContactId": other_contact["id"],
        },
    )
    assert wrong_contact.status_code == 409
    assert wrong_contact.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"

    # 영업 담당자는 남을 소유자로 만들 수 없다(403), 영업 관리자는 가능
    rep2 = env.user("A", "rep2")
    other_owner = rep.post(
        OPPS, json={"accountId": account["id"], "name": "남의 것", "ownerUserId": str(rep2.user_id)}
    )
    assert other_owner.status_code == 403
    by_manager = create_opportunity(manager, account["id"], ownerUserId=str(rep2.user_id))
    assert by_manager["owner"]["id"] == str(rep2.user_id)

    # 다른 기업 사용자를 소유자로 → INACTIVE_ASSIGNEE(존재 비노출)
    outsider = env.user("B", "rep")
    cross = manager.post(
        OPPS, json={"accountId": account["id"], "name": "x", "ownerUserId": str(outsider.user_id)}
    )
    assert cross.status_code == 409
    assert cross.json()["code"] == "INACTIVE_ASSIGNEE"

    # 다른 기업 고객 → 404
    b_account = create_account(env.user("B", "rep"))
    assert rep.post(OPPS, json={"accountId": b_account["id"], "name": "x"}).status_code == 404


def test_archived_account_rejects_new_opportunity(env: Env) -> None:
    manager = env.user("A", "manager")
    account = create_account(manager)
    archived = manager.post(
        f"/api/v1/accounts/{account['id']}/actions/archive", headers=if_match(account["version"])
    )
    assert archived.status_code == 200, archived.text
    res = manager.post(OPPS, json={"accountId": account["id"], "name": "보관 고객 기회"})
    assert res.status_code == 409
    assert res.json()["code"] == "ACCOUNT_ARCHIVED"


def test_stage_moves_lose_reopen_transfer_and_history(env: Env) -> None:
    rep = env.user("A", "rep")
    manager = env.user("A", "manager")
    stages = stage_ids(rep)
    account = create_account(rep)
    opp = create_opportunity(
        rep, account["id"], expectedAmount={"currency": "KRW", "amount": "150000"}
    )

    # 전진: 사유 없이
    moved = act(rep, opp, "change-stage", {"stageId": stages["NEGOTIATION"]})
    assert moved.status_code == 200, moved.text
    opp = moved.json()
    assert opp["stage"]["stageKey"] == "NEGOTIATION"

    # 역행: 사유 필수
    no_reason = act(rep, opp, "change-stage", {"stageId": stages["PROPOSAL"]})
    assert no_reason.status_code == 422
    assert no_reason.json()["errors"][0]["field"] == "reason"
    assert no_reason.json()["errors"][0]["code"] == "REASON_REQUIRED"
    back = act(rep, opp, "change-stage", {"stageId": stages["PROPOSAL"], "reason": "요구 재확인"})
    assert back.status_code == 200, back.text
    opp = back.json()

    # Lost: 기타는 메모 필수
    other = code_id(env, rep, "LOSS_REASON", "OTHER")
    no_note = act(rep, opp, "lose", {"lossReasonCode": other})
    assert no_note.status_code == 422
    assert no_note.json()["errors"][0]["code"] == "NOTE_REQUIRED"
    lost = act(rep, opp, "lose", {"lossReasonCode": other, "note": "내부 사정"})
    assert lost.status_code == 200, lost.text
    opp = lost.json()
    assert opp["status"] == "LOST"
    assert opp["stage"]["stageKey"] == "LOST"
    assert opp["closedAt"] is not None
    assert opp["closedOwner"]["id"] == str(rep.user_id)
    assert opp["lossReason"]["code"] == "OTHER"
    assert opp["closeNote"] == "내부 사정"
    assert opp["lastOpenStage"]["stageKey"] == "PROPOSAL"
    assert _actions(opp) == {
        "update": (False, "INVALID_STATE_TRANSITION"),
        "change-stage": (False, "INVALID_STATE_TRANSITION"),
        "lose": (False, "INVALID_STATE_TRANSITION"),
        "log-activity": (True, None),  # V4-BE-b: 종결 기회에도 활동은 사후 기록
        "add-task": (False, "TASK_TARGET_CLOSED"),
        "create-quotation": (False, "INVALID_STATE_TRANSITION"),  # V6: 종결 기회에는 견적 작성 불가
    }

    # 재개: 영업 담당자는 권한 없음(403), 관리자는 사유 필수
    assert act(rep, opp, "reopen", {"reason": "다시"}).status_code == 403
    blank = act(manager, opp, "reopen", {"reason": " "})
    assert blank.status_code == 422
    reopened = act(manager, opp, "reopen", {"reason": "고객 재검토"})
    assert reopened.status_code == 200, reopened.text
    opp = reopened.json()
    assert opp["status"] == "OPEN"
    assert opp["stage"]["stageKey"] == "PROPOSAL"
    assert opp["closedAt"] is None and opp["closedOwner"] is None and opp["lossReason"] is None

    # 이관(관리자)
    rep2 = env.user("A", "rep2")
    transferred = act(manager, opp, "transfer", {"ownerUserId": str(rep2.user_id)})
    assert transferred.status_code == 200, transferred.text
    opp = transferred.json()
    assert opp["owner"]["id"] == str(rep2.user_id)
    # 이전 소유자(영업 담당자)에게는 이제 범위 밖 = 404
    assert rep.get(f"{OPPS}/{opp['id']}").status_code == 404

    history = manager.get(f"{OPPS}/{opp['id']}/stage-history")
    assert history.status_code == 200
    entries = history.json()["items"]
    assert [e["transition"] for e in entries] == [
        "ADVANCE",
        "REGRESS",
        "LOSE",
        "REOPEN",
        "TRANSFER",
    ]
    assert entries[1]["reason"] == "요구 재확인"
    assert entries[2]["lossReason"]["code"] == "OTHER"
    assert entries[2]["owner"]["id"] == str(rep.user_id)
    assert entries[4]["owner"]["id"] == str(rep2.user_id)
    assert entries[0]["amount"] == {"currency": "KRW", "amount": "150000"}


def test_patch_updates_open_only(env: Env) -> None:
    rep = env.user("A", "rep")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])
    opp = create_opportunity(rep, account["id"])
    res = rep.patch(
        f"{OPPS}/{opp['id']}",
        json={
            "name": "바뀐 기회명",
            "primaryContactId": contact["id"],
            "expectedAmount": {"currency": "KRW", "amount": "5000"},
            "expectedCloseDate": "2027-01-31",
        },
        headers=if_match(opp["version"]),
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["version"] == opp["version"] + 1
    assert body["primaryContact"]["id"] == contact["id"]
    assert body["expectedAmount"]["amount"] == "5000"
    # If-Match 없음 428, 옛 버전 412
    assert rep.patch(f"{OPPS}/{opp['id']}", json={"name": "x"}).status_code == 428
    stale = rep.patch(f"{OPPS}/{opp['id']}", json={"name": "x"}, headers=if_match(opp["version"]))
    assert stale.status_code == 412
    # 종결 뒤 수정 409
    lost = act(rep, body, "lose", {"lossReasonCode": code_id(env, rep, "LOSS_REASON", "PRICE")})
    assert lost.status_code == 200
    closed = rep.patch(
        f"{OPPS}/{opp['id']}", json={"name": "x"}, headers=if_match(lost.json()["version"])
    )
    assert closed.status_code == 409
    assert closed.json()["code"] == "INVALID_STATE_TRANSITION"


def test_pipeline_stages_lookup_for_every_role(env: Env) -> None:
    for key in ("admin", "manager", "rep", "integration"):
        res = env.user("A", key).get("/api/v1/pipeline-stages")
        assert res.status_code == 200, (key, res.text)
        items = res.json()["items"]
        assert [s["stageKey"] for s in items] == [
            "QUALIFICATION",
            "PROPOSAL",
            "NEGOTIATION",
            "WON",
            "LOST",
        ]
        assert [s["allowsQuoteSend"] for s in items] == [False, True, True, False, False]


def test_loss_reasons_match_seed_and_only_other_needs_note(env: Env) -> None:
    """요구사항 B4 6종: 기타만 메모 필수(시드 `requires_note`와 lose 검증이 같다). 비활성 코드는 선택 불가."""
    from sqlalchemy import select

    from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue

    rep = env.user("A", "rep")

    def seeded(s: Any) -> list[tuple[str, str, bool, bool]]:
        rows = s.execute(
            select(CodeValue.code, CodeValue.label, CodeValue.requires_note, CodeValue.is_active)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == "LOSS_REASON")
            .order_by(CodeValue.sort_order)
        ).all()
        return [tuple(r) for r in rows]

    assert env.run_as(rep.tenant, seeded) == [
        ("PRICE", "예산/가격", False, True),
        ("COMPETITOR", "경쟁사", False, True),
        ("HOLD", "프로젝트 보류·취소", False, True),
        ("MISMATCH", "요구 불일치", False, True),
        ("NO_RESPONSE", "무응답", False, True),
        ("OTHER", "기타", True, True),
    ]
    for code in ("PRICE", "COMPETITOR", "HOLD", "MISMATCH", "NO_RESPONSE"):
        opp = create_opportunity(rep, create_account(rep)["id"])
        res = act(rep, opp, "lose", {"lossReasonCode": code_id(env, rep, "LOSS_REASON", code)})
        assert res.status_code == 200, (code, res.text)
        assert res.json()["lossReason"]["code"] == code
    opp = create_opportunity(rep, create_account(rep)["id"])
    other = code_id(env, rep, "LOSS_REASON", "OTHER")
    assert act(rep, opp, "lose", {"lossReasonCode": other}).json()["errors"][0]["code"] == (
        "NOTE_REQUIRED"
    )

    # 비활성(옛 판) 코드는 선택할 수 없다
    def add_retired(s: Any) -> str:
        set_id = s.scalar(select(CodeSet.id).where(CodeSet.code == "LOSS_REASON"))
        row = CodeValue(
            code_set_id=set_id, code="TIMING", label="시기 불일치", sort_order=90, is_active=False
        )
        s.add(row)
        s.flush()
        return str(row.id)

    retired = env.run_as(rep.tenant, add_retired)
    res = act(rep, opp, "lose", {"lossReasonCode": retired})
    assert res.status_code == 422
    assert res.json()["errors"][0] == {
        "field": "lossReasonCode",
        "code": "INVALID_CHOICE",
        "message": "선택할 수 없는 실패 사유입니다.",
    }
