"""sales 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

F-08: 기본 파이프라인·단계 5개 시드(`seed_company_pipeline`)와 `/auth/me` 단계 목록 제공자(`stage_reference_provider`).
구현은 application에 있고 호출 시점에 가져온다.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection

from chz_crm.modules.iam.public import CompanyReferenceProvider


def seed_company_pipeline(
    conn: Connection, *, company_id: UUID, actor_user_id: UUID, now: datetime
) -> None:
    """한 기업의 기본 파이프라인·단계 5개를 시드한다(멱등). 시드 경로 전용(`crm_owner` + 기업 컨텍스트)."""
    from chz_crm.modules.sales.application import pipeline_seed

    pipeline_seed.seed_company_pipeline(
        conn, company_id=company_id, actor_user_id=actor_user_id, now=now
    )


def stage_reference_provider() -> CompanyReferenceProvider:
    """`/auth/me` 단계 목록 제공자. composition이 `sales`로 등록한다."""
    from chz_crm.modules.sales.application.stage_reference import StageReference

    return StageReference()


__all__ = ["seed_company_pipeline", "stage_reference_provider"]
