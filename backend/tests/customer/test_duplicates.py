"""중복 고객 (C-02, dm §3.2, QA 인수 기준 A): 확정 키·정규화 경계·약한 후보·제한 후보 본문·동시 등록."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import UUID

from httpx import Response

from chz_crm.modules.customer.domain.normalization import normalize_name
from chz_crm.modules.customer.infrastructure.models import Account
from chz_crm.shared.model import new_id
from tests.customer.conftest import Env, User, create_account, if_match, unique_name
from tests.customer.test_accounts import audit_actions

ACCOUNTS = "/api/v1/accounts"
CHECK = f"{ACCOUNTS}/duplicate-candidates"


def reg(number: str) -> dict[str, str]:
    return {"jurisdiction": "KR", "registrationType": "BRN", "registrationNo": number}


def prefix() -> str:
    """기업 안에서 겹치지 않는 가상 번호 앞자리(테스트마다 새로)."""
    return str(new_id().int)[-6:]


# ---------------------------------------------------------------- 정규화 경계 (API)


def test_normalization_boundary_through_the_api(env: Env) -> None:
    rep = env.user("A", "rep")
    p = prefix()
    first = create_account(rep, **reg(f"{p}001-234"))
    assert first["registrationNoNormalized"] == f"{p}001234"
    # 허용 구분자만 다르면 같은 확정 키 → 충돌
    dup = rep.post(ACCOUNTS, json={"name": unique_name(), **reg(f"{p}001 234")})
    assert dup.status_code == 409, dup.text
    assert dup.json()["code"] == "DUPLICATE_ACCOUNT"
    # 선행 0을 지우지 않는다 → 다른 키
    other = create_account(rep, **reg(f"{p}1234"))
    assert other["registrationNoNormalized"] == f"{p}1234"
    # 허용 밖 문자(점) → 422
    bad = rep.post(ACCOUNTS, json={"name": unique_name(), **reg(f"{p}001.234")})
    assert bad.status_code == 422, bad.text
    assert bad.json()["errors"] == [
        {
            "field": "registrationNo",
            "code": "REGISTRATION_NO_INVALID_CHAR",
            "message": "이 유형에서 쓸 수 없는 문자가 있습니다.",
        }
    ]
    # 3칸 중 일부만 → REQUIRED, 레지스트리 밖 유형 → INVALID_CHOICE
    partial = rep.post(ACCOUNTS, json={"name": unique_name(), "registrationNo": "1"})
    assert {e["field"] for e in partial.json()["errors"]} == {"jurisdiction", "registrationType"}
    unknown = rep.post(ACCOUNTS, json={"name": unique_name(), **reg("1"), "registrationType": "X"})
    assert unknown.status_code == 422
    assert unknown.json()["errors"][0]["code"] == "INVALID_CHOICE"
    # 수정으로 같은 키를 만들어도 막는다
    res = rep.patch(f"{ACCOUNTS}/{other['id']}", json=reg(f"{p}001 234"), headers=if_match(1))
    assert res.status_code == 409 and res.json()["code"] == "DUPLICATE_ACCOUNT"


# ---------------------------------------------------------------- 확정 키 응답 형태


def test_accessible_conflict_lists_candidate_with_allowed_fields_only(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    number = f"{prefix()}-77"
    other = create_account(rep2, phone="02-321-4567", **reg(number))  # rep에게는 요약 수준
    res = rep.post(ACCOUNTS, json={"name": unique_name(), **reg(number)})
    assert res.status_code == 409, res.text
    body = res.json()
    assert body["code"] == "DUPLICATE_ACCOUNT" and body["nextAction"] == "SELECT_EXISTING"
    assert body["candidates"] == [
        {
            "id": other["id"],
            "accountNumber": other["accountNumber"],
            "name": other["name"],
            "active": True,
            "signals": ["REGISTRATION_NO"],
        }
    ]
    assert str(rep2.user_id) not in res.text and "321-4567" not in res.text


def test_own_archived_conflict_is_a_candidate_marked_inactive(env: Env) -> None:
    rep = env.user("A", "rep")
    number = f"{prefix()}-88"
    mine = create_account(rep, **reg(number))
    assert (
        rep.post(f"{ACCOUNTS}/{mine['id']}/actions/archive", headers=if_match(1)).status_code == 200
    )
    res = rep.post(ACCOUNTS, json={"name": unique_name(), **reg(number)})
    assert res.status_code == 409 and res.json()["code"] == "DUPLICATE_ACCOUNT"
    assert res.json()["candidates"][0]["id"] == mine["id"]
    assert res.json()["candidates"][0]["active"] is False


def _assert_no_identifying_info(res: Response, hidden: dict[str, Any], owner: User) -> None:
    text = res.text
    for value in (hidden["id"], hidden["name"], hidden["accountNumber"], str(owner.user_id)):
        assert value not in text, value
    assert hidden["registrationNoNormalized"] not in text


def test_restricted_conflict_has_no_rows_count_or_identity(env: Env) -> None:
    """다른 담당자의 보관 고객과 확정 키 충돌: 일반 문구 + traceId만 (PM 조정 1)."""
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    number = f"{prefix()}-99"
    hidden = create_account(rep2, **reg(number))
    assert (
        rep2.post(f"{ACCOUNTS}/{hidden['id']}/actions/archive", headers=if_match(1)).status_code
        == 200
    )
    res = rep.post(ACCOUNTS, json={"name": unique_name(), **reg(number)})
    assert res.status_code == 409, res.text
    body = res.json()
    assert set(body) == {
        "type",
        "title",
        "status",
        "code",
        "detail",
        "traceId",
        "errors",
        "nextAction",
        "related",
    }
    assert body["code"] == "DUPLICATE_REQUIRES_ADMIN" and body["nextAction"] == "CONTACT_ADMIN"
    assert body["errors"] == [] and body["related"] == []
    assert body["traceId"] == res.headers["X-Trace-Id"]
    _assert_no_identifying_info(res, hidden, rep2)

    check = rep.get(CHECK, name=unique_name(), **reg(number))
    assert check.status_code == 200, check.text
    assert check.json() == {
        "registrationNoNormalized": hidden["registrationNoNormalized"],
        "firmKeyConflict": False,
        "overrideReasonRequired": False,
        "candidates": [],
        "restrictedMatch": True,
        "restrictedMessage": body["detail"],
    }
    # 응답 본문에 행·건수·신호가 없다 (정규화 번호는 요청자가 보낸 값의 정규화 결과)
    assert hidden["id"] not in check.text and hidden["name"] not in check.text
    # 관리 권한자(영업 관리자·운영 관리자)는 보관 고객을 후보로 본다
    managed = env.user("A", "admin").get(CHECK, **reg(number)).json()
    assert managed["firmKeyConflict"] is True and managed["restrictedMatch"] is False
    assert managed["candidates"][0]["id"] == hidden["id"]


def test_restricted_weak_candidate_blocks_rep_but_not_admin(env: Env) -> None:
    rep, rep2, admin = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "admin")
    name = unique_name("제한 약한 후보")
    hidden = create_account(rep2, name=name)
    assert (
        rep2.post(f"{ACCOUNTS}/{hidden['id']}/actions/archive", headers=if_match(1)).status_code
        == 200
    )
    check = rep.get(CHECK, name=f" {name.upper()} ")
    assert check.json()["restrictedMatch"] is True and check.json()["candidates"] == []
    res = rep.post(ACCOUNTS, json={"name": name, "duplicateOverrideReason": "다른 법인"})
    assert res.status_code == 409 and res.json()["code"] == "DUPLICATE_REQUIRES_ADMIN"
    _assert_no_identifying_info(res, {**hidden, "registrationNoNormalized": "x" * 30}, rep2)
    ok = admin.post(
        ACCOUNTS,
        json={"name": name, "ownerUserId": str(rep.user_id), "duplicateOverrideReason": "확인함"},
    )
    assert ok.status_code == 201, ok.text


# ---------------------------------------------------------------- 약한 후보


def test_weak_candidates_need_a_reason_and_the_override_is_audited(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    domain = f"weak{new_id().hex[-8:]}.example"
    base = create_account(
        rep2, name=unique_name("약한 후보"), websiteDomain=domain, phone="02-999-1111"
    )
    check = rep.get(
        CHECK,
        name=base["name"].lower(),
        websiteDomain=f"http://www.{domain}/",
        phone="(02) 999-1111",
    )
    assert check.status_code == 200, check.text
    body = check.json()
    assert body["firmKeyConflict"] is False and body["overrideReasonRequired"] is True
    assert body["candidates"] == [
        {
            "id": base["id"],
            "accountNumber": base["accountNumber"],
            "name": base["name"],
            "active": True,
            "signals": ["NAME", "WEBSITE_DOMAIN", "PHONE"],
        }
    ]
    payload = {"name": base["name"], "websiteDomain": domain}
    missing = rep.post(ACCOUNTS, json=payload)
    assert missing.status_code == 422, missing.text
    assert missing.json()["errors"][0]["field"] == "duplicateOverrideReason"
    assert missing.json()["errors"][0]["code"] == "REASON_REQUIRED"
    created = rep.post(ACCOUNTS, json={**payload, "duplicateOverrideReason": "지점 별도 거래"})
    assert created.status_code == 201, created.text
    history = audit_actions(env, "A", created.json()["id"])
    assert [a for a, _ in history] == ["account.create", "account.duplicate_override"]
    assert history[1][1]["context"]["reason"] == "지점 별도 거래"
    assert history[1][1]["context"]["candidate_ids"] == [base["id"]]


def test_public_domains_are_not_candidate_signals(env: Env) -> None:
    rep = env.user("A", "rep")
    create_account(rep, websiteDomain="gmail.com")
    check = rep.get(CHECK, websiteDomain="gmail.com").json()
    assert check["candidates"] == [] and check["overrideReasonRequired"] is False
    create_account(rep, websiteDomain="gmail.com")  # 사유 없이 생성된다


# ---------------------------------------------------------------- 동시 등록 (독립 커넥션)


def test_concurrent_registration_creates_exactly_one(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    number = f"{prefix()}-55"
    clients = [env.relogin(u) for u in (rep, rep, manager, manager, rep, manager)]
    barrier = threading.Barrier(len(clients))

    def post(user: User) -> Response:
        barrier.wait()
        return user.post(ACCOUNTS, json={"name": unique_name("동시"), **reg(number)})

    with ThreadPoolExecutor(max_workers=len(clients)) as pool:
        results = list(pool.map(post, clients))
    codes = sorted(r.status_code for r in results)
    assert codes == [201] + [409] * (len(clients) - 1), [r.text for r in results]
    assert {r.json()["code"] for r in results if r.status_code == 409} == {"DUPLICATE_ACCOUNT"}
    # 기업 전체에서 그 확정 키의 고객은 1건
    firm = env.user("A", "admin").get(CHECK, **reg(number)).json()["candidates"]
    assert len(firm) == 1 and firm[0]["signals"] == ["REGISTRATION_NO"]


def _hold_insert(env: Env, user: User, number: str, release: threading.Event) -> Callable[[], UUID]:
    """독립 트랜잭션이 같은 확정 키를 넣고 커밋하지 않은 채 기다린다."""
    normalized = number.replace("-", "").replace(" ", "")

    def fn(s: Any) -> UUID:
        name = unique_name("선점")
        acc = Account(
            account_number=f"H-{new_id().hex[-10:]}",
            name=name,
            name_normalized=normalize_name(name),
            jurisdiction="KR",
            registration_type="BRN",
            registration_no=number,
            registration_no_normalized=normalized,
            status="ACTIVE",
            owner_user_id=user.user_id,
        )
        s.add(acc)
        s.flush()
        assert release.wait(timeout=30)
        return acc.id

    return lambda: env.run_as(user.tenant, fn)


def test_unique_violation_after_precheck_is_mapped_to_409(env: Env) -> None:
    """사전 조회가 못 본(커밋 전) 충돌: 삽입이 유일 인덱스에서 기다리다 위반 → 세이브포인트 → 재조회 → 409."""
    rep2, rep = env.user("A", "rep2"), env.user("A", "rep")
    number = f"{prefix()}-66"
    release = threading.Event()
    with ThreadPoolExecutor(max_workers=2) as pool:
        holder = pool.submit(_hold_insert(env, rep2, number, release))
        time.sleep(0.5)  # 선점 트랜잭션이 행을 넣을 시간
        request = pool.submit(
            lambda: rep.post(ACCOUNTS, json={"name": unique_name(), **reg(number)})
        )
        time.sleep(1.0)  # 요청이 사전 조회를 지나 유일 인덱스에서 기다리게 한다
        assert not request.done()
        release.set()
        held_id = holder.result(timeout=30)
        res = request.result(timeout=30)
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "DUPLICATE_ACCOUNT"
    assert res.json()["candidates"][0]["id"] == str(held_id)  # rep에게 요약으로 보이는 활성 고객
    assert res.json()["candidates"][0]["signals"] == ["REGISTRATION_NO"]
