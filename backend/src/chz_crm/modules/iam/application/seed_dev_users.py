"""역할별 개발·CI 전용 시드 사용자 3종 (P3-0b). **운영(`CRM_ENV=prod`)에서는 만들지 않고 거부한다.**

    docker compose run --rm \
      -e CRM_SEED_ADMIN_EMAIL=admin@example.invalid -e CRM_SEED_DEV_PASSWORD \
      migrate python -m chz_crm.provisioning dev-users

명령은 `chz_crm.provisioning dev-users`다(FIX-sales-manager-perm). 이 모듈을 직접 실행하면 옮겨진 명령을 알리고
종료 코드 2(운영이면 기존대로 거부 2).

| 역할 | 기본 이메일(가상) | 표시명(가상) |
|---|---|---|
| SALES_REP | `sales-rep@example.invalid` | 영업 담당자(개발용 · sales-rep) |
| SALES_MANAGER | `sales-manager@example.invalid` | 영업 관리자(개발용 · sales-manager) |
| INTEGRATION_OPERATOR | `integration-operator@example.invalid` | 연동 운영자(개발용 · integration-operator) |

표시명 = `<역할>(개발용 · <이메일 로컬부>)` — 같은 역할을 다른 이메일로 다시 시드해도 계정마다 구분된다.

환경 변수 (접두사 `CRM_SEED_`)
- `CRM_SEED_DEV_PASSWORD` (필수, 12자 이상): 세 사용자 공통 비밀번호. 저장소에는 `.env.example`의 로컬용 값만 둔다.
- `CRM_SEED_COMPANY_ID`: 붙일 기업. 없으면 `CRM_SEED_ADMIN_EMAIL`(`seed_admin`이 만든 관리자)의 기본 기업.
- `CRM_SEED_SALES_REP_EMAIL`·`CRM_SEED_SALES_MANAGER_EMAIL`·`CRM_SEED_INTEGRATION_OPERATOR_EMAIL`: 기본 이메일 덮어쓰기.
- DB 접속은 `migrate` 서비스와 같은 마이그레이션 접속(부트스트랩 자격 증명)이다.

동작: 대상 기업을 먼저 `prepare_company`로 준비한다(빠진 기준 정보·역할을 채움, 멱등 — `seed_admin`과 같은 함수).
같은 이메일이 이미 있으면 그 사용자는 건드리지 않는다(멱등, 비밀번호 덮어쓰기 없음). 없으면 한 트랜잭션에서
`crm_owner`로 `app_user`(Argon2id)·기본 `company_membership`·역할 1개를 만든다.
"""

from __future__ import annotations

import logging
import sys
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.application import rbac_admin, reference_seed
from chz_crm.modules.iam.application.seed_admin import CompanyPreparer
from chz_crm.modules.iam.domain.auth import normalize_email
from chz_crm.modules.iam.domain.rbac import RoleCode
from chz_crm.modules.iam.infrastructure import passwords
from chz_crm.modules.iam.infrastructure.models import (
    ACTIVE,
    AppUser,
    Company,
    CompanyMembership,
)
from chz_crm.shared.config import Settings
from chz_crm.shared.migration_ops import assume_owner_role
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context

logger = logging.getLogger("chz_crm.seed_dev_users")

MIN_PASSWORD_LENGTH = 12
MOVED_COMMAND = "python -m chz_crm.provisioning dev-users"


class DevSeedRefused(RuntimeError):
    """운영 환경에서는 개발·CI 시드 사용자를 만들지 않는다."""


class DevUserSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CRM_SEED_", extra="ignore", frozen=True)

    dev_password: SecretStr = Field(min_length=MIN_PASSWORD_LENGTH, max_length=1024)
    company_id: UUID | None = None
    admin_email: str | None = Field(default=None, max_length=320)
    sales_rep_email: str = "sales-rep@example.invalid"
    sales_manager_email: str = "sales-manager@example.invalid"
    integration_operator_email: str = "integration-operator@example.invalid"


@dataclass(frozen=True)
class DevUser:
    role: RoleCode
    email: str
    display_name: str


#: 역할별 표시명 앞부분. 뒤에 이메일 로컬부를 붙여 같은 역할의 다른 계정(이메일 덮어쓰기로 다시 시드)도 구분한다
#: — 대시보드 담당자별 실적 등에서 이름이 겹치지 않게.
ROLE_LABELS: dict[RoleCode, str] = {
    RoleCode.SALES_REP: "영업 담당자",
    RoleCode.SALES_MANAGER: "영업 관리자",
    RoleCode.INTEGRATION_OPERATOR: "연동 운영자",
}


def display_name(role: RoleCode, email: str) -> str:
    """가상 표시명: `<역할>(개발용 · <이메일 로컬부>)`, 예: `영업 담당자(개발용 · sales-rep)`."""
    local = email.split("@", 1)[0]
    return f"{ROLE_LABELS[role]}(개발용 · {local})"


def dev_users(seed: DevUserSettings) -> tuple[DevUser, ...]:
    items = (
        (RoleCode.SALES_REP, normalize_email(seed.sales_rep_email)),
        (RoleCode.SALES_MANAGER, normalize_email(seed.sales_manager_email)),
        (RoleCode.INTEGRATION_OPERATOR, normalize_email(seed.integration_operator_email)),
    )
    return tuple(DevUser(role, email, display_name(role, email)) for role, email in items)


def _resolve_company(session: Session, seed: DevUserSettings) -> UUID:
    if seed.company_id is not None:
        return seed.company_id
    if seed.admin_email is None:
        raise SystemExit("CRM_SEED_COMPANY_ID 또는 CRM_SEED_ADMIN_EMAIL 중 하나가 필요하다")
    row = session.execute(
        select(CompanyMembership.company_id)
        .join(AppUser, AppUser.id == CompanyMembership.user_id)
        .where(AppUser.email == normalize_email(seed.admin_email), CompanyMembership.is_default)
    ).first()
    if row is None:
        raise SystemExit("CRM_SEED_ADMIN_EMAIL 관리자가 없다 — seed_admin을 먼저 실행한다")
    return row[0]


def seed_dev_users(
    conn: Connection,
    seed: DevUserSettings,
    *,
    env: str,
    now: datetime,
    prepare_company: CompanyPreparer,
) -> list[UUID]:
    """열린 트랜잭션에서 역할별 사용자를 만든다(멱등). 새로 만든 사용자 id 목록. 운영이면 `DevSeedRefused`.

    대상 기업은 사용자를 만들기 전에 `prepare_company`로 준비한다(빠진 기준 정보·역할을 채움)."""
    if env == "prod":
        raise DevSeedRefused("운영 환경(CRM_ENV=prod)에서는 개발·CI 시드 사용자를 만들지 않는다")
    assume_owner_role(conn)
    session = Session(bind=conn)
    company_id = _resolve_company(session, seed)
    set_db_company_context(conn, company_id)  # company는 RLS — 컨텍스트 설정 뒤 확인
    if session.scalars(select(Company).where(Company.id == company_id)).one_or_none() is None:
        raise SystemExit(f"시드 대상 기업이 없다: {company_id}")
    session.close()
    prepare_company(conn, company_id=company_id, name="", now=now)
    assume_owner_role(conn)
    set_db_company_context(conn, company_id)
    session = Session(bind=conn)
    system_user_id = reference_seed.ensure_system_user(conn, now=now)
    created: list[UUID] = []
    for item in dev_users(seed):
        if session.scalars(select(AppUser).where(AppUser.email == item.email)).one_or_none():
            continue
        user = AppUser(
            id=new_id(),
            email=item.email,
            password_hash=passwords.hash_password(seed.dev_password.get_secret_value()),
            display_name=item.display_name,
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
        rbac_admin.grant_role_on_seed(
            conn,
            company_id=company_id,
            user_id=user.id,
            role=item.role,
            actor_user_id=system_user_id,
            now=now,
        )
        created.append(user.id)
    session.close()
    return created


def main() -> int:
    """옮겨진 명령 안내(아무것도 바꾸지 않는다). 운영이면 기존대로 거부 문구."""
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if Settings().env == "prod":
        logger.error("운영 환경(CRM_ENV=prod)에서는 개발·CI 시드 사용자를 만들지 않는다 — 중단")
        return 2
    logger.error("이 명령은 옮겨졌다 — 아무것도 바꾸지 않았다. 대신: %s", MOVED_COMMAND)
    return 2


if __name__ == "__main__":
    sys.exit(main())
