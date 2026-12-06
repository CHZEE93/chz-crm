"""견적 권한 선언과 리소스 스코프 함수 (F-05, api §3.2, ADR-013).

- 견적은 기회 소유자를 따르는 `quotation.owner_user_id`로 범위를 정한다: 영업 담당자 OWN(FULL), 영업 관리자 COMPANY.
- 요약(SUMMARY) 수준이 없다 — 다른 담당자의 견적은 보이지 않는다(목록·단건·관련 건수 모두).
- 운영 관리자·연동 운영자는 `quotation.*` 권한이 없다(영업 역할이 따로 있을 때만, DE 인수 기준 G).
- 행위 대상은 그 행위 권한의 범위로 정한다(`QUOTATION_SCOPE.get(..., "quotation.create")`).
  범위 밖 = 없는 레코드와 같은 404.
"""

from __future__ import annotations

from typing import Any

from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.infrastructure.models import Quotation

QUOTATION_READ = iam.Permission("quotation.read")
#: 계보·개정 생성, DRAFT 머리 정보·라인 저장, revise, 계산 미리보기 (api §3.2)
QUOTATION_CREATE = iam.Permission("quotation.create")
#: 상태 전이 (api §3.2, V6 C-09). 승인·반려는 영업 관리자(COMPANY)만, 제출자 본인 불가(업무 규칙 409)
QUOTATION_SUBMIT = iam.Permission("quotation.submit")
QUOTATION_WITHDRAW = iam.Permission("quotation.withdraw")
QUOTATION_APPROVE = iam.Permission("quotation.approve")
QUOTATION_SEND = iam.Permission("quotation.send")
#: 고객 수락·**거절** 기록(거절 = decline, 수락은 C-10)
QUOTATION_ACCEPT = iam.Permission("quotation.accept")


def quotation_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    return iam.owner_scope(
        authorization, permission, owner_column=Quotation.owner_user_id.expression
    )


QUOTATION_SCOPE = iam.register_resource_scope(
    "quotation", entity=Quotation, read_permission="quotation.read", fn=quotation_scope
)


def row_level(authorization: iam.Authorization, permission: str, owner_user_id: Any) -> bool:
    """이 사용자가 이 소유자의 행에 `permission`을 FULL로 쓸 수 있는가(availableActions·기회 대상 검사용)."""
    for grant in authorization.grants_for(permission):
        if grant.access_level is not iam.AccessLevel.FULL:
            continue
        if grant.scope is iam.Scope.COMPANY or owner_user_id == authorization.user_id:
            return True
    return False
