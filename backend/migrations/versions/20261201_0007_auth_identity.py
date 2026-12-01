"""인증·세션·membership 테이블과 `app_user` 보류 FK (F-04, ADR-012, data-model §3.1).

- `app_user`, `company_membership`, `user_session`, `login_throttle`: RLS 제외(기업 이전 단계, rules §1 `PRE_COMPANY_TABLES`).
  정책을 붙이지 않는다. 접근은 iam 전용 리포지토리만, 키 조건은 코드로 강제한다(`identity_guard`).
  새 테이블의 FK는 `create_table`에서 함께 만든다(rules §11).
- 보류 FK(phase2-foundation-tasks §2 보류 FK 목록): 이미 있는 RLS 테이블(큐 테이블 2개, `idempotency_record`)의
  `created_by`·`updated_by` → `app_user(id)`, `idempotency_record.user_id` → `app_user(id)`.
  **`SET ROLE` 없이 부트스트랩 관리자(RLS 우회)로** 추가해 모든 기업의 기존 행을 검증한다(rules §11).
  컬럼을 추가하지 않으므로 큐 테이블의 `enable_worker_claim()` 재호출은 필요 없다(rules §1).

rebase 주의: 앞 Task(F-02b·F-02c)가 먼저 병합되면 `down_revision`을 그 head로 다시 잇는다.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.migration_ops import add_foreign_keys_as_bootstrap, run_as_owner

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: 이미 있는 RLS 테이블에 거는 보류 FK (이름, 테이블, 컬럼, 참조 테이블)
DEFERRED_APP_USER_FKS: tuple[tuple[str, str, str, str], ...] = (
    *(
        (f"fk_{table}_{column}_app_user", table, column, "app_user")
        for table in ("integration_request", "outbox_event", "idempotency_record")
        for column in ("created_by", "updated_by")
    ),
    ("fk_idempotency_record_user_id_app_user", "idempotency_record", "user_id", "app_user"),
)


def upgrade() -> None:
    run_as_owner()
    op.create_table(
        "app_user",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("password_hash", sa.String(255), nullable=True),
        sa.Column("display_name", sa.String(200), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("is_system", sa.Boolean(), nullable=False),
        sa.Column("last_login_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_app_user"),
        sa.UniqueConstraint("email", name="uq_app_user_email"),
        sa.CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_app_user_status"),
        sa.CheckConstraint("email = lower(email)", name="ck_app_user_email_lowercase"),
    )
    op.create_table(
        "company_membership",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False),
        sa.Column("deactivated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_company_membership"),
        sa.ForeignKeyConstraint(
            ["company_id"], ["company.id"], name="fk_company_membership_company_id_company"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["app_user.id"], name="fk_company_membership_user_id_app_user"
        ),
        sa.UniqueConstraint(
            "company_id", "user_id", name="uq_company_membership_company_id_user_id"
        ),
        sa.CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="ck_company_membership_status"),
        sa.CheckConstraint(
            "(status = 'ACTIVE') = (deactivated_at IS NULL)",
            name="ck_company_membership_deactivated_at_status",
        ),
    )
    op.create_index("ix_company_membership_user_id", "company_membership", ["user_id"])
    op.create_index(
        "uq_company_membership_user_id_default",
        "company_membership",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )
    op.create_table(
        "user_session",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("company_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("csrf_token_hash", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("idle_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("absolute_expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_reason", sa.String(32), nullable=True),
        sa.PrimaryKeyConstraint("id", name="pk_user_session"),
        sa.ForeignKeyConstraint(
            ["user_id"], ["app_user.id"], name="fk_user_session_user_id_app_user"
        ),
        sa.ForeignKeyConstraint(
            ["company_id"], ["company.id"], name="fk_user_session_company_id_company"
        ),
        sa.ForeignKeyConstraint(
            ["company_id", "user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
            name="fk_user_session_company_id_user_id_company_membership",
        ),
        sa.UniqueConstraint("token_hash", name="uq_user_session_token_hash"),
    )
    op.create_index("ix_user_session_user_id", "user_session", ["user_id"])
    op.create_index("ix_user_session_company_id_user_id", "user_session", ["company_id", "user_id"])

    # 로그인 실패 제한 상태 (설계 이탈, Architect 확정): 키 = 정규화 이메일의 HMAC, 원문 없음. RLS 제외.
    op.create_table(
        "login_throttle",
        sa.Column("key_hash", sa.String(64), nullable=False),
        sa.Column("failed_count", sa.Integer(), nullable=False),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("key_hash", name="pk_login_throttle"),
        sa.CheckConstraint("failed_count >= 0", name="ck_login_throttle_failed_count"),
    )
    op.create_index("ix_login_throttle_locked_until", "login_throttle", ["locked_until"])

    # 보류 FK: 기존 RLS 테이블 → 부트스트랩 관리자(SET ROLE 없음)로 모든 기업 행 검증 (rules §11)
    add_foreign_keys_as_bootstrap(DEFERRED_APP_USER_FKS)


def downgrade() -> None:
    raise NotImplementedError("forward-only (rules §11)")
