"""Lead 전환(sales)이 `customer.public`으로 쓰는 고객·담당자 연산 (V2 C-03, dm §3.2 "Lead 전환").

- 생성은 고객·담당자 등록과 **같은 서비스**(`accounts.create_account`·`contacts.create_contact`)를 부른다 —
  중복 규칙(확정 키 409·약한 후보 사유)·소유자 지정 권한·감사·채번이 그대로 적용된다.
- 재사용 대상은 조회 범위(요약 포함) 안이어야 한다. 범위 밖·없음 = 같은 404. 기존 값은 바꾸지 않는다.
- 잠금(rules §3.2): 기존 고객 `account FOR SHARE`(`linking.lock_account_shared`) 뒤에 담당자를 읽는다.
  담당자 비활성화는 `account FOR UPDATE`를 먼저 잡으므로(A5) 공유 잠금 뒤에 읽은 담당자 상태는 커밋까지 유지된다.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.customer.application import accounts, contacts
from chz_crm.modules.customer.application import errors as err
from chz_crm.modules.customer.application.access import ACCOUNT_SCOPE, CONTACT_SCOPE
from chz_crm.modules.customer.application.dto import AccountCreateIn, ContactCreateIn
from chz_crm.modules.customer.infrastructure.models import ACTIVE, Account, Contact
from chz_crm.modules.customer.public import AccountRef, LinkedContact, NewAccount, NewContact
from chz_crm.modules.iam import public as iam
from chz_crm.shared.errors import ApiError


def _account_ref(account: Account) -> AccountRef:
    return AccountRef(
        id=account.id,
        name=account.name,
        account_number=account.account_number,
        status=account.status,
    )


def _contact_ref(contact: Contact) -> LinkedContact:
    return LinkedContact(
        id=contact.id, account_id=contact.account_id, name=contact.name, status=contact.status
    )


def readable_account(
    session: Session, authorization: iam.Authorization, account_id: UUID
) -> AccountRef | None:
    """조회 범위(요약 포함) 안의 고객이면 참조, 아니면 None(없음·다른 기업·범위 밖 구분 없음)."""
    if not authorization.has("account.read"):
        return None
    try:
        account, _ = ACCOUNT_SCOPE.get(session, account_id, authorization)
    except ApiError as exc:
        if exc.status == 404:
            return None
        raise
    return _account_ref(account)


def readable_contact(
    session: Session, authorization: iam.Authorization, contact_id: UUID
) -> LinkedContact | None:
    if not authorization.has("contact.read"):
        return None
    try:
        contact, _ = CONTACT_SCOPE.get(session, contact_id, authorization)
    except ApiError as exc:
        if exc.status == 404:
            return None
        raise
    return _contact_ref(contact)


def _drop_none(values: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in values.items() if v is not None}


def create_account(
    session: Session,
    authorization: iam.Authorization,
    new: NewAccount,
    *,
    allocate_number: Callable[[], str],
) -> AccountRef:
    body = AccountCreateIn.model_validate(
        _drop_none(
            {
                "name": new.name,
                "ownerUserId": new.owner_user_id,
                "classificationCode": new.classification_code,
                "jurisdiction": new.jurisdiction,
                "registrationType": new.registration_type,
                "registrationNo": new.registration_no,
                "websiteDomain": new.website_domain,
                "phone": new.phone,
                "duplicateOverrideReason": new.duplicate_override_reason,
            }
        )
    )
    account = accounts.create_account(session, authorization, body, allocate_number=allocate_number)
    return _account_ref(account)


def create_contact(
    session: Session, authorization: iam.Authorization, *, account_id: UUID, new: NewContact
) -> LinkedContact:
    body = ContactCreateIn.model_validate(
        _drop_none(
            {
                "accountId": account_id,
                "name": new.name,
                "businessEmail": new.business_email,
                "businessPhone": new.business_phone,
                "jobTitle": new.job_title,
                "ownerUserId": new.owner_user_id,
            }
        )
    )
    return _contact_ref(contacts.create_contact(session, authorization, body))


def lock_linkable_contact(session: Session, *, account_id: UUID, contact_id: UUID) -> LinkedContact:
    """`account FOR SHARE`를 잡은 뒤 부른다.

    담당자가 그 고객의 **활성** 담당자가 아니면 409 `CONTACT_NOT_IN_ACCOUNT`, 없으면 404."""
    contact = session.get(Contact, contact_id, populate_existing=True)
    if contact is None:
        raise iam.not_found()
    if contact.account_id != account_id or contact.status != ACTIVE:
        raise err.contact_not_in_account()
    return _contact_ref(contact)
