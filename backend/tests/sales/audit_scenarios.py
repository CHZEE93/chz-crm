"""V3 영업기회 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다.

행위자는 시나리오 기업의 구성원(ADMIN + SALES_MANAGER — 재개·이관 권한 포함), 이관의 새 소유자는
`ScenarioContext.peer_user_id`. Won은 견적 수락 트랜잭션이 부르는 `sales.public.mark_won` 경로.
"""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.sales import public as sales
from chz_crm.modules.sales.application import opportunities
from chz_crm.modules.sales.application.opportunity_dto import (
    ChangeStageIn,
    LoseIn,
    OpportunityCreateIn,
    OpportunityPatchIn,
    ReopenIn,
)
from chz_crm.modules.sales.domain.pipeline_data import DEFAULT_PIPELINE_NAME, STAGES
from chz_crm.modules.sales.infrastructure.models import Pipeline, PipelineStage
from chz_crm.shared.model import new_id
from tests.customer import audit_scenarios as customer_audit

if TYPE_CHECKING:
    from tests.f06.audit_coverage import ScenarioContext


def _number() -> str:
    return f"TO-{new_id().hex[-12:]}"


def ensure_reference(ctx: ScenarioContext) -> None:
    """감사 시나리오 기업은 시드 경로를 거치지 않는다(tests.conftest.create_companies) — 기본 파이프라인·단계와
    손실 사유 코드가 없으면 F-08 시드 값으로 채운다(런타임 역할, 그 기업 컨텍스트)."""

    def fn(s: Any) -> None:
        if s.scalar(select(Pipeline.id).where(Pipeline.is_default.is_(True))) is None:
            pipeline = Pipeline(name=DEFAULT_PIPELINE_NAME, is_default=True, is_active=True)
            s.add(pipeline)
            s.flush()
            for st in STAGES:
                s.add(
                    PipelineStage(
                        pipeline_id=pipeline.id,
                        stage_key=st.stage_key,
                        label=st.label,
                        sort_order=st.sort_order,
                        category=st.category,
                        allows_quote_send=st.allows_quote_send,
                        is_active=True,
                    )
                )
        if s.scalar(select(CodeSet.id).where(CodeSet.code == "LOSS_REASON")) is None:
            code_set = CodeSet(code="LOSS_REASON", name="손실 사유", is_system=True)
            s.add(code_set)
            s.flush()
            s.add(CodeValue(code_set_id=code_set.id, code="PRICE", label="예산/가격"))
        s.flush()

    ctx.uow().run(fn)


def create(ctx: ScenarioContext) -> UUID:
    ensure_reference(ctx)
    account_id = customer_audit.create_account(ctx)
    auth = customer_audit.authorization(ctx)
    body = OpportunityCreateIn.model_validate(
        {"accountId": str(account_id), "name": f"감사 시나리오 기회 {new_id().hex[-8:]}"}
    )
    result: UUID = ctx.uow().run(
        lambda s: opportunities.create_opportunity(s, auth, body, allocate_number=_number).id
    )
    return result


def _command(ctx: ScenarioContext, opp_id: UUID, permission: str, fn: Callable[..., Any]) -> None:
    auth = customer_audit.authorization(ctx)

    def run(s: Any) -> None:
        target = opportunities.load_for_command(
            s, auth, opp_id, permission, lock_account=permission == "opportunity.reopen"
        )
        fn(s, target)

    ctx.uow().run(run)


def _stage_id(s: Any, key: str) -> UUID:
    stage_id: UUID = s.scalar(select(PipelineStage.id).where(PipelineStage.stage_key == key))
    return stage_id


def _loss_code(s: Any) -> UUID:
    code: UUID = s.scalar(
        select(CodeValue.id)
        .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
        .where(CodeSet.code == "LOSS_REASON", CodeValue.code == "PRICE")
    )
    return code


def _update(ctx: ScenarioContext) -> UUID:
    opp_id = create(ctx)
    _command(
        ctx,
        opp_id,
        "opportunity.update",
        lambda s, o: opportunities.update_opportunity(
            s, o, OpportunityPatchIn.model_validate({"name": "바뀐 기회명"})
        ),
    )
    return opp_id


def change_stage_to_proposal(ctx: ScenarioContext, opp_id: UUID) -> None:
    """견적 발송 시나리오(V6)가 쓴다: 진행 중 기회를 제안 단계로."""
    _command(
        ctx,
        opp_id,
        "opportunity.change_stage",
        lambda s, o: opportunities.change_stage(
            s, o, ChangeStageIn.model_validate({"stageId": str(_stage_id(s, "PROPOSAL"))})
        ),
    )


def _change_stage(ctx: ScenarioContext) -> UUID:
    opp_id = create(ctx)
    _command(
        ctx,
        opp_id,
        "opportunity.change_stage",
        lambda s, o: opportunities.change_stage(
            s, o, ChangeStageIn.model_validate({"stageId": str(_stage_id(s, "PROPOSAL"))})
        ),
    )
    return opp_id


def lose(ctx: ScenarioContext, opp_id: UUID) -> None:
    _command(
        ctx,
        opp_id,
        "opportunity.lose",
        lambda s, o: opportunities.lose(
            s,
            o,
            LoseIn.model_validate({"lossReasonCode": str(_loss_code(s))}),
            hooks=build_hook_registry(),
            authorization=customer_audit.authorization(ctx),
        ),
    )


def reopen(ctx: ScenarioContext, opp_id: UUID) -> None:
    _command(
        ctx,
        opp_id,
        "opportunity.reopen",
        lambda s, o: opportunities.reopen(s, o, ReopenIn.model_validate({"reason": "재검토"})),
    )


def win(ctx: ScenarioContext, opp_id: UUID) -> None:
    ctx.uow().run(
        lambda s: sales.mark_won(
            s, opp_id, won_quotation_revision_id=new_id(), won_amount=Decimal("1000")
        )
    )


def _lose(ctx: ScenarioContext) -> UUID:
    opp_id = create(ctx)
    lose(ctx, opp_id)
    return opp_id


def _reopen(ctx: ScenarioContext) -> UUID:
    opp_id = _lose(ctx)
    reopen(ctx, opp_id)
    return opp_id


def _win(ctx: ScenarioContext) -> UUID:
    opp_id = create(ctx)
    win(ctx, opp_id)
    return opp_id


def _transfer(ctx: ScenarioContext) -> UUID:
    opp_id = create(ctx)
    transfer_to_peer(ctx, opp_id)
    return opp_id


def transfer_to_peer(ctx: ScenarioContext, opp_id: UUID) -> None:
    """기회를 같은 기업의 다른 구성원에게 이관(견적 소유자 동기화 시나리오도 쓴다)."""
    assert ctx.peer_user_id is not None
    peer = ctx.peer_user_id
    auth = customer_audit.authorization(ctx)

    def fn(s: Any) -> None:
        target = opportunities.load_for_command(
            s, auth, opp_id, "opportunity.transfer", new_owner=peer
        )
        opportunities.transfer(s, target, peer, hooks=build_hook_registry())

    ctx.uow().run(fn)


#: (행위, 시나리오)
SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("opportunity.create", create),
    ("opportunity.update", _update),
    ("opportunity.change_stage", _change_stage),
    ("opportunity.lose", _lose),
    ("opportunity.reopen", _reopen),
    ("opportunity.transfer", _transfer),
    ("opportunity.win", _win),
]

#: 상태 전이 명령: (행위, 준비, 명령, (이전, 이후))
TRANSITIONS: list[
    tuple[
        str,
        Callable[[ScenarioContext], UUID],
        Callable[[ScenarioContext, UUID], object],
        tuple[str, str],
    ]
] = [
    ("opportunity.lose", create, lose, ("OPEN", "LOST")),
    ("opportunity.reopen", _lose, reopen, ("LOST", "OPEN")),
    ("opportunity.win", create, win, ("OPEN", "WON")),
]
