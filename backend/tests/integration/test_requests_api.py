"""V7 C-11: 연동 요청 API — 목록·단건·수동 재개·매핑 정정 (integration-contract §5.0·§5.3, api-conventions §3·§4·§6·§8,
FR 인수 기준 D/E·Frontend 규칙 7). 가상 데이터."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.modules.integration.application.sales_order_requests import snapshot_hash
from chz_crm.modules.integration.infrastructure.models import ExternalRef
from chz_crm.shared.audit import AuditLog
from tests.integration.conftest import REQUESTS, Rig, erp_customer_id, erp_item_id
from tests.quotation.conftest import put


def _audits(rig: Rig, action: str, entity_id: UUID | None = None) -> list[AuditLog]:
    def fn(s: Any) -> list[AuditLog]:
        stmt = select(AuditLog).where(AuditLog.action == action)
        if entity_id is not None:
            stmt = stmt.where(AuditLog.entity_id == entity_id)
        return list(s.scalars(stmt))

    rows: list[AuditLog] = rig.env.run_as(rig.tenant(), fn)
    return rows


def _action_required(rig: Rig) -> UUID:
    """매핑 없이 한 번 전달 → ACTION_REQUIRED(UNMAPPED_CUSTOMER)."""
    request_id = rig.accepted()
    rig.step(rig.delivery(), request_id)
    assert rig.row(request_id).status == "ACTION_REQUIRED"
    return request_id


# ---------------------------------------------------------------- 권한·조회


def test_only_integration_operator_reads(rig: Rig) -> None:
    request_id = rig.accepted()
    for key in ("rep", "manager", "admin"):
        user = rig.env.user("A", key)
        assert user.get(REQUESTS).status_code == 403
        assert user.get(f"{REQUESTS}/{request_id}").status_code == 403
    assert rig.operator().get(f"{REQUESTS}/{request_id}").status_code == 200


def test_list_cursor_filters_and_search(rig: Rig) -> None:
    request_id = rig.accepted()
    row = rig.row(request_id)
    op = rig.operator()
    body = op.get(REQUESTS, limit="1").json()
    assert len(body["items"]) == 1 and body["nextCursor"]
    nxt = op.get(REQUESTS, limit="1", cursor=body["nextCursor"]).json()
    assert nxt["items"][0]["id"] != body["items"][0]["id"]

    quote_number = row.commercial_snapshot["quotation"]["quoteNumber"]
    found = op.get(REQUESTS, q=quote_number).json()["items"]
    assert [i["id"] for i in found] == [str(request_id)]
    item = found[0]
    assert "availableActions" not in item  # 목록 항목에는 없다
    assert item["status"] == "PENDING" and item["nextAttemptAt"] is not None
    assert item["quotation"]["quoteNumber"] == quote_number
    by_rev = op.get(REQUESTS, sourceRevisionId=str(row.source_revision_id)).json()["items"]
    assert [i["id"] for i in by_rev] == [str(request_id)]
    pending = op.get(REQUESTS, status="PENDING", limit="200").json()["items"]
    assert all(i["status"] == "PENDING" for i in pending)
    assert op.get(REQUESTS, actionCode="NOPE").status_code == 400


def test_detail_shape(rig: Rig) -> None:
    request_id = rig.accepted()
    res = rig.operator().get(f"{REQUESTS}/{request_id}")
    assert res.status_code == 200
    body = res.json()
    assert res.headers["ETag"] == f'"{body["version"]}"'
    row = rig.row(request_id)
    assert body["commercialHash"] == f"sha256:{row.commercial_snapshot_hash}"
    assert body["idempotencyKey"] == f"sales_order_request:{row.source_revision_id}"
    assert body["maxAutoRetries"] == 3
    assert body["customerMapping"] == {"erpCustomerId": None}
    assert body["lines"][0]["mapping"] == {"lineNo": 1, "erpItemId": None, "erpUom": None}
    assert body["attempts"] == [] and body["lastResolvedMapping"] is None
    actions = {a["action"]: a for a in body["availableActions"]}
    assert actions["retry"] == {
        "action": "retry",
        "enabled": False,
        "reasonCode": "INTEGRATION_NOT_RETRYABLE",
    }
    assert actions["update-mappings"]["enabled"] is True  # PENDING도 매핑은 고칠 수 있다


# ---------------------------------------------------------------- 수동 재개


def test_retry_resets_and_next_attempt_is_manual_resume_with_lookup(rig: Rig) -> None:
    request_id = _action_required(rig)
    rig.map_all(request_id)
    res = rig.retry(request_id, reason="매핑 등록 후 재시도")
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["status"], body["autoAttempts"], body["actionCode"]) == (
        "PENDING",
        0,
        "UNMAPPED_CUSTOMER",
    )
    [audit] = _audits(rig, "integration.retry", request_id)
    assert audit.context["reason"] == "매핑 등록 후 재시도"

    rig.step(rig.delivery(), request_id)
    row = rig.row(request_id)
    assert row.status == "SUCCEEDED" and row.action_code is None
    attempts = rig.attempts(request_id)
    assert [(a.trigger, a.result) for a in attempts] == [
        ("AUTO", "ACTION_REQUIRED"),
        ("MANUAL_RESUME", "ACCEPTED"),
    ]


def test_retry_permissions(rig: Rig) -> None:
    request_id = _action_required(rig)
    for key in ("rep", "manager", "admin"):
        res = rig.retry(request_id, user=rig.env.user("A", key))
        assert (res.status_code, res.json()["code"]) == (403, "FORBIDDEN")
    res = rig.retry(request_id, user=rig.operator("B"), version=1)
    assert res.status_code == 404  # 다른 기업은 없는 요청과 같다


def test_retry_state_rules(rig: Rig) -> None:
    pending = rig.accepted()
    res = rig.retry(pending)
    assert (res.status_code, res.json()["code"]) == (409, "INTEGRATION_NOT_RETRYABLE")
    assert res.json()["nextAction"] == "RELOAD"

    done = rig.accepted()
    rig.map_all(done)
    rig.step(rig.delivery(), done)
    assert rig.row(done).status == "SUCCEEDED"
    assert rig.retry(done).json()["code"] == "INTEGRATION_NOT_RETRYABLE"

    processing = rig.accepted()
    rig.map_all(processing)
    claimed = rig.delivery().claim(processing, rig.env.companies["A"])
    assert claimed is not None
    assert rig.retry(processing).json()["code"] == "INTEGRATION_NOT_RETRYABLE"


def test_retry_from_retryable_failure(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    rig.step(rig.delivery("FAIL_N_TIMES:1"), request_id)
    assert rig.row(request_id).status == "RETRYABLE_FAILURE"
    res = rig.retry(request_id)
    assert res.status_code == 200, res.text
    row = rig.row(request_id)
    assert (row.status, row.auto_attempts) == ("PENDING", 0)


def test_retry_if_match_and_idempotency(rig: Rig) -> None:
    request_id = _action_required(rig)
    op = rig.operator()
    path = f"{REQUESTS}/{request_id}/actions/retry"
    version = rig.detail(request_id)["version"]

    res = op.post(path, json={"reason": "x"}, headers={"Idempotency-Key": "k-428"})
    assert (res.status_code, res.json()["code"]) == (428, "PRECONDITION_REQUIRED")
    res = rig.retry(request_id, version=version + 5)
    assert (res.status_code, res.json()["code"]) == (412, "VERSION_CONFLICT")
    res = rig.retry(request_id, key=None)
    assert (res.status_code, res.json()["code"]) == (400, "IDEMPOTENCY_KEY_REQUIRED")
    res = rig.retry(request_id, reason="  ")
    assert res.status_code == 422
    assert res.json()["errors"][0] == {
        "field": "reason",
        "code": "REASON_REQUIRED",
        "message": res.json()["errors"][0]["message"],
    }
    assert rig.row(request_id).status == "ACTION_REQUIRED"

    first = rig.retry(request_id, key="same-key", version=version)
    assert first.status_code == 200, first.text
    again = rig.retry(request_id, key="same-key", version=version)  # 응답 유실 재전송 → 같은 응답
    assert again.status_code == 200 and again.json() == first.json()
    assert len(_audits(rig, "integration.retry", request_id)) == 1
    other = rig.retry(request_id, key="same-key", version=version, reason="다른 사유")
    assert (other.status_code, other.json()["code"]) == (422, "IDEMPOTENCY_KEY_REUSED")


# ---------------------------------------------------------------- 매핑 정정


def test_mapping_then_retry_succeeds_and_snapshot_hash_unchanged(rig: Rig) -> None:
    request_id = _action_required(rig)
    before = rig.row(request_id)
    snapshot, digest, key, event_id = (
        before.commercial_snapshot,
        before.commercial_snapshot_hash,
        before.idempotency_key,
        before.event_id,
    )
    customer_id, item_id = erp_customer_id(), erp_item_id()
    res = rig.put_mappings(
        request_id,
        {
            "customer": {"erpCustomerId": customer_id},
            "lines": [{"lineNo": 1, "erpItemId": item_id, "erpUom": "EA"}],
        },
        version=before.version,
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["version"] == before.version + 1
    assert res.headers["ETag"] == f'"{body["version"]}"'
    assert body["customerMapping"] == {"erpCustomerId": customer_id}
    assert body["lines"][0]["mapping"] == {"lineNo": 1, "erpItemId": item_id, "erpUom": "EA"}
    assert body["status"] == "ACTION_REQUIRED"  # 매핑만 바뀐다 — 재개는 운영자가 따로

    after = rig.row(request_id)
    assert after.commercial_snapshot == snapshot
    assert (
        after.commercial_snapshot_hash == digest == snapshot_hash(snapshot)
    )  # 매핑은 해시 대상이 아니다
    assert (after.idempotency_key, after.event_id) == (key, event_id)
    assert len(_audits(rig, "integration.mapping.update")) >= 2

    assert rig.retry(request_id).status_code == 200
    rig.step(rig.delivery(), request_id)
    row = rig.row(request_id)
    assert row.status == "SUCCEEDED"
    assert row.commercial_snapshot_hash == digest
    last = rig.attempts(request_id)[-1]
    assert last.resolved_mapping is not None
    assert last.resolved_mapping["customer"] == {"erpCustomerId": customer_id}
    assert last.resolved_mapping["lines"] == [{"lineNo": 1, "erpItemId": item_id, "erpUom": "EA"}]
    detail = rig.detail(request_id)
    assert detail["lastResolvedMapping"]["customer"]["erpCustomerId"] == customer_id


def test_mapping_is_shared_by_entity_and_audited_with_before_after(rig: Rig) -> None:
    request_id = rig.accepted()
    first, second = erp_customer_id(), erp_customer_id()
    assert rig.put_mappings(request_id, {"customer": {"erpCustomerId": first}}).status_code == 200
    assert rig.put_mappings(request_id, {"customer": {"erpCustomerId": second}}).status_code == 200
    account_id = UUID(rig.row(request_id).commercial_snapshot["customer"]["crmId"])

    def refs(s: Any) -> list[tuple[str, UUID]]:
        return [
            (r.external_id, r.id)
            for r in s.scalars(select(ExternalRef).where(ExternalRef.entity_id == account_id))
        ]

    [(external_id, ref_id)] = rig.env.run_as(rig.tenant(), refs)
    assert external_id == second  # 정정은 같은 행을 고친다
    changes = [a.changes for a in _audits(rig, "integration.mapping.update", ref_id)]
    assert {"external_id": [None, first]} in changes
    assert {"external_id": [first, second]} in changes
    audit = _audits(rig, "integration.mapping.update", ref_id)[-1]
    assert audit.context["request_ref"] == f"integration_request:{request_id}"


def test_mapping_validation_errors_all_at_once(rig: Rig) -> None:
    taken = rig.accepted()
    used = erp_customer_id()
    assert rig.put_mappings(taken, {"customer": {"erpCustomerId": used}}).status_code == 200

    request_id = rig.accepted()
    res = rig.put_mappings(
        request_id,
        {
            "customer": {"erpCustomerId": used},
            "lines": [
                {"lineNo": 9, "erpItemId": erp_item_id()},
                {"lineNo": 1, "erpItemId": erp_item_id()},
                {"lineNo": 1, "erpItemId": erp_item_id()},
            ],
        },
    )
    assert res.status_code == 422
    errors = {(e["field"], e["code"]) for e in res.json()["errors"]}
    assert errors == {
        ("customer.erpCustomerId", "EXTERNAL_ID_ALREADY_LINKED"),
        ("lines[0].lineNo", "INVALID_VALUE"),
        ("lines[2].lineNo", "INVALID_VALUE"),
    }
    res = rig.put_mappings(request_id, {})
    assert (res.status_code, res.json()["errors"][0]["code"]) == (422, "REQUIRED")
    res = rig.put_mappings(request_id, {"customer": {"erpCustomerId": ""}})
    assert res.status_code == 422


def test_mapping_item_already_linked_to_other_product(rig: Rig) -> None:
    taken = rig.accepted()
    item = erp_item_id()
    ok = rig.put_mappings(taken, {"lines": [{"lineNo": 1, "erpItemId": item}]})
    assert ok.status_code == 200
    other = rig.accepted()  # 다른 품목
    res = rig.put_mappings(other, {"lines": [{"lineNo": 1, "erpItemId": item}]})
    assert res.status_code == 422
    assert res.json()["errors"] == [
        {
            "field": "lines[0].erpItemId",
            "code": "EXTERNAL_ID_ALREADY_LINKED",
            "message": res.json()["errors"][0]["message"],
        }
    ]


def test_mapping_state_permission_and_if_match(rig: Rig) -> None:
    request_id = rig.accepted()
    body = {"customer": {"erpCustomerId": erp_customer_id()}}
    rep = rig.env.user("A", "rep")
    res = rig.put_mappings(request_id, body, user=rep)
    assert (res.status_code, res.json()["code"]) == (403, "FORBIDDEN")
    res = put(rig.operator(), f"{REQUESTS}/{request_id}/mappings", json=body)
    assert (res.status_code, res.json()["code"]) == (428, "PRECONDITION_REQUIRED")
    res = rig.put_mappings(request_id, body, version=99)
    assert (res.status_code, res.json()["code"]) == (412, "VERSION_CONFLICT")

    rig.map_all(request_id)
    rig.step(rig.delivery(), request_id)
    assert rig.row(request_id).status == "SUCCEEDED"
    res = rig.put_mappings(request_id, {"customer": {"erpCustomerId": erp_customer_id()}})
    assert (res.status_code, res.json()["code"]) == (409, "INTEGRATION_NOT_RETRYABLE")


# ---------------------------------------------------------------- 상태별 건수·요약의 요청 id


def _counts(body: dict[str, Any]) -> dict[str, int]:
    return {i["status"]: i["count"] for i in body["byStatus"]}


def test_status_summary_counts_with_filters_and_isolation(rig: Rig) -> None:
    op = rig.operator()
    path = f"{REQUESTS}/summary"
    before = op.get(path).json()
    assert [i["status"] for i in before["byStatus"]] == [
        "PENDING",
        "PROCESSING",
        "SUCCEEDED",
        "RETRYABLE_FAILURE",
        "ACTION_REQUIRED",
    ]
    assert before["total"] == sum(_counts(before).values())

    pending = rig.accepted()
    failed = _action_required(rig)
    rig.accepted("B")  # 다른 기업은 세지 않는다
    after = op.get(path).json()
    delta = {k: _counts(after)[k] - _counts(before)[k] for k in _counts(after)}
    assert delta == {
        "PENDING": 1,
        "PROCESSING": 0,
        "SUCCEEDED": 0,
        "RETRYABLE_FAILURE": 0,
        "ACTION_REQUIRED": 1,
    }
    assert after["total"] == before["total"] + 2
    # 목록 API의 같은 필터 total과 일치
    listed = op.get(REQUESTS, status="ACTION_REQUIRED", limit="200").json()["items"]
    assert _counts(after)["ACTION_REQUIRED"] == len(listed)

    quote_number = rig.row(failed).commercial_snapshot["quotation"]["quoteNumber"]
    one = op.get(path, q=quote_number).json()
    assert one["total"] == 1 and _counts(one)["ACTION_REQUIRED"] == 1
    rev = str(rig.row(pending).source_revision_id)
    assert _counts(op.get(path, sourceRevisionId=rev).json())["PENDING"] == 1
    assert op.get(path, actionCode="UNMAPPED_CUSTOMER").json()["total"] >= 1
    # status 필터는 받지 않는다(탭 건수용)
    res = op.get(path, status="PENDING")
    assert (res.status_code, res.json()["code"]) == (400, "INVALID_FILTER")
    assert rig.env.user("A", "rep").get(path).status_code == 403


def test_summary_request_id_does_not_open_detail_without_permission(rig: Rig) -> None:
    request_id = rig.accepted()
    rep = rig.env.user("A", "rep")
    quote_id = rig.row(request_id).commercial_snapshot["quotation"]["crmId"]
    summary = rep.get(f"/api/v1/quotations/{quote_id}").json()["integration"]
    assert summary["requestId"] == str(request_id)
    res = rep.get(f"{REQUESTS}/{summary['requestId']}")
    assert (res.status_code, res.json()["code"]) == (403, "FORBIDDEN")
    assert rig.operator().get(f"{REQUESTS}/{summary['requestId']}").status_code == 200
