"""전송 멱등 저장소 idempotency_record (rules §7, F-07).

`user_id` → `app_user` FK는 보류(F-04, `PENDING_FOREIGN_KEYS`). RLS 정책은 F-03 병합 뒤 rebase 때 붙인다.
rebase 주의: F-03·F-04·F-06이 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.migration_ops import run_as_owner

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


def downgrade() -> None:
    raise NotImplementedError("forward-only (rules §11)")
