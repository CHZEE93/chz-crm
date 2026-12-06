"""견적 (V6 C-08): quotation, quotation_revision, quotation_line, quotation_status_history.

- 기업 테이블: `create_table`에서 FK를 함께 만들고 직후 `enable_tenant_rls`(rules §11).
- 계보 ↔ 개정(dm §3.3): `UNIQUE(company_id, opportunity_id)`(기회당 계보 1개), `UNIQUE(company_id, quote_number)`,
  `UNIQUE(company_id, quotation_id, revision_no)`, 계보당 유효 개정 1개 부분 유일 인덱스
  `WHERE status IN ('DRAFT','PENDING_APPROVAL','APPROVED','SENT','ACCEPTED')`.
- 다음 단위(C-09·C-10: 전이·수락·만료 기록) 컬럼도 지금 만든다 — 마이그레이션을 다시 뜯지 않게.
- 수락 개정 FK `quotation(company_id, id, accepted_revision_id) → quotation_revision(company_id, quotation_id, id)`는
  두 테이블이 서로를 가리켜 개정 테이블 뒤에, 기존 RLS 테이블에 거는 FK와 같이 부트스트랩 관리자로 단다.
- 보류 FK `integration_request(company_id, source_revision_id) → quotation_revision(company_id, id)`:
  integration_request는 이미 있는 RLS 테이블이므로 `SET ROLE` 없이 부트스트랩 관리자로(RESET ROLE 뒤, rules §11) —
  모든 기업의 기존 행을 검증한다.
- 물리 삭제: 계보·개정은 DELETE·TRUNCATE 회수, 상태 이력은 추가 전용(UPDATE·DELETE·TRUNCATE 회수), 행은 DRAFT 일괄
  교체용 DELETE만 남기고 TRUNCATE 회수(dm §1.1).

Revision ID: 0017
Revises: 0016
Create Date: 2026-12-06
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.db_roles import RUNTIME_ROLES
from chz_crm.shared.migration_ops import enable_tenant_rls, run_as_owner

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MONEY = sa.Numeric(19, 4)
RATE = sa.Numeric(5, 2)
STATUSES = (
    "DRAFT",
    "PENDING_APPROVAL",
    "APPROVED",
    "REJECTED",
    "SENT",
    "ACCEPTED",
    "DECLINED",
    "WITHDRAWN",
    "EXPIRED",
)
ACTIVE_CANDIDATES = ("DRAFT", "PENDING_APPROVAL", "APPROVED", "SENT", "ACCEPTED")
CHANNELS = ("EMAIL", "SIGNED_DOCUMENT", "PURCHASE_ORDER", "OTHER")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _common_columns(*, versioned: bool) -> list[sa.Column]:
    columns = [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=False),
        sa.Column("updated_by", sa.Uuid(), nullable=False),
    ]
    if versioned:
        columns.append(sa.Column("version", sa.Integer(), server_default="1", nullable=False))
    return columns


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


def _fk(table: str, column: str, parent: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["company_id", column],
        [f"{parent}.company_id", f"{parent}.id"],
        name=f"fk_{table}_company_id_{column}_{parent}",
    )


def _user_fk(table: str, column: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint([column], ["app_user.id"], name=f"fk_{table}_{column}_app_user")


def upgrade() -> None:
    run_as_owner()

    op.create_table(
        "quotation",
        *_common_columns(versioned=True),
        sa.Column("quote_number", sa.String(30), nullable=False),
        sa.Column("opportunity_id", sa.Uuid(), nullable=False),
        sa.Column("account_id", sa.Uuid(), nullable=False),
        sa.Column("contact_id", sa.Uuid(), nullable=True),
        sa.Column("latest_revision_no", sa.Integer(), nullable=False),
        sa.Column("accepted_revision_id", sa.Uuid(), nullable=True),
        sa.Column("latest_status", sa.String(20), nullable=False),
        sa.Column("latest_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("latest_subtotal", MONEY, nullable=False),
        sa.Column("latest_grand_total", MONEY, nullable=False),
        sa.Column("owner_user_id", sa.Uuid(), nullable=False),
        sa.Column("owner_team_id", sa.Uuid(), nullable=True),
        *_common_constraints("quotation"),
        sa.UniqueConstraint(
            "company_id", "quote_number", name="uq_quotation_company_id_quote_number"
        ),
        sa.UniqueConstraint(
            "company_id", "opportunity_id", name="uq_quotation_company_id_opportunity_id"
        ),
        _fk("quotation", "opportunity_id", "opportunity"),
        _fk("quotation", "account_id", "account"),
        sa.ForeignKeyConstraint(
            ["company_id", "account_id", "contact_id"],
            ["contact.company_id", "contact.account_id", "contact.id"],
            name="fk_quotation_company_id_account_id_contact_id_contact",
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "owner_user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
            name="fk_quotation_company_id_owner_user_id_company_membership",
        ),
        sa.CheckConstraint(_in("latest_status", STATUSES), name="ck_quotation_latest_status"),
        sa.CheckConstraint("latest_revision_no >= 1", name="ck_quotation_latest_revision_no"),
        sa.CheckConstraint(
            "latest_subtotal >= 0 AND latest_grand_total >= 0", name="ck_quotation_latest_amounts"
        ),
    )
    enable_tenant_rls("quotation")
    op.create_index(
        "ix_quotation_company_id_owner_user_id", "quotation", ["company_id", "owner_user_id"]
    )
    op.create_index("ix_quotation_company_id_account_id", "quotation", ["company_id", "account_id"])
    op.create_index(
        "ix_quotation_company_id_latest_status", "quotation", ["company_id", "latest_status"]
    )

    op.create_table(
        "quotation_revision",
        *_common_columns(versioned=True),
        sa.Column("quotation_id", sa.Uuid(), nullable=False),
        sa.Column("revision_no", sa.Integer(), nullable=False),
        sa.Column("copied_from_revision_id", sa.Uuid(), nullable=True),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False),
        sa.Column("valid_until", sa.Date(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("subtotal", MONEY, nullable=False),
        sa.Column("tax_total", MONEY, nullable=False),
        sa.Column("grand_total", MONEY, nullable=False),
        sa.Column("rounding_mode", sa.String(10), nullable=False),
        sa.Column("tax_calc_mode", sa.String(10), nullable=False),
        sa.Column("terms", sa.String(2000), nullable=True),
        sa.Column("submitted_by", sa.Uuid(), nullable=True),
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decided_by", sa.Uuid(), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_reason", sa.String(1000), nullable=True),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sent_channel", sa.String(30), nullable=True),
        sa.Column("sent_recorded_by", sa.Uuid(), nullable=True),
        sa.Column("accepted_contact_id", sa.Uuid(), nullable=True),
        sa.Column("acceptance_channel", sa.String(20), nullable=True),
        sa.Column("acceptance_channel_note", sa.String(1000), nullable=True),
        sa.Column("acceptance_evidence_ref", sa.String(2048), nullable=True),
        sa.Column("customer_accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("accepted_recorded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("accepted_recorded_by", sa.Uuid(), nullable=True),
        sa.Column("acceptance_input_hash", sa.String(64), nullable=True),
        sa.Column("expired_effective_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expired_recorded_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("close_reason", sa.String(1000), nullable=True),
        *_common_constraints("quotation_revision"),
        sa.UniqueConstraint(
            "company_id",
            "quotation_id",
            "revision_no",
            name="uq_quotation_revision_company_id_quotation_id_revision_no",
        ),
        sa.UniqueConstraint(
            "company_id",
            "quotation_id",
            "id",
            name="uq_quotation_revision_company_id_quotation_id_id",
        ),
        _fk("quotation_revision", "quotation_id", "quotation"),
        sa.ForeignKeyConstraint(
            ["company_id", "quotation_id", "copied_from_revision_id"],
            [
                "quotation_revision.company_id",
                "quotation_revision.quotation_id",
                "quotation_revision.id",
            ],
            name="fk_quotation_revision_copied_from",
        ),
        sa.ForeignKeyConstraint(
            ["currency"], ["currency.code"], name="fk_quotation_revision_currency_currency"
        ),
        _user_fk("quotation_revision", "submitted_by"),
        _user_fk("quotation_revision", "decided_by"),
        _user_fk("quotation_revision", "sent_recorded_by"),
        _user_fk("quotation_revision", "accepted_recorded_by"),
        _fk("quotation_revision", "accepted_contact_id", "contact"),
        sa.CheckConstraint(_in("status", STATUSES), name="ck_quotation_revision_status"),
        sa.CheckConstraint("revision_no >= 1", name="ck_quotation_revision_revision_no"),
        sa.CheckConstraint(
            "subtotal >= 0 AND tax_total >= 0 AND grand_total >= 0",
            name="ck_quotation_revision_amounts_non_negative",
        ),
        sa.CheckConstraint(
            "rounding_mode IN ('HALF_UP')", name="ck_quotation_revision_rounding_mode"
        ),
        sa.CheckConstraint("tax_calc_mode IN ('LINE')", name="ck_quotation_revision_tax_calc_mode"),
        sa.CheckConstraint(
            "decided_by IS NULL OR decided_by <> submitted_by",
            name="ck_quotation_revision_self_decision",
        ),
        sa.CheckConstraint(
            "acceptance_channel IS NULL OR " + _in("acceptance_channel", CHANNELS),
            name="ck_quotation_revision_acceptance_channel",
        ),
        sa.CheckConstraint(
            "(expired_effective_at IS NULL) = (expired_recorded_at IS NULL)",
            name="ck_quotation_revision_expired_pair",
        ),
    )
    enable_tenant_rls("quotation_revision")
    op.create_index(
        "uq_quotation_revision_company_id_quotation_id_active",
        "quotation_revision",
        ["company_id", "quotation_id"],
        unique=True,
        postgresql_where=sa.text(_in("status", ACTIVE_CANDIDATES)),
    )

    op.create_table(
        "quotation_line",
        *_common_columns(versioned=False),
        sa.Column("revision_id", sa.Uuid(), nullable=False),
        sa.Column("line_no", sa.Integer(), nullable=False),
        sa.Column("product_id", sa.Uuid(), nullable=False),
        sa.Column("product_code", sa.String(50), nullable=False),
        sa.Column("product_name", sa.String(200), nullable=False),
        sa.Column("description", sa.String(1000), nullable=True),
        sa.Column("uom_code", sa.String(20), nullable=False),
        sa.Column("quantity", MONEY, nullable=False),
        sa.Column("unit_price", MONEY, nullable=False),
        sa.Column("discount_rate", RATE, nullable=False),
        sa.Column("line_net", MONEY, nullable=False),
        sa.Column("tax_rate", RATE, nullable=False),
        sa.Column("line_tax", MONEY, nullable=False),
        *_common_constraints("quotation_line"),
        sa.UniqueConstraint(
            "company_id",
            "revision_id",
            "line_no",
            name="uq_quotation_line_company_id_revision_id_line_no",
        ),
        _fk("quotation_line", "revision_id", "quotation_revision"),
        _fk("quotation_line", "product_id", "product"),
        sa.CheckConstraint("line_no >= 1", name="ck_quotation_line_line_no"),
        sa.CheckConstraint("quantity > 0", name="ck_quotation_line_quantity"),
        sa.CheckConstraint("unit_price >= 0", name="ck_quotation_line_unit_price"),
        sa.CheckConstraint(
            "discount_rate >= 0 AND discount_rate <= 100", name="ck_quotation_line_discount_rate"
        ),
        sa.CheckConstraint("tax_rate >= 0 AND tax_rate <= 100", name="ck_quotation_line_tax_rate"),
        sa.CheckConstraint(
            "line_net >= 0 AND line_tax >= 0", name="ck_quotation_line_amounts_non_negative"
        ),
    )
    enable_tenant_rls("quotation_line")
    op.create_index(
        "ix_quotation_line_company_id_product_id", "quotation_line", ["company_id", "product_id"]
    )

    op.create_table(
        "quotation_status_history",
        *_common_columns(versioned=False),
        sa.Column("revision_id", sa.Uuid(), nullable=False),
        sa.Column("from_status", sa.String(20), nullable=True),
        sa.Column("to_status", sa.String(20), nullable=False),
        sa.Column("reason", sa.String(1000), nullable=True),
        sa.Column("actor_user_id", sa.Uuid(), nullable=False),
        sa.Column("effective_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        *_common_constraints("quotation_status_history"),
        sa.ForeignKeyConstraint(
            ["company_id", "revision_id"],
            ["quotation_revision.company_id", "quotation_revision.id"],
            name="fk_quotation_status_history_revision",
        ),
        _user_fk("quotation_status_history", "actor_user_id"),
        sa.CheckConstraint(
            _in("to_status", STATUSES), name="ck_quotation_status_history_to_status"
        ),
        sa.CheckConstraint(
            "from_status IS NULL OR " + _in("from_status", STATUSES),
            name="ck_quotation_status_history_from_status",
        ),
    )
    enable_tenant_rls("quotation_status_history")
    op.create_index(
        "ix_quotation_status_history_company_id_revision_id",
        "quotation_status_history",
        ["company_id", "revision_id", "recorded_at"],
    )

    # 물리 삭제 정책 (dm §1.1): 계보·개정 삭제 없음, 상태 이력 추가 전용, 행은 DRAFT 일괄 교체용 DELETE만
    roles = ", ".join(RUNTIME_ROLES)
    op.execute(f"REVOKE DELETE, TRUNCATE ON quotation, quotation_revision FROM {roles}")
    op.execute(f"REVOKE UPDATE, DELETE, TRUNCATE ON quotation_status_history FROM {roles}")
    op.execute(f"REVOKE TRUNCATE ON quotation_line FROM {roles}")

    # 서로를 가리키는 FK·기존 RLS 테이블에 거는 FK는 부트스트랩 관리자로(rules §11): 모든 기업의 기존 행을 검증한다
    op.execute("RESET ROLE")
    op.create_foreign_key(
        "fk_quotation_accepted_revision",
        "quotation",
        "quotation_revision",
        ["company_id", "id", "accepted_revision_id"],
        ["company_id", "quotation_id", "id"],
    )
    op.create_foreign_key(
        "fk_integration_request_source_revision",
        "integration_request",
        "quotation_revision",
        ["company_id", "source_revision_id"],
        ["company_id", "id"],
    )


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
