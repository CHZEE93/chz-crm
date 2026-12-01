"""전송 멱등 저장소 idempotency_record (rules §7, F-07).

RLS: 기업 정책(`enable_tenant_rls`) + crm_worker 만료 정리 정책(`enable_idempotency_purge`, rules §7 방식 (a)).
`company_id → company` FK는 create_table에서 함께 만든다(RLS 테이블 FK 규칙). `user_id → app_user` FK는
보류(F-04, `schema_conventions.DEFERRED_FOREIGN_KEYS`) — F-04는 SET ROLE 없이 부트스트랩 관리자로 추가한다.
rebase 주의: 앞 Task가 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.migration_ops import (
    enable_idempotency_purge,
    enable_tenant_rls,
    run_as_owner,
)

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    run_as_owner()
    op.create_table(
        "idempotency_record",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("idem_key", sa.String(200), nullable=False),
        sa.Column("request_hash", sa.String(64), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("response_status", sa.Integer(), nullable=True),
        sa.Column("response_body", postgresql.JSONB(), nullable=True),
        sa.Column("response_headers", postgresql.JSONB(), nullable=True),
        sa.Column("resource_ref", sa.String(200), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_idempotency_record"),
        sa.UniqueConstraint("company_id", "id", name="uq_idempotency_record_company_id_id"),
        sa.ForeignKeyConstraint(
            ["company_id"], ["company.id"], name="fk_idempotency_record_company_id_company"
        ),
        sa.UniqueConstraint(
            "company_id",
            "user_id",
            "idem_key",
            name="uq_idempotency_record_company_id_user_id_idem_key",
        ),
        sa.CheckConstraint(
            "status IN ('IN_PROGRESS', 'COMPLETED')", name="ck_idempotency_record_status"
        ),
        sa.CheckConstraint(
            "status = 'IN_PROGRESS' OR response_status IS NOT NULL",
            name="ck_idempotency_record_completed_response",
        ),
    )
    op.create_index(
        "ix_idempotency_record_company_id_expires_at",
        "idempotency_record",
        ["company_id", "expires_at"],
    )
    enable_tenant_rls("idempotency_record")
    enable_idempotency_purge()
    # Worker 정리 sentinel(nil UUID)이 실제 기업 id가 될 수 없게 한다 (worker/idempotency_purge.py)
    op.execute(
        "ALTER TABLE company ADD CONSTRAINT ck_company_id_not_nil "
        "CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid)"
    )


def downgrade() -> None:
    raise NotImplementedError("forward-only (rules §11)")
