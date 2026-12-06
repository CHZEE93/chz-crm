"""Lead 응답 만들기: 참조 요약(소유자·코드·전환 결과), 탭 건수, availableActions (api §3.1·§5).

`availableActions`는 전이표(`domain.lead_states`)와 권한 함수(`lead_access.row_level`)에서 만든다 — 규칙이 한 곳.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application import lead_conversion
from chz_crm.modules.sales.application.lead_access import row_level
from chz_crm.modules.sales.application.lead_dto import (
    LeadConversionOut,
    LeadDetail,
    LeadItem,
    LeadRelatedCounts,
)
from chz_crm.modules.sales.domain.lead_states import (
    INVALID_TRANSITION,
    TRANSITIONS,
    LeadAction,
    is_open,
    rejection,
)
from chz_crm.modules.sales.infrastructure.lead_models import Lead
from chz_crm.modules.sales.public import LEAD_RELATED_COUNTER, RELATED_ACTION_PROVIDER
from chz_crm.shared.api_model import AvailableAction, CodeRef, UserRef
from chz_crm.shared.hooks import HookRegistry


def _code_refs(session: Session, ids: Sequence[UUID | None]) -> dict[UUID, CodeRef]:
    refs = iam.code_values(session, [i for i in ids if i is not None])
    return {k: CodeRef(id=v.id, code=v.code, label=v.label) for k, v in refs.items()}


def _item_fields(lead: Lead, owners: dict[UUID, str], codes: dict[UUID, CodeRef]) -> dict[str, Any]:
    return {
        "id": lead.id,
        "company_name": lead.company_name,
        "contact_name": lead.contact_name,
        "email": lead.email,
        "phone": lead.phone,
        "source": codes.get(lead.source_code) if lead.source_code else None,
        "status": lead.status,
        "owner": UserRef(id=lead.owner_user_id, name=owners.get(lead.owner_user_id)),
        "created_at": lead.created_at,
        "updated_at": lead.updated_at,
        "version": lead.version,
    }


def lead_items(
    session: Session, company_id: UUID, rows: Sequence[tuple[Lead, iam.AccessLevel]]
) -> list[LeadItem]:
    leads = [lead for lead, _ in rows]
    owners = iam.member_display_names(
        session, company_id=company_id, user_ids=[lead.owner_user_id for lead in leads]
    )
    codes = _code_refs(session, [lead.source_code for lead in leads])
    return [LeadItem(**_item_fields(lead, owners, codes)) for lead in leads]


def lead_actions(authorization: iam.Authorization, lead: Lead) -> list[AvailableAction]:
    owner = lead.owner_user_id
    actions: list[AvailableAction] = []

    def add(action: str, permission: str, blocked_by: str | None) -> None:
        if row_level(authorization, permission, owner):
            actions.append(
                AvailableAction(action=action, enabled=blocked_by is None, reason_code=blocked_by)
            )

    closed = None if is_open(lead.status) else INVALID_TRANSITION
    add("update", "lead.update", closed)
    for action in LeadAction:
        transition = TRANSITIONS[action]
        add(action.value, transition.permission, rejection(action, lead.status))
    add("transfer", "lead.transfer", closed)
    return actions


def conversion_out(
    session: Session, authorization: iam.Authorization, lead: Lead
) -> LeadConversionOut | None:
    """전환 결과(조회자 권한 범위 밖 결과는 `null`)."""
    if lead.converted_at is None:
        return None
    account = contact = None
    if lead.converted_account_id is not None:
        ref = customer.readable_account(session, authorization, lead.converted_account_id)
        if ref is not None:
            account = customer.AccountRefOut(
                id=ref.id, name=ref.name, account_number=ref.account_number
            )
    if lead.converted_contact_id is not None:
        linked = customer.readable_contact(session, authorization, lead.converted_contact_id)
        if linked is not None:
            contact = customer.ContactRef(id=linked.id, name=linked.name)
    return LeadConversionOut(
        converted_at=lead.converted_at,
        account=account,
        contact=contact,
        opportunity=lead_conversion.readable_opportunity(session, authorization, lead),
    )


def downstream_counts(
    session: Session, authorization: iam.Authorization, lead_id: UUID, hooks: HookRegistry | None
) -> dict[str, int | None]:
    """하류 모듈(활동·Task)이 등록한 탭 건수를 합친다(`LEAD_RELATED_COUNTER`, api §5)."""
    merged: dict[str, int | None] = {}
    if hooks is None:
        return merged
    for counter in hooks.implementations(LEAD_RELATED_COUNTER):
        merged.update(counter.counts(session, lead_id=lead_id, authorization=authorization))
    return merged


def lead_detail(
    session: Session,
    authorization: iam.Authorization,
    lead: Lead,
    hooks: HookRegistry | None = None,
) -> LeadDetail:
    owners = iam.member_display_names(
        session, company_id=lead.company_id, user_ids=[lead.owner_user_id]
    )
    codes = _code_refs(session, [lead.source_code, lead.disqualify_reason_code])
    related = downstream_counts(session, authorization, lead.id, hooks)
    return LeadDetail(
        **_item_fields(lead, owners, codes),
        disqualify_reason=codes.get(lead.disqualify_reason_code)
        if lead.disqualify_reason_code
        else None,
        disqualify_note=lead.disqualify_note,
        conversion=conversion_out(session, authorization, lead),
        # 활동·Task 모듈(V4)이 `LEAD_RELATED_COUNTER`로 채운다. 등록이 없으면 null
        related_counts=LeadRelatedCounts(
            activities=related.get("activities"), open_tasks=related.get("open_tasks")
        ),
        available_actions=[
            *lead_actions(authorization, lead),
            *related_actions(session, authorization, lead, hooks),
        ],
    )


def related_actions(
    session: Session, authorization: iam.Authorization, lead: Lead, hooks: HookRegistry | None
) -> list[AvailableAction]:
    """하류(활동·Task)가 등록한 행위(`RELATED_ACTION_PROVIDER`, api §3.1). 등록이 없으면 비어 있다."""
    out: list[AvailableAction] = []
    if hooks is None:
        return out
    for provider in hooks.implementations(RELATED_ACTION_PROVIDER):
        out.extend(
            provider.lead_actions(
                session, lead_id=lead.id, lead_status=lead.status, authorization=authorization
            )
        )
    return out
