"""V6 견적 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다.

행위자는 시나리오 기업의 구성원(ADMIN + SALES_MANAGER — `quotation.create` COMPANY). 기회는 영업기회 시나리오의
생성 경로, 상품은 카탈로그 서비스로 만든다. 전이(C-09)는 실제 `transitions` 경로. 승인·반려는 자기 결정 금지 때문에
제출자를 다른 구성원으로 바꾼 준비 데이터에서 실행한다.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from chz_crm.modules.catalog.application import product_service
from chz_crm.modules.iam.infrastructure.reference_models import UnitOfMeasure
from chz_crm.modules.quotation.application import quotations, transition_rules, transitions
from chz_crm.modules.quotation.application.dto import (
    QuotationCreateIn,
    QuotationDeclineIn,
    QuotationRejectIn,
    QuotationRevisionPatchIn,
    QuotationSendIn,
    QuotationWithdrawIn,
    ReviseIn,
)
from chz_crm.modules.quotation.infrastructure.models import Quotation, QuotationRevision
from chz_crm.shared.model import new_id
from chz_crm.shared.uow import Rejected
from tests.customer.audit_scenarios import authorization
from tests.sales import audit_scenarios as sales_audit

if TYPE_CHECKING:
    from tests.f06.audit_coverage import ScenarioContext


def _product(ctx: ScenarioContext) -> UUID:
    def fn(s: Any) -> UUID:
        uom = UnitOfMeasure(code=f"QU-{new_id().hex[-8:]}", name="시나리오 단위", decimal_places=0)
        s.add(uom)
        s.flush()
        return product_service.create_product(
            s,
            product_service.ProductInput(
                code=f"QP-{new_id().hex[-10:]}",
                name="견적 시나리오 상품",
                type="GOODS",
                uom_id=uom.id,
                base_price=Decimal("1001"),
            ),
        ).id

    result: UUID = ctx.uow().run(fn)
    return result


def create(ctx: ScenarioContext) -> UUID:
    opportunity_id = sales_audit.create(ctx)
    product_id = _product(ctx)
    auth = authorization(ctx)
    body = QuotationCreateIn.model_validate(
        {
            "opportunityId": str(opportunity_id),
            "validUntil": "2026-12-31",
            "lines": [{"productId": str(product_id), "quantity": "1.25", "unitPrice": "1001"}],
        }
    )
    result: UUID = ctx.uow().run(lambda s: quotations.create_quotation(s, auth, body).id)
    return result


def _revision_update(ctx: ScenarioContext) -> UUID:
    quotation_id = create(ctx)
    auth = authorization(ctx)
    body = QuotationRevisionPatchIn.model_validate({"terms": "감사 시나리오 거래 조건"})

    def fn(s: Any) -> UUID:
        target = quotations.load_revision_for_edit(s, auth, quotation_id, 1)
        return quotations.update_revision(s, target, body).revision.id

    result: UUID = ctx.uow().run(fn)
    return result


def _withdraw_directly(ctx: ScenarioContext, quotation_id: UUID) -> None:
    def fn(s: Any) -> None:
        rev = s.query(QuotationRevision).filter_by(quotation_id=quotation_id, revision_no=1).one()
        rev.status = "WITHDRAWN"
        s.get(Quotation, quotation_id).latest_status = "WITHDRAWN"

    ctx.uow().run(fn)


def _revise(ctx: ScenarioContext) -> UUID:
    quotation_id = create(ctx)
    _withdraw_directly(ctx, quotation_id)
    auth = authorization(ctx)
    body = ReviseIn.model_validate({"fromRevisionNo": 1, "reason": "감사 시나리오 재개정"})

    def fn(s: Any) -> UUID:
        target = quotations.load_quotation_for_revise(s, auth, quotation_id)
        return quotations.revise(s, target, body).id

    result: UUID = ctx.uow().run(fn)
    return result


# ---------------------------------------------------------------- C-09 전이 (대상 = 개정)


def _revision_id(ctx: ScenarioContext, quotation_id: UUID) -> UUID:
    def fn(s: Any) -> UUID:
        rev = s.query(QuotationRevision).filter_by(quotation_id=quotation_id, revision_no=1).one()
        return rev.id  # type: ignore[no-any-return]

    result: UUID = ctx.uow().run(fn)
    return result


def _act(ctx: ScenarioContext, quotation_id: UUID, action: str, body: Any = None) -> Any:
    auth = authorization(ctx)
    permission = transition_rules.TRANSITIONS[action][2]

    def fn(s: Any) -> Any:
        target = transitions.load_for_transition(s, auth, quotation_id, 1, permission)
        return transitions.apply(s, auth, target, action, body)

    return ctx.uow().run(fn)


def _submitted(ctx: ScenarioContext) -> UUID:
    quotation_id = create(ctx)
    _act(ctx, quotation_id, transition_rules.SUBMIT)
    return quotation_id


def _submitted_by_peer(ctx: ScenarioContext) -> UUID:
    """승인·반려 시나리오: 제출자를 같은 기업의 다른 구성원으로 바꾼다(자기 결정 금지 회피, 준비 데이터)."""
    assert ctx.peer_user_id is not None
    quotation_id = _submitted(ctx)
    peer = ctx.peer_user_id

    def fn(s: Any) -> None:
        rev = s.query(QuotationRevision).filter_by(quotation_id=quotation_id, revision_no=1).one()
        rev.submitted_by = peer

    ctx.uow().run(fn)
    return quotation_id


def _approved(ctx: ScenarioContext) -> UUID:
    quotation_id = _submitted_by_peer(ctx)
    _act(ctx, quotation_id, transition_rules.APPROVE)
    return quotation_id


def _to_proposal(ctx: ScenarioContext, quotation_id: UUID) -> None:
    def opportunity_id(s: Any) -> UUID:
        return s.get(Quotation, quotation_id).opportunity_id  # type: ignore[no-any-return]

    sales_audit.change_stage_to_proposal(ctx, ctx.uow().run(opportunity_id))


def _sent(ctx: ScenarioContext) -> UUID:
    quotation_id = _approved(ctx)
    _to_proposal(ctx, quotation_id)
    _act(ctx, quotation_id, transition_rules.SEND, QuotationSendIn.model_validate({}))
    return quotation_id


def _submit(ctx: ScenarioContext) -> UUID:
    return _revision_id(ctx, _submitted(ctx))


def _approve(ctx: ScenarioContext) -> UUID:
    return _revision_id(ctx, _approved(ctx))


def _reject(ctx: ScenarioContext) -> UUID:
    quotation_id = _submitted_by_peer(ctx)
    _act(
        ctx,
        quotation_id,
        transition_rules.REJECT,
        QuotationRejectIn.model_validate({"reason": "감사 시나리오 반려"}),
    )
    return _revision_id(ctx, quotation_id)


def _send(ctx: ScenarioContext) -> UUID:
    return _revision_id(ctx, _sent(ctx))


def _decline(ctx: ScenarioContext) -> UUID:
    quotation_id = _sent(ctx)
    _act(
        ctx,
        quotation_id,
        transition_rules.DECLINE,
        QuotationDeclineIn.model_validate({"reason": "감사 시나리오 거절"}),
    )
    return _revision_id(ctx, quotation_id)


def _withdraw(ctx: ScenarioContext) -> UUID:
    quotation_id = create(ctx)
    _act(
        ctx,
        quotation_id,
        transition_rules.WITHDRAW,
        QuotationWithdrawIn.model_validate({"reason": "감사 시나리오 철회"}),
    )
    return _revision_id(ctx, quotation_id)


def _expire(ctx: ScenarioContext) -> UUID:
    """거부 + 커밋 경로: 만료된 승인 대기에 승인 → 만료 기록만 커밋, `Rejected`."""
    quotation_id = _submitted_by_peer(ctx)
    past = datetime(2020, 1, 1, tzinfo=UTC)

    def fn(s: Any) -> None:
        rev = s.query(QuotationRevision).filter_by(quotation_id=quotation_id, revision_no=1).one()
        rev.expires_at = past
        s.get(Quotation, quotation_id).latest_expires_at = past

    ctx.uow().run(fn)
    assert isinstance(_act(ctx, quotation_id, transition_rules.APPROVE), Rejected)
    return _revision_id(ctx, quotation_id)


def _accept(ctx: ScenarioContext) -> UUID:
    """C-10: 실제 수락 경로(개정 ACCEPTED + 기회 WON + 수주 요청) — 감사는 개정에 남는다."""
    from chz_crm.composition import build_hook_registry
    from chz_crm.modules.customer.infrastructure.models import Contact
    from chz_crm.modules.quotation.application import acceptance
    from chz_crm.modules.quotation.application.dto import QuotationAcceptIn

    quotation_id = _sent(ctx)

    def contact(s: Any) -> UUID:
        q = s.get(Quotation, quotation_id)
        row = Contact(
            account_id=q.account_id,
            name="감사 시나리오 담당자",
            status="ACTIVE",
            owner_user_id=ctx.tenant.user_id,
        )
        s.add(row)
        s.flush()
        return row.id  # type: ignore[no-any-return]

    contact_id = ctx.uow().run(contact)
    auth = authorization(ctx)

    def fn(s: Any) -> Any:
        target = acceptance.load_for_accept(s, auth, quotation_id, 1)
        body = QuotationAcceptIn.model_validate(
            {
                "contactId": str(contact_id),
                "channel": "EMAIL",
                "customerAcceptedAt": target.revision.sent_at.isoformat(),
                "evidenceRef": "PO-AUDIT-0001",
            }
        )
        return acceptance.accept(s, auth, target, body, hooks=build_hook_registry())

    ctx.uow().run(fn)
    return _revision_id(ctx, quotation_id)


def accepted_revision(ctx: ScenarioContext) -> UUID:
    """실제 수락 경로로 수락된 개정 id(연동 감사 시나리오가 수주 요청을 만들 때 쓴다)."""
    return _accept(ctx)


def _owner_sync(ctx: ScenarioContext) -> UUID:
    assert ctx.peer_user_id is not None
    quotation_id = create(ctx)

    def opportunity_id(s: Any) -> UUID:
        return s.get(Quotation, quotation_id).opportunity_id  # type: ignore[no-any-return]

    sales_audit.transfer_to_peer(ctx, ctx.uow().run(opportunity_id))
    return quotation_id


SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("quotation.create", create),
    ("quotation.revision_update", _revision_update),
    ("quotation.revise", _revise),
    ("quotation.submit", _submit),
    ("quotation.approve", _approve),
    ("quotation.reject", _reject),
    ("quotation.send", _send),
    ("quotation.accept", _accept),
    ("quotation.decline", _decline),
    ("quotation.withdraw", _withdraw),
    ("quotation.expire", _expire),
    ("quotation.owner_sync", _owner_sync),
]
