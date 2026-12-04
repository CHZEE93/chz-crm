"""고객·담당자 권한 선언과 리소스 스코프 함수 (F-05, ADR-013, architecture §6.3 A-1안).

- 영업 담당자: 자기 소유 FULL + 같은 기업의 다른 **활성** 고객·담당자는 SUMMARY(코드·표시명·활성 / 이름·업무 이메일·
  업무 전화). 보관 고객·비활성 담당자는 소유자와 COMPANY 권한자만 본다(요약으로도 안 보인다).
- 행위 대상은 그 행위 권한의 범위로 정한다(`ACCOUNT_SCOPE.get(..., "account.update")`).
  범위 밖 = 없는 레코드와 같은 404.
"""

from __future__ import annotations

from typing import Any

from chz_crm.modules.customer.infrastructure.models import ACTIVE, Account, Contact
from chz_crm.modules.iam import public as iam

ACCOUNT_READ = iam.Permission("account.read")
ACCOUNT_CREATE = iam.Permission("account.create")
ACCOUNT_UPDATE = iam.Permission("account.update")
ACCOUNT_ARCHIVE = iam.Permission("account.archive")
ACCOUNT_REACTIVATE = iam.Permission("account.reactivate")
ACCOUNT_TRANSFER = iam.Permission("account.transfer")
CONTACT_READ = iam.Permission("contact.read")
CONTACT_CREATE = iam.Permission("contact.create")
CONTACT_UPDATE = iam.Permission("contact.update")
CONTACT_TRANSFER = iam.Permission("contact.transfer")
CONTACT_DEACTIVATE = iam.Permission("contact.deactivate")
CONTACT_REACTIVATE = iam.Permission("contact.reactivate")


def account_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    return iam.owner_scope(
        authorization,
        permission,
        owner_column=Account.owner_user_id.expression,
        summary_when=Account.status == ACTIVE,
    )


def contact_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    return iam.owner_scope(
        authorization,
        permission,
        owner_column=Contact.owner_user_id.expression,
        summary_when=Contact.status == ACTIVE,
    )


ACCOUNT_SCOPE = iam.register_resource_scope(
    "account", entity=Account, read_permission="account.read", fn=account_scope
)
CONTACT_SCOPE = iam.register_resource_scope(
    "contact", entity=Contact, read_permission="contact.read", fn=contact_scope
)


def row_level(authorization: iam.Authorization, permission: str, owner_user_id: Any) -> bool:
    """이 사용자가 이 소유자의 행에 `permission`을 FULL로 쓸 수 있는가(availableActions·소유자 지정 검사용)."""
    for grant in authorization.grants_for(permission):
        if grant.access_level is not iam.AccessLevel.FULL:
            continue
        if grant.scope is iam.Scope.COMPANY or owner_user_id == authorization.user_id:
            return True
    return False
