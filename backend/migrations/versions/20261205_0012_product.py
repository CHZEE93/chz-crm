"""상품 카탈로그 `product` (V5, data-model §3.3, ADR-015).

- 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- 코드는 기업 안에서 유일(`UNIQUE(company_id, code)`). 물리 삭제 없음 — 비활성화(`is_active`)만 있다.
- `uom_id`·`default_tax_rate_id`는 F-08 기준 정보(`unit_of_measure`·`tax_rate`)를 복합 FK로 가리킨다.
- `custom_fields`는 P2 예약 컬럼(ADR-006) — 기본값 `{}`.

rebase 주의: 앞 Task가 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0012
Revises: 0011
Create Date: 2026-12-05
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    run_as_owner()
    op.create_table(
        "product",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("type", sa.String(10), nullable=False),
        sa.Column("uom_id", sa.Uuid(), nullable=False),
        sa.Column("base_price", sa.Numeric(19, 4), nullable=False),
        sa.Column("default_tax_rate_id", sa.Uuid(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("is_sellable", sa.Boolean(), nullable=False),
        sa.Column("master_source", sa.String(10), nullable=False),
        sa.Column(
            "custom_fields",
            postgresql.JSONB(),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_product"),
        sa.UniqueConstraint("company_id", "id", name="uq_product_company_id_id"),
        sa.UniqueConstraint("company_id", "code", name="uq_product_company_id_code"),
        sa.ForeignKeyConstraint(
            ["company_id"], ["company.id"], name="fk_product_company_id_company"
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], ["app_user.id"], name="fk_product_created_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["updated_by"], ["app_user.id"], name="fk_product_updated_by_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "uom_id"],
            ["unit_of_measure.company_id", "unit_of_measure.id"],
            name="fk_product_company_id_uom_id_unit_of_measure",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "default_tax_rate_id"],
            ["tax_rate.company_id", "tax_rate.id"],
            name="fk_product_company_id_default_tax_rate_id_tax_rate",
        ),
        sa.CheckConstraint("type IN ('GOODS', 'SERVICE')", name="ck_product_type"),
        sa.CheckConstraint("master_source IN ('CRM', 'ERP')", name="ck_product_master_source"),
        sa.CheckConstraint("base_price >= 0", name="ck_product_base_price"),
    )
    enable_tenant_rls("product")


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
