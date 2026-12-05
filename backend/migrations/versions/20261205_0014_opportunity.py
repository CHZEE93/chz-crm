"""영업기회 (V3 C-04): opportunity·opportunity_stage_history, pipeline_stage 복합 FK 대상 유일 제약.

- 두 테이블 모두 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- `(company_id, stage_id, status) → pipeline_stage(company_id, id, category)` 복합 FK(V-20, rules §10)를 위해
  pipeline_stage에 `UNIQUE(company_id, id, category)`를 더한다(기존 테이블에 유일 제약 추가 — FK가 아니라 RLS 우회 불필요).
- 주요 담당자 `(company_id, account_id, primary_contact_id) → contact(company_id, account_id, id)`: 같은 고객 소속만.
- `won_quotation_revision_id`는 FK 없음(rules §4 역방향 참조). `source_lead_id`의 FK는 lead 테이블을 만드는 V2가 건다.
- 물리 삭제 금지(dm §1.1): 런타임 역할의 opportunity DELETE·TRUNCATE 회수. 이력은 추가 전용(UPDATE·DELETE·TRUNCATE 회수).

병합 주의: V2(Lead)가 뒤에 병합되면 그쪽 마이그레이션의 `down_revision`을 이 리비전(0014)으로 잇는다.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MONEY = sa.Numeric(19, 4)


def _common_columns() -> list[sa.Column]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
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
    ]


def upgrade() -> None:
    run_as_owner()

    op.create_unique_constraint(
        "uq_pipeline_stage_company_id_id_category",
        "pipeline_stage",
        ["company_id", "id", "category"],
    )

    op.create_table(
        "opportunity",
        *_common_columns(),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("opportunity_number", sa.String(30), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("primary_contact_id", sa.Uuid(), nullable=True),
        sa.Column("pipeline_id", sa.Uuid(), nullable=False),
        sa.Column("stage_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("expected_amount", MONEY, nullable=True),
        sa.Column("expected_close_date", sa.Date(), nullable=True),
        sa.Column("last_open_stage_id", sa.Uuid(), nullable=True),
        sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("closed_owner_user_id", sa.Uuid(), nullable=True),
        sa.Column("won_amount", MONEY, nullable=True),
        sa.Column("won_quotation_revision_id", sa.Uuid(), nullable=True),
        sa.Column("loss_reason_code", sa.Uuid(), nullable=True),
        sa.Column("close_note", sa.String(1000), nullable=True),
        sa.Column("source_lead_id", sa.Uuid(), nullable=True),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_team_id", sa.Uuid(), nullable=True),
        sa.Column(
            "custom_fields",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default="{}",
            nullable=False,
        ),
        *_common_constraints("opportunity"),
        sa.UniqueConstraint(
            "company_id", "opportunity_number", name="uq_opportunity_company_id_opportunity_number"
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "account_id"],
            ["account.company_id", "account.id"],
            name="fk_opportunity_company_id_account_id_account",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "account_id", "primary_contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name="fk_opportunity_company_id_account_id_primary_contact_id_contact",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "pipeline_id"],
            ["pipeline.company_id", "pipeline.id"],
            name="fk_opportunity_company_id_pipeline_id_pipeline",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "stage_id", "status"],
            ["pipeline_stage.company_id", "pipeline_stage.id", "pipeline_stage.category"],
            name="fk_opportunity_company_id_stage_id_status_pipeline_stage",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "last_open_stage_id"],
            ["pipeline_stage.company_id", "pipeline_stage.id"],
            name="fk_opportunity_last_open_stage_pipeline_stage",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "owner_user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
            name="fk_opportunity_company_id_owner_user_id_company_membership",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "closed_owner_user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
            name="fk_opportunity_closed_owner_company_membership",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "loss_reason_code"],
            ["code_value.company_id", "code_value.id"],
            name="fk_opportunity_company_id_loss_reason_code_code_value",
        ),
        sa.CheckConstraint("status IN ('OPEN', 'WON', 'LOST')", name="ck_opportunity_status"),
        sa.CheckConstraint(
            "(status = 'OPEN') = (closed_at IS NULL)", name="ck_opportunity_closed_at"
        ),
        sa.CheckConstraint(
            "(closed_at IS NULL) = (closed_owner_user_id IS NULL)",
            name="ck_opportunity_closed_owner",
        ),
        sa.CheckConstraint(
            "(status = 'LOST') = (loss_reason_code IS NOT NULL)", name="ck_opportunity_loss_reason"
        ),
        sa.CheckConstraint(
            "(status = 'WON') = (won_amount IS NOT NULL)", name="ck_opportunity_won_amount"
        ),
        sa.CheckConstraint(
            "expected_amount IS NULL OR expected_amount >= 0",
            name="ck_opportunity_expected_amount_non_negative",
        ),
        sa.CheckConstraint(
            "won_amount IS NULL OR won_amount >= 0", name="ck_opportunity_won_amount_non_negative"
        ),
    )
    enable_tenant_rls("opportunity")
    op.create_index(
        "ix_opportunity_company_id_owner_user_id", "opportunity", ["company_id", "owner_user_id"]
    )
    op.create_index(
        "ix_opportunity_company_id_account_id", "opportunity", ["company_id", "account_id"]
    )
    op.create_index(
        "ix_opportunity_company_id_stage_id_expected_close_date",
        "opportunity",
        ["company_id", "stage_id", "expected_close_date"],
    )
    op.create_index("ix_opportunity_company_id_status", "opportunity", ["company_id", "status"])
    op.create_index(
        "ix_opportunity_company_id_closed_at",
        "opportunity",
        ["company_id", "closed_at"],
        postgresql_where=sa.text("closed_at IS NOT NULL"),
    )

    op.create_table(
        "opportunity_stage_history",
        *_common_columns(),
        sa.Column("opportunity_id", sa.Uuid(), nullable=False),
        sa.Column("from_stage_id", sa.Uuid(), nullable=True),
        sa.Column("to_stage_id", sa.Uuid(), nullable=False),
        sa.Column("from_status", sa.String(10), nullable=True),
        sa.Column("to_status", sa.String(10), nullable=False),
        sa.Column("transition", sa.String(10), nullable=False),
        sa.Column("reason", sa.String(1000), nullable=True),
        sa.Column("loss_reason_code", sa.Uuid(), nullable=True),
        sa.Column("owner_user_id_snapshot", sa.Uuid(), nullable=False),
        sa.Column("amount_snapshot", MONEY, nullable=True),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("changed_by", sa.Uuid(), nullable=False),
        *_common_constraints("opportunity_stage_history"),
        sa.ForeignKeyConstraint(
            ["company_id", "opportunity_id"],
            ["opportunity.company_id", "opportunity.id"],
            name="fk_opp_stage_history_opportunity",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "from_stage_id"],
            ["pipeline_stage.company_id", "pipeline_stage.id"],
            name="fk_opp_stage_history_from_stage",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "to_stage_id"],
            ["pipeline_stage.company_id", "pipeline_stage.id"],
            name="fk_opp_stage_history_to_stage",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "loss_reason_code"],
            ["code_value.company_id", "code_value.id"],
            name="fk_opp_stage_history_loss_reason_code",
        ),
        sa.ForeignKeyConstraint(
            ["changed_by"],
            ["app_user.id"],
            name="fk_opportunity_stage_history_changed_by_app_user",
        ),
        sa.CheckConstraint(
            "transition IN ('ADVANCE', 'REGRESS', 'WIN', 'LOSE', 'REOPEN', 'TRANSFER')",
            name="ck_opportunity_stage_history_transition",
        ),
        sa.CheckConstraint(
            "to_status IN ('OPEN', 'WON', 'LOST')", name="ck_opportunity_stage_history_to_status"
        ),
        sa.CheckConstraint(
            "from_status IS NULL OR from_status IN ('OPEN', 'WON', 'LOST')",
            name="ck_opportunity_stage_history_from_status",
        ),
    )
    enable_tenant_rls("opportunity_stage_history")
    op.create_index(
        "ix_opportunity_stage_history_company_id_opportunity_id",
        "opportunity_stage_history",
        ["company_id", "opportunity_id", "changed_at"],
    )

    # 물리 삭제 금지(dm §1.1), 이력은 추가 전용
    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE DELETE, TRUNCATE ON opportunity FROM {roles}")
    op.execute(f"REVOKE UPDATE, DELETE, TRUNCATE ON opportunity_stage_history FROM {roles}")


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
