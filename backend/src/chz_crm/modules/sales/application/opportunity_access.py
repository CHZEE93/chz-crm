"""영업기회 권한 선언과 리소스 스코프 함수 (F-05, api §3.2, ADR-013).

- 영업 담당자: 자기 소유(OWN) FULL. 다른 담당자의 기회는 요약으로도 보이지 않는다(요약 수준 없음).
- 영업 관리자: 같은 기업(COMPANY) 전체. 운영 관리자·연동 운영자는 권한이 없다(필요하면 영업 역할을 함께 배정).
- 행위 대상은 그 행위 권한의 범위로 정한다(`OPPORTUNITY_SCOPE.get(..., "opportunity.lose")`).
  범위 밖 = 없는 레코드와 같은 404.
"""

from __future__ import annotations

from typing import Any

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity

OPPORTUNITY_READ = iam.Permission("opportunity.read")
OPPORTUNITY_CREATE = iam.Permission("opportunity.create")
OPPORTUNITY_UPDATE = iam.Permission("opportunity.update")
OPPORTUNITY_CHANGE_STAGE = iam.Permission("opportunity.change_stage")
OPPORTUNITY_LOSE = iam.Permission("opportunity.lose")
OPPORTUNITY_REOPEN = iam.Permission("opportunity.reopen")
OPPORTUNITY_TRANSFER = iam.Permission("opportunity.transfer")


def opportunity_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    return iam.owner_scope(
        authorization, permission, owner_column=Opportunity.owner_user_id.expression
    )


OPPORTUNITY_SCOPE = iam.register_resource_scope(
    "opportunity", entity=Opportunity, read_permission="opportunity.read", fn=opportunity_scope
)


def row_level(authorization: iam.Authorization, permission: str, owner_user_id: Any) -> bool:
    """이 사용자가 이 소유자의 행에 `permission`을 FULL로 쓸 수 있는가(availableActions·소유자 지정 검사용)."""
    for grant in authorization.grants_for(permission):
        if grant.access_level is not iam.AccessLevel.FULL:
            continue
        if grant.scope is iam.Scope.COMPANY or owner_user_id == authorization.user_id:
            return True
    return False
