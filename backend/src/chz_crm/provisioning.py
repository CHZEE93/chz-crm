"""기업 생성·기준 정보 시드 (F-08, rules §2 "시드 경로"). composition root 계층 — 여러 모듈의 `public`을 묶는다.

**기업 생성 시드 함수 하나** `provision_company`가 기업 행과 기준 정보를 만든다.

| 시드 | 소관 | 호출 |
|---|---|---|
| 시스템 사용자(SYSTEM 행위자, 로그인 불가) | iam | `iam.ensure_system_user` |
| 코드셋(`requires_note` 포함)·기본 세율 10%·단위·채번 행·설정 기본값 | iam | `iam.seed_company_reference` |
| 기본 파이프라인·단계 5개(고정 키·`allows_quote_send`) | sales | `sales.seed_company_pipeline` |
| 역할 4종·권한표(api-conventions §3.2) | iam (F-05) | `ROLE_SEEDERS` → `iam.role_seeder` |

경로: `crm_owner`(BYPASSRLS 없음)로 전환하고 기업마다 기업 컨텍스트를 설정한 뒤 INSERT한다
(`migration_ops.create_company`). 부트스트랩 자격 증명은 `migrate`와 이 일회성 시드 서비스에만 둔다
(런타임 역할에는 `company` INSERT 권한이 없다). **멱등**: 다시 실행해도 중복 없이 같은 결과이고
기존 값을 덮어쓰지 않는다. 테스트의 2개 기업 fixture도 같은 함수로 만든다.

**시드 명령은 이 모듈 하나다**(FIX-sales-manager-perm). 기업을 만들거나 사용자를 붙이는 모든 명령이 같은
`prepare_company`(= `provision_company` / `seed_company`)를 거쳐, 기준 정보·역할 없는 기업이 생기지 않는다.
iam의 `seed_admin`·`seed_dev_users`는 이 함수를 인자로 받는다(iam은 이 모듈을 import하지 않는다 — architecture §4.3).

    # 최초 관리자(새 기업 + 기준 정보 + 역할)            CRM_SEED_ADMIN_EMAIL·CRM_SEED_ADMIN_PASSWORD
    docker compose run --rm -e CRM_SEED_ADMIN_EMAIL -e CRM_SEED_ADMIN_PASSWORD \\
      migrate python -m chz_crm.provisioning admin
    # 개발·CI 역할별 사용자 3종(운영 거부)                 CRM_SEED_ADMIN_EMAIL·CRM_SEED_DEV_PASSWORD
    docker compose run --rm -e CRM_SEED_ADMIN_EMAIL -e CRM_SEED_DEV_PASSWORD \\
      migrate python -m chz_crm.provisioning dev-users
    # 이미 있는 모든 기업 채우기(멱등)
    docker compose run --rm migrate python -m chz_crm.provisioning

명령마다 끝에 기업별 요약(코드셋·코드값·세율·단위·역할·권한·단계 수)을 출력하고, 비어 있는 항목이 있으면 종료 코드 1.
"""

from __future__ import annotations

import argparse
import logging
import sys
from collections.abc import Callable, Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection, Engine, create_engine
from sqlalchemy.pool import NullPool

from chz_crm.composition import registered_metadata
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales import public as sales
from chz_crm.shared.clock import Clock, SystemClock
from chz_crm.shared.config import Settings
from chz_crm.shared.migration_ops import assume_owner_role, create_company
from chz_crm.shared.model import new_id

logger = logging.getLogger("chz_crm.provisioning")

#: 기업별 추가 시드: `(conn, company_id, actor_user_id, now)`. F-05: 기본 역할 4종·권한표(`iam.role_seeder`).
CompanySeeder = Callable[[Connection, UUID, UUID, datetime], None]
ROLE_SEEDERS: tuple[CompanySeeder, ...] = (iam.role_seeder,)


def seed_company(conn: Connection, *, company_id: UUID, now: datetime) -> None:
    """이미 있는 기업의 기준 정보를 시드한다(멱등). 기업마다 기업 컨텍스트를 다시 설정한다."""
    assume_owner_role(conn)
    system_user_id = iam.ensure_system_user(conn, now=now)
    iam.seed_company_reference(conn, company_id=company_id, actor_user_id=system_user_id, now=now)
    sales.seed_company_pipeline(conn, company_id=company_id, actor_user_id=system_user_id, now=now)
    for seeder in ROLE_SEEDERS:
        seeder(conn, company_id, system_user_id, now)


def provision_company(
    conn: Connection,
    *,
    name: str,
    now: datetime,
    company_id: UUID | None = None,
    base_currency: str = "KRW",
    timezone: str = "Asia/Seoul",
    locale: str = "ko-KR",
    extra_seeders: Sequence[CompanySeeder] = (),
) -> UUID:
    """기업을 만들고 기준 정보를 시드한다. 시간대·로캘은 스키마 검증(잘못된 값 거부). 만든 기업 id.

    같은 `company_id`로 다시 부르면 기업 INSERT가 PK 충돌이다 — 재실행은 `seed_company`를 쓴다.
    """
    iam.validate_timezone(timezone)
    iam.validate_locale(locale)
    assume_owner_role(conn)
    new_company_id = company_id or new_id()
    create_company(
        conn,
        company_id=new_company_id,
        name=name,
        base_currency=base_currency,
        timezone=timezone,
        locale=locale,
    )
    seed_company(conn, company_id=new_company_id, now=now)
    system_user_id = iam.ensure_system_user(conn, now=now)
    for seeder in extra_seeders:
        seeder(conn, new_company_id, system_user_id, now)
    return new_company_id


def prepare_company(conn: Connection, *, company_id: UUID | None, name: str, now: datetime) -> UUID:
    """시드 명령의 기업 준비(`iam.seed_admin`·`iam.seed_dev_users`가 받는 함수).

    `company_id`가 None이면 `provision_company`로 기업 + 기준 정보 + 역할을 한 번에 만들고, 있으면 `seed_company`로
    빠진 것만 채운다(멱등). 어느 경로로도 "기업은 있는데 기준 정보·역할이 없는" 상태가 생기지 않는다.
    """
    if company_id is None:
        return provision_company(conn, name=name, now=now)
    seed_company(conn, company_id=company_id, now=now)
    return company_id


def company_summary(conn: Connection, company_id: UUID) -> dict[str, int]:
    """시드 명령이 끝날 때 출력하는 그 기업의 기준 정보·역할 행 수."""
    return {
        **iam.company_seed_summary(conn, company_id=company_id),
        **sales.pipeline_seed_summary(conn, company_id=company_id),
    }


#: 요약에서 0이면 안 되는 항목(빠지면 경고)
REQUIRED_SUMMARY_KEYS = (
    "code_sets",
    "code_values",
    "tax_rates",
    "units_of_measure",
    "roles",
    "role_permissions",
    "pipeline_stages",
)


def _log_summary(conn: Connection, company_id: UUID) -> bool:
    summary = company_summary(conn, company_id)
    logger.info(
        "기업 %s 요약: %s",
        company_id,
        ", ".join(f"{key}={value}" for key, value in summary.items()),
    )
    missing = [key for key in REQUIRED_SUMMARY_KEYS if summary.get(key, 0) == 0]
    if missing:
        logger.error("기업 %s에 비어 있는 기준 정보·역할: %s", company_id, ", ".join(missing))
        return False
    return True


def _seed_companies(engine: Engine, now: datetime) -> bool:
    # 부트스트랩 관리자(슈퍼유저, RLS 우회)로 기업 목록만 읽는다. 시드는 기업마다 crm_owner + 컨텍스트로 한다.
    company_ids = iam.list_company_ids(engine)
    ok = True
    for company_id in company_ids:
        with engine.begin() as conn:
            seed_company(conn, company_id=company_id, now=now)
            ok = _log_summary(conn, company_id) and ok
        logger.info("기준 정보 시드 완료(멱등): company_id=%s", company_id)
    logger.info("기업 %d개", len(company_ids))
    return ok


def _seed_admin(engine: Engine, now: datetime) -> bool:
    seed = iam.load_seed_admin_settings()
    email = iam.normalize_email(seed.admin_email)
    with engine.begin() as conn:
        user_id = iam.seed_admin(conn, seed, now=now, prepare_company=prepare_company)
        company_id = iam.default_company_of(conn, email)
        if user_id is None:
            logger.info("관리자 %s 이미 있음 — 사용자 변경 없음, 기업 준비만", email)
        else:
            logger.info("관리자 생성: %s (user_id=%s, 역할 ADMIN)", email, user_id)
        return company_id is not None and _log_summary(conn, company_id)


def _seed_dev_users(engine: Engine, now: datetime, env: str) -> bool:
    seed = iam.load_dev_user_settings()
    with engine.begin() as conn:
        created = iam.seed_dev_users(conn, seed, env=env, now=now, prepare_company=prepare_company)
        company_id = seed.company_id or (
            iam.default_company_of(conn, seed.admin_email) if seed.admin_email else None
        )
        logger.info(
            "개발용 시드 사용자 %d명 생성, %d명은 이미 있음 (영업 담당자·영업 관리자·연동 운영자)",
            len(created),
            3 - len(created),
        )
        return company_id is not None and _log_summary(conn, company_id)


COMMANDS = ("companies", "admin", "dev-users")


def main(argv: Sequence[str] | None = None, clock: Clock | None = None) -> int:
    """시드 명령 하나(README 절차).

    - `companies`(기본): 이미 있는 모든 기업에 기준 정보·역할을 채운다(멱등).
    - `admin`: 최초 관리자(`CRM_SEED_ADMIN_*`). 기업을 만들거나 채운 뒤 ADMIN을 붙인다.
    - `dev-users`: 개발·CI 전용 역할별 사용자 3종(`CRM_SEED_DEV_PASSWORD`, 운영이면 거부). 기업을 채운 뒤 붙인다.

    끝나면 기업별 요약(코드셋·코드값·세율·단위·역할·권한·단계 수)을 출력하고, 0인 항목이 있으면 종료 코드 1.
    """
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    # API·Worker와 같은 조립 지점의 모델 등록(모든 모듈 ORM 모델 — 테이블 이름 FK가 풀리도록)
    registered_metadata()
    parser = argparse.ArgumentParser(prog="python -m chz_crm.provisioning")
    parser.add_argument("command", nargs="?", default="companies", choices=COMMANDS)
    args = parser.parse_args(argv)
    settings = Settings()
    if args.command == "dev-users" and settings.env == "prod":
        logger.error("운영 환경(CRM_ENV=prod)에서는 개발·CI 시드 사용자를 만들지 않는다 — 중단")
        return 2
    now = (clock or SystemClock()).now()
    engine = create_engine(settings.migration_database_url(), poolclass=NullPool)
    try:
        if args.command == "admin":
            ok = _seed_admin(engine, now)
        elif args.command == "dev-users":
            ok = _seed_dev_users(engine, now, settings.env)
        else:
            ok = _seed_companies(engine, now)
    finally:
        engine.dispose()
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
