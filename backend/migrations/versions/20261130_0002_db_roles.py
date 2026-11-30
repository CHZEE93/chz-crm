"""DB 역할 3종과 스키마 권한 (rules §2, F-02).

- `crm_owner`: 테이블 소유·마이그레이션. `crm_app`/`crm_worker`: 런타임(소유자 아님, BYPASSRLS 없음).
- 비밀번호는 환경 변수(`CRM_DB_OWNER_PASSWORD`, `CRM_DB_APP_PASSWORD`, `CRM_DB_WORKER_PASSWORD`).
- 스키마 `public`: 소유 역할만 CREATE, 런타임 역할은 USAGE.
- 기본 권한: `crm_owner`가 만드는 테이블에 런타임 역할 SELECT/INSERT/UPDATE/DELETE.
  (`audit_log`의 UPDATE/DELETE 회수는 F-06, RLS 정책은 F-03)
- `alembic_version`을 `crm_owner` 소유로 바꿔, 이후 마이그레이션을 `crm_owner`로 접속해 실행할 수 있게 한다.

이 리비전은 역할을 만들 수 있는 부트스트랩 관리자 접속으로 실행한다.

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-30
"""

from collections.abc import Sequence

from alembic import op

from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE, WORKER_ROLE
from chz_crm.shared.migration_ops import ensure_roles

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    ensure_roles(op.get_bind())
    runtime = f"{APP_ROLE}, {WORKER_ROLE}"
    op.execute(f"REVOKE CREATE ON SCHEMA public FROM PUBLIC, {runtime}")
    op.execute(f"GRANT USAGE, CREATE ON SCHEMA public TO {OWNER_ROLE}")
    op.execute(f"GRANT USAGE ON SCHEMA public TO {runtime}")
    op.execute(
        f"ALTER DEFAULT PRIVILEGES FOR ROLE {OWNER_ROLE} IN SCHEMA public "
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {runtime}"
    )
    op.execute(f"ALTER TABLE alembic_version OWNER TO {OWNER_ROLE}")


def downgrade() -> None:
    # forward-only (rules §11): 되돌리기는 새 마이그레이션으로 한다.
    raise NotImplementedError("forward-only migration")
