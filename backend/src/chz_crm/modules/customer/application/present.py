"""응답 만들기: 접근 수준별 모델, 참조 요약(소유자·분류·주요 담당자), 탭 건수, availableActions (api §3.1·§5)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from chz_crm.modules.customer.application.access import CONTACT_SCOPE, row_level
from chz_crm.modules.customer.application.dto import (
    AccountDetail,
    AccountItem,
    AccountRefOut,
    AccountRelatedCounts,
    AccountSummary,
    AddressOut,
    ContactDetail,
    ContactItem,
    ContactRef,
    ContactRelatedCounts,
    ContactSummary,
)
from chz_crm.modules.customer.infrastructure.models import (
    ACTIVE,
    ARCHIVED,
    Account,
    AccountAddress,
    Contact,
)
from chz_crm.modules.customer.public import (
    ACCOUNT_RELATED_COUNTER,
    CONTACT_RELATED_COUNTER,
    RELATED_ACTION_PROVIDER,
)
from chz_crm.modules.iam import public as iam
from chz_crm.shared.api_model import AvailableAction, CodeRef, UserRef
from chz_crm.shared.hooks import HookRegistry

# ---------------------------------------------------------------- 참조 요약


def _owner_names(session: Session, company_id: UUID, owners: Sequence[UUID]) -> dict[UUID, str]:
    return iam.member_display_names(session, company_id=company_id, user_ids=list(owners))


def _code_refs(session: Session, ids: Sequence[UUID | None]) -> dict[UUID, CodeRef]:
    refs = iam.code_values(session, [i for i in ids if i is not None])
    return {k: CodeRef(id=v.id, code=v.code, label=v.label) for k, v in refs.items()}


def _account_item(
    account: Account, owners: dict[UUID, str], codes: dict[UUID, CodeRef]
) -> dict[str, Any]:
    return {
        "access_level": "FULL",
        "id": account.id,
        "account_number": account.account_number,
        "name": account.name,
        "status": account.status,
        "classification": codes.get(account.classification_code)
        if account.classification_code
        else None,
        "owner": UserRef(id=account.owner_user_id, name=owners.get(account.owner_user_id)),
        "website_domain": account.website_domain,
        "phone": account.phone,
        "archived_at": account.archived_at,
        "created_at": account.created_at,
        "updated_at": account.updated_at,
        "version": account.version,
    }


def account_summary(account: Account) -> AccountSummary:
    return AccountSummary(
        access_level="SUMMARY",
        id=account.id,
        account_number=account.account_number,
        name=account.name,
        status=account.status,
    )


def account_items(
    session: Session, company_id: UUID, rows: Sequence[tuple[Account, iam.AccessLevel]]
) -> list[AccountItem | AccountSummary]:
    full = [a for a, lv in rows if lv is iam.AccessLevel.FULL]
    owners = _owner_names(session, company_id, [a.owner_user_id for a in full])
    codes = _code_refs(session, [a.classification_code for a in full])
    out: list[AccountItem | AccountSummary] = []
    for account, level in rows:
        if level is iam.AccessLevel.FULL:
            out.append(AccountItem(**_account_item(account, owners, codes)))
        elif level is iam.AccessLevel.SUMMARY:
            out.append(account_summary(account))
        else:  # pragma: no cover - 스코프가 NONE 행을 돌려주지 않는다
            raise iam.not_found()
    return out


def addresses_of(session: Session, account_id: UUID) -> list[AccountAddress]:
    return list(
        session.scalars(
            select(AccountAddress)
            .where(AccountAddress.account_id == account_id)
            .order_by(AccountAddress.type, AccountAddress.is_default.desc(), AccountAddress.id)
        ).all()
    )


def _address_out(a: AccountAddress) -> AddressOut:
    return AddressOut(
        id=a.id,
        type=a.type,
        line1=a.line1,
        line2=a.line2,
        city=a.city,
        postal_code=a.postal_code,
        country=a.country,
        is_default=a.is_default,
    )


def visible_contact_count(
    session: Session, authorization: iam.Authorization, account_id: UUID
) -> int | None:
    """`/contacts?accountId=`의 `total`과 같은 값(조회자 범위). 권한이 없으면 None."""
    if not authorization.has("contact.read"):
        return None
    scope = CONTACT_SCOPE.resolve(authorization)
    return int(
        session.scalar(
            select(func.count())
            .select_from(Contact)
            .where(scope.condition, Contact.account_id == account_id)
        )
        or 0
    )


def downstream_counts(
    session: Session,
    authorization: iam.Authorization,
    account_id: UUID,
    hooks: HookRegistry | None,
) -> dict[str, int | None]:
    """하류 모듈(기회·견적·활동·Task)이 등록한 탭 건수를 합친다(`ACCOUNT_RELATED_COUNTER`, api §5)."""
    merged: dict[str, int | None] = {}
    if hooks is None:
        return merged
    for counter in hooks.implementations(ACCOUNT_RELATED_COUNTER):
        merged.update(counter.counts(session, account_id=account_id, authorization=authorization))
    return merged


def contact_downstream_counts(
    session: Session,
    authorization: iam.Authorization,
    contact_id: UUID,
    hooks: HookRegistry | None,
) -> dict[str, int | None]:
    """하류 모듈(활동)이 등록한 담당자 탭 건수를 합친다(`CONTACT_RELATED_COUNTER`, api §5)."""
    merged: dict[str, int | None] = {}
    if hooks is None:
        return merged
    for counter in hooks.implementations(CONTACT_RELATED_COUNTER):
        merged.update(counter.counts(session, contact_id=contact_id, authorization=authorization))
    return merged


def related_actions(
    session: Session,
    authorization: iam.Authorization,
    hooks: HookRegistry | None,
    *,
    account: Account | None = None,
    contact: Contact | None = None,
    account_status: str = ARCHIVED,
) -> list[AvailableAction]:
    """하류(활동·Task)가 등록한 행위(`RELATED_ACTION_PROVIDER`, api §3.1). 등록이 없으면 비어 있다."""
    out: list[AvailableAction] = []
    if hooks is None:
        return out
    for provider in hooks.implementations(RELATED_ACTION_PROVIDER):
        if account is not None:
            out.extend(
                provider.account_actions(
                    session,
                    account_id=account.id,
                    account_status=account.status,
                    authorization=authorization,
                )
            )
        if contact is not None:
            out.extend(
                provider.contact_actions(
                    session,
                    contact_id=contact.id,
                    contact_status=contact.status,
                    account_status=account_status,
                    authorization=authorization,
                )
            )
    return out


def account_actions(authorization: iam.Authorization, account: Account) -> list[AvailableAction]:
    owner = account.owner_user_id
    archived = account.status == ARCHIVED
    actions: list[AvailableAction] = []

    def add(action: str, permission: str, blocked_by: str | None) -> None:
        if row_level(authorization, permission, owner):
            actions.append(
                AvailableAction(action=action, enabled=blocked_by is None, reason_code=blocked_by)
            )

    add("update", "account.update", "ACCOUNT_ARCHIVED" if archived else None)
    add("archive", "account.archive", "INVALID_STATE_TRANSITION" if archived else None)
    add("reactivate", "account.reactivate", None if archived else "INVALID_STATE_TRANSITION")
    add("transfer", "account.transfer", "ACCOUNT_ARCHIVED" if archived else None)
    if authorization.has("contact.create"):
        actions.append(
            AvailableAction(
                action="add-contact",
                enabled=not archived,
                reason_code="ACCOUNT_ARCHIVED" if archived else None,
            )
        )
    return actions


def account_detail(
    session: Session,
    authorization: iam.Authorization,
    account: Account,
    level: iam.AccessLevel,
    hooks: HookRegistry | None = None,
) -> AccountDetail | AccountSummary:
    if level is iam.AccessLevel.SUMMARY:
        return account_summary(account)
    if level is not iam.AccessLevel.FULL:  # pragma: no cover
        raise iam.not_found()
    owners = _owner_names(session, account.company_id, [account.owner_user_id])
    codes = _code_refs(session, [account.classification_code])
    related = downstream_counts(session, authorization, account.id, hooks)
    primary = None
    if account.primary_contact_id is not None:
        contact = session.get(Contact, account.primary_contact_id)
        if contact is not None:
            primary = ContactRef(id=contact.id, name=contact.name)
    return AccountDetail(
        **_account_item(account, owners, codes),
        jurisdiction=account.jurisdiction,
        registration_type=account.registration_type,
        registration_no=account.registration_no,
        registration_no_normalized=account.registration_no_normalized,
        primary_contact=primary,
        addresses=[_address_out(a) for a in addresses_of(session, account.id)],
        related_counts=AccountRelatedCounts(
            contacts=visible_contact_count(session, authorization, account.id),
            # 기회·견적·활동·Task 모듈이 `ACCOUNT_RELATED_COUNTER`로 채운다(V3 기회). 등록이 없으면 null
            open_opportunities=related.get("open_opportunities"),
            quotations=related.get("quotations"),
            activities=related.get("activities"),
            open_tasks=related.get("open_tasks"),
        ),
        available_actions=[
            *account_actions(authorization, account),
            *related_actions(session, authorization, hooks, account=account),
        ],
    )


# ---------------------------------------------------------------- Contact


def contact_summary(contact: Contact) -> ContactSummary:
    return ContactSummary(
        access_level="SUMMARY",
        id=contact.id,
        name=contact.name,
        business_email=contact.business_email,
        business_phone=contact.business_phone,
    )


def _account_refs(session: Session, ids: Sequence[UUID]) -> dict[UUID, AccountRefOut]:
    if not ids:
        return {}
    rows = session.scalars(select(Account).where(Account.id.in_(sorted(set(ids))))).all()
    return {
        a.id: AccountRefOut(id=a.id, name=a.name, account_number=a.account_number) for a in rows
    }


def _contact_item(
    contact: Contact, owners: dict[UUID, str], accounts: dict[UUID, AccountRefOut]
) -> dict[str, Any]:
    return {
        "access_level": "FULL",
        "id": contact.id,
        "account": accounts[contact.account_id],
        "name": contact.name,
        "business_email": contact.business_email,
        "business_phone": contact.business_phone,
        "job_title": contact.job_title,
        "status": contact.status,
        "owner": UserRef(id=contact.owner_user_id, name=owners.get(contact.owner_user_id)),
        "created_at": contact.created_at,
        "updated_at": contact.updated_at,
        "version": contact.version,
    }


def contact_items(
    session: Session, company_id: UUID, rows: Sequence[tuple[Contact, iam.AccessLevel]]
) -> list[ContactItem | ContactSummary]:
    full = [c for c, lv in rows if lv is iam.AccessLevel.FULL]
    owners = _owner_names(session, company_id, [c.owner_user_id for c in full])
    accounts = _account_refs(session, [c.account_id for c in full])
    out: list[ContactItem | ContactSummary] = []
    for contact, level in rows:
        if level is iam.AccessLevel.FULL:
            out.append(ContactItem(**_contact_item(contact, owners, accounts)))
        elif level is iam.AccessLevel.SUMMARY:
            out.append(contact_summary(contact))
        else:  # pragma: no cover
            raise iam.not_found()
    return out


def contact_actions(
    authorization: iam.Authorization, contact: Contact, account_status: str
) -> list[AvailableAction]:
    """api §3.1. 사유 우선순위는 서버 검사 순서와 같다: 보관 고객(잠금 단계) → 담당자 상태(서비스)."""
    archived = account_status != ACTIVE
    inactive = contact.status != ACTIVE
    actions: list[AvailableAction] = []

    def add(action: str, permission: str, state_blocked: bool) -> None:
        if not row_level(authorization, permission, contact.owner_user_id):
            return
        reason = (
            "ACCOUNT_ARCHIVED"
            if archived
            else "INVALID_STATE_TRANSITION"
            if state_blocked
            else None
        )
        actions.append(AvailableAction(action=action, enabled=reason is None, reason_code=reason))

    add("update", "contact.update", inactive)  # 비활성 담당자는 수정할 수 없다(A5)
    add("transfer", "contact.transfer", False)
    add("deactivate", "contact.deactivate", inactive)
    add("reactivate", "contact.reactivate", not inactive)
    return actions


def contact_detail(
    session: Session,
    authorization: iam.Authorization,
    contact: Contact,
    level: iam.AccessLevel,
    hooks: HookRegistry | None = None,
) -> ContactDetail | ContactSummary:
    if level is iam.AccessLevel.SUMMARY:
        return contact_summary(contact)
    if level is not iam.AccessLevel.FULL:  # pragma: no cover
        raise iam.not_found()
    owners = _owner_names(session, contact.company_id, [contact.owner_user_id])
    accounts = _account_refs(session, [contact.account_id])
    account = session.get(Account, contact.account_id)
    account_status = account.status if account else ARCHIVED
    return ContactDetail(
        **_contact_item(contact, owners, accounts),
        # 활동 모듈(V4)이 `CONTACT_RELATED_COUNTER`로 채운다. 등록이 없으면 null
        related_counts=ContactRelatedCounts(
            activities=contact_downstream_counts(session, authorization, contact.id, hooks).get(
                "activities"
            )
        ),
        available_actions=[
            *contact_actions(authorization, contact, account_status),
            *related_actions(
                session, authorization, hooks, contact=contact, account_status=account_status
            ),
        ],
    )
