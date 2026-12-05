"""다른 모듈이 쓰는 iam 조회(참조 요약용): 사용자 표시명, 공통 코드값 (PHASE 3, V1 고객).

호출하는 쪽 트랜잭션(기업 컨텍스트 설정됨)에서 읽기만 한다.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.infrastructure import identity_repository as repo
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue


@dataclass(frozen=True)
class CodeValueRef:
    """공통 코드값 참조 요약."""

    id: UUID
    code_set: str
    code: str
    label: str
    is_active: bool
    #: 이 코드를 고르면 메모가 필수(손실 사유 `OTHER` 등, F-08 `requires_note`)
    requires_note: bool = False


def member_display_names(
    session: Session, *, company_id: UUID, user_ids: Iterable[UUID]
) -> dict[UUID, str]:
    return repo.member_display_names(session, company_id=company_id, user_ids=sorted(set(user_ids)))


def code_values(session: Session, ids: Iterable[UUID]) -> dict[UUID, CodeValueRef]:
    """코드값 id → 참조 요약(자동 기업 필터·RLS). 없는 id는 빠진다."""
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = session.execute(
        select(CodeValue, CodeSet.code)
        .join(
            CodeSet,
            (CodeSet.company_id == CodeValue.company_id) & (CodeSet.id == CodeValue.code_set_id),
        )
        .where(CodeValue.id.in_(wanted))
    ).all()
    return {
        value.id: CodeValueRef(
            id=value.id,
            code_set=set_code,
            code=value.code,
            label=value.label,
            is_active=value.is_active,
            requires_note=value.requires_note,
        )
        for value, set_code in rows
    }
