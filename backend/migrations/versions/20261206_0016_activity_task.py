"""활동·Task (V4 C-05): activity, task 테이블.

- 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- 활동 연결 CHECK `num_nonnulls(account_id, contact_id, lead_id, opportunity_id) >= 1`, 담당자 복합 FK
  `(company_id, account_id, contact_id) → contact(company_id, account_id, id)`(담당자는 연결 고객 소속, dm §3.2).
- Task 상태 CHECK: 완료는 `completed_at` 필수, 취소는 `cancel_reason` 필수(·`completed_at` 공란).
- 물리 삭제 금지(dm §1.1): 런타임 역할의 DELETE·TRUNCATE 권한을 회수한다.
- 기존 RLS 테이블에 FK를 추가하지 않는다(activity·task가 account·contact·lead·opportunity를 가리킨다).

Revision ID: 0016
Revises: 0015
Create Date: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0016"
down_revision: str | None = "0015"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _common_columns() -> list[sa.Column]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
    ]


def _common_constraints(table: str) -> list[sa.schema.SchemaItem]:
    return [
        sa.PrimaryKeyConstraint("id", name=f"pk_{table}"),
        sa.UniqueConstraint("company_id", "id", name=f"uq_{table}_company_id_id"),
        sa.ForeignKeyConstraint(
            ["company_id"], ["company.id"], name=f"fk_{table}_company_id_company"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["app_user.id"], name=f"fk_{table}_created_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"], ["app_user.id"], name=f"fk_{table}_updated_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "owner_user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
            name=f"fk_{table}_company_id_owner_user_id_company_membership",
        ),
    ]


def _fk(table: str, column: str, parent: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["company_id", column],
        [f"{parent}.company_id", f"{parent}.id"],
        name=f"fk_{table}_company_id_{column}_{parent}",
    )


def upgrade() -> None:
    run_as_owner()

    op.create_table(
        "activity",
        *_common_columns(),
        sa.Column("activity_type", sa.String(8), nullable=False),
        sa.Column("subject", sa.String(200), nullable=True),
        sa.Column("body", sa.Text(), nullable=True),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("duration_min", sa.Integer(), nullable=True),
        sa.Column("account_id", sa.Uuid(), nullable=True),
        sa.Column("contact_id", sa.Uuid(), nullable=True),
        sa.Column("lead_id", sa.Uuid(), nullable=True),
        sa.Column("opportunity_id", sa.Uuid(), nullable=True),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_team_id", sa.Uuid(), nullable=True),
        *_common_constraints("activity"),
        _fk("activity", "account_id", "account"),
        sa.ForeignKeyConstraint(
            ["company_id", "account_id", "contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name="fk_activity_contact_contact",
        ),
        _fk("activity", "lead_id", "lead"),
        _fk("activity", "opportunity_id", "opportunity"),
        sa.CheckConstraint(
            "activity_type IN ('CALL', 'EMAIL', 'VISIT', 'MEETING', 'NOTE')",
            name="ck_activity_activity_type",
        ),
        sa.CheckConstraint(
            "num_nonnulls(account_id, contact_id, lead_id, opportunity_id) >= 1",
            name="ck_activity_link",
        ),
        sa.CheckConstraint(
            "(contact_id IS NULL AND opportunity_id IS NULL) OR account_id IS NOT NULL",
            name="ck_activity_account_filled",
        ),
        sa.CheckConstraint(
            "activity_type = 'NOTE' OR subject IS NOT NULL", name="ck_activity_subject"
        ),
        sa.CheckConstraint(
            "activity_type <> 'NOTE' OR body IS NOT NULL", name="ck_activity_note_body"
        ),
        sa.CheckConstraint(
            "duration_min IS NULL OR (duration_min BETWEEN 0 AND 1440 AND activity_type <> 'NOTE')",
            name="ck_activity_duration",
        ),
    )
    enable_tenant_rls("activity")
    op.create_index(
        "ix_activity_company_id_occurred_at", "activity", ["company_id", "occurred_at", "id"]
    )
    op.create_index(
        "ix_activity_company_id_owner_user_id_occurred_at",
        "activity",
        ["company_id", "owner_user_id", "occurred_at"],
    )
    for column in ("account_id", "contact_id", "lead_id", "opportunity_id"):
        op.create_index(
            f"ix_activity_company_id_{column}_occurred_at",
            "activity",
            ["company_id", column, "occurred_at"],
        )

    op.create_table(
        "task",
        *_common_columns(),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("due_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("due_date_only", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("completed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancel_reason", sa.String(500), nullable=True),
        sa.Column("reopened_from_task_id", sa.Uuid(), nullable=True),
        sa.Column("account_id", sa.Uuid(), nullable=True),
        sa.Column("lead_id", sa.Uuid(), nullable=True),
        sa.Column("opportunity_id", sa.Uuid(), nullable=True),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_team_id", sa.Uuid(), nullable=True),
        *_common_constraints("task"),
        _fk("task", "account_id", "account"),
        _fk("task", "lead_id", "lead"),
        _fk("task", "opportunity_id", "opportunity"),
        _fk("task", "reopened_from_task_id", "task"),
        sa.CheckConstraint("status IN ('OPEN', 'DONE', 'CANCELLED')", name="ck_task_status"),
        sa.CheckConstraint(
            "(status = 'DONE') = (completed_at IS NOT NULL)", name="ck_task_completed_at"
        ),
        sa.CheckConstraint(
            "(status = 'CANCELLED') = (cancel_reason IS NOT NULL)", name="ck_task_cancel_reason"
        ),
        sa.CheckConstraint(
            "opportunity_id IS NULL OR account_id IS NOT NULL", name="ck_task_account_filled"
        ),
    )
    enable_tenant_rls("task")
    op.create_index(
        "ix_task_company_id_status_due_at", "task", ["company_id", "status", "due_at", "id"]
    )
    op.create_index(
        "ix_task_company_id_owner_user_id_status_due_at",
        "task",
        ["company_id", "owner_user_id", "status", "due_at"],
    )
    for column in ("account_id", "lead_id", "opportunity_id"):
        op.create_index(
            f"ix_task_company_id_{column}_status", "task", ["company_id", column, "status"]
        )
    op.create_index(
        "ix_task_company_id_reopened_from_task_id", "task", ["company_id", "reopened_from_task_id"]
    )

    # 물리 삭제 금지 (dm §1.1 삭제 정책)
    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE DELETE, TRUNCATE ON activity, task FROM {roles}")


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
