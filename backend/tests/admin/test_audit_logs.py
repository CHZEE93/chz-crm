"""V9 감사 기록 조회: 권한·기업 격리·필터(기간·행위자·대상 유형·행위)·cursor 경계·정렬 안정성·마스킹.

테스트 시계는 고정(T0)이라 모든 기록의 `occurredAt`이 같다 — 동률에서 `id`가 순서를 지키는지(정렬 안정성)를 그대로 본다.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

from chz_crm.shared.audit import record_audit
from tests.admin.conftest import AUDIT, USERS, call, create_user, new_company_admins
from tests.conftest import T0
from tests.customer.conftest import Env, User


def _fresh_company_with_logs(
    env: Env, label: str, users: int = 4
) -> tuple[User, list[dict[str, Any]]]:
    """따로 만든 기업의 관리자 + 그가 만든 사용자 `users`명(감사 행 `users`개 이상)."""
    (admin,) = new_company_admins(env, 1, label)
    created = [create_user(admin, name=f"감사 대상 {i}") for i in range(users)]
    return admin, created


def _all(admin: User, **params: Any) -> list[dict[str, Any]]:
    res = admin.get(AUDIT, limit=200, **params)
    assert res.status_code == 200, res.text
    items: list[dict[str, Any]] = res.json()["items"]
    return items


def test_audit_read_requires_permission(env: Env) -> None:
    assert env.user("A", "admin").get(AUDIT).status_code == 200
    for key in ("manager", "rep", "integration"):
        assert env.user("A", key).get(AUDIT).status_code == 403
    assert env.user("A", "admin").client.post(AUDIT, json={}).status_code in (403, 405)


def test_audit_is_company_scoped(env: Env) -> None:
    admin_a, created_a = _fresh_company_with_logs(env, "iso-a", 2)
    admin_b, _ = _fresh_company_with_logs(env, "iso-b", 2)
    ids_a = {i["id"] for i in _all(admin_a)}
    ids_b = {i["id"] for i in _all(admin_b)}
    assert ids_a and ids_b and not (ids_a & ids_b)
    # 다른 기업 대상으로 걸러도 빈 목록(404가 아니라 빈 결과)
    assert _all(admin_b, entityType="company_membership", actorUserId=str(admin_a.user_id)) == []
    assert all(i["entityId"] != created_a[0]["id"] for i in _all(admin_b))


def test_filters_actor_entity_type_action_and_period(env: Env) -> None:
    admin, created = _fresh_company_with_logs(env, "filters", 3)
    call(admin, "PATCH", f"{USERS}/{created[0]['id']}", {"displayName": "바뀜"}, version=1)
    everything = _all(admin)
    assert {"membership.create", "membership.update"} <= {i["action"] for i in everything}
    # 행위자
    mine = _all(admin, actorUserId=str(admin.user_id))
    assert mine and all(i["actor"]["id"] == str(admin.user_id) for i in mine)
    assert _all(admin, actorUserId="00000000-0000-0000-0000-000000000001") == []
    # 대상 유형·행위
    assert {i["entityType"] for i in _all(admin, entityType="company_membership")} == {
        "company_membership"
    }
    assert _all(admin, entityType="account") == []
    updates = _all(admin, action="membership.update")
    assert [i["action"] for i in updates] == ["membership.update"]
    assert updates[0]["changes"] == {"displayName": ["감사 대상 0", "바뀜"]}
    two = _all(admin, **{"action[in]": "membership.update,membership.create"})
    assert {i["action"] for i in two} == {"membership.update", "membership.create"}
    # 대상 id
    target = _all(admin, entityId=updates[0]["entityId"])
    assert {i["action"] for i in target} == {"membership.create", "membership.update"}
    # 기간: 시계가 고정이라 [T0, T0+1s)는 전부, [T0+1s, …)·(…, T0)는 없다(반열림 경계)
    t0 = T0.isoformat().replace("+00:00", "Z")
    t1 = (T0 + timedelta(seconds=1)).isoformat().replace("+00:00", "Z")
    assert len(_all(admin, **{"occurredAt[gte]": t0, "occurredAt[lt]": t1})) == len(everything)
    assert _all(admin, **{"occurredAt[gte]": t1}) == []
    assert _all(admin, **{"occurredAt[lt]": t0}) == []
    assert admin.get(AUDIT, **{"occurredAt[gte]": "어제"}).status_code == 400
    assert admin.get(AUDIT, bogus="1").status_code == 400  # 선언 밖 파라미터


def test_cursor_pages_are_stable_complete_and_non_overlapping(env: Env) -> None:
    admin, _ = _fresh_company_with_logs(env, "cursor", 6)
    full = _all(admin)
    ids = [i["id"] for i in full]
    assert len(ids) >= 6 and len(set(ids)) == len(ids)
    # 같은 시각(T0)의 행은 id 오름차순으로 안정적이다
    assert {i["occurredAt"] for i in full} == {T0.isoformat().replace("+00:00", "Z")}
    assert ids == sorted(ids)
    for size in (1, 2, 3, len(ids) - 1, len(ids), len(ids) + 1):
        seen: list[str] = []
        cursor: str | None = None
        pages = 0
        while True:
            params: dict[str, Any] = {"limit": size}
            if cursor is not None:
                params["cursor"] = cursor
            body = admin.get(AUDIT, **params).json()
            assert len(body["items"]) <= size
            seen += [i["id"] for i in body["items"]]
            cursor = body["nextCursor"]
            pages += 1
            if cursor is None:
                break
            assert pages <= len(ids) + 1
        assert seen == ids, size
    # 경계: 정확히 N건이 한 페이지면 다음 커서가 없고, N-1건이면 있다
    assert admin.get(AUDIT, limit=len(ids)).json()["nextCursor"] is None
    assert admin.get(AUDIT, limit=len(ids) - 1).json()["nextCursor"] is not None


def test_cursor_does_not_skip_or_repeat_when_rows_are_added(env: Env) -> None:
    admin, _ = _fresh_company_with_logs(env, "grow", 4)
    first = admin.get(AUDIT, limit=2).json()
    seen = [i["id"] for i in first["items"]]
    create_user(admin, name="조회 중 추가")  # 같은 시각의 새 행: id가 더 크므로 뒤에 붙는다
    cursor = first["nextCursor"]
    while cursor is not None:
        page = admin.get(AUDIT, limit=2, cursor=cursor).json()
        seen += [i["id"] for i in page["items"]]
        cursor = page["nextCursor"]
    assert len(set(seen)) == len(seen)  # 겹침 없음
    first_ids = {i["id"] for i in _all(admin)}
    assert set(seen) <= first_ids and len(seen) >= 4


def test_cursor_and_limit_errors(env: Env) -> None:
    admin = env.user("A", "admin")
    bad = admin.get(AUDIT, cursor="not-a-cursor")
    assert bad.status_code == 400
    assert "INVALID_CURSOR" in {e["code"] for e in bad.json()["errors"]}
    assert admin.get(AUDIT, limit=201).status_code == 400
    assert admin.get(AUDIT, limit=201).json()["code"] == "PAGE_SIZE_EXCEEDED"
    assert admin.get(AUDIT, limit=0).status_code == 400
    bad_sort = admin.get(AUDIT, sort="actor")
    assert bad_sort.status_code == 400 and bad_sort.json()["code"] == "INVALID_SORT"
    # 기준 정렬을 바꾼 커서는 거부한다
    page = admin.get(AUDIT, limit=1).json()
    if page["nextCursor"]:
        assert (
            admin.get(AUDIT, limit=1, sort="occurredAt", cursor=page["nextCursor"]).status_code
            == 400
        )


def test_oldest_first_sort_is_also_stable(env: Env) -> None:
    admin, _ = _fresh_company_with_logs(env, "asc", 3)
    desc = _all(admin, sort="-occurredAt")
    asc = _all(admin, sort="occurredAt")
    assert [i["id"] for i in asc] == [i["id"] for i in desc] == sorted(i["id"] for i in asc)


def test_masks_contact_and_sensitive_values(env: Env) -> None:
    admin, created = _fresh_company_with_logs(env, "mask", 1)
    target = UUID(created[0]["id"])

    def write(s: Any) -> None:
        record_audit(
            s,
            "membership.update",
            entity_id=target,
            changes={
                "workEmail": ("a@corp.test", "b@corp.test"),
                "mobilePhone": (None, "010-1234-5678"),
                "displayName": ("옛 이름", "새 이름"),
                "passwordHash": ("old-hash", "new-hash"),  # 기록 시점에 이미 제외된다
            },
        )

    env.run_as(admin.tenant, write)
    row = _all(admin, entityId=str(target), action="membership.update")[0]
    assert row["changes"] == {
        "workEmail": ["***", "***"],
        "mobilePhone": [None, "***"],
        "displayName": ["옛 이름", "새 이름"],
    }
    assert "corp.test" not in str(row) and "1234" not in str(row) and "hash" not in str(row).lower()
