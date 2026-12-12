"""연동 요청 권한 선언과 리소스 스코프 (api-conventions §3.2, integration-contract §5.3).

연동 요청에는 소유자가 없다. 권한 표는 COMPANY(C)만 있으므로(기본 역할 중 연동 운영자만) COMPANY 권한 행이 있으면
같은 기업 전체, 없으면 아무 행도 볼 수 없다(목록 빈 결과·단건 404 — 권한 자체는 라우트 의존성이 먼저 403으로 막는다).
요약(SUMMARY) 수준은 없다.
"""

from __future__ import annotations

from sqlalchemy import false, literal, true

from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration.infrastructure.models import IntegrationRequest

INTEGRATION_READ = iam.Permission("integration.read")
INTEGRATION_RETRY = iam.Permission("integration.retry")
INTEGRATION_MAPPING_MANAGE = iam.Permission("integration.mapping.manage")


def request_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    for grant in authorization.grants_for(permission):
        if grant.scope is iam.Scope.COMPANY and grant.access_level is iam.AccessLevel.FULL:
            return iam.RowScope(condition=true(), level=literal(iam.AccessLevel.FULL.value))
        if grant.scope not in (iam.Scope.COMPANY, iam.Scope.OWN):
            raise iam.ScopeNotSupported(f"{grant.scope} 범위는 P1이다: {grant}")
    return iam.RowScope(condition=false(), level=literal(iam.AccessLevel.NONE.value), empty=True)


REQUEST_SCOPE = iam.register_resource_scope(
    "integration_request",
    entity=IntegrationRequest,
    read_permission="integration.read",
    fn=request_scope,
)


def allowed(authorization: iam.Authorization, permission: str) -> bool:
    """`availableActions`: 이 행위 권한이 (COMPANY로) 있는가. 없으면 항목을 뺀다(api §3.1)."""
    return not request_scope(authorization, permission).empty
