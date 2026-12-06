"""응답 만들기: 참조 요약(고객·단계·소유자·코드·담당자), 금액, 탭 건수, availableActions (api §3.1·§5)."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.customer.public import AccountRefOut, ContactRef
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application import stages as stage_repo
from chz_crm.modules.sales.application.opportunities import (
    StageCount,
    company_currency,
)
from chz_crm.modules.sales.application.opportunity_access import row_level
from chz_crm.modules.sales.application.opportunity_dto import (
    OpportunityDetail,
    OpportunityItem,
    OpportunityRelatedCounts,
    PipelineStageOut,
    StageHistoryEntry,
    StageRef,
    StageSummaryItem,
    StageSummaryOut,
)
from chz_crm.modules.sales.domain import opportunity_rules as rules
from chz_crm.modules.sales.infrastructure.models import PipelineStage
from chz_crm.modules.sales.infrastructure.opportunity_models import (
    Opportunity,
    OpportunityStageHistory,
)
from chz_crm.modules.sales.public import OPPORTUNITY_RELATED_COUNTER, RELATED_ACTION_PROVIDER
from chz_crm.shared.api_model import AvailableAction, CodeRef, IntegrationSummary, UserRef
from chz_crm.shared.decimals import Money
from chz_crm.shared.hooks import HookRegistry


def stage_ref(stage: PipelineStage) -> StageRef:
    return StageRef(
        id=stage.id, stage_key=stage.stage_key, label=stage.label, category=stage.category
    )


def pipeline_stage_out(stage: PipelineStage) -> PipelineStageOut:
    return PipelineStageOut(
        id=stage.id,
        stage_key=stage.stage_key,
        label=stage.label,
        category=stage.category,
        pipeline_id=stage.pipeline_id,
        sort_order=stage.sort_order,
        allows_quote_send=stage.allows_quote_send,
        is_active=stage.is_active,
    )


def _money(amount: Decimal | None, currency: str) -> Money | None:
    return None if amount is None else Money(currency=currency, amount=amount)


class _Refs:
    """한 응답에 필요한 참조 요약을 한 번에 읽는다(행마다 조회하지 않는다)."""

    def __init__(
        self,
        session: Session,
        company_id: UUID,
        *,
        accounts: Iterable[UUID] = (),
        stages: Iterable[UUID | None] = (),
        users: Iterable[UUID | None] = (),
        codes: Iterable[UUID | None] = (),
        contacts: Iterable[tuple[UUID, UUID | None]] = (),
    ) -> None:
        self.currency = company_currency(session)
        self.stages = stage_repo.stages_by_id(session, stages)
        user_ids = sorted({u for u in users if u is not None})
        self.users = iam.member_display_names(session, company_id=company_id, user_ids=user_ids)
        code_ids = [c for c in codes if c is not None]
        self.codes = {
            k: CodeRef(id=v.id, code=v.code, label=v.label)
            for k, v in iam.code_values(session, code_ids).items()
        }
        self.accounts = _account_refs(session, accounts)
        self.contacts = _contact_refs(session, contacts)

    def user(self, user_id: UUID) -> UserRef:
        return UserRef(id=user_id, name=self.users.get(user_id))

    def stage(self, stage_id: UUID) -> StageRef:
        return stage_ref(self.stages[stage_id])

    def code(self, code_id: UUID | None) -> CodeRef | None:
        return None if code_id is None else self.codes.get(code_id)


def _account_refs(session: Session, ids: Iterable[UUID]) -> dict[UUID, AccountRefOut]:
    return customer.account_refs(session, sorted(set(ids)))


def _contact_refs(
    session: Session, pairs: Iterable[tuple[UUID, UUID | None]]
) -> dict[UUID, ContactRef]:
    return customer.contact_refs(session, sorted({c for _, c in pairs if c is not None}))


def _item_fields(o: Opportunity, refs: _Refs) -> dict[str, Any]:
    return {
        "id": o.id,
        "opportunity_number": o.opportunity_number,
        "name": o.name,
        "account": refs.accounts[o.account_id],
        "stage": refs.stage(o.stage_id),
        "status": o.status,
        "expected_amount": _money(o.expected_amount, refs.currency),
        "expected_close_date": o.expected_close_date,
        "owner": refs.user(o.owner_user_id),
        "closed_at": o.closed_at,
        "loss_reason": refs.code(o.loss_reason_code),
        "won_amount": _money(o.won_amount, refs.currency),
        "created_at": o.created_at,
        "updated_at": o.updated_at,
        "version": o.version,
    }


def opportunity_items(
    session: Session, company_id: UUID, rows: Sequence[Opportunity]
) -> list[OpportunityItem]:
    refs = _Refs(
        session,
        company_id,
        accounts=[o.account_id for o in rows],
        stages=[o.stage_id for o in rows],
        users=[o.owner_user_id for o in rows],
        codes=[o.loss_reason_code for o in rows],
    )
    return [OpportunityItem(**_item_fields(o, refs)) for o in rows]


def opportunity_actions(
    authorization: iam.Authorization, opportunity: Opportunity
) -> list[AvailableAction]:
    """같은 전이표(`domain.opportunity_rules`)와 권한으로 만든다. 권한이 없는 행위는 빼고, 상태로 막히면 사유."""
    actions: list[AvailableAction] = []
    for action, permission in rules.ACTION_PERMISSIONS:
        if not row_level(authorization, permission, opportunity.owner_user_id):
            continue
        blocked = rules.blocked_reason(action, opportunity.status)
        actions.append(AvailableAction(action=action, enabled=blocked is None, reason_code=blocked))
    return actions


def downstream_counts(
    session: Session,
    authorization: iam.Authorization,
    opportunity_id: UUID,
    hooks: HookRegistry | None,
) -> dict[str, int | None]:
    """하류 모듈(활동·Task·견적)이 등록한 탭 건수를 합친다(`OPPORTUNITY_RELATED_COUNTER`, api §5)."""
    merged: dict[str, int | None] = {}
    if hooks is None:
        return merged
    for counter in hooks.implementations(OPPORTUNITY_RELATED_COUNTER):
        merged.update(
            counter.counts(session, opportunity_id=opportunity_id, authorization=authorization)
        )
    return merged


def opportunity_detail(
    session: Session,
    authorization: iam.Authorization,
    opportunity: Opportunity,
    hooks: HookRegistry | None = None,
) -> OpportunityDetail:
    o = opportunity
    related = downstream_counts(session, authorization, o.id, hooks)
    refs = _Refs(
        session,
        o.company_id,
        accounts=[o.account_id],
        stages=[o.stage_id, o.last_open_stage_id],
        users=[o.owner_user_id, o.closed_owner_user_id],
        codes=[o.loss_reason_code],
        contacts=[(o.account_id, o.primary_contact_id)],
    )
    return OpportunityDetail(
        **_item_fields(o, refs),
        pipeline_id=o.pipeline_id,
        primary_contact=refs.contacts.get(o.primary_contact_id) if o.primary_contact_id else None,
        last_open_stage=refs.stage(o.last_open_stage_id) if o.last_open_stage_id else None,
        closed_owner=refs.user(o.closed_owner_user_id) if o.closed_owner_user_id else None,
        close_note=o.close_note,
        won_quotation_revision_id=o.won_quotation_revision_id,
        integration=integration_summary(session, o, hooks),
        source_lead_id=o.source_lead_id,
        # 활동·Task(V4)·견적(V6) 모듈이 `OPPORTUNITY_RELATED_COUNTER`로 채운다. 등록이 없으면 null
        related_counts=OpportunityRelatedCounts(
            activities=related.get("activities"),
            open_tasks=related.get("open_tasks"),
            quotations=related.get("quotations"),
        ),
        available_actions=[
            *opportunity_actions(authorization, o),
            *related_actions(session, authorization, o, hooks),
        ],
    )


def integration_summary(
    session: Session, o: Opportunity, hooks: HookRegistry | None
) -> IntegrationSummary | None:
    """Won 기회의 수락 개정 수주 요청 요약(`OPPORTUNITY_INTEGRATION_SUMMARY`, 연동이 구현 — V6 C-10)."""
    from chz_crm.modules.sales.public import OPPORTUNITY_INTEGRATION_SUMMARY

    if hooks is None or o.won_quotation_revision_id is None:
        return None
    for provider in hooks.implementations(OPPORTUNITY_INTEGRATION_SUMMARY):
        found = provider.summary(session, source_revision_id=o.won_quotation_revision_id)
        if found is not None:
            return found
    return None


def related_actions(
    session: Session,
    authorization: iam.Authorization,
    opportunity: Opportunity,
    hooks: HookRegistry | None,
) -> list[AvailableAction]:
    """하류(활동·Task)가 등록한 행위(`RELATED_ACTION_PROVIDER`, api §3.1). 등록이 없으면 비어 있다."""
    out: list[AvailableAction] = []
    if hooks is None:
        return out
    for provider in hooks.implementations(RELATED_ACTION_PROVIDER):
        out.extend(
            provider.opportunity_actions(
                session,
                opportunity_id=opportunity.id,
                account_id=opportunity.account_id,
                opportunity_status=opportunity.status,
                authorization=authorization,
            )
        )
    return out


def history_entries(
    session: Session, company_id: UUID, rows: Sequence[OpportunityStageHistory]
) -> list[StageHistoryEntry]:
    refs = _Refs(
        session,
        company_id,
        stages=[s for r in rows for s in (r.from_stage_id, r.to_stage_id)],
        users=[u for r in rows for u in (r.owner_user_id_snapshot, r.changed_by)],
        codes=[r.loss_reason_code for r in rows],
    )
    return [
        StageHistoryEntry(
            id=r.id,
            transition=r.transition,
            from_stage=refs.stage(r.from_stage_id) if r.from_stage_id else None,
            to_stage=refs.stage(r.to_stage_id),
            from_status=r.from_status,
            to_status=r.to_status,
            reason=r.reason,
            loss_reason=refs.code(r.loss_reason_code),
            owner=refs.user(r.owner_user_id_snapshot),
            amount=_money(r.amount_snapshot, refs.currency),
            changed_at=r.changed_at,
            changed_by=refs.user(r.changed_by),
        )
        for r in rows
    ]


def stage_summary_out(
    session: Session, counts: Sequence[StageCount], total: int
) -> StageSummaryOut:
    currency = company_currency(session)
    return StageSummaryOut(
        currency=currency,
        items=[
            StageSummaryItem(
                stage=stage_ref(c.stage),
                sort_order=c.stage.sort_order,
                count=c.count,
                expected_amount=Money(currency=currency, amount=c.amount),
            )
            for c in counts
        ],
        total=total,
    )
