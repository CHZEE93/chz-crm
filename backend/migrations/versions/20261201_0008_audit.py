"""감사 로그 audit_log, 보안 이벤트 security_event (ADR-010, data-model §3.4, rules §1·§5, F-06).

- `audit_log`: 기업 테이블(RLS, `enable_tenant_rls`). FK는 create_table에서 함께(rules §11):
  `company_id → company`, `created_by`·`updated_by`·`actor_user_id → app_user`.
  추가 전용 — 0002 기본 권한이 붙인 런타임 역할의 UPDATE·DELETE(·TRUNCATE)를 회수한다(`make_append_only`).
- `security_event`: RLS 제외(`PRE_COMPANY_TABLES`), `company_id`·`user_id`·`actor_user_id` NULL 허용 FK,
  추가 전용 기록(설계 이탈 2, 수용). 로그인 잠금 상태는 담지 않는다(iam `login_throttle`).

rebase 주의: 앞 Task가 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.migration_ops import enable_tenant_rls, make_append_only, run_as_owner

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    run_as_owner()
    op.create_table(
        "audit_log",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("actor_user_id", sa.Uuid(), nullable=False),
        sa.Column("actor_type", sa.String(16), nullable=False),
        sa.Column("action", sa.String(100), nullable=False),
        sa.Column("entity_type", sa.String(63), nullable=False),
        sa.Column("entity_id", sa.Uuid(), nullable=False),
        sa.Column("changes", postgresql.JSONB(), nullable=False),
        sa.Column("context", postgresql.JSONB(), nullable=False),
        sa.Column("trace_id", sa.String(64), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_audit_log"),
        sa.UniqueConstraint("company_id", "id", name="uq_audit_log_company_id_id"),
        sa.ForeignKeyConstraint(
            ["company_id"], ["company.id"], name="fk_audit_log_company_id_company"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["app_user.id"], name="fk_audit_log_created_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"], ["app_user.id"], name="fk_audit_log_updated_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["actor_user_id"], ["app_user.id"], name="fk_audit_log_actor_user_id_app_user"
        ),
        sa.CheckConstraint(
            "actor_type IN ('USER', 'SYSTEM', 'INTEGRATION')", name="ck_audit_log_actor_type"
        ),
    )
    op.create_index(
        "ix_audit_log_company_id_entity",
        "audit_log",
        ["company_id", "entity_type", "entity_id", "occurred_at"],
    )
    op.create_index(
        "ix_audit_log_company_id_occurred_at", "audit_log", ["company_id", "occurred_at"]
    )
    enable_tenant_rls("audit_log")
    make_append_only("audit_log")

    op.create_table(
        "security_event",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("event_type", sa.String(64), nullable=False),
        sa.Column("outcome", sa.String(32), nullable=False),
        sa.Column("reason", sa.String(64), nullable=True),
        sa.Column("company_id", sa.Uuid(), nullable=True),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("actor_user_id", sa.Uuid(), nullable=True),
        sa.Column("session_id", sa.Uuid(), nullable=True),
        sa.Column("email_attempted", sa.String(320), nullable=True),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("trace_id", sa.String(64), nullable=True),
        sa.Column("detail", postgresql.JSONB(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_security_event"),
        sa.ForeignKeyConstraint(
            ["company_id"], ["company.id"], name="fk_security_event_company_id_company"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["app_user.id"], name="fk_security_event_user_id_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["actor_user_id"], ["app_user.id"], name="fk_security_event_actor_user_id_app_user"
        ),
    )
    op.create_index(
        "ix_security_event_company_id_occurred_at", "security_event", ["company_id", "occurred_at"]
    )
    op.create_index(
        "ix_security_event_user_id_occurred_at", "security_event", ["user_id", "occurred_at"]
    )
    op.create_index("ix_security_event_occurred_at", "security_event", ["occurred_at"])
    make_append_only("security_event")


def downgrade() -> None:
    raise NotImplementedError("forward-only (rules §11)")
