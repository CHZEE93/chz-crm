"""활동·Task 모듈(V4)이 쓰는 Lead·영업기회 조회 (sales 공개 진입점 `public.py`가 부른다).

- 연결 대상 확인: 조회자의 읽기 범위 안(범위 밖 = 404) → 잠금 순서(rules §3.1 lead → account → opportunity)에 맞춰
  호출하는
  쪽이 `lock_*`를 부른다. 공유 잠금(`FOR SHARE`)이고, 이 트랜잭션에서 그 행을 갱신하지 않는다(T-1).
- 활동 조회 범위 근거: 조회자가 소유한 기회·Lead와 그 기회의 원본 Lead(architecture §6.3, V-06).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application.lead_access import LEAD_SCOPE
from chz_crm.modules.sales.application.opportunity_access import OPPORTUNITY_SCOPE
from chz_crm.modules.sales.infrastructure.lead_models import Lead
from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity
from chz_crm.shared.locking import LockMode, lock_row


@dataclass(frozen=True)
class LeadLink:
    id: UUID
    company_name: str
    #: `NEW` · `CONTACTING` · `QUALIFIED` · `CONVERTED` · `DISQUALIFIED`
    status: str
    owner_user_id: UUID
    #: 전환으로 만든 영업기회(전환 완료 Lead만)
    converted_opportunity_id: UUID | None


@dataclass(frozen=True)
class OpportunityLink:
    id: UUID
    opportunity_number: str
    name: str
    account_id: UUID
    #: `OPEN` · `WON` · `LOST`
    status: str
    owner_user_id: UUID
    source_lead_id: UUID | None


@dataclass(frozen=True)
class OwnedSalesRecords:
    """조회자가 소유한 영업 레코드를 고르는 서브쿼리(활동 조회 범위의 근거)."""

    opportunity_ids: Select[Any]
    lead_ids: Select[Any]
    #: 조회자가 소유한 기회의 원본 Lead — 기회 타임라인에 그 Lead의 활동이 들어가므로 같은 근거로 본다
    source_lead_ids: Select[Any]


def owned_sales_records(user_id: UUID) -> OwnedSalesRecords:
    return OwnedSalesRecords(
        opportunity_ids=select(Opportunity.id).where(Opportunity.owner_user_id == user_id),
        lead_ids=select(Lead.id).where(Lead.owner_user_id == user_id),
        source_lead_ids=select(Opportunity.source_lead_id).where(
            Opportunity.owner_user_id == user_id, Opportunity.source_lead_id.isnot(None)
        ),
    )


def _lead_link(lead: Lead) -> LeadLink:
    return LeadLink(
        id=lead.id,
        company_name=lead.company_name,
        status=lead.status,
        owner_user_id=lead.owner_user_id,
        converted_opportunity_id=lead.converted_opportunity_id,
    )


def opportunity_link_of(o: Opportunity) -> OpportunityLink:
    return _opportunity_link(o)


def _opportunity_link(o: Opportunity) -> OpportunityLink:
    return OpportunityLink(
        id=o.id,
        opportunity_number=o.opportunity_number,
        name=o.name,
        account_id=o.account_id,
        status=o.status,
        owner_user_id=o.owner_user_id,
        source_lead_id=o.source_lead_id,
    )


def resolve_lead(
    session: Session, authorization: iam.Authorization, lead_id: UUID
) -> LeadLink | None:
    """조회자의 `lead.read` 범위 안의 Lead(잠그지 않음). 범위 밖·없음·권한 없음 = None."""
    if not authorization.has("lead.read"):
        return None
    row = session.execute(LEAD_SCOPE.select(authorization).where(Lead.id == lead_id)).one_or_none()
    return _lead_link(row[0]) if row is not None else None


def resolve_opportunity(
    session: Session, authorization: iam.Authorization, opportunity_id: UUID
) -> OpportunityLink | None:
    """조회자의 `opportunity.read` 범위 안의 영업기회(잠그지 않음). 범위 밖·없음·권한 없음 = None."""
    if not authorization.has("opportunity.read"):
        return None
    row = session.execute(
        OPPORTUNITY_SCOPE.select(authorization).where(Opportunity.id == opportunity_id)
    ).one_or_none()
    return _opportunity_link(row[0]) if row is not None else None


def lock_lead_shared(session: Session, lead_id: UUID) -> LeadLink:
    lead = lock_row(session, Lead, lead_id, LockMode.SHARE)
    if lead is None:
        raise iam.not_found()
    return _lead_link(lead)


def lock_opportunity_shared(session: Session, opportunity_id: UUID) -> OpportunityLink:
    opportunity = lock_row(session, Opportunity, opportunity_id, LockMode.SHARE)
    if opportunity is None:
        raise iam.not_found()
    return _opportunity_link(opportunity)


def lead_links(session: Session, ids: Sequence[UUID]) -> dict[UUID, LeadLink]:
    """Lead 참조 요약(범위 검사 없음 — 참조를 담는 활동·Task의 범위가 이미 확인됐다)."""
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = session.scalars(select(Lead).where(Lead.id.in_(wanted))).all()
    return {lead.id: _lead_link(lead) for lead in rows}


def opportunity_links(session: Session, ids: Sequence[UUID]) -> dict[UUID, OpportunityLink]:
    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = session.scalars(select(Opportunity).where(Opportunity.id.in_(wanted))).all()
    return {o.id: _opportunity_link(o) for o in rows}


def source_lead_ids(session: Session, opportunity_ids: Sequence[UUID]) -> dict[UUID, UUID]:
    """기회 id → 원본 Lead id(없으면 빠진다)."""
    wanted = sorted(set(opportunity_ids))
    if not wanted:
        return {}
    rows = session.execute(
        select(Opportunity.id, Opportunity.source_lead_id).where(
            Opportunity.id.in_(wanted), Opportunity.source_lead_id.isnot(None)
        )
    ).all()
    return {oid: lid for oid, lid in rows if lid is not None}
