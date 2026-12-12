"""V9 사용자·구성원·역할 배정 API: 권한·기업 격리·생성·역할 배정 후 권한 반영·마지막 관리자·자기 변경·If-Match·422."""

from __future__ import annotations

import threading
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy import select

from chz_crm.modules.iam.application import admin_users
from chz_crm.modules.iam.domain.rbac import RoleCode
from chz_crm.modules.iam.infrastructure.models import CompanyMembership
from tests.admin.conftest import (
    INITIAL_PASSWORD,
    USERS,
    call,
    create_user,
    get_user,
    login_as,
    new_company_admins,
)
from tests.customer.conftest import Env, User
from tests.f04.conftest import PASSWORD


def _actions(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {a["action"]: a for a in body["availableActions"]}


# ---------------------------------------------------------------- 권한·기업 격리


def test_only_admin_can_use_user_endpoints(env: Env) -> None:
    admin = env.user("A", "admin")
    target = create_user(admin)
    for key in ("manager", "rep", "integration"):
        user = env.user("A", key)
        assert user.get(USERS).status_code == 403
        assert user.get(f"{USERS}/{target['id']}").status_code == 403
        valid = {
            "email": "x@admin.test",
            "displayName": "x",
            "password": INITIAL_PASSWORD,
            "roles": ["SALES_REP"],
        }
        assert call(user, "POST", USERS, valid).status_code == 403
        assert (
            call(
                user, "PATCH", f"{USERS}/{target['id']}", {"displayName": "x"}, version=1
            ).status_code
            == 403
        )
        assert (
            call(
                user, "PUT", f"{USERS}/{target['id']}/roles", {"roles": ["SALES_REP"]}, version=1
            ).status_code
            == 403
        )
        deactivate = call(user, "POST", f"{USERS}/{target['id']}/actions/deactivate", version=1)
        assert deactivate.status_code == 403
        assert user.get("/api/v1/admin/roles").status_code == 403


def test_company_isolation_two_companies(env: Env) -> None:
    admin_a, admin_b = env.user("A", "admin"), env.user("B", "admin")
    created_a = create_user(admin_a, name="A사 신규")
    created_b = create_user(admin_b, name="B사 신규")
    ids_a = {i["id"] for i in admin_a.get(USERS, pageSize=200).json()["items"]}
    ids_b = {i["id"] for i in admin_b.get(USERS, pageSize=200).json()["items"]}
    assert created_a["id"] in ids_a and created_a["id"] not in ids_b
    assert created_b["id"] in ids_b and created_b["id"] not in ids_a
    # 다른 기업 사용자: 단건·모든 변경이 없는 id와 같은 404 본문
    missing = admin_a.get(f"{USERS}/{uuid4()}")
    assert missing.status_code == 404
    other = admin_a.get(f"{USERS}/{created_b['id']}")
    assert other.status_code == 404
    strip = lambda r: {k: v for k, v in r.json().items() if k != "traceId"}  # noqa: E731
    assert strip(other) == strip(missing)
    for method, suffix, body in (
        ("PATCH", "", {"displayName": "침범"}),
        ("PUT", "/roles", {"roles": ["ADMIN"]}),
        ("POST", "/actions/deactivate", None),
        ("POST", "/actions/reactivate", None),
    ):
        res = call(admin_a, method, f"{USERS}/{created_b['id']}{suffix}", body, version=1)
        assert res.status_code == 404, (method, suffix, res.text)
    assert get_user(admin_b, created_b["id"])["displayName"] == "B사 신규"


def test_list_filters_search_and_page(env: Env) -> None:
    admin = env.user("A", "admin")
    marker = uuid4().hex[-8:]
    for i in range(3):
        create_user(admin, name=f"목록검색 {marker} {i}")
    res = admin.get(USERS, q=marker, sort="displayName", pageSize=2)
    body = res.json()
    assert res.status_code == 200 and body["total"] == 3 and len(body["items"]) == 2
    assert [i["displayName"] for i in body["items"]] == [
        f"목록검색 {marker} 0",
        f"목록검색 {marker} 1",
    ]
    assert "availableActions" not in body["items"][0]  # 목록 항목에는 없다
    page2 = admin.get(USERS, q=marker, sort="displayName", pageSize=2, page=2).json()
    assert [i["displayName"] for i in page2["items"]] == [f"목록검색 {marker} 2"]
    assert all("password" not in str(i).lower() for i in body["items"])
    assert admin.get(USERS, pageSize=201).status_code == 400
    assert admin.get(USERS, pageSize=201).json()["code"] == "PAGE_SIZE_EXCEEDED"
    only_inactive = admin.get(USERS, status="INACTIVE", pageSize=200).json()["items"]
    assert all(i["status"] == "INACTIVE" for i in only_inactive)
    reps = admin.get(USERS, role="SALES_REP", pageSize=200).json()["items"]
    assert reps and all("SALES_REP" in i["roles"] for i in reps)


def test_list_invalid_sort_is_400_invalid_sort_like_other_lists(env: Env) -> None:
    """정렬 키 오류는 다른 목록(`ListSpec`)과 같은 400 `INVALID_SORT`(422 아님, PM 결정 2026-12-12)."""
    admin = env.user("A", "admin")
    for bad in ("name", "-email", "displayName,email"):
        res = admin.get(USERS, sort=bad)
        assert res.status_code == 400, (bad, res.text)
        body = res.json()
        assert body["code"] == "INVALID_SORT"
        assert body["errors"][0]["field"] == "sort"
        assert body["errors"][0]["code"] == "SORT_NOT_ALLOWED"
    for good in ("displayName", "email", "createdAt"):
        assert admin.get(USERS, sort=good).status_code == 200, good
    assert admin.get(USERS).status_code == 200  # 기본 displayName


# ---------------------------------------------------------------- 생성


def test_create_user_logs_in_and_never_returns_password(env: Env) -> None:
    admin = env.user("A", "admin")
    created = create_user(admin, ("SALES_MANAGER", "SALES_REP"), name="신규 관리자")
    assert created["status"] == "ACTIVE" and created["roles"] == ["SALES_MANAGER", "SALES_REP"]
    assert INITIAL_PASSWORD not in str(created) and "password" not in str(created).lower()
    assert created["version"] == 1
    res = call(
        admin,
        "POST",
        USERS,
        {
            "email": created["email"].upper(),
            "displayName": "중복",
            "password": INITIAL_PASSWORD,
            "roles": ["SALES_REP"],
        },
    )
    assert res.status_code == 409 and res.json()["code"] == "EMAIL_ALREADY_REGISTERED"
    # 로그인되고 역할대로 권한이 있다
    user = login_as(env, admin, created)
    assert user.get("/api/v1/auth/me").status_code == 200
    assert user.get("/api/v1/accounts").status_code == 200
    assert user.get(USERS).status_code == 403
    # 감사 기록에도 비밀번호가 없다
    log = admin.get("/api/v1/audit-logs", entityId=created["id"]).json()
    membership_logs = admin.get("/api/v1/audit-logs", action="membership.create", limit=200).json()
    text = str(log) + str(membership_logs)
    assert INITIAL_PASSWORD not in text and "passwordHash" not in text


def test_create_user_reports_every_field_error_at_once(env: Env) -> None:
    admin = env.user("A", "admin")
    res = call(
        admin,
        "POST",
        USERS,
        {"email": "not-an-email", "displayName": " ", "password": "short", "roles": []},
    )
    assert res.status_code == 422
    fields = {e["field"] for e in res.json()["errors"]}
    assert {"email", "displayName", "password", "roles"} <= fields
    res = call(
        admin,
        "POST",
        USERS,
        {
            "email": "a@b.test",
            "displayName": "x",
            "password": INITIAL_PASSWORD,
            "roles": ["NOPE"],
            "extra": 1,
        },
    )
    assert res.status_code == 422
    assert {"roles[0]", "extra"} <= {e["field"] for e in res.json()["errors"]}


def test_create_user_idempotency_key_replays_first_response(env: Env) -> None:
    admin = env.user("A", "admin")
    email = f"idem-{uuid4().hex[-12:]}@admin.test"
    body = {
        "email": email,
        "displayName": "멱등",
        "password": INITIAL_PASSWORD,
        "roles": ["SALES_REP"],
    }
    key = "same-key-" + uuid4().hex
    first = call(admin, "POST", USERS, body, key=key)
    again = call(admin, "POST", USERS, body, key=key)
    assert first.status_code == again.status_code == 201
    assert first.json()["id"] == again.json()["id"]
    changed = call(admin, "POST", USERS, {**body, "displayName": "다름"}, key=key)
    assert changed.status_code == 422 and changed.json()["code"] == "IDEMPOTENCY_KEY_REUSED"


# ---------------------------------------------------------------- 수정·If-Match


def test_patch_requires_if_match_and_checks_version(env: Env) -> None:
    admin = env.user("A", "admin")
    created = create_user(admin)
    path = f"{USERS}/{created['id']}"
    assert call(admin, "PATCH", path, {"displayName": "새 이름"}).status_code == 428
    stale = call(admin, "PATCH", path, {"displayName": "새 이름"}, version=99)
    assert stale.status_code == 412 and stale.json()["currentVersion"] == 1
    ok = call(admin, "PATCH", path, {"displayName": "새 이름"}, version=1)
    assert (
        ok.status_code == 200
        and ok.json()["displayName"] == "새 이름"
        and ok.json()["version"] == 2
    )
    assert ok.headers["ETag"] == '"2"'
    assert call(admin, "PATCH", path, {"displayName": "또"}, version=1).status_code == 412
    # 빈 본문·알 수 없는 필드·상태는 PATCH로 바꾸지 못한다(422)
    for body in ({}, {"status": "INACTIVE"}, {"displayName": None}, {"displayName": " "}):
        res = call(admin, "PATCH", path, body, version=2)
        assert res.status_code == 422, (body, res.text)


def test_roles_and_deactivate_need_if_match(env: Env) -> None:
    admin = env.user("A", "admin")
    created = create_user(admin)
    base = f"{USERS}/{created['id']}"
    assert call(admin, "PUT", f"{base}/roles", {"roles": ["SALES_REP"]}).status_code == 428
    assert (
        call(admin, "PUT", f"{base}/roles", {"roles": ["SALES_REP"]}, version=9).status_code == 412
    )
    assert call(admin, "POST", f"{base}/actions/deactivate").status_code == 428
    assert call(admin, "POST", f"{base}/actions/deactivate", version=9).status_code == 412
    assert call(admin, "POST", f"{base}/actions/reactivate").status_code == 428
    assert call(admin, "PUT", f"{base}/roles", {"roles": []}, version=1).status_code == 422


# ---------------------------------------------------------------- 역할 배정 후 권한 반영


def test_role_assignment_changes_permissions_and_revokes_sessions(env: Env) -> None:
    admin = env.user("A", "admin")
    created = create_user(admin, ("SALES_REP",))
    user = login_as(env, admin, created)
    assert user.get(USERS).status_code == 403
    assert user.get("/api/v1/products").status_code == 200

    res = call(
        admin, "PUT", f"{USERS}/{created['id']}/roles", {"roles": ["ADMIN", "SALES_REP"]}, version=1
    )
    assert res.status_code == 200, res.text
    assert res.json()["roles"] == ["ADMIN", "SALES_REP"] and res.json()["version"] == 2
    # 역할이 바뀌면 그 사용자의 기존 세션은 즉시 무효(ROLES_CHANGED)
    assert user.get(USERS).status_code == 401
    fresh = login_as(env, admin, created)
    assert fresh.get(USERS).status_code == 200  # 새 권한 반영
    # 역할을 영업 담당자만으로 되돌리면 다시 403
    back = call(admin, "PUT", f"{USERS}/{created['id']}/roles", {"roles": ["SALES_REP"]}, version=2)
    assert back.status_code == 200 and back.json()["roles"] == ["SALES_REP"]
    again = login_as(env, admin, created)
    assert again.get(USERS).status_code == 403
    # 바뀐 것이 없으면 버전이 오르지 않는다
    same = call(admin, "PUT", f"{USERS}/{created['id']}/roles", {"roles": ["SALES_REP"]}, version=3)
    assert same.status_code == 200 and same.json()["version"] == 3


# ---------------------------------------------------------------- 비활성·재활성


def test_deactivate_and_reactivate(env: Env) -> None:
    admin = env.user("A", "admin")
    created = create_user(admin)
    user = login_as(env, admin, created)
    path = f"{USERS}/{created['id']}"
    assert user.get("/api/v1/products").status_code == 200
    res = call(admin, "POST", f"{path}/actions/deactivate", version=1)
    assert (
        res.status_code == 200
        and res.json()["status"] == "INACTIVE"
        and res.json()["deactivatedAt"]
    )
    assert user.get("/api/v1/products").status_code == 401  # 세션 즉시 폐기
    acts = _actions(res.json())
    assert acts["deactivate"] == {
        "action": "deactivate",
        "enabled": False,
        "reasonCode": "INVALID_STATE_TRANSITION",
    }
    assert acts["reactivate"]["enabled"] is True and acts["assign-roles"]["enabled"] is False
    again = call(admin, "POST", f"{path}/actions/deactivate", version=2)
    assert again.status_code == 409 and again.json()["code"] == "INVALID_STATE_TRANSITION"
    assert (
        call(admin, "PUT", f"{path}/roles", {"roles": ["SALES_REP"]}, version=2).status_code == 409
    )
    # 비활성 사용자는 담당자로 지정할 수 없다(기존 가드)
    ok = call(admin, "POST", f"{path}/actions/reactivate", version=2)
    assert (
        ok.status_code == 200
        and ok.json()["status"] == "ACTIVE"
        and ok.json()["deactivatedAt"] is None
    )
    assert call(admin, "POST", f"{path}/actions/reactivate", version=3).status_code == 409
    assert login_as(env, admin, created).get("/api/v1/products").status_code == 200


# ---------------------------------------------------------------- 자기 자신·마지막 관리자


def test_self_change_is_forbidden_and_reported_in_actions(env: Env) -> None:
    admin = env.user("A", "admin")
    me = get_user(admin, admin.user_id)
    acts = _actions(me)
    assert (
        acts["deactivate"]["reasonCode"] == "SELF_CHANGE_FORBIDDEN"
        and not acts["deactivate"]["enabled"]
    )
    assert acts["assign-roles"]["reasonCode"] == "SELF_CHANGE_FORBIDDEN"
    assert acts["update"]["enabled"] is True
    res = call(admin, "POST", f"{USERS}/{admin.user_id}/actions/deactivate", version=me["version"])
    assert res.status_code == 409 and res.json()["code"] == "SELF_CHANGE_FORBIDDEN"
    res = call(
        admin,
        "PUT",
        f"{USERS}/{admin.user_id}/roles",
        {"roles": ["SALES_REP"]},
        version=me["version"],
    )
    assert res.status_code == 409 and res.json()["code"] == "SELF_CHANGE_FORBIDDEN"
    assert admin.get("/api/v1/auth/me").status_code == 200  # 아무것도 바뀌지 않았다


def test_last_admin_guard_service_level(env: Env) -> None:
    """API로는 실행자가 곧 활성 관리자라 마지막 관리자를 가리킬 수 없다 — 규칙은 서비스 층에서 직접 확인한다."""
    (only,) = new_company_admins(env, 1, "last")
    outsider = env.user("A", "manager").user_id  # 실행자는 다른 사람(권한 검사는 API 층 몫)

    def attempt(s: Any, action: str) -> str:
        row = admin_users.get_row(s, company_id=only.company_id, user_id=only.user_id)
        assert row is not None
        try:
            if action == "deactivate":
                admin_users.deactivate(s, row, actor_user_id=outsider, now=_now())
            else:
                admin_users.assign_roles(
                    s, row, actor_user_id=outsider, roles=[RoleCode.SALES_REP], now=_now()
                )
        except Exception as exc:
            return getattr(exc, "code", repr(exc))
        return "OK"

    for action in ("deactivate", "roles"):
        result = env.run_as(only.tenant, lambda s, a=action: attempt(s, a))
        assert result == "LAST_ADMIN_REQUIRED", (action, result)
    state = env.run_as(
        only.tenant,
        lambda s: admin_users.action_state(
            s,
            _auth_of(outsider, only),
            admin_users.get_row(s, company_id=only.company_id, user_id=only.user_id),  # type: ignore[arg-type]
        ),
    )
    assert state.deactivate_reason == "LAST_ADMIN_REQUIRED"
    # 관리자가 둘이면 한 명은 내릴 수 있다
    second = create_user(only, ("ADMIN",))
    res = call(only, "POST", f"{USERS}/{second['id']}/actions/deactivate", version=1)
    assert res.status_code == 200
    assert only.get("/api/v1/auth/me").status_code == 200


def _now() -> Any:
    from tests.conftest import T0

    return T0


def _auth_of(user_id: Any, admin: User) -> Any:
    from chz_crm.modules.iam import public as iam

    return iam.Authorization(company_id=admin.company_id, user_id=user_id)


def _active_admin_count(env: Env, company_id: Any, tenant: Any) -> int:
    def fn(s: Any) -> int:
        rows = admin_users.list_users(
            s,
            company_id=company_id,
            q=None,
            status="ACTIVE",
            role=RoleCode.ADMIN,
            sort="email",
            page=1,
            page_size=200,
        )
        return rows[1]

    return int(env.run_as(tenant, fn))


@pytest.mark.parametrize("mode", ["deactivate", "roles"])
def test_two_admins_cannot_remove_each_other_concurrently(env: Env, mode: str) -> None:
    """독립 커넥션 동시 요청: 두 관리자가 서로를 내려도 마지막 한 명은 남는다."""
    for _ in range(3):
        first, second = new_company_admins(env, 2, f"race-{mode}")
        # 서로의 버전
        v_first = get_user(second, first.user_id)["version"]
        v_second = get_user(first, second.user_id)["version"]

        def hit(actor: User, target: User, version: int) -> int:
            barrier.wait()  # noqa: B023
            if mode == "deactivate":
                res = call(
                    actor, "POST", f"{USERS}/{target.user_id}/actions/deactivate", version=version
                )
            else:
                res = call(
                    actor,
                    "PUT",
                    f"{USERS}/{target.user_id}/roles",
                    {"roles": ["SALES_REP"]},
                    version=version,
                )
            return res.status_code

        barrier = threading.Barrier(2)
        results: list[int] = [0, 0]
        threads = [
            threading.Thread(target=lambda: results.__setitem__(0, hit(second, first, v_first))),  # noqa: B023
            threading.Thread(target=lambda: results.__setitem__(1, hit(first, second, v_second))),  # noqa: B023
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join(60)
        # 둘 다 성공하면 관리자가 0명이 된다 — 하나는 409(마지막 관리자) 또는 이미 내려가 401
        assert results.count(200) == 1, results
        assert {409, 401, 403} & set(results), results
        assert _active_admin_count(env, first.company_id, first.tenant) == 1


def test_membership_row_has_version_and_audit_for_every_change(env: Env) -> None:
    admin = env.user("A", "admin")
    created = create_user(admin)
    path = f"{USERS}/{created['id']}"
    call(admin, "PATCH", path, {"displayName": "감사"}, version=1)
    call(admin, "PUT", f"{path}/roles", {"roles": ["SALES_MANAGER"]}, version=2)
    call(admin, "POST", f"{path}/actions/deactivate", version=3)
    call(admin, "POST", f"{path}/actions/reactivate", version=4)

    def fn(s: Any) -> int:
        return int(
            s.scalar(
                select(CompanyMembership.version).where(
                    CompanyMembership.company_id == admin.company_id,
                    CompanyMembership.user_id == __import__("uuid").UUID(created["id"]),
                )
            )
        )

    assert env.run_as(admin.tenant, fn) == 5
    items = admin.get(
        "/api/v1/audit-logs", entityId=_membership_id(env, admin, created), limit=200
    ).json()["items"]
    mine = items
    assert [i["action"] for i in mine] == [
        "membership.create",
        "membership.update",
        "membership.assign_roles",
        "membership.deactivate",
        "membership.reactivate",
    ]
    roles = next(i for i in mine if i["action"] == "membership.assign_roles")
    assert roles["changes"]["roles"] == [["SALES_REP"], ["SALES_MANAGER"]]
    assert PASSWORD not in str(items)


def _membership_id(env: Env, admin: User, created: dict[str, Any]) -> str:
    def fn(s: Any) -> str:
        return str(
            s.scalar(
                select(CompanyMembership.id).where(
                    CompanyMembership.company_id == admin.company_id,
                    CompanyMembership.user_id == __import__("uuid").UUID(created["id"]),
                )
            )
        )

    return str(env.run_as(admin.tenant, fn))
