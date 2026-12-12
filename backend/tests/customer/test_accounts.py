"""Account API (C-01): 생성·조회·수정·주소·주요 담당자·보관·재활성화·이관·분류·2개 기업 격리."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select

from chz_crm.composition import build_hook_registry
from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.shared.audit import AuditLog
from chz_crm.shared.hooks import HookRegistry, HookRejection
from chz_crm.shared.model import new_id
from tests.customer.conftest import (
    Env,
    build_env,
    create_account,
    create_contact,
    if_match,
    unique_name,
)

ACCOUNTS = "/api/v1/accounts"


def audit_actions(env: Env, company: str, entity_id: str) -> list[tuple[str, dict[str, Any]]]:
    admin = env.user(company, "admin")

    def fn(s: Any) -> list[tuple[str, dict[str, Any]]]:
        rows = s.scalars(
            select(AuditLog)
            .where(AuditLog.entity_id == UUID(entity_id))
            .order_by(AuditLog.occurred_at, AuditLog.id)
        ).all()
        return [(r.action, {"changes": r.changes, "context": r.context}) for r in rows]

    result: list[tuple[str, dict[str, Any]]] = env.run_as(admin.tenant, fn)
    return result


def code_value_id(env: Env, company: str, code_set: str, code: str) -> str:
    admin = env.user(company, "admin")

    def fn(s: Any) -> UUID:
        value: UUID = s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == code_set, CodeValue.code == code)
        )
        return value

    return str(env.run_as(admin.tenant, fn))


# ---------------------------------------------------------------- 생성·조회


def test_create_returns_full_detail_with_location_etag_number_and_audit(env: Env) -> None:
    rep = env.user("A", "rep")
    res = rep.post(
        ACCOUNTS,
        json={
            "name": "  세림전자  ",
            "jurisdiction": "KR",
            "registrationType": "BRN",
            "registrationNo": f"{str(new_id().int)[-3:]}-11-22222",
            "websiteDomain": "https://www.serim-virtual.example/about",
            "phone": "02-555-0101",
            "addresses": [
                {"type": "BILLING", "line1": "가상로 1", "country": "KR", "isDefault": True}
            ],
        },
        headers={"Idempotency-Key": f"create-{new_id()}"},
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert res.headers["Location"] == f"{ACCOUNTS}/{body['id']}"
    assert res.headers["ETag"] == '"1"'
    assert body["accessLevel"] == "FULL"
    assert body["name"] == "세림전자"
    assert body["accountNumber"].startswith("C-")
    assert body["status"] == "ACTIVE" and body["archivedAt"] is None
    assert body["owner"]["id"] == str(rep.user_id) and body["owner"]["name"]
    assert body["websiteDomain"] == "serim-virtual.example"
    assert body["registrationNoNormalized"].isdigit()
    assert [a["type"] for a in body["addresses"]] == ["BILLING"]
    assert body["primaryContact"] is None
    assert body["relatedCounts"] == {
        "contacts": 0,
        "openOpportunities": 0,  # V3: 열린 기회 건수(조회자 범위)
        "quotations": 0,  # V6: 견적 건수(조회자 범위)
        "activities": 0,  # V4: 활동 건수(조회자 범위)
        "openTasks": 0,
    }
    actions = {a["action"]: a for a in body["availableActions"]}
    # 재활성화·이관 권한 없음. log-activity·add-task는 V4-BE-b
    assert set(actions) == {"update", "archive", "add-contact", "log-activity", "add-task"}
    assert [a for a, _ in audit_actions(env, "A", body["id"])] == ["account.create"]


def test_rep_can_only_create_own_accounts(env: Env) -> None:
    rep, rep2, manager = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    res = rep.post(ACCOUNTS, json={"name": unique_name(), "ownerUserId": str(rep2.user_id)})
    assert res.status_code == 403, res.text
    ok = manager.post(ACCOUNTS, json={"name": unique_name(), "ownerUserId": str(rep2.user_id)})
    assert ok.status_code == 201, ok.text
    assert ok.json()["owner"]["id"] == str(rep2.user_id)


def test_owner_must_be_an_active_member_of_the_company(env: Env) -> None:
    manager = env.user("A", "manager")
    other_company = env.user("B", "rep")
    for owner in (other_company.user_id, new_id()):
        res = manager.post(ACCOUNTS, json={"name": unique_name(), "ownerUserId": str(owner)})
        assert res.status_code == 409, res.text
        assert res.json()["code"] == "INACTIVE_ASSIGNEE"


def test_summary_detail_has_only_shared_fields_and_no_etag(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    other = create_account(rep2, phone="02-777-0000", websiteDomain="hidden-virtual.example")
    res = rep.get(f"{ACCOUNTS}/{other['id']}")
    assert res.status_code == 200, res.text
    shared = {k: other[k] for k in ("id", "accountNumber", "name", "status")}
    assert res.json() == {"accessLevel": "SUMMARY", **shared}
    assert "ETag" not in res.headers
    # 숨길 값 자체로 확인한다. 숫자 조각("777")은 무작위 id(UUIDv7)·이름 hex에도 나와 약 1% 실패했다
    for hidden in (other["phone"], other["websiteDomain"]):
        assert hidden not in res.text


def test_archived_account_of_another_rep_is_the_same_404_as_missing(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    other = create_account(rep2)
    archived = rep2.post(f"{ACCOUNTS}/{other['id']}/actions/archive", headers=if_match(1))
    assert archived.status_code == 200, archived.text
    hidden = rep.get(f"{ACCOUNTS}/{other['id']}")
    missing = rep.get(f"{ACCOUNTS}/{new_id()}")
    assert hidden.status_code == missing.status_code == 404
    strip = lambda b: {k: v for k, v in b.items() if k != "traceId"}  # noqa: E731
    assert strip(hidden.json()) == strip(missing.json())
    # 소유자·관리 권한자는 본다
    assert rep2.get(f"{ACCOUNTS}/{other['id']}").json()["status"] == "ARCHIVED"
    assert env.user("A", "manager").get(f"{ACCOUNTS}/{other['id']}").status_code == 200
    # 연동 운영자(요약만)에게도 보관 고객은 보이지 않는다
    assert env.user("A", "integration").get(f"{ACCOUNTS}/{other['id']}").status_code == 404


def test_list_search_filter_sort(env: Env) -> None:
    rep = env.user("A", "rep")
    tag = new_id().hex[-8:]
    a = create_account(rep, name=f"검색대상 {tag} 나")
    b = create_account(rep, name=f"검색대상 {tag} 가", websiteDomain=f"s{tag}.example")
    res = rep.get(ACCOUNTS, q=tag, sort="name")
    assert res.status_code == 200, res.text
    assert [i["id"] for i in res.json()["items"]] == [b["id"], a["id"]]
    assert res.json()["total"] == 2
    # 도메인 검색 · 상태 필터 · 와일드카드 문자 이스케이프
    assert rep.get(ACCOUNTS, q=f"s{tag}.example").json()["total"] == 1
    assert rep.get(ACCOUNTS, q="%").json()["total"] == 0
    assert rep.get(ACCOUNTS, q=tag, status="ARCHIVED").json()["total"] == 0
    item = res.json()["items"][0]
    assert item["version"] == 1 and item["accessLevel"] == "FULL"
    assert "addresses" not in item and "availableActions" not in item
    bad = rep.get(ACCOUNTS, unknown="x")
    assert bad.status_code == 400 and bad.json()["code"] == "INVALID_FILTER"


# ---------------------------------------------------------------- 수정·주소·주요 담당자


def test_patch_requires_if_match_and_bumps_version(env: Env) -> None:
    rep = env.user("A", "rep")
    acc = create_account(rep)
    url = f"{ACCOUNTS}/{acc['id']}"
    assert rep.patch(url, json={"name": "새 이름"}).status_code == 428
    stale = rep.patch(url, json={"name": "새 이름"}, headers=if_match(9))
    assert stale.status_code == 412 and stale.json()["currentVersion"] == 1
    ok = rep.patch(url, json={"name": "새 이름", "phone": None}, headers=if_match(1))
    assert ok.status_code == 200, ok.text
    assert ok.json()["version"] == 2 and ok.headers["ETag"] == '"2"'
    blank = rep.patch(url, json={"name": "   "}, headers=if_match(2))
    assert blank.status_code == 422 and blank.json()["errors"][0]["field"] == "name"
    unknown = rep.patch(url, json={"status": "ARCHIVED"}, headers=if_match(2))
    assert unknown.status_code == 422 and unknown.json()["errors"][0]["code"] == "UNKNOWN_FIELD"
    actions = [a for a, _ in audit_actions(env, "A", acc["id"])]
    assert actions == ["account.create", "account.update"]


def test_address_change_bumps_account_version(env: Env) -> None:
    rep = env.user("A", "rep")
    acc = create_account(rep)
    url = f"{ACCOUNTS}/{acc['id']}"
    addresses = [
        {"type": "BILLING", "line1": "가상로 1", "country": "KR", "isDefault": True},
        {"type": "SHIPPING", "line1": "가상로 2", "city": "서울", "country": "KR"},
    ]
    res = rep.patch(url, json={"addresses": addresses}, headers=if_match(1))
    assert res.status_code == 200, res.text
    assert res.json()["version"] == 2
    assert len(res.json()["addresses"]) == 2
    # 같은 내용이면 바뀌지 않는다
    same = rep.patch(url, json={"addresses": addresses}, headers=if_match(2))
    assert same.json()["version"] == 2
    # 기본 주소 교체
    changed = [{**addresses[0], "line1": "가상로 9"}, addresses[1]]
    res = rep.patch(url, json={"addresses": changed}, headers=if_match(2))
    assert res.json()["version"] == 3
    assert {a["line1"] for a in res.json()["addresses"]} == {"가상로 9", "가상로 2"}
    two_defaults = [addresses[0], {**addresses[0], "line1": "x"}]
    bad = rep.patch(url, json={"addresses": two_defaults}, headers=if_match(3))
    assert bad.status_code == 422
    assert bad.json()["errors"][0]["field"] == "addresses[1].isDefault"
    cleared = rep.patch(url, json={"addresses": []}, headers=if_match(3))
    assert cleared.json()["addresses"] == [] and cleared.json()["version"] == 4


def test_primary_contact_must_belong_to_the_account(env: Env) -> None:
    rep = env.user("A", "rep")
    acc = create_account(rep)
    other = create_account(rep)
    mine = create_contact(rep, acc["id"])
    foreign = create_contact(rep, other["id"])
    url = f"{ACCOUNTS}/{acc['id']}"
    bad = rep.patch(url, json={"primaryContactId": foreign["id"]}, headers=if_match(1))
    assert bad.status_code == 409 and bad.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"
    assert bad.json()["nextAction"] == "CHOOSE_CONTACT"
    ok = rep.patch(url, json={"primaryContactId": mine["id"]}, headers=if_match(1))
    assert ok.status_code == 200, ok.text
    assert ok.json()["primaryContact"] == {"id": mine["id"], "name": mine["name"]}
    assert ok.json()["relatedCounts"]["contacts"] == 1
    cleared = rep.patch(url, json={"primaryContactId": None}, headers=if_match(2))
    assert cleared.json()["primaryContact"] is None


def test_classification_must_be_an_active_account_class_code(env: Env) -> None:
    rep = env.user("A", "rep")
    sme = code_value_id(env, "A", "ACCOUNT_CLASS", "SME")
    acc = create_account(rep, classificationCode=sme)
    assert acc["classification"] == {"id": sme, "code": "SME", "label": "중소기업"}
    wrong_set = code_value_id(env, "A", "LOSS_REASON", "PRICE")
    other_company = code_value_id(env, "B", "ACCOUNT_CLASS", "SME")
    for value in (wrong_set, other_company, str(new_id())):
        res = rep.post(ACCOUNTS, json={"name": unique_name(), "classificationCode": value})
        assert res.status_code == 422, res.text
        assert res.json()["errors"][0] == {
            "field": "classificationCode",
            "code": "INVALID_CHOICE",
            "message": "선택할 수 없는 고객 분류입니다.",
        }
    filtered = rep.get(ACCOUNTS, classificationCode=sme, pageSize="200").json()
    assert acc["id"] in {i["id"] for i in filtered["items"]}


def test_used_account_class_cannot_be_deleted(env: Env) -> None:
    """F-08 선택 훅 CODE_USAGE_GUARD: Account가 쓰는 분류 코드는 삭제 거부(비활성화만)."""
    rep, admin = env.user("A", "rep"), env.user("A", "admin")
    public_code = code_value_id(env, "A", "ACCOUNT_CLASS", "PUBLIC")
    create_account(rep, classificationCode=public_code)
    hooks = build_hook_registry()
    assert "customer" in hooks.providers(iam.CODE_USAGE_GUARD)
    with pytest.raises(iam.ReferenceDataError) as exc:
        env.run_as(
            admin.tenant,
            lambda s: iam.delete_code_value(s, hooks, code_value_id=UUID(public_code)),
        )
    assert exc.value.code == iam.CODE_IN_USE
    # 쓰이지 않는 분류(다른 기업 B의 PUBLIC)는 지울 수 있다
    b_public = code_value_id(env, "B", "ACCOUNT_CLASS", "PUBLIC")
    env.run_as(
        env.user("B", "admin").tenant,
        lambda s: iam.delete_code_value(s, hooks, code_value_id=UUID(b_public)),
    )


# ---------------------------------------------------------------- 보관·재활성화·이관


def test_archive_blocks_edits_and_new_contacts_and_admin_reactivates(env: Env) -> None:
    rep, admin = env.user("A", "rep"), env.user("A", "admin")
    acc = create_account(rep)
    url = f"{ACCOUNTS}/{acc['id']}"
    res = rep.post(f"{url}/actions/archive", headers=if_match(1))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "ARCHIVED" and body["archivedAt"] and body["version"] == 2
    actions = {a["action"]: a for a in body["availableActions"]}
    assert actions["update"] == {
        "action": "update",
        "enabled": False,
        "reasonCode": "ACCOUNT_ARCHIVED",
    }
    again = rep.post(f"{url}/actions/archive", headers=if_match(2))
    assert again.status_code == 409 and again.json()["code"] == "INVALID_STATE_TRANSITION"
    edit = rep.patch(url, json={"name": "x"}, headers=if_match(2))
    assert edit.status_code == 409 and edit.json()["code"] == "ACCOUNT_ARCHIVED"
    contact = rep.post("/api/v1/contacts", json={"accountId": acc["id"], "name": "새 담당자"})
    assert contact.status_code == 409 and contact.json()["code"] == "ACCOUNT_ARCHIVED"
    assert rep.post(f"{url}/actions/reactivate", headers=if_match(2)).status_code == 403
    back = admin.post(f"{url}/actions/reactivate", headers=if_match(2))
    assert back.status_code == 200, back.text
    assert back.json()["status"] == "ACTIVE" and back.json()["archivedAt"] is None
    again = admin.post(f"{url}/actions/reactivate", headers=if_match(3))
    assert again.status_code == 409 and again.json()["code"] == "INVALID_STATE_TRANSITION"
    history = audit_actions(env, "A", acc["id"])
    assert [a for a, _ in history] == ["account.create", "account.archive", "account.reactivate"]
    assert history[1][1]["changes"]["status"] == ["ACTIVE", "ARCHIVED"]


class _OpenWorkGuard:
    def check(
        self, session: Any, *, account_id: UUID, authorization: iam.Authorization
    ) -> HookRejection | None:
        return HookRejection(
            code="ACCOUNT_HAS_OPEN_WORK",
            message="열린 기회",
            related=({"type": "opportunity", "id": str(account_id), "label": "O-2026-000001"},),
        )


def test_archive_guard_rejects_with_related_work(test_db_url: Any) -> None:
    """하류 가드(기회·견적 Task가 등록)가 거부하면 409 ACCOUNT_HAS_OPEN_WORK + related[]."""
    from tests.rbac import conftest as rbac_conftest

    original = rbac_conftest.build_hook_registry

    def with_guard() -> HookRegistry:
        registry = original()
        # 실제 sales·quotation 가드는 이미 등록됨 — 테스트 대역은 다른 제공자 이름으로 등록한다
        registry.register(customer.ACCOUNT_ARCHIVE_GUARD, _OpenWorkGuard(), provider="test")
        return registry

    rbac_conftest.build_hook_registry = with_guard  # type: ignore[assignment]
    try:
        env = build_env(test_db_url)
    finally:
        rbac_conftest.build_hook_registry = original  # type: ignore[assignment]
    try:
        rep = env.user("A", "rep")
        acc = create_account(rep)
        res = rep.post(f"{ACCOUNTS}/{acc['id']}/actions/archive", headers=if_match(1))
        assert res.status_code == 409, res.text
        body = res.json()
        assert body["code"] == "ACCOUNT_HAS_OPEN_WORK"
        assert body["nextAction"] == "RESOLVE_OPEN_WORK"
        assert body["related"] == [
            {"type": "opportunity", "id": acc["id"], "label": "O-2026-000001"}
        ]
        assert rep.get(f"{ACCOUNTS}/{acc['id']}").json()["status"] == "ACTIVE"
    finally:
        env.database.dispose()
        env.owner_engine.dispose()


def test_transfer_by_manager(env: Env) -> None:
    rep, rep2, manager = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    acc = create_account(rep)
    url = f"{ACCOUNTS}/{acc['id']}/actions/transfer"
    body = {"ownerUserId": str(rep2.user_id)}
    assert rep.post(url, json=body, headers=if_match(1)).status_code == 403
    res = manager.post(url, json=body, headers=if_match(1))
    assert res.status_code == 200, res.text
    assert res.json()["owner"]["id"] == str(rep2.user_id) and res.json()["version"] == 2
    # 이제 rep에게는 요약, rep2에게는 전체
    assert rep.get(f"{ACCOUNTS}/{acc['id']}").json()["accessLevel"] == "SUMMARY"
    assert rep2.get(f"{ACCOUNTS}/{acc['id']}").json()["accessLevel"] == "FULL"
    bad = manager.post(
        url, json={"ownerUserId": str(env.user("B", "rep").user_id)}, headers=if_match(2)
    )
    assert bad.status_code == 409 and bad.json()["code"] == "INACTIVE_ASSIGNEE"
    assert [a for a, _ in audit_actions(env, "A", acc["id"])][-1] == "account.transfer"


# ---------------------------------------------------------------- 2개 기업 격리


def test_two_companies_are_isolated(env: Env) -> None:
    a_rep, b_admin = env.user("A", "rep"), env.user("B", "admin")
    brn = f"{str(new_id().int)[-3:]}-90-12345"
    acc = create_account(a_rep, jurisdiction="KR", registrationType="BRN", registrationNo=brn)
    # 다른 기업은 같은 확정 키로 등록할 수 있다(유일 제약에 company_id 포함)
    b_acc = create_account(b_admin, jurisdiction="KR", registrationType="BRN", registrationNo=brn)
    assert b_acc["registrationNoNormalized"] == acc["registrationNoNormalized"]
    # 조회·명령 모두 없는 레코드와 같은 404, 목록·중복 후보에도 나오지 않는다
    assert b_admin.get(f"{ACCOUNTS}/{acc['id']}").status_code == 404
    res = b_admin.patch(f"{ACCOUNTS}/{acc['id']}", json={"name": "x"}, headers=if_match(1))
    assert res.status_code == 404
    listed = b_admin.get(ACCOUNTS, pageSize="200").json()["items"]
    assert acc["id"] not in {i["id"] for i in listed}
    check = b_admin.get(f"{ACCOUNTS}/duplicate-candidates", name=acc["name"]).json()
    assert check["candidates"] == [] and check["restrictedMatch"] is False
    contact = b_admin.post("/api/v1/contacts", json={"accountId": acc["id"], "name": "x"})
    assert contact.status_code == 404
