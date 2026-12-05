"""고객에 새 연결(담당자·기회·활동·Lead 전환)을 붙일 때의 잠금 (rules §3.2 "보관 고객에는 새 연결 금지")."""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.customer.application import errors as err
from chz_crm.modules.customer.application.dto import AccountRefOut, ContactRef
from chz_crm.modules.customer.infrastructure.models import ACTIVE, Account, Contact
from chz_crm.modules.customer.public import AccountRef
from chz_crm.modules.iam import public as iam
from chz_crm.shared.locking import LockMode, lock_row


def lock_account_shared(session: Session, account_id: UUID) -> Account:
    """`account FOR SHARE`로 잠그고(잠근 뒤 다시 읽은 값) 활성인지 확인한다. 없음 404, 보관 409 `ACCOUNT_ARCHIVED`.

    보관(`FOR UPDATE`)이 먼저 잡았으면 그 커밋을 기다린 뒤 최신 상태(보관)를 읽어 거부한다.
    """
    account = lock_row(session, Account, account_id, LockMode.SHARE)
    if account is None:
        raise iam.not_found()
    if account.status != ACTIVE:
        raise err.account_archived()
    return account


def check_linkable_contact(session: Session, *, account_id: UUID, contact_id: UUID) -> None:
    """그 고객 소속 활성 담당자인지(아니면 409 `CONTACT_NOT_IN_ACCOUNT`). 존재 여부를 따로 드러내지 않는다."""
    contact = session.scalars(
        select(Contact).where(Contact.id == contact_id, Contact.account_id == account_id)
    ).one_or_none()
    if contact is None or contact.status != ACTIVE:
        raise err.contact_not_in_account()


def lock_linkable_account(session: Session, account_id: UUID) -> AccountRef:
    account = lock_account_shared(session, account_id)
    return AccountRef(
        id=account.id,
        name=account.name,
        account_number=account.account_number,
        status=account.status,
    )


def account_refs(session: Session, ids: Sequence[UUID]) -> dict[UUID, AccountRefOut]:
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = session.scalars(select(Account).where(Account.id.in_(wanted))).all()
    return {
        a.id: AccountRefOut(id=a.id, name=a.name, account_number=a.account_number) for a in rows
    }


def contact_refs(session: Session, ids: Sequence[UUID]) -> dict[UUID, ContactRef]:
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = session.scalars(select(Contact).where(Contact.id.in_(wanted))).all()
    return {c.id: ContactRef(id=c.id, name=c.name) for c in rows}


def lock_account_exclusive(session: Session, account_id: UUID) -> Account:
    """`account FOR UPDATE`로 잠그고 활성인지 확인한다(없음 404, 보관 409 `ACCOUNT_ARCHIVED`).

    Account 행을 **갱신하는** 경로(담당자 비활성화가 대표 담당자 지정을 해제 — T-1)용. 대표 지정·변경도 같은
    `account FOR UPDATE`를 잡으므로 비활성화와 직렬화되어 비활성 담당자가 대표로 남지 않는다.
    """
    account = lock_row(session, Account, account_id, LockMode.UPDATE)
    if account is None:
        raise iam.not_found()
    if account.status != ACTIVE:
        raise err.account_archived()
    return account
