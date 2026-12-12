"""감사 대상 행위의 기록 검증 틀 (backend-risk-review §10.3 F-06 인수 조건 5, ADR-010 "대상 액션별 테스트").

규칙: **행위 목록(`chz_crm.shared.audit.AUDIT_ACTIONS`)의 행위마다 이 파일의 `BUSINESS_SCENARIOS`에 시나리오가
하나씩 있어야 한다.** 시나리오는 실제 업무 경로(application 서비스·API)로 그 행위를 실행하고 대상 엔터티 ID를
돌려준다. 틀은 그 엔터티에 그 행위의 감사 행이 기록됐는지 확인한다(`tests/f06/test_audit_coverage.py`).

- 목록에 행위를 추가하고 시나리오를 빠뜨리면 → `test_every_declared_action_has_a_scenario` 실패
- 시나리오가 있지만 업무 경로가 감사를 빠뜨리면 → `test_declared_action_is_recorded[<행위>]` 실패
- 목록에 없는 행위로 기록하면 → `UnknownAuditAction`(헬퍼)

PHASE 3 예시::

    def _quotation_submit(ctx: ScenarioContext) -> UUID:
        qid = make_draft_quotation(ctx)                       # 준비
        ctx.uow().run(lambda s: quotation_service.submit(s, qid, ...))
        return qid

    BUSINESS_SCENARIOS = scenarios(AuditScenario("quotation.submit", _quotation_submit), ...)
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import select

from chz_crm.shared.audit import AuditCatalog, AuditLog
from chz_crm.shared.tenancy import TenantContext
from chz_crm.shared.uow import UnitOfWork
from tests.activity import audit_scenarios as activity_audit
from tests.admin import audit_scenarios as admin_audit
from tests.customer import audit_scenarios as customer_audit
from tests.integration import audit_scenarios as integration_audit
from tests.lead import audit_scenarios as lead_audit
from tests.quotation import audit_scenarios as quotation_audit
from tests.sales import audit_scenarios as sales_audit


@dataclass(frozen=True)
class ScenarioContext:
    """시나리오 실행 환경: 기업 컨텍스트 하나와 그 기업의 Unit of Work(crm_app)."""

    tenant: TenantContext
    make_uow: Callable[[TenantContext | None], UnitOfWork]
    #: 같은 기업의 다른 활성 구성원(이관 시나리오의 새 소유자)
    peer_user_id: UUID | None = None

    def uow(self) -> UnitOfWork:
        return self.make_uow(self.tenant)


@dataclass(frozen=True)
class AuditScenario:
    #: 감사 행위 이름 (목록의 이름과 같아야 한다)
    action: str
    #: 업무 경로로 행위를 실행하고, 감사 대상 엔터티 ID를 돌려준다
    run: Callable[[ScenarioContext], UUID]


def scenarios(*items: AuditScenario) -> dict[str, AuditScenario]:
    out: dict[str, AuditScenario] = {}
    for item in items:
        if item.action in out:
            raise ValueError(f"시나리오 중복: {item.action}")
        out[item.action] = item
    return out


#: 업무 행위 시나리오 (PHASE 3가 행위를 목록에 추가할 때 함께 추가한다).
#: V1 고객·담당자: tests/customer/audit_scenarios.py
BUSINESS_SCENARIOS: dict[str, AuditScenario] = scenarios(
    *(AuditScenario(action, run) for action, run in customer_audit.SCENARIOS),
    *(AuditScenario(action, run) for action, run in lead_audit.SCENARIOS),
    *(AuditScenario(action, run) for action, run in sales_audit.SCENARIOS),
    *(AuditScenario(action, run) for action, run in activity_audit.SCENARIOS),
    *(AuditScenario(action, run) for action, run in quotation_audit.SCENARIOS),
    *(AuditScenario(action, run) for action, run in integration_audit.SCENARIOS),
    *(AuditScenario(action, run) for action, run in admin_audit.SCENARIOS),
)


def missing_scenarios(catalog: AuditCatalog, registered: Mapping[str, AuditScenario]) -> list[str]:
    """목록에는 있는데 시나리오가 없는 행위."""
    return sorted(catalog.names - registered.keys())


def orphan_scenarios(catalog: AuditCatalog, registered: Mapping[str, AuditScenario]) -> list[str]:
    """시나리오는 있는데 목록에 없는 행위(이름 오타·삭제된 행위)."""
    return sorted(registered.keys() - catalog.names)


def recorded_actions(ctx: ScenarioContext, entity_id: UUID) -> list[str]:
    def fn(s):  # type: ignore[no-untyped-def]
        q = select(AuditLog.action).where(AuditLog.entity_id == entity_id)
        return list(s.scalars(q.order_by(AuditLog.occurred_at, AuditLog.id)))

    actions: list[str] = ctx.uow().run(fn)
    return actions


def verify_recorded(scenario: AuditScenario, ctx: ScenarioContext, catalog: AuditCatalog) -> None:
    """시나리오를 실행하고, 대상 엔터티에 그 행위의 감사 행이 (그 기업 컨텍스트로) 남았는지 확인한다."""
    declared = catalog.get(scenario.action)
    entity_id = scenario.run(ctx)
    actions = recorded_actions(ctx, entity_id)
    if declared.name not in actions:
        raise AssertionError(
            f"감사 누락: 행위 {declared.name}을(를) 실행했지만 {declared.entity_type}({entity_id})의 "
            f"감사 기록에 없다. 기록된 행위: {actions}"
        )


def run_all(
    catalog: AuditCatalog, registered: Mapping[str, AuditScenario], ctx: ScenarioContext
) -> Iterable[str]:
    """목록 전체를 검증하고 통과한 행위 이름을 돌려준다(누락 시나리오가 있으면 AssertionError)."""
    missing = missing_scenarios(catalog, registered)
    if missing:
        raise AssertionError(f"시나리오가 없는 감사 행위: {missing}")
    for action in sorted(catalog.names):
        verify_recorded(registered[action], ctx, catalog)
    return sorted(catalog.names)


# ------------------------------------------------------------------ 상태 전이 명령 (Architect 권고 9)
#
# 상태 전이 명령(제출·승인·수락·Lost·보관 등)은 "등록된 행위로, 상태 필드의 [이전, 이후]를 담아" 감사를 남겨야 한다.
# PHASE 3 모듈은 전이 명령마다 `TRANSITION_CASES`에 `TransitionCase`를 하나 등록한다:
#
#     TRANSITION_CASES = transitions(
#         TransitionCase("quotation.submit", prepare=_draft_quotation, command=_submit,
#                        expected=("DRAFT", "PENDING_APPROVAL")),
#     )
#
# `test_transition_command_records_registered_action[<행위>]`가 명령을 실행하고 감사 행을 확인한다.


@dataclass(frozen=True)
class TransitionCase:
    #: 감사 행위 이름 (목록에 있어야 한다)
    action: str
    #: 전이 전 상태의 대상 엔터티를 만들고 ID를 돌려준다(준비 단계는 감사가 없어도 된다)
    prepare: Callable[[ScenarioContext], UUID]
    #: 전이 명령을 업무 경로(application 서비스·API)로 실행한다
    command: Callable[[ScenarioContext, UUID], object]
    #: (이전 상태, 이후 상태)
    expected: tuple[str, str]
    #: 상태 필드 이름
    state_field: str = "status"


def transitions(*items: TransitionCase) -> dict[str, TransitionCase]:
    out: dict[str, TransitionCase] = {}
    for item in items:
        if item.action in out:
            raise ValueError(f"전이 사례 중복: {item.action}")
        out[item.action] = item
    return out


#: 업무 상태 전이 명령 (PHASE 3가 등록한다). V1: 고객 보관·재활성화.
TRANSITION_CASES: dict[str, TransitionCase] = transitions(
    *(
        TransitionCase(action, prepare=prepare, command=command, expected=expected)
        for action, prepare, command, expected in (
            *customer_audit.TRANSITIONS,
            *sales_audit.TRANSITIONS,
            *lead_audit.TRANSITIONS,
            *activity_audit.TRANSITIONS,
            *integration_audit.TRANSITIONS,
        )
    ),
)


def recorded_changes(ctx: ScenarioContext, entity_id: UUID) -> list[tuple[str, dict[str, object]]]:
    def fn(s):  # type: ignore[no-untyped-def]
        q = select(AuditLog).where(AuditLog.entity_id == entity_id)
        return [
            (r.action, dict(r.changes))
            for r in s.scalars(q.order_by(AuditLog.occurred_at, AuditLog.id))
        ]

    rows: list[tuple[str, dict[str, object]]] = ctx.uow().run(fn)
    return rows


def verify_transition(case: TransitionCase, ctx: ScenarioContext, catalog: AuditCatalog) -> None:
    """전이 명령이 등록된 행위로 감사를 남기고, 상태 필드의 [이전, 이후]가 기대와 같은지 확인한다."""
    declared = catalog.get(case.action)
    entity_id = case.prepare(ctx)
    before = len(recorded_changes(ctx, entity_id))
    case.command(ctx, entity_id)
    new_rows = recorded_changes(ctx, entity_id)[before:]
    matching = [changes for action, changes in new_rows if action == declared.name]
    if not matching:
        raise AssertionError(
            f"감사 누락: 전이 명령 {declared.name}이(가) 그 행위로 감사를 남기지 않았다. "
            f"새로 기록된 행위: {[a for a, _ in new_rows]}"
        )
    expected = list(case.expected)
    if not any(c.get(case.state_field) == expected for c in matching):
        raise AssertionError(
            f"전이 감사의 {case.state_field} 변경이 기대 {expected}와 다르다: {matching}"
        )


# ------------------------------------------------------------------ V5 카탈로그 (실제 업무 경로 = application 서비스)


def _catalog_product(ctx: ScenarioContext, *, code: str) -> UUID:
    """판매 단위를 준비하고 `create_product`로 상품을 만든다(`product.create` 감사가 함께 남는다)."""
    from decimal import Decimal

    from chz_crm.modules.catalog.application import product_service
    from chz_crm.modules.iam.infrastructure.reference_models import UnitOfMeasure

    def fn(s):  # type: ignore[no-untyped-def]
        uom = UnitOfMeasure(code=f"U-{code}", name="시나리오 단위", decimal_places=0)
        s.add(uom)
        s.flush()
        return product_service.create_product(
            s,
            product_service.ProductInput(
                code=code,
                name="시나리오 상품",
                type="GOODS",
                uom_id=uom.id,
                base_price=Decimal("1000"),
            ),
        ).id

    result: UUID = ctx.uow().run(fn)
    return result


def _catalog_update(ctx: ScenarioContext) -> UUID:
    from decimal import Decimal

    from chz_crm.modules.catalog.application import product_service

    product_id = _catalog_product(ctx, code=f"AU-{_next()}")

    def fn(s):  # type: ignore[no-untyped-def]
        product = product_service.get_product(s, product_id)
        product_service.update_product(s, product, {"base_price": Decimal("2000")})

    ctx.uow().run(fn)
    return product_id


def _catalog_set_active(ctx: ScenarioContext, product_id: UUID, *, active: bool) -> None:
    from chz_crm.modules.catalog.application import product_service

    def fn(s):  # type: ignore[no-untyped-def]
        product = product_service.get_product(s, product_id)
        product_service.set_active(s, product, active=active)

    ctx.uow().run(fn)


def _catalog_deactivate(ctx: ScenarioContext) -> UUID:
    product_id = _catalog_product(ctx, code=f"AD-{_next()}")
    _catalog_set_active(ctx, product_id, active=False)
    return product_id


def _catalog_activate(ctx: ScenarioContext) -> UUID:
    product_id = _catalog_product(ctx, code=f"AA-{_next()}")
    _catalog_set_active(ctx, product_id, active=False)
    _catalog_set_active(ctx, product_id, active=True)
    return product_id


_counter = iter(range(1, 10**9))


def _next() -> int:
    return next(_counter)


BUSINESS_SCENARIOS.update(
    scenarios(
        AuditScenario("product.create", lambda ctx: _catalog_product(ctx, code=f"AC-{_next()}")),
        AuditScenario("product.update", _catalog_update),
        AuditScenario("product.deactivate", _catalog_deactivate),
        AuditScenario("product.activate", _catalog_activate),
    )
)

TRANSITION_CASES.update(
    transitions(
        TransitionCase(
            "product.deactivate",
            prepare=lambda ctx: _catalog_product(ctx, code=f"TD-{_next()}"),
            command=lambda ctx, pid: _catalog_set_active(ctx, pid, active=False),
            expected=(True, False),  # type: ignore[arg-type]
            state_field="is_active",
        ),
        TransitionCase(
            "product.activate",
            prepare=lambda ctx: _deactivated(ctx),
            command=lambda ctx, pid: _catalog_set_active(ctx, pid, active=True),
            expected=(False, True),  # type: ignore[arg-type]
            state_field="is_active",
        ),
    )
)


def _deactivated(ctx: ScenarioContext) -> UUID:
    product_id = _catalog_product(ctx, code=f"TA-{_next()}")
    _catalog_set_active(ctx, product_id, active=False)
    return product_id
