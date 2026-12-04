"""고객·담당자·주소 (V1 C-01·C-02): account·contact·account_address.

- 세 테이블 모두 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- account ↔ contact 순환: 주요 담당자 복합 FK `account(company_id, id, primary_contact_id) → contact(company_id,
  account_id, id)`는 contact 생성 뒤에 붙인다. 이 마이그레이션에서 막 만든 빈 테이블이지만, 규칙대로 RLS 테이블에
  FK를 추가하는 문장은 `SET ROLE` 없이 부트스트랩 관리자로 실행한다(RESET ROLE 뒤).
- 확정 키 부분 유일 인덱스 `uq_account_registration_key`(보관 포함, `WHERE registration_no_normalized IS NOT NULL`).
- 물리 삭제 금지(dm §1.1): 런타임 역할의 account·contact DELETE·TRUNCATE 권한을 회수한다. 주소는 일괄 교체라 둔다.

rebase 주의: 앞 Task가 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0012"
down_revision: str | None = "0011"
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


def _owner_fk(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["company_id", "owner_user_id"],
        ["company_membership.company_id", "company_membership.user_id"],
        name=f"fk_{table}_company_id_owner_user_id_company_membership",
    )


def upgrade() -> None:
    run_as_owner()

    op.create_table(
        "account",
        *_common_columns(),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("account_number", sa.String(30), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("name_normalized", sa.String(200), nullable=False),
        sa.Column("jurisdiction", sa.String(10), nullable=True),
        sa.Column("registration_type", sa.String(20), nullable=True),
        sa.Column("registration_no", sa.String(50), nullable=True),
        sa.Column("registration_no_normalized", sa.String(50), nullable=True),
        sa.Column("classification_code", sa.Uuid(), nullable=True),
        sa.Column("phone", sa.String(50), nullable=True),
        sa.Column("phone_e164", sa.String(20), nullable=True),
        sa.Column("website_domain", sa.String(253), nullable=True),
        sa.Column("primary_contact_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_team_id", sa.Uuid(), nullable=True),
        sa.Column(
            "custom_fields",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default="{}",
            nullable=False,
        ),
        *_common_constraints("account"),
        sa.UniqueConstraint(
            "company_id", "account_number", name="uq_account_company_id_account_number"
        ),
        _owner_fk("account"),
        sa.ForeignKeyConstraint(
            ["company_id", "classification_code"],
            ["code_value.company_id", "code_value.id"],
            name="fk_account_company_id_classification_code_code_value",
        ),
        sa.CheckConstraint("status IN ('ACTIVE', 'ARCHIVED')", name="ck_account_status"),
        sa.CheckConstraint(
            "(status = 'ARCHIVED') = (archived_at IS NOT NULL)", name="ck_account_archived_at"
        ),
        sa.CheckConstraint(
            "(jurisdiction IS NULL AND registration_type IS NULL AND registration_no IS NULL "
            "AND registration_no_normalized IS NULL) OR (jurisdiction IS NOT NULL AND "
            "registration_type IS NOT NULL AND registration_no IS NOT NULL AND "
            "registration_no_normalized IS NOT NULL)",
            name="ck_account_registration_complete",
        ),
    )
    enable_tenant_rls("account")
    op.create_index(
        "uq_account_registration_key",
        "account",
        ["company_id", "jurisdiction", "registration_type", "registration_no_normalized"],
        unique=True,
        postgresql_where=sa.text("registration_no_normalized IS NOT NULL"),
    )
    for column in ("name_normalized", "website_domain", "phone_e164", "owner_user_id"):
        op.create_index(f"ix_account_company_id_{column}", "account", ["company_id", column])

    op.create_table(
        "contact",
        *_common_columns(),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("business_email", sa.String(254), nullable=True),
        sa.Column("email_normalized", sa.String(254), nullable=True),
        sa.Column("business_phone", sa.String(50), nullable=True),
        sa.Column("phone_e164", sa.String(20), nullable=True),
        sa.Column("job_title", sa.String(100), nullable=True),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_team_id", sa.Uuid(), nullable=True),
        sa.Column(
            "custom_fields",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default="{}",
            nullable=False,
        ),
        *_common_constraints("contact"),
        sa.ForeignKeyConstraint(
            ["company_id", "account_id"],
            ["account.company_id", "account.id"],
            name="fk_contact_company_id_account_id_account",
        ),
        _owner_fk("contact"),
        sa.UniqueConstraint(
            "company_id", "account_id", "id", name="uq_contact_company_id_account_id_id"
        ),
        sa.CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_contact_status"),
    )
    enable_tenant_rls("contact")
    for column in ("account_id", "email_normalized", "owner_user_id"):
        op.create_index(f"ix_contact_company_id_{column}", "contact", ["company_id", column])

    op.create_table(
        "account_address",
        *_common_columns(),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("type", sa.String(16), nullable=False),
        sa.Column("line1", sa.String(200), nullable=False),
        sa.Column("line2", sa.String(200), nullable=True),
        sa.Column("city", sa.String(100), nullable=True),
        sa.Column("postal_code", sa.String(20), nullable=True),
        sa.Column("country", sa.String(2), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        *_common_constraints("account_address"),
        sa.ForeignKeyConstraint(
            ["company_id", "account_id"],
            ["account.company_id", "account.id"],
            name="fk_account_address_company_id_account_id_account",
        ),
        sa.CheckConstraint(
            "type IN ('BILLING', 'SHIPPING', 'OTHER')", name="ck_account_address_type"
        ),
    )
    enable_tenant_rls("account_address")
    op.create_index(
        "ix_account_address_company_id_account_id", "account_address", ["company_id", "account_id"]
    )
    op.create_index(
        "uq_account_address_default",
        "account_address",
        ["company_id", "account_id", "type"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )

    # 물리 삭제 금지 (dm §1.1 삭제 정책)
    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE DELETE, TRUNCATE ON account, contact FROM {roles}")

    # 순환 FK: RLS 테이블에 FK를 추가하는 문장은 부트스트랩 관리자로(rules §11)
    op.execute("RESET ROLE")
    op.create_foreign_key(
        "fk_account_company_id_id_primary_contact_id_contact",
        "account",
        "contact",
        ["company_id", "id", "primary_contact_id"],
        ["company_id", "account_id", "id"],
    )


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
