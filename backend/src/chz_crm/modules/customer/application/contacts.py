"""Contact 서비스 (C-01, dm §3.2 "Contact", functional-requirements A1·A3, DE A-1).

- 정확히 한 고객에 속하고 `account_id`는 생성 후 바꾸지 않는다(V-20 — 수정 경로가 없다).
- 자체 소유권(`owner_user_id`)으로 편집·이관 권한을 검사한다. 보관 고객의 담당자는 추가·편집할 수 없다(409).
- 잠금: 담당자 추가·수정·이관은 `account FOR SHARE`(보관과 경합, rules §3.2 "보관 고객에는 새 연결 금지") →
  contact 행 `FOR UPDATE`(수정·이관). 소유자 지정이 있으면 그보다 먼저 `company_membership FOR SHARE`.
  공유 잠금한 account 행은 이 트랜잭션에서 갱신하지 않는다(T-1).
- 같은 고객 안의 같은 업무 이메일은 후보로 보여 주되 등록은 허용한다(A3).
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import or_
from sqlalchemy.orm import Session

from chz_crm.modules.customer.application import errors as err
from chz_crm.modules.customer.application import inputs
from chz_crm.modules.customer.application.access import (
    ACCOUNT_SCOPE,
    CONTACT_SCOPE,
    row_level,
)
from chz_crm.modules.customer.application.dto import (
    ContactCreateIn,
    ContactDuplicateCandidate,
    ContactDuplicateCheckOut,
    ContactPatchIn,
)
from chz_crm.modules.customer.application.linking import lock_account_exclusive, lock_account_shared
from chz_crm.modules.customer.infrastructure.models import (
    ACTIVE,
    CONTACT_STATUSES,
    INACTIVE,
    Account,
    Contact,
)
from chz_crm.modules.iam import public as iam
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, SortField


def _search(q: str) -> Any:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    return or_(
        Contact.name.ilike(pattern, escape="\\"),
        Contact.business_email.ilike(pattern, escape="\\"),
    )


#: 담당자 목록 선언 — 검색: 이름·업무 이메일 (QA 인수 기준 A). 관련 패널 필터 `accountId`(api §4 v1.0.9).
CONTACT_LIST = ListSpec(
    id_column=Contact.id,
    filters={
        "accountId": FilterField(Contact.account_id, FieldType.UUID),
        "status": FilterField(Contact.status, FieldType.ENUM, choices=CONTACT_STATUSES),
        "ownerUserId": FilterField(Contact.owner_user_id, FieldType.UUID),
        "createdAt": FilterField(Contact.created_at, FieldType.DATETIME),
    },
    sorts={
        "name": SortField(Contact.name, FieldType.STRING),
        "createdAt": SortField(Contact.created_at, FieldType.DATETIME),
        "updatedAt": SortField(Contact.updated_at, FieldType.DATETIME),
    },
    default_sort=("name",),
    search=_search,
)


def list_contacts(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[tuple[Contact, iam.AccessLevel]], int]:
    rows, total = CONTACT_SCOPE.list_page(session, query, authorization)
    return rows, total


def get_contact(
    session: Session, contact_id: UUID, authorization: iam.Authorization
) -> tuple[Contact, iam.AccessLevel]:
    obj, level = CONTACT_SCOPE.get(session, contact_id, authorization)
    return obj, level


def check_duplicates(
    session: Session,
    authorization: iam.Authorization,
    *,
    account_id: UUID,
    business_email: str,
    exclude_contact_id: UUID | None,
) -> ContactDuplicateCheckOut:
    """같은 고객 안의 같은 업무 이메일(조회자 범위 안의 담당자만). 고객이 범위 밖이면 404."""
    ACCOUNT_SCOPE.get(session, account_id, authorization)
    errors = inputs.Collector()
    _, normalized = inputs.email(errors, business_email)
    errors.raise_if_any()
    stmt = (
        CONTACT_SCOPE.select(authorization)
        .where(Contact.account_id == account_id, Contact.email_normalized == normalized)
        .order_by(Contact.name, Contact.id)
        .limit(20)
    )
    if exclude_contact_id is not None:
        stmt = stmt.where(Contact.id != exclude_contact_id)
    rows = session.execute(stmt).all()
    return ContactDuplicateCheckOut(
        candidates=[
            ContactDuplicateCandidate(id=c.id, name=c.name, business_email=c.business_email)
            for c, _ in rows
        ]
    )


def create_contact(
    session: Session, authorization: iam.Authorization, body: ContactCreateIn
) -> Contact:
    errors = inputs.Collector()
    name = inputs.text(body.name)
    if name is None:
        errors.add("name", "REQUIRED")
    email_raw, email_norm = inputs.email(errors, body.business_email)
    phone_raw, e164 = inputs.phone(errors, body.business_phone, "businessPhone")
    errors.raise_if_any()
    if name is None:  # pragma: no cover - 위에서 REQUIRED로 거부
        raise iam.not_found()

    owner = body.owner_user_id or authorization.user_id
    if not row_level(authorization, "contact.create", owner):
        raise iam.forbidden()
    # 소속 고객은 조회 범위 안(공유 고객 포함)이어야 한다 — 범위 밖·없음은 404
    ACCOUNT_SCOPE.get(session, body.account_id, authorization)
    # 잠금 순서: company_membership(FOR SHARE) → account(FOR SHARE)
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=owner)
    lock_account_shared(session, body.account_id)

    contact = Contact(
        account_id=body.account_id,
        name=name,
        business_email=email_raw,
        email_normalized=email_norm,
        business_phone=phone_raw,
        phone_e164=e164,
        job_title=inputs.text(body.job_title),
        status=ACTIVE,
        owner_user_id=owner,
    )
    session.add(contact)
    session.flush()
    record_audit(session, "contact.create", contact)
    return contact


def load_for_command(
    session: Session,
    authorization: iam.Authorization,
    contact_id: UUID,
    permission: str,
    *,
    new_owner: UUID | None = None,
) -> Contact:
    """행위 대상: 범위 확인(404) → (새 소유자 membership FOR SHARE) → 소속 account FOR SHARE(보관이면 409)
    → contact FOR UPDATE(잠근 뒤 범위 재확인)."""
    contact, _ = CONTACT_SCOPE.get(session, contact_id, authorization, permission)
    if new_owner is not None:
        iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=new_owner)
    lock_account_shared(session, contact.account_id)
    locked, _ = CONTACT_SCOPE.get(session, contact_id, authorization, permission, for_update=True)
    return locked  # type: ignore[no-any-return]


def update_contact(session: Session, contact: Contact, body: ContactPatchIn) -> Contact:
    if contact.status != ACTIVE:
        raise err.invalid_transition(
            "비활성 담당자는 수정할 수 없습니다. 영업 관리자에게 재활성을 요청해 주세요."
        )
    sent = body.model_fields_set
    errors = inputs.Collector()
    changes: dict[str, Any] = {}
    if "name" in sent:
        name = inputs.text(body.name)
        if name is None:
            errors.add("name", "REQUIRED")
        changes["name"] = name
    if "business_email" in sent:
        changes["business_email"], changes["email_normalized"] = inputs.email(
            errors, body.business_email
        )
    if "business_phone" in sent:
        changes["business_phone"], changes["phone_e164"] = inputs.phone(
            errors, body.business_phone, "businessPhone"
        )
    if "job_title" in sent:
        changes["job_title"] = inputs.text(body.job_title)
    errors.raise_if_any()
    for key, value in changes.items():
        if getattr(contact, key) != value:
            setattr(contact, key, value)
    session.flush()
    record_audit(session, "contact.update", contact)
    return contact


def transfer_contact(session: Session, contact: Contact, new_owner: UUID) -> Contact:
    if contact.owner_user_id != new_owner:
        contact.owner_user_id = new_owner
        session.flush()
        record_audit(session, "contact.transfer", contact)
    return contact


# ---------------------------------------------------------------- 비활성화·재활성 (functional-requirements A5)


def _required_reason(raw: str) -> str:
    reason = inputs.text(raw)
    if reason is None:
        raise err.validation_error("reason", "REASON_REQUIRED", "사유를 입력해 주세요.")
    return reason


def load_for_deactivate(
    session: Session, authorization: iam.Authorization, contact_id: UUID
) -> Contact:
    """비활성화 대상: 범위 확인(404) → 소속 `account FOR UPDATE`(대표 지정을 해제할 수 있다, T-1; 보관이면 409)
    → `contact FOR UPDATE`(잠근 뒤 범위 재확인). 잠금 순서는 account → contact."""
    contact, _ = CONTACT_SCOPE.get(session, contact_id, authorization, "contact.deactivate")
    lock_account_exclusive(session, contact.account_id)
    locked, _ = CONTACT_SCOPE.get(
        session, contact_id, authorization, "contact.deactivate", for_update=True
    )
    return locked  # type: ignore[no-any-return]


def deactivate_contact(session: Session, contact: Contact, reason: str) -> Contact:
    """ACTIVE → INACTIVE(사유 필수). 그 담당자가 고객의 대표 담당자면 같은 트랜잭션에서 대표 지정을 해제한다."""
    text = _required_reason(reason)
    if contact.status != ACTIVE:
        raise err.invalid_transition("이미 비활성인 담당자입니다.")
    contact.status = INACTIVE
    session.flush()
    record_audit(session, "contact.deactivate", contact, context=AuditContext(reason=text))
    account = session.get(Account, contact.account_id)  # load_for_deactivate가 FOR UPDATE로 잠근 행
    if account is not None and account.primary_contact_id == contact.id:
        account.primary_contact_id = None
        session.flush()
        record_audit(
            session,
            "account.update",
            account,
            context=AuditContext(
                reason=text, extra={"cause": "contact.deactivate", "contactId": str(contact.id)}
            ),
        )
    return contact


def reactivate_contact(session: Session, contact: Contact, reason: str) -> Contact:
    """INACTIVE → ACTIVE(사유 필수). 해제된 대표 지정은 되살리지 않는다. 소속 고객이 보관이면 앞 단계에서 409."""
    text = _required_reason(reason)
    if contact.status != INACTIVE:
        raise err.invalid_transition("비활성 담당자만 재활성할 수 있습니다.")
    contact.status = ACTIVE
    session.flush()
    record_audit(session, "contact.reactivate", contact, context=AuditContext(reason=text))
    return contact
