"""큐 테이블 integration_request·outbox_event 정의 (F-02 범위 6, data-model §3.4)."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from chz_crm.modules.integration.infrastructure.models import IntegrationRequest, OutboxEvent
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import CROSS_COMPANY_CLAIM
from tests.f02.conftest import Companies, UowFactory


def _request(key: str, revision_id: UUID) -> IntegrationRequest:
    return IntegrationRequest(
        request_type="SALES_ORDER",
        target_system="ERP",
        target_id="erp-main",
        source_revision_id=revision_id,
        idempotency_key=key,
        event_id=new_id(),
        commercial_snapshot={"lines": []},
        commercial_snapshot_hash="0" * 64,
    )


def _event(key: str, now: datetime) -> OutboxEvent:
    return OutboxEvent(
        event_type="crm.customer.updated",
        event_version=1,
        aggregate_type="account",
        aggregate_id=new_id(),
        aggregate_version=1,
        idempotency_key=key,
        payload={"x": 1},
        occurred_at=now,
    )


def _add(obj_factory: Callable[[], object]) -> Callable[[Session], UUID]:
    def fn(s: Session) -> UUID:
        obj = obj_factory()
        s.add(obj)
        s.flush()
        return obj.id  # type: ignore[attr-defined,no-any-return]

    return fn


def test_insert_defaults_and_common_columns(
    uow: UowFactory, companies: Companies, revisions: dict[UUID, UUID], clock: FrozenClock
) -> None:
    rev_a = revisions[companies.a.company_id]
    rid = uow(companies.a).run(_add(lambda: _request("rev-1", rev_a)))
    eid = uow(companies.a).run(_add(lambda: _event("evt-1", clock.now())))

    def read(s: Session) -> tuple[IntegrationRequest, OutboxEvent]:
        r = s.get(IntegrationRequest, rid)
        e = s.get(OutboxEvent, eid)
        assert r is not None and e is not None
        return r, e

    r, e = uow(companies.a).run(read)
    assert (r.status, r.auto_attempts, r.is_mock, r.version) == ("PENDING", 0, False, 1)
    assert (e.status, e.attempts) == ("PENDING", 0)
    assert r.company_id == e.company_id == companies.a.company_id
    assert r.created_at == clock.now()


@pytest.mark.parametrize(
    "factory",
    [lambda now, rev: _request("dup", rev), lambda now, rev: _event("dup", now)],
    ids=["integration_request", "outbox_event"],
)
def test_idempotency_unique_is_per_company(
    uow: UowFactory,
    companies: Companies,
    revisions: dict[UUID, UUID],
    clock: FrozenClock,
    factory: Callable[[datetime, UUID], object],
) -> None:
    rev_a, rev_b = revisions[companies.a.company_id], revisions[companies.b.company_id]
    uow(companies.a).run(_add(lambda: factory(clock.now(), rev_a)))
    uow(companies.b).run(_add(lambda: factory(clock.now(), rev_b)))  # 다른 기업은 같은 키 허용
    with pytest.raises(IntegrityError) as exc:
        uow(companies.a).run(_add(lambda: factory(clock.now(), rev_a)))
    assert exc.value.orig is not None and exc.value.orig.sqlstate == "23505"


def test_status_check_constraint(
    uow: UowFactory, companies: Companies, revisions: dict[UUID, UUID]
) -> None:
    def bad() -> IntegrationRequest:
        r = _request("bad-status", revisions[companies.a.company_id])
        r.status = "UNKNOWN"
        return r

    with pytest.raises(IntegrityError) as exc:
        uow(companies.a).run(_add(bad))
    assert exc.value.orig is not None and exc.value.orig.sqlstate == "23514"


def test_worker_role_cross_company_claim_read_on_queue(
    uow: UowFactory,
    worker_database: Database,
    companies: Companies,
    revisions: dict[UUID, UUID],
    clock: FrozenClock,
) -> None:
    """crm_worker는 큐 테이블에서만 기업 컨텍스트 없이 읽을 수 있다(점유 로직 자체는 이후 Task)."""
    rev_a, rev_b = revisions[companies.a.company_id], revisions[companies.b.company_id]
    a = uow(companies.a).run(_add(lambda: _request("claim-a", rev_a)))
    b = uow(companies.b).run(_add(lambda: _request("claim-b", rev_b)))
    work = worker_database.unit_of_work(now=clock.now(), tenant=None)
    found = work.run(
        lambda s: set(
            s.scalars(
                select(IntegrationRequest.id)
                .where(IntegrationRequest.id.in_([a, b]))
                .with_for_update(skip_locked=True)
                .execution_options(**{CROSS_COMPANY_CLAIM: True})
            )
        )
    )
    assert found == {a, b}
