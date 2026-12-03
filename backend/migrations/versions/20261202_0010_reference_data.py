"""기준 정보 테이블 (F-08): currency·code_set·code_value·tax_rate·unit_of_measure·number_sequence·
pipeline·pipeline_stage, 그리고 보류 FK `company.base_currency → currency`.

- `currency`: 전역(기업 컬럼 없음, RLS 제외 — `PRE_COMPANY_TABLES`). 행은 여기서 넣는다(ISO 4217 minor unit).
  런타임 역할은 읽기만(INSERT·UPDATE·DELETE·TRUNCATE 회수).
- 나머지 7개는 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
  기업별 행은 이 마이그레이션이 넣지 않는다 — 기업 생성 시드 함수(`provisioning`)가 만든다.
- `company.base_currency → currency` FK는 이미 있는 RLS 테이블에 거는 FK라 **`SET ROLE` 없이 부트스트랩
  관리자**로 실행한다(rules §11). 그래서 DDL(`crm_owner`)을 모두 끝낸 뒤 마지막에 둔다.

rebase 주의: 앞 Task가 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0010"
down_revision: str | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: ISO 4217 minor unit (기술 사실 확인서 §3.12). 이름은 표시용.
CURRENCIES = (
    ("KRW", 0, "대한민국 원"),
    ("USD", 2, "미국 달러"),
    ("JPY", 0, "일본 엔"),
    ("EUR", 2, "유로"),
    ("CNY", 2, "중국 위안"),
)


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

    # ------------------------------------------------------------ currency (전역, 읽기 전용)
    currency = op.create_table(
        "currency",
        sa.Column("code", sa.String(3), nullable=False),
        sa.Column("minor_unit", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.PrimaryKeyConstraint("code", name="pk_currency"),
        sa.CheckConstraint("minor_unit BETWEEN 0 AND 4", name="ck_currency_minor_unit"),
    )
    op.bulk_insert(currency, [{"code": c, "minor_unit": m, "name": n} for c, m, n in CURRENCIES])
    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON currency FROM {roles}")

    # ------------------------------------------------------------ 코드셋
    op.create_table(
        "code_set",
        *_common_columns(),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("is_system", sa.Boolean(), nullable=False),
        *_common_constraints("code_set"),
        sa.UniqueConstraint("company_id", "code", name="uq_code_set_company_id_code"),
    )
    enable_tenant_rls("code_set")

    op.create_table(
        "code_value",
        *_common_columns(),
        sa.Column("code_set_id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("label", sa.String(100), nullable=False),
        sa.Column("requires_note", sa.Boolean(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        *_common_constraints("code_value"),
        sa.ForeignKeyConstraint(
            ["company_id", "code_set_id"],
            ["code_set.company_id", "code_set.id"],
            name="fk_code_value_company_id_code_set_id_code_set",
        ),
        sa.UniqueConstraint(
            "company_id", "code_set_id", "code", name="uq_code_value_company_id_code_set_id_code"
        ),
    )
    enable_tenant_rls("code_value")

    # ------------------------------------------------------------ 세율·단위
    op.create_table(
        "tax_rate",
        *_common_columns(),
        sa.Column("code", sa.String(30), nullable=False),
        sa.Column("rate", sa.Numeric(5, 2), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        *_common_constraints("tax_rate"),
        sa.UniqueConstraint("company_id", "code", name="uq_tax_rate_company_id_code"),
        sa.CheckConstraint("rate >= 0 AND rate <= 100", name="ck_tax_rate_rate"),
    )
    op.create_index(
        "uq_tax_rate_company_id_default",
        "tax_rate",
        ["company_id"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )
    enable_tenant_rls("tax_rate")

    op.create_table(
        "unit_of_measure",
        *_common_columns(),
        sa.Column("code", sa.String(20), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("decimal_places", sa.Integer(), nullable=False),
        *_common_constraints("unit_of_measure"),
        sa.UniqueConstraint("company_id", "code", name="uq_unit_of_measure_company_id_code"),
        sa.CheckConstraint(
            "decimal_places BETWEEN 0 AND 4", name="ck_unit_of_measure_decimal_places"
        ),
    )
    enable_tenant_rls("unit_of_measure")

    # ------------------------------------------------------------ 채번
    op.create_table(
        "number_sequence",
        *_common_columns(),
        sa.Column("doc_type", sa.String(30), nullable=False),
        sa.Column("prefix", sa.String(10), nullable=False),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("next_value", sa.BigInteger(), nullable=False),
        *_common_constraints("number_sequence"),
        sa.UniqueConstraint(
            "company_id", "doc_type", "year", name="uq_number_sequence_company_id_doc_type_year"
        ),
        sa.CheckConstraint("year >= 0", name="ck_number_sequence_year"),
        sa.CheckConstraint("next_value >= 1", name="ck_number_sequence_next_value"),
    )
    enable_tenant_rls("number_sequence")

    # ------------------------------------------------------------ 파이프라인·단계
    op.create_table(
        "pipeline",
        *_common_columns(),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        *_common_constraints("pipeline"),
        sa.UniqueConstraint("company_id", "name", name="uq_pipeline_company_id_name"),
    )
    op.create_index(
        "uq_pipeline_company_id_default",
        "pipeline",
        ["company_id"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )
    enable_tenant_rls("pipeline")

    op.create_table(
        "pipeline_stage",
        *_common_columns(),
        sa.Column("pipeline_id", sa.Uuid(), nullable=False),
        sa.Column("stage_key", sa.String(20), nullable=False),
        sa.Column("label", sa.String(100), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("category", sa.String(10), nullable=False),
        sa.Column("allows_quote_send", sa.Boolean(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        *_common_constraints("pipeline_stage"),
        sa.ForeignKeyConstraint(
            ["company_id", "pipeline_id"],
            ["pipeline.company_id", "pipeline.id"],
            name="fk_pipeline_stage_company_id_pipeline_id_pipeline",
        ),
        sa.UniqueConstraint(
            "company_id",
            "pipeline_id",
            "stage_key",
            name="uq_pipeline_stage_company_id_pipeline_id_stage_key",
        ),
        sa.CheckConstraint(
            "stage_key IN ('QUALIFICATION', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST')",
            name="ck_pipeline_stage_stage_key",
        ),
        sa.CheckConstraint(
            "category IN ('OPEN', 'WON', 'LOST')", name="ck_pipeline_stage_category"
        ),
        sa.CheckConstraint(
            "category = CASE WHEN stage_key IN ('WON', 'LOST') THEN stage_key ELSE 'OPEN' END",
            name="ck_pipeline_stage_category_matches_key",
        ),
    )
    enable_tenant_rls("pipeline_stage")

    # ------------------------------------------------------------ 보류 FK: company.base_currency → currency
    # 기존 RLS 테이블에 거는 FK: SET ROLE 없이 부트스트랩 관리자(슈퍼유저)로 — 모든 기업 행을 검증한다.
    op.execute("RESET ROLE")
    bind = op.get_bind()
    is_super = bind.execute(
        sa.text(
            "SELECT r.rolsuper FROM pg_roles r "
            "WHERE r.rolname = current_user AND current_user = session_user"
        )
    ).scalar_one_or_none()
    if not is_super:
        raise RuntimeError(
            "company.base_currency FK는 부트스트랩 관리자(슈퍼유저) 접속으로 실행한다 (rules §11)"
        )
    op.create_foreign_key(
        "fk_company_base_currency_currency", "company", "currency", ["base_currency"], ["code"]
    )


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
