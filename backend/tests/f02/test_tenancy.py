"""기업 자동 필터·공통 컬럼·DB 기업 컨텍스트 (F-02 인수 조건 1·2, 범위 1~3).

모두 런타임 역할 crm_app으로 접속한다.
"""

from __future__ import annotations

from datetime import timedelta
from uuid import UUID

import pytest
from sqlalchemy import Engine, delete, func, insert, select, text, update
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, aliased

from chz_crm.modules.integration.infrastructure.models import OutboxEvent
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.model import new_id
from chz_crm.shared.sql import tenant_sql
from chz_crm.shared.tenancy import (
    CROSS_COMPANY_CLAIM,
    CompanyMismatch,
    TenantContextMissing,
    TenantError,
    TenantGuardError,
    set_db_company_context,
)
from tests.conftest import make_settings, role_credentials
from tests.f02.conftest import Companies, UowFactory, admin_count, seed_parent
from tests.f02.sample_models import SampleChild, SampleParent


@pytest.fixture
def two_companies(uow: UowFactory, companies: Companies) -> dict[str, UUID]:
    return {
        "a1": seed_parent(uow, companies.a, "A1", children=2),
        "a2": seed_parent(uow, companies.a, "A2", children=1),
        "b1": seed_parent(uow, companies.b, "B1", children=3),
    }


# ---------------------------------------------------------------- 인수 조건 1: 자기 기업 행만


def test_select_returns_only_own_company_rows(
    uow: UowFactory, companies: Companies, two_companies: dict[str, UUID], admin_engine: Engine
) -> None:
    assert admin_count(admin_engine, "f02_sample_parent", companies.b.company_id) == 1

    def read(s: Session) -> tuple[list[str], int, list[str], list[str]]:
        names = list(s.scalars(select(SampleParent.name).order_by(SampleParent.name)))
        n_children = s.scalar(select(func.count()).select_from(SampleChild))
        joined = list(
            s.scalars(
                select(SampleChild.note)
                .join(
                    SampleParent,
                    (SampleParent.id == SampleChild.parent_id)
                    & (SampleParent.company_id == SampleChild.company_id),
                )
                .order_by(SampleChild.note)
            )
        )
        p_alias = aliased(SampleParent)
        aliased_names = list(s.scalars(select(p_alias.name).order_by(p_alias.name)))
        return names, int(n_children or 0), joined, aliased_names

    names, n_children, joined, aliased_names = uow(companies.a).run(read)
    assert names == ["A1", "A2"]
    assert n_children == 3
    assert joined == ["A1-c0", "A1-c1", "A2-c0"]
    assert aliased_names == ["A1", "A2"]

    names_b, n_b, _, _ = uow(companies.b).run(read)
    assert names_b == ["B1"] and n_b == 3


def test_subquery_and_exists_are_filtered(
    uow: UowFactory, companies: Companies, two_companies: dict[str, UUID]
) -> None:
    def read(s: Session) -> tuple[list[str], list[str]]:
        has_child = select(SampleChild.id).where(SampleChild.parent_id == SampleParent.id).exists()
        with_children = list(
            s.scalars(select(SampleParent.name).where(has_child).order_by(SampleParent.name))
        )
        in_sub = list(
            s.scalars(
                select(SampleParent.name)
                .where(SampleParent.id.in_(select(SampleChild.parent_id)))
                .order_by(SampleParent.name)
            )
        )
        return with_children, in_sub

    assert uow(companies.a).run(read) == (["A1", "A2"], ["A1", "A2"])
    assert uow(companies.b).run(read) == (["B1"], ["B1"])


def test_get_and_relationship_load_do_not_cross_company(
    uow: UowFactory, companies: Companies, two_companies: dict[str, UUID]
) -> None:
    def read(s: Session) -> tuple[object, list[str]]:
        other = s.get(SampleParent, two_companies["b1"])
        own = s.get(SampleParent, two_companies["a1"])
        assert own is not None
        return other, [c.note for c in own.children]

    other, children = uow(companies.a).run(read)
    assert other is None
    assert children == ["A1-c0", "A1-c1"]


def test_orm_bulk_update_and_delete_are_filtered(
    uow: UowFactory, companies: Companies, two_companies: dict[str, UUID], admin_engine: Engine
) -> None:
    def change(s: Session) -> tuple[int, int]:
        u = s.execute(update(SampleChild).values(note="changed"))
        d = s.execute(delete(SampleChild).where(SampleChild.note == "changed"))
        return u.rowcount, d.rowcount  # type: ignore[attr-defined]

    assert uow(companies.a).run(change) == (3, 3)
    assert admin_count(admin_engine, "f02_sample_child", companies.a.company_id) == 0
    assert admin_count(admin_engine, "f02_sample_child", companies.b.company_id) == 3


# ---------------------------------------------------------------- 인수 조건 2: 컨텍스트 없으면 오류


@pytest.mark.parametrize(
    "op",
    [
        lambda s: s.scalars(select(SampleParent)).all(),
        lambda s: s.scalar(select(func.count()).select_from(SampleChild)),
        lambda s: s.get(SampleParent, new_id()),
        lambda s: s.execute(update(SampleChild).values(note="x")),
        lambda s: s.execute(delete(SampleChild)),
        lambda s: s.scalars(select(OutboxEvent)).all(),
        lambda s: s.execute(select(SampleChild.__table__)).all(),
        lambda s: s.scalars(
            select(func.count()).where(select(SampleChild.id).exists().correlate(None))
        ).all(),
    ],
    ids=[
        "select",
        "count",
        "get",
        "bulk-update",
        "bulk-delete",
        "queue-without-claim-option",
        "core-table",
        "exists-only",
    ],
)
def test_access_without_company_context_is_an_error_not_empty(
    uow: UowFactory, two_companies: dict[str, UUID], op: object
) -> None:
    with pytest.raises(TenantContextMissing):
        uow(None).run(op)  # type: ignore[arg-type]


def test_insert_without_company_context_is_an_error(uow: UowFactory) -> None:
    with pytest.raises(TenantContextMissing):
        uow(None).run(lambda s: s.add(SampleParent(name="x")) or s.flush())


def test_plain_session_without_unit_of_work_is_also_blocked(app_database: Database) -> None:
    """UoW 밖에서 세션 팩토리를 직접 써도 기업 테이블은 오류다."""
    with app_database.session_factory() as s, pytest.raises(TenantContextMissing):
        s.scalars(select(SampleParent)).all()


def test_cross_company_claim_option_only_for_queue_tables(
    uow: UowFactory, companies: Companies, worker_database: Database, clock: FrozenClock
) -> None:
    worker_database.unit_of_work(now=clock.now(), tenant=None).run(
        lambda s: s.scalars(
            select(OutboxEvent).execution_options(**{CROSS_COMPANY_CLAIM: True})
        ).all()
    )
    # F-03: 앱 가드는 옵션만 보지만, DB 점유 정책은 crm_worker에만 있다 → crm_app은 컨텍스트 없이 오류.
    with pytest.raises(DBAPIError) as exc:
        uow(None).run(
            lambda s: s.scalars(
                select(OutboxEvent).execution_options(**{CROSS_COMPANY_CLAIM: True})
            ).all()
        )
    assert exc.value.orig is not None and exc.value.orig.sqlstate in {"42704", "22P02"}
    with pytest.raises(TenantGuardError):
        uow(None).run(
            lambda s: s.scalars(
                select(SampleParent).execution_options(**{CROSS_COMPANY_CLAIM: True})
            ).all()
        )
    with pytest.raises(TenantGuardError):
        uow(None).run(
            lambda s: s.execute(
                delete(OutboxEvent).execution_options(**{CROSS_COMPANY_CLAIM: True})
            )
        )


# ---------------------------------------------------------------- 공통 컬럼


def test_common_columns_filled_from_context_and_clock(
    uow: UowFactory, companies: Companies, clock: FrozenClock
) -> None:
    t_create = clock.now()
    pid = seed_parent(uow, companies.a, "P")
    p = uow(companies.a).run(lambda s: s.get(SampleParent, pid))
    assert p is not None
    assert p.id.version == 7
    assert p.company_id == companies.a.company_id
    assert p.created_at == p.updated_at == t_create
    assert p.created_by == p.updated_by == companies.a.user_id
    assert p.version == 1

    clock.advance(timedelta(minutes=5))
    editor = companies.a.__class__(company_id=companies.a.company_id, user_id=companies.b.user_id)

    def rename(s: Session) -> SampleParent:
        obj = s.get(SampleParent, pid)
        assert obj is not None
        obj.name = "P2"
        s.flush()
        return obj

    p2 = uow(editor).run(rename)
    assert p2.updated_at == t_create + timedelta(minutes=5)
    assert p2.created_at == t_create
    assert p2.updated_by == editor.user_id and p2.created_by == companies.a.user_id
    assert p2.version == 2


def test_company_id_must_match_context_and_is_immutable(
    uow: UowFactory, companies: Companies
) -> None:
    with pytest.raises(CompanyMismatch):
        uow(companies.a).run(
            lambda s: s.add(SampleParent(name="x", company_id=companies.b.company_id)) or s.flush()
        )
    pid = seed_parent(uow, companies.a, "P")

    def move(s: Session) -> None:
        obj = s.get(SampleParent, pid)
        assert obj is not None
        obj.company_id = companies.b.company_id
        s.flush()

    with pytest.raises(CompanyMismatch):
        uow(companies.a).run(move)


def test_orm_bulk_insert_is_forbidden(uow: UowFactory, companies: Companies) -> None:
    with pytest.raises(TenantGuardError):
        uow(companies.a).run(lambda s: s.execute(insert(SampleParent).values(name="x")))


# ---------------------------------------------------------------- DB 기업 컨텍스트 (SET LOCAL)


def test_db_company_context_is_transaction_local(
    test_db_url, companies: Companies, clock: FrozenClock
) -> None:  # type: ignore[no-untyped-def]
    """UoW 안에서는 app.company_id가 기업 값, 커밋 뒤 같은 풀 커넥션에서는 남지 않는다(SET LOCAL)."""
    db = Database(
        make_settings(
            test_db_url, role_credentials("crm_app"), db_pool_size=1, db_pool_max_overflow=0
        )
    )
    try:

        def inside(s: Session) -> tuple[str, int]:
            value = s.execute(text("SELECT current_setting('app.company_id')")).scalar_one()
            pid = s.execute(text("SELECT pg_backend_pid()")).scalar_one()
            return value, pid

        value, pid1 = db.unit_of_work(now=clock.now(), tenant=companies.a).run(inside)
        assert value == str(companies.a.company_id)

        with db.engine.connect() as conn:  # 풀 크기 1 → 같은 커넥션 재사용
            pid2 = conn.execute(text("SELECT pg_backend_pid()")).scalar_one()
            leftover = conn.execute(
                text("SELECT current_setting('app.company_id', true)")
            ).scalar_one()
        assert pid2 == pid1
        assert leftover in ("", None)  # 기술 사실 D-1: 한 번 설정된 세션은 '' 로 남는다

        value_b, _ = db.unit_of_work(now=clock.now(), tenant=companies.b).run(inside)
        assert value_b == str(companies.b.company_id)
        # 컨텍스트 없는 UoW는 아무것도 설정하지 않는다
        none_value = db.unit_of_work(now=clock.now(), tenant=None).run(
            lambda s: s.execute(text("SELECT current_setting('app.company_id', true)")).scalar_one()
        )
        assert none_value in ("", None)
    finally:
        db.dispose()


def test_db_company_context_refuses_autocommit(app_engine: Engine) -> None:
    with app_engine.connect() as conn:
        auto = conn.execution_options(isolation_level="AUTOCOMMIT")
        with pytest.raises(TenantError):
            set_db_company_context(auto, new_id())


# ---------------------------------------------------------------- 직접 SQL 헬퍼


def test_tenant_sql_binds_company_from_context(
    uow: UowFactory, companies: Companies, two_companies: dict[str, UUID]
) -> None:
    rows = uow(companies.a).run(
        lambda s: (
            tenant_sql(
                s, "SELECT name FROM f02_sample_parent WHERE company_id = :company_id ORDER BY name"
            )
            .scalars()
            .all()
        )
    )
    assert rows == ["A1", "A2"]
    with pytest.raises(ValueError, match=":company_id"):
        uow(companies.a).run(lambda s: tenant_sql(s, "SELECT name FROM f02_sample_parent"))
    with pytest.raises(ValueError, match="컨텍스트"):
        uow(companies.a).run(
            lambda s: tenant_sql(
                s,
                "SELECT 1 FROM f02_sample_parent WHERE company_id = :company_id",
                {"company_id": companies.b.company_id},
            )
        )
    with pytest.raises(TenantContextMissing):
        uow(None).run(
            lambda s: tenant_sql(
                s, "SELECT 1 FROM f02_sample_parent WHERE company_id = :company_id"
            )
        )
