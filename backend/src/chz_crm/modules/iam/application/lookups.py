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
from chz_crm.modules.iam.infrastructure.rbac_models import MembershipRole, Role
from chz_crm.modules.iam.infrastructure.reference_models import (
    CodeSet,
    CodeValue,
    TaxRate,
    UnitOfMeasure,
)


@dataclass(frozen=True)
class CodeValueRef:
    """공통 코드값 참조 요약."""

    id: UUID
    code_set: str
    code: str
    label: str
    is_active: bool
    #: 메모 필수 코드(예: 부적격·손실 사유 `OTHER`). 없으면 422 `NOTE_REQUIRED`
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


# ---------------------------------------------------------------- 입력 폼 조회 (V1-BE-b, `GET /lookups/*`)


@dataclass(frozen=True)
class AssignableMember:
    user_id: UUID
    display_name: str
    #: `RoleCode` 값(코드 순)
    roles: tuple[str, ...]


def assignable_members(session: Session, *, company_id: UUID) -> list[AssignableMember]:
    """소유자 지정·이관 대상 후보. `lock_assignable_member`가 받는 대상의 부분집합(활성 membership·활성 사용자·
    시스템 사용자 제외)이라 목록에 있는 사람을 지정하면 `INACTIVE_ASSIGNEE`가 나지 않는다."""
    rows = repo.active_member_rows(session, company_id=company_id)
    if not rows:
        return []
    roles: dict[UUID, list[str]] = {}
    for membership_id, code in session.execute(
        select(MembershipRole.membership_id, Role.code)
        .join(
            Role,
            (Role.company_id == MembershipRole.company_id) & (Role.id == MembershipRole.role_id),
        )
        .where(MembershipRole.membership_id.in_([m for m, _, _ in rows]))
    ):
        roles.setdefault(membership_id, []).append(code)
    return [
        AssignableMember(
            user_id=user_id,
            display_name=name,
            roles=tuple(sorted(roles.get(membership_id, ()))),
        )
        for membership_id, user_id, name in rows
    ]


@dataclass(frozen=True)
class CodeValueItem:
    id: UUID
    code: str
    label: str
    sort_order: int
    requires_note: bool


def active_code_values(session: Session, *, code_set: str) -> list[CodeValueItem] | None:
    """코드셋의 활성 코드값(정렬 순서·코드 순). 그 기업에 없는 코드셋이면 `None`."""
    set_id = session.scalar(select(CodeSet.id).where(CodeSet.code == code_set))
    if set_id is None:
        return None
    rows = session.scalars(
        select(CodeValue)
        .where(CodeValue.code_set_id == set_id, CodeValue.is_active.is_(True))
        .order_by(CodeValue.sort_order, CodeValue.code, CodeValue.id)
    ).all()
    return [
        CodeValueItem(
            id=v.id,
            code=v.code,
            label=v.label,
            sort_order=v.sort_order,
            requires_note=v.requires_note,
        )
        for v in rows
    ]


def units_of_measure(session: Session) -> list[UnitOfMeasure]:
    """판매 단위 전체(`unit_of_measure`에는 비활성 개념이 없다). 코드 순."""
    return list(session.scalars(select(UnitOfMeasure).order_by(UnitOfMeasure.code)).all())


def active_tax_rates(session: Session) -> list[TaxRate]:
    """활성 세율. 기본 세율이 먼저, 그다음 코드 순."""
    return list(
        session.scalars(
            select(TaxRate)
            .where(TaxRate.is_active.is_(True))
            .order_by(TaxRate.is_default.desc(), TaxRate.code)
        ).all()
    )
