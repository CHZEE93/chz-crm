"""멱등 기록 만료 정리 — 방식 (a) + sentinel 컨텍스트 (rules §7, F-07 설계 이탈: Architect 검수 필요).

crm_worker는 기업 컨텍스트 없이(sentinel = nil UUID) **만료된 idempotency_record만** 보고 지운다.
미만료 행·다른 기업 테이블은 보이지도 바뀌지도 않는다. crm_app에는 이 정책이 없다.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import DBAPIError, IntegrityError, ProgrammingError
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import admin_url
from chz_crm.devtools.rls_check import check_rls
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.migration_ops import create_company
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantError, set_db_company_context
from chz_crm.worker.idempotency_purge import purge_batch, purge_expired_records
from chz_crm.worker.jobs import PollingJobs
from tests.conftest import create_users
from tests.f07.conftest import Tenants

NIL = "00000000-0000-0000-0000-000000000000"
FAR_FUTURE = datetime(2100, 1, 1, tzinfo=UTC)  # 앱 Clock 조건이 DB 정책 판단을 가리지 않게
BACKEND = Path(__file__).resolve().parents[2]


def _insert_records(admin: Engine, company_id: UUID, *, expired: int, live: int) -> None:
    """관찰용 관리자(슈퍼유저)로 직접 넣는다. 만료 여부는 DB 시각 기준(정책과 같은 기준)."""
    (user_id,) = create_users(admin, 1)
    with admin.begin() as conn:
        for i in range(expired + live):
            offset = "- interval '1 hour'" if i < expired else "+ interval '1 hour'"
            conn.execute(
                text(
                    "INSERT INTO idempotency_record (id, company_id, created_at, updated_at, "
                    "created_by, updated_by, user_id, idem_key, request_hash, status, "
                    "response_status, expires_at) VALUES (:id, :c, now(), now(), :u, :u, :u, :k, "
                    f"repeat('0', 64), 'COMPLETED', 201, now() {offset})"
                ),
                {"id": new_id(), "c": company_id, "u": user_id, "k": f"k-{new_id()}"},
            )


def _counts(admin: Engine, company_id: UUID) -> tuple[int, int]:
    with admin.connect() as conn:
        row = conn.execute(
            text(
                "SELECT count(*) FILTER (WHERE expires_at < now()), "
                "count(*) FILTER (WHERE expires_at >= now()) "
                "FROM idempotency_record WHERE company_id = :c"
            ),
            {"c": company_id},
        ).one()
        return int(row[0]), int(row[1])


def _sentinel(conn: Any) -> None:
    conn.execute(text("SELECT set_config('app.company_id', :v, true)"), {"v": NIL})


# ------------------------------------------------------------------ (a) 만료 행만 지운다


def test_worker_purges_only_expired_rows_across_companies(
    worker_database: Database, admin_engine: Engine, tenants: Tenants
) -> None:
    a, b = tenants.a.ctx.company_id, tenants.b.ctx.company_id
    _insert_records(admin_engine, a, expired=3, live=2)
    _insert_records(admin_engine, b, expired=2, live=1)

    deleted = purge_expired_records(
        worker_database.engine, now=FAR_FUTURE, batch_size=2, max_batches=50
    )
    assert deleted >= 5  # 다른 테스트가 남긴 만료 행도 지워질 수 있다
    assert _counts(admin_engine, a) == (0, 2)
    assert _counts(admin_engine, b) == (0, 1)


def test_batch_limit_and_app_clock_condition(
    worker_database: Database, admin_engine: Engine, tenants: Tenants
) -> None:
    a = tenants.a.ctx.company_id
    purge_expired_records(worker_database.engine, now=FAR_FUTURE, batch_size=500, max_batches=50)
    _insert_records(admin_engine, a, expired=5, live=0)

    # 앱 Clock이 아직 만료 전이면 지우지 않는다(DB 정책 + 앱 시각 둘 다 만료여야 한다)
    assert (
        purge_batch(worker_database.engine, now=datetime(2000, 1, 1, tzinfo=UTC), batch_size=10)
        == 0
    )
    assert purge_batch(worker_database.engine, now=FAR_FUTURE, batch_size=2) == 2  # 배치 상한
    assert (
        purge_expired_records(worker_database.engine, now=FAR_FUTURE, batch_size=2, max_batches=1)
        == 2
    )  # 최대 배치 수
    assert _counts(admin_engine, a) == (1, 0)


# ------------------------------------------------------------------ (b) 미만료 행은 0행


def test_worker_sentinel_cannot_see_or_delete_live_rows(
    worker_engine: Engine, admin_engine: Engine, tenants: Tenants
) -> None:
    a = tenants.a.ctx.company_id
    _insert_records(admin_engine, a, expired=0, live=3)
    with worker_engine.begin() as conn:
        _sentinel(conn)
        visible = conn.execute(
            text("SELECT count(*) FROM idempotency_record WHERE expires_at >= now()")
        ).scalar_one()
        deleted = conn.execute(
            text("DELETE FROM idempotency_record WHERE company_id = :c"), {"c": a}
        ).rowcount
        updated = conn.execute(
            text("UPDATE idempotency_record SET status = 'COMPLETED' WHERE company_id = :c"),
            {"c": a},
        ).rowcount
    assert (visible, deleted, updated) == (0, 0, 0)
    assert _counts(admin_engine, a) == (0, 3)


def test_worker_without_context_fails_loudly(worker_engine: Engine) -> None:
    """sentinel이 필요한 이유(재현): 기업 정책과 OR로 합쳐져 컨텍스트 미설정이면 오류."""
    with pytest.raises(DBAPIError) as exc, worker_engine.begin() as conn:
        conn.execute(text("SELECT count(*) FROM idempotency_record"))
    assert getattr(exc.value.orig, "sqlstate", None) in {"42704", "22P02"}


# ------------------------------------------------------------------ (c) 큐 밖 다른 기업 테이블


def test_worker_sentinel_cannot_touch_other_company_tables(
    worker_engine: Engine, admin_engine: Engine, tenants: Tenants, make_f07_app: Any
) -> None:
    f07 = make_f07_app()
    from tests.f07.conftest import item_body

    item = f07.client.post("/api/v1/f07/items", json=item_body(), headers=tenants.a.headers)
    assert item.status_code == 201
    item_id = item.json()["id"]

    with worker_engine.begin() as conn:
        _sentinel(conn)
        assert conn.execute(text("SELECT count(*) FROM f07_sample_item")).scalar_one() == 0
        assert (
            conn.execute(
                text("UPDATE f07_sample_item SET name = 'x' WHERE id = :id"), {"id": item_id}
            ).rowcount
            == 0
        )
        assert (
            conn.execute(
                text("DELETE FROM f07_sample_item WHERE id = :id"), {"id": item_id}
            ).rowcount
            == 0
        )
        assert conn.execute(text("SELECT count(*) FROM company")).scalar_one() == 0
    with pytest.raises(ProgrammingError) as exc, worker_engine.begin() as conn:
        _sentinel(conn)
        conn.execute(
            text(
                "INSERT INTO f07_sample_item (id, company_id, created_at, updated_at, created_by, "
                "updated_by, version, name, status, quantity, currency, total_amount, occurred_at) "
                "VALUES (:id, :c, :t, :t, :u, :u, 1, 'x', 'OPEN', 1, 'KRW', 1, :t)"
            ),
            {
                "id": new_id(),
                "c": tenants.a.ctx.company_id,
                "t": FAR_FUTURE,
                "u": tenants.a.ctx.user_id,
            },
        )
    assert getattr(exc.value.orig, "sqlstate", None) == "42501"  # WITH CHECK 위반
    with admin_engine.connect() as conn:
        name = conn.execute(
            text("SELECT name FROM f07_sample_item WHERE id = :id"), {"id": item_id}
        ).scalar_one()
    assert name == "샘플"


# ------------------------------------------------------------------ (d) crm_app에는 정책이 없다


def test_app_role_with_sentinel_sees_nothing(
    app_engine: Engine, admin_engine: Engine, tenants: Tenants
) -> None:
    _insert_records(admin_engine, tenants.a.ctx.company_id, expired=2, live=1)
    with app_engine.begin() as conn:
        _sentinel(conn)
        assert conn.execute(text("SELECT count(*) FROM idempotency_record")).scalar_one() == 0
        assert conn.execute(text("DELETE FROM idempotency_record")).rowcount == 0
    assert _counts(admin_engine, tenants.a.ctx.company_id) == (2, 1)


def test_policies_are_worker_only(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT policyname, cmd, roles::text[], qual FROM pg_policies "
                "WHERE tablename = 'idempotency_record' ORDER BY policyname"
            )
        ).all()
    assert [(r[0], r[1], list(r[2]), r[3]) for r in rows] == [
        (
            "tenant_isolation",
            "ALL",
            ["public"],
            "(company_id = (current_setting('app.company_id'::text))::uuid)",
        ),
        ("worker_purge_delete", "DELETE", ["crm_worker"], "(expires_at < now())"),
        ("worker_purge_select", "SELECT", ["crm_worker"], "(expires_at < now())"),
    ]


# ------------------------------------------------------------------ sentinel 보장


def test_company_id_cannot_be_nil(owner_engine: Engine) -> None:
    # 기업 생성 경로(create_company)는 nil 컨텍스트 설정에서 거부된다
    with pytest.raises(TenantError), owner_engine.begin() as conn:
        create_company(conn, company_id=UUID(int=0), name="nil")
    # 경로를 우회해도 DB CHECK가 막는다(정책 WITH CHECK는 통과하는 조건으로 직접 INSERT)
    with pytest.raises(IntegrityError) as exc, owner_engine.begin() as conn:
        conn.execute(text("SELECT set_config('app.company_id', :v, true)"), {"v": NIL})
        conn.execute(
            text(
                "INSERT INTO company (id, name, base_currency, timezone, locale) "
                "VALUES (:id, 'nil', 'KRW', 'Asia/Seoul', 'ko-KR')"
            ),
            {"id": NIL},
        )
    assert "ck_company_id_not_nil" in str(exc.value)


def test_general_helper_rejects_nil_context(app_engine: Engine) -> None:
    with app_engine.begin() as conn, pytest.raises(TenantError):
        set_db_company_context(conn, UUID(int=0))


def test_sentinel_appears_only_in_purge_module() -> None:
    """nil UUID(=sentinel)를 쓰는 곳은 정리 작업 모듈과 그것을 막는 company CHECK뿐이다."""
    pattern = re.compile(r"00000000-0000-0000-0000-000000000000|UUID\(\s*int\s*=\s*0\s*\)")
    allowed = {
        "src/chz_crm/worker/idempotency_purge.py",  # sentinel 상수와 설정 코드(유일)
        "src/chz_crm/modules/iam/infrastructure/models.py",  # company CHECK id <> nil
        "migrations/versions/20261201_0005_idempotency_record.py",  # 같은 CHECK 마이그레이션
    }
    found = {
        p.relative_to(BACKEND).as_posix()
        for root in (BACKEND / "src", BACKEND / "migrations")
        for p in root.rglob("*.py")
        if pattern.search(p.read_text(encoding="utf-8"))
    }
    assert found == allowed


# ------------------------------------------------------------------ rls_check 허용 목록은 이름·식 단위


@pytest.fixture
def admin_tx_engine(test_db_url: URL) -> Iterator[Engine]:
    """트랜잭션을 되돌릴 수 있는 관리자 접속(admin_engine은 AUTOCOMMIT이라 정책 변경이 남는다)."""
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    yield engine
    engine.dispose()


@pytest.mark.parametrize(
    ("table", "statement"),
    [
        # 다른 테이블에 같은 이름·같은 식
        (
            "f07_sample_item",
            "CREATE POLICY worker_purge_select ON f07_sample_item FOR SELECT TO crm_worker "
            "USING (true)",
        ),
        # 같은 테이블, 다른 식
        (
            "idempotency_record",
            "CREATE POLICY worker_purge_extra ON idempotency_record FOR SELECT TO crm_worker "
            "USING (true)",
        ),
    ],
)
def test_rls_check_allows_only_named_purge_policies(
    admin_tx_engine: Engine, table: str, statement: str
) -> None:
    with admin_tx_engine.connect() as conn:
        assert check_rls(conn) == []
        conn.rollback()
        tx = conn.begin()
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        conn.execute(text(statement))
        conn.execute(text("RESET ROLE"))
        problems = check_rls(conn)
        tx.rollback()
    assert any(table in p and "허용 목록 밖 정책" in p for p in problems), problems


def test_rls_check_rejects_changed_purge_expression(admin_tx_engine: Engine) -> None:
    with admin_tx_engine.connect() as conn:
        tx = conn.begin()
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        conn.execute(text("DROP POLICY worker_purge_delete ON idempotency_record"))
        conn.execute(
            text(
                "CREATE POLICY worker_purge_delete ON idempotency_record FOR DELETE "
                "TO crm_worker USING (true)"
            )
        )
        conn.execute(text("RESET ROLE"))
        problems = check_rls(conn)
        tx.rollback()
    assert any("worker_purge_delete" in p and "형태가 다르다" in p for p in problems), problems


# ------------------------------------------------------------------ Worker 루프 연결


def test_polling_jobs_purge_once_per_interval(
    worker_database: Database, admin_engine: Engine, tenants: Tenants
) -> None:
    jobs = PollingJobs(worker_database)
    t0 = FAR_FUTURE
    jobs.poll_once(t0)  # 첫 폴링에서 정리
    _insert_records(admin_engine, tenants.a.ctx.company_id, expired=2, live=0)
    jobs.poll_once(t0 + timedelta(hours=1))  # 주기(1일) 전: 정리하지 않음
    assert _counts(admin_engine, tenants.a.ctx.company_id) == (2, 0)
    jobs.poll_once(t0 + timedelta(days=1))  # 주기 도래
    assert _counts(admin_engine, tenants.a.ctx.company_id) == (0, 0)
