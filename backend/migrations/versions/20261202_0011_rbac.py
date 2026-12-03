"""역할·권한 테이블 (F-05): role·role_permission·membership_role, `company_membership UNIQUE(company_id, id)`.

- 세 테이블 모두 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- 기업별 역할 4종·권한표는 이 마이그레이션이 넣지 않는다 — 기업 생성 시드(`provisioning.ROLE_SEEDERS`)가
  만든다. 이미 있는 기업은 `python -m chz_crm.provisioning`(멱등)으로 채운다.
- `role_permission.scope`는 OWN·COMPANY만(TEAM은 P1 — P1이 CHECK를 넓힌다). `access_level`은 FULL·SUMMARY
  (설계 이탈: api-conventions §3.2의 `S`·`O + S` 칸 표현).
- 런타임 역할(crm_app·crm_worker)은 `role`·`role_permission`을 읽기만 한다(MVP 고정 세트, 권한표 변조 방지).
- `company_membership`(RLS 제외 테이블)에 `UNIQUE(company_id, id)`: `membership_role` 복합 FK 대상.

rebase 주의: 앞 Task가 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0011"
down_revision: str | None = "0010"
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


def upgrade() -> None:
    run_as_owner()

    # company_membership(RLS 제외): membership_role 복합 FK 대상
    op.create_unique_constraint(
        "uq_company_membership_company_id_id", "company_membership", ["company_id", "id"]
    )

    op.create_table(
        "role",
        *_common_columns(),
        sa.Column("code", sa.String(50), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("is_system", sa.Boolean(), nullable=False),
        *_common_constraints("role"),
        sa.UniqueConstraint("company_id", "code", name="uq_role_company_id_code"),
    )
    enable_tenant_rls("role")

    op.create_table(
        "role_permission",
        *_common_columns(),
        sa.Column("role_id", sa.Uuid(), nullable=False),
        sa.Column("permission", sa.String(100), nullable=False),
        sa.Column("scope", sa.String(10), nullable=False),
        sa.Column("access_level", sa.String(10), nullable=False),
        *_common_constraints("role_permission"),
        sa.ForeignKeyConstraint(
            ["company_id", "role_id"],
            ["role.company_id", "role.id"],
            name="fk_role_permission_company_id_role_id_role",
        ),
        sa.UniqueConstraint(
            "company_id",
            "role_id",
            "permission",
            "scope",
            name="uq_role_permission_company_id_role_id_permission_scope",
        ),
        sa.CheckConstraint("scope IN ('OWN', 'COMPANY')", name="ck_role_permission_scope"),
        sa.CheckConstraint(
            "access_level IN ('FULL', 'SUMMARY')", name="ck_role_permission_access_level"
        ),
    )
    enable_tenant_rls("role_permission")

    op.create_table(
        "membership_role",
        *_common_columns(),
        sa.Column("membership_id", sa.Uuid(), nullable=False),
        sa.Column("role_id", sa.Uuid(), nullable=False),
        *_common_constraints("membership_role"),
        sa.ForeignKeyConstraint(
            ["company_id", "membership_id"],
            ["company_membership.company_id", "company_membership.id"],
            name="fk_membership_role_company_id_membership_id_company_membership",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "role_id"],
            ["role.company_id", "role.id"],
            name="fk_membership_role_company_id_role_id_role",
        ),
        sa.UniqueConstraint(
            "company_id",
            "membership_id",
            "role_id",
            name="uq_membership_role_company_id_membership_id_role_id",
        ),
    )
    enable_tenant_rls("membership_role")

    # MVP 역할 고정 세트: 런타임 역할은 역할·권한표를 바꿀 수 없다(시드는 crm_owner).
    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON role, role_permission FROM {roles}")


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
