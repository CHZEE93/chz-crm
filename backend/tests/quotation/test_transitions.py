"""V6 견적 C-09: 상태 전이(submit~withdraw)·만료·즉시 개정·견적 훅(보관·Lost·이관) (dm §3.3, rules §3·§4·§5·§7,
api §3.1·§6.2, FR D2·D3·인수 기준 A·B4·D). 가상 데이터."""

from __future__ import annotations

import logging
import re
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application import quotations as quotation_service
from chz_crm.modules.quotation.application.dto import ReviseIn
from chz_crm.modules.sales import public as sales
from chz_crm.modules.sales.application import opportunities as opportunity_service
from chz_crm.modules.sales.application.opportunity_dto import LoseIn
from chz_crm.shared.errors import ApiError
from chz_crm.shared.hooks import HookRejection
from tests.conftest import T0
from tests.quotation.conftest import (
    OPPS,
    QUOTES,
    Env,
    User,
    create_opportunity,
    create_product,
    create_quotation,
    deactivate_product,
    if_match,
    line,
    raw,
    save_lines,
)
from tests.quotation.transition_support import (
    ACTIONS,
    ALLOWED,
    RESULT,
    act,
    actions_of,
    audits,
    clock_at,
    history,
    new_quote,
    prepare,
    revision,
    stored,
)
from tests.sales.conftest import code_id, stage_ids

ERROR_STATUS = {
    "NOT_LATEST_REVISION": 409,
    "QUOTATION_EXPIRED": 409,
    "INVALID_STATE_TRANSITION": 409,
    "SELF_DECISION_FORBIDDEN": 409,
    "STAGE_NOT_ALLOWED": 409,
    "VALID_UNTIL_PASSED": 422,
    "INACTIVE_PRODUCT": 422,
    "VALIDATION_ERROR": 422,
}


def _problem_code(res: Any) -> str:
    body = res.json()
    if body["code"] == "VALIDATION_ERROR":
        codes = {e["code"] for e in body["errors"]}
        for code in ("VALID_UNTIL_PASSED", "INACTIVE_PRODUCT"):
            if code in codes:
                return code
    return str(body["code"])


def _assert_matches_actions(before: dict[str, Any], action: str, res: Any) -> None:
    """availableActions(조회)와 실제 요청 결과가 같은 판정이다(api §3.1)."""
    entry = actions_of(before)[action]
    if entry["enabled"]:
        assert res.status_code == 200, (action, res.text)
    else:
        reason = entry["reasonCode"]
        assert res.status_code == ERROR_STATUS[reason], (action, reason, res.text)
        assert _problem_code(res) == reason, (action, res.text)


# ---------------------------------------------------------------- 전이표 전수 (상태 × 행위)

STATES = [
    "DRAFT",
    "PENDING_APPROVAL",
    "APPROVED",
    "REJECTED",
    "SENT",
    "DECLINED",
    "WITHDRAWN",
    "EXPIRED",
    "ACCEPTED",
    "PENDING_APPROVAL@expired",
    "APPROVED@expired",
    "SENT@expired",
]


@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize("state", STATES)
def test_transition_table_and_available_actions_agree(env: Env, state: str, action: str) -> None:
    """저장 상태 × 행위 전수: 허용이면 200·결과 상태, 아니면 409 코드. 조회의 availableActions와 같다."""
    manager = env.user("A", "manager")
    status, _, flag = state.partition("@")
    expired = flag == "expired"
    quote = new_quote(env)
    prepare(env, quote, status, expired=expired)
    before = revision(manager, quote)
    res = act(manager, quote, action, version=before["version"])
    _assert_matches_actions(before, action, res)
    after = stored(env, manager, quote)
    if expired or status == "EXPIRED":
        assert res.status_code == 409 and res.json()["code"] == "QUOTATION_EXPIRED"
        assert res.json()["nextAction"] == "REVISE"
        assert after["status"] == "EXPIRED" and after["latest_status"] == "EXPIRED"
    elif action in ALLOWED.get(status, set()):
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["status"] == RESULT[action] and after["status"] == RESULT[action]
        assert after["latest_status"] == RESULT[action]  # 계보 파생 값도 같은 트랜잭션
        assert res.headers["ETag"] == f'"{body["version"]}"'
        assert body["version"] == before["version"] + 1
        last = history(env, manager, after["id"])[-1]
        assert (last["from_status"], last["to_status"]) == (status, RESULT[action])
        assert len(audits(env, manager, after["id"], f"quotation.{action}")) == 1
    else:
        assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION"
        assert after["status"] == status


def test_reason_is_required_and_blank_reason_rejected(env: Env) -> None:
    manager = env.user("A", "manager")
    quote = new_quote(env)
    prepare(env, quote, "PENDING_APPROVAL")
    for action in ("reject", "withdraw"):
        for body in ({}, {"reason": ""}, {"reason": "   "}):
            res = act(manager, quote, action, body=body)
            assert res.status_code == 422, res.text
            assert {e["field"]: e["code"] for e in res.json()["errors"]} == {
                "reason": "REASON_REQUIRED"
            }
    assert stored(env, manager, quote)["status"] == "PENDING_APPROVAL"


def test_full_flow_records_actors_and_reasons(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    product = create_product(env, "A")
    opp = create_opportunity(rep)
    quote = create_quotation(rep, opp, lines=[line(product)])
    submitted = act(rep, quote, "submit")
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["submittedBy"]["id"] == str(rep.user_id)
    assert submitted.json()["submittedAt"] == T0.isoformat().replace("+00:00", "Z")
    detail = rep.get(f"{QUOTES}/{quote['id']}").json()
    assert detail["status"] == "PENDING_APPROVAL" and detail["version"] == quote["version"] + 1
    approved = act(manager, quote, "approve")
    assert approved.status_code == 200, approved.text
    assert approved.json()["decidedBy"]["id"] == str(manager.user_id)
    # 자격 확인 단계에서는 발송 불가(STAGE_NOT_ALLOWED), 제안 단계로 옮기면 발송
    blocked = act(rep, quote, "send")
    assert blocked.status_code == 409 and blocked.json()["code"] == "STAGE_NOT_ALLOWED"
    assert blocked.json()["nextAction"] == "CHANGE_STAGE"
    assert actions_of(revision(rep, quote))["send"]["reasonCode"] == "STAGE_NOT_ALLOWED"
    current = rep.get(f"{OPPS}/{opp['id']}").json()
    moved = rep.post(
        f"{OPPS}/{opp['id']}/actions/change-stage",
        json={"stageId": stage_ids(rep)["PROPOSAL"]},
        headers=if_match(current["version"]),
    )
    assert moved.status_code == 200, moved.text
    sent_at = T0.isoformat()  # 시계가 고정 — 승인 시각 = 현재
    sent = act(rep, quote, "send", body={"sentAt": sent_at, "channel": " EMAIL "})
    assert sent.status_code == 200, sent.text
    body = sent.json()
    assert body["status"] == "SENT" and body["sentChannel"] == "EMAIL"
    assert body["sentRecordedBy"]["id"] == str(rep.user_id)
    declined = act(rep, quote, "decline", body={"reason": "  고객 예산 부족 "})
    assert declined.status_code == 200, declined.text
    assert declined.json()["closeReason"] == "고객 예산 부족"
    statuses = [(h["fromStatus"], h["toStatus"]) for h in declined.json()["statusHistory"]]
    assert statuses == [
        (None, "DRAFT"),
        ("DRAFT", "PENDING_APPROVAL"),
        ("PENDING_APPROVAL", "APPROVED"),
        ("APPROVED", "SENT"),
        ("SENT", "DECLINED"),
    ]


def test_send_at_must_be_between_approval_and_now(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "APPROVED")
    for value in ((T0 + timedelta(seconds=1)).isoformat(), (T0 - timedelta(days=3)).isoformat()):
        res = act(rep, quote, "send", body={"sentAt": value})
        assert res.status_code == 422, res.text
        assert res.json()["errors"][0] == {
            "field": "sentAt",
            "code": "OUT_OF_RANGE",
            "message": res.json()["errors"][0]["message"],
        }
    assert stored(env, rep, quote)["status"] == "APPROVED"


# ---------------------------------------------------------------- 승인자·제출자·권한


def test_submitter_cannot_approve_or_reject_own_submission(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    quote = new_quote(env)
    assert act(manager, quote, "submit").status_code == 200  # 관리자가 담당자 견적을 제출
    actions = actions_of(revision(manager, quote))
    for action in ("approve", "reject"):
        assert actions[action] == {
            "action": action,
            "enabled": False,
            "reasonCode": "SELF_DECISION_FORBIDDEN",
        }
        res = act(manager, quote, action)
        assert res.status_code == 409 and res.json()["code"] == "SELF_DECISION_FORBIDDEN"
    # 제출자는 반려 대신 철회
    assert act(manager, quote, "withdraw").status_code == 200
    # 영업 담당자에게는 승인·반려가 없다(권한 없음 → 목록에서 빠지고 요청은 403)
    other = new_quote(env)
    assert act(rep, other, "submit").status_code == 200
    rep_actions = actions_of(revision(rep, other))
    assert "approve" not in rep_actions and "reject" not in rep_actions
    assert act(rep, other, "approve").status_code == 403
    assert act(rep, other, "reject").status_code == 403


def test_db_check_forbids_self_decision(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "PENDING_APPROVAL")
    with pytest.raises(IntegrityError, match="self_decision"):
        raw(
            env,
            rep,
            "UPDATE quotation_revision SET decided_by = submitted_by WHERE quotation_id = :q",
            {"q": quote["id"]},
        )


@pytest.mark.parametrize(
    ("key", "action", "status"),
    [
        ("admin", "submit", 403),
        ("integration", "withdraw", 403),
        ("admin", "approve", 403),
        ("rep2", "submit", 404),  # 다른 담당자의 견적 = 없는 견적
        ("rep2", "withdraw", 404),
    ],
)
def test_roles_without_permission_or_scope(env: Env, key: str, action: str, status: int) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    version = revision(rep, quote)["version"]
    res = act(env.user("A", key), quote, action, version=version)
    assert res.status_code == status, res.text
    assert stored(env, rep, quote)["status"] == "DRAFT"


def test_other_company_cannot_see_or_transition(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "PENDING_APPROVAL")
    b_manager = env.user("B", "manager")
    assert b_manager.get(f"{QUOTES}/{quote['id']}").status_code == 404
    for action in ACTIONS:
        res = act(b_manager, quote, action, version=1)
        assert res.status_code == 404, (action, res.text)
        assert res.json()["code"] == "NOT_FOUND"
    assert stored(env, rep, quote)["status"] == "PENDING_APPROVAL"


def test_withdraw_by_owner_and_manager_in_each_open_state(env: Env) -> None:
    """철회: 담당자(작성자·제출자) OWN, 영업 관리자 COMPANY — DRAFT·PENDING_APPROVAL·APPROVED·SENT."""
    for key in ("rep", "manager"):
        for status in ("DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT"):
            quote = new_quote(env)
            prepare(env, quote, status)
            res = act(env.user("A", key), quote, "withdraw")
            assert res.status_code == 200, (key, status, res.text)
            assert res.json()["closeReason"] == "조건 변경"


# ---------------------------------------------------------------- 제출 검증


def test_submit_collects_all_validation_errors(env: Env) -> None:
    rep = env.user("A", "rep")
    empty = create_quotation(rep, create_opportunity(rep))
    res = act(rep, empty, "submit")
    assert res.status_code == 422
    assert {e["field"]: e["code"] for e in res.json()["errors"]} == {"lines": "REQUIRED"}
    submit = actions_of(revision(rep, empty))["submit"]
    assert submit == {"action": "submit", "enabled": False, "reasonCode": "QUOTATION_INCOMPLETE"}

    product = create_product(env, "A")
    other = create_product(env, "A")
    quote = create_quotation(
        rep, create_opportunity(rep), lines=[line(product), line(other)], validUntil="2026-11-30"
    )
    deactivate_product(env, "A", other)  # 저장 뒤 비활성(개정 복사로 들어온 경우와 같다)
    before = revision(rep, quote)
    assert actions_of(before)["submit"]["reasonCode"] == "INACTIVE_PRODUCT"
    with clock_at(env, datetime(2026, 11, 30, 15, 0, tzinfo=UTC)):  # 12-01 00:00 KST
        late = env.relogin(rep)
        stale = revision(late, quote)
        assert actions_of(stale)["submit"]["reasonCode"] == "VALID_UNTIL_PASSED"
        res = act(late, quote, "submit", version=stale["version"])
    assert res.status_code == 422, res.text
    assert {e["field"]: e["code"] for e in res.json()["errors"]} == {
        "validUntil": "VALID_UNTIL_PASSED",
        "lines[1].productId": "INACTIVE_PRODUCT",
    }
    assert stored(env, rep, quote)["status"] == "DRAFT"  # DRAFT는 만료 전이가 없다


def test_stored_amount_mismatch_is_integrity_error_not_a_reason(
    env: Env, caplog: pytest.LogCaptureFixture
) -> None:
    """저장 금액 ≠ 재계산값은 사용자가 못 고친다: 사유 코드 아님(enabled), 실제 제출은 500 + 롤백."""
    rep = env.user("A", "rep")
    quote = new_quote(env)
    raw(
        env,
        rep,
        "UPDATE quotation_line SET line_net = line_net + 1 WHERE revision_id = "
        "(SELECT id FROM quotation_revision WHERE quotation_id = :q)",
        {"q": quote["id"]},
    )
    assert actions_of(revision(rep, quote))["submit"]["enabled"] is True
    with caplog.at_level(logging.ERROR):
        res = act(rep, quote, "submit")
    assert res.status_code == 500
    assert res.json()["code"] == "INTERNAL_ERROR"
    assert stored(env, rep, quote)["status"] == "DRAFT"
    records = [
        r
        for r in caplog.records
        if getattr(r, "fields", {}).get("event") == "quotation.amount_mismatch"
    ]
    assert len(records) == 1 and records[0].levelno == logging.ERROR
    fields = records[0].fields  # type: ignore[attr-defined]
    assert fields["quotationId"] == quote["id"]
    assert fields["revisionNo"] == 1 and fields["revisionId"] and fields["companyId"]
    assert fields["traceId"]
    # 합계는 고정 4자리 문자열(여기서는 라인 한 칸만 어긋나 합계 필드는 같다)
    for key in ("Subtotal", "TaxTotal", "GrandTotal"):
        assert re.fullmatch(r"\d+\.\d{4}", fields[f"stored{key}"])
        assert re.fullmatch(r"\d+\.\d{4}", fields[f"recomputed{key}"])
    assert fields["recomputedSubtotal"] == fields["storedSubtotal"]
    assert not {"accountName", "contactName", "customerName"} & set(fields)


def test_stale_draft_is_fixed_by_changing_valid_until_on_same_revision(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env, validUntil="2026-11-30")
    with clock_at(env, datetime(2026, 12, 1, 0, 0, tzinfo=UTC)):
        late = env.relogin(rep)
        assert act(late, quote, "submit").status_code == 422
        rev = revision(late, quote)
        patched = late.patch(
            f"{QUOTES}/{quote['id']}/revisions/1",
            json={"validUntil": "2026-12-15"},
            headers=if_match(rev["version"]),
        )
        assert patched.status_code == 200, patched.text
        ok = act(late, quote, "submit")
        assert ok.status_code == 200, ok.text
    assert ok.json()["revisionNo"] == 1
    assert [h["toStatus"] for h in ok.json()["statusHistory"]] == ["DRAFT", "PENDING_APPROVAL"]


# ---------------------------------------------------------------- 만료 (경계·기록 1회·거부 + 커밋)


def test_expiry_boundary_uses_company_timezone(env: Env) -> None:
    """유효일 11-30 → 만료 시각 12-01 00:00 KST(= 11-30 15:00 UTC). 23:59 통과, 00:00부터 만료."""
    quote = new_quote(env, validUntil="2026-11-30")
    assert quote["expiresAt"] == "2026-11-30T15:00:00Z"
    rep = env.user("A", "rep")
    assert act(rep, quote, "submit").status_code == 200
    with clock_at(env, datetime(2026, 11, 30, 14, 59, 59, tzinfo=UTC)):
        manager = env.relogin(env.user("A", "manager"))
        assert revision(manager, quote)["effectiveStatus"] == "PENDING_APPROVAL"
        assert act(manager, quote, "approve").status_code == 200
    with clock_at(env, datetime(2026, 11, 30, 15, 0, tzinfo=UTC)):
        late = env.relogin(rep)
        rev = revision(late, quote)
        assert rev["status"] == "APPROVED" and rev["effectiveStatus"] == "EXPIRED"
        assert actions_of(rev)["send"]["reasonCode"] == "QUOTATION_EXPIRED"
        # 조회는 기록하지 않는다
        assert stored(env, rep, quote)["status"] == "APPROVED"


def test_expiry_is_recorded_once_and_committed_with_the_rejection(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    quote = new_quote(env)
    prepare(env, quote, "PENDING_APPROVAL", expired=True)
    rev = revision(manager, quote)
    assert rev["effectiveStatus"] == "EXPIRED" and rev["expiredRecordedAt"] is None
    before = stored(env, rep, quote)
    key = {"Idempotency-Key": "c09-expire-key"}
    res = act(manager, quote, "approve", version=rev["version"], headers=key)
    assert res.status_code == 409 and res.json()["code"] == "QUOTATION_EXPIRED"
    after = stored(env, rep, quote)
    assert after["status"] == "EXPIRED" and after["latest_status"] == "EXPIRED"
    assert after["decided_by"] is None  # 업무 전이는 하지 않았다
    assert after["expired_effective_at"] == datetime.fromisoformat(rev["expiresAt"])
    assert after["expired_recorded_at"] == T0
    expiries = [h for h in history(env, rep, after["id"]) if h["to_status"] == "EXPIRED"]
    assert len(expiries) == 1
    assert expiries[0]["from_status"] == "PENDING_APPROVAL"
    assert expiries[0]["effective_at"] == after["expired_effective_at"]
    assert expiries[0]["recorded_at"] == T0
    assert len(audits(env, rep, after["id"], "quotation.expire")) == 1
    assert after["version"] == before["version"] + 1
    # 거부 응답은 멱등 키에 묶이지 않는다(IN_PROGRESS 행 삭제)
    assert not raw(
        env, manager, "SELECT 1 FROM idempotency_record WHERE idem_key = 'c09-expire-key'"
    )
    # 같은 키·다른 행위로 재시도해도 같은 409, 이력 추가 없음
    fresh = revision(manager, quote)
    for action in ("approve", "withdraw", "reject"):
        again = act(manager, quote, action, version=fresh["version"], headers=key)
        assert again.status_code == 409 and again.json()["code"] == "QUOTATION_EXPIRED"
    expiries = [h for h in history(env, rep, after["id"]) if h["to_status"] == "EXPIRED"]
    assert len(expiries) == 1
    assert stored(env, rep, quote)["version"] == after["version"]
    detail = revision(manager, quote)
    assert detail["expiredRecordedAt"] is not None
    assert actions_of(detail)["revise"]["enabled"] is True


def test_successful_transition_replays_with_same_idempotency_key(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    version = revision(rep, quote)["version"]
    key = {"Idempotency-Key": "c09-submit-replay"}
    first = act(rep, quote, "submit", version=version, headers=key)
    again = act(rep, quote, "submit", version=version, headers=key)
    assert first.status_code == again.status_code == 200
    assert again.json() == first.json()
    assert len(history(env, rep, stored(env, rep, quote)["id"])) == 2


# ---------------------------------------------------------------- 새 개정 (즉시 개정·만료본)


def _revise(user: User, quote: dict[str, Any], reason: str = "고객 조건 변경") -> Any:
    detail = user.get(f"{QUOTES}/{quote['id']}").json()
    return user.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": detail["latestRevisionNo"], "reason": reason},
        headers=if_match(detail["version"]),
    )


def test_immediate_revision_from_sent_withdraws_and_copies_in_one_transaction(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "SENT")
    assert actions_of(revision(rep, quote))["revise"]["enabled"] is True
    res = _revise(rep, quote, "  단가 조정 요청  ")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["latestRevisionNo"] == 2 and body["status"] == "DRAFT"
    first = stored(env, rep, quote, 1)
    assert first["status"] == "WITHDRAWN" and first["close_reason"] == "단가 조정 요청"
    last = history(env, rep, first["id"])[-1]
    assert (last["from_status"], last["to_status"], last["reason"]) == (
        "SENT",
        "WITHDRAWN",
        "단가 조정 요청",
    )
    assert len(audits(env, rep, first["id"], "quotation.withdraw")) == 1
    second = revision(rep, quote, 2)
    assert second["copiedFromRevisionNo"] == 1 and len(second["lines"]) == 1


def test_immediate_revision_failure_keeps_sent_revision(env: Env, monkeypatch: Any) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "SENT")
    # 낡은 If-Match → 412, 아무것도 바뀌지 않는다
    stale = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 1, "reason": "x"},
        headers=if_match(1),
    )
    assert stale.status_code == 412
    # 철회 뒤 새 개정 삽입에서 실패 → 철회도 롤백
    auth = iam.Authorization(
        company_id=rep.company_id,
        user_id=rep.user_id,
        roles=frozenset({iam.RoleCode.SALES_REP.value}),
        grants=iam.grants_of_roles((iam.RoleCode.SALES_REP,)),
    )

    def boom(**_: Any) -> Any:
        raise RuntimeError("삽입 실패(테스트)")

    monkeypatch.setattr(quotation_service, "_new_revision", boom)

    def fn(s: Any) -> None:
        target = quotation_service.load_quotation_for_revise(s, auth, UUID(quote["id"]))
        quotation_service.revise(
            s, target, ReviseIn.model_validate({"fromRevisionNo": 1, "reason": "실패"})
        )

    with pytest.raises(RuntimeError, match="삽입 실패"):
        env.run_as(rep.tenant, fn)
    first = stored(env, rep, quote, 1)
    assert first["status"] == "SENT" and first["latest_status"] == "SENT"
    assert [h["to_status"] for h in history(env, rep, first["id"])] == ["DRAFT"]


def test_revise_records_expiry_then_copies(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "APPROVED", expired=True)
    res = _revise(rep, quote)
    assert res.status_code == 200, res.text
    first = stored(env, rep, quote, 1)
    assert first["status"] == "EXPIRED" and first["expired_recorded_at"] == T0
    assert res.json()["latestRevisionNo"] == 2


def test_revise_rejects_valid_pending_and_approved(env: Env) -> None:
    rep = env.user("A", "rep")
    for status in ("PENDING_APPROVAL", "APPROVED", "DRAFT"):
        quote = new_quote(env)
        prepare(env, quote, status)
        assert actions_of(revision(rep, quote))["revise"]["reasonCode"] == (
            "INVALID_STATE_TRANSITION"
        )
        res = _revise(rep, quote)
        assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION"


# ---------------------------------------------------------------- 영업기회 Lost (OpportunityLoseHook)


def _lose(env: Env, user: User, opp_id: str, **extra: Any) -> Any:
    current = user.get(f"{OPPS}/{opp_id}").json()
    body = {"lossReasonCode": code_id(env, user, "LOSS_REASON", "PRICE"), **extra}
    return user.post(
        f"{OPPS}/{opp_id}/actions/lose", json=body, headers=if_match(current["version"])
    )


def test_lose_auto_withdraws_valid_draft(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    res = _lose(env, rep, quote["opportunity"]["id"])
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "LOST"
    rev = stored(env, rep, quote)
    assert rev["status"] == "WITHDRAWN" and rev["close_reason"] == "기회 Lost"
    last = history(env, rep, rev["id"])[-1]
    assert (last["from_status"], last["to_status"], last["reason"]) == (
        "DRAFT",
        "WITHDRAWN",
        "기회 Lost",
    )
    [audit] = audits(env, rep, rev["id"], "quotation.withdraw")
    assert audit["context"]["opportunityLost"] is True
    # 자동 철회된 개정은 이후 전이가 거부된다
    for action in ("submit", "withdraw"):
        again = act(rep, quote, action)
        assert again.status_code == 409 and again.json()["code"] == "INVALID_STATE_TRANSITION"


def test_lose_keeps_stale_draft_as_draft(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    raw(
        env,
        rep,
        "UPDATE quotation_revision SET expires_at = :t WHERE quotation_id = :q",
        {"t": T0 - timedelta(seconds=1), "q": quote["id"]},
    )
    assert _lose(env, rep, quote["opportunity"]["id"]).status_code == 200
    assert stored(env, rep, quote)["status"] == "DRAFT"


@pytest.mark.parametrize("status", ["PENDING_APPROVAL", "APPROVED", "SENT"])
def test_lose_blocked_by_open_quotation_unless_withdrawn_in_same_command(
    env: Env, status: str
) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, status)
    opp_id = quote["opportunity"]["id"]
    blocked = _lose(env, rep, opp_id)
    assert blocked.status_code == 409, blocked.text
    body = blocked.json()
    assert body["code"] == "OPEN_QUOTATION_EXISTS" and body["nextAction"] == "WITHDRAW_QUOTATION"
    assert body["related"] == [
        {"type": "quotation", "id": quote["id"], "label": f"{quote['quoteNumber']} v1"}
    ]
    assert rep.get(f"{OPPS}/{opp_id}").json()["status"] == "OPEN"
    assert stored(env, rep, quote)["status"] == status
    # 철회 + Lost 한 명령: 둘 다 같은 트랜잭션, 각각 이력·감사
    both = _lose(env, rep, opp_id, withdrawQuotation={"reason": " 고객이 다른 업체 선정 "})
    assert both.status_code == 200, both.text
    assert both.json()["status"] == "LOST"
    rev = stored(env, rep, quote)
    assert rev["status"] == "WITHDRAWN" and rev["close_reason"] == "고객이 다른 업체 선정"
    assert history(env, rep, rev["id"])[-1]["from_status"] == status


def test_lose_records_expiry_of_expired_open_quotation(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "SENT", expired=True)
    assert _lose(env, rep, quote["opportunity"]["id"]).status_code == 200
    rev = stored(env, rep, quote)
    assert rev["status"] == "EXPIRED" and rev["expired_recorded_at"] == T0


def test_withdraw_quotation_blank_reason_is_rejected(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "SENT")
    res = _lose(env, rep, quote["opportunity"]["id"], withdrawQuotation={"reason": "   "})
    assert res.status_code == 422, res.text
    assert stored(env, rep, quote)["status"] == "SENT"


class _FailingLoseHook:
    def before_lose(self, session: Any, **_: Any) -> HookRejection | None:
        raise ApiError(409, "INVALID_STATE_TRANSITION", "Conflict", detail="테스트 실패")


def test_lose_failure_rolls_back_draft_auto_withdrawal(env: Env) -> None:
    """Lost가 실패하면 DRAFT만 단독 철회되지 않는다(DE A-4)."""
    rep = env.user("A", "rep")
    quote = new_quote(env)
    hooks = build_hook_registry()
    hooks.register(sales.OPPORTUNITY_LOSE_HOOK, _FailingLoseHook(), provider="test")
    auth = iam.Authorization(
        company_id=rep.company_id,
        user_id=rep.user_id,
        roles=frozenset({iam.RoleCode.SALES_REP.value}),
        grants=iam.grants_of_roles((iam.RoleCode.SALES_REP,)),
    )
    price = code_id(env, rep, "LOSS_REASON", "PRICE")
    opp_id = UUID(quote["opportunity"]["id"])

    def fn(s: Any) -> None:
        target = opportunity_service.load_for_command(s, auth, opp_id, "opportunity.lose")
        opportunity_service.lose(
            s,
            target,
            LoseIn.model_validate({"lossReasonCode": price}),
            hooks=hooks,
            authorization=auth,
        )

    with pytest.raises(ApiError):
        env.run_as(rep.tenant, fn)
    assert stored(env, rep, quote)["status"] == "DRAFT"
    assert rep.get(f"{OPPS}/{opp_id}").json()["status"] == "OPEN"


# ---------------------------------------------------------------- 이관 (OpportunityOwnerChangedHook)


def test_transfer_syncs_quotation_owner(env: Env) -> None:
    rep, rep2, manager = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    quote = new_quote(env)
    assert act(rep, quote, "submit").status_code == 200
    opp_id = quote["opportunity"]["id"]
    current = manager.get(f"{OPPS}/{opp_id}").json()
    res = manager.post(
        f"{OPPS}/{opp_id}/actions/transfer",
        json={"ownerUserId": str(rep2.user_id)},
        headers=if_match(current["version"]),
    )
    assert res.status_code == 200, res.text
    after = stored(env, rep, quote)
    assert after["owner_user_id"] == rep2.user_id
    assert after["submitted_by"] == rep.user_id  # 과거 제출자는 그대로
    assert rep.get(f"{QUOTES}/{quote['id']}").status_code == 404
    moved = rep2.get(f"{QUOTES}/{quote['id']}")
    assert moved.status_code == 200 and moved.json()["owner"]["id"] == str(rep2.user_id)
    assert len(audits(env, rep, quote["id"], "quotation.owner_sync")) == 1
    assert "withdraw" in actions_of(revision(rep2, quote))


# ---------------------------------------------------------------- 고객 보관 (AccountArchiveGuard)


def _archive(user: User, account_id: str) -> Any:
    current = user.get(f"/api/v1/accounts/{account_id}").json()
    return user.post(
        f"/api/v1/accounts/{account_id}/actions/archive", headers=if_match(current["version"])
    )


def _close_opportunity_directly(env: Env, user: User, opp_id: str) -> None:
    """견적 가드만 보이도록 기회만 LOST로(테스트 준비 — 견적은 그대로)."""

    def fn(s: Any) -> None:
        from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
        from chz_crm.modules.sales.infrastructure.models import PipelineStage
        from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity

        lost = s.scalar(select(PipelineStage.id).where(PipelineStage.stage_key == "LOST"))
        reason = s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == "LOSS_REASON", CodeValue.code == "PRICE")
        )
        opp = s.get(Opportunity, UUID(opp_id))
        opp.last_open_stage_id = opp.stage_id
        opp.stage_id = lost
        opp.status = "LOST"
        opp.closed_at = T0
        opp.closed_owner_user_id = opp.owner_user_id
        opp.loss_reason_code = reason

    env.run_as(user.tenant, fn)


@pytest.mark.parametrize(
    ("status", "expired", "blocked"),
    [
        ("DRAFT", False, True),
        ("PENDING_APPROVAL", False, True),
        ("SENT", False, True),
        ("DRAFT", True, False),  # 유효일 지난 DRAFT는 미결이 아니다
        ("APPROVED", True, False),  # 만료본
        ("WITHDRAWN", False, False),
    ],
)
def test_archive_guard_blocks_open_quotations(
    env: Env, status: str, expired: bool, blocked: bool
) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, status, expired=expired)
    _close_opportunity_directly(env, rep, quote["opportunity"]["id"])
    res = _archive(rep, quote["account"]["id"])
    if blocked:
        assert res.status_code == 409, res.text
        assert res.json()["code"] == "ACCOUNT_HAS_OPEN_WORK"
        assert res.json()["related"] == [
            {"type": "quotation", "id": quote["id"], "label": f"{quote['quoteNumber']} v1"}
        ]
    else:
        assert res.status_code == 200, res.text


def test_save_lines_then_submit_with_copied_inactive_line_is_rejected(env: Env) -> None:
    """개정 복사로 들어온 비활성 품목 행은 저장은 되지만 제출은 422 INACTIVE_PRODUCT."""
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep), lines=[line(product)])
    prepare(env, quote, "WITHDRAWN")
    deactivate_product(env, "A", product)
    revised = _revise(rep, quote)
    assert revised.status_code == 200, revised.text
    rev2 = revision(rep, quote, 2)
    kept = [
        {
            "id": rev2["lines"][0]["id"],
            "productId": product["id"],
            "quantity": "2",
            "unitPrice": "1001",
        }
    ]
    saved = save_lines(rep, quote, kept, rev2["version"], revision_no=2)
    assert saved.status_code == 200, saved.text
    res = act(rep, quote, "submit", revision_no=2)
    assert res.status_code == 422
    assert {e["field"]: e["code"] for e in res.json()["errors"]} == {
        "lines[0].productId": "INACTIVE_PRODUCT"
    }
