"""V7 C-12: 고객 이벤트 Outbox 기록·전달 (integration-contract §3·§3.2·§5.1, rules §4·§9). 가상 데이터.

- 고객 생성·연동 대상 변경·보관·재활성화 → `crm.customer.created/updated/deactivated` (키 `account:{id}:v{version}`).
- 연동 대상이 아닌 변경(분류 코드 등)은 이벤트를 만들지 않는다. 훅 예외는 고객 변경 전체를 롤백한다.
- Worker가 Mock에 전달(SENT), 같은 aggregate는 `aggregate_version` 순 — 앞 이벤트가 안 나갔으면 뒤 이벤트를 보류.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select

from chz_crm.modules.customer import public as customer
from chz_crm.modules.integration.application.customer_events import CustomerEventWriter
from chz_crm.modules.integration.infrastructure.models import OutboxEvent
from chz_crm.shared.hooks import HookRegistry, MissingHookError
from tests.customer.conftest import create_account, if_match, unique_brn, unique_name
from tests.integration.conftest import Rig


def _events(rig: Rig, account_id: str, company: str = "A") -> list[OutboxEvent]:
    rows: list[OutboxEvent] = rig.env.run_as(
        rig.tenant(company),
        lambda s: list(
            s.scalars(
                select(OutboxEvent)
                .where(
                    OutboxEvent.aggregate_type == "account",
                    OutboxEvent.aggregate_id == UUID(account_id),
                )
                .order_by(OutboxEvent.aggregate_version)
            )
        ),
    )
    return rows


def _account(rig: Rig, account_id: str) -> dict[str, Any]:
    body: dict[str, Any] = rig.env.user("A", "rep").get(f"/api/v1/accounts/{account_id}").json()
    return body


def test_created_updated_deactivated_reactivated(rig: Rig) -> None:
    rep, admin = rig.env.user("A", "rep"), rig.env.user("A", "admin")
    account = create_account(rep, phone="02-0000-0000")
    [created] = _events(rig, account["id"])
    assert (created.event_type, created.idempotency_key) == (
        "crm.customer.created",
        f"account:{account['id']}:v1",
    )
    assert (created.event_version, created.aggregate_version, created.status) == (1, 1, "PENDING")
    payload = created.payload["customer"]
    assert payload["crmId"] == account["id"]
    assert payload["name"] == account["name"]
    assert payload["accountNumber"] == account["accountNumber"]
    assert payload["status"] == "ACTIVE"
    assert payload["erpCustomerId"] is None
    assert "changedFields" not in created.payload

    # 이름 변경 → updated(changedFields)
    v = _account(rig, account["id"])["version"]
    new_name = unique_name()
    res = rep.patch(
        f"/api/v1/accounts/{account['id']}", json={"name": new_name}, headers=if_match(v)
    )
    assert res.status_code == 200, res.text
    updated = _events(rig, account["id"])[-1]
    assert updated.event_type == "crm.customer.updated"
    assert updated.idempotency_key == f"account:{account['id']}:v{res.json()['version']}"
    assert updated.payload["changedFields"] == ["name"]
    assert updated.payload["customer"]["name"] == new_name

    # 주소 변경도 updated(addresses)
    v = res.json()["version"]
    res = rep.patch(
        f"/api/v1/accounts/{account['id']}",
        json={
            "addresses": [
                {"type": "BILLING", "line1": "가상로 1", "country": "KR", "isDefault": True}
            ]
        },
        headers=if_match(v),
    )
    assert res.status_code == 200, res.text
    last = _events(rig, account["id"])[-1]
    assert last.payload["changedFields"] == ["addresses"]
    assert last.payload["customer"]["addresses"][0]["line1"] == "가상로 1"

    # 보관 → deactivated, 재활성화 → updated(status)
    v = res.json()["version"]
    res = rep.post(f"/api/v1/accounts/{account['id']}/actions/archive", headers=if_match(v))
    assert res.status_code == 200, res.text
    assert _events(rig, account["id"])[-1].event_type == "crm.customer.deactivated"
    assert _events(rig, account["id"])[-1].payload["customer"]["status"] == "ARCHIVED"
    v = res.json()["version"]
    res = admin.post(f"/api/v1/accounts/{account['id']}/actions/reactivate", headers=if_match(v))
    assert res.status_code == 200, res.text
    last = _events(rig, account["id"])[-1]
    assert (last.event_type, last.payload["changedFields"]) == ("crm.customer.updated", ["status"])
    versions = [e.aggregate_version for e in _events(rig, account["id"])]
    assert versions == sorted(versions) and len(set(versions)) == len(versions)


def test_non_synced_change_creates_no_event(rig: Rig) -> None:
    rep = rig.env.user("A", "rep")
    account = create_account(rep)
    contact = rep.post(
        "/api/v1/contacts", json={"accountId": account["id"], "name": unique_name("담당자")}
    ).json()
    v = _account(rig, account["id"])["version"]
    res = rep.patch(
        f"/api/v1/accounts/{account['id']}",
        json={"primaryContactId": contact["id"]},
        headers=if_match(v),
    )
    assert res.status_code == 200, res.text
    assert [e.event_type for e in _events(rig, account["id"])] == ["crm.customer.created"]


def test_erp_customer_id_comes_from_mapping(rig: Rig) -> None:
    request_id = rig.accepted()
    rig.map_all(request_id)
    account_id = rig.row(request_id).commercial_snapshot["customer"]["crmId"]
    erp_id = rig.detail(request_id)["customerMapping"]["erpCustomerId"]
    rep = rig.env.user("A", "rep")
    v = _account(rig, account_id)["version"]
    res = rep.patch(
        f"/api/v1/accounts/{account_id}", json={"name": unique_name()}, headers=if_match(v)
    )
    assert res.status_code == 200, res.text
    assert _events(rig, account_id)[-1].payload["customer"]["erpCustomerId"] == erp_id


def test_hook_failure_rolls_back_customer_change(rig: Rig, monkeypatch: pytest.MonkeyPatch) -> None:
    def boom(self: CustomerEventWriter, session: Any, event: Any) -> None:
        raise RuntimeError("주입: 이벤트 기록 실패")

    monkeypatch.setattr(CustomerEventWriter, "handle", boom)
    rep = rig.env.user("A", "rep")
    name = unique_name()
    res = rep.post("/api/v1/accounts", json={"name": name})
    assert res.status_code == 500
    monkeypatch.undo()
    found = rep.get("/api/v1/accounts", q=name).json()
    assert found["items"] == []


def test_customer_changed_hook_is_required() -> None:
    from chz_crm.composition import HOOK_POINTS

    registry = HookRegistry(HOOK_POINTS)
    with pytest.raises(MissingHookError) as exc:
        registry.validate()
    assert "customer.CustomerChangedHandler" in str(exc.value)
    assert customer.CUSTOMER_CHANGED_HANDLER in HOOK_POINTS


# ---------------------------------------------------------------- 전달 (Worker)


def test_outbox_delivered_in_aggregate_order(rig: Rig) -> None:
    rep = rig.env.user("A", "rep")
    account = create_account(rep)
    v = _account(rig, account["id"])["version"]
    rep.patch(
        f"/api/v1/accounts/{account['id']}", json={"name": unique_name()}, headers=if_match(v)
    )
    created, updated = _events(rig, account["id"])
    box = rig.outbox("FAIL_N_TIMES:1")
    # 앞 이벤트(created)가 일시 오류로 FAILED가 되면 뒤 이벤트(updated)는 보류된다
    assert box.claim(updated.id, created.company_id) is None
    claimed = box.claim(created.id, created.company_id)
    assert claimed is not None
    outcome = box.deliver(claimed)
    assert outcome is not None
    assert box.record(claimed, *outcome) is True
    created, updated = _events(rig, account["id"])
    assert (created.status, created.attempts) == ("FAILED", 1)
    assert created.next_attempt_at is not None
    due = {event_id for event_id, _ in box.due_keys()}
    assert updated.id not in due

    rig.clock.set(created.next_attempt_at)
    ok = rig.outbox()
    for event in (created, updated):
        c = ok.claim(event.id, event.company_id)
        assert c is not None
        result = ok.deliver(c)
        assert result is not None
        ok.record(c, *result)
    created, updated = _events(rig, account["id"])
    assert (created.status, updated.status) == ("SENT", "SENT")
    assert created.sent_at is not None and created.last_error is None


def test_outbox_run_once_sends_pending_events(rig: Rig) -> None:
    account = create_account(rig.env.user("B", "rep"))
    box = rig.outbox()
    for _ in range(20):  # 같은 모듈 DB의 다른 테스트 이벤트도 함께 나간다
        box.run_once()
        [event] = _events(rig, account["id"], "B")
        if event.status == "SENT":
            break
    assert event.status == "SENT"


def test_outbox_retry_exhausted_goes_dead(rig: Rig) -> None:
    account = create_account(rig.env.user("A", "rep"))
    [event] = _events(rig, account["id"])
    box = rig.outbox("FAIL_N_TIMES:9")
    for _ in range(4):
        rig.clock.set(max(rig.clock.now(), _events(rig, account["id"])[0].next_attempt_at))
        c = box.claim(event.id, event.company_id)
        assert c is not None
        result = box.deliver(c)
        assert result is not None
        box.record(c, *result)
    [event] = _events(rig, account["id"])
    assert (event.status, event.attempts) == ("DEAD", 4)


# ---------------------------------------------------------------- Domain Expert 판정 조건 (2026-12-12)


def _types(rig: Rig, account_id: str) -> list[str]:
    return [e.event_type for e in _events(rig, account_id)]


def _patch(rig: Rig, account_id: str, body: dict[str, Any]) -> dict[str, Any]:
    rep = rig.env.user("A", "rep")
    v = _account(rig, account_id)["version"]
    res = rep.patch(f"/api/v1/accounts/{account_id}", json=body, headers=if_match(v))
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


def test_updated_only_when_synced_value_actually_changes(rig: Rig) -> None:
    """(1) 같은 값으로 저장하거나 대상 밖 필드만 바꾸면 이벤트 없음."""
    from tests.customer.test_accounts import code_value_id

    rep = rig.env.user("A", "rep")
    brn = unique_brn()
    account = create_account(
        rep, phone="02-1111-2222", jurisdiction="KR", registrationType="BRN", registrationNo=brn
    )
    _patch(
        rig,
        account["id"],
        {
            "name": account["name"],
            "phone": "02-1111-2222",
            "jurisdiction": "KR",
            "registrationType": "BRN",
            "registrationNo": brn,
        },
    )
    _patch(
        rig,
        account["id"],
        {"classificationCode": code_value_id(rig.env, "A", "ACCOUNT_CLASS", "SME")},
    )
    assert _types(rig, account["id"]) == ["crm.customer.created"]
    _patch(rig, account["id"], {"phone": "02-3333-4444"})
    last = _events(rig, account["id"])[-1]
    assert (last.event_type, last.payload["changedFields"]) == ("crm.customer.updated", ["phone"])


def test_address_add_modify_delete_each_emit_updated(rig: Rig) -> None:
    """(2) 주소 추가·수정·삭제 모두 CustomerUpdated(addresses). 같은 주소로 다시 저장하면 없음."""
    account = create_account(rig.env.user("A", "rep"))
    address = {"type": "BILLING", "line1": "가상로 1", "country": "KR", "isDefault": True}
    _patch(rig, account["id"], {"addresses": [address]})
    _patch(rig, account["id"], {"addresses": [address]})  # 같은 값
    _patch(rig, account["id"], {"addresses": [{**address, "line1": "가상로 2"}]})
    _patch(rig, account["id"], {"addresses": []})
    events = _events(rig, account["id"])
    assert [e.event_type for e in events] == ["crm.customer.created"] + ["crm.customer.updated"] * 3
    assert all(e.payload["changedFields"] == ["addresses"] for e in events[1:])
    assert [len(e.payload["customer"]["addresses"]) for e in events[1:]] == [1, 1, 0]
    assert events[2].payload["customer"]["addresses"][0]["line1"] == "가상로 2"


def test_crm_internal_changes_emit_nothing(rig: Rig) -> None:
    """(3) 담당자 생성·수정, 대표 담당자 지정, 소유자 이관, 분류 변경은 이벤트 없음."""
    from tests.customer.test_accounts import code_value_id

    rep, manager = rig.env.user("A", "rep"), rig.env.user("A", "manager")
    account = create_account(rep)
    contact = rep.post(
        "/api/v1/contacts", json={"accountId": account["id"], "name": unique_name("담당자")}
    ).json()
    c = rep.get(f"/api/v1/contacts/{contact['id']}").json()
    res = rep.patch(
        f"/api/v1/contacts/{contact['id']}",
        json={"name": unique_name("담당자")},
        headers=if_match(c["version"]),
    )
    assert res.status_code == 200, res.text
    _patch(rig, account["id"], {"primaryContactId": contact["id"]})
    _patch(
        rig,
        account["id"],
        {"classificationCode": code_value_id(rig.env, "A", "ACCOUNT_CLASS", "SME")},
    )
    v = _account(rig, account["id"])["version"]
    res = manager.post(
        f"/api/v1/accounts/{account['id']}/actions/transfer",
        json={"ownerUserId": str(rig.env.user("A", "rep2").user_id)},
        headers=if_match(v),
    )
    assert res.status_code == 200, res.text
    assert _types(rig, account["id"]) == ["crm.customer.created"]


def test_archive_emits_only_deactivated_and_reactivate_updated(rig: Rig) -> None:
    rep, admin = rig.env.user("A", "rep"), rig.env.user("A", "admin")
    account = create_account(rep)
    v = _account(rig, account["id"])["version"]
    res = rep.post(f"/api/v1/accounts/{account['id']}/actions/archive", headers=if_match(v))
    assert res.status_code == 200, res.text
    assert _types(rig, account["id"]) == ["crm.customer.created", "crm.customer.deactivated"]
    res = admin.post(
        f"/api/v1/accounts/{account['id']}/actions/reactivate",
        headers=if_match(res.json()["version"]),
    )
    assert res.status_code == 200, res.text
    assert _types(rig, account["id"]) == [
        "crm.customer.created",
        "crm.customer.deactivated",
        "crm.customer.updated",
    ]
