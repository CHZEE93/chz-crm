"""V8 대시보드 집계(C-13) 테스트: 값·기간 경계(기업 시간대, 양끝 포함)·스코프·기업 격리·권한·422·견적 만료.

데이터는 모듈 시작 때 한 번 만든다(기업 A: 담당자 둘 + 관리자, 기업 B: 담당자 하나). 시각은 T0 고정이고
종료 시각은 경계 검사를 위해 core UPDATE로 정한다. 기업 시간대 Asia/Seoul(UTC+9).
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select, update
from sqlalchemy.engine import URL

from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.quotation.infrastructure.models import Quotation
from chz_crm.modules.sales import public as sales
from chz_crm.modules.sales.infrastructure.models import PipelineStage
from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity
from chz_crm.shared.model import new_id
from tests.customer.conftest import Env, User, build_env, create_account, if_match
from tests.quotation.conftest import create_opportunity, create_quotation, set_revision_status
from tests.quotation.transition_support import clock_at

PIPELINE = "/api/v1/reports/pipeline-summary"
CLOSE = "/api/v1/reports/close-performance"
OWNERS = "/api/v1/reports/owner-performance"
QUOTES = "/api/v1/reports/quotation-summary"
OPPS = "/api/v1/opportunities"


def utc(y: int, mo: int, d: int, h: int = 0, mi: int = 0, s: int = 0) -> datetime:
    return datetime(y, mo, d, h, mi, s, tzinfo=UTC)


@dataclass
class World:
    env: Env
    reasons: dict[str, UUID]  # 코드 → 사유 코드 값 id (company A)


def stage_id(env: Env, user: User, key: str) -> str:
    def fn(s: Any) -> UUID:
        value: UUID = s.scalar(select(PipelineStage.id).where(PipelineStage.stage_key == key))
        return value

    return str(env.run_as(user.tenant, fn))


def reason_id(env: Env, user: User, code: str) -> str:
    def fn(s: Any) -> UUID:
        value: UUID = s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == "LOSS_REASON", CodeValue.code == code)
        )
        return value

    return str(env.run_as(user.tenant, fn))


def new_opp(
    env: Env,
    user: User,
    amount: str | None,
    close: str | None = None,
    stage: str | None = None,
) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    if amount is not None:
        fields["expectedAmount"] = {"currency": "KRW", "amount": amount}
    if close is not None:
        fields["expectedCloseDate"] = close
    opp = create_opportunity(user, create_account(user)["id"], **fields)
    if stage is not None:
        res = user.post(
            f"{OPPS}/{opp['id']}/actions/change-stage",
            json={"stageId": stage_id(env, user, stage)},
            headers=if_match(opp["version"]),
        )
        assert res.status_code == 200, res.text
        opp = res.json()
    return opp


def set_closed_at(env: Env, user: User, opp_id: str, when: datetime) -> None:
    def fn(s: Any) -> None:
        s.execute(update(Opportunity).where(Opportunity.id == UUID(opp_id)).values(closed_at=when))

    env.run_as(user.tenant, fn)


def win(env: Env, user: User, opp: dict[str, Any], amount: str, when: datetime) -> None:
    def fn(s: Any) -> None:
        sales.mark_won(
            s, UUID(opp["id"]), won_quotation_revision_id=new_id(), won_amount=Decimal(amount)
        )

    env.run_as(user.tenant, fn)
    set_closed_at(env, user, opp["id"], when)


def lose(env: Env, user: User, opp: dict[str, Any], code: str, when: datetime) -> None:
    res = user.post(
        f"{OPPS}/{opp['id']}/actions/lose",
        json={"lossReasonCode": reason_id(env, user, code)},
        headers=if_match(opp["version"]),
    )
    assert res.status_code == 200, res.text
    set_closed_at(env, user, opp["id"], when)


@pytest.fixture(scope="module")
def world(test_db_url: URL) -> Iterator[World]:
    env = build_env(test_db_url)
    try:
        yield seed(env)
    finally:
        env.database.dispose()
        env.owner_engine.dispose()


def seed(env: Env) -> World:
    rep, rep2, mgr = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    rep_b = env.user("B", "rep")
    # 진행 기회
    new_opp(env, rep, "1000", "2026-12-10")  # r1 QUALIFICATION
    new_opp(env, rep, "2000", "2026-12-20", "PROPOSAL")  # r2
    new_opp(env, rep, "3000", "2026-12-31", "PROPOSAL")  # r3
    new_opp(env, rep, "500")  # r4 예상 수주일 없음
    new_opp(env, rep2, "10000", "2026-12-15", "PROPOSAL")
    new_opp(env, mgr, "100", "2026-12-12")
    new_opp(env, rep_b, "99999", "2026-12-12")
    # 종료: 경계는 기업 시간대(KST) 날짜 기준
    win(
        env, rep, new_opp(env, rep, "6000"), "7000", utc(2026, 12, 1, 14, 59, 59)
    )  # 12-01 23:59:59 KST
    win(
        env, rep, new_opp(env, rep, "2500"), "3000", utc(2026, 12, 1, 15, 0, 0)
    )  # 12-02 00:00:00 KST
    win(env, rep2, new_opp(env, rep2, "4000"), "5000", utc(2026, 12, 2, 1, 0, 0))  # 12-02
    win(
        env, rep, new_opp(env, rep, "800"), "900", utc(2026, 11, 30, 14, 59, 59)
    )  # 11-30 23:59:59 KST
    lose(env, rep, new_opp(env, rep, "4500"), "PRICE", utc(2026, 12, 2, 3, 0, 0))  # 12-02
    lose(env, rep2, new_opp(env, rep2, "1500"), "PRICE", utc(2026, 12, 2, 4, 0, 0))  # 12-02
    lose(env, rep, new_opp(env, rep, "700"), "COMPETITOR", utc(2026, 12, 3, 3, 0, 0))  # 12-03
    win(env, rep_b, new_opp(env, rep_b, "1"), "12345", utc(2026, 12, 1, 3, 0, 0))
    return World(env, {})


def get(user: User, path: str, **params: str) -> dict[str, Any]:
    res = user.get(path, **params)
    assert res.status_code == 200, res.text
    body: dict[str, Any] = res.json()
    return body


def stages(body: dict[str, Any]) -> dict[str, tuple[int, str]]:
    return {s["stageKey"]: (s["count"], s["amounts"][0]["amount"]) for s in body["stages"]}


# ---------------------------------------------------------------- 파이프라인


def test_pipeline_rep_sees_only_own_open_opportunities(world: World) -> None:
    body = get(world.env.user("A", "rep"), PIPELINE)
    assert stages(body) == {
        "QUALIFICATION": (2, "1500"),
        "PROPOSAL": (2, "5000"),
        "NEGOTIATION": (0, "0"),
    }
    assert body["totalCount"] == 4
    assert body["totalAmounts"] == [{"currency": "KRW", "amount": "6500"}]
    assert body["definition"] and body["asOf"]


def test_pipeline_manager_sees_company_but_not_other_company(world: World) -> None:
    body = get(world.env.user("A", "manager"), PIPELINE)
    assert stages(body) == {
        "QUALIFICATION": (3, "1600"),
        "PROPOSAL": (3, "15000"),
        "NEGOTIATION": (0, "0"),
    }
    assert body["totalAmounts"][0]["amount"] == "16600"
    other = get(world.env.user("B", "manager"), PIPELINE)
    assert other["totalCount"] == 1 and other["totalAmounts"][0]["amount"] == "99999"


def test_pipeline_expected_close_date_filter_is_inclusive(world: World) -> None:
    rep = world.env.user("A", "rep")
    body = get(rep, PIPELINE, **{"from": "2026-12-10", "to": "2026-12-20"})
    assert stages(body)["QUALIFICATION"] == (1, "1000")  # 12-10 포함
    assert stages(body)["PROPOSAL"] == (1, "2000")  # 12-20 포함, 12-31·날짜 없음 제외
    assert body["periodFrom"] == "2026-12-10" and body["periodTo"] == "2026-12-20"
    only_from = get(rep, PIPELINE, **{"from": "2026-12-20"})
    assert stages(only_from)["PROPOSAL"] == (2, "5000") and stages(only_from)["QUALIFICATION"] == (
        0,
        "0",
    )
    only_to = get(rep, PIPELINE, to="2026-12-09")
    assert only_to["totalCount"] == 0


# ---------------------------------------------------------------- 성공/실패


def test_close_performance_period_boundaries_use_company_timezone(world: World) -> None:
    rep = world.env.user("A", "rep")
    day1 = get(rep, CLOSE, **{"from": "2026-12-01", "to": "2026-12-01"})
    assert day1["won"] == {"count": 1, "amounts": [{"currency": "KRW", "amount": "7000"}]}
    assert day1["lost"]["count"] == 0 and day1["successRate"] == "1.0000"
    day2 = get(rep, CLOSE, **{"from": "2026-12-02", "to": "2026-12-02"})
    assert day2["won"] == {"count": 1, "amounts": [{"currency": "KRW", "amount": "3000"}]}
    assert day2["lost"] == {"count": 1, "amounts": [{"currency": "KRW", "amount": "4500"}]}
    assert day2["successRate"] == "0.5000"
    both = get(rep, CLOSE, **{"from": "2026-12-01", "to": "2026-12-02"})
    assert both["won"]["count"] == 2 and both["won"]["amounts"][0]["amount"] == "10000"
    assert both["successRate"] == "0.6667"


def test_close_performance_empty_period_has_null_rate(world: World) -> None:
    body = get(world.env.user("A", "rep"), CLOSE, **{"from": "2027-01-01", "to": "2027-01-31"})
    assert body["won"]["count"] == 0 and body["lost"]["count"] == 0
    assert body["successRate"] is None and body["lostReasons"] == []


def test_close_performance_lost_reasons_and_manager_scope(world: World) -> None:
    mgr = world.env.user("A", "manager")
    body = get(mgr, CLOSE, **{"from": "2026-12-01", "to": "2026-12-31"})
    assert body["won"]["count"] == 3 and body["won"]["amounts"][0]["amount"] == "15000"
    assert body["lost"]["count"] == 3
    reasons = {r["code"]: r["count"] for r in body["lostReasons"]}
    assert reasons == {"PRICE": 2, "COMPETITOR": 1}
    assert body["lostReasons"][0]["code"] == "PRICE"
    rep_body = get(world.env.user("A", "rep"), CLOSE, **{"from": "2026-12-01", "to": "2026-12-31"})
    assert {r["code"]: r["count"] for r in rep_body["lostReasons"]} == {"PRICE": 1, "COMPETITOR": 1}
    other = get(world.env.user("B", "manager"), CLOSE)
    assert other["won"]["count"] == 1 and other["won"]["amounts"][0]["amount"] == "12345"


# ---------------------------------------------------------------- 담당자별


def test_owner_performance_attributes_to_closing_owner(world: World) -> None:
    env = world.env
    mgr, rep, rep2 = env.user("A", "manager"), env.user("A", "rep"), env.user("A", "rep2")
    body = get(mgr, OWNERS, **{"from": "2026-12-01", "to": "2026-12-31"})
    rows = {o["user"]["id"]: o for o in body["owners"]}
    assert rows[str(rep.user_id)]["wonCount"] == 2
    assert rows[str(rep.user_id)]["wonAmounts"] == [{"currency": "KRW", "amount": "10000"}]
    assert rows[str(rep.user_id)]["openCount"] == 4
    assert rows[str(rep2.user_id)]["wonCount"] == 1 and rows[str(rep2.user_id)]["openCount"] == 1
    assert rows[str(mgr.user_id)]["wonCount"] == 0 and rows[str(mgr.user_id)]["openCount"] == 1
    assert body["owners"][0]["wonCount"] >= body["owners"][-1]["wonCount"]
    own = get(rep, OWNERS, **{"from": "2026-12-01", "to": "2026-12-31"})
    assert [o["user"]["id"] for o in own["owners"]] == [str(rep.user_id)]


# ---------------------------------------------------------------- 견적 현황


def test_quotation_summary_applies_expiry_and_scope(world: World) -> None:
    env = world.env
    rep, rep2, mgr = env.user("A", "rep"), env.user("A", "rep2"), env.user("A", "manager")
    base = get(mgr, QUOTES)
    assert base["statuses"][0]["status"] == "DRAFT" and base["totalCount"] == 0
    sent = create_quotation(rep, new_opp(env, rep, "1"), validUntil="2026-12-05")
    create_quotation(rep, new_opp(env, rep, "1"))  # DRAFT
    create_quotation(rep2, new_opp(env, rep2, "1"), validUntil="2026-12-05")
    set_revision_status(env, rep, sent["id"], 1, "SENT")

    def counts(user: User) -> dict[str, int]:
        return {s["status"]: s["count"] for s in get(user, QUOTES)["statuses"]}

    assert counts(rep)["SENT"] == 1 and counts(rep)["DRAFT"] == 1 and counts(rep)["EXPIRED"] == 0
    assert counts(mgr)["DRAFT"] == 2
    with clock_at(env, utc(2026, 12, 5, 14, 59, 59)):  # 유효일 12-05 마지막 초(KST)
        assert counts(env.relogin(rep))["SENT"] == 1
    with clock_at(env, utc(2026, 12, 5, 15, 0, 0)):  # 12-06 00:00 KST = 만료
        after = counts(env.relogin(rep))
        assert after["EXPIRED"] == 1 and after["SENT"] == 0 and after["DRAFT"] == 1
        assert get(env.relogin(rep), QUOTES)["totalCount"] == 2
    assert counts(env.user("B", "manager"))["DRAFT"] == 0

    def stored(s: Any) -> str:
        value: str = s.scalar(
            select(Quotation.latest_status).where(Quotation.id == UUID(sent["id"]))
        )
        return value

    assert env.run_as(rep.tenant, stored) == "SENT"  # 조회는 저장 상태를 바꾸지 않는다


# ---------------------------------------------------------------- 권한·오류


@pytest.mark.parametrize("path", [PIPELINE, CLOSE, OWNERS, QUOTES])
def test_roles_without_report_read_get_403(world: World, path: str) -> None:
    for key in ("admin", "integration"):
        assert world.env.user("A", key).get(path).status_code == 403


@pytest.mark.parametrize("path", [PIPELINE, CLOSE, OWNERS])
def test_invalid_period_is_422(world: World, path: str) -> None:
    rep = world.env.user("A", "rep")
    reversed_ = rep.get(path, **{"from": "2026-12-31", "to": "2026-12-01"})
    assert reversed_.status_code == 422
    assert reversed_.json()["errors"][0]["field"] == "from"
    assert reversed_.json()["errors"][0]["code"] == "OUT_OF_RANGE"
    bad = rep.get(path, **{"from": "12/01/2026"})
    assert bad.status_code == 422
    assert bad.json()["errors"][0]["code"] == "INVALID_FORMAT"


def test_unauthenticated_is_401(world: World) -> None:
    from fastapi.testclient import TestClient

    assert TestClient(world.env.app).get(PIPELINE).status_code == 401
