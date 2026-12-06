"""응답 만들기: 참조 요약(고객·담당자·기회·사용자), 행·품목 상태, 유효 상태, availableActions (api §3.1·§5).

- 유효 상태 `effective_status`: 저장 상태가 PENDING_APPROVAL·APPROVED·SENT이고 `now >= expires_at`이면 EXPIRED,
  아니면 저장 상태(dm §3.3 — 목록·단건이 같은 식). 조회는 기록하지 않는다.
- availableActions: `update`·`save-lines`(최신 DRAFT, 진행 중 기회), `revise`, 전이 행위 `submit`·`approve`·`reject`·
  `send`·`decline`·`withdraw`(C-09, 수락은 C-10). 전이·개정 판정은 실제 명령과 같은 `transition_rules` 함수와 같은
  입력(`transitions.facts_of`). 행위마다 그 권한(행 범위)이 없으면 목록에서 뺀다.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.catalog import public as catalog
from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application import quotations as service
from chz_crm.modules.quotation.application import transition_rules as rules
from chz_crm.modules.quotation.application import transitions
from chz_crm.modules.quotation.application.access import row_level
from chz_crm.modules.quotation.application.dto import (
    ProductStateOut,
    QuotationDetail,
    QuotationItem,
    QuotationLineOut,
    QuotationOpportunityRef,
    QuotationRevisionDetail,
    QuotationRevisionList,
    QuotationRevisionSummary,
    StatusHistoryEntry,
)
from chz_crm.modules.quotation.infrastructure.models import (
    DRAFT,
    EXPIRED,
    EXPIRING_STATUSES,
    Quotation,
    QuotationLine,
    QuotationRevision,
    QuotationStatusHistory,
)
from chz_crm.modules.sales import public as sales
from chz_crm.shared.api_model import AvailableAction, IntegrationSummary, UserRef
from chz_crm.shared.decimals import currency_minor_unit, format_decimal
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.tenancy import scope_of

UPDATE = "update"
SAVE_LINES = "save-lines"
REVISE = "revise"


def effective_status(status: str, expires_at: datetime, now: datetime) -> str:
    return EXPIRED if status in EXPIRING_STATUSES and now >= expires_at else status


def _now(session: Session) -> datetime:
    scope = scope_of(session)
    if scope is None:  # pragma: no cover - Unit of Work 세션에서만 부른다
        raise RuntimeError("Unit of Work 세션이 아니다")
    return scope.now


def _amount(value: Decimal, currency: str) -> str:
    return format_decimal(value, currency_minor_unit(currency))


class _Refs:
    """한 응답의 참조 요약을 한 번에 읽는다(행마다 조회하지 않는다)."""

    def __init__(
        self,
        session: Session,
        company_id: UUID,
        *,
        accounts: Iterable[UUID] = (),
        opportunities: Iterable[UUID] = (),
        users: Iterable[UUID | None] = (),
        contacts: Iterable[UUID | None] = (),
    ) -> None:
        self.accounts = customer.account_refs(session, sorted(set(accounts)))
        self.opportunities = sales.opportunity_links(session, sorted(set(opportunities)))
        user_ids = sorted({u for u in users if u is not None})
        self.users = iam.member_display_names(session, company_id=company_id, user_ids=user_ids)
        self.contacts = customer.contact_refs(session, sorted({c for c in contacts if c}))

    def user(self, user_id: UUID) -> UserRef:
        return UserRef(id=user_id, name=self.users.get(user_id))

    def optional_user(self, user_id: UUID | None) -> UserRef | None:
        return None if user_id is None else self.user(user_id)

    def opportunity(self, opportunity_id: UUID) -> QuotationOpportunityRef:
        o = self.opportunities[opportunity_id]
        return QuotationOpportunityRef(
            id=o.id, opportunity_number=o.opportunity_number, name=o.name, status=o.status
        )


def _latest_revisions(session: Session, rows: Sequence[Quotation]) -> dict[UUID, QuotationRevision]:
    if not rows:
        return {}
    wanted = {(q.id, q.latest_revision_no) for q in rows}
    found = session.scalars(
        select(QuotationRevision).where(
            QuotationRevision.quotation_id.in_(sorted({q.id for q in rows}))
        )
    ).all()
    return {r.quotation_id: r for r in found if (r.quotation_id, r.revision_no) in wanted}


def _item_fields(
    q: Quotation, latest: QuotationRevision, refs: _Refs, now: datetime
) -> dict[str, object]:
    return {
        "id": q.id,
        "quote_number": q.quote_number,
        "latest_revision_no": q.latest_revision_no,
        "status": q.latest_status,
        "effective_status": effective_status(q.latest_status, q.latest_expires_at, now),
        "valid_until": latest.valid_until,
        "expires_at": q.latest_expires_at,
        "currency": latest.currency,
        "latest_subtotal": _amount(q.latest_subtotal, latest.currency),
        "latest_grand_total": _amount(q.latest_grand_total, latest.currency),
        "account": refs.accounts[q.account_id],
        "opportunity": refs.opportunity(q.opportunity_id),
        "owner": refs.user(q.owner_user_id),
        "submitted_by": refs.optional_user(latest.submitted_by),
        "submitted_at": latest.submitted_at,
        "created_by": refs.user(q.created_by),
        "created_at": q.created_at,
        "updated_at": q.updated_at,
        "version": q.version,
    }


def quotation_items(
    session: Session, company_id: UUID, rows: Sequence[Quotation]
) -> list[QuotationItem]:
    latest = _latest_revisions(session, rows)
    refs = _Refs(
        session,
        company_id,
        accounts=[q.account_id for q in rows],
        opportunities=[q.opportunity_id for q in rows],
        users=[
            *(u for q in rows for u in (q.owner_user_id, q.created_by)),
            *(r.submitted_by for r in latest.values()),
        ],
    )
    now = _now(session)
    return [QuotationItem(**_item_fields(q, latest[q.id], refs, now)) for q in rows]


# ---------------------------------------------------------------- availableActions


def revision_actions(
    authorization: iam.Authorization,
    quotation: Quotation,
    revision: QuotationRevision,
    opportunity_status: str,
    facts: rules.Facts,
) -> list[AvailableAction]:
    """같은 규칙(`quotations._check_editable`, `transition_rules.block_reason`·`revise_reason`)으로 만든다.

    행위마다 그 권한(행 범위 FULL)이 없으면 목록에서 뺀다. `facts`는 실제 명령과 같은 판정 입력."""
    actions: list[AvailableAction] = []

    def add(action: str, reason: str | None) -> None:
        actions.append(AvailableAction(action=action, enabled=reason is None, reason_code=reason))

    if row_level(authorization, "quotation.create", quotation.owner_user_id):
        is_latest = revision.revision_no == quotation.latest_revision_no
        if not is_latest:
            edit_reason: str | None = "NOT_LATEST_REVISION"
        elif revision.status != DRAFT:
            edit_reason = "QUOTATION_NOT_EDITABLE"
        elif opportunity_status != "OPEN":
            edit_reason = "INVALID_STATE_TRANSITION"
        else:
            edit_reason = None
        add(UPDATE, edit_reason)
        add(SAVE_LINES, edit_reason)
        add(REVISE, rules.revise_reason(facts))
    for action in rules.TRANSITION_ACTIONS:
        permission = rules.TRANSITIONS[action][2]
        if row_level(authorization, permission, quotation.owner_user_id):
            add(action, rules.block_reason(action, facts))
    return actions


# ---------------------------------------------------------------- 개정


def _summary(
    revision: QuotationRevision, quotation: Quotation, refs: _Refs, now: datetime
) -> QuotationRevisionSummary:
    return QuotationRevisionSummary(
        id=revision.id,
        revision_no=revision.revision_no,
        status=revision.status,
        effective_status=effective_status(revision.status, revision.expires_at, now),
        is_latest=revision.revision_no == quotation.latest_revision_no,
        valid_until=revision.valid_until,
        expires_at=revision.expires_at,
        subtotal=_amount(revision.subtotal, revision.currency),
        grand_total=_amount(revision.grand_total, revision.currency),
        created_by=refs.user(revision.created_by),
        created_at=revision.created_at,
        version=revision.version,
    )


def revision_list(session: Session, quotation: Quotation) -> QuotationRevisionList:
    revisions = service.revisions_of(session, quotation.id)
    refs = _Refs(session, quotation.company_id, users=[r.created_by for r in revisions])
    now = _now(session)
    currency = revisions[0].currency if revisions else service.company_currency(session)
    return QuotationRevisionList(
        currency=currency, items=[_summary(r, quotation, refs, now) for r in revisions]
    )


def _line_out(
    line: QuotationLine, product: catalog.ProductState, currency: str
) -> QuotationLineOut:
    return QuotationLineOut(
        id=line.id,
        line_no=line.line_no,
        product_id=line.product_id,
        product_code=line.product_code,
        product_name=line.product_name,
        description=line.description,
        uom_code=line.uom_code,
        quantity=line.quantity,
        unit_price=line.unit_price,
        discount_rate=line.discount_rate,
        tax_rate=line.tax_rate,
        line_net=_amount(line.line_net, currency),
        line_tax=_amount(line.line_tax, currency),
        line_total=_amount(line.line_net + line.line_tax, currency),
        product=ProductStateOut(
            id=product.id,
            type=product.type,
            is_active=product.is_active,
            is_sellable=product.is_sellable,
            base_price=product.base_price,
        ),
    )


def _history(session: Session, revision_id: UUID) -> list[QuotationStatusHistory]:
    return list(
        session.scalars(
            select(QuotationStatusHistory)
            .where(QuotationStatusHistory.revision_id == revision_id)
            .order_by(QuotationStatusHistory.recorded_at, QuotationStatusHistory.id)
        ).all()
    )


def revision_detail(
    session: Session,
    authorization: iam.Authorization,
    quotation: Quotation,
    revision: QuotationRevision,
    *,
    opportunity_status: str | None = None,
) -> QuotationRevisionDetail:
    lines = service.revision_lines(session, revision.id)
    history = _history(session, revision.id)
    products = catalog.product_states(session, [line.product_id for line in lines])
    copied_from_no: int | None = None
    if revision.copied_from_revision_id is not None:
        copied_from_no = session.scalar(
            select(QuotationRevision.revision_no).where(
                QuotationRevision.id == revision.copied_from_revision_id
            )
        )
    refs = _Refs(
        session,
        quotation.company_id,
        opportunities=[quotation.opportunity_id],
        users=[
            revision.created_by,
            revision.updated_by,
            revision.submitted_by,
            revision.decided_by,
            revision.sent_recorded_by,
            revision.accepted_recorded_by,
            *(h.actor_user_id for h in history),
        ],
        contacts=[revision.accepted_contact_id],
    )
    status = opportunity_status or refs.opportunities[quotation.opportunity_id].status
    now = _now(session)
    facts = transitions.facts_of(
        quotation,
        revision,
        opportunity_open=status == "OPEN",
        stage_allows_send=sales.stage_allows_quote_send(session, quotation.opportunity_id),
        actor=authorization.user_id,
        now=now,
        submit_problems=transitions.submit_problems_of(revision, lines, products, now),
    )
    return QuotationRevisionDetail(
        id=revision.id,
        quotation_id=quotation.id,
        quote_number=quotation.quote_number,
        revision_no=revision.revision_no,
        copied_from_revision_no=copied_from_no,
        status=revision.status,
        effective_status=effective_status(revision.status, revision.expires_at, now),
        is_latest=revision.revision_no == quotation.latest_revision_no,
        currency=revision.currency,
        valid_until=revision.valid_until,
        expires_at=revision.expires_at,
        terms=revision.terms,
        subtotal=_amount(revision.subtotal, revision.currency),
        tax_total=_amount(revision.tax_total, revision.currency),
        grand_total=_amount(revision.grand_total, revision.currency),
        rounding_mode=revision.rounding_mode,
        tax_calc_mode=revision.tax_calc_mode,
        lines=[_line_out(line, products[line.product_id], revision.currency) for line in lines],
        created_by=refs.user(revision.created_by),
        created_at=revision.created_at,
        updated_by=refs.user(revision.updated_by),
        updated_at=revision.updated_at,
        submitted_by=refs.optional_user(revision.submitted_by),
        submitted_at=revision.submitted_at,
        decided_by=refs.optional_user(revision.decided_by),
        decided_at=revision.decided_at,
        decision_reason=revision.decision_reason,
        sent_at=revision.sent_at,
        sent_channel=revision.sent_channel,
        sent_recorded_by=refs.optional_user(revision.sent_recorded_by),
        close_reason=revision.close_reason,
        expired_effective_at=revision.expired_effective_at,
        expired_recorded_at=revision.expired_recorded_at,
        accepted_contact=(
            refs.contacts.get(revision.accepted_contact_id)
            if revision.accepted_contact_id
            else None
        ),
        acceptance_channel=revision.acceptance_channel,
        acceptance_channel_note=revision.acceptance_channel_note,
        customer_accepted_at=revision.customer_accepted_at,
        accepted_recorded_at=revision.accepted_recorded_at,
        accepted_recorded_by=refs.optional_user(revision.accepted_recorded_by),
        acceptance_evidence_ref=(
            revision.acceptance_evidence_ref
            if row_level(authorization, "quotation.evidence.read", quotation.owner_user_id)
            else None
        ),
        status_history=[
            StatusHistoryEntry(
                id=h.id,
                from_status=h.from_status,
                to_status=h.to_status,
                reason=h.reason,
                actor=refs.user(h.actor_user_id),
                effective_at=h.effective_at,
                recorded_at=h.recorded_at,
            )
            for h in history
        ],
        available_actions=revision_actions(authorization, quotation, revision, status, facts),
        version=revision.version,
    )


def integration_summary(
    session: Session, quotation: Quotation, hooks: HookRegistry | None
) -> IntegrationSummary | None:
    """수락된 견적의 수주 요청 요약(`INTEGRATION_SUMMARY_PROVIDER`, 연동이 구현 — V6 C-10)."""
    from chz_crm.modules.quotation.public import INTEGRATION_SUMMARY_PROVIDER

    if hooks is None or quotation.accepted_revision_id is None:
        return None
    for provider in hooks.implementations(INTEGRATION_SUMMARY_PROVIDER):
        found = provider.summary(session, source_revision_id=quotation.accepted_revision_id)
        if found is not None:
            return found
    return None


def quotation_detail(
    session: Session,
    authorization: iam.Authorization,
    quotation: Quotation,
    hooks: HookRegistry | None = None,
) -> QuotationDetail:
    revisions = service.revisions_of(session, quotation.id)
    latest = next(r for r in revisions if r.revision_no == quotation.latest_revision_no)
    refs = _Refs(
        session,
        quotation.company_id,
        accounts=[quotation.account_id],
        opportunities=[quotation.opportunity_id],
        users=[
            quotation.owner_user_id,
            quotation.created_by,
            latest.submitted_by,
            *(r.created_by for r in revisions),
        ],
        contacts=[quotation.contact_id],
    )
    now = _now(session)
    opportunity_status = refs.opportunities[quotation.opportunity_id].status
    latest_detail = revision_detail(
        session, authorization, quotation, latest, opportunity_status=opportunity_status
    )
    return QuotationDetail(
        **_item_fields(quotation, latest, refs, now),
        contact=refs.contacts.get(quotation.contact_id) if quotation.contact_id else None,
        accepted_revision_id=quotation.accepted_revision_id,
        integration=integration_summary(session, quotation, hooks),
        latest_revision=latest_detail,
        revisions=[_summary(r, quotation, refs, now) for r in revisions],
        available_actions=latest_detail.available_actions,
    )
