"""큐 테이블 `next_attempt_at` NOT NULL·Clock 채움, Worker 점유 인덱스 (F-02b, data-model §3.4, rules §9)."""

from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from alembic import command
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from chz_crm.devtools import migrations_check as mc
from chz_crm.devtools.schema_conventions import COMPANY_LEADING_EXEMPT_INDEXES
from chz_crm.modules.integration.infrastructure.models import (
    INTEGRATION_REQUEST_CLAIM_INDEX,
    INTEGRATION_REQUEST_CLAIMABLE_STATUSES,
    OUTBOX_EVENT_CLAIM_INDEX,
    OUTBOX_EVENT_CLAIMABLE_STATUSES,
    IntegrationRequest,
    OutboxEvent,
)
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db_roles import OWNER_ROLE, WORKER_ROLE
from chz_crm.shared.migration_ops import create_company
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context
from tests.f02.conftest import Companies, UowFactory
from tests.f02.test_queue_tables import _add, _event, _request

CLAIM = {
    "integration_request": (
        INTEGRATION_REQUEST_CLAIM_INDEX,
        INTEGRATION_REQUEST_CLAIMABLE_STATUSES,
    ),
    "outbox_event": (OUTBOX_EVENT_CLAIM_INDEX, OUTBOX_EVENT_CLAIMABLE_STATUSES),
}

_REQUEST_INSERT = (
    "INSERT INTO integration_request (id, company_id, created_at, updated_at, created_by, "
    "updated_by, request_type, target_system, target_id, source_revision_id, idempotency_key, "
    "event_id, commercial_snapshot, commercial_snapshot_hash, next_attempt_at) VALUES "
    "(:id, :c, :t, :t, :u, :u, 'SALES_ORDER', 'ERP', 'erp', :id, :k, :id, '{}'::jsonb, :h, :n)"
)
_EVENT_INSERT = (
    "INSERT INTO outbox_event (id, company_id, created_at, updated_at, created_by, updated_by, "
    "event_type, event_version, aggregate_type, aggregate_id, idempotency_key, payload, "
    "occurred_at, next_attempt_at) VALUES "
    "(:id, :c, :t, :t, :u, :u, 'crm.x', 1, 'x', :id, :k, '{}'::jsonb, :t, :n)"
)


# ---------------------------------------------------------------- next_attempt_at NOT NULL


@pytest.mark.parametrize("insert", [_REQUEST_INSERT, _EVENT_INSERT], ids=list(CLAIM))
def test_null_next_attempt_at_is_rejected_by_db(
    app_engine: Engine, companies: Companies, clock: FrozenClock, insert: str
) -> None:
    with app_engine.connect() as conn, conn.begin():
        set_db_company_context(conn, companies.a.company_id)
        with pytest.raises(IntegrityError) as exc:
            conn.execute(
                text(insert),
                {
                    "id": new_id(),
                    "c": companies.a.company_id,
                    "t": clock.now(),
                    "u": companies.a.user_id,
                    "k": "null-next",
                    "h": "0" * 64,
                    "n": None,
                },
            )
    assert exc.value.orig is not None and exc.value.orig.sqlstate == "23502"


def test_model_has_no_db_default_for_next_attempt_at() -> None:
    for model in (IntegrationRequest, OutboxEvent):
        col = model.__table__.c.next_attempt_at
        assert col.nullable is False
        assert col.server_default is None and col.default is None  # DB now() 금지 (rules §6)


def test_model_rows_get_clock_value(
    uow: UowFactory, companies: Companies, revisions: dict[UUID, UUID], clock: FrozenClock
) -> None:
    rev = revisions[companies.a.company_id]
    rid = uow(companies.a).run(_add(lambda: _request("clock-1", rev)))
    eid = uow(companies.a).run(_add(lambda: _event("clock-1", clock.now())))
    later = clock.now() + timedelta(minutes=5)

    def explicit() -> IntegrationRequest:
        r = _request("clock-2", rev)
        r.next_attempt_at = later  # 재시도 예약처럼 직접 넣은 값은 그대로
        return r

    xid = uow(companies.a).run(_add(explicit))

    def read(s: Session) -> tuple[object, ...]:
        r, e, x = (
            s.get(IntegrationRequest, rid),
            s.get(OutboxEvent, eid),
            s.get(IntegrationRequest, xid),
        )
        assert r is not None and e is not None and x is not None
        return r.next_attempt_at, r.created_at, e.next_attempt_at, x.next_attempt_at

    r_next, r_created, e_next, x_next = uow(companies.a).run(read)
    assert r_next == r_created == clock.now()
    assert e_next == clock.now()
    assert x_next == later


# ---------------------------------------------------------------- 점유 인덱스


def test_claim_indexes_exist_with_partial_condition(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT t.relname, i.relname, pg_get_expr(ix.indpred, ix.indrelid), "
                "pg_get_indexdef(ix.indexrelid) FROM pg_index ix "
                "JOIN pg_class i ON i.oid = ix.indexrelid JOIN pg_class t ON t.oid = ix.indrelid "
                "WHERE i.relname = ANY(:names)"
            ),
            {"names": [name for name, _ in CLAIM.values()]},
        ).all()
    found = {str(r[0]): (str(r[1]), r[2], str(r[3])) for r in rows}
    assert set(found) == set(CLAIM)
    for table, (name, statuses) in CLAIM.items():
        index, predicate, indexdef = found[table]
        assert index == name
        assert f"ON public.{table} USING btree (status, next_attempt_at)" in indexdef, indexdef
        assert predicate is not None
        assert set(re.findall(r"'([A-Z_]+)'", predicate)) == set(statuses), predicate
        # 규약 검사 허용 목록과 같은 이름·형태
        assert COMPANY_LEADING_EXEMPT_INDEXES[name] == (table, ("status", "next_attempt_at"))
    # 테이블마다 한 종류만: company_id가 선두가 아닌 (PK 외) 인덱스는 점유 인덱스뿐
    with admin_engine.connect() as conn:
        others = conn.execute(
            text(
                "SELECT i.relname FROM pg_index ix JOIN pg_class i ON i.oid = ix.indexrelid "
                "JOIN pg_class t ON t.oid = ix.indrelid JOIN pg_attribute a "
                "ON a.attrelid = t.oid AND a.attnum = ix.indkey[0] "
                "WHERE t.relname = ANY(:t) AND NOT ix.indisprimary AND a.attname <> 'company_id'"
            ),
            {"t": list(CLAIM)},
        ).scalars()
        assert set(others) == {name for name, _ in CLAIM.values()}


@pytest.mark.parametrize("table", list(CLAIM))
def test_worker_claim_query_can_use_claim_index(worker_engine: Engine, table: str) -> None:
    """Worker 점유 형태(`status IN (…) AND next_attempt_at <= :now`, 교차 기업, SKIP LOCKED)의 계획.

    빈 작은 테이블에서는 순차 스캔이 고를 수 있으므로 `enable_seqscan=off`로 "사용 가능"만 확인한다.
    """
    name, statuses = CLAIM[table]
    in_list = ", ".join(f"'{s}'" for s in statuses)
    with worker_engine.connect() as conn, conn.begin():
        conn.execute(text("SET LOCAL enable_seqscan = off"))
        plan = "\n".join(
            str(r[0])
            for r in conn.execute(
                text(
                    f"EXPLAIN SELECT id FROM {table} WHERE status IN ({in_list}) "
                    "AND next_attempt_at <= :now ORDER BY next_attempt_at LIMIT 10 "
                    "FOR UPDATE SKIP LOCKED"
                ),
                {"now": datetime(2026, 12, 1, tzinfo=UTC)},
            )
        )
    assert name in plan, plan


def test_worker_column_privileges_unchanged(admin_engine: Engine) -> None:
    """0006은 컬럼을 더하지 않아 enable_worker_claim() 재호출이 필요 없다: crm_worker는 여전히
    next_attempt_at을 갱신할 수 있고 id·company_id는 못 한다."""
    with admin_engine.connect() as conn:
        for table in CLAIM:
            priv = {
                col: conn.execute(
                    text("SELECT has_column_privilege(:r, :t, :c, 'UPDATE')"),
                    {"r": WORKER_ROLE, "t": table, "c": col},
                ).scalar_one()
                for col in ("next_attempt_at", "status", "id", "company_id")
            }
            assert priv == {
                "next_attempt_at": True,
                "status": True,
                "id": False,
                "company_id": False,
            }


# ---------------------------------------------------------------- 마이그레이션 0006: 기존 NULL 행


def test_migration_backfills_null_rows_with_created_at() -> None:
    with mc.temporary_database(prefix="crm_f02b") as url:
        engine = create_engine(url, poolclass=NullPool)
        with engine.begin() as conn:
            command.upgrade(mc.alembic_config(conn), "0005")
        company, rid, eid = new_id(), new_id(), new_id()
        created = datetime(2026, 1, 2, 3, 4, 5, tzinfo=UTC)
        with engine.begin() as conn:
            conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
            create_company(conn, company_id=company, name="백필 기업")
            params = {"c": company, "t": created, "u": new_id(), "k": "k", "h": "0" * 64, "n": None}
            conn.execute(text(_REQUEST_INSERT), {**params, "id": rid})
            conn.execute(text(_EVENT_INSERT), {**params, "id": eid})
        with engine.begin() as conn:
            command.upgrade(mc.alembic_config(conn), "0006")  # 0007(F-04)은 app_user FK를 건다
        with engine.connect() as conn:  # 관리자(슈퍼유저): RLS 우회 관찰
            values = {
                t: conn.execute(
                    text(f"SELECT next_attempt_at FROM {t} WHERE id = :id"), {"id": i}
                ).scalar_one()
                for t, i in (("integration_request", rid), ("outbox_event", eid))
            }
            nullable = conn.execute(
                text(
                    "SELECT table_name, is_nullable FROM information_schema.columns "
                    "WHERE column_name = 'next_attempt_at' AND table_name = ANY(:t)"
                ),
                {"t": list(CLAIM)},
            ).all()
        engine.dispose()
    assert values == {"integration_request": created, "outbox_event": created}
    assert {(str(t), str(n)) for t, n in nullable} == {(t, "NO") for t in CLAIM}
