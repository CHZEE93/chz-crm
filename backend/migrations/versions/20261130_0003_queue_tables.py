"""큐 테이블 integration_request, outbox_event (data-model §3.4, F-02).

정의만 만든다. 점유·전달 로직, Worker 점유 RLS 정책(F-03), source_revision_id 복합 FK(PHASE 3)는 이후.

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.migration_ops import run_as_owner

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _common_columns() -> list[sa.Column[object]]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
    ]


def upgrade() -> None:
    run_as_owner()
    op.create_table(
        "integration_request",
        *_common_columns(),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("request_type", sa.String(32), nullable=False),
        sa.Column("target_system", sa.String(32), nullable=False),
        sa.Column("target_id", sa.String(64), nullable=False),
        sa.Column("source_revision_id", sa.Uuid(), nullable=False),
        sa.Column("idempotency_key", sa.String(200), nullable=False),
        sa.Column("event_id", sa.Uuid(), nullable=False),
        sa.Column("commercial_snapshot", postgresql.JSONB(), nullable=False),
        sa.Column("commercial_snapshot_hash", sa.String(64), nullable=False),
        sa.Column("status", sa.String(32), server_default="PENDING", nullable=False),
        sa.Column("action_code", sa.String(64), nullable=True),
        sa.Column("action_detail", postgresql.JSONB(), nullable=True),
        sa.Column("auto_attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("claim_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("external_order_ref", sa.String(200), nullable=True),
        sa.Column("is_mock", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_integration_request"),
        sa.UniqueConstraint("company_id", "id", name="uq_integration_request_company_id_id"),
        sa.UniqueConstraint(
            "company_id",
            "request_type",
            "idempotency_key",
            name="uq_integration_request_company_id_request_type_idempotency_key",
        ),
        sa.CheckConstraint(
            "request_type IN ('SALES_ORDER')", name="ck_integration_request_request_type"
        ),
        sa.CheckConstraint("target_system IN ('ERP')", name="ck_integration_request_target_system"),
        sa.CheckConstraint(
            "status IN ('PENDING', 'PROCESSING', 'SUCCEEDED', 'RETRYABLE_FAILURE', "
            "'ACTION_REQUIRED')",
            name="ck_integration_request_status",
        ),
        sa.CheckConstraint("auto_attempts >= 0", name="ck_integration_request_auto_attempts"),
    )
    op.create_table(
        "outbox_event",
        *_common_columns(),
        sa.Column("event_type", sa.String(100), nullable=False),
        sa.Column("event_version", sa.Integer(), nullable=False),
        sa.Column("aggregate_type", sa.String(64), nullable=False),
        sa.Column("aggregate_id", sa.Uuid(), nullable=False),
        sa.Column("aggregate_version", sa.Integer(), nullable=True),
        sa.Column("idempotency_key", sa.String(200), nullable=False),
        sa.Column("correlation_id", sa.Uuid(), nullable=True),
        sa.Column("causation_id", sa.Uuid(), nullable=True),
        sa.Column("payload", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(32), server_default="PENDING", nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("claimed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("claim_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_outbox_event"),
        sa.UniqueConstraint("company_id", "id", name="uq_outbox_event_company_id_id"),
        sa.UniqueConstraint(
            "company_id",
            "event_type",
            "idempotency_key",
            name="uq_outbox_event_company_id_event_type_idempotency_key",
        ),
        sa.CheckConstraint(
            "status IN ('PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DEAD')",
            name="ck_outbox_event_status",
        ),
        sa.CheckConstraint("attempts >= 0", name="ck_outbox_event_attempts"),
    )


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
