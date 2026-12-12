"""시스템 관리 낙관적 잠금 버전 (V9): company·company_membership·code_value에 `version`.

- 관리 API(기업 설정·사용자·공통 코드)의 `If-Match`/`ETag`가 쓴다(ADR-009). 기존 행은 1로 시작한다
  (`NOT NULL DEFAULT 1`은 PG11+에서 테이블을 다시 쓰지 않는다). 모델 `Versioned`(server_default 1)와 같다.
- 기존 RLS 테이블(company·code_value)과 RLS 제외 테이블(company_membership)의 컬럼 추가뿐이다: 새 테이블·FK·정책 변경 없음.
  `crm_owner`로 전환해 실행한다(테이블 소유자, rules §11).

Revision ID: 0018
Revises: 0017
Create Date: 2026-12-12
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from chz_crm.shared.migration_ops import run_as_owner

revision: str = "0018"
down_revision: str | None = "0017"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLES = ("company", "company_membership", "code_value")


def upgrade() -> None:
    run_as_owner()
    for table in TABLES:
        op.add_column(
            table,
            sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        )


def downgrade() -> None:
    raise NotImplementedError("forward-only")
