"""다른 모듈이 쓰는 기업 설정 조회(PHASE 3 V3: 영업기회 금액의 기준 통화). 호출하는 쪽 트랜잭션에서 읽기만 한다."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.infrastructure.models import Company


def base_currency(session: Session, *, company_id: UUID) -> str:
    """기업 기준 통화(ISO 4217). 기업 컨텍스트(RLS)와 같은 기업이어야 한다 — 아니면 `LookupError`."""
    code = session.scalar(select(Company.base_currency).where(Company.id == company_id))
    if code is None:
        raise LookupError(f"기업을 찾을 수 없다: {company_id}")
    return code


def timezone(session: Session, *, company_id: UUID) -> str:
    """기업 시간대(IANA 이름). Task 기한 경계(날짜만 입력 → 다음 날 00:00)의 기준. `base_currency`와 같은 규칙."""
    name = session.scalar(select(Company.timezone).where(Company.id == company_id))
    if name is None:
        raise LookupError(f"기업을 찾을 수 없다: {company_id}")
    return name
