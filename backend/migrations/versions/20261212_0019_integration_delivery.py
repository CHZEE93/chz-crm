"""ERP 연동 전달 (V7 C-11·C-12): integration_attempt, external_ref, mock_erp_order.

- 기업 테이블 3개: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- `integration_attempt(company_id, request_id) → integration_request(company_id, id)` 복합 FK.
  `UNIQUE(company_id, request_id, attempt_no)`. 결과 없음 = 진행 중(`finished_at`도 없음).
- `external_ref`: `UNIQUE(company_id, system, target_id, entity_type, external_id)`,
  `UNIQUE(company_id, system, target_id, entity_type, entity_id)` (data-model §3.4).
- `mock_erp_order`: `UNIQUE(company_id, idempotency_key)` — Mock도 키당 주문 1건(integration-contract §6).
- 큐 테이블(`integration_request`·`outbox_event`)의 **컬럼은 바꾸지 않는다** — `enable_worker_claim()` 재호출 불필요.
  연동 요청 목록용 기업 범위 인덱스 `(company_id, created_at, id)`만 더한다(인덱스 선두 규칙 그대로).
- 물리 삭제 금지: 시도 이력·Mock 주문은 런타임 역할의 DELETE·TRUNCATE를 회수한다. 매핑은 정정(UPDATE)만 한다.

Revision ID: 0019
Revises: 0018
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _common(table: str) -> list[sa.schema.SchemaItem]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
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

    op.create_table(
        "integration_attempt",
        *_common("integration_attempt"),
        sa.Column("request_id", sa.Uuid(), nullable=False),
        sa.Column("attempt_no", sa.Integer(), nullable=False),
        sa.Column("trigger", sa.String(16), nullable=False),
        sa.Column("resolved_mapping", postgresql.JSONB(), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("result", sa.String(32), nullable=True),
        sa.Column("action_code", sa.String(64), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("trace_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["company_id", "request_id"],
            ["integration_request.company_id", "integration_request.id"],
            name="fk_integration_attempt_request",
        ),
        sa.UniqueConstraint(
            "company_id",
            "request_id",
            "attempt_no",
            name="uq_integration_attempt_company_id_request_id_attempt_no",
        ),
        sa.CheckConstraint("attempt_no >= 1", name="ck_integration_attempt_attempt_no"),
        sa.CheckConstraint(
            "trigger IN ('AUTO', 'MANUAL_RESUME')", name="ck_integration_attempt_trigger"
        ),
        sa.CheckConstraint(
            "result IS NULL OR result IN ('ACCEPTED', 'DUPLICATE', 'RETRYABLE_ERROR', "
            "'PERMANENT_ERROR', 'ACTION_REQUIRED', 'CLAIM_EXPIRED')",
            name="ck_integration_attempt_result",
        ),
        sa.CheckConstraint(
            "(result IS NULL) = (finished_at IS NULL)", name="ck_integration_attempt_finished"
        ),
    )
    enable_tenant_rls("integration_attempt")

    op.create_table(
        "external_ref",
        *_common("external_ref"),
        sa.Column("system", sa.String(16), nullable=False),
        sa.Column("target_id", sa.String(64), nullable=False),
        sa.Column("entity_type", sa.String(32), nullable=False),
        sa.Column("entity_id", sa.Uuid(), nullable=False),
        sa.Column("external_id", sa.String(100), nullable=False),
        sa.Column("external_code", sa.String(100), nullable=True),
        sa.Column("external_uom", sa.String(32), nullable=True),
        sa.Column("linked_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("linked_by", sa.Uuid(), nullable=False),
        sa.UniqueConstraint(
            "company_id",
            "system",
            "target_id",
            "entity_type",
            "external_id",
            name="uq_external_ref_external_id",
        ),
        sa.UniqueConstraint(
            "company_id",
            "system",
            "target_id",
            "entity_type",
            "entity_id",
            name="uq_external_ref_entity",
        ),
        sa.CheckConstraint("system IN ('ERP', 'MES', 'WMS')", name="ck_external_ref_system"),
        sa.CheckConstraint(
            "entity_type IN ('CUSTOMER', 'PRODUCT', 'SALES_ORDER')",
            name="ck_external_ref_entity_type",
        ),
    )
    enable_tenant_rls("external_ref")

    op.create_table(
        "mock_erp_order",
        *_common("mock_erp_order"),
        sa.Column("idempotency_key", sa.String(200), nullable=False),
        sa.Column("order_ref", sa.String(40), nullable=False),
        sa.Column("commercial_snapshot_hash", sa.String(64), nullable=False),
        sa.UniqueConstraint(
            "company_id", "idempotency_key", name="uq_mock_erp_order_company_id_idempotency_key"
        ),
        sa.UniqueConstraint(
            "company_id", "order_ref", name="uq_mock_erp_order_company_id_order_ref"
        ),
    )
    enable_tenant_rls("mock_erp_order")

    op.create_index(
        "ix_integration_request_company_id_created_at",
        "integration_request",
        ["company_id", "created_at", "id"],
    )

    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE DELETE, TRUNCATE ON integration_attempt, mock_erp_order FROM {roles}")


def downgrade() -> None:
    raise NotImplementedError("forward-only (rules §11)")
