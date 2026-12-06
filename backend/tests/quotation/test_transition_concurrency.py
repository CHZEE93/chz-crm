"""V6 견적 C-09 동시성 (rules §3.2 잠금표, dm §3.3 만료 1회). 독립 커넥션·스레드로 경합을 만든다. 가상 데이터.

- 같은 개정의 동시 전이 2건 → 1건만 성공(뒤 요청은 잠금 대기 후 바뀐 버전·상태로 412/409).
- 만료본에 동시 명령 2건 → 만료 이력 1건.
- 발송(`opportunity FOR SHARE`)과 단계 역행(`opportunity FOR UPDATE`)은 직렬화된다 — 역행이 먼저 커밋되면 발송 거부.
- Lost(`opportunity FOR UPDATE`)와 제출(`opportunity FOR SHARE`)은 직렬화된다 — Lost 기회에 열린 견적이 남지 않는다.
"""

from __future__ import annotations

import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import UUID

import pytest
from httpx import Response
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.shared.db_roles import APP_ROLE
from chz_crm.shared.tenancy import set_db_company_context
from tests.conftest import role_url
from tests.quotation.conftest import OPPS, Env, User, if_match, raw
from tests.quotation.test_concurrency import _wait_until_blocked
from tests.quotation.transition_support import (
    act,
    history,
    new_quote,
    prepare,
    revision,
    stored,
)
from tests.sales.conftest import code_id, stage_ids


@pytest.fixture(scope="module")
def app_engine_t(test_db_url: URL) -> Any:
    engine = create_engine(role_url(test_db_url, APP_ROLE), poolclass=NullPool)
    yield engine
    engine.dispose()


def _race(*calls: Any) -> list[Response]:
    barrier = threading.Barrier(len(calls))

    def go(call: Any) -> Response:
        barrier.wait()
        result: Response = call()
        return result

    with ThreadPoolExecutor(max_workers=len(calls)) as pool:
        return list(pool.map(go, calls))


def test_two_concurrent_transitions_on_one_revision_only_one_succeeds(env: Env) -> None:
    manager = env.user("A", "manager")
    other = env.relogin(manager)
    quote = new_quote(env)
    prepare(env, quote, "PENDING_APPROVAL")
    version = revision(manager, quote)["version"]
    results = _race(
        lambda: act(manager, quote, "approve", version=version),
        lambda: act(other, quote, "reject", version=version),
    )
    codes = sorted(r.status_code for r in results)
    assert codes[0] == 200 and codes[1] in (409, 412), [r.text for r in results]
    after = stored(env, manager, quote)
    assert after["status"] in ("APPROVED", "REJECTED")
    decisions = [h for h in history(env, manager, after["id"]) if h["from_status"]]
    assert len(decisions) == 1


def test_concurrent_commands_on_expired_revision_record_expiry_once(env: Env) -> None:
    manager = env.user("A", "manager")
    others = [env.relogin(manager) for _ in range(2)]
    quote = new_quote(env)
    prepare(env, quote, "SENT", expired=True)
    version = revision(manager, quote)["version"]
    results = _race(
        lambda: act(manager, quote, "withdraw", version=version),
        lambda: act(others[0], quote, "decline", version=version),
        lambda: act(others[1], quote, "withdraw", version=version),
    )
    expired = [r for r in results if r.status_code == 409]
    assert expired and all(r.json()["code"] == "QUOTATION_EXPIRED" for r in expired)
    assert all(r.status_code in (409, 412) for r in results), [r.text for r in results]
    after = stored(env, manager, quote)
    assert after["status"] == "EXPIRED"
    assert [h["to_status"] for h in history(env, manager, after["id"])].count("EXPIRED") == 1


def test_send_waits_for_stage_regression_and_is_rejected(
    env: Env, app_engine_t: Engine, admin_engine: Engine
) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "APPROVED", stage="PROPOSAL")
    version = revision(rep, quote)["version"]
    qualification = stage_ids(rep)["QUALIFICATION"]
    racer = env.relogin(rep)
    holder = app_engine_t.connect()
    trans = holder.begin()
    try:
        set_db_company_context(holder, rep.company_id)
        oid = UUID(quote["opportunity"]["id"])
        # 단계 역행(change-stage)이 opportunity FOR UPDATE를 쥔 상태
        holder.execute(text("SELECT id FROM opportunity WHERE id = :id FOR UPDATE"), {"id": oid})
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(act, racer, quote, "send", version=version)
            _wait_until_blocked(admin_engine, rep, "FROM opportunity")
            holder.execute(
                text("UPDATE opportunity SET stage_id = :s, version = version + 1 WHERE id = :id"),
                {"s": qualification, "id": oid},
            )
            trans.commit()
            res = future.result(timeout=30)
    finally:
        holder.close()
    assert res.status_code == 409 and res.json()["code"] == "STAGE_NOT_ALLOWED", res.text
    assert stored(env, rep, quote)["status"] == "APPROVED"


def test_stage_change_waits_while_send_holds_shared_lock(
    env: Env, app_engine_t: Engine, admin_engine: Engine
) -> None:
    """반대 방향: 발송이 opportunity FOR SHARE를 쥔 동안 단계 변경(FOR UPDATE)은 기다린다."""
    rep = env.user("A", "rep")
    quote = new_quote(env)
    prepare(env, quote, "APPROVED", stage="PROPOSAL")
    oid = quote["opportunity"]["id"]
    current = rep.get(f"{OPPS}/{oid}").json()
    racer = env.relogin(rep)
    holder = app_engine_t.connect()
    trans = holder.begin()
    try:
        set_db_company_context(holder, rep.company_id)
        holder.execute(text("SELECT id FROM opportunity WHERE id = :id FOR SHARE"), {"id": oid})
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                racer.post,
                f"{OPPS}/{oid}/actions/change-stage",
                {"stageId": stage_ids(rep)["NEGOTIATION"]},
                if_match(current["version"]),
            )
            _wait_until_blocked(admin_engine, rep, "FROM opportunity")
            assert not future.done()
            trans.commit()
            res = future.result(timeout=30)
    finally:
        holder.close()
    assert res.status_code == 200, res.text


def test_submit_waits_for_lose_lock_and_lost_leaves_no_open_quotation(
    env: Env, app_engine_t: Engine, admin_engine: Engine
) -> None:
    rep = env.user("A", "rep")
    quote = new_quote(env)
    version = revision(rep, quote)["version"]
    racer = env.relogin(rep)
    holder = app_engine_t.connect()
    trans = holder.begin()
    try:
        set_db_company_context(holder, rep.company_id)
        oid = UUID(quote["opportunity"]["id"])
        holder.execute(text("SELECT id FROM opportunity WHERE id = :id FOR UPDATE"), {"id": oid})
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(act, racer, quote, "submit", version=version)
            _wait_until_blocked(admin_engine, rep, "FROM opportunity")
            assert not future.done()
            trans.rollback()
            res = future.result(timeout=30)
    finally:
        holder.close()
    assert res.status_code == 200, res.text


def _lose(env: Env, user: User, opp_id: str, version: int) -> Response:
    body = {"lossReasonCode": code_id(env, user, "LOSS_REASON", "PRICE")}
    return user.post(f"{OPPS}/{opp_id}/actions/lose", json=body, headers=if_match(version))


@pytest.mark.parametrize("attempt", range(4))
def test_lose_and_submit_race_never_leaves_open_quotation_on_lost_opportunity(
    env: Env, attempt: int
) -> None:
    rep = env.user("A", "rep")
    a, b = env.relogin(rep), env.relogin(rep)
    quote = new_quote(env)
    opp_id = quote["opportunity"]["id"]
    opp_version = rep.get(f"{OPPS}/{opp_id}").json()["version"]
    rev_version = revision(rep, quote)["version"]
    lose_res, submit_res = _race(
        lambda: _lose(env, a, opp_id, opp_version),
        lambda: act(b, quote, "submit", version=rev_version),
    )
    opp_status = rep.get(f"{OPPS}/{opp_id}").json()["status"]
    status = stored(env, rep, quote)["status"]
    if lose_res.status_code == 200:
        assert opp_status == "LOST"
        assert status == "WITHDRAWN"  # Lost가 먼저: DRAFT 자동 철회, 제출은 거부
        assert submit_res.status_code in (409, 412), submit_res.text
    else:
        assert lose_res.json()["code"] == "OPEN_QUOTATION_EXISTS", lose_res.text
        assert submit_res.status_code == 200 and status == "PENDING_APPROVAL"
        assert opp_status == "OPEN"
    leftovers = raw(
        env,
        rep,
        "SELECT count(*) FROM quotation q JOIN opportunity o ON o.id = q.opportunity_id "
        "WHERE o.status = 'LOST' AND q.latest_status IN ('PENDING_APPROVAL', 'APPROVED', 'SENT') "
        "AND q.latest_expires_at > :now",
        {"now": "2026-11-30T00:00:00+00:00"},
    )
    assert leftovers[0][0] == 0
