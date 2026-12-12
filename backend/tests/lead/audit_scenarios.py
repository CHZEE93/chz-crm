"""V2 Lead 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다.

행위자는 시나리오 기업의 구성원(ADMIN + SALES_MANAGER 권한 — 재개·이관 포함), 이관의 새 소유자는
`ScenarioContext.peer_user_id`.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.sales.application import lead_conversion, leads
from chz_crm.modules.sales.application.lead_dto import (
    LeadConvertIn,
    LeadCreateIn,
    LeadDisqualifyIn,
    LeadPatchIn,
    LeadReopenIn,
)
from chz_crm.shared.model import new_id
from tests.customer.audit_scenarios import authorization

if TYPE_CHECKING:
    from tests.f06.audit_coverage import ScenarioContext


def _number() -> str:
    return f"T-{new_id().hex[-12:]}"


def create_lead(ctx: ScenarioContext) -> UUID:
    body = LeadCreateIn.model_validate({"companyName": f"감사 시나리오 리드사 {new_id().hex}"})
    auth = authorization(ctx)
    result: UUID = ctx.uow().run(lambda s: leads.create_lead(s, auth, body).id)
    return result


def _command(ctx: ScenarioContext, lead_id: UUID, permission: str, fn: Callable[..., Any]) -> None:
    auth = authorization(ctx)
    ctx.uow().run(lambda s: fn(s, leads.load_for_command(s, auth, lead_id, permission)))


def _update(ctx: ScenarioContext) -> UUID:
    lead_id = create_lead(ctx)
    body = LeadPatchIn.model_validate({"contactName": "바뀐 담당자"})
    _command(ctx, lead_id, "lead.update", lambda s, lead: leads.update_lead(s, lead, body))
    return lead_id


def start_contact(ctx: ScenarioContext, lead_id: UUID) -> None:
    _command(ctx, lead_id, "lead.transition", leads.start_contact)


def qualify(ctx: ScenarioContext, lead_id: UUID) -> None:
    _command(ctx, lead_id, "lead.transition", leads.qualify)


def _reason_code(ctx: ScenarioContext) -> UUID:
    """부적격 사유 코드값(감사 틀의 기업은 기준 정보 시드가 없으므로 없으면 만든다)."""

    def fn(s: Any) -> UUID:
        code_id: UUID | None = s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == "DISQUALIFY_REASON", CodeValue.code == "NO_NEED")
        )
        if code_id is not None:
            return code_id
        code_set = s.scalar(select(CodeSet).where(CodeSet.code == "DISQUALIFY_REASON"))
        if code_set is None:
            code_set = CodeSet(code="DISQUALIFY_REASON", name="부적격 사유", is_system=True)
            s.add(code_set)
            s.flush()
        value = CodeValue(code_set_id=code_set.id, code="NO_NEED", label="필요 없음")
        s.add(value)
        s.flush()
        created: UUID = value.id
        return created

    result: UUID = ctx.uow().run(fn)
    return result


def disqualify(ctx: ScenarioContext, lead_id: UUID) -> None:
    body = LeadDisqualifyIn.model_validate({"reasonCode": str(_reason_code(ctx))})
    _command(ctx, lead_id, "lead.transition", lambda s, lead: leads.disqualify(s, lead, body))


def reopen(ctx: ScenarioContext, lead_id: UUID) -> None:
    body = LeadReopenIn.model_validate({"reason": "재검토"})
    _command(ctx, lead_id, "lead.reopen", lambda s, lead: leads.reopen(s, lead, body))


def contacting(ctx: ScenarioContext) -> UUID:
    lead_id = create_lead(ctx)
    start_contact(ctx, lead_id)
    return lead_id


def qualified(ctx: ScenarioContext) -> UUID:
    lead_id = contacting(ctx)
    qualify(ctx, lead_id)
    return lead_id


def disqualified(ctx: ScenarioContext) -> UUID:
    lead_id = create_lead(ctx)
    disqualify(ctx, lead_id)
    return lead_id


def _ensure_pipeline(ctx: ScenarioContext) -> None:
    """감사 틀의 기업은 기준 정보 시드가 없다 — 기회 생성에 필요한 기본 파이프라인·단계를 만든다."""
    from chz_crm.modules.sales.domain.pipeline_data import DEFAULT_PIPELINE_NAME, STAGES
    from chz_crm.modules.sales.infrastructure.models import Pipeline, PipelineStage

    def fn(s: Any) -> None:
        if s.scalar(select(Pipeline.id).where(Pipeline.is_default.is_(True))) is not None:
            return
        pipeline = Pipeline(name=DEFAULT_PIPELINE_NAME, is_default=True, is_active=True)
        s.add(pipeline)
        s.flush()
        for stage in STAGES:
            s.add(
                PipelineStage(
                    pipeline_id=pipeline.id,
                    stage_key=stage.stage_key,
                    label=stage.label,
                    sort_order=stage.sort_order,
                    category=stage.category,
                    allows_quote_send=stage.allows_quote_send,
                )
            )
        s.flush()

    ctx.uow().run(fn)


def convert(ctx: ScenarioContext, lead_id: UUID) -> None:
    _ensure_pipeline(ctx)
    auth = authorization(ctx)
    body = LeadConvertIn.model_validate(
        {
            "account": {"mode": "NEW", "name": f"감사 전환 고객 {new_id().hex}"},
            "contact": {"mode": "NEW", "name": "감사 전환 담당자"},
            "opportunity": {"name": "감사 전환 기회"},
        }
    )

    def fn(s: Any) -> None:
        prepared = lead_conversion.prepare(s, auth, lead_id, body)
        lead_conversion.convert(
            s,
            auth,
            prepared,
            body,
            now=ctx.uow().now,
            allocate_account_number=_number,
            allocate_opportunity_number=_number,
            hooks=build_hook_registry(),
        )

    ctx.uow().run(fn)


def transfer(ctx: ScenarioContext, lead_id: UUID) -> None:
    assert ctx.peer_user_id is not None
    peer = ctx.peer_user_id
    auth = authorization(ctx)
    ctx.uow().run(
        lambda s: leads.transfer(s, leads.load_for_transfer(s, auth, lead_id, peer), peer)
    )


def _after(prepare: Callable[[ScenarioContext], UUID], command: Callable[..., None]) -> Any:
    def run(ctx: ScenarioContext) -> UUID:
        lead_id = prepare(ctx)
        command(ctx, lead_id)
        return lead_id

    return run


#: (행위, 시나리오)
SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("lead.create", create_lead),
    ("lead.update", _update),
    ("lead.start_contact", contacting),
    ("lead.qualify", qualified),
    ("lead.disqualify", disqualified),
    ("lead.reopen", _after(disqualified, reopen)),
    ("lead.convert", _after(qualified, convert)),
    ("lead.transfer", _after(create_lead, transfer)),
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
    ("lead.start_contact", create_lead, start_contact, ("NEW", "CONTACTING")),
    ("lead.qualify", contacting, qualify, ("CONTACTING", "QUALIFIED")),
    ("lead.disqualify", create_lead, disqualify, ("NEW", "DISQUALIFIED")),
    ("lead.reopen", disqualified, reopen, ("DISQUALIFIED", "CONTACTING")),
    ("lead.convert", qualified, convert, ("QUALIFIED", "CONVERTED")),
]
