"""V6 견적 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다.

행위자는 시나리오 기업의 구성원(ADMIN + SALES_MANAGER — `quotation.create` COMPANY). 기회는 영업기회 시나리오의
생성 경로, 상품은 카탈로그 서비스로 만든다. 새 개정의 원본 상태(WITHDRAWN)는 다음 단위(C-09) 전이 대신 직접 바꾼다.
"""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from chz_crm.modules.catalog.application import product_service
from chz_crm.modules.iam.infrastructure.reference_models import UnitOfMeasure
from chz_crm.modules.quotation.application import quotations
from chz_crm.modules.quotation.application.dto import (
    QuotationCreateIn,
    QuotationRevisionPatchIn,
    ReviseIn,
)
from chz_crm.modules.quotation.infrastructure.models import Quotation, QuotationRevision
from chz_crm.shared.model import new_id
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


SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("quotation.create", create),
    ("quotation.revision_update", _revision_update),
    ("quotation.revise", _revise),
]
