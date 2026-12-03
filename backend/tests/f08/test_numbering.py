"""F-08 채번 (rules §8): 견적 번호만 결번 없음, 고객·기회 번호는 결번 허용, 연도 첫 채번 동시성."""

from __future__ import annotations

import threading
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

import pytest

from chz_crm.modules.iam.infrastructure.models import CompanyMembership
from chz_crm.modules.iam.public import (
    DocType,
    ReferenceDataError,
    allocate_gapless_number,
    preallocate_number,
)
from chz_crm.shared.db import Database
from chz_crm.shared.locking import LockMode, LockOrderViolation, lock_rows
from chz_crm.shared.tenancy import TenantContext, TenantContextMissing
from tests.conftest import T0
from tests.f08.conftest import CONCURRENCY, Seeded

N = CONCURRENCY


class Rollback(Exception):
    """업무 트랜잭션 실패(롤백) 흉내."""


def run_concurrently(count: int, work: Callable[[int], Any]) -> list[Any]:
    """`count`개 스레드가 장벽에서 동시에 출발해 각자 `work(i)`를 실행한다. 결과(또는 예외)를 순서대로."""
    barrier = threading.Barrier(count)
    results: list[Any] = [None] * count

    def target(i: int) -> None:
        try:
            barrier.wait(timeout=30)
            results[i] = work(i)
        except BaseException as exc:
            results[i] = exc

    threads = [threading.Thread(target=target, args=(i,)) for i in range(count)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=60)
    return results


def serial_of(number: str) -> int:
    return int(number.rsplit("-", 1)[1])


# ---------------------------------------------------------------- 견적: 결번 없음


def test_quote_numbers_have_no_duplicates_and_no_gaps_with_rollbacks(
    wide: list[Database], seeded: Seeded
) -> None:
    tenant = seeded.tenant(seeded.company_a)
    start = serial_of(
        wide[0]
        .unit_of_work(now=T0, tenant=tenant)
        .run(lambda s: allocate_gapless_number(s, DocType.QUOTATION))
    )

    def work(i: int) -> str | None:
        def tx(session: Any) -> str:
            number = allocate_gapless_number(session, DocType.QUOTATION)
            if i % 3 == 0:  # 3분의 1은 번호를 받은 뒤 업무 트랜잭션이 실패해 롤백한다
                raise Rollback(number)
            return number

        try:
            return wide[i % len(wide)].unit_of_work(now=T0, tenant=tenant).run(tx)
        except Rollback:
            return None

    results = run_concurrently(N, work)
    errors = [r for r in results if isinstance(r, BaseException)]
    assert not errors, errors
    committed = [r for r in results if r is not None]
    assert len(committed) == N - len([i for i in range(N) if i % 3 == 0])
    assert len(set(committed)) == len(committed)  # 중복 없음
    serials = sorted(serial_of(n) for n in committed)
    # 결번 없음: 롤백된 트랜잭션의 번호는 다시 쓰여 커밋된 번호가 start 다음부터 빈틈없이 이어진다
    assert serials == list(range(start + 1, start + 1 + len(committed)))
    assert all(n.startswith("Q-2026-") for n in committed)

    # 다음 발급은 이어서
    nxt = (
        wide[0]
        .unit_of_work(now=T0, tenant=tenant)
        .run(lambda s: allocate_gapless_number(s, DocType.QUOTATION))
    )
    assert serial_of(nxt) == start + len(committed) + 1


def test_rolled_back_quote_number_is_reused(app_database: Database, seeded: Seeded) -> None:
    tenant = seeded.tenant(seeded.company_b)

    def attempt() -> str:
        def tx(session: Any) -> str:
            raise Rollback(allocate_gapless_number(session, DocType.QUOTATION))

        with pytest.raises(Rollback) as exc:
            app_database.unit_of_work(now=T0, tenant=tenant).run(tx)
        return str(exc.value)

    first = attempt()
    second = attempt()
    committed = app_database.unit_of_work(now=T0, tenant=tenant).run(
        lambda s: allocate_gapless_number(s, DocType.QUOTATION)
    )
    assert first == second == committed  # 롤백된 번호가 그대로 다시 쓰인다
    assert committed.startswith("Q-2026-")


def test_numbers_are_independent_per_company(app_database: Database, seeded: Seeded) -> None:
    year = datetime(2040, 5, 1, tzinfo=UTC)
    got = [
        app_database.unit_of_work(now=year, tenant=seeded.tenant(c)).run(
            lambda s: allocate_gapless_number(s, DocType.QUOTATION)
        )
        for c in (seeded.company_a, seeded.company_b, seeded.company_a)
    ]
    assert got == ["Q-2040-000001", "Q-2040-000001", "Q-2040-000002"]


def test_year_follows_company_timezone(
    app_database: Database, seeded: Seeded, new_company: Callable[..., UUID]
) -> None:
    """연도는 기업 시간대 기준이다: UTC 2047-01-01 03:00은 서울(UTC+9)에서는 2047, 로스앤젤레스에서는 2046."""
    now = datetime(2047, 1, 1, 3, 0, tzinfo=UTC)
    la_company = new_company("F08 시간대 가상기업", timezone="America/Los_Angeles")
    seoul = app_database.unit_of_work(now=now, tenant=seeded.tenant(seeded.company_a)).run(
        lambda s: allocate_gapless_number(s, DocType.QUOTATION)
    )
    la = app_database.unit_of_work(now=now, tenant=seeded.tenant(la_company)).run(
        lambda s: allocate_gapless_number(s, DocType.QUOTATION)
    )
    assert seoul == "Q-2047-000001"
    assert la == "Q-2046-000001"


# ---------------------------------------------------------------- 고객·기회: 결번 허용, 중복 없음


def test_customer_numbers_concurrent_unique(wide: list[Database], seeded: Seeded) -> None:
    tenant = seeded.tenant(seeded.company_a)
    results = run_concurrently(
        N,
        lambda i: preallocate_number(
            wide[i % len(wide)], tenant=tenant, doc_type=DocType.CUSTOMER, now=T0
        ),
    )
    errors = [r for r in results if isinstance(r, BaseException)]
    assert not errors, errors
    assert len(set(results)) == N
    assert all(r.startswith("C-") and r.count("-") == 1 for r in results)  # 연도 없음: C-000123


def test_opportunity_first_number_of_year_concurrently_succeeds(
    wide: list[Database], seeded: Seeded
) -> None:
    """연도 첫 채번이 동시에 와도(`INSERT … ON CONFLICT DO NOTHING` 뒤 `FOR UPDATE`) 모두 성공하고 중복이 없다."""
    now = datetime(2051, 3, 1, tzinfo=UTC)  # 이 연도의 행은 아직 없다
    tenant = seeded.tenant(seeded.company_b)
    results = run_concurrently(
        N,
        lambda i: preallocate_number(
            wide[i % len(wide)], tenant=tenant, doc_type=DocType.OPPORTUNITY, now=now
        ),
    )
    errors = [r for r in results if isinstance(r, BaseException)]
    assert not errors, errors
    assert sorted(serial_of(r) for r in results) == list(range(1, N + 1))
    assert all(r.startswith("O-2051-") for r in results)


def test_quote_first_number_of_year_concurrently_succeeds(
    wide: list[Database], seeded: Seeded
) -> None:
    now = datetime(2052, 3, 1, tzinfo=UTC)
    tenant = seeded.tenant(seeded.company_a)
    results = run_concurrently(
        N,
        lambda i: (
            wide[i % len(wide)]
            .unit_of_work(now=now, tenant=tenant)
            .run(lambda s: allocate_gapless_number(s, DocType.QUOTATION))
        ),
    )
    errors = [r for r in results if isinstance(r, BaseException)]
    assert not errors, errors
    assert sorted(serial_of(r) for r in results) == list(range(1, N + 1))


def test_preallocated_number_is_not_returned_when_business_transaction_fails(
    app_database: Database, seeded: Seeded
) -> None:
    """고객·기회 번호는 결번을 허용한다: 사전 할당은 독립 커밋이라 업무 트랜잭션이 실패해도 돌아오지 않는다."""
    tenant = seeded.tenant(seeded.company_b)
    now = datetime(2053, 1, 10, tzinfo=UTC)
    pre = preallocate_number(app_database, tenant=tenant, doc_type=DocType.OPPORTUNITY, now=now)

    def business(session: Any) -> None:
        raise Rollback(pre)

    with pytest.raises(Rollback):
        app_database.unit_of_work(now=now, tenant=tenant).run(business)
    after = preallocate_number(app_database, tenant=tenant, doc_type=DocType.OPPORTUNITY, now=now)
    assert serial_of(after) == serial_of(pre) + 1


def test_preallocation_uses_aux_pool_with_company_context(
    app_database: Database, seeded: Seeded
) -> None:
    """사전 할당은 보조 풀의 별도 커넥션이다. 기업 컨텍스트 없이는 발급되지 않는다."""
    with pytest.raises(TenantContextMissing):
        app_database.unit_of_work(now=T0, tenant=None, aux=True).run(
            lambda s: allocate_gapless_number(s, DocType.QUOTATION)
        )
    before = app_database.aux_engine.pool.checkedout()
    number = preallocate_number(
        app_database, tenant=seeded.tenant(seeded.company_a), doc_type=DocType.CUSTOMER, now=T0
    )
    assert number.startswith("C-") and app_database.aux_engine.pool.checkedout() == before


# ---------------------------------------------------------------- 형식·오용·잠금 순서


def test_number_formats(
    app_database: Database, seeded: Seeded, new_company: Callable[..., UUID]
) -> None:
    company = new_company("F08 번호 형식 가상기업")
    tenant = TenantContext(company_id=company, user_id=seeded.system_user_id)
    now = datetime(2060, 6, 1, tzinfo=UTC)
    assert (
        preallocate_number(app_database, tenant=tenant, doc_type=DocType.CUSTOMER, now=now)
        == "C-000001"
    )
    assert (
        preallocate_number(app_database, tenant=tenant, doc_type=DocType.OPPORTUNITY, now=now)
        == "O-2060-000001"
    )
    assert (
        app_database.unit_of_work(now=now, tenant=tenant).run(
            lambda s: allocate_gapless_number(s, DocType.QUOTATION)
        )
        == "Q-2060-000001"
    )


def test_wrong_allocation_path_is_rejected(app_database: Database, seeded: Seeded) -> None:
    tenant = seeded.tenant(seeded.company_a)
    with pytest.raises(ReferenceDataError) as exc:
        preallocate_number(app_database, tenant=tenant, doc_type=DocType.QUOTATION, now=T0)
    assert exc.value.code == "NUMBERING_MISUSE"
    with pytest.raises(ReferenceDataError) as exc:
        app_database.unit_of_work(now=T0, tenant=tenant).run(
            lambda s: allocate_gapless_number(s, DocType.CUSTOMER)
        )
    assert exc.value.code == "NUMBERING_MISUSE"


def test_number_sequence_lock_is_last_in_lock_order(app_database: Database, seeded: Seeded) -> None:
    """채번 뒤에 앞선 순서의 행을 잠그면 잠금 순서 위반(rules §3.1: number_sequence는 마지막)."""
    tenant = seeded.tenant(seeded.company_a)

    def tx(session: Any) -> None:
        allocate_gapless_number(session, DocType.QUOTATION)
        lock_rows(session, CompanyMembership, [uuid4()], LockMode.UPDATE)

    with pytest.raises(LockOrderViolation):
        app_database.unit_of_work(now=T0, tenant=tenant).run(tx)
