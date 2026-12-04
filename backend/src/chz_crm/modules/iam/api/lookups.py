"""입력 폼 참조 값 조회 API (V1-BE-b, api-conventions §2·§3.2): `GET /lookups/*`.

고객·담당자·상품 등록·수정 폼의 필수 참조 값(소유자, 분류 코드, 단위, 세율)을 고르는 화면용이다.
- 권한 `lookup.read` — 모든 역할(범위 COMPANY). 응답은 현재 기업 데이터만(자동 기업 필터·RLS).
- 목록은 `{ items }` 봉투 하나다. 값 수가 작고(기업당 수십 건 이하) 드롭다운이 전체를 한 번에 받는 용도라
  검색·페이지를 두지 않는다. 필요해지면 `q`·`page`를 더한다(응답 봉투 호환).
- 구성원 항목은 사용자 id·표시 이름·역할뿐이다(이메일·연락처 없음).
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Path
from sqlalchemy.orm import Session

from chz_crm.modules.iam.application import lookups
from chz_crm.modules.iam.application.permissions import Permission
from chz_crm.modules.iam.domain.rbac import ROLE_NAMES, Authorization, RoleCode
from chz_crm.shared.api_model import ApiModel
from chz_crm.shared.decimals import Rate
from chz_crm.shared.errors import ApiError
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

LOOKUP_READ = Permission("lookup.read")


class RoleRefOut(ApiModel):
    code: RoleCode
    name: str


class AssignableMemberOut(ApiModel):
    user_id: UUID
    display_name: str
    roles: list[RoleRefOut]


class AssignableMemberList(ApiModel):
    items: list[AssignableMemberOut]


class CodeValueOut(ApiModel):
    """활성 코드값. 폼은 `id`를 보낸다(예: `classificationCode`)."""

    id: UUID
    code: str
    label: str
    sort_order: int
    #: 메모가 필수인 코드(없으면 422 `NOTE_REQUIRED`)
    requires_note: bool


class CodeValueList(ApiModel):
    items: list[CodeValueOut]


class UnitOfMeasureOut(ApiModel):
    id: UUID
    code: str
    name: str
    #: 수량 소수 자릿수(0~4)
    decimal_places: int


class UnitOfMeasureList(ApiModel):
    items: list[UnitOfMeasureOut]


class TaxRateOut(ApiModel):
    id: UUID
    code: str
    #: 퍼센트, 소수 2자리 문자열
    rate: Rate
    is_default: bool


class TaxRateList(ApiModel):
    items: list[TaxRateOut]


router = APIRouter(prefix="/lookups", tags=["lookups"])


@router.get(
    "/assignable-members",
    response_model=AssignableMemberList,
    responses=problem_responses(401, 403),
)
def list_assignable_members(
    auth: Annotated[Authorization, Depends(LOOKUP_READ)], uow: UnitOfWorkDep
) -> AssignableMemberList:
    """소유자 지정·이관 후보(같은 기업의 활성 구성원, 표시 이름 순). 여기 있는 사람을 지정하면 409
    `INACTIVE_ASSIGNEE`가 나지 않는다."""

    def fn(s: Session) -> AssignableMemberList:
        members = lookups.assignable_members(s, company_id=auth.company_id)
        return AssignableMemberList(
            items=[
                AssignableMemberOut(
                    user_id=m.user_id,
                    display_name=m.display_name,
                    roles=[
                        RoleRefOut(code=RoleCode(r), name=ROLE_NAMES[RoleCode(r)]) for r in m.roles
                    ],
                )
                for m in members
            ]
        )

    return uow.run(fn)


@router.get(
    "/code-sets/{code_set}/values",
    response_model=CodeValueList,
    responses=problem_responses(401, 403, 404),
)
def list_code_values(
    code_set: Annotated[str, Path(min_length=1, max_length=50)],
    _auth: Annotated[Authorization, Depends(LOOKUP_READ)],
    uow: UnitOfWorkDep,
) -> CodeValueList:
    """코드셋(예: `ACCOUNT_CLASS`)의 활성 코드값, 정렬 순서 순. 없는 코드셋은 404."""

    def fn(s: Session) -> CodeValueList:
        items = lookups.active_code_values(s, code_set=code_set)
        if items is None:
            raise ApiError(404, "NOT_FOUND", "Not Found")
        return CodeValueList(
            items=[
                CodeValueOut(
                    id=i.id,
                    code=i.code,
                    label=i.label,
                    sort_order=i.sort_order,
                    requires_note=i.requires_note,
                )
                for i in items
            ]
        )

    return uow.run(fn)


@router.get(
    "/units-of-measure", response_model=UnitOfMeasureList, responses=problem_responses(401, 403)
)
def list_units_of_measure(
    _auth: Annotated[Authorization, Depends(LOOKUP_READ)], uow: UnitOfWorkDep
) -> UnitOfMeasureList:
    """판매 단위(상품 등록의 `uomId`). 코드 순."""

    def fn(s: Session) -> UnitOfMeasureList:
        return UnitOfMeasureList(
            items=[
                UnitOfMeasureOut(id=u.id, code=u.code, name=u.name, decimal_places=u.decimal_places)
                for u in lookups.units_of_measure(s)
            ]
        )

    return uow.run(fn)


@router.get("/tax-rates", response_model=TaxRateList, responses=problem_responses(401, 403))
def list_tax_rates(
    _auth: Annotated[Authorization, Depends(LOOKUP_READ)], uow: UnitOfWorkDep
) -> TaxRateList:
    """활성 세율(상품 등록의 `defaultTaxRateId`). 기본 세율이 먼저."""

    def fn(s: Session) -> TaxRateList:
        return TaxRateList(
            items=[
                TaxRateOut(id=t.id, code=t.code, rate=t.rate, is_default=t.is_default)
                for t in lookups.active_tax_rates(s)
            ]
        )

    return uow.run(fn)
