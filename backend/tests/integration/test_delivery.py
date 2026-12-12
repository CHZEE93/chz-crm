"""V7 C-11: 수주 요청 전달 Worker — 점유·전달·결과 기록·재시도·점유 만료·멱등 (integration-contract §5.0·§6,
rules §9, FR D6·인수 기준 D/E). Worker 역할 crm_worker, Mock 어댑터. 가상 데이터."""

from __future__ import annotations

import dataclasses
import threading
from datetime import timedelta
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select

from chz_crm.modules.integration.application import delivery as delivery_module
from chz_crm.modules.integration.application.delivery import SalesOrderDelivery
from chz_crm.modules.integration.domain.erp import DeliveryKind
from chz_crm.modules.integration.domain.requests import ACTION_TEXTS, ActionCode
from chz_crm.modules.integration.infrastructure.models import IntegrationAttempt
from chz_crm.modules.quotation.infrastructure.models import QuotationRevision
from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0
from tests.integration.conftest import Rig, erp_customer_id, erp_item_id


def poll_until(rig: Rig, done: Any, polls: int = 30) -> None:
    """전체 폴링(run_once)을 조건이 될 때까지. 같은 세션 DB에 앞 모듈의 큐 행이 남아 있어 한 묶음에 안 들 수 있다."""
    d = rig.delivery()
    for _ in range(polls):
        d.run_once()
        if done():
            return
    raise AssertionError("폴링 후에도 조건이 되지 않았다")


def _run(rig: Rig, request_id: UUID, scenario: str = "ACCEPT", **kw: Any) -> SalesOrderDelivery:
    """그 요청 하나만 처리(같은 모듈 DB의 다른 테스트 요청을 건드리지 않게). 전체 폴링은 run_once 테스트에서."""
    d = rig.delivery(scenario, **kw)
    rig.step(d, request_id)
    return d


# ---------------------------------------------------------------- 성공


def test_success_records_mock_order_and_summary(rig: Rig) -> None:
    request_id = rig.accepted()
    before = rig.row(request_id)
    assert (before.status, before.auto_attempts, before.is_mock) == ("PENDING", 0, False)
    rig.map_all(request_id)

    _run(rig, request_id)

    row = rig.row(request_id)
    assert row.status == "SUCCEEDED"
    assert row.external_order_ref is not None and row.external_order_ref.startswith("SO-MOCK-")
    assert row.is_mock is True
    assert (row.claimed_at, row.claim_expires_at, row.action_code) == (None, None, None)
    [attempt] = rig.attempts(request_id)
    assert (attempt.attempt_no, attempt.trigger, attempt.result) == (1, "AUTO", "ACCEPTED")
    assert attempt.resolved_mapping is not None
    assert attempt.resolved_mapping["customer"]["erpCustomerId"].startswith("ERP-C-")
    assert len(rig.mock_orders(request_id)) == 1

    # 견적·기회 단건의 연동 요약이 새 상태를 반영(영업 담당자 화면)
    rep = rig.env.user("A", "rep")
    quote_id = row.commercial_snapshot["quotation"]["crmId"]
    summary = rep.get(f"/api/v1/quotations/{quote_id}").json()["integration"]
    assert summary == {
        "requestId": str(request_id),
        "status": "SUCCEEDED",
        "actionCode": None,
        "externalOrderRef": row.external_order_ref,
        "isMock": True,
    }
    detail = rig.detail(request_id)
    assert detail["attempts"][0]["result"] == "ACCEPTED"
    assert {a["action"]: a["enabled"] for a in detail["availableActions"]} == {
        "retry": False,
        "update-mappings": False,
    }


# ---------------------------------------------------------------- 조치 필요 사유 6종


def _assert_action_required(rig: Rig, request_id: UUID, code: str) -> dict[str, Any]:
    row = rig.row(request_id)
    assert (row.status, row.action_code) == ("ACTION_REQUIRED", code)
    detail = rig.detail(request_id)
    text = ACTION_TEXTS[ActionCode(code)]
    assert (detail["actionCode"], detail["actionMessage"], detail["actionGuidance"]) == (
        code,
        text.message,
        text.guidance,
    )
    assert detail["attempts"][-1]["actionCode"] == code
    actions = {a["action"]: a for a in detail["availableActions"]}
    assert actions["retry"]["enabled"] is True and actions["update-mappings"]["enabled"] is True
    return detail


def test_unmapped_customer(rig: Rig) -> None:
    request_id = rig.accepted()
    _run(rig, request_id)
    detail = _assert_action_required(rig, request_id, "UNMAPPED_CUSTOMER")
    targets = {(i["target"], i["code"]) for i in detail["actionDetail"]["items"]}
    assert ("CUSTOMER", "UNMAPPED_CUSTOMER") in targets
    assert ("LINE", "UNMAPPED_ITEM") in targets  # 찾은 문제는 모두 항목에


def test_unmapped_item(rig: Rig) -> None:
    request_id = rig.accepted()
    res = rig.put_mappings(request_id, {"customer": {"erpCustomerId": erp_customer_id()}})
    assert res.status_code == 200, res.text
    _run(rig, request_id)
    detail = _assert_action_required(rig, request_id, "UNMAPPED_ITEM")
    assert detail["actionDetail"]["items"] == [
        {"target": "LINE", "lineNo": 1, "code": "UNMAPPED_ITEM", "message": None}
    ]


def test_uom_mismatch(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.put_mappings(
        request_id,
        {
            "customer": {"erpCustomerId": erp_customer_id()},
            "lines": [{"lineNo": 1, "erpItemId": erp_item_id("BOX"), "erpUom": "EA"}],
        },
    )
    _run(rig, request_id)
    detail = _assert_action_required(rig, request_id, "UOM_MISMATCH")
    assert detail["lines"][0]["mapping"]["erpUom"] == "EA"  # 운영자가 계약 단위와 매핑 단위를 비교


@pytest.mark.parametrize(
    ("scenario", "code"), [("AMOUNT_MISMATCH", "AMOUNT_MISMATCH"), ("REJECT", "REJECTED")]
)
def test_forced_action_codes(rig: Rig, scenario: str, code: str) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    _run(rig, request_id, scenario)
    _assert_action_required(rig, request_id, code)
    assert rig.mock_orders(request_id) == []  # 거부·금액 불일치는 주문을 만들지 않는다


def test_retry_exhausted_after_three_auto_retries(rig: Rig) -> None:
    """최초 실패 + 자동 재시도 3회 = 4번 실패 → ACTION_REQUIRED(RETRY_EXHAUSTED). 시도 기록은 모두 남는다."""
    request_id = rig.accepted()
    rig.map_all(request_id)
    d = rig.delivery("FAIL_N_TIMES:4")
    for wait in (0, 60, 300, 900):
        rig.advance(wait)
        assert rig.step(d, request_id) is True
    _assert_action_required(rig, request_id, "RETRY_EXHAUSTED")
    attempts = rig.attempts(request_id)
    assert [a.result for a in attempts] == ["RETRYABLE_ERROR"] * 4
    assert rig.row(request_id).auto_attempts == 4


def test_three_transient_failures_then_success(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    d = rig.delivery("FAIL_N_TIMES:3")
    rig.step(d, request_id)
    rig.advance(60)
    rig.step(d, request_id)
    rig.advance(300)
    rig.step(d, request_id)
    row = rig.row(request_id)
    assert (row.status, row.auto_attempts) == ("RETRYABLE_FAILURE", 3)
    rig.advance(900)
    rig.step(d, request_id)
    row = rig.row(request_id)
    assert row.status == "SUCCEEDED"
    attempts = rig.attempts(request_id)
    assert [a.result for a in attempts] == ["RETRYABLE_ERROR"] * 3 + ["ACCEPTED"]
    assert all(a.trigger == "AUTO" for a in attempts)


# ---------------------------------------------------------------- 백오프 (Clock)


def test_backoff_times_follow_clock(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    d = rig.delivery("FAIL_N_TIMES:3")
    expected = []
    for n, delay in enumerate((60, 300, 900), start=1):
        now = rig.clock.now()
        rig.step(d, request_id)
        row = rig.row(request_id)
        assert (row.status, row.auto_attempts) == ("RETRYABLE_FAILURE", n)
        assert row.next_attempt_at == now + timedelta(seconds=delay)
        expected.append(row.next_attempt_at)
        # 예정 시각 전에는 점유하지 않는다
        rig.clock.set(row.next_attempt_at - timedelta(seconds=1))
        assert rig.step(d, request_id) is False
        rig.clock.set(row.next_attempt_at)
    assert expected[0] == T0 + timedelta(seconds=60)


def test_backoff_jitter_within_bounds(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    seen: list[int] = []

    def jitter(upper: int) -> int:
        seen.append(upper)
        return 7

    _run(rig, request_id, "FAIL_N_TIMES:1", jitter=jitter, jitter_seconds=30)
    assert seen == [30]
    assert rig.row(request_id).next_attempt_at == T0 + timedelta(seconds=67)


# ---------------------------------------------------------------- 동시 점유 (독립 커넥션)


def test_concurrent_claim_only_one_side_wins(rig: Rig, monkeypatch: pytest.MonkeyPatch) -> None:
    """A가 행을 잠근 채(점유 트랜잭션 안) 멈춘 동안 B의 점유는 SKIP LOCKED로 아무것도 얻지 못한다. A 커밋 뒤에도
    상태가 PROCESSING이라 B는 다시 얻지 못한다. 시도 행은 1개."""
    request_id = rig.accepted()
    rig.map_all(request_id)
    company_id = rig.env.companies["A"]
    a, b = rig.delivery(), rig.delivery()
    locked, release = threading.Event(), threading.Event()
    original = delivery_module.mappings.resolve

    def slow_resolve(*args: Any, **kwargs: Any) -> Any:
        if threading.current_thread().name == "claimer-a":
            locked.set()
            assert release.wait(10)
        return original(*args, **kwargs)

    monkeypatch.setattr(delivery_module.mappings, "resolve", slow_resolve)
    result: dict[str, Any] = {}
    t = threading.Thread(
        target=lambda: result.update(a=a.claim(request_id, company_id)), name="claimer-a"
    )
    t.start()
    assert locked.wait(10)
    assert b.claim(request_id, company_id) is None  # 잠긴 행은 건너뛴다
    release.set()
    t.join(10)
    assert result["a"] is not None
    assert b.claim(request_id, company_id) is None  # 이미 PROCESSING
    assert len(rig.attempts(request_id)) == 1
    assert rig.row(request_id).status == "PROCESSING"


# ---------------------------------------------------------------- 점유 만료 회수


def test_crash_then_claim_expiry_recovery_then_lookup(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    rig.step(rig.delivery("CRASH_DURING_PROCESSING"), request_id)  # 결과 미상 → 기록하지 않는다
    row = rig.row(request_id)
    assert row.status == "PROCESSING"
    assert row.claim_expires_at == T0 + timedelta(seconds=300)
    [open_attempt] = rig.attempts(request_id)
    assert open_attempt.result is None and open_attempt.finished_at is None

    rig.advance(299)
    d = rig.delivery()
    company_id = rig.env.companies["A"]
    assert d.recover(request_id, company_id) is False  # 아직 만료 전
    rig.advance(2)
    assert request_id in {k for k, _ in d.expired_keys()}
    assert d.recover(request_id, company_id) is True
    row = rig.row(request_id)
    assert (row.status, row.auto_attempts) == ("RETRYABLE_FAILURE", 1)
    assert row.claimed_at is None and row.claim_expires_at is None
    [expired] = rig.attempts(request_id)
    assert expired.result == "CLAIM_EXPIRED"

    rig.advance(60)
    rig.step(d, request_id)
    assert rig.row(request_id).status == "SUCCEEDED"
    assert [a.result for a in rig.attempts(request_id)] == ["CLAIM_EXPIRED", "ACCEPTED"]


# ---------------------------------------------------------------- 중복 전달 멱등


def test_lost_response_then_lookup_returns_same_order(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    _run(rig, request_id, "ACCEPT_THEN_LOSE_RESPONSE")
    row = rig.row(request_id)
    assert row.status == "RETRYABLE_FAILURE"
    [order] = rig.mock_orders(request_id)  # 주문은 이미 있다

    rig.advance(60)
    _run(
        rig, request_id, "ACCEPT_THEN_LOSE_RESPONSE"
    )  # 다음 시도는 lookup부터 → 같은 참조, 다시 보내지 않는다
    row = rig.row(request_id)
    assert (row.status, row.external_order_ref) == ("SUCCEEDED", order.order_ref)
    assert [a.result for a in rig.attempts(request_id)] == ["RETRYABLE_ERROR", "DUPLICATE"]
    assert len(rig.mock_orders(request_id)) == 1


def test_mock_one_order_per_key_and_conflict_on_other_hash(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    d = rig.delivery()
    claimed = d.claim(request_id, rig.env.companies["A"])
    assert claimed is not None
    erp = rig.adapter()
    first = erp.deliver(claimed.envelope)
    again = erp.deliver(claimed.envelope)
    assert first.kind is DeliveryKind.ACCEPTED
    assert (again.kind, again.external_ref) == (DeliveryKind.DUPLICATE, first.external_ref)
    other = claimed.envelope.payload | {"commercialHash": "sha256:" + "f" * 64}
    tampered = dataclasses.replace(claimed.envelope, payload=other)
    conflict = erp.deliver(tampered)
    assert conflict.kind is DeliveryKind.PERMANENT_ERROR
    assert len(rig.mock_orders(request_id)) == 1


# ---------------------------------------------------------------- 결과 기록 중 실패 주입


def test_failure_while_recording_leaves_no_half_state(
    rig: Rig, monkeypatch: pytest.MonkeyPatch
) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    d = rig.delivery()
    original = SalesOrderDelivery.apply

    def broken(self: SalesOrderDelivery, row: Any, attempt: Any, outcome: Any, now: Any) -> None:
        original(self, row, attempt, outcome, now)  # 요청·시도를 바꾼 뒤
        raise RuntimeError("주입: 결과 기록 실패")

    monkeypatch.setattr(SalesOrderDelivery, "apply", broken)
    with pytest.raises(RuntimeError, match="주입"):
        rig.step(d, request_id)
    row = rig.row(request_id)
    assert row.status == "PROCESSING"  # SUCCEEDED가 아니다 — 전부 롤백
    assert row.external_order_ref is None
    [attempt] = rig.attempts(request_id)
    assert (attempt.result, attempt.finished_at) == (None, None)
    assert len(rig.mock_orders(request_id)) == 1  # ERP 쪽은 처리됨

    monkeypatch.setattr(SalesOrderDelivery, "apply", original)
    rig.advance(301)
    rig.step(d, request_id)  # 회수(CLAIM_EXPIRED) — 다음 시도는 백오프 뒤
    rig.advance(60)
    rig.step(d, request_id)  # lookup → 같은 주문
    row = rig.row(request_id)
    assert row.status == "SUCCEEDED"
    assert [a.result for a in rig.attempts(request_id)] == ["CLAIM_EXPIRED", "DUPLICATE"]
    assert len(rig.mock_orders(request_id)) == 1


def test_stale_worker_result_is_discarded_after_recovery(rig: Rig) -> None:
    """점유 토큰(version): 회수 뒤 늦게 온 결과는 쓰지 않는다."""
    request_id = rig.accepted()
    rig.map_all(request_id)
    d = rig.delivery()
    claimed = d.claim(request_id, rig.env.companies["A"])
    assert claimed is not None
    outcome = d.deliver(claimed)
    assert outcome is not None
    rig.advance(301)
    assert d.recover(request_id, rig.env.companies["A"]) is True
    assert d.record(claimed, outcome) is False
    row = rig.row(request_id)
    assert row.status == "RETRYABLE_FAILURE"
    assert [a.result for a in rig.attempts(request_id)] == ["CLAIM_EXPIRED"]


# ---------------------------------------------------------------- 연동 실패는 ACCEPTED·WON을 되돌리지 않는다


@pytest.mark.parametrize("scenario", ["REJECT", "FAIL_N_TIMES:4", "AMOUNT_MISMATCH"])
def test_failures_never_revert_accepted_or_won(rig: Rig, scenario: str) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    d = rig.delivery(scenario)
    for wait in (0, 60, 300, 900):
        rig.advance(wait)
        rig.step(d, request_id)
    row = rig.row(request_id)
    assert row.status == "ACTION_REQUIRED"
    revision_id = row.source_revision_id

    def facts(s: Any) -> tuple[str, str]:
        rev = s.get(QuotationRevision, revision_id)
        opp_status = s.scalar(
            select(Opportunity.status).where(Opportunity.won_quotation_revision_id == revision_id)
        )
        return rev.status, opp_status

    assert rig.env.run_as(rig.tenant(), facts) == ("ACCEPTED", "WON")
    rep = rig.env.user("A", "rep")
    quote_id = row.commercial_snapshot["quotation"]["crmId"]
    body = rep.get(f"/api/v1/quotations/{quote_id}").json()
    assert body["integration"]["status"] == "ACTION_REQUIRED"
    assert body["integration"]["actionCode"] == row.action_code


# ---------------------------------------------------------------- 2개 기업 격리·RLS (crm_worker)


def test_two_companies_delivered_in_own_context(rig: Rig) -> None:
    a_id, b_id = rig.accepted("A"), rig.accepted("B")
    rig.map_all(a_id, "A")
    rig.map_all(b_id, "B")
    poll_until(rig, lambda: rig.row(a_id, "A").status == rig.row(b_id, "B").status == "SUCCEEDED")
    a, b = rig.row(a_id, "A"), rig.row(b_id, "B")
    assert (a.status, b.status) == ("SUCCEEDED", "SUCCEEDED")
    [att_a] = rig.attempts(a_id, "A")
    [att_b] = rig.attempts(b_id, "B")
    assert att_a.company_id == rig.env.companies["A"]
    assert att_b.company_id == rig.env.companies["B"]
    # 다른 기업 운영자에게는 같은 404
    assert rig.operator("B").get(f"/api/v1/integration/requests/{a_id}").status_code == 404
    # crm_worker도 기업 컨텍스트 A에서는 B의 시도 이력(큐 밖 테이블)을 못 본다(RLS)
    worker_a = TenantContext(company_id=rig.env.companies["A"], user_id=rig.env.system_user_id)
    seen = rig.worker.unit_of_work(now=T0, tenant=worker_a).run(
        lambda s: list(
            s.scalars(select(IntegrationAttempt.id).where(IntegrationAttempt.request_id == b_id))
        )
    )
    assert seen == []


def test_one_broken_request_does_not_block_the_batch(rig: Rig) -> None:
    """점유 중 예외(깨진 스냅샷 흉내)가 나도 같은 폴링의 다른 요청은 처리된다. 깨진 건은 상태 그대로(롤백)."""
    from chz_crm.modules.integration.infrastructure.models import IntegrationRequest

    broken, good = rig.accepted(), rig.accepted()
    rig.map_all(good)

    def corrupt(s: Any) -> None:
        s.get(IntegrationRequest, broken).commercial_snapshot = {"lines": []}

    rig.env.run_as(rig.tenant(), corrupt)
    poll_until(rig, lambda: rig.row(good).status == "SUCCEEDED")
    # 깨진 건은 실패 1회로 기록되어(백오프) 다음 폴링의 맨 앞을 차지하지 않는다
    row = rig.row(broken)
    assert (row.status, row.auto_attempts) == ("RETRYABLE_FAILURE", 1)
    assert row.next_attempt_at == rig.clock.now() + timedelta(seconds=60)
    [attempt] = rig.attempts(broken)
    assert (attempt.result, attempt.resolved_mapping) == ("RETRYABLE_ERROR", None)


# ---------------------------------------------------------------- Architect 판정 조건 (2026-12-12)


@pytest.mark.parametrize(
    ("customer", "item", "code"),
    [
        ("CUST-0001", "valid", "UNMAPPED_CUSTOMER"),  # 고객 ID가 Mock 규칙(ERP-C-<숫자>) 밖
        ("valid", "ITEM-0001", "UNMAPPED_ITEM"),  # 품목 ID가 Mock 규칙(ERP-I-<단위>-<숫자>) 밖
        ("valid", "ERP-I-0001", "UNMAPPED_ITEM"),  # 단위 자리가 빠진 형식
    ],
)
def test_mock_rejects_ids_outside_the_mock_rule(
    rig: Rig, customer: str, item: str, code: str
) -> None:
    request_id = rig.accepted()
    uom = rig.detail(request_id)["lines"][0]["uomCode"]
    body = {
        "customer": {"erpCustomerId": erp_customer_id() if customer == "valid" else customer},
        "lines": [{"lineNo": 1, "erpItemId": erp_item_id(uom) if item == "valid" else item}],
    }
    assert rig.put_mappings(request_id, body).status_code == 200
    _run(rig, request_id)
    detail = _assert_action_required(rig, request_id, code)
    assert [i["code"] for i in detail["actionDetail"]["items"]] == [code]


def test_mock_uom_in_item_id_differs_from_contract_unit(rig: Rig) -> None:
    """매핑 단위(erpUom)가 없으면 계약 단위를 보낸다 — ID에 든 단위와 다르면 UOM_MISMATCH. 같으면 성공."""
    request_id = rig.accepted()
    uom = rig.detail(request_id)["lines"][0]["uomCode"]
    other = "KG" if uom != "KG" else "EA"
    rig.put_mappings(
        request_id,
        {
            "customer": {"erpCustomerId": erp_customer_id()},
            "lines": [{"lineNo": 1, "erpItemId": erp_item_id(other), "erpUom": None}],
        },
    )
    _run(rig, request_id)
    _assert_action_required(rig, request_id, "UOM_MISMATCH")
    # 계약 단위와 같은 단위의 품목으로 정정 → 재개 → 성공
    rig.put_mappings(
        request_id, {"lines": [{"lineNo": 1, "erpItemId": erp_item_id(uom), "erpUom": None}]}
    )
    assert rig.retry(request_id).status_code == 200
    _run(rig, request_id)
    assert rig.row(request_id).status == "SUCCEEDED"


def test_late_result_of_expired_worker_is_discarded_after_other_worker_finishes(
    rig: Rig, test_db_url: Any
) -> None:
    """점유 토큰 = version. Worker A 점유(version +1) → 만료 회수 → 독립 커넥션의 Worker B가 다시 점유·완료 →
    A의 늦은 결과 기록은 0행(토큰 불일치)으로 버려지고 상태·시도 이력이 그대로다."""
    from chz_crm.shared.db import Database
    from chz_crm.shared.db_roles import WORKER_ROLE
    from tests.conftest import guarded, make_settings, role_credentials

    request_id = rig.accepted()
    rig.map_all(request_id)
    company_id = rig.env.companies["A"]
    other = guarded(
        Database(
            make_settings(
                test_db_url, role_credentials(WORKER_ROLE), app_name="crm-test-v7-worker-b"
            )
        )
    )
    try:
        a = rig.delivery()
        b = SalesOrderDelivery(other, rig.adapter(), rig.clock, a.policy, jitter=lambda _: 0)
        before = rig.row(request_id).version
        claimed_a = a.claim(request_id, company_id)
        assert claimed_a is not None
        assert (
            claimed_a.version == before + 1 == rig.row(request_id).version
        )  # 점유가 version을 올린다
        outcome_a = a.deliver(claimed_a)  # A가 ERP에는 보냈지만 기록 전에 멈춘 상황
        assert outcome_a is not None

        rig.advance(301)
        assert b.recover(request_id, company_id) is True
        rig.advance(60)
        claimed_b = b.claim(request_id, company_id)
        assert claimed_b is not None and claimed_b.version > claimed_a.version
        outcome_b = b.deliver(claimed_b)  # lookup → A가 만든 주문
        assert outcome_b is not None
        assert b.record(claimed_b, outcome_b) is True
        done = rig.row(request_id)
        history = [(x.attempt_no, x.result, x.finished_at) for x in rig.attempts(request_id)]

        assert a.record(claimed_a, outcome_a) is False  # 늦은 결과: 갱신 0행
        after = rig.row(request_id)
        assert (after.status, after.version, after.external_order_ref) == (
            "SUCCEEDED",
            done.version,
            done.external_order_ref,
        )
        assert [
            (x.attempt_no, x.result, x.finished_at) for x in rig.attempts(request_id)
        ] == history
        assert [r for _, r, _ in history] == ["CLAIM_EXPIRED", "DUPLICATE"]
        assert len(rig.mock_orders(request_id)) == 1
    finally:
        other.dispose()
