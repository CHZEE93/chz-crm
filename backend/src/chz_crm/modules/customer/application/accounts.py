"""Account 서비스: 목록·단건·생성·수정·보관·재활성화·이관·중복 후보 (C-01·C-02, dm §3.2, api §3).

잠금 (rules §3.1·§3.2):
- 소유자 지정·이관: `company_membership FOR SHARE`(`iam.lock_assignable_member`) → `account FOR UPDATE`.
- 수정·보관·재활성화: `account FOR UPDATE`. 보관과 하위 연결(담당자 추가 = `account FOR SHARE`)이 이 행에서 경합한다.
- **주소 변경은 Account `version`을 올리므로(rules §10) `account FOR UPDATE`다** — 공유 잠금 행은 갱신하지 않는다(T-1).
  그래서 주소는 하위 연결이 아니라 Account 수정(`PATCH /accounts/{id}`의 `addresses`, 목록 전체 교체)으로만 바꾼다.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from chz_crm.modules.customer.application import duplicates as dup
from chz_crm.modules.customer.application import errors as err
from chz_crm.modules.customer.application import events, inputs
from chz_crm.modules.customer.application.access import ACCOUNT_SCOPE, row_level
from chz_crm.modules.customer.application.dto import (
    AccountCreateIn,
    AccountDuplicateCheckOut,
    AccountPatchIn,
    AddressIn,
)
from chz_crm.modules.customer.application.present import addresses_of
from chz_crm.modules.customer.domain.normalization import normalize_name
from chz_crm.modules.customer.infrastructure.models import (
    ACCOUNT_CLASS_CODE_SET,
    ACCOUNT_STATUSES,
    ACTIVE,
    ARCHIVED,
    Account,
    AccountAddress,
    Contact,
)
from chz_crm.modules.customer.public import ACCOUNT_ARCHIVE_GUARD
from chz_crm.modules.iam import public as iam
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, SortField
from chz_crm.shared.locking import LockMode, lock_row


def _like(q: str) -> str:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _search(q: str) -> Any:
    pattern = _like(q)
    return or_(
        Account.account_number.ilike(pattern, escape="\\"),
        Account.name.ilike(pattern, escape="\\"),
        Account.website_domain.ilike(pattern, escape="\\"),
    )


#: 고객 목록 선언 — 검색: 고객 코드·표시명·도메인 (QA 인수 기준 A). 동률은 id ASC(파서가 붙인다).
ACCOUNT_LIST = ListSpec(
    id_column=Account.id,
    filters={
        "status": FilterField(Account.status, FieldType.ENUM, choices=ACCOUNT_STATUSES),
        "ownerUserId": FilterField(Account.owner_user_id, FieldType.UUID),
        "classificationCode": FilterField(
            Account.classification_code, FieldType.UUID, nullable=True
        ),
        "accountNumber": FilterField(Account.account_number, FieldType.STRING),
        "createdAt": FilterField(Account.created_at, FieldType.DATETIME),
        "updatedAt": FilterField(Account.updated_at, FieldType.DATETIME),
    },
    sorts={
        "name": SortField(Account.name, FieldType.STRING),
        "accountNumber": SortField(Account.account_number, FieldType.STRING),
        "createdAt": SortField(Account.created_at, FieldType.DATETIME),
        "updatedAt": SortField(Account.updated_at, FieldType.DATETIME),
    },
    default_sort=("name",),
    search=_search,
)


# ---------------------------------------------------------------- 조회


def list_accounts(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[tuple[Account, iam.AccessLevel]], int]:
    rows, total = ACCOUNT_SCOPE.list_page(session, query, authorization)
    return rows, total


def get_account(
    session: Session, account_id: UUID, authorization: iam.Authorization
) -> tuple[Account, iam.AccessLevel]:
    obj, level = ACCOUNT_SCOPE.get(session, account_id, authorization)
    return obj, level


def load_for_command(
    session: Session, authorization: iam.Authorization, account_id: UUID, permission: str
) -> Account:
    """행위 대상: 행위 권한 범위 확인(범위 밖 404) → `account FOR UPDATE` → 잠근 뒤 범위 재확인."""
    ACCOUNT_SCOPE.get(session, account_id, authorization, permission)
    if lock_row(session, Account, account_id, LockMode.UPDATE) is None:
        raise iam.not_found()
    account, _ = ACCOUNT_SCOPE.get(session, account_id, authorization, permission)
    return account  # type: ignore[no-any-return]


# ---------------------------------------------------------------- 입력 검증


def _classification(session: Session, errors: inputs.Collector, code_id: UUID | None) -> None:
    if code_id is None:
        return
    ref = iam.code_values(session, [code_id]).get(code_id)
    if ref is None or ref.code_set != ACCOUNT_CLASS_CODE_SET or not ref.is_active:
        errors.errors.append(
            ("classificationCode", "INVALID_CHOICE", "선택할 수 없는 고객 분류입니다.")
        )


def _addresses(errors: inputs.Collector, items: list[AddressIn]) -> None:
    seen: set[str] = set()
    for i, item in enumerate(items):
        if inputs.text(item.line1) is None:
            errors.errors.append((f"addresses[{i}].line1", "REQUIRED", "필수 항목입니다."))
        if item.is_default:
            if item.type in seen:
                errors.errors.append(
                    (
                        f"addresses[{i}].isDefault",
                        "INVALID_VALUE",
                        "유형별 기본 주소는 하나만 지정할 수 있습니다.",
                    )
                )
            seen.add(item.type)


def _address_rows(account: Account, items: list[AddressIn]) -> list[AccountAddress]:
    return [
        AccountAddress(
            account_id=account.id,
            type=item.type,
            line1=item.line1.strip(),
            line2=inputs.text(item.line2),
            city=inputs.text(item.city),
            postal_code=inputs.text(item.postal_code),
            country=item.country,
            is_default=item.is_default,
        )
        for item in items
    ]


def _address_key(rows: list[Any]) -> list[tuple[Any, ...]]:
    return sorted(
        (r.type, r.line1, r.line2, r.city, r.postal_code, r.country, r.is_default) for r in rows
    )


def _require_owner_allowed(
    authorization: iam.Authorization, permission: str, owner_user_id: UUID
) -> None:
    """OWN 범위 사용자는 본인 소유로만 만든다(남의 소유로 만들면 자기 범위 밖 레코드가 된다)."""
    if not row_level(authorization, permission, owner_user_id):
        raise iam.forbidden()


# ---------------------------------------------------------------- 중복 후보


def check_duplicates(
    session: Session,
    authorization: iam.Authorization,
    *,
    name: str | None,
    jurisdiction: str | None,
    registration_type: str | None,
    registration_no: str | None,
    website_domain: str | None,
    phone: str | None,
    exclude_account_id: UUID | None,
) -> AccountDuplicateCheckOut:
    errors = inputs.Collector()
    reg = inputs.registration(errors, jurisdiction, registration_type, registration_no)
    domain = inputs.domain(errors, website_domain)
    _, e164 = inputs.phone(errors, phone)
    errors.raise_if_any()
    name_text = inputs.text(name)
    signals = dup.Signals(
        registration=reg,
        name_normalized=normalize_name(name_text) if name_text else None,
        website_domain=domain,
        phone_e164=e164,
    )
    assessment = dup.assess(session, authorization, signals, exclude_id=exclude_account_id)
    return dup.to_check_out(assessment, reg)


# ---------------------------------------------------------------- 생성


def create_account(
    session: Session,
    authorization: iam.Authorization,
    body: AccountCreateIn,
    *,
    allocate_number: Callable[[], str],
    hooks: HookRegistry | None,
) -> Account:
    errors = inputs.Collector()
    name = inputs.text(body.name)
    if name is None:
        errors.add("name", "REQUIRED")
    reg = inputs.registration(
        errors, body.jurisdiction, body.registration_type, body.registration_no
    )
    domain = inputs.domain(errors, body.website_domain)
    phone, e164 = inputs.phone(errors, body.phone)
    _classification(session, errors, body.classification_code)
    _addresses(errors, body.addresses)
    errors.raise_if_any()
    if name is None:  # pragma: no cover - 위에서 REQUIRED로 거부
        raise iam.not_found()

    owner = body.owner_user_id or authorization.user_id
    _require_owner_allowed(authorization, "account.create", owner)
    # 잠금 순서: company_membership(FOR SHARE) 먼저 (rules §3.1)
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=owner)

    signals = dup.Signals(
        registration=reg,
        name_normalized=normalize_name(name),
        website_domain=domain,
        phone_e164=e164,
    )
    assessment = dup.assess(session, authorization, signals)
    overridden = dup.check_for_create(assessment, inputs.text(body.duplicate_override_reason))

    account = Account(
        account_number=allocate_number(),
        name=name,
        name_normalized=normalize_name(name),
        jurisdiction=reg.jurisdiction if reg else None,
        registration_type=reg.type if reg else None,
        registration_no=reg.raw if reg else None,
        registration_no_normalized=reg.normalized if reg else None,
        classification_code=body.classification_code,
        phone=phone,
        phone_e164=e164,
        website_domain=domain,
        status=ACTIVE,
        owner_user_id=owner,
    )
    try:
        with session.begin_nested():
            session.add(account)
            session.flush()
    except IntegrityError as exc:
        dup.on_unique_violation(session, authorization, exc, reg)
    session.add_all(_address_rows(account, body.addresses))
    session.flush()
    record_audit(session, "account.create", account)
    events.notify(session, hooks, "CREATED", account)
    if overridden:
        record_audit(
            session,
            "account.duplicate_override",
            entity_id=account.id,
            context=AuditContext(
                reason=inputs.text(body.duplicate_override_reason),
                extra={"candidate_ids": [str(a.id) for a in overridden]},
            ),
        )
    return account


# ---------------------------------------------------------------- 수정


_REGISTRATION_FIELDS = frozenset({"jurisdiction", "registration_type", "registration_no"})


def update_account(
    session: Session,
    authorization: iam.Authorization,
    account: Account,
    body: AccountPatchIn,
    *,
    hooks: HookRegistry | None,
) -> Account:
    """`account FOR UPDATE`를 잡은 뒤 부른다. 보관 고객은 편집할 수 없다(409 `ACCOUNT_ARCHIVED`)."""
    if account.status == ARCHIVED:
        raise err.account_archived()
    sent = body.model_fields_set
    errors = inputs.Collector()
    changes: dict[str, Any] = {}

    if "name" in sent:
        name = inputs.text(body.name)
        if name is None:
            errors.add("name", "REQUIRED")
        else:
            changes["name"] = name
            changes["name_normalized"] = normalize_name(name)

    reg: inputs.Registration | None = None
    registration_changed = False
    if sent & _REGISTRATION_FIELDS:
        merged = {
            f: getattr(body, f) if f in sent else getattr(account, f) for f in _REGISTRATION_FIELDS
        }
        reg = inputs.registration(
            errors, merged["jurisdiction"], merged["registration_type"], merged["registration_no"]
        )
        registration_changed = True
        changes.update(
            jurisdiction=reg.jurisdiction if reg else None,
            registration_type=reg.type if reg else None,
            registration_no=reg.raw if reg else None,
            registration_no_normalized=reg.normalized if reg else None,
        )
    if "website_domain" in sent:
        changes["website_domain"] = inputs.domain(errors, body.website_domain)
    if "phone" in sent:
        changes["phone"], changes["phone_e164"] = inputs.phone(errors, body.phone)
    if "classification_code" in sent:
        if body.classification_code != account.classification_code:
            _classification(session, errors, body.classification_code)
        changes["classification_code"] = body.classification_code
    if body.addresses is not None:
        _addresses(errors, body.addresses)
    errors.raise_if_any()

    if "primary_contact_id" in sent:
        pid = body.primary_contact_id
        if pid is not None:
            contact = session.scalars(
                select(Contact).where(Contact.id == pid, Contact.account_id == account.id)
            ).one_or_none()
            if contact is None or contact.status != ACTIVE:
                raise err.contact_not_in_account()
        changes["primary_contact_id"] = pid

    if registration_changed and reg is not None:
        dup.reject_firm_key(
            dup.assess(
                session,
                authorization,
                dup.Signals(registration=reg),
                exclude_id=account.id,
                weak=False,
            )
        )

    addresses_changed = False
    if "addresses" in sent:
        items = body.addresses or []
        current = addresses_of(session, account.id)
        if _address_key(current) != _address_key(_address_rows(account, items)):
            addresses_changed = True
            for row in current:
                session.delete(row)
            session.flush()  # 부분 유일(기본 주소) 때문에 삭제를 먼저 내보낸다 (rules §11)
            session.add_all(_address_rows(account, items))

    changed_attrs = [k for k, v in changes.items() if getattr(account, k) != v]
    for key in changed_attrs:
        setattr(account, key, changes[key])
    if addresses_changed:
        # 주소만 바뀌어도 Account version을 올린다 (rules §10, 주소는 Account 집계의 일부)
        flag_modified(account, "updated_at")
    try:
        with session.begin_nested():
            session.flush()
    except IntegrityError as exc:
        dup.on_unique_violation(session, authorization, exc, reg, exclude_id=account.id)
    context = None
    if addresses_changed:
        context = AuditContext(
            extra={
                "addresses": [
                    {
                        "type": a.type,
                        "line1": a.line1,
                        "country": a.country,
                        "isDefault": a.is_default,
                    }
                    for a in addresses_of(session, account.id)
                ]
            }
        )
    record_audit(session, "account.update", account, context=context)
    events.notify(
        session,
        hooks,
        "UPDATED",
        account,
        events.changed_contract_fields(changed_attrs, addresses=addresses_changed),
    )
    return account


# ---------------------------------------------------------------- 보관·재활성화·이관


def archive_account(
    session: Session,
    hooks: HookRegistry,
    authorization: iam.Authorization,
    account: Account,
    now: Any,
) -> Account:
    """`account FOR UPDATE`를 잡은 뒤 부른다. 하류 가드(열린 기회·유효 미결 견적)가 거부하면 409."""
    if account.status == ARCHIVED:
        raise err.invalid_transition("이미 보관된 고객입니다.")
    rejections = hooks.run_guards(
        ACCOUNT_ARCHIVE_GUARD,
        lambda guard: guard.check(session, account_id=account.id, authorization=authorization),
    )
    if rejections:
        raise err.account_has_open_work([r for rej in rejections for r in rej.related])
    account.status = ARCHIVED
    account.archived_at = now
    session.flush()
    record_audit(session, "account.archive", account)
    events.notify(session, hooks, "DEACTIVATED", account)
    return account


def reactivate_account(
    session: Session, account: Account, *, hooks: HookRegistry | None
) -> Account:
    if account.status != ARCHIVED:
        raise err.invalid_transition("보관된 고객만 재활성화할 수 있습니다.")
    account.status = ACTIVE
    account.archived_at = None
    session.flush()
    record_audit(session, "account.reactivate", account)
    events.notify(session, hooks, "UPDATED", account, ("status",))
    return account


def load_for_transfer(
    session: Session, authorization: iam.Authorization, account_id: UUID, new_owner: UUID
) -> Account:
    """이관 대상: 범위 확인(404) → 새 소유자 `company_membership FOR SHARE` → `account FOR UPDATE`."""
    ACCOUNT_SCOPE.get(session, account_id, authorization, "account.transfer")
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=new_owner)
    return load_for_command(session, authorization, account_id, "account.transfer")


def transfer_account(session: Session, account: Account, new_owner: UUID) -> Account:
    if account.status == ARCHIVED:
        raise err.account_archived()
    if account.owner_user_id != new_owner:
        account.owner_user_id = new_owner
        session.flush()
        record_audit(session, "account.transfer", account)
    return account
