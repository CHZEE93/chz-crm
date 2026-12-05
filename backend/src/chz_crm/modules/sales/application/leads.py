"""Lead 서비스: 목록·단건·생성·수정·상태 전이·이관 (C-03, functional-requirements B1, dm §3.2 "Lead").

- 전이는 `domain.lead_states` 전이표로만 판단한다. 대상은 `lead FOR UPDATE`로 잠근 뒤(행위 권한 범위 재확인)
  If-Match 버전을 검사하고(명령 실행기), ORM 버전 컬럼으로 조건부 갱신한다(`WHERE version = ?`, ADR-009).
- 전이마다 감사(`record_audit`, 상태 [이전, 이후] + 사유)를 남긴다. Lead의 상태 이력은 감사 기록이다(전용 이력
  테이블은 데이터 모델에 없다).
- 잠금(rules §3.1): 소유자 지정·이관은 `company_membership FOR SHARE`(`iam.lock_assignable_member`) → `lead FOR UPDATE`.
"""

from __future__ import annotations

import re
from typing import Any
from uuid import UUID

from sqlalchemy import or_
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application import lead_errors as err
from chz_crm.modules.sales.application.lead_access import LEAD_SCOPE, row_level
from chz_crm.modules.sales.application.lead_dto import (
    LeadCreateIn,
    LeadDisqualifyIn,
    LeadPatchIn,
    LeadReopenIn,
)
from chz_crm.modules.sales.domain.lead_states import (
    LEAD_STATUSES,
    LeadAction,
    LeadStatus,
    is_open,
    rejection,
)
from chz_crm.modules.sales.infrastructure.lead_models import (
    DISQUALIFY_REASON_CODE_SET,
    LEAD_SOURCE_CODE_SET,
    Lead,
)
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, SortField
from chz_crm.shared.locking import LockMode, lock_row

# ---------------------------------------------------------------- 목록


def _search(q: str) -> Any:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    return or_(
        Lead.company_name.ilike(pattern, escape="\\"),
        Lead.contact_name.ilike(pattern, escape="\\"),
        Lead.email.ilike(pattern, escape="\\"),
    )


#: Lead 목록 선언 — 검색: 회사명·담당자 이름·이메일. 기본 정렬 최근 등록 순(동률 id ASC).
LEAD_LIST = ListSpec(
    id_column=Lead.id,
    filters={
        "status": FilterField(Lead.status, FieldType.ENUM, choices=LEAD_STATUSES),
        "ownerUserId": FilterField(Lead.owner_user_id, FieldType.UUID),
        "sourceCode": FilterField(Lead.source_code, FieldType.UUID, nullable=True),
        "createdAt": FilterField(Lead.created_at, FieldType.DATETIME),
        "updatedAt": FilterField(Lead.updated_at, FieldType.DATETIME),
    },
    sorts={
        "companyName": SortField(Lead.company_name, FieldType.STRING),
        "createdAt": SortField(Lead.created_at, FieldType.DATETIME),
        "updatedAt": SortField(Lead.updated_at, FieldType.DATETIME),
    },
    default_sort=("-createdAt",),
    search=_search,
)


def list_leads(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[tuple[Lead, iam.AccessLevel]], int]:
    rows, total = LEAD_SCOPE.list_page(session, query, authorization)
    return rows, total


def get_lead(session: Session, lead_id: UUID, authorization: iam.Authorization) -> Lead:
    lead, _ = LEAD_SCOPE.get(session, lead_id, authorization)
    return lead  # type: ignore[no-any-return]


def find_lead(
    session: Session, lead_id: UUID, authorization: iam.Authorization, permission: str
) -> Lead:
    """행위 권한 범위 안의 Lead(잠그지 않음). 범위 밖·없음 = 404."""
    lead, _ = LEAD_SCOPE.get(session, lead_id, authorization, permission)
    return lead  # type: ignore[no-any-return]


def load_for_command(
    session: Session, authorization: iam.Authorization, lead_id: UUID, permission: str
) -> Lead:
    """행위 대상: 행위 권한 범위 확인(범위 밖 404) → `lead FOR UPDATE` → 잠근 뒤 범위 재확인."""
    find_lead(session, lead_id, authorization, permission)
    if lock_row(session, Lead, lead_id, LockMode.UPDATE) is None:
        raise iam.not_found()
    return find_lead(session, lead_id, authorization, permission)


# ---------------------------------------------------------------- 입력 검증

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE = re.compile(r"^[0-9+()\-.\s]+$")


class _Errors:
    def __init__(self) -> None:
        self.items: list[tuple[str, str, str]] = []

    def add(self, field: str, code: str, message: str) -> None:
        self.items.append((field, code, message))

    def raise_if_any(self) -> None:
        if self.items:
            raise err.validation_errors(self.items)


def clean(raw: str | None) -> str | None:
    """앞뒤 공백 정리. 비면 None."""
    if raw is None:
        return None
    value = raw.strip()
    return value or None


def _email(errors: _Errors, raw: str | None) -> str | None:
    value = clean(raw)
    if value is not None and not _EMAIL.match(value):
        errors.add("email", "INVALID_FORMAT", "이메일 형식이 아닙니다.")
    return value


def _phone(errors: _Errors, raw: str | None) -> str | None:
    value = clean(raw)
    if value is not None and not _PHONE.match(value):
        errors.add("phone", "INVALID_FORMAT", "전화번호에 쓸 수 없는 문자가 있습니다.")
    return value


def _code(
    session: Session, errors: _Errors, field: str, code_set: str, code_id: UUID | None
) -> iam.CodeValueRef | None:
    """그 코드셋의 활성 코드값이어야 한다(다른 기업 id·없는 id·비활성 = `INVALID_CHOICE`)."""
    if code_id is None:
        return None
    ref = iam.code_values(session, [code_id]).get(code_id)
    if ref is None or ref.code_set != code_set or not ref.is_active:
        errors.add(field, "INVALID_CHOICE", "선택할 수 없는 코드입니다.")
        return None
    return ref


# ---------------------------------------------------------------- 생성·수정


def create_lead(session: Session, authorization: iam.Authorization, body: LeadCreateIn) -> Lead:
    errors = _Errors()
    company_name = clean(body.company_name)
    if company_name is None:
        errors.add("companyName", "REQUIRED", "필수 항목입니다.")
    email = _email(errors, body.email)
    phone = _phone(errors, body.phone)
    _code(session, errors, "sourceCode", LEAD_SOURCE_CODE_SET, body.source_code)
    errors.raise_if_any()
    assert company_name is not None  # noqa: S101 - 위에서 REQUIRED로 거부

    owner = body.owner_user_id or authorization.user_id
    if not row_level(authorization, "lead.create", owner):
        raise iam.forbidden()
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=owner)
    lead = Lead(
        company_name=company_name,
        contact_name=clean(body.contact_name),
        email=email,
        phone=phone,
        source_code=body.source_code,
        status=LeadStatus.NEW.value,
        owner_user_id=owner,
    )
    session.add(lead)
    session.flush()
    record_audit(session, "lead.create", lead)
    return lead


def _require_open(lead: Lead, detail: str) -> None:
    if not is_open(lead.status):
        raise err.transition_rejected("INVALID_STATE_TRANSITION", detail)


def update_lead(session: Session, lead: Lead, body: LeadPatchIn) -> Lead:
    """`lead FOR UPDATE`를 잡은 뒤 부른다. 전환·부적격 Lead는 수정할 수 없다(409)."""
    _require_open(lead, "전환되었거나 부적격으로 종료된 Lead는 수정할 수 없습니다.")
    sent = body.model_fields_set
    errors = _Errors()
    changes: dict[str, Any] = {}
    if "company_name" in sent:
        name = clean(body.company_name)
        if name is None:
            errors.add("companyName", "REQUIRED", "필수 항목입니다.")
        changes["company_name"] = name
    if "contact_name" in sent:
        changes["contact_name"] = clean(body.contact_name)
    if "email" in sent:
        changes["email"] = _email(errors, body.email)
    if "phone" in sent:
        changes["phone"] = _phone(errors, body.phone)
    if "source_code" in sent:
        if body.source_code != lead.source_code:
            _code(session, errors, "sourceCode", LEAD_SOURCE_CODE_SET, body.source_code)
        changes["source_code"] = body.source_code
    errors.raise_if_any()
    for key, value in changes.items():
        if getattr(lead, key) != value:
            setattr(lead, key, value)
    session.flush()
    record_audit(session, "lead.update", lead)
    return lead


# ---------------------------------------------------------------- 상태 전이


def _check(lead: Lead, action: LeadAction) -> None:
    code = rejection(action, lead.status)
    if code is not None:
        raise err.transition_rejected(code)


def start_contact(session: Session, lead: Lead) -> Lead:
    _check(lead, LeadAction.START_CONTACT)
    lead.status = LeadStatus.CONTACTING.value
    session.flush()
    record_audit(session, "lead.start_contact", lead)
    return lead


def qualify(session: Session, lead: Lead) -> Lead:
    """CONTACTING → QUALIFIED. NEW에서는 409 `LEAD_STEP_SKIPPED`(상태·이력 변화 없음)."""
    _check(lead, LeadAction.QUALIFY)
    lead.status = LeadStatus.QUALIFIED.value
    session.flush()
    record_audit(session, "lead.qualify", lead)
    return lead


def disqualify(session: Session, lead: Lead, body: LeadDisqualifyIn) -> Lead:
    """NEW·CONTACTING·QUALIFIED → DISQUALIFIED. 사유 코드 필수, `requiresNote` 코드면 메모 필수."""
    _check(lead, LeadAction.DISQUALIFY)
    errors = _Errors()
    ref = _code(session, errors, "reasonCode", DISQUALIFY_REASON_CODE_SET, body.reason_code)
    note = clean(body.note)
    if ref is not None and note is None and ref.requires_note:
        errors.add("note", "NOTE_REQUIRED", "이 사유는 메모를 입력해야 합니다.")
    errors.raise_if_any()
    lead.status = LeadStatus.DISQUALIFIED.value
    lead.disqualify_reason_code = body.reason_code
    lead.disqualify_note = note
    session.flush()
    record_audit(
        session,
        "lead.disqualify",
        lead,
        context=AuditContext(reason=note, extra={"reasonCode": ref.code if ref else None}),
    )
    return lead


def reopen(session: Session, lead: Lead, body: LeadReopenIn) -> Lead:
    """DISQUALIFIED → CONTACTING(영업 관리자, 사유 필수). 부적격 사유·메모는 지우고 감사에 남긴다."""
    _check(lead, LeadAction.REOPEN)
    reason = clean(body.reason)
    if reason is None:
        raise err.validation_error("reason", "REASON_REQUIRED", "재개 사유를 입력해 주세요.")
    lead.status = LeadStatus.CONTACTING.value
    lead.disqualify_reason_code = None
    lead.disqualify_note = None
    session.flush()
    record_audit(session, "lead.reopen", lead, context=AuditContext(reason=reason))
    return lead


# ---------------------------------------------------------------- 이관


def load_for_transfer(
    session: Session, authorization: iam.Authorization, lead_id: UUID, new_owner: UUID
) -> Lead:
    """이관 대상: 범위 확인(404) → 새 소유자 `company_membership FOR SHARE` → `lead FOR UPDATE`."""
    find_lead(session, lead_id, authorization, "lead.transfer")
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=new_owner)
    return load_for_command(session, authorization, lead_id, "lead.transfer")


def transfer(session: Session, lead: Lead, new_owner: UUID) -> Lead:
    """열린 Lead만 이관한다(화면 규칙 6). 같은 소유자면 변경 없음."""
    _require_open(lead, "전환되었거나 부적격으로 종료된 Lead는 이관할 수 없습니다.")
    if lead.owner_user_id != new_owner:
        lead.owner_user_id = new_owner
        session.flush()
        record_audit(session, "lead.transfer", lead)
    return lead
