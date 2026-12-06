"""V6 견적 C-08 동시성·유일성 (rules §3.2·§8·§11, dm §3.3). 독립 커넥션·스레드로 경합을 만든다. 가상 데이터.

- 같은 기회의 동시 생성 2건 → 1건만 201, 나머지 409 `SECOND_QUOTATION_LINEAGE`, 번호는 1개만 쓰인다.
- 앞 트랜잭션이 커밋되기 전에 삽입한 계보와 충돌한 요청은 롤백되고 견적 번호도 돌아간다(결번 없음).
- 보관(`account FOR UPDATE`)·Lost(`opportunity FOR UPDATE`)가 잡힌 동안의 생성은 기다렸다가 커밋된 상태로 거부된다.
- 계보당 유효 개정 1개(부분 유일 인덱스)·`UNIQUE(quotation_id, revision_no)`는 DB가 막는다.
"""

from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any
from uuid import UUID

import pytest
from httpx import Response
from sqlalchemy import Connection, Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import IntegrityError
from sqlalchemy.pool import NullPool

from chz_crm.shared.db_roles import APP_ROLE
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context
from tests.conftest import T0, role_url
from tests.quotation.conftest import (
    QUOTES,
    VALID_UNTIL,
    Env,
    User,
    create_opportunity,
    create_quotation,
    quote_sequence,
    raw,
)


@pytest.fixture(scope="module")
def app_engine_q(test_db_url: URL) -> Any:
    engine = create_engine(role_url(test_db_url, APP_ROLE), poolclass=NullPool)
    yield engine
    engine.dispose()


def _post(user: User, opportunity_id: str) -> Response:
    return user.post(QUOTES, json={"opportunityId": opportunity_id, "validUntil": VALID_UNTIL})


def _wait_until_blocked(engine: Engine, user: User, pattern: str, timeout: float = 10) -> None:
    """다른 세션이 `pattern` 문장에서 잠금 대기 중이 될 때까지 기다린다(pg_stat_activity, 관찰 전용)."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        with engine.connect() as conn:
            n = conn.execute(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' "
                    "AND query ILIKE :p"
                ),
                {"p": f"%{pattern}%"},
            ).scalar_one()
        if n:
            return
        time.sleep(0.05)
    raise AssertionError(f"잠금 대기 상태가 되지 않았다: {pattern}")


def test_two_concurrent_creates_on_one_opportunity_leave_one_lineage(env: Env) -> None:
    rep = env.user("A", "rep")
    other = env.relogin(rep)
    opp = create_opportunity(rep)
    before = quote_sequence(env, rep)
    barrier = threading.Barrier(2)

    def go(user: User) -> Response:
        barrier.wait()
        return _post(user, opp["id"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(go, [rep, other]))
    codes = sorted(r.status_code for r in results)
    assert codes == [201, 409], [r.text for r in results]
    loser = next(r for r in results if r.status_code == 409)
    assert loser.json()["code"] == "SECOND_QUOTATION_LINEAGE"
    assert quote_sequence(env, rep) == before + 1  # 진 쪽의 번호는 롤백됐다
    assert rep.get(QUOTES, opportunityId=opp["id"]).json()["total"] == 1


def test_conflict_after_number_allocation_rolls_back_the_number(
    env: Env, app_engine_q: Engine, admin_engine: Engine
) -> None:
    """먼저 삽입(미커밋)한 계보가 있으면 뒤 요청은 채번 후 유일 인덱스에서 기다리고, 커밋되면 409 + 번호 반환."""
    rep = env.user("A", "rep")
    opp = create_opportunity(rep)
    before = quote_sequence(env, rep)
    racer = env.relogin(rep)  # 로그인(app_user 잠금)은 잡아 둔 트랜잭션보다 먼저
    holder: Connection = app_engine_q.connect()
    trans = holder.begin()
    try:
        set_db_company_context(holder, rep.company_id)
        holder.execute(
            text(
                "INSERT INTO quotation (id, company_id, created_at, updated_at, created_by, "
                "updated_by, quote_number, opportunity_id, account_id, latest_revision_no, "
                "latest_status, latest_expires_at, latest_subtotal, latest_grand_total, "
                "owner_user_id) VALUES (:id, :c, :t, :t, :u, :u, :n, :o, :a, 1, 'DRAFT', :t, 0, 0, :u)"
            ),
            {
                "id": new_id(),
                "c": rep.company_id,
                "t": T0,
                "u": rep.user_id,
                "n": f"HOLD-{new_id().hex[-8:]}",
                "o": UUID(opp["id"]),
                "a": UUID(opp["account"]["id"]),
            },
        )
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(_post, racer, opp["id"])
            _wait_until_blocked(admin_engine, rep, "INSERT INTO quotation")
            trans.commit()
            res = future.result(timeout=30)
    finally:
        holder.close()
    assert res.status_code == 409, res.text
    assert res.json()["code"] == "SECOND_QUOTATION_LINEAGE"
    assert quote_sequence(env, rep) == before  # 채번했던 번호가 롤백으로 돌아갔다
    nxt = create_quotation(rep, create_opportunity(rep))
    assert int(nxt["quoteNumber"].rsplit("-", 1)[1]) == before


def test_create_waits_for_account_archive_and_is_rejected(
    env: Env, app_engine_q: Engine, admin_engine: Engine
) -> None:
    rep = env.user("A", "rep")
    opp = create_opportunity(rep)
    racer = env.relogin(rep)  # 로그인(app_user 잠금)은 잡아 둔 트랜잭션보다 먼저
    holder = app_engine_q.connect()
    trans = holder.begin()
    try:
        set_db_company_context(holder, rep.company_id)
        account_id = UUID(opp["account"]["id"])
        holder.execute(text("SELECT id FROM account WHERE id = :id FOR UPDATE"), {"id": account_id})
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(_post, racer, opp["id"])
            _wait_until_blocked(admin_engine, rep, "FROM account")
            holder.execute(
                text("UPDATE account SET status = 'ARCHIVED', archived_at = :t WHERE id = :id"),
                {"t": T0, "id": account_id},
            )
            trans.commit()
            res = future.result(timeout=30)
    finally:
        holder.close()
    assert res.status_code == 409 and res.json()["code"] == "ACCOUNT_ARCHIVED", res.text


def test_create_waits_for_opportunity_lose_and_is_rejected(
    env: Env, app_engine_q: Engine, admin_engine: Engine
) -> None:
    rep = env.user("A", "rep")
    opp = create_opportunity(rep)
    lost_stage, reason, open_stage = (
        raw(env, rep, "SELECT id FROM pipeline_stage WHERE stage_key = 'LOST'")[0][0],
        raw(
            env,
            rep,
            "SELECT v.id FROM code_value v JOIN code_set s ON s.id = v.code_set_id "
            "WHERE s.code = 'LOSS_REASON' AND v.code = 'PRICE'",
        )[0][0],
        UUID(opp["stage"]["id"]),
    )
    racer = env.relogin(rep)  # 로그인(app_user 잠금)은 잡아 둔 트랜잭션보다 먼저
    holder = app_engine_q.connect()
    trans = holder.begin()
    try:
        set_db_company_context(holder, rep.company_id)
        oid = UUID(opp["id"])
        holder.execute(text("SELECT id FROM opportunity WHERE id = :id FOR UPDATE"), {"id": oid})
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(_post, racer, opp["id"])
            _wait_until_blocked(admin_engine, rep, "FROM opportunity")
            holder.execute(
                text(
                    "UPDATE opportunity SET status = 'LOST', stage_id = :s, last_open_stage_id = :o, "
                    "closed_at = :t, closed_owner_user_id = owner_user_id, loss_reason_code = :r, "
                    "version = version + 1 WHERE id = :id"
                ),
                {"s": lost_stage, "o": open_stage, "t": T0, "r": reason, "id": oid},
            )
            trans.commit()
            res = future.result(timeout=30)
    finally:
        holder.close()
    assert res.status_code == 409 and res.json()["code"] == "INVALID_STATE_TRANSITION", res.text


def test_one_active_revision_per_lineage_and_unique_revision_numbers(env: Env) -> None:
    rep = env.user("A", "rep")
    quote = create_quotation(rep, create_opportunity(rep))
    insert = (
        "INSERT INTO quotation_revision (id, company_id, created_at, updated_at, created_by, "
        "updated_by, quotation_id, revision_no, status, currency, valid_until, expires_at, subtotal, "
        "tax_total, grand_total, rounding_mode, tax_calc_mode) VALUES (:id, :c, :t, :t, :u, :u, :q, "
        ":n, :s, 'KRW', DATE '2026-12-31', :t, 0, 0, 0, 'HALF_UP', 'LINE')"
    )
    params = {"c": rep.company_id, "t": T0, "u": rep.user_id, "q": UUID(quote["id"])}
    with pytest.raises(
        IntegrityError, match="uq_quotation_revision_company_id_quotation_id_active"
    ):
        raw(env, rep, insert, {**params, "id": new_id(), "n": 2, "s": "DRAFT"})
    with pytest.raises(IntegrityError, match="revision_no"):
        raw(env, rep, insert, {**params, "id": new_id(), "n": 1, "s": "WITHDRAWN"})
    # 종결 상태 개정은 여러 개 있어도 된다(유효 후보만 하나)
    raw(env, rep, insert, {**params, "id": new_id(), "n": 2, "s": "WITHDRAWN"})
    raw(env, rep, insert, {**params, "id": new_id(), "n": 3, "s": "REJECTED"})
