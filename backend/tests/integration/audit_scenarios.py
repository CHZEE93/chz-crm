"""V7 연동 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다.

수주 요청은 견적 시나리오의 실제 수락 경로로 만들고, 재개 전 상태(ACTION_REQUIRED)는 준비 단계에서 직접 둔다
(Worker 전달은 tests/integration/test_delivery.py).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.modules.integration.application import requests
from chz_crm.modules.integration.application.dto import IntegrationMappingsIn, IntegrationRetryIn
from chz_crm.modules.integration.infrastructure.models import ExternalRef, IntegrationRequest
from chz_crm.shared.model import new_id
from tests.quotation import audit_scenarios as quotation_audit

if TYPE_CHECKING:
    from tests.f06.audit_coverage import ScenarioContext


def _request(ctx: ScenarioContext, *, status: str = "ACTION_REQUIRED") -> UUID:
    revision_id = quotation_audit.accepted_revision(ctx)

    def fn(s: Any) -> UUID:
        row = s.scalars(
            select(IntegrationRequest).where(IntegrationRequest.source_revision_id == revision_id)
        ).one()
        row.status = status
        row.action_code = "UNMAPPED_CUSTOMER" if status == "ACTION_REQUIRED" else None
        s.flush()
        return row.id  # type: ignore[no-any-return]

    result: UUID = ctx.uow().run(fn)
    return result


def _retry(ctx: ScenarioContext, request_id: UUID) -> None:
    body = IntegrationRetryIn.model_validate({"reason": "감사 시나리오 재시도"})

    def fn(s: Any) -> None:
        row = s.get(IntegrationRequest, request_id)
        requests.retry(s, row, body, now=ctx.uow().now)

    ctx.uow().run(fn)


def _retry_scenario(ctx: ScenarioContext) -> UUID:
    request_id = _request(ctx)
    _retry(ctx, request_id)
    return request_id


def _mapping(ctx: ScenarioContext) -> UUID:
    request_id = _request(ctx)
    erp_id = f"ERP-C-{new_id().int % 10**8:08d}"
    body = IntegrationMappingsIn.model_validate({"customer": {"erpCustomerId": erp_id}})

    def fn(s: Any) -> UUID:
        row = s.get(IntegrationRequest, request_id)
        requests.update_mappings(s, row, body, now=ctx.uow().now, actor=ctx.tenant.user_id)
        return s.scalar(  # type: ignore[no-any-return]
            select(ExternalRef.id).where(ExternalRef.external_id == erp_id)
        )

    result: UUID = ctx.uow().run(fn)
    return result


SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("integration.retry", _retry_scenario),
    ("integration.mapping.update", _mapping),
]

#: 상태 전이 명령: (행위, 준비, 명령, (이전, 이후))
TRANSITIONS: list[
    tuple[str, Callable[[ScenarioContext], UUID], Callable[[ScenarioContext, UUID], Any], Any]
] = [
    ("integration.retry", _request, _retry, ("ACTION_REQUIRED", "PENDING")),
]
