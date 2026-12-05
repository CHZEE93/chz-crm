"""최초 관리자 시드 (F-04 인수 조건 9). 비밀번호는 환경 변수에서만 받는다 — 코드·저장소에 없다.

**명령은 `python -m chz_crm.provisioning admin`이다**(FIX-sales-manager-perm). 기업 생성·기준 정보·역할 시드는
composition 쪽(`chz_crm.provisioning`)이 하고 iam은 그것을 import할 수 없으므로(architecture §4.3), 이 함수는
기업 준비 함수(`prepare_company`)를 받아 부른다. 이 모듈을 직접 실행하면 옮겨진 명령을 알리고 종료 코드 2.

    docker compose run --rm \\
      -e CRM_SEED_ADMIN_EMAIL=admin@example.invalid -e CRM_SEED_ADMIN_PASSWORD \\
      migrate python -m chz_crm.provisioning admin

환경 변수
- `CRM_SEED_ADMIN_EMAIL` (필수), `CRM_SEED_ADMIN_PASSWORD` (필수, 12자 이상), `CRM_SEED_ADMIN_DISPLAY_NAME`
  (기본 "관리자")
- `CRM_SEED_COMPANY_ID`: 이미 있는 기업에 붙일 때. 없으면 새 기업을 만든다(`CRM_SEED_COMPANY_NAME`, 기본
  "기본 기업", 통화 KRW·Asia/Seoul·ko-KR — `provisioning.provision_company` 기본값).
- DB 접속은 마이그레이션 접속(`CRM_DB_MIGRATION_*`, `migrate` 서비스와 같은 부트스트랩 자격 증명)을 쓴다.
  런타임 역할에는 `company` INSERT 권한이 없다(rules §2 시드 경로).

동작
- 기업은 항상 `prepare_company`로 준비한다: 새 기업이면 기업 행 + 기준 정보 + 역할 4종·권한표, 이미 있는 기업이면
  빠진 기준 정보·역할을 채운다(멱등). "기업은 있는데 기준 정보·역할이 없는" 상태를 만들지 않는다.
- 같은 이메일의 사용자가 이미 있으면 사용자는 바꾸지 않고(비밀번호 덮어쓰기 없음) 그 기본 기업만 준비한다(멱등).
- 새 사용자: 한 트랜잭션에서 `crm_owner`로 전환 → 기업 준비 → `app_user`(Argon2id) → 기본 `company_membership`
  (ACTIVE, is_default) → **ADMIN** 역할(F-05). 역할 행의 행위자(`created_by`)는 시스템 사용자.
"""

from __future__ import annotations

import logging
import sys
from datetime import datetime
from typing import Protocol
from uuid import UUID

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.application import rbac_admin, reference_seed
from chz_crm.modules.iam.domain.auth import normalize_email
from chz_crm.modules.iam.domain.rbac import RoleCode
from chz_crm.modules.iam.infrastructure import passwords
from chz_crm.modules.iam.infrastructure.models import (
    ACTIVE,
    AppUser,
    Company,
    CompanyMembership,
)
from chz_crm.shared.migration_ops import assume_owner_role
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context

logger = logging.getLogger("chz_crm.seed_admin")

MIN_PASSWORD_LENGTH = 12
MOVED_COMMAND = "python -m chz_crm.provisioning admin"


class CompanyPreparer(Protocol):
    """기업 준비(시드 경로): `company_id`가 None이면 `name`으로 새 기업을 만들고, 아니면 그 기업의 빠진 기준 정보·
    역할을 채운다(멱등). 기업 id를 돌려준다. 구현은 `chz_crm.provisioning.prepare_company`."""

    def __call__(
        self, conn: Connection, *, company_id: UUID | None, name: str, now: datetime
    ) -> UUID: ...


class SeedAdminSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CRM_SEED_", extra="ignore", frozen=True)

    admin_email: str = Field(min_length=3, max_length=320)
    admin_password: SecretStr = Field(min_length=MIN_PASSWORD_LENGTH, max_length=1024)
    admin_display_name: str = Field(default="관리자", min_length=1, max_length=200)
    company_id: UUID | None = None
    company_name: str = Field(default="기본 기업", min_length=1, max_length=200)


def default_company_of(conn: Connection, email: str) -> UUID | None:
    """이 이메일 사용자의 기본 기업(시드 경로, 부트스트랩·crm_owner 접속). 없으면 None."""
    session = Session(bind=conn)
    try:
        row = session.execute(
            select(CompanyMembership.company_id)
            .join(AppUser, AppUser.id == CompanyMembership.user_id)
            .where(AppUser.email == normalize_email(email), CompanyMembership.is_default)
        ).first()
    finally:
        session.close()
    return None if row is None else row[0]


def seed_admin(
    conn: Connection,
    seed: SeedAdminSettings,
    *,
    now: datetime,
    prepare_company: CompanyPreparer,
) -> UUID | None:
    """열린 트랜잭션에서 관리자를 만든다. 만든 사용자 id, 이미 있으면 None(그 기본 기업은 준비한다)."""
    assume_owner_role(conn)
    email = normalize_email(seed.admin_email)
    session = Session(bind=conn)
    if session.scalars(select(AppUser).where(AppUser.email == email)).one_or_none() is not None:
        session.close()
        existing = default_company_of(conn, email)
        if existing is not None:
            prepare_company(conn, company_id=existing, name=seed.company_name, now=now)
        return None

    if seed.company_id is not None:
        set_db_company_context(conn, seed.company_id)  # company는 RLS — 컨텍스트 설정 뒤 확인
        if (
            session.scalars(select(Company).where(Company.id == seed.company_id)).one_or_none()
            is None
        ):
            raise SystemExit(f"CRM_SEED_COMPANY_ID 기업이 없다: {seed.company_id}")
    session.close()
    company_id = prepare_company(conn, company_id=seed.company_id, name=seed.company_name, now=now)
    assume_owner_role(conn)
    set_db_company_context(conn, company_id)

    session = Session(bind=conn)
    user = AppUser(
        id=new_id(),
        email=email,
        password_hash=passwords.hash_password(seed.admin_password.get_secret_value()),
        display_name=seed.admin_display_name,
        status=ACTIVE,
        is_system=False,
        created_at=now,
        updated_at=now,
    )
    session.add(user)
    session.flush()
    session.add(
        CompanyMembership(
            id=new_id(),
            company_id=company_id,
            user_id=user.id,
            status=ACTIVE,
            is_default=True,
            created_at=now,
            updated_at=now,
        )
    )
    session.flush()
    session.close()
    # F-05: 최초 관리자에게 ADMIN (역할 4종은 prepare_company가 이미 시드했다 — grant는 멱등으로 다시 확인)
    system_user_id = reference_seed.ensure_system_user(conn, now=now)
    rbac_admin.grant_role_on_seed(
        conn,
        company_id=company_id,
        user_id=user.id,
        role=RoleCode.ADMIN,
        actor_user_id=system_user_id,
        now=now,
    )
    return user.id


def main() -> int:
    """옮겨진 명령 안내. 여기서 실행하면 기준 정보 없는 기업이 생길 수 있어 아무것도 하지 않는다."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logger.error("이 명령은 옮겨졌다 — 아무것도 바꾸지 않았다. 대신: %s", MOVED_COMMAND)
    return 2


if __name__ == "__main__":
    sys.exit(main())
