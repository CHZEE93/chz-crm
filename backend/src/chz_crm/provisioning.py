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

CLI (이미 있는 모든 기업에 기준 정보를 채운다 — `seed_admin`이 만든 기업 포함):

    docker compose run --rm migrate python -m chz_crm.provisioning
"""

from __future__ import annotations

import logging
import sys
from collections.abc import Callable, Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection, create_engine
from sqlalchemy.pool import NullPool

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


def main(clock: Clock | None = None) -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    settings = Settings()
    now = (clock or SystemClock()).now()
    engine = create_engine(settings.migration_database_url(), poolclass=NullPool)
    try:
        # 부트스트랩 관리자(슈퍼유저, RLS 우회)로 기업 목록만 읽는다. 시드는 기업마다 crm_owner + 컨텍스트로 한다.
        company_ids = iam.list_company_ids(engine)
        for company_id in company_ids:
            with engine.begin() as conn:
                seed_company(conn, company_id=company_id, now=now)
            logger.info("기준 정보 시드 완료(멱등): company_id=%s", company_id)
    finally:
        engine.dispose()
    logger.info("기업 %d개", len(company_ids))
    return 0


if __name__ == "__main__":
    sys.exit(main())
