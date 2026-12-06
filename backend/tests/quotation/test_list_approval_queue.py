"""견적 목록: 제출자·제출 시각, `submittedAt` 정렬, `effectiveStatus` 필터(승인함) — 가상 데이터.

`effectiveStatus` 필터는 항목의 `effectiveStatus`와 같은 규칙(저장 상태 + `expires_at`, 요청 Clock)이다.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from tests.conftest import T0
from tests.quotation.conftest import QUOTES, Env, User, raw
from tests.quotation.transition_support import clock_at, new_quote, prepare


def _list(user: User, **params: str) -> dict[str, Any]:
    res = user.get(QUOTES, pageSize="200", **params)
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


def _set_submitted(env: Env, quote: dict[str, Any], at: datetime | None, expires: datetime) -> None:
    rep = env.user("A", "rep")
    raw(
        env,
        rep,
        "UPDATE quotation_revision SET submitted_at = :s, expires_at = :e WHERE quotation_id = :q",
        {"s": at, "e": expires, "q": quote["id"]},
    )
    raw(
        env,
        rep,
        "UPDATE quotation SET latest_expires_at = :e WHERE id = :q",
        {"e": expires, "q": quote["id"]},
    )


def test_items_carry_submitter_and_sort_by_submitted_at(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    later, earlier, draft = new_quote(env), new_quote(env), new_quote(env)
    far = T0 + timedelta(days=30)
    for quote, at in ((later, T0 - timedelta(hours=1)), (earlier, T0 - timedelta(days=1))):
        prepare(env, quote, "PENDING_APPROVAL")
        _set_submitted(env, quote, at, far)
    mine = {later["id"], earlier["id"], draft["id"]}
    asc = [i for i in _list(manager, sort="submittedAt")["items"] if i["id"] in mine]
    assert [i["id"] for i in asc] == [earlier["id"], later["id"], draft["id"]]  # null은 마지막
    assert asc[0]["submittedBy"]["id"] == str(rep.user_id)
    assert asc[0]["submittedAt"] == "2026-11-29T00:00:00Z"
    assert asc[2]["submittedBy"] is None and asc[2]["submittedAt"] is None
    desc = [i["id"] for i in _list(manager, sort="-submittedAt")["items"] if i["id"] in mine]
    assert desc == [draft["id"], later["id"], earlier["id"]]  # 내림차순: null이 처음
    detail = manager.get(f"{QUOTES}/{earlier['id']}").json()
    assert detail["submittedBy"]["id"] == str(rep.user_id)


def test_effective_status_filter_matches_item_values_across_expiry_boundary(env: Env) -> None:
    manager = env.user("A", "manager")
    boundary = datetime(2026, 11, 30, 15, 0, tzinfo=UTC)  # 12-01 00:00 KST
    pending, expiring, draft_stale = new_quote(env), new_quote(env), new_quote(env)
    prepare(env, pending, "PENDING_APPROVAL")
    prepare(env, expiring, "PENDING_APPROVAL")
    _set_submitted(env, pending, T0, T0 + timedelta(days=30))
    _set_submitted(env, expiring, T0, boundary)
    _set_submitted(env, draft_stale, None, boundary)  # DRAFT는 만료되지 않는다
    mine = {pending["id"], expiring["id"], draft_stale["id"]}

    def check(user: User, status: str, want: set[str]) -> None:
        items = [i for i in _list(user, effectiveStatus=status)["items"] if i["id"] in mine]
        assert {i["id"] for i in items} == want
        assert all(i["effectiveStatus"] == status for i in items)
        everything = [i for i in _list(user)["items"] if i["id"] in mine]
        assert {i["id"] for i in everything if i["effectiveStatus"] == status} == want

    with clock_at(env, boundary - timedelta(seconds=1)):
        before = env.relogin(manager)
        check(before, "PENDING_APPROVAL", {pending["id"], expiring["id"]})
        check(before, "EXPIRED", set())
    with clock_at(env, boundary):
        after = env.relogin(manager)
        check(after, "PENDING_APPROVAL", {pending["id"]})
        check(after, "EXPIRED", {expiring["id"]})
        check(after, "DRAFT", {draft_stale["id"]})
        # 저장 상태 필터는 그대로(만료본도 PENDING_APPROVAL로 나온다)
        stored = {i["id"] for i in _list(after, status="PENDING_APPROVAL")["items"]} & mine
        assert stored == {pending["id"], expiring["id"]}
        multi = _list(after, **{"effectiveStatus[in]": "PENDING_APPROVAL,EXPIRED"})["items"]
        assert {i["id"] for i in multi} & mine == {pending["id"], expiring["id"]}


def test_effective_status_filter_keeps_scope_and_company_isolation(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    quote = new_quote(env)
    prepare(env, quote, "PENDING_APPROVAL")
    assert quote["id"] in {i["id"] for i in _list(rep, effectiveStatus="PENDING_APPROVAL")["items"]}
    assert quote["id"] not in {
        i["id"] for i in _list(rep2, effectiveStatus="PENDING_APPROVAL")["items"]
    }
    b_manager = env.user("B", "manager")
    assert quote["id"] not in {
        i["id"] for i in _list(b_manager, effectiveStatus="PENDING_APPROVAL")["items"]
    }
    bad = rep.get(QUOTES, effectiveStatus="NOPE")
    assert bad.status_code == 400 and bad.json()["code"] == "INVALID_FILTER"
