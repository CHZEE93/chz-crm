"""Lead (V2 C-03): lead 테이블.

- 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- 상태와 함께 채워져야 하는 값(부적격 사유·전환 결과)은 CHECK로 묶는다.
- 전환 담당자 복합 FK `lead(company_id, converted_account_id, converted_contact_id) → contact(company_id,
  account_id, id)` — 전환 담당자는 전환 고객 소속만(V-20).
- 전환 기회 FK `lead.converted_opportunity_id → opportunity`(V3 0014가 만든 테이블)는 `create_table`에서 함께.
- 원본 Lead FK `opportunity.source_lead_id → lead`: opportunity는 이미 있는 RLS 테이블이므로 `SET ROLE` 없이
  부트스트랩 관리자로 추가한다(RESET ROLE 뒤, rules §11). opportunity ↔ lead가 서로를 가리킨다.
- 물리 삭제 금지(dm §1.1): 런타임 역할의 lead DELETE·TRUNCATE 권한을 회수한다.

병합 순서 V3 → V2: V3의 0014(opportunity) 뒤에 잇는다.

Revision ID: 0015
Revises: 0014
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _code_fk(column: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["company_id", column],
        ["code_value.company_id", "code_value.id"],
        name=f"fk_lead_company_id_{column}_code_value",
    )


def upgrade() -> None:
    run_as_owner()

    op.create_table(
        "lead",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("company_name", sa.String(200), nullable=False),
        sa.Column("contact_name", sa.String(100), nullable=True),
        sa.Column("email", sa.String(254), nullable=True),
        sa.Column("phone", sa.String(50), nullable=True),
        sa.Column("source_code", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("disqualify_reason_code", sa.Uuid(), nullable=True),
        sa.Column("disqualify_note", sa.String(1000), nullable=True),
        sa.Column("conversion_input_hash", sa.String(64), nullable=True),
        sa.Column("conversion_result", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("converted_account_id", sa.Uuid(), nullable=True),
        sa.Column("converted_contact_id", sa.Uuid(), nullable=True),
        sa.Column("converted_opportunity_id", sa.Uuid(), nullable=True),
        sa.Column("converted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_team_id", sa.Uuid(), nullable=True),
        sa.Column(
            "custom_fields",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default="{}",
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name="pk_lead"),
        sa.UniqueConstraint("company_id", "id", name="uq_lead_company_id_id"),
        sa.ForeignKeyConstraint(["company_id"], ["company.id"], name="fk_lead_company_id_company"),
        sa.ForeignKeyConstraint(
            ["created_by"], ["app_user.id"], name="fk_lead_created_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"], ["app_user.id"], name="fk_lead_updated_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "owner_user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
            name="fk_lead_company_id_owner_user_id_company_membership",
        ),
        _code_fk("source_code"),
        _code_fk("disqualify_reason_code"),
        sa.ForeignKeyConstraint(
            ["company_id", "converted_account_id"],
            ["account.company_id", "account.id"],
            name="fk_lead_company_id_converted_account_id_account",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "converted_account_id", "converted_contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name="fk_lead_converted_contact_contact",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "converted_opportunity_id"],
            ["opportunity.company_id", "opportunity.id"],
            name="fk_lead_company_id_converted_opportunity_id_opportunity",
        ),
        sa.CheckConstraint(
            "status IN ('NEW', 'CONTACTING', 'QUALIFIED', 'CONVERTED', 'DISQUALIFIED')",
            name="ck_lead_status",
        ),
        sa.CheckConstraint(
            "(status = 'DISQUALIFIED') = (disqualify_reason_code IS NOT NULL)",
            name="ck_lead_disqualify_reason",
        ),
        sa.CheckConstraint(
            "status = 'DISQUALIFIED' OR disqualify_note IS NULL", name="ck_lead_disqualify_note"
        ),
        sa.CheckConstraint(
            "(status = 'CONVERTED') = (converted_at IS NOT NULL)", name="ck_lead_converted_at"
        ),
        sa.CheckConstraint(
            "status <> 'CONVERTED' OR (conversion_input_hash IS NOT NULL AND "
            "conversion_result IS NOT NULL AND converted_account_id IS NOT NULL AND "
            "converted_contact_id IS NOT NULL AND converted_opportunity_id IS NOT NULL)",
            name="ck_lead_conversion_complete",
        ),
    )
    enable_tenant_rls("lead")
    for column in (
        "owner_user_id",
        "status",
        "source_code",
        "disqualify_reason_code",
        "converted_account_id",
    ):
        op.create_index(f"ix_lead_company_id_{column}", "lead", ["company_id", column])

    # 물리 삭제 금지 (dm §1.1 삭제 정책)
    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE DELETE, TRUNCATE ON lead FROM {roles}")

    # 기존 RLS 테이블(opportunity)에 FK를 추가하는 문장은 부트스트랩 관리자로(rules §11)
    op.execute("RESET ROLE")
    op.create_foreign_key(
        "fk_opportunity_company_id_source_lead_id_lead",
        "opportunity",
        "lead",
        ["company_id", "source_lead_id"],
        ["company_id", "id"],
    )


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
