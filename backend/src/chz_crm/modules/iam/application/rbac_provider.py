"""`/auth/me` 역할·권한 제공자 (F-05가 `AUTHORIZATION_PROVIDER`에 등록, composition).

요청 트랜잭션(기업 컨텍스트 설정됨)에서 `load_authorization`으로 읽는다 — 권한 검사와 같은 함수다.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.iam.application.authorization import load_authorization
from chz_crm.modules.iam.public import AuthorizationSummary, PermissionGrant


class RbacAuthorizationProvider:
    def authorization_for(
        self, session: Session, *, company_id: UUID, user_id: UUID
    ) -> AuthorizationSummary:
        authorization = load_authorization(session, company_id=company_id, user_id=user_id)
        return AuthorizationSummary(
            roles=tuple(sorted(authorization.roles)),
            permissions=tuple(
                PermissionGrant(g.permission, g.scope.value, g.access_level.value)
                for g in sorted(
                    authorization.grants, key=lambda g: (g.permission, g.scope, g.access_level)
                )
            ),
        )
