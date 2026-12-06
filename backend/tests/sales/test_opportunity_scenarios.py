"""V3 필수 시나리오: 상태×행위 API 전수, 동시 전이, 보관↔기회 생성 경합, 재종료 실적(DE 인수 기준 F 예시 X·Y),
Kanban·목록 건수 일치, 2개 기업 격리, 동기 훅(보관 가드·코드 사용·기준 통화·고객 탭 건수)."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import update

from chz_crm.composition import build_hook_registry
from chz_crm.modules.customer.application import accounts as account_service
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales import public as sales
from chz_crm.modules.sales.application import opportunities as service
from chz_crm.modules.sales.application.opportunity_dto import (
    ChangeStageIn,
    LoseIn,
    OpportunityCreateIn,
    ReopenIn,
)
from chz_crm.modules.sales.infrastructure.models import PipelineStage
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.sales.conftest import (
    OPPS,
    Env,
    User,
    act,
    code_id,
    create_account,
    create_opportunity,
    if_match,
    stage_ids,
)

ACCOUNTS = "/api/v1/accounts"


def _auth(user: User, *roles: iam.RoleCode) -> iam.Authorization:
    return iam.Authorization(
        company_id=user.company_id,
        user_id=user.user_id,
        roles=frozenset(r.value for r in roles),
        grants=iam.grants_of_roles(roles),
    )


def _run_at(env: Env, user: User, when: datetime, fn: Callable[[Any], Any]) -> Any:
    return env.database.unit_of_work(now=when, tenant=user.tenant).run(fn)


def _win(
    env: Env, user: User, opp_id: str, amount: str = "1000", when: datetime | None = None
) -> None:
    _run_at(
        env,
        user,
        when or datetime(2026, 11, 30, tzinfo=UTC),
        lambda s: sales.mark_won(
            s, UUID(opp_id), won_quotation_revision_id=new_id(), won_amount=Decimal(amount)
        ),
    )


# ---------------------------------------------------------------- 상태 × 행위 API 전수


def _in_status(env: Env, status: str) -> dict[str, Any]:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    opp = create_opportunity(rep, create_account(rep)["id"])
    if status == "LOST":
        res = act(rep, opp, "lose", {"lossReasonCode": code_id(env, rep, "LOSS_REASON", "PRICE")})
        assert res.status_code == 200, res.text
    elif status == "WON":
        _win(env, rep, opp["id"])
    body: dict[str, Any] = manager.get(f"{OPPS}/{opp['id']}").json()
    assert body["status"] == status
    return body


#: 상태별 기대 (행위 → HTTP). 종결은 409 INVALID_STATE_TRANSITION. 이관은 상태와 무관(종료 실적은 남는다).
EXPECTED = {
    "OPEN": {
        "advance": 200,
        "regress": 200,
        "lose": 200,
        "reopen": 409,
        "transfer": 200,
        "patch": 200,
    },
    "LOST": {
        "advance": 409,
        "regress": 409,
        "lose": 409,
        "reopen": 200,
        "transfer": 200,
        "patch": 409,
    },
    "WON": {
        "advance": 409,
        "regress": 409,
        "lose": 409,
        "reopen": 409,
        "transfer": 200,
        "patch": 409,
    },
}


@pytest.mark.parametrize("status", ["OPEN", "LOST", "WON"])
@pytest.mark.parametrize("action", ["advance", "regress", "lose", "reopen", "transfer", "patch"])
def test_status_action_matrix(env: Env, status: str, action: str) -> None:
    manager = env.user("A", "manager")
    stages = stage_ids(manager)
    opp = _in_status(env, status)
    if status == "OPEN" and action == "regress":
        moved = act(manager, opp, "change-stage", {"stageId": stages["NEGOTIATION"]})
        assert moved.status_code == 200
        opp = moved.json()
    calls = {
        "advance": lambda: act(manager, opp, "change-stage", {"stageId": stages["PROPOSAL"]}),
        "regress": lambda: act(
            manager, opp, "change-stage", {"stageId": stages["QUALIFICATION"], "reason": "역행"}
        ),
        "lose": lambda: act(
            manager, opp, "lose", {"lossReasonCode": code_id(env, manager, "LOSS_REASON", "PRICE")}
        ),
        "reopen": lambda: act(manager, opp, "reopen", {"reason": "재개 사유"}),
        "transfer": lambda: act(
            manager, opp, "transfer", {"ownerUserId": str(env.user("A", "rep2").user_id)}
        ),
        "patch": lambda: manager.patch(
            f"{OPPS}/{opp['id']}", json={"name": "바꾼 이름"}, headers=if_match(opp["version"])
        ),
    }
    res = calls[action]()
    want = EXPECTED[status][action]
    assert res.status_code == want, res.text
    after = manager.get(f"{OPPS}/{opp['id']}").json()
    if want == 409:
        assert res.json()["code"] == "INVALID_STATE_TRANSITION"
        assert res.json()["nextAction"] == "RELOAD"
        # 거부 시 기존 단계·상태·버전 유지
        assert (after["status"], after["stage"]["id"], after["version"]) == (
            opp["status"],
            opp["stage"]["id"],
            opp["version"],
        )
    if status == "WON":
        assert after["status"] == "WON" and after["closedAt"] is not None


def test_win_records_close_and_is_terminal(env: Env) -> None:
    rep = env.user("A", "rep")
    opp = create_opportunity(rep, create_account(rep)["id"])
    _win(env, rep, opp["id"], amount="200000")
    won = rep.get(f"{OPPS}/{opp['id']}").json()
    assert won["stage"]["stageKey"] == "WON"
    assert won["wonAmount"] == {"currency": "KRW", "amount": "200000"}
    assert won["closedOwner"]["id"] == str(rep.user_id)
    assert won["wonQuotationRevisionId"] is not None
    # 수정·단계 이동·실패 처리는 불가, 활동 기록은 가능(V4-BE-b), 새 Task·새 견적(V6)은 불가
    assert [a["enabled"] for a in won["availableActions"]] == [
        False,
        False,
        False,
        True,
        False,
        False,
    ]
    with pytest.raises(Exception) as info:
        _win(env, rep, opp["id"])
    assert getattr(info.value, "status", None) == 409


# ---------------------------------------------------------------- 동시 전이 (독립 커넥션)


def _concurrently(*calls: Callable[[], Any]) -> list[Any]:
    barrier = threading.Barrier(len(calls))
    results: list[Any] = [None] * len(calls)

    def run(i: int, fn: Callable[[], Any]) -> None:
        barrier.wait()
        results[i] = fn()

    threads = [threading.Thread(target=run, args=(i, fn)) for i, fn in enumerate(calls)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(60)
    return results


def test_concurrent_transitions_only_one_succeeds(env: Env) -> None:
    rep = env.user("A", "rep")
    other = env.relogin(rep)  # 같은 사용자의 별도 세션·별도 DB 커넥션
    stages = stage_ids(rep)
    reason = code_id(env, rep, "LOSS_REASON", "PRICE")
    for _ in range(3):
        opp = create_opportunity(rep, create_account(rep)["id"])
        first, second = _concurrently(
            lambda opp=opp: act(rep, opp, "change-stage", {"stageId": stages["PROPOSAL"]}),
            lambda opp=opp: act(other, opp, "lose", {"lossReasonCode": reason}),
        )
        codes = sorted([first.status_code, second.status_code])
        assert codes[0] == 200 and codes[1] in (409, 412), (first.text, second.text)
        assert codes.count(200) == 1
        final = rep.get(f"{OPPS}/{opp['id']}").json()
        assert final["version"] == opp["version"] + 1
        history = rep.get(f"{OPPS}/{opp['id']}/stage-history").json()["items"]
        assert len(history) == 1


# ---------------------------------------------------------------- 보관 ↔ 기회 생성 경합 (account 행 잠금)


def test_open_opportunity_blocks_archive_and_lists_related(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    account = create_account(rep)
    opp = create_opportunity(rep, account["id"])
    res = manager.post(f"{ACCOUNTS}/{account['id']}/actions/archive", headers=if_match(1))
    assert res.status_code == 409
    body = res.json()
    assert body["code"] == "ACCOUNT_HAS_OPEN_WORK"
    assert body["related"] == [
        {
            "type": "opportunity",
            "id": opp["id"],
            "label": f"{opp['opportunityNumber']} {opp['name']}",
        }
    ]
    # 같은 기업이지만 그 기회를 볼 수 없는 영업 담당자(rep2)에게는 거부만, 관련 목록은 비어 있다
    rep2 = env.user("A", "rep2")
    shared = create_account(rep2)
    create_opportunity(manager, shared["id"])  # 관리자 소유 기회
    blocked = rep2.post(f"{ACCOUNTS}/{shared['id']}/actions/archive", headers=if_match(1))
    assert blocked.status_code == 409
    assert blocked.json()["related"] == []
    # 종료(LOST)되면 보관할 수 있다
    lost = act(rep, opp, "lose", {"lossReasonCode": code_id(env, rep, "LOSS_REASON", "PRICE")})
    assert lost.status_code == 200
    ok = manager.post(f"{ACCOUNTS}/{account['id']}/actions/archive", headers=if_match(1))
    assert ok.status_code == 200, ok.text
    # 보관 고객의 Lost 기회는 재개할 수 없다(열린 기회가 다시 생기지 않게)
    reopen = act(manager, lost.json(), "reopen", {"reason": "재개"})
    assert reopen.status_code == 409
    assert reopen.json()["code"] == "ACCOUNT_ARCHIVED"


def _in_thread(fn: Callable[[], Any]) -> tuple[threading.Thread, list[Any]]:
    out: list[Any] = []
    thread = threading.Thread(target=lambda: out.append(fn()))
    thread.start()
    return thread, out


def test_archive_holding_account_lock_rejects_concurrent_create(env: Env) -> None:
    """보관(account FOR UPDATE)이 진행 중이면 기회 생성(account FOR SHARE)이 기다렸다가 보관 결과를 보고 거부된다."""
    manager = env.user("A", "manager")
    rep = env.user("A", "rep")
    account = create_account(rep)
    auth = _auth(manager, iam.RoleCode.SALES_MANAGER)
    holder: dict[str, Any] = {}

    def archive(s: Any) -> None:
        target = account_service.load_for_command(s, auth, UUID(account["id"]), "account.archive")
        thread, out = _in_thread(
            lambda: rep.post(OPPS, json={"accountId": account["id"], "name": "경합 기회"})
        )
        holder.update(thread=thread, out=out)
        time.sleep(1.0)
        assert thread.is_alive(), "기회 생성이 account 잠금을 기다려야 한다"
        now = datetime(2026, 11, 30, tzinfo=UTC)
        account_service.archive_account(s, build_hook_registry(), auth, target, now)

    env.run_as(manager.tenant, archive)
    holder["thread"].join(30)
    res = holder["out"][0]
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "ACCOUNT_ARCHIVED"


def test_create_holding_account_share_lock_blocks_concurrent_archive(env: Env) -> None:
    """기회 생성(account FOR SHARE)이 진행 중이면 보관(account FOR UPDATE)이 기다렸다가 열린 기회를 보고 거부된다."""
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    account = create_account(rep)
    auth = _auth(rep, iam.RoleCode.SALES_REP)
    holder: dict[str, Any] = {}

    def create(s: Any) -> None:
        body = OpportunityCreateIn.model_validate({"accountId": account["id"], "name": "선점 기회"})
        service.create_opportunity(s, auth, body, allocate_number=lambda: f"T-{new_id().hex[-10:]}")
        thread, out = _in_thread(
            lambda: manager.post(f"{ACCOUNTS}/{account['id']}/actions/archive", headers=if_match(1))
        )
        holder.update(thread=thread, out=out)
        time.sleep(1.0)
        assert thread.is_alive(), "보관이 account 공유 잠금을 기다려야 한다"

    env.run_as(rep.tenant, create)
    holder["thread"].join(30)
    res = holder["out"][0]
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "ACCOUNT_HAS_OPEN_WORK"
    assert rep.get(f"{ACCOUNTS}/{account['id']}").json()["status"] == "ACTIVE"


# ---------------------------------------------------------------- 재종료·이관 실적 (DE 인수 기준 F 예시 X·Y)


def _nov(day: int) -> datetime:
    return datetime(2026, 11, day, 3, 0, tzinfo=UTC)


def _closed(user: User, owner: User, status: str) -> int:
    res = user.get(
        OPPS,
        status=status,
        closedOwnerUserId=str(owner.user_id),
        **{"closedAt[gte]": "2026-10-31T15:00:00Z", "closedAt[lt]": "2026-11-30T15:00:00Z"},
    )
    assert res.status_code == 200, res.text
    return int(res.json()["total"])


def _open_summary(user: User, owner: User) -> tuple[int, str]:
    res = user.get(f"{OPPS}/stage-summary", status="OPEN", ownerUserId=str(owner.user_id))
    assert res.status_code == 200, res.text
    body = res.json()
    amount = sum(Decimal(i["expectedAmount"]["amount"]) for i in body["items"])
    return body["total"], str(amount)


def test_reclose_and_transfer_performance_example_x(env: Env) -> None:
    """X: A 담당 150,000. 11/10 Lost → 11/11 재개 → 11/12 B 이관 → 11/13 제안 이동 → 11/20 Lost 재종료.
    Y: B가 11/24 수락한 200,000 Won. 11월 B 실적 Won 1·Lost 1, A Lost 0."""
    manager = env.user("A", "manager")
    owner_a, owner_b = env.user("A", "rep"), env.user("A", "rep2")
    rep_auth = _auth(owner_a, iam.RoleCode.SALES_REP)
    mgr_auth = _auth(manager, iam.RoleCode.SALES_MANAGER)
    account = create_account(manager)
    # 다른 테스트의 기회와 섞이지 않게 이 시나리오 전용 소유자로 본다: 시작 시점 건수를 기준선으로
    base_a_lost, base_b_lost = _closed(manager, owner_a, "LOST"), _closed(manager, owner_b, "LOST")
    base_b_won = _closed(manager, owner_b, "WON")
    base_a_open, _ = _open_summary(manager, owner_a)
    base_b_open, _ = _open_summary(manager, owner_b)

    x = create_opportunity(
        owner_a,
        account["id"],
        expectedAmount={"currency": "KRW", "amount": "150000"},
        expectedCloseDate="2026-11-25",
    )
    xid = UUID(x["id"])
    price = UUID(code_id(env, owner_a, "LOSS_REASON", "PRICE"))
    proposal = UUID(stage_ids(manager)["PROPOSAL"])

    def lose(s: Any, auth: iam.Authorization) -> None:
        target = service.load_for_command(s, auth, xid, "opportunity.lose")
        service.lose(
            s,
            target,
            LoseIn.model_validate({"lossReasonCode": str(price)}),
            hooks=build_hook_registry(),
            authorization=auth,
        )

    _run_at(env, owner_a, _nov(10), lambda s: lose(s, rep_auth))
    assert _closed(manager, owner_a, "LOST") == base_a_lost + 1
    assert _open_summary(manager, owner_a)[0] == base_a_open

    def reopen(s: Any) -> None:
        target = service.load_for_command(s, mgr_auth, xid, "opportunity.reopen", lock_account=True)
        service.reopen(s, target, ReopenIn.model_validate({"reason": "고객 재검토"}))

    _run_at(env, manager, _nov(11), reopen)
    assert _closed(manager, owner_a, "LOST") == base_a_lost
    assert _open_summary(manager, owner_a)[0] == base_a_open + 1

    def transfer(s: Any) -> None:
        target = service.load_for_command(
            s, mgr_auth, xid, "opportunity.transfer", new_owner=owner_b.user_id
        )
        service.transfer(s, target, owner_b.user_id, hooks=build_hook_registry())

    _run_at(env, manager, _nov(12), transfer)

    def move(s: Any) -> None:
        target = service.load_for_command(s, mgr_auth, xid, "opportunity.change_stage")
        service.change_stage(s, target, ChangeStageIn.model_validate({"stageId": str(proposal)}))

    _run_at(env, manager, _nov(13), move)
    assert _open_summary(manager, owner_a)[0] == base_a_open
    b_open, _ = _open_summary(manager, owner_b)
    assert b_open == base_b_open + 1
    proposal_items = manager.get(
        OPPS, stageId=str(proposal), ownerUserId=str(owner_b.user_id), status="OPEN"
    ).json()["items"]
    assert x["id"] in {i["id"] for i in proposal_items}

    _run_at(env, manager, _nov(20), lambda s: lose(s, mgr_auth))
    assert _closed(manager, owner_b, "LOST") == base_b_lost + 1
    assert _closed(manager, owner_a, "LOST") == base_a_lost
    assert _open_summary(manager, owner_b)[0] == base_b_open

    # Y: B가 11/24 수락(200,000)
    y = create_opportunity(owner_b, account["id"])
    _win(env, owner_b, y["id"], amount="200000", when=_nov(24))
    assert _closed(manager, owner_b, "WON") == base_b_won + 1
    final_x = manager.get(f"{OPPS}/{x['id']}").json()
    assert final_x["closedOwner"]["id"] == str(owner_b.user_id)
    assert final_x["closedAt"].startswith("2026-11-20")
    history = manager.get(f"{OPPS}/{x['id']}/stage-history").json()["items"]
    assert [h["transition"] for h in history] == ["LOSE", "REOPEN", "TRANSFER", "ADVANCE", "LOSE"]
    assert [h["owner"]["id"] for h in history] == [
        str(owner_a.user_id),
        str(owner_a.user_id),
        str(owner_b.user_id),
        str(owner_b.user_id),
        str(owner_b.user_id),
    ]
    # 종료 후 이관해도 종료 실적은 종료 시 담당자(B)에 남는다
    after_close = manager.get(f"{OPPS}/{x['id']}").json()
    moved = act(manager, after_close, "transfer", {"ownerUserId": str(owner_a.user_id)})
    assert moved.status_code == 200
    assert moved.json()["closedOwner"]["id"] == str(owner_b.user_id)
    assert _closed(manager, owner_b, "LOST") == base_b_lost + 1
    assert _closed(manager, owner_a, "LOST") == base_a_lost


# ---------------------------------------------------------------- Kanban(단계별 목록·요약) = 목록


def test_kanban_columns_match_list(env: Env) -> None:
    manager = env.user("A", "manager")
    stages = stage_ids(manager)
    owner = env.user("A", "rep2")
    account = create_account(manager)
    tag = f"칸반 {new_id().hex[-6:]}"
    created = []
    for i, key in enumerate(["QUALIFICATION", "PROPOSAL", "PROPOSAL", "NEGOTIATION"]):
        opp = create_opportunity(
            manager,
            account["id"],
            name=f"{tag} {i}",
            ownerUserId=str(owner.user_id),
            expectedAmount={"currency": "KRW", "amount": str(1000 * (i + 1))},
        )
        if key != "QUALIFICATION":
            opp = act(manager, opp, "change-stage", {"stageId": stages[key]}).json()
        created.append(opp)
    lost = act(
        manager,
        created[0],
        "lose",
        {"lossReasonCode": code_id(env, manager, "LOSS_REASON", "PRICE")},
    )
    assert lost.status_code == 200

    filters = {"q": tag, "status": "OPEN"}
    listed = manager.get(OPPS, pageSize="200", **filters).json()
    summary = manager.get(f"{OPPS}/stage-summary", **filters).json()
    assert summary["total"] == listed["total"] == 3
    by_stage = {i["stage"]["stageKey"]: i for i in summary["items"]}
    # OPEN 필터라 종결 범주(성공·실패) 단계는 응답에서 빠진다(V3-BE-b). 진행 단계는 0건 포함, 정렬 순
    assert list(by_stage) == ["QUALIFICATION", "PROPOSAL", "NEGOTIATION"]
    column_total = 0
    for key in ("QUALIFICATION", "PROPOSAL", "NEGOTIATION"):
        column = manager.get(OPPS, stageId=stages[key], pageSize="200", **filters).json()
        column_total += column["total"]
        assert by_stage[key]["count"] == column["total"]
        amount = sum(Decimal(i["expectedAmount"]["amount"]) for i in column["items"])
        assert Decimal(by_stage[key]["expectedAmount"]["amount"]) == amount
    assert column_total == listed["total"]
    assert {i["id"] for i in listed["items"]} == {o["id"] for o in created[1:]}
    # 단계 요약도 목록과 같은 범위: 영업 담당자(rep)는 rep2 소유 기회를 세지 않는다
    rep_summary = env.user("A", "rep").get(f"{OPPS}/stage-summary", **filters).json()
    assert rep_summary["total"] == 0
    # 고객 단건 탭 건수 = 같은 필터 목록 total (api §5)
    detail = manager.get(f"{ACCOUNTS}/{account['id']}").json()
    open_total = manager.get(OPPS, accountId=account["id"], status="OPEN").json()["total"]
    assert detail["relatedCounts"]["openOpportunities"] == open_total == 3
    admin_view = env.user("A", "admin").get(f"{ACCOUNTS}/{account['id']}").json()
    assert (
        admin_view["relatedCounts"]["openOpportunities"] is None
    )  # 운영 관리자: 기회 읽기 권한 없음


# ---------------------------------------------------------------- 2개 기업 격리


def test_two_company_isolation(env: Env) -> None:
    a_manager, b_manager = env.user("A", "manager"), env.user("B", "manager")
    a_opp = create_opportunity(a_manager, create_account(a_manager)["id"])
    b_opp = create_opportunity(b_manager, create_account(b_manager)["id"])
    missing = b_manager.get(f"{OPPS}/{new_id()}")
    other = b_manager.get(f"{OPPS}/{a_opp['id']}")
    assert other.status_code == missing.status_code == 404
    strip = lambda body: {k: v for k, v in body.items() if k != "traceId"}  # noqa: E731
    assert strip(other.json()) == strip(missing.json())
    assert b_manager.get(f"{OPPS}/{a_opp['id']}/stage-history").status_code == 404
    for verb, body in (
        ("change-stage", {"stageId": a_opp["stage"]["id"]}),
        ("transfer", {"ownerUserId": str(b_manager.user_id)}),
    ):
        assert act(b_manager, a_opp, verb, body).status_code == 404
    ids = {i["id"] for i in b_manager.get(OPPS, pageSize="200").json()["items"]}
    assert a_opp["id"] not in ids and b_opp["id"] in ids
    # 다른 기업의 단계·손실 사유 id는 이 기업에서 쓸 수 없다
    a_stage = stage_ids(a_manager)["PROPOSAL"]
    wrong_stage = act(b_manager, b_opp, "change-stage", {"stageId": a_stage})
    assert wrong_stage.status_code == 422
    assert wrong_stage.json()["errors"][0]["field"] == "stageId"
    a_reason = code_id(env, a_manager, "LOSS_REASON", "PRICE")
    wrong_reason = act(b_manager, b_opp, "lose", {"lossReasonCode": a_reason})
    assert wrong_reason.status_code == 422
    assert wrong_reason.json()["errors"][0]["field"] == "lossReasonCode"


# ---------------------------------------------------------------- 재개: 직전 단계 비활성


def test_reopen_with_inactive_last_stage_requires_target(env: Env) -> None:
    rep, manager = env.user("A", "rep"), env.user("A", "manager")
    stages = stage_ids(manager)
    opp = create_opportunity(rep, create_account(rep)["id"])
    opp = act(rep, opp, "change-stage", {"stageId": stages["PROPOSAL"]}).json()
    lost = act(rep, opp, "lose", {"lossReasonCode": code_id(env, rep, "LOSS_REASON", "PRICE")})
    opp = lost.json()

    def set_active(active: bool) -> None:
        env.run_as(
            manager.tenant,
            lambda s: s.execute(
                update(PipelineStage)
                .where(PipelineStage.id == UUID(stages["PROPOSAL"]))
                .values(is_active=active)
            ),
        )

    set_active(False)
    try:
        need = act(manager, opp, "reopen", {"reason": "재검토"})
        assert need.status_code == 422
        assert need.json()["errors"][0] == {
            "field": "targetStageId",
            "code": "REQUIRED",
            "message": "직전 진행 단계를 쓸 수 없습니다. 재개할 진행 단계를 선택해 주세요.",
        }
        bad = act(manager, opp, "reopen", {"reason": "재검토", "targetStageId": stages["WON"]})
        assert bad.status_code == 422
        ok = act(
            manager, opp, "reopen", {"reason": "재검토", "targetStageId": stages["NEGOTIATION"]}
        )
        assert ok.status_code == 200, ok.text
        assert ok.json()["stage"]["stageKey"] == "NEGOTIATION"
    finally:
        set_active(True)


# ---------------------------------------------------------------- 동기 훅: 코드 사용·기준 통화


def test_base_currency_locked_when_amounts_exist(env: Env) -> None:
    manager = env.user("B", "manager")
    hooks = build_hook_registry()
    create_opportunity(
        manager,
        create_account(manager)["id"],
        expectedAmount={"currency": "KRW", "amount": "1000"},
    )

    def change(s: Any) -> None:
        iam.update_company_settings(s, hooks, company_id=manager.company_id, base_currency="USD")

    with pytest.raises(iam.ReferenceDataError) as info:
        env.run_as(TenantContext(company_id=manager.company_id, user_id=manager.user_id), change)
    assert info.value.code == iam.BASE_CURRENCY_LOCKED


def test_loss_reason_usage_guard_counts_current_and_history(env: Env) -> None:
    """손실 사유 코드셋은 시스템 코드셋이라 삭제 자체가 막히지만(F-08), 사용 여부 훅은 기회와 이력을 모두 본다."""
    manager = env.user("A", "manager")
    guard = sales.loss_reason_code_usage_guard()
    reason = UUID(code_id(env, manager, "LOSS_REASON", "COMPETITOR"))
    unused = UUID(code_id(env, manager, "LOSS_REASON", "HOLD"))

    def check(code: UUID, code_set: str = "LOSS_REASON") -> Any:
        return env.run_as(
            manager.tenant,
            lambda s: guard.check(s, code_set_code=code_set, code_value_id=code),
        )

    assert check(unused) is None
    opp = create_opportunity(manager, create_account(manager)["id"])
    lost = act(manager, opp, "lose", {"lossReasonCode": str(reason)})
    assert lost.status_code == 200
    # 재개해도(현재 사유가 지워져도) 이력에 남아 사용 중
    assert act(manager, lost.json(), "reopen", {"reason": "재검토"}).status_code == 200
    rejection = check(reason)
    assert rejection is not None and rejection.code == iam.CODE_IN_USE
    assert check(reason, "ACCOUNT_CLASS") is None
    # 등록 확인: composition이 sales 구현을 iam 훅에 등록했다
    assert "sales" in build_hook_registry().providers(iam.CODE_USAGE_GUARD)
