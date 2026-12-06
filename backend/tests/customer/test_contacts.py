"""Contact API (C-01): 소속 고정·자체 소유권·요약 필드·같은 이메일 후보·보관 고객과의 동시성."""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import UUID

from chz_crm.composition import build_hook_registry
from chz_crm.modules.customer import public as customer
from chz_crm.modules.customer.application import accounts as account_service
from chz_crm.shared.model import new_id
from tests.conftest import T0
from tests.customer.audit_scenarios import ROLES
from tests.customer.conftest import Env, User, create_account, create_contact, if_match
from tests.customer.test_accounts import audit_actions

CONTACTS = "/api/v1/contacts"
ACCOUNTS = "/api/v1/accounts"


def test_create_and_detail(env: Env) -> None:
    rep = env.user("A", "rep")
    acc = create_account(rep)
    res = rep.post(
        CONTACTS,
        json={
            "accountId": acc["id"],
            "name": " 박서연 ",
            "businessEmail": "Seoyeon.Park@Virtual.Example",
            "businessPhone": "010-0000-0000",
            "jobTitle": "과장",
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert res.headers["Location"] == f"{CONTACTS}/{body['id']}" and res.headers["ETag"] == '"1"'
    assert body["name"] == "박서연" and body["status"] == "ACTIVE"
    assert body["account"] == {
        "id": acc["id"],
        "name": acc["name"],
        "accountNumber": acc["accountNumber"],
    }
    assert body["relatedCounts"] == {"activities": 0}  # V4: 활동 모듈이 채운다
    assert {a["action"] for a in body["availableActions"]} == {
        "update",
        "deactivate",
        "log-activity",
    }
    detail = rep.get(f"{CONTACTS}/{body['id']}")
    assert detail.status_code == 200 and detail.headers["ETag"] == '"1"'
    bad = rep.post(CONTACTS, json={"accountId": acc["id"], "name": "x", "businessEmail": "nope"})
    assert bad.status_code == 422 and bad.json()["errors"][0]["field"] == "businessEmail"
    assert [a for a, _ in audit_actions(env, "A", body["id"])] == ["contact.create"]


def test_account_cannot_be_changed_after_creation(env: Env) -> None:
    rep = env.user("A", "rep")
    acc, other = create_account(rep), create_account(rep)
    contact = create_contact(rep, acc["id"])
    res = rep.patch(
        f"{CONTACTS}/{contact['id']}", json={"accountId": other["id"]}, headers=if_match(1)
    )
    assert res.status_code == 422, res.text
    assert res.json()["errors"][0] == {
        "field": "accountId",
        "code": "UNKNOWN_FIELD",
        "message": "알 수 없는 항목입니다.",
    }
    ok = rep.patch(f"{CONTACTS}/{contact['id']}", json={"jobTitle": "부장"}, headers=if_match(1))
    assert ok.status_code == 200 and ok.json()["account"]["id"] == acc["id"]
    assert ok.json()["version"] == 2


def test_contact_ownership_is_its_own(env: Env) -> None:
    """다른 담당자의 공유 고객에 내 담당자를 둘 수 있고, 남의 담당자는 요약만 보이며 편집은 404."""
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    shared_account = create_account(rep2)  # rep에게는 요약 수준(활성 공유 고객)
    mine = create_contact(rep, shared_account["id"])
    assert mine["owner"]["id"] == str(rep.user_id)
    theirs = create_contact(
        rep2, shared_account["id"], jobTitle="비공개 직책", businessEmail="t@v.example"
    )
    summary = rep.get(f"{CONTACTS}/{theirs['id']}")
    assert summary.status_code == 200
    assert set(summary.json()) == {"accessLevel", "id", "name", "businessEmail", "businessPhone"}
    assert "비공개 직책" not in summary.text and "ETag" not in summary.headers
    edit = rep.patch(f"{CONTACTS}/{theirs['id']}", json={"name": "x"}, headers=if_match(1))
    assert edit.status_code == 404
    # 소유자 지정: 영업 담당자는 본인만
    other_owner = rep.post(
        CONTACTS,
        json={"accountId": shared_account["id"], "name": "x", "ownerUserId": str(rep2.user_id)},
    )
    assert other_owner.status_code == 403


def test_related_count_matches_the_account_filter(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    acc = create_account(rep)
    for _ in range(2):
        create_contact(rep, acc["id"])
    create_contact(rep2, acc["id"])
    listed = rep.get(CONTACTS, accountId=acc["id"]).json()
    detail = rep.get(f"{ACCOUNTS}/{acc['id']}").json()
    assert listed["total"] == detail["relatedCounts"]["contacts"] == 3
    levels = sorted(i["accessLevel"] for i in listed["items"])
    assert levels == ["FULL", "FULL", "SUMMARY"]


def test_same_email_in_the_same_account_is_a_candidate_but_allowed(env: Env) -> None:
    rep = env.user("A", "rep")
    acc, other = create_account(rep), create_account(rep)
    first = create_contact(rep, acc["id"], businessEmail="shared@virtual.example")
    create_contact(rep, other["id"], businessEmail="shared@virtual.example")
    check = rep.get(
        f"{CONTACTS}/duplicate-candidates",
        accountId=acc["id"],
        businessEmail=" SHARED@virtual.example",
    )
    assert check.status_code == 200, check.text
    assert check.json() == {
        "candidates": [
            {"id": first["id"], "name": first["name"], "businessEmail": "shared@virtual.example"}
        ]
    }
    second = create_contact(rep, acc["id"], businessEmail="shared@virtual.example")
    assert second["id"] != first["id"]


def test_transfer_by_manager_only(env: Env) -> None:
    rep, rep2, manager = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    contact = create_contact(rep, create_account(rep)["id"])
    url = f"{CONTACTS}/{contact['id']}/actions/transfer"
    body = {"ownerUserId": str(rep2.user_id)}
    assert rep.post(url, json=body, headers=if_match(1)).status_code == 403
    res = manager.post(url, json=body, headers=if_match(1))
    assert res.status_code == 200, res.text
    assert res.json()["owner"]["id"] == str(rep2.user_id)
    assert [a for a, _ in audit_actions(env, "A", contact["id"])][-1] == "contact.transfer"


def test_contacts_of_archived_account_cannot_be_edited(env: Env) -> None:
    rep = env.user("A", "rep")
    acc = create_account(rep)
    contact = create_contact(rep, acc["id"])
    assert (
        rep.post(f"{ACCOUNTS}/{acc['id']}/actions/archive", headers=if_match(1)).status_code == 200
    )
    res = rep.patch(f"{CONTACTS}/{contact['id']}", json={"name": "x"}, headers=if_match(1))
    assert res.status_code == 409 and res.json()["code"] == "ACCOUNT_ARCHIVED"
    detail = rep.get(f"{CONTACTS}/{contact['id']}").json()
    assert detail["availableActions"] == [
        {"action": "update", "enabled": False, "reasonCode": "ACCOUNT_ARCHIVED"},
        {"action": "deactivate", "enabled": False, "reasonCode": "ACCOUNT_ARCHIVED"},
        {"action": "log-activity", "enabled": False, "reasonCode": "ACCOUNT_ARCHIVED"},
    ]


# ---------------------------------------------------------------- 보관 ↔ 담당자 추가 동시성 (rules §3.2)


def _auth(owner: User) -> Any:
    from chz_crm.modules.iam import public as iam

    roles = tuple(r for r in ROLES)
    return iam.Authorization(
        company_id=owner.company_id,
        user_id=owner.user_id,
        roles=frozenset(r.value for r in roles),
        grants=iam.grants_of_roles(roles),
    )


def test_archive_and_add_contact_race(env: Env) -> None:
    """보관(account FOR UPDATE)이 먼저 잡으면 담당자 추가(account FOR SHARE)는 기다렸다가 보관 상태를 읽고 409."""
    rep = env.user("A", "rep")
    acc = create_account(rep)
    account_id = UUID(acc["id"])
    hooks = build_hook_registry()
    locked, release = threading.Event(), threading.Event()
    auth = _auth(rep)

    def archive_and_wait(s: Any) -> None:
        account = account_service.load_for_command(s, auth, account_id, "account.archive")
        account_service.archive_account(s, hooks, auth, account, T0)
        locked.set()
        assert release.wait(timeout=30)

    adder = env.relogin(rep)
    with ThreadPoolExecutor(max_workers=2) as pool:
        archiving = pool.submit(lambda: env.run_as(rep.tenant, archive_and_wait))
        assert locked.wait(timeout=30)
        adding = pool.submit(
            lambda: adder.post(CONTACTS, json={"accountId": acc["id"], "name": "경합 담당자"})
        )
        time.sleep(1.0)
        assert not adding.done(), "담당자 추가는 보관 트랜잭션의 account 잠금을 기다려야 한다"
        release.set()
        archiving.result(timeout=30)
        res = adding.result(timeout=30)
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "ACCOUNT_ARCHIVED"
    assert rep.get(CONTACTS, accountId=acc["id"]).json()["total"] == 0


def test_add_contact_first_then_archive_waits(env: Env) -> None:
    """담당자 추가(FOR SHARE)가 먼저면 보관(FOR UPDATE)은 그 커밋을 기다린다 — 연결된 담당자가 남는다."""
    rep = env.user("A", "rep")
    acc = create_account(rep)
    account_id = UUID(acc["id"])
    linked, release = threading.Event(), threading.Event()
    auth = _auth(rep)

    def add_and_wait(s: Any) -> None:
        customer.lock_linkable_account(s, account_id)
        linked.set()
        assert release.wait(timeout=30)

    archiver = env.relogin(rep)
    with ThreadPoolExecutor(max_workers=2) as pool:
        linking = pool.submit(lambda: env.run_as(rep.tenant, add_and_wait))
        assert linked.wait(timeout=30)
        archiving = pool.submit(
            lambda: archiver.post(f"{ACCOUNTS}/{acc['id']}/actions/archive", headers=if_match(1))
        )
        time.sleep(1.0)
        assert not archiving.done(), "보관은 공유 잠금이 풀리기를 기다려야 한다"
        release.set()
        linking.result(timeout=30)
        res = archiving.result(timeout=30)
    assert res.status_code == 200, res.text
    assert auth.user_id == rep.user_id


def test_lock_linkable_account_rejects_archived_and_missing(env: Env) -> None:
    rep = env.user("A", "rep")
    acc = create_account(rep)
    ref = env.run_as(rep.tenant, lambda s: customer.lock_linkable_account(s, UUID(acc["id"])))
    assert ref.account_number == acc["accountNumber"] and ref.status == "ACTIVE"
    assert (
        rep.post(f"{ACCOUNTS}/{acc['id']}/actions/archive", headers=if_match(1)).status_code == 200
    )
    from chz_crm.shared.errors import ApiError

    for target in (UUID(acc["id"]), new_id()):
        try:
            env.run_as(rep.tenant, lambda s, t=target: customer.lock_linkable_account(s, t))
        except ApiError as exc:
            assert exc.code == ("ACCOUNT_ARCHIVED" if target == UUID(acc["id"]) else "NOT_FOUND")
        else:  # pragma: no cover
            raise AssertionError("거부되어야 한다")
