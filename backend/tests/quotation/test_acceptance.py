"""V6 견적 C-10: 수락 트랜잭션(ACCEPTED + Won + ERP 수주 요청) (dm §3.3, rules §3·§4·§7, integration-contract §3·§5,
FR D2·D6·인수 기준 D). 가상 데이터."""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from httpx import Response
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import NullPool

from chz_crm.composition import HOOK_POINTS, build_hook_registry
from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration.application import sales_order_requests as sor
from chz_crm.modules.quotation import public as quotation_public
from chz_crm.modules.quotation.application import acceptance
from chz_crm.modules.quotation.application.dto import QuotationAcceptIn
from chz_crm.modules.sales import public as sales_public
from chz_crm.shared.hooks import HookRegistry, MissingHookError
from chz_crm.shared.migration_ops import enable_worker_claim
from chz_crm.shared.model import new_id
from tests.conftest import T0
from tests.customer.conftest import create_contact
from tests.quotation.conftest import OPPS, QUOTES, Env, User, if_match, raw
from tests.quotation.transition_support import (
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

SENT_AT = T0 - timedelta(hours=2)  # transition_support.prepare의 발송 시각


def _contact(env: Env, quote: dict[str, Any], company: str = "A") -> str:
    return str(create_contact(env.user(company, "rep"), quote["account"]["id"])["id"])


def _body(contact_id: str, **over: Any) -> dict[str, Any]:
    return {
        "contactId": contact_id,
        "channel": "PURCHASE_ORDER",
        "customerAcceptedAt": (T0 - timedelta(hours=1)).isoformat(),
        "evidenceRef": "PO-2026-0001",
        **over,
    }


def _accept(
    user: User,
    quote: dict[str, Any],
    body: dict[str, Any],
    *,
    key: str | None = "auto",
    version: int | None = None,
) -> Response:
    if version is None:
        version = revision(user, quote)["version"]
    headers = if_match(version)
    if key is not None:
        headers["Idempotency-Key"] = f"acc-{new_id().hex}" if key == "auto" else key
    return user.post(
        f"{QUOTES}/{quote['id']}/revisions/1/actions/accept", json=body, headers=headers
    )


def _sent_quote(env: Env, company: str = "A") -> tuple[dict[str, Any], str]:
    quote = new_quote(env, company)
    prepare(env, quote, "SENT", company=company)
    return quote, _contact(env, quote, company)


def _requests(env: Env, user: User, revision_id: Any) -> list[dict[str, Any]]:
    rows = raw(
        env,
        user,
        "SELECT id, status, idempotency_key, event_id, commercial_snapshot, commercial_snapshot_hash, "
        "next_attempt_at FROM integration_request WHERE source_revision_id = :r",
        {"r": str(revision_id)},
    )
    return [dict(r._mapping) for r in rows]


def _outbox(env: Env, user: User, revision_id: Any) -> list[dict[str, Any]]:
    rows = raw(
        env,
        user,
        "SELECT event_type, idempotency_key, payload, status FROM outbox_event "
        "WHERE aggregate_id = :r",
        {"r": str(revision_id)},
    )
    return [dict(r._mapping) for r in rows]


def _opportunity(user: User, quote: dict[str, Any]) -> dict[str, Any]:
    data: dict[str, Any] = user.get(f"{OPPS}/{quote['opportunity']['id']}").json()
    return data


def _assert_nothing_recorded(env: Env, user: User, quote: dict[str, Any]) -> None:
    rev = stored(env, user, quote)
    assert rev["status"] == "SENT" and rev["latest_status"] == "SENT"
    assert _opportunity(user, quote)["status"] == "OPEN"
    assert _requests(env, user, rev["id"]) == []
    assert _outbox(env, user, rev["id"]) == []


# ---------------------------------------------------------------- 정상 흐름


def test_accept_records_acceptance_won_and_request_in_one_transaction(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    before = revision(rep, quote)
    assert actions_of(before)["accept"]["enabled"] is True
    opp_actions = actions_of(_opportunity(rep, quote))
    assert opp_actions["acceptLatestQuotation"] == {
        "action": "acceptLatestQuotation",
        "enabled": True,
        "reasonCode": None,
    }
    res = _accept(rep, quote, _body(contact_id, evidenceRef="  https://docs.example.invalid/po/1 "))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "ACCEPTED" and res.headers["ETag"] == f'"{body["version"]}"'
    assert body["acceptedContact"]["id"] == contact_id
    assert body["acceptanceChannel"] == "PURCHASE_ORDER"
    assert body["acceptanceEvidenceRef"] == "https://docs.example.invalid/po/1"
    assert body["acceptedRecordedBy"]["id"] == str(rep.user_id)
    assert body["acceptedRecordedAt"] == "2026-11-30T00:00:00Z"
    assert body["customerAcceptedAt"] == "2026-11-29T23:00:00Z"
    assert not [a for a in body["availableActions"] if a["enabled"]]
    rev = stored(env, rep, quote)
    assert rev["latest_status"] == "ACCEPTED"
    last = history(env, rep, rev["id"])[-1]
    assert (last["from_status"], last["to_status"]) == ("SENT", "ACCEPTED")
    assert len(audits(env, rep, rev["id"], "quotation.accept")) == 1
    # 기회 WON: 금액 = 수락 공급가액(1.25 × 1001 = 1251), 수락 개정
    opp = _opportunity(rep, quote)
    assert opp["status"] == "WON" and opp["stage"]["stageKey"] == "WON"
    assert opp["wonQuotationRevisionId"] == str(rev["id"])
    assert opp["closedOwner"]["id"] == str(rep.user_id)
    won = raw(env, rep, "SELECT won_amount FROM opportunity WHERE id = :o", {"o": opp["id"]})
    assert won[0][0] == Decimal(body["subtotal"]) == Decimal("1251")
    # ERP 수주 요청: PENDING, 키 = 수락 개정, 스냅샷·해시 고정, Outbox crm.quotation.accepted
    [request] = _requests(env, rep, rev["id"])
    assert request["status"] == "PENDING"
    assert request["idempotency_key"] == f"sales_order_request:{rev['id']}"
    assert request["next_attempt_at"] == T0
    snapshot = request["commercial_snapshot"]
    assert request["commercial_snapshot_hash"] == sor.snapshot_hash(snapshot)
    assert snapshot["totals"] == {"subtotal": "1251", "taxTotal": "125", "grandTotal": "1376"}
    assert snapshot["lines"][0]["quantity"] == "1.2500"
    assert snapshot["customer"]["crmId"] == quote["account"]["id"]
    assert "mapping" not in snapshot and "erpCustomerId" not in str(snapshot)
    assert contact_id not in str(snapshot) and "PO-" not in str(snapshot)  # 담당자·증빙 미포함
    [event] = _outbox(env, rep, rev["id"])
    assert event["event_type"] == "crm.quotation.accepted"
    assert event["idempotency_key"] == f"quotation_revision:{rev['id']}"
    assert event["payload"]["quotation"]["subtotal"] == "1251"
    assert "evidence" not in str(event["payload"]).lower()
    # 단건 연동 요약(견적·기회)
    integration = {
        "requestId": str(request["id"]),
        "status": "PENDING",
        "actionCode": None,
        "externalOrderRef": None,
        "isMock": False,
    }
    assert rep.get(f"{QUOTES}/{quote['id']}").json()["integration"] == integration
    assert opp["integration"] == integration
    assert "acceptLatestQuotation" in actions_of(opp)
    assert actions_of(opp)["acceptLatestQuotation"]["enabled"] is False


def test_accept_requires_idempotency_key(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    res = _accept(rep, quote, _body(contact_id), key=None)
    assert res.status_code == 400 and res.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"
    _assert_nothing_recorded(env, rep, quote)


# ---------------------------------------------------------------- 증빙 검증


def test_evidence_errors_are_reported_together_and_nothing_is_recorded(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, _ = _sent_quote(env)
    other_quote, other_contact = _sent_quote(env)  # 다른 고객의 담당자
    del other_quote
    res = _accept(
        rep,
        quote,
        _body(
            other_contact,
            channel="OTHER",
            channelNote="   ",
            customerAcceptedAt=(T0 + timedelta(seconds=1)).isoformat(),
            evidenceRef="   ",
        ),
    )
    assert res.status_code == 422, res.text
    assert {e["field"]: e["code"] for e in res.json()["errors"]} == {
        "contactId": "INVALID_CHOICE",
        "channelNote": "REQUIRED",
        "customerAcceptedAt": "ACCEPTED_AT_OUT_OF_RANGE",
        "evidenceRef": "EVIDENCE_REF_REQUIRED",
    }
    _assert_nothing_recorded(env, rep, quote)


@pytest.mark.parametrize(
    ("override", "field", "code"),
    [
        (
            {"customerAcceptedAt": (SENT_AT - timedelta(seconds=1)).isoformat()},
            "customerAcceptedAt",
            "ACCEPTED_AT_OUT_OF_RANGE",
        ),
        (
            {"customerAcceptedAt": "2026-11-29T23:00:00"},
            "customerAcceptedAt",
            "ACCEPTED_AT_OUT_OF_RANGE",
        ),
        ({"evidenceRef": "PO-1\nPO-2"}, "evidenceRef", "INVALID_FORMAT"),
        ({"evidenceRef": "https://"}, "evidenceRef", "INVALID_FORMAT"),
        ({"evidenceRef": "http://no spaces.example/x"}, "evidenceRef", "INVALID_FORMAT"),
        ({"evidenceRef": ""}, "evidenceRef", "EVIDENCE_REF_REQUIRED"),
        ({"channel": "FAX"}, "channel", "INVALID_CHOICE"),
        ({"contactId": None}, "contactId", None),
    ],
)
def test_each_evidence_rule(
    env: Env, override: dict[str, Any], field: str, code: str | None
) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    res = _accept(rep, quote, _body(contact_id, **override))
    assert res.status_code == 422, res.text
    errors = {e["field"]: e["code"] for e in res.json()["errors"]}
    assert field in errors
    if code is not None:
        assert errors[field] == code
    _assert_nothing_recorded(env, rep, quote)


def test_inactive_contact_and_boundary_times(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    current = rep.get(f"/api/v1/contacts/{contact_id}").json()
    deactivated = rep.post(
        f"/api/v1/contacts/{contact_id}/actions/deactivate",
        json={"reason": "퇴사"},
        headers=if_match(current["version"]),
    )
    assert deactivated.status_code == 200, deactivated.text
    res = _accept(rep, quote, _body(contact_id))
    assert {e["field"]: e["code"] for e in res.json()["errors"]} == {"contactId": "INVALID_CHOICE"}
    # 경계값: 발송 시각과 같은 시각·서버 현재와 같은 시각은 허용
    fresh = _contact(env, quote)
    ok = _accept(
        rep,
        quote,
        _body(
            fresh, customerAcceptedAt=SENT_AT.isoformat(), channel="OTHER", channelNote="전화 확인"
        ),
    )
    assert ok.status_code == 200, ok.text


def test_accepted_at_equal_to_now_is_allowed(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    res = _accept(rep, quote, _body(contact_id, customerAcceptedAt=T0.isoformat()))
    assert res.status_code == 200, res.text


# ---------------------------------------------------------------- 유효일 경계 (기업 시간대)


def test_accept_until_last_valid_day_in_company_timezone(env: Env) -> None:
    """유효일 11-30 → 12-01 00:00 KST(= 11-30 15:00 UTC)부터 만료. 판정은 서버 기록 시각."""
    late_quote = new_quote(env, validUntil="2026-11-30")
    prepare(env, late_quote, "SENT")
    raw(
        env,
        env.user("A", "rep"),
        "UPDATE quotation_revision SET expires_at = :t WHERE quotation_id = :q",
        {"t": datetime(2026, 11, 30, 15, 0, tzinfo=UTC), "q": late_quote["id"]},
    )
    ok_quote = new_quote(env, validUntil="2026-11-30")
    prepare(env, ok_quote, "SENT")
    raw(
        env,
        env.user("A", "rep"),
        "UPDATE quotation_revision SET expires_at = :t WHERE quotation_id = :q",
        {"t": datetime(2026, 11, 30, 15, 0, tzinfo=UTC), "q": ok_quote["id"]},
    )
    ok_contact, late_contact = _contact(env, ok_quote), _contact(env, late_quote)
    with clock_at(env, datetime(2026, 11, 30, 14, 59, 59, tzinfo=UTC)):  # 11-30 23:59:59 KST
        rep = env.relogin(env.user("A", "rep"))
        ok = _accept(rep, ok_quote, _body(ok_contact))
    assert ok.status_code == 200, ok.text
    with clock_at(env, datetime(2026, 11, 30, 15, 0, tzinfo=UTC)):  # 12-01 00:00 KST
        rep = env.relogin(env.user("A", "rep"))
        rev = revision(rep, late_quote)
        assert actions_of(rev)["accept"]["reasonCode"] == "QUOTATION_EXPIRED"
        late = _accept(rep, late_quote, _body(late_contact))
    assert late.status_code == 409 and late.json()["code"] == "QUOTATION_EXPIRED"
    rep = env.user("A", "rep")
    rev = stored(env, rep, late_quote)
    assert rev["status"] == "EXPIRED"  # 만료 기록만 커밋
    assert _requests(env, rep, rev["id"]) == []
    assert _opportunity(rep, late_quote)["status"] == "OPEN"


# ---------------------------------------------------------------- 멱등 (전송·업무)


def test_transport_and_business_idempotency(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    version = revision(rep, quote)["version"]
    body = _body(contact_id)
    first = _accept(rep, quote, body, key="acc-same-key", version=version)
    assert first.status_code == 200, first.text
    rev_id = stored(env, rep, quote)["id"]
    # 1) 같은 키·같은 본문, 옛 If-Match → 첫 응답 재생
    replay = _accept(rep, quote, body, key="acc-same-key", version=version)
    assert replay.status_code == 200 and replay.json() == first.json()
    # 2) 다른 키·같은 입력(정규화: 공백·시간대 표기) → 첫 결과 200, 새 기록 없음
    same = _body(
        contact_id,
        evidenceRef="  PO-2026-0001  ",
        customerAcceptedAt="2026-11-30T08:00:00+09:00",
    )
    again = _accept(rep, quote, same, version=version)
    assert again.status_code == 200, again.text
    assert again.json()["status"] == "ACCEPTED"
    # 3) 다른 입력 → 409 ALREADY_ACCEPTED + related, 새 기록 없음
    other = _accept(rep, quote, _body(contact_id, evidenceRef="PO-OTHER"))
    assert other.status_code == 409 and other.json()["code"] == "ALREADY_ACCEPTED"
    assert other.json()["related"][0]["id"] == quote["id"]
    assert len(_requests(env, rep, rev_id)) == 1
    assert len(_outbox(env, rep, rev_id)) == 1
    assert [h["to_status"] for h in history(env, rep, rev_id)].count("ACCEPTED") == 1
    assert len(audits(env, rep, rev_id, "quotation.accept")) == 1
    # 같은 키·다른 본문 → 422 IDEMPOTENCY_KEY_REUSED
    reused = _accept(rep, quote, _body(contact_id, evidenceRef="PO-X"), key="acc-same-key")
    assert reused.status_code == 422 and reused.json()["code"] == "IDEMPOTENCY_KEY_REUSED"


# ---------------------------------------------------------------- 원자성 (단계별 실패 주입)


def _auth(user: User) -> iam.Authorization:
    return iam.Authorization(
        company_id=user.company_id,
        user_id=user.user_id,
        roles=frozenset({iam.RoleCode.SALES_REP.value}),
        grants=iam.grants_of_roles((iam.RoleCode.SALES_REP,)),
    )


def _run_accept(
    env: Env, user: User, quote: dict[str, Any], contact_id: str, hooks: HookRegistry
) -> Any:
    auth = _auth(user)

    def fn(s: Any) -> Any:
        target = acceptance.load_for_accept(s, auth, UUID(quote["id"]), 1)
        return acceptance.accept(
            s, auth, target, QuotationAcceptIn.model_validate(_body(contact_id)), hooks=hooks
        )

    return env.run_as(user.tenant, fn)


class _Boom:
    def handle(self, session: Any, event: Any) -> None:
        raise RuntimeError("연동 기록 실패(테스트)")


def test_failure_in_handler_rolls_back_acceptance_and_won(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    hooks = build_hook_registry()  # 연동 구현(요청·Outbox 삽입)이 먼저 돌고 뒤 구현이 실패한다
    hooks.register(quotation_public.QUOTATION_ACCEPTED_HANDLER, _Boom(), provider="test")
    with pytest.raises(RuntimeError, match="연동 기록 실패"):
        _run_accept(env, rep, quote, contact_id, hooks)
    _assert_nothing_recorded(env, rep, quote)


def test_failure_in_mark_won_rolls_back_everything(env: Env, monkeypatch: Any) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)

    def boom(*_: Any, **__: Any) -> Any:
        raise RuntimeError("Won 실패(테스트)")

    monkeypatch.setattr(sales_public, "mark_won", boom)
    with pytest.raises(RuntimeError, match="Won 실패"):
        _run_accept(env, rep, quote, contact_id, build_hook_registry())
    _assert_nothing_recorded(env, rep, quote)


def test_failure_in_request_insert_rolls_back_everything(env: Env, monkeypatch: Any) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    monkeypatch.setattr(sor, "DEFAULT_TARGET_ID", "x" * 65)  # varchar(64) 위반 → 삽입 실패
    with pytest.raises(Exception, match=r"value too long|StringDataRightTruncation"):
        _run_accept(env, rep, quote, contact_id, build_hook_registry())
    _assert_nothing_recorded(env, rep, quote)


def test_request_key_is_unique_per_revision(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    assert _accept(rep, quote, _body(contact_id)).status_code == 200
    rev_id = stored(env, rep, quote)["id"]
    [request] = _requests(env, rep, rev_id)
    with pytest.raises(IntegrityError):
        raw(
            env,
            rep,
            "INSERT INTO integration_request (id, company_id, request_type, target_system, target_id, "
            "source_revision_id, idempotency_key, event_id, commercial_snapshot, commercial_snapshot_hash, "
            "status, auto_attempts, is_mock, next_attempt_at, created_at, created_by, updated_at, updated_by, "
            "version) SELECT :id, company_id, request_type, target_system, target_id, source_revision_id, "
            "idempotency_key, :e, commercial_snapshot, commercial_snapshot_hash, status, 0, false, "
            "next_attempt_at, created_at, created_by, updated_at, updated_by, 1 "
            "FROM integration_request WHERE id = :src",
            {"id": str(new_id()), "e": str(new_id()), "src": str(request["id"])},
        )


def test_snapshot_hash_is_deterministic_and_excludes_mapping() -> None:
    line = quotation_public.AcceptedLine(
        line_no=1,
        product_id=UUID(int=1),
        product_code="P-1",
        product_name="가상 품목",
        uom_code="EA",
        quantity=Decimal("2.0000"),
        unit_price=Decimal("500000.0000"),
        discount_rate=Decimal("0.00"),
        line_net=Decimal("1000000.0000"),
        tax_rate=Decimal("10.00"),
        line_tax=Decimal("100000.0000"),
    )
    event = quotation_public.QuotationAccepted(
        quotation_id=UUID(int=2),
        quote_number="Q-2026-000001",
        revision_id=UUID(int=3),
        revision_no=1,
        revision_version=3,
        opportunity_id=UUID(int=4),
        account_id=UUID(int=5),
        currency="KRW",
        subtotal=Decimal("1000000.0000"),
        tax_total=Decimal("100000.0000"),
        grand_total=Decimal("1100000.0000"),
        rounding_mode="HALF_UP",
        tax_calc_mode="LINE",
        valid_until=T0.date(),
        acceptance_channel="EMAIL",
        customer_accepted_at=T0,
        accepted_recorded_at=T0,
        accepted_by=UUID(int=6),
        lines=(line,),
    )
    customer_part = {"crmId": str(UUID(int=5)), "name": "가상 고객"}
    a = sor.commercial_snapshot(event, request_id=UUID(int=7), customer_part=customer_part)
    b = sor.commercial_snapshot(event, request_id=UUID(int=7), customer_part=dict(customer_part))
    assert sor.snapshot_hash(a) == sor.snapshot_hash(b) and len(sor.snapshot_hash(a)) == 64
    assert a["lines"][0]["lineNet"] == "1000000" and a["lines"][0]["quantity"] == "2.0000"
    flat = str(a)
    assert "mapping" not in a and "erp" not in flat.lower()
    # 매핑을 붙여도(전달 시점 값) 해시는 상업 스냅샷만 본다
    changed = dict(a, totals=dict(a["totals"], subtotal="1"))
    assert sor.snapshot_hash(changed) != sor.snapshot_hash(a)


# ---------------------------------------------------------------- 동시성·수락 뒤 규칙


def test_concurrent_accept_and_withdraw_only_one_wins(env: Env) -> None:
    rep = env.user("A", "rep")
    other = env.relogin(rep)
    quote, contact_id = _sent_quote(env)
    version = revision(rep, quote)["version"]
    barrier = threading.Barrier(2)

    def go_accept() -> Response:
        barrier.wait()
        return _accept(rep, quote, _body(contact_id), version=version)

    def go_withdraw() -> Response:
        barrier.wait()
        return act(other, quote, "withdraw", version=version)

    with ThreadPoolExecutor(max_workers=2) as pool:
        a, w = pool.submit(go_accept), pool.submit(go_withdraw)
        results = [a.result(timeout=60), w.result(timeout=60)]
    codes = sorted(r.status_code for r in results)
    assert codes[0] == 200 and codes[1] in (409, 412), [r.text for r in results]
    rev = stored(env, rep, quote)
    opp = _opportunity(rep, quote)
    if rev["status"] == "ACCEPTED":
        assert opp["status"] == "WON" and len(_requests(env, rep, rev["id"])) == 1
    else:
        assert rev["status"] == "WITHDRAWN" and opp["status"] == "OPEN"
        assert _requests(env, rep, rev["id"]) == []


def test_accepted_revision_and_won_opportunity_are_closed(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    quote, contact_id = _sent_quote(env)
    assert _accept(rep, quote, _body(contact_id)).status_code == 200
    for action in ("withdraw", "decline"):
        res = act(rep, quote, action)
        assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION"
    detail = rep.get(f"{QUOTES}/{quote['id']}").json()
    revised = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 1, "reason": "수락 뒤 개정"},
        headers=if_match(detail["version"]),
    )
    assert revised.status_code == 409
    opp = _opportunity(rep, quote)
    lose = rep.post(
        f"{OPPS}/{opp['id']}/actions/lose",
        json={"lossReasonCode": code_id(env, rep, "LOSS_REASON", "PRICE")},
        headers=if_match(opp["version"]),
    )
    assert lose.status_code == 409, lose.text
    reopen = manager.post(
        f"{OPPS}/{opp['id']}/actions/reopen",
        json={"reason": "재개 시도"},
        headers=if_match(opp["version"]),
    )
    assert reopen.status_code == 409, reopen.text
    stage = rep.post(
        f"{OPPS}/{opp['id']}/actions/change-stage",
        json={"stageId": stage_ids(rep)["PROPOSAL"]},
        headers=if_match(opp["version"]),
    )
    assert stage.status_code == 409, stage.text


def test_other_company_and_other_rep_cannot_accept(env: Env) -> None:
    rep = env.user("A", "rep")
    quote, contact_id = _sent_quote(env)
    version = revision(rep, quote)["version"]
    for user in (env.user("B", "manager"), env.user("A", "rep2")):
        res = _accept(user, quote, _body(contact_id), version=version)
        assert res.status_code == 404, res.text
    assert (
        _accept(env.user("A", "admin"), quote, _body(contact_id), version=version).status_code
        == 403
    )
    _assert_nothing_recorded(env, rep, quote)


def test_accept_rejects_non_sent_and_old_revision(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "APPROVED")
    contact_id = _contact(env, quote)
    res = _accept(rep, quote, _body(contact_id))
    assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION"
    assert actions_of(revision(rep, quote))["accept"]["reasonCode"] == "INVALID_STATE_TRANSITION"


def test_accepted_handler_is_required_at_startup() -> None:
    registry = HookRegistry(HOOK_POINTS)
    full = build_hook_registry()
    assert full.providers(quotation_public.QUOTATION_ACCEPTED_HANDLER) == ("integration",)
    for point in HOOK_POINTS:
        if point is quotation_public.QUOTATION_ACCEPTED_HANDLER:
            continue
        for provider, impl in zip(full.providers(point), full.implementations(point), strict=True):
            registry.register(point, impl, provider=provider)
    with pytest.raises(MissingHookError, match=r"quotation\.QuotationAcceptedHandler"):
        registry.validate()


def test_enable_worker_claim_requires_open_transaction(test_db_url: URL) -> None:
    engine = create_engine(test_db_url, poolclass=NullPool)
    try:
        with engine.connect() as conn:
            assert not conn.in_transaction()
            with pytest.raises(RuntimeError, match="열린 트랜잭션"):
                enable_worker_claim("outbox_event", conn)
            conn.execute(text("SELECT 1"))
    finally:
        engine.dispose()
