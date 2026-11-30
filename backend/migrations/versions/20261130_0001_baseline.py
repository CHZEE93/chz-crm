"""baseline: 빈 스키마 (F-01). 업무 테이블·DB 역할은 F-02부터.

Revision ID: 0001
Revises:
Create Date: 2026-11-30
"""

from collections.abc import Sequence

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
