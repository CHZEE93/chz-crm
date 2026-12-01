"""큐 테이블 next_attempt_at NOT NULL과 Worker 점유 인덱스 (F-02b, data-model §3.4, rules §1·§9).

- `integration_request`·`outbox_event`의 `next_attempt_at`을 NOT NULL로 바꾼다(0003은 NULL 허용).
  **기존 NULL 행은 그 행의 `created_at`(생성 시 앱 Clock 값)으로 채운다** — "생성 시 생성 시각(Clock)으로
  채운다"는 규칙과 같은 값이고, DB `now()`를 쓰지 않는다(rules §6). 종결 상태 행도 같은 값으로 채운다
  (부분 인덱스에서 빠지므로 무방, rules §9). `updated_*`·`version`은 바꾸지 않는다(스키마 보정이지 업무 변경이 아님).
  채우기는 `SET ROLE` 전, 부트스트랩 관리자(슈퍼유저, RLS 우회)로 실행한다: 큐 테이블은 FORCE RLS라
  `crm_owner`로는 기업 컨텍스트 없이 행을 볼 수 없다(rls-spike-report §5-2와 같은 경로).
- Worker 점유 부분 인덱스 `(status, next_attempt_at) WHERE status IN (점유 대상 상태)` — 테이블마다 1개.
  `company_id` 선두 규칙의 유일한 예외이고 규약 검사(`schema_conventions`)의 이름 허용 목록에 있다.
- 컬럼을 더하지 않으므로 `enable_worker_claim()` 재호출은 필요 없다(crm_worker 컬럼 UPDATE 권한은 컬럼 목록
  기준이고 NOT NULL·인덱스는 권한을 바꾸지 않는다). 재호출하면 정책 CREATE가 중복으로 실패한다.

Revision ID: 0006
Revises: 0005
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.migration_ops import run_as_owner

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# (테이블, 점유 인덱스, 점유 대상 상태) — 모델(`modules/integration/infrastructure/models.py`)과 같다.
# 마이그레이션은 이후 모델 변경에 흔들리지 않게 값을 고정해 둔다.
CLAIM_INDEXES = (
    ("integration_request", "ix_integration_request_claim", "'PENDING', 'RETRYABLE_FAILURE'"),
    ("outbox_event", "ix_outbox_event_claim", "'PENDING', 'FAILED'"),
)


def _require_rls_bypass() -> None:
    bypass = (
        op.get_bind()
        .execute(
            sa.text("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user")
        )
        .scalar_one()
    )
    if not bypass:
        raise RuntimeError(
            "0006은 부트스트랩 관리자(슈퍼유저)로 실행한다: FORCE RLS 큐 테이블의 기존 NULL 행을 채워야 한다"
        )


def upgrade() -> None:
    # 한 트랜잭션에서 앞 리비전들이 이어 적용되면 SET LOCAL ROLE crm_owner가 남아 있다 → 접속 역할로 되돌린다.
    op.execute("RESET ROLE")
    _require_rls_bypass()
    for table, _, _ in CLAIM_INDEXES:
        queue = sa.table(table, sa.column("next_attempt_at"), sa.column("created_at"))
        op.execute(
            queue.update()
            .where(queue.c.next_attempt_at.is_(None))
            .values(next_attempt_at=queue.c.created_at)
        )

    run_as_owner()
    for table, index, statuses in CLAIM_INDEXES:
        op.alter_column(
            table,
            "next_attempt_at",
            existing_type=sa.DateTime(timezone=True),
            nullable=False,
        )
        op.create_index(
            index,
            table,
            ["status", "next_attempt_at"],
            postgresql_where=sa.text(f"status IN ({statuses})"),
        )


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
