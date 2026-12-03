"""`enable_worker_claim()` 멱등 (F-02c, rls-spike-report §5-1).

큐 테이블을 바꾸는 이후 마이그레이션이 다시 불러도 실패하지 않고, 점유 정책은 한 벌, crm_worker UPDATE 권한은
현재 컬럼(`id`·`company_id` 제외)에 맞춰진다. 공유 테스트 DB의 스키마를 바꾸지 않도록 임시 DB에서 확인한다.
"""

from __future__ import annotations

from sqlalchemy import Connection, create_engine, text
from sqlalchemy.pool import NullPool

from chz_crm.devtools import migrations_check as mc
from chz_crm.devtools.rls_check import check_rls
from chz_crm.shared import rls
from chz_crm.shared.db_roles import OWNER_ROLE, WORKER_ROLE
from chz_crm.shared.migration_ops import enable_worker_claim

QUEUE = "outbox_event"


def _policies(conn: Connection) -> list[tuple[str, str, str]]:
    rows = conn.execute(
        text(
            "SELECT policyname, cmd, array_to_string(roles, ',') FROM pg_policies "
            "WHERE tablename = :t ORDER BY policyname"
        ),
        {"t": QUEUE},
    )
    return [(str(r[0]), str(r[1]), str(r[2])) for r in rows]


def _can_update(conn: Connection, column: str) -> bool:
    return bool(
        conn.execute(
            text("SELECT has_column_privilege(:r, :t, :c, 'UPDATE')"),
            {"r": WORKER_ROLE, "t": QUEUE, "c": column},
        ).scalar_one()
    )


def test_enable_worker_claim_is_idempotent_and_resyncs_columns() -> None:
    with mc.temporary_database(prefix="crm_f02c") as url:
        mc.upgrade_head(url)
        engine = create_engine(url, poolclass=NullPool)
        with engine.begin() as conn:
            before = _policies(conn)
            conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
            # (1) 같은 테이블에 두 번 더 불러도 성공, 정책은 한 벌
            enable_worker_claim(QUEUE, conn)
            enable_worker_claim(QUEUE, conn)
            assert _policies(conn) == before
            names = [p[0] for p in before]
            assert names.count(rls.CLAIM_SELECT_POLICY) == 1
            assert names.count(rls.CLAIM_UPDATE_POLICY) == 1
            assert names.count(rls.TENANT_POLICY) == 1

            # (2) 컬럼 추가 → 다시 부르기 전에는 새 컬럼 UPDATE 불가, 부른 뒤에는 가능
            conn.execute(text(f"ALTER TABLE {QUEUE} ADD COLUMN f02c_probe integer"))
            assert not _can_update(conn, "f02c_probe")
            enable_worker_claim(QUEUE, conn)
            assert _can_update(conn, "f02c_probe")
            assert _can_update(conn, "status")
            assert not _can_update(conn, "id")
            assert not _can_update(conn, "company_id")
            assert _policies(conn) == before
            table_update = conn.execute(
                text("SELECT has_table_privilege(:r, :t, 'UPDATE')"),
                {"r": WORKER_ROLE, "t": QUEUE},
            ).scalar_one()
            assert table_update is False

        # (3) RLS 메타 검사 통과 (관리자 관찰, 커밋된 상태)
        with engine.connect() as conn:
            assert check_rls(conn) == []
        engine.dispose()
