"""Lead 전환 (C-03, functional-requirements B2·인수 기준 B, dm §3.2 "Lead 전환", rules §3.2·§7).

한 트랜잭션(명령 실행기의 Unit of Work)에서: 고객(재사용/생성) → 담당자(재사용/생성) → 영업기회 생성 →
Lead CONVERTED + 결과 연결 + 감사. 어느 단계든 실패하면 예외 → **전체 롤백**(고객·담당자·기회가 남지 않는다).

검사·잠금 순서 (rules §3.1 `company_membership → lead → account → opportunity → number_sequence`):

1. 범위(`prepare`): 행위 권한 범위의 Lead를 읽고(잠그지 않음) 지정될 소유자들의 `company_membership FOR SHARE`
   (`iam.lock_assignable_members`) → `lead FOR UPDATE`(범위 재확인).
2. 업무 멱등(`replay`): 이미 CONVERTED면 정규화 입력 해시를 비교 — 같으면 첫 결과(200), 다르면 409
   `ALREADY_CONVERTED` + 조회자 권한 안의 결과 링크. 새 기록은 없다.
3. If-Match(실행기) → 실행(`convert`): 전이표(QUALIFIED만) → 고객 `account FOR SHARE`(재사용) 또는 생성 →
   담당자 → 영업기회 → Lead 갱신(조건부 갱신: ORM 버전 컬럼).

- 고객·담당자 생성·재사용은 `customer.public`만 쓴다(중복 규칙·감사·채번 그대로). 재사용 대상의 값은 바꾸지 않는다.
- 기본값(소유자)은 첫 요청에서 확정해 `conversion_result`에 저장한다. 입력 해시는 **보낸 입력**으로 계산하므로
  같은 입력의 재요청은 기본값을 다시 계산하지 않는다(rules §7).
- **영업기회 생성은 V3(영업기회) 계약 병합 뒤 연결한다.** 그때까지 `create_opportunity`는 자리만 있다(호출하면 실패).
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application import lead_errors as err
from chz_crm.modules.sales.application import leads
from chz_crm.modules.sales.application.lead_access import row_level
from chz_crm.modules.sales.application.lead_dto import (
    ConvertExistingAccount,
    ConvertExistingContact,
    ConvertNewAccount,
    ConvertNewContact,
    LeadConvertIn,
    OpportunityRefOut,
)
from chz_crm.modules.sales.domain.lead_states import LeadAction, LeadStatus, rejection
from chz_crm.modules.sales.infrastructure.lead_models import Lead
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.decimals import Money
from chz_crm.shared.errors import ApiError, RelatedRef
from chz_crm.shared.hashing import input_hash

INACTIVE_ASSIGNEE = "INACTIVE_ASSIGNEE"

# ---------------------------------------------------------------- 영업기회 자리 (V3 병합 뒤 연결)


@dataclass(frozen=True)
class OpportunityDraft:
    """전환이 만드는 영업기회 입력. 단계는 기본 파이프라인의 첫 진행 단계(V3가 정한다)."""

    name: str
    account_id: UUID
    primary_contact_id: UUID
    owner_user_id: UUID
    expected_amount: Money | None
    expected_close_date: date | None
    source_lead_id: UUID


@dataclass(frozen=True)
class CreatedOpportunity:
    id: UUID
    name: str
    opportunity_number: str


OpportunityFactory = Callable[[Session, iam.Authorization, OpportunityDraft], CreatedOpportunity]


def _opportunity_not_linked(
    session: Session, authorization: iam.Authorization, draft: OpportunityDraft
) -> CreatedOpportunity:
    raise RuntimeError("영업기회 생성은 V3(영업기회) 계약을 병합한 뒤 연결한다")


#: 전환이 부르는 영업기회 생성 함수. V3 병합 뒤 sales 영업기회 생성 함수로 바꾼다(테스트는 대역을 넣는다).
create_opportunity: OpportunityFactory = _opportunity_not_linked


def readable_opportunity(
    session: Session, authorization: iam.Authorization, lead: Lead
) -> OpportunityRefOut | None:
    """전환 결과의 영업기회 참조(조회자 범위 밖이면 None). V3 병합 뒤 영업기회 스코프로 확인한다."""
    if lead.converted_opportunity_id is None or not authorization.has("opportunity.read"):
        return None
    stored = (lead.conversion_result or {}).get("opportunity") or {}
    if not stored:
        return None
    return OpportunityRefOut(
        id=lead.converted_opportunity_id,
        name=stored["name"],
        opportunity_number=stored["opportunityNumber"],
    )


# ---------------------------------------------------------------- 정규화 입력·해시 (rules §7)

#: 비교에서 빼는 입력: 중복 사유는 고객의 필드 값이 아니라 생성 허가 사유다
_NOT_COMPARED = {"account": {"duplicateOverrideReason"}}


def _strip(value: Any) -> Any:
    if isinstance(value, str):
        stripped = value.strip()
        return stripped or None
    if isinstance(value, dict):
        return {k: _strip(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_strip(v) for v in value]
    return value


def normalized_input(body: LeadConvertIn) -> dict[str, Any]:
    """비교 필드(인수 기준 B): 재사용 ID 또는 생성 방식과 필드 값, 기회명·소유자·예상금액·날짜.
    문자열은 앞뒤 공백을 정리하고 빈 값은 null(= 보내지 않은 값)과 같다."""
    raw = body.model_dump(mode="json", by_alias=True)
    for section, keys in _NOT_COMPARED.items():
        for key in keys:
            raw[section].pop(key, None)
    normalized: dict[str, Any] = _strip(raw)
    return normalized


def conversion_hash(body: LeadConvertIn) -> str:
    return input_hash(normalized_input(body))


# ---------------------------------------------------------------- 1. 범위: 소유자·Lead 잠금


@dataclass(frozen=True)
class Prepared:
    lead: Lead
    #: 영업기회 소유자(입력 또는 Lead 소유자 기본값)
    opportunity_owner: UUID
    #: 기본값을 썼다면 그때 읽은 Lead 소유자
    default_owner_read: UUID | None
    #: 소유자 잠금 실패(409 `INACTIVE_ASSIGNEE`)는 업무 멱등 판단 뒤에 낸다 — 이미 전환된 Lead의 같은 입력은 200
    deferred: ApiError | None


def _owners(body: LeadConvertIn, opportunity_owner: UUID) -> list[UUID]:
    owners = {opportunity_owner}
    if isinstance(body.account, ConvertNewAccount):
        owners.add(body.account.owner_user_id or opportunity_owner)
    if isinstance(body.contact, ConvertNewContact):
        owners.add(body.contact.owner_user_id or opportunity_owner)
    return sorted(owners)


def prepare(
    session: Session, authorization: iam.Authorization, lead_id: UUID, body: LeadConvertIn
) -> Prepared:
    unlocked = leads.find_lead(session, lead_id, authorization, "lead.convert")
    default_owner = None if body.opportunity.owner_user_id else unlocked.owner_user_id
    opportunity_owner = body.opportunity.owner_user_id or unlocked.owner_user_id
    deferred: ApiError | None = None
    if unlocked.status != LeadStatus.CONVERTED:
        try:
            iam.lock_assignable_members(
                session,
                company_id=authorization.company_id,
                user_ids=_owners(body, opportunity_owner),
            )
        except ApiError as exc:
            if exc.code != INACTIVE_ASSIGNEE:
                raise
            deferred = exc
    lead = leads.load_for_command(session, authorization, lead_id, "lead.convert")
    return Prepared(lead, opportunity_owner, default_owner, deferred)


# ---------------------------------------------------------------- 2. 업무 멱등


def related_links(
    session: Session, authorization: iam.Authorization, lead: Lead
) -> list[RelatedRef]:
    """전환 결과 링크 — 조회자 권한 범위 안의 것만(api §6 `related`)."""
    links: list[RelatedRef] = []
    if lead.converted_account_id is not None:
        account = customer.readable_account(session, authorization, lead.converted_account_id)
        if account is not None:
            label = f"{account.account_number} {account.name}"
            links.append(RelatedRef(type="account", id=str(account.id), label=label))
    if lead.converted_contact_id is not None:
        contact = customer.readable_contact(session, authorization, lead.converted_contact_id)
        if contact is not None:
            links.append(RelatedRef(type="contact", id=str(contact.id), label=contact.name))
    opportunity = readable_opportunity(session, authorization, lead)
    if opportunity is not None:
        label = f"{opportunity.opportunity_number} {opportunity.name}"
        links.append(RelatedRef(type="opportunity", id=str(opportunity.id), label=label))
    return links


def replay(
    session: Session, authorization: iam.Authorization, lead: Lead, body: LeadConvertIn
) -> bool:
    """이미 전환된 Lead: 같은 입력이면 True(첫 결과를 그대로 돌려준다), 다르면 409 `ALREADY_CONVERTED`.
    전환 전이면 False(실행으로 진행)."""
    if lead.status != LeadStatus.CONVERTED:
        return False
    if lead.conversion_input_hash == conversion_hash(body):
        return True
    raise err.already_converted(related_links(session, authorization, lead))


# ---------------------------------------------------------------- 3. 실행


@contextmanager
def _field_prefix(prefix: str) -> Iterator[None]:
    """고객·담당자 서비스의 422 필드 경로를 전환 입력 경로로(`name` → `account.name`)."""
    try:
        yield
    except ApiError as exc:
        if exc.code != "VALIDATION_ERROR":
            raise
        raise err.validation_errors(
            (f"{prefix}.{e.field}", e.code, e.message) for e in exc.errors
        ) from exc


def _account(
    session: Session,
    authorization: iam.Authorization,
    body: LeadConvertIn,
    opportunity_owner: UUID,
    allocate_account_number: Callable[[], str],
) -> tuple[UUID, str]:
    spec = body.account
    if isinstance(spec, ConvertExistingAccount):
        if customer.readable_account(session, authorization, spec.account_id) is None:
            raise iam.not_found()
        ref = customer.lock_linkable_account(session, spec.account_id)  # account FOR SHARE
        return ref.id, "EXISTING"
    with _field_prefix("account"):
        created = customer.create_account(
            session,
            authorization,
            customer.NewAccount(
                name=spec.name,
                owner_user_id=spec.owner_user_id or opportunity_owner,
                classification_code=spec.classification_code,
                jurisdiction=spec.jurisdiction,
                registration_type=spec.registration_type,
                registration_no=spec.registration_no,
                website_domain=spec.website_domain,
                phone=spec.phone,
                duplicate_override_reason=spec.duplicate_override_reason,
            ),
            allocate_number=allocate_account_number,
        )
    return created.id, "NEW"


def _contact(
    session: Session,
    authorization: iam.Authorization,
    body: LeadConvertIn,
    account_id: UUID,
    opportunity_owner: UUID,
) -> tuple[UUID, str]:
    spec = body.contact
    if isinstance(spec, ConvertExistingContact):
        if customer.readable_contact(session, authorization, spec.contact_id) is None:
            raise iam.not_found()
        linked = customer.lock_linkable_contact(
            session, account_id=account_id, contact_id=spec.contact_id
        )
        return linked.id, "EXISTING"
    with _field_prefix("contact"):
        created = customer.create_contact(
            session,
            authorization,
            account_id=account_id,
            new=customer.NewContact(
                name=spec.name,
                business_email=spec.business_email,
                business_phone=spec.business_phone,
                job_title=spec.job_title,
                owner_user_id=spec.owner_user_id or opportunity_owner,
            ),
        )
    return created.id, "NEW"


def _contact_not_in_new_account() -> ApiError:
    return ApiError(
        409,
        "CONTACT_NOT_IN_ACCOUNT",
        "Conflict",
        detail="새로 만드는 고객에는 기존 담당자를 연결할 수 없습니다. 담당자도 새로 만들어 주세요.",
        next_action="CHOOSE_CONTACT",
    )


def convert(
    session: Session,
    authorization: iam.Authorization,
    prepared: Prepared,
    body: LeadConvertIn,
    *,
    now: datetime,
    allocate_account_number: Callable[[], str],
) -> Lead:
    lead = prepared.lead
    code = rejection(LeadAction.CONVERT, lead.status)
    if code is not None:
        raise err.transition_rejected(code, "적격(QUALIFIED) Lead만 전환할 수 있습니다.")
    if prepared.deferred is not None:
        raise prepared.deferred
    if (
        prepared.default_owner_read is not None
        and prepared.default_owner_read != lead.owner_user_id
    ):
        # 소유자를 읽은 뒤 이관이 끼어들었다(기본 소유자가 달라짐) — 다시 불러와 확인하게 한다
        raise err.transition_rejected("INVALID_STATE_TRANSITION")
    owner = prepared.opportunity_owner
    if not row_level(authorization, "opportunity.create", owner):
        raise iam.forbidden()
    if isinstance(body.account, ConvertNewAccount) and isinstance(
        body.contact, ConvertExistingContact
    ):
        raise _contact_not_in_new_account()

    account_id, account_mode = _account(
        session, authorization, body, owner, allocate_account_number
    )
    contact_id, contact_mode = _contact(session, authorization, body, account_id, owner)
    spec = body.opportunity
    opportunity = create_opportunity(
        session,
        authorization,
        OpportunityDraft(
            name=spec.name.strip(),
            account_id=account_id,
            primary_contact_id=contact_id,
            owner_user_id=owner,
            expected_amount=spec.expected_amount,
            expected_close_date=spec.expected_close_date,
            source_lead_id=lead.id,
        ),
    )

    result: dict[str, Any] = {
        "account": {"id": str(account_id), "mode": account_mode},
        "contact": {"id": str(contact_id), "mode": contact_mode},
        "opportunity": {
            "id": str(opportunity.id),
            "name": opportunity.name,
            "opportunityNumber": opportunity.opportunity_number,
        },
        # 첫 요청에서 확정한 기본값 (rules §7) — 재요청 때 다시 계산하지 않는다
        "resolved": {
            "opportunityOwnerUserId": str(owner),
            "accountOwnerUserId": str(body.account.owner_user_id or owner)
            if isinstance(body.account, ConvertNewAccount)
            else None,
            "contactOwnerUserId": str(body.contact.owner_user_id or owner)
            if isinstance(body.contact, ConvertNewContact)
            else None,
        },
    }
    lead.status = LeadStatus.CONVERTED.value
    lead.converted_account_id = account_id
    lead.converted_contact_id = contact_id
    lead.converted_opportunity_id = opportunity.id
    lead.converted_at = now
    lead.conversion_input_hash = conversion_hash(body)
    lead.conversion_result = result
    session.flush()
    record_audit(session, "lead.convert", lead, context=AuditContext(extra={"result": result}))
    return lead
