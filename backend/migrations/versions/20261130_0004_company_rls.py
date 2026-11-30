"""company 테이블과 RLS (F-03, rules §1·§2).

- `company` (data-model §3.1 최소 컬럼). 기업 컬럼 규약의 예외지만 RLS 적용, 정책 식
  `id = current_setting('app.company_id')::uuid`. 런타임 역할은 SELECT·UPDATE만(INSERT·DELETE 회수).
  `base_currency` → `currency` FK는 F-08(보류).
- 큐 테이블 2개에 보류했던 `company_id → company(id)` FK를 붙인다.
- 기업 테이블(큐 2개)과 `company`에 ENABLE + FORCE ROW LEVEL SECURITY, `tenant_isolation`(USING·WITH CHECK).
- 큐 테이블에 crm_worker 점유 정책(교차 기업 SELECT/UPDATE)과 컬럼 권한(id·company_id UPDATE 없음).

기업 행은 만들지 않는다. 기업 생성은 시드 경로(`migration_ops.create_company`)에서 한다.

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.db_roles import APP_ROLE, WORKER_ROLE
from chz_crm.shared.migration_ops import (
    enable_company_rls,
    enable_tenant_rls,
    enable_worker_claim,
    run_as_owner,
)

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

QUEUE_TABLES = ("integration_request", "outbox_event")


def upgrade() -> None:
    run_as_owner()
    op.create_table(
        "company",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("base_currency", sa.String(3), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("locale", sa.String(35), nullable=False),
        sa.Column(
            "settings",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("status", sa.String(16), server_default="ACTIVE", nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_company"),
        sa.CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_company_status"),
    )
    # 기업 생성·삭제는 시드 경로만. UPDATE는 자기 행만(정책).
    op.execute(f"REVOKE INSERT, DELETE ON company FROM {APP_ROLE}, {WORKER_ROLE}")

    # FK를 RLS보다 먼저 붙인다: ADD FOREIGN KEY의 기존 행 검증 쿼리는 FORCE RLS를 받아, company에 정책이
    # 먼저 있으면 기업 컨텍스트 없이 42704로 실패한다(F-03 실행 확인). 이후 INSERT의 RI 검사는 RLS를 우회한다.
    for table in QUEUE_TABLES:
        op.create_foreign_key(
            f"fk_{table}_company_id_company", table, "company", ["company_id"], ["id"]
        )

    enable_company_rls()
    for table in QUEUE_TABLES:
        enable_tenant_rls(table)
        enable_worker_claim(table)


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
