"""Contact 비활성화·재활성 (V1-BE-b, functional-requirements A5): 권한·사유·대표 담당자 해제·보관 고객·경합."""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import UUID

from chz_crm.modules.customer.application import contacts as contact_service
from chz_crm.modules.iam import public as iam
from tests.customer.conftest import Env, User, create_account, create_contact, if_match
from tests.customer.test_accounts import audit_actions

CONTACTS = "/api/v1/contacts"
ACCOUNTS = "/api/v1/accounts"


def _deactivate(user: User, contact: dict[str, Any], reason: str = "이직", version: int = 1) -> Any:
    return user.post(
        f"{CONTACTS}/{contact['id']}/actions/deactivate",
        json={"reason": reason},
        headers=if_match(version),
    )


def _reactivate(user: User, contact: dict[str, Any], reason: str = "복직", version: int = 2) -> Any:
    return user.post(
        f"{CONTACTS}/{contact['id']}/actions/reactivate",
        json={"reason": reason},
        headers=if_match(version),
    )


def _actions(body: dict[str, Any]) -> dict[str, tuple[bool, str | None]]:
    return {a["action"]: (a["enabled"], a["reasonCode"]) for a in body["availableActions"]}


def test_owner_deactivates_with_a_reason_and_manager_reactivates(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    contact = create_contact(rep, create_account(rep)["id"])
    res = _deactivate(rep, contact, "  이직했습니다  ")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "INACTIVE" and body["version"] == 2 and res.headers["ETag"] == '"2"'
    # 소유자는 비활성화만 할 수 있고(재활성은 영업 관리자), 수정도 막힌다
    assert _actions(body) == {
        "update": (False, "INVALID_STATE_TRANSITION"),
        "deactivate": (False, "INVALID_STATE_TRANSITION"),
        # V4-BE-b: 비활성 담당자에는 새 연결 불가
        "log-activity": (False, "CONTACT_NOT_IN_ACCOUNT"),
    }
    audit = dict(audit_actions(env, "A", contact["id"]))
    assert audit["contact.deactivate"]["context"]["reason"] == "이직했습니다"
    assert audit["contact.deactivate"]["changes"]["status"] == ["ACTIVE", "INACTIVE"]

    assert _reactivate(rep, contact).status_code == 403
    back = _reactivate(manager, contact, "복직 확인")
    assert back.status_code == 200, back.text
    assert back.json()["status"] == "ACTIVE" and back.json()["version"] == 3
    assert _actions(back.json()) == {
        "update": (True, None),
        "transfer": (True, None),
        "deactivate": (True, None),
        "reactivate": (False, "INVALID_STATE_TRANSITION"),
        "log-activity": (True, None),
    }
    audit = dict(audit_actions(env, "A", contact["id"]))
    assert audit["contact.reactivate"]["context"]["reason"] == "복직 확인"


def test_reason_is_required(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    contact = create_contact(rep, create_account(rep)["id"])
    for reason in ("", "   "):
        res = _deactivate(rep, contact, reason)
        assert res.status_code == 422, res.text
        assert res.json()["errors"][0]["field"] == "reason"
        assert res.json()["errors"][0]["code"] == "REASON_REQUIRED"
    missing = rep.post(
        f"{CONTACTS}/{contact['id']}/actions/deactivate", json={}, headers=if_match(1)
    )
    assert missing.status_code == 422 and missing.json()["errors"][0]["code"] == "REASON_REQUIRED"
    assert rep.get(f"{CONTACTS}/{contact['id']}").json()["status"] == "ACTIVE"

    assert _deactivate(rep, contact).status_code == 200
    blank = _reactivate(manager, contact, " ")
    assert blank.status_code == 422 and blank.json()["errors"][0]["code"] == "REASON_REQUIRED"
    assert manager.get(f"{CONTACTS}/{contact['id']}").json()["status"] == "INACTIVE"


def test_permissions_follow_the_a5_rule(env: Env) -> None:
    """비활성화: 본인 소유 영업 담당자 또는 영업 관리자. 남의 담당자는 404, 운영 관리자·연동 운영자는 403."""
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    manager, admin, integration = (env.user("A", k) for k in ("manager", "admin", "integration"))
    account = create_account(rep)
    mine = create_contact(rep, account["id"])
    assert _deactivate(rep2, mine).status_code == 404  # 남의 담당자는 요약으로만 보인다
    assert _deactivate(admin, mine).status_code == 403
    assert _deactivate(integration, mine).status_code == 403
    assert _deactivate(manager, mine).status_code == 200  # 영업 관리자는 같은 기업 전체
    # 다른 기업은 존재도 드러내지 않는다
    other = env.user("B", "manager")
    assert _reactivate(other, mine).status_code == 404
    # 재활성은 영업 관리자만 — 소유자 본인도 불가
    assert _reactivate(rep, mine).status_code == 403
    assert _reactivate(admin, mine).status_code == 403
    assert _reactivate(manager, mine).status_code == 200


def test_repeating_a_transition_is_a_state_conflict(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    contact = create_contact(rep, create_account(rep)["id"])
    assert _deactivate(rep, contact).status_code == 200
    again = _deactivate(rep, contact, version=2)
    assert again.status_code == 409 and again.json()["code"] == "INVALID_STATE_TRANSITION"
    stale = _deactivate(rep, contact, version=1)
    assert stale.status_code == 412
    active = create_contact(rep, create_account(rep)["id"])
    nothing = _reactivate(manager, active, version=1)
    assert nothing.status_code == 409 and nothing.json()["code"] == "INVALID_STATE_TRANSITION"


def test_inactive_contact_cannot_be_edited_but_can_be_viewed(env: Env) -> None:
    rep = env.user("A", "rep")
    contact = create_contact(rep, create_account(rep)["id"])
    assert _deactivate(rep, contact).status_code == 200
    res = rep.patch(f"{CONTACTS}/{contact['id']}", json={"name": "x"}, headers=if_match(2))
    assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION"
    detail = rep.get(f"{CONTACTS}/{contact['id']}")
    assert detail.status_code == 200 and detail.json()["status"] == "INACTIVE"


def test_deactivating_the_primary_contact_clears_the_designation_in_one_transaction(
    env: Env,
) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    account = create_account(rep)
    primary = create_contact(rep, account["id"])
    other = create_contact(rep, account["id"])
    url = f"{ACCOUNTS}/{account['id']}"
    assert (
        rep.patch(url, json={"primaryContactId": primary["id"]}, headers=if_match(1)).status_code
        == 200
    )
    # 대표가 아닌 담당자를 비활성화해도 고객은 그대로(버전 유지)
    assert _deactivate(rep, other).status_code == 200
    detail = rep.get(url).json()
    assert detail["primaryContact"]["id"] == primary["id"] and detail["version"] == 2

    res = _deactivate(rep, primary, "퇴사")
    assert res.status_code == 200, res.text
    after = rep.get(url).json()
    assert after["primaryContact"] is None and after["version"] == 3
    audit = audit_actions(env, "A", account["id"])
    cleared = [c for a, c in audit if a == "account.update" and c["context"].get("reason")]
    assert len(cleared) == 1
    assert cleared[0]["context"]["reason"] == "퇴사"
    assert cleared[0]["context"]["cause"] == "contact.deactivate"
    assert cleared[0]["context"]["contactId"] == primary["id"]
    assert cleared[0]["changes"]["primary_contact_id"] == [primary["id"], None]

    # 재활성해도 해제된 대표 지정은 되살아나지 않는다 — 다시 지정하면 된다
    assert _reactivate(manager, primary).status_code == 200
    assert rep.get(url).json()["primaryContact"] is None
    assert (
        rep.patch(url, json={"primaryContactId": primary["id"]}, headers=if_match(3)).status_code
        == 200
    )


def test_inactive_contact_cannot_be_designated_primary(env: Env) -> None:
    rep = env.user("A", "rep")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])
    assert _deactivate(rep, contact).status_code == 200
    res = rep.patch(
        f"{ACCOUNTS}/{account['id']}", json={"primaryContactId": contact["id"]}, headers=if_match(1)
    )
    assert res.status_code == 409 and res.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"


def test_archived_account_blocks_both_transitions(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    account = create_account(rep)
    active, inactive = (create_contact(rep, account["id"]) for _ in range(2))
    assert _deactivate(rep, inactive).status_code == 200
    assert (
        rep.post(f"{ACCOUNTS}/{account['id']}/actions/archive", headers=if_match(1)).status_code
        == 200
    )
    res = _deactivate(rep, active)
    assert res.status_code == 409 and res.json()["code"] == "ACCOUNT_ARCHIVED"
    res = _reactivate(manager, inactive)
    assert res.status_code == 409 and res.json()["code"] == "ACCOUNT_ARCHIVED"
    for user, body in ((rep, active), (manager, inactive)):
        detail = user.get(f"{CONTACTS}/{body['id']}").json()
        assert all(not enabled for enabled, _ in _actions(detail).values())
        assert {r for _, r in _actions(detail).values()} == {"ACCOUNT_ARCHIVED"}


def test_available_actions_follow_permission(env: Env) -> None:
    rep, manager, admin = env.user("A", "rep"), env.user("A", "manager"), env.user("A", "admin")
    contact = create_contact(rep, create_account(rep)["id"])
    path = f"{CONTACTS}/{contact['id']}"
    assert set(_actions(rep.get(path).json())) == {"update", "deactivate", "log-activity"}
    assert set(_actions(manager.get(path).json())) == {
        "update",
        "transfer",
        "deactivate",
        "reactivate",
        "log-activity",
    }
    # 운영 관리자는 수정은 되지만(contact.update) 비활성화·재활성 권한은 없다
    assert set(_actions(admin.get(path).json())) == {"update"}
    assert _actions(manager.get(path).json())["reactivate"] == (False, "INVALID_STATE_TRANSITION")


def test_deactivation_waits_for_a_concurrent_primary_designation(env: Env) -> None:
    """대표 지정·변경(account FOR UPDATE)과 비활성화는 같은 잠금으로 직렬화된다 — 비활성 담당자가 대표로 남지 않는다.

    비활성화가 먼저 잡은 동안 대표 지정 요청은 기다렸다가, 커밋 뒤 담당자가 INACTIVE임을 읽고 409로 거부된다."""
    rep = env.user("A", "rep")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])
    contact_id = UUID(contact["id"])
    locked, release = threading.Event(), threading.Event()
    roles = (iam.RoleCode.SALES_REP,)
    auth = iam.Authorization(
        company_id=rep.company_id,
        user_id=rep.user_id,
        roles=frozenset(r.value for r in roles),
        grants=iam.grants_of_roles(roles),
    )

    def deactivate_and_wait(s: Any) -> None:
        target = contact_service.load_for_deactivate(s, auth, contact_id)
        contact_service.deactivate_contact(s, target, "경합 확인")
        locked.set()
        assert release.wait(timeout=30)

    designator = env.relogin(rep)
    with ThreadPoolExecutor(max_workers=2) as pool:
        deactivating = pool.submit(lambda: env.run_as(rep.tenant, deactivate_and_wait))
        assert locked.wait(timeout=30)
        designating = pool.submit(
            lambda: designator.patch(
                f"{ACCOUNTS}/{account['id']}",
                json={"primaryContactId": contact["id"]},
                headers=if_match(1),
            )
        )
        time.sleep(1.0)
        assert not designating.done(), (
            "대표 지정은 비활성화 트랜잭션의 account 잠금을 기다려야 한다"
        )
        release.set()
        deactivating.result(timeout=30)
        res = designating.result(timeout=30)
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"
    assert rep.get(f"{ACCOUNTS}/{account['id']}").json()["primaryContact"] is None
