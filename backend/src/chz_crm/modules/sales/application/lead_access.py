"""Lead 권한 선언과 리소스 스코프 (F-05, api-conventions §3.2).

- 영업 담당자 OWN(자기 소유 FULL), 영업 관리자 COMPANY. 요약(SUMMARY) 수준은 없다 — 다른 담당자의 Lead는 404.
- 운영 관리자·연동 운영자는 Lead 권한이 없다(403).
- 행위 대상은 그 행위 권한의 범위로 정한다(`LEAD_SCOPE.get(..., "lead.convert")`). 범위 밖 = 없는 레코드와 같은 404.
"""

from __future__ import annotations

from typing import Any

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.infrastructure.lead_models import Lead

LEAD_READ = iam.Permission("lead.read")
LEAD_CREATE = iam.Permission("lead.create")
LEAD_UPDATE = iam.Permission("lead.update")
LEAD_TRANSITION = iam.Permission("lead.transition")
LEAD_REOPEN = iam.Permission("lead.reopen")
LEAD_CONVERT = iam.Permission("lead.convert")
LEAD_TRANSFER = iam.Permission("lead.transfer")


def lead_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    return iam.owner_scope(authorization, permission, owner_column=Lead.owner_user_id.expression)


LEAD_SCOPE = iam.register_resource_scope(
    "lead", entity=Lead, read_permission="lead.read", fn=lead_scope
)


def row_level(authorization: iam.Authorization, permission: str, owner_user_id: Any) -> bool:
    """이 사용자가 이 소유자의 행에 `permission`을 FULL로 쓸 수 있는가(availableActions·소유자 지정 검사용)."""
    for grant in authorization.grants_for(permission):
        if grant.access_level is not iam.AccessLevel.FULL:
            continue
        if grant.scope is iam.Scope.COMPANY or owner_user_id == authorization.user_id:
            return True
    return False
