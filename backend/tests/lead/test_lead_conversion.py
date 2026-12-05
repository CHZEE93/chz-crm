"""Lead 전환 (C-03, functional-requirements B2·인수 기준 B, rules §3.2·§7).

한 트랜잭션·전체 롤백, 기존 값 보존, 업무 멱등(같은 입력 = 첫 결과, 다른 입력 = 409), 전송 멱등(응답 유실 후 옛
If-Match + 같은 키 = 첫 응답 재생), 동시 전환(독립 커넥션) 1건만 성공, 2개 기업 격리.
영업기회는 V3 `sales.public.create_opportunity`가 실제로 만든다.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.modules.customer.infrastructure.models import Contact
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.infrastructure.lead_models import Lead
from tests.conftest import T0
from tests.customer.conftest import (
    Env,
    User,
    create_account,
    create_contact,
    if_match,
    unique_brn,
)
from tests.lead.conftest import (
    LEADS,
    act,
    audit_actions,
    convert_body,
    counts,
    key,
    opportunity_row,
    qualified_lead,
    unique,
)
from tests.rbac.conftest import add_member, login_client

ACCOUNTS_URL = "/api/v1/accounts"


def _convert(user: User, lead: dict[str, Any], body: dict[str, Any], **headers: str) -> Any:
    return act(user, lead, "convert", body, {**key(), **headers})


# ---------------------------------------------------------------- 성공 경로


def test_convert_with_new_account_and_contact(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    body = convert_body(
        opportunity={
            "name": " 신규 기회 ",
            "expectedAmount": {"currency": "KRW", "amount": "1500000"},
        }
    )
    res = _convert(rep, lead, body)
    assert res.status_code == 200, res.text
    out = res.json()
    assert out["status"] == "CONVERTED" and out["version"] == lead["version"] + 1
    conversion = out["conversion"]
    assert conversion["convertedAt"] is not None
    assert conversion["account"]["name"] == body["account"]["name"]
    assert conversion["contact"]["name"] == body["contact"]["name"]
    assert conversion["opportunity"]["name"] == "신규 기회"
    assert {a["action"]: a["enabled"] for a in out["availableActions"]}["convert"] is False
    # 고객·담당자: 등록 서비스 경로(소유자 = 기회 소유자 = Lead 소유자, 감사·채번)
    account = rep.get(f"{ACCOUNTS_URL}/{conversion['account']['id']}").json()
    assert account["owner"]["id"] == str(rep.user_id) and account["accountNumber"].startswith("C-")
    contact = rep.get(f"/api/v1/contacts/{conversion['contact']['id']}").json()
    assert contact["account"]["id"] == account["id"]
    assert audit_actions(env, "A", account["id"]) == ["account.create"]
    assert audit_actions(env, "A", contact["id"]) == ["contact.create"]
    assert audit_actions(env, "A", lead["id"])[-1] == "lead.convert"
    # 영업기회: 고객·대표 담당자·소유자·원본 Lead·예상금액, 첫 진행 단계(OPEN), 감사 opportunity.create
    opp = opportunity_row(env, "A", conversion["opportunity"]["id"])
    assert (opp["account_id"], opp["primary_contact_id"]) == (account["id"], contact["id"])
    assert opp["owner_user_id"] == rep.user_id and opp["source_lead_id"] == lead["id"]
    assert opp["expected_amount"] == Decimal("1500000") and opp["status"] == "OPEN"
    assert conversion["opportunity"]["opportunityNumber"].startswith("O-")
    assert audit_actions(env, "A", conversion["opportunity"]["id"]) == ["opportunity.create"]
    seen = rep.get(f"/api/v1/opportunities/{conversion['opportunity']['id']}")
    assert seen.status_code == 200, seen.text


def test_reuse_existing_account_and_contact_without_changing_them(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    # 다른 담당자의 활성 고객·담당자(rep에게는 요약 수준) — 연결은 허용, 값은 바꾸지 않는다
    account = create_account(rep2)
    contact = create_contact(rep2, account["id"])
    lead = qualified_lead(rep)
    accounts_before = counts(env, "A")
    res = _convert(
        rep,
        lead,
        convert_body(
            account={"mode": "EXISTING", "accountId": account["id"]},
            contact={"mode": "EXISTING", "contactId": contact["id"]},
        ),
    )
    assert res.status_code == 200, res.text
    conversion = res.json()["conversion"]
    assert conversion["account"]["id"] == account["id"]
    assert conversion["contact"]["id"] == contact["id"]
    assert counts(env, "A")[:2] == accounts_before[:2]
    after = rep2.get(f"{ACCOUNTS_URL}/{account['id']}").json()
    assert after["version"] == account["version"] and after["name"] == account["name"]
    assert rep2.get(f"/api/v1/contacts/{contact['id']}").json()["version"] == contact["version"]
    assert audit_actions(env, "A", account["id"]) == ["account.create"]


def test_existing_account_with_new_contact(env: Env) -> None:
    manager, rep = env.user("A", "manager"), env.user("A", "rep")
    account = create_account(manager)
    lead = qualified_lead(rep)
    # 관리자가 담당자의 Lead를 전환: 기본 소유자 = Lead 소유자(rep), 첫 요청에서 확정
    res = _convert(
        manager, lead, convert_body(account={"mode": "EXISTING", "accountId": account["id"]})
    )
    assert res.status_code == 200, res.text
    contact_id = res.json()["conversion"]["contact"]["id"]
    contact = manager.get(f"/api/v1/contacts/{contact_id}").json()
    assert contact["account"]["id"] == account["id"]
    assert contact["owner"]["id"] == str(rep.user_id)
    opp = opportunity_row(env, "A", res.json()["conversion"]["opportunity"]["id"])
    assert opp["owner_user_id"] == rep.user_id


# ---------------------------------------------------------------- 거부 + 전체 롤백


def _assert_untouched(
    env: Env, user: User, lead: dict[str, Any], before: tuple[int, int, int]
) -> None:
    assert counts(env, "A") == before, "고객·담당자·기회가 하나도 남지 않아야 한다"
    now = user.get(f"{LEADS}/{lead['id']}").json()
    assert now["status"] == "QUALIFIED" and now["version"] == lead["version"]
    assert audit_actions(env, "A", lead["id"])[-1] == "lead.qualify"


def test_contact_must_belong_to_the_account(env: Env) -> None:
    rep = env.user("A", "rep")
    account, other = create_account(rep), create_account(rep)
    foreign = create_contact(rep, other["id"])
    lead = qualified_lead(rep)
    before = counts(env, "A")
    res = _convert(
        rep,
        lead,
        convert_body(
            account={"mode": "EXISTING", "accountId": account["id"]},
            contact={"mode": "EXISTING", "contactId": foreign["id"]},
        ),
    )
    assert res.status_code == 409 and res.json()["code"] == "CONTACT_NOT_IN_ACCOUNT", res.text
    assert res.json()["nextAction"] == "CHOOSE_CONTACT"
    # 새 고객 + 기존 담당자 조합도 불가
    mixed = _convert(
        rep, lead, convert_body(contact={"mode": "EXISTING", "contactId": foreign["id"]})
    )
    assert mixed.status_code == 409 and mixed.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"
    _assert_untouched(env, rep, lead, before)


def test_inactive_contact_cannot_be_reused(env: Env) -> None:
    rep = env.user("A", "rep")
    account = create_account(rep)
    contact = create_contact(rep, account["id"])

    def deactivate(s: Any) -> None:
        row = s.get(Contact, UUID(contact["id"]))
        row.status = "INACTIVE"

    env.run_as(rep.tenant, deactivate)
    lead = qualified_lead(rep)
    before = counts(env, "A")
    res = _convert(
        rep,
        lead,
        convert_body(
            account={"mode": "EXISTING", "accountId": account["id"]},
            contact={"mode": "EXISTING", "contactId": contact["id"]},
        ),
    )
    assert res.status_code == 409 and res.json()["code"] == "CONTACT_NOT_IN_ACCOUNT", res.text
    _assert_untouched(env, rep, lead, before)


def test_archived_account_cannot_be_linked(env: Env) -> None:
    rep = env.user("A", "rep")
    account = create_account(rep)
    archived = rep.post(f"{ACCOUNTS_URL}/{account['id']}/actions/archive", headers=if_match(1))
    assert archived.status_code == 200
    lead = qualified_lead(rep)
    before = counts(env, "A")
    res = _convert(
        rep, lead, convert_body(account={"mode": "EXISTING", "accountId": account["id"]})
    )
    assert res.status_code == 409 and res.json()["code"] == "ACCOUNT_ARCHIVED", res.text
    _assert_untouched(env, rep, lead, before)


def test_duplicate_firm_key_rolls_back(env: Env) -> None:
    rep = env.user("A", "rep")
    brn = unique_brn()
    existing = create_account(rep, jurisdiction="KR", registrationType="BRN", registrationNo=brn)
    lead = qualified_lead(rep)
    before = counts(env, "A")
    res = _convert(
        rep,
        lead,
        convert_body(
            account={
                "mode": "NEW",
                "name": unique("중복 고객"),
                "jurisdiction": "KR",
                "registrationType": "BRN",
                "registrationNo": brn,
            }
        ),
    )
    assert res.status_code == 409 and res.json()["code"] == "DUPLICATE_ACCOUNT", res.text
    assert [c["id"] for c in res.json()["candidates"]] == [existing["id"]]
    _assert_untouched(env, rep, lead, before)


def test_failure_at_opportunity_step_leaves_nothing(env: Env) -> None:
    """고객·담당자를 만든 뒤 기회 단계에서 실패(예상금액 한도 초과, V3 검증) → 고객·담당자·기회·Lead 변경이
    하나도 남지 않는다."""
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    before = counts(env, "A")
    too_big = {
        "name": "한도 초과 기회",
        "expectedAmount": {"currency": "KRW", "amount": "1000000000000"},
    }
    res = _convert(rep, lead, convert_body(opportunity=too_big))
    assert res.status_code == 422, res.text
    assert res.json()["errors"][0]["field"] == "opportunity.expectedAmount.amount"
    _assert_untouched(env, rep, lead, before)
    # 기준 통화가 아닌 금액은 고객·담당자를 만들기 전에 거부
    usd = {"name": "외화 기회", "expectedAmount": {"currency": "USD", "amount": "10.00"}}
    res = _convert(rep, lead, convert_body(opportunity=usd))
    assert res.status_code == 422, res.text
    assert res.json()["errors"][0]["field"] == "opportunity.expectedAmount.currency"
    _assert_untouched(env, rep, lead, before)
    # 같은 Lead를 다시 전환할 수 있다(키는 묶이지 않았다)
    assert _convert(rep, lead, convert_body()).status_code == 200


def test_field_errors_point_to_the_conversion_input(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    res = _convert(
        rep,
        lead,
        convert_body(
            account={
                "mode": "NEW",
                "name": "필드 경로",
                "jurisdiction": "KR",
                "registrationType": "BRN",
                "registrationNo": "12.34",
            }
        ),
    )
    assert res.status_code == 422, res.text
    assert res.json()["errors"][0]["field"] == "account.registrationNo"
    unknown = _convert(rep, lead, convert_body(account={"mode": "OTHER", "name": "x"}))
    assert unknown.status_code == 422
    short = _convert(rep, lead, convert_body(account={"mode": "NEW", "name": "x", "phone": ""}))
    assert short.status_code == 422 and short.json()["errors"][0]["field"] == "account.phone"
    assert unknown.status_code == 422


def test_owner_rules(env: Env) -> None:
    rep, rep2, manager = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    lead = qualified_lead(rep)
    before = counts(env, "A")
    # 영업 담당자는 남의 소유 기회·고객을 만들 수 없다
    res = _convert(
        rep, lead, convert_body(opportunity={"name": "x", "ownerUserId": str(rep2.user_id)})
    )
    assert res.status_code == 403, res.text
    other_owner = convert_body(
        account={"mode": "NEW", "name": "y", "ownerUserId": str(rep2.user_id)}
    )
    assert _convert(rep, lead, other_owner).status_code == 403
    # 비활성(다른 기업) 소유자
    b_rep = env.user("B", "rep")
    res = _convert(
        manager, lead, convert_body(opportunity={"name": "x", "ownerUserId": str(b_rep.user_id)})
    )
    assert res.status_code == 409 and res.json()["code"] == "INACTIVE_ASSIGNEE", res.text
    _assert_untouched(env, rep, lead, before)


def test_not_qualified_and_missing_key(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    no_key = rep.post(
        f"{LEADS}/{lead['id']}/actions/convert",
        json=convert_body(),
        headers=if_match(lead["version"]),
    )
    assert no_key.status_code == 400 and no_key.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"
    new_lead = rep.post(LEADS, json={"companyName": unique("미적격")}).json()
    res = _convert(rep, new_lead, convert_body())
    assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION"


# ---------------------------------------------------------------- 업무 멱등·전송 멱등


def test_same_input_returns_first_result_and_different_input_conflicts(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    body = convert_body()
    first = _convert(rep, lead, body)
    assert first.status_code == 200, first.text
    after_first = counts(env, "A")
    # 키가 달라도 같은 정규화 입력(앞뒤 공백·빈 선택값)이면 첫 결과 200, 새 기록 없음. If-Match는 업무 멱등 뒤
    same = convert_body(
        account={"mode": "NEW", "name": f"  {body['account']['name']}  ", "phone": None},
        contact=body["contact"],
        opportunity={"name": "전환 기회", "expectedCloseDate": None},
    )
    again = _convert(rep, lead, same)
    assert again.status_code == 200, again.text
    assert again.json()["conversion"] == first.json()["conversion"]
    assert again.json()["version"] == first.json()["version"]
    assert counts(env, "A") == after_first
    # 다른 입력: 409 ALREADY_CONVERTED + 권한 안의 결과 링크, 새 기록 없음
    other = _convert(rep, lead, convert_body())
    assert other.status_code == 409, other.text
    problem = other.json()
    assert problem["code"] == "ALREADY_CONVERTED" and problem["nextAction"] == "OPEN_RESULT"
    conversion = first.json()["conversion"]
    assert [(r["type"], r["id"]) for r in problem["related"]] == [
        ("account", conversion["account"]["id"]),
        ("contact", conversion["contact"]["id"]),
        ("opportunity", conversion["opportunity"]["id"]),
    ]
    assert counts(env, "A") == after_first
    assert audit_actions(env, "A", lead["id"]).count("lead.convert") == 1


def test_related_links_respect_the_viewer_scope(env: Env) -> None:
    """관리자가 다른 담당자(rep2) 소유로 전환 → Lead 소유자(rep)는 남의 기회 링크를 받지 않는다."""
    rep, rep2, manager = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    lead = qualified_lead(rep)
    body = convert_body(opportunity={"name": "남의 기회", "ownerUserId": str(rep2.user_id)})
    done = _convert(manager, lead, body)
    assert done.status_code == 200, done.text
    opportunity_id = done.json()["conversion"]["opportunity"]["id"]
    # rep: 고객·담당자는 활성이라 요약으로 보이고(링크 있음), rep2 소유 기회는 범위 밖(링크·참조 없음)
    conflict = _convert(rep, lead, convert_body())
    assert conflict.status_code == 409
    assert [r["type"] for r in conflict.json()["related"]] == ["account", "contact"]
    assert rep.get(f"{LEADS}/{lead['id']}").json()["conversion"]["opportunity"] is None
    assert rep.get(f"/api/v1/opportunities/{opportunity_id}").status_code == 404
    assert rep2.get(f"/api/v1/opportunities/{opportunity_id}").status_code == 200


def test_lost_response_retry_with_old_if_match_replays(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    headers = key()
    body = convert_body()
    first = act(rep, lead, "convert", body, headers)
    assert first.status_code == 200, first.text
    after = counts(env, "A")
    # 응답을 못 받은 화면: 옛 If-Match(version) + 같은 키 + 같은 본문 → 412가 아니라 첫 응답 재생
    retry = act(rep, lead, "convert", body, headers)
    assert retry.status_code == 200, retry.text
    assert retry.json() == first.json() and retry.headers["ETag"] == first.headers["ETag"]
    assert counts(env, "A") == after
    # 같은 키로 다른 본문 → 422 IDEMPOTENCY_KEY_REUSED
    reused = act(rep, lead, "convert", convert_body(), headers)
    assert reused.status_code == 422 and reused.json()["code"] == "IDEMPOTENCY_KEY_REUSED"
    # 재생도 권한·범위를 다시 검사한다: 소유자가 바뀐 뒤 옛 소유자는 같은 키로도 404(범위 밖)
    rep2 = env.user("A", "rep2")

    def reassign(s: Any) -> None:
        from chz_crm.modules.sales.infrastructure.lead_models import Lead

        s.get(Lead, UUID(lead["id"])).owner_user_id = rep2.user_id

    env.run_as(rep.tenant, reassign)
    hidden = act(rep, lead, "convert", body, headers)
    assert hidden.status_code == 404, hidden.text


# ---------------------------------------------------------------- 동시 전환 (독립 커넥션)


def _race(env: Env, user: User, lead: dict[str, Any], bodies: list[dict[str, Any]]) -> list[Any]:
    """다른 트랜잭션이 `lead FOR UPDATE`를 쥔 동안 두 전환 요청(독립 세션·커넥션)을 보내고, 풀어 준다."""
    locked, release = threading.Event(), threading.Event()

    def hold(s: Any) -> None:
        s.execute(select(Lead).where(Lead.id == UUID(lead["id"])).with_for_update()).one()
        locked.set()
        assert release.wait(timeout=30)

    second_user = env.relogin(user)
    with ThreadPoolExecutor(max_workers=3) as pool:
        holder = pool.submit(lambda: env.run_as(user.tenant, hold))
        assert locked.wait(timeout=30)
        first = pool.submit(lambda: _convert(user, lead, bodies[0]))
        second = pool.submit(lambda: _convert(second_user, lead, bodies[1]))
        time.sleep(1.0)
        assert not first.done() and not second.done(), "두 전환 모두 lead 잠금을 기다려야 한다"
        release.set()
        holder.result(timeout=30)
        return [first.result(timeout=60), second.result(timeout=60)]


def test_concurrent_conversions_with_different_inputs_only_one_succeeds(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    before = counts(env, "A")
    results = _race(env, rep, lead, [convert_body(), convert_body()])
    statuses = sorted(r.status_code for r in results)
    assert statuses == [200, 409], [r.text for r in results]
    loser = next(r for r in results if r.status_code == 409)
    assert loser.json()["code"] == "ALREADY_CONVERTED"
    assert counts(env, "A") == (before[0] + 1, before[1] + 1, before[2] + 1)
    assert audit_actions(env, "A", lead["id"]).count("lead.convert") == 1


def test_concurrent_conversions_with_same_input_share_one_result(env: Env) -> None:
    rep = env.user("A", "rep")
    lead = qualified_lead(rep)
    before = counts(env, "A")
    body = convert_body()
    first, second = _race(env, rep, lead, [body, body])
    assert first.status_code == 200 and second.status_code == 200, (first.text, second.text)
    assert first.json()["conversion"] == second.json()["conversion"]
    assert counts(env, "A") == (before[0] + 1, before[1] + 1, before[2] + 1)
    assert audit_actions(env, "A", lead["id"]).count("lead.convert") == 1


# ---------------------------------------------------------------- 2개 기업 격리


def test_conversion_is_isolated_between_companies(env: Env) -> None:
    a_rep, b_manager = env.user("A", "rep"), env.user("B", "manager")
    lead = qualified_lead(a_rep)
    res = _convert(b_manager, lead, convert_body())
    assert res.status_code == 404 and res.json()["code"] == "NOT_FOUND"
    # 다른 기업 고객·담당자를 재사용 대상으로: 없는 것과 같은 404
    b_account = create_account(b_manager)
    b_contact = create_contact(b_manager, b_account["id"])
    cross_account = _convert(
        a_rep, lead, convert_body(account={"mode": "EXISTING", "accountId": b_account["id"]})
    )
    assert cross_account.status_code == 404, cross_account.text
    own = create_account(a_rep)
    before = counts(env, "A")
    cross_contact = _convert(
        a_rep,
        lead,
        convert_body(
            account={"mode": "EXISTING", "accountId": own["id"]},
            contact={"mode": "EXISTING", "contactId": b_contact["id"]},
        ),
    )
    assert cross_contact.status_code == 404, cross_contact.text
    _assert_untouched(env, a_rep, lead, before)


def test_inactive_member_owner_is_rejected(env: Env) -> None:
    manager, rep = env.user("A", "manager"), env.user("A", "rep")
    user_id, email = add_member(
        env.owner_engine,
        env.database,
        env.system_user_id,
        company_id=env.companies["A"],
        roles=(iam.RoleCode.SALES_REP,),
        prefix="lead-inactive",
    )
    login_client(env.app, email)
    env.run_as(
        manager.tenant,
        lambda s: iam.deactivate_membership(
            s, company_id=env.companies["A"], user_id=user_id, now=T0
        ),
    )
    lead = qualified_lead(rep)
    before = counts(env, "A")
    res = _convert(
        manager,
        lead,
        convert_body(contact={"mode": "NEW", "name": "x", "ownerUserId": str(user_id)}),
    )
    assert res.status_code == 409 and res.json()["code"] == "INACTIVE_ASSIGNEE", res.text
    _assert_untouched(env, rep, lead, before)
