"""교차 권한 스위트의 견적 레코드 생성기 (V6-BE C-08, 가상 데이터).

레코드마다 소유자의 새 진행 중 기회를 만들고(기회당 계보 1개) 그 위에 계보 + 개정 1을 업무 테이블에 직접 넣는다
(생성 규칙은 tests/quotation). 상태는 개정 1의 저장 상태 `DRAFT`·`WITHDRAWN`(새 개정 대상). 견적은 요약 수준이 없다 —
견적 소유자 = 기회 소유자.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from chz_crm.modules.quotation.infrastructure.models import Quotation, QuotationRevision
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0
from tests.rbac import opportunity_records
from tests.rbac.world import Record, World

QUOTATION = "quotation"
QUOTATION_SEARCH = "RB-Q-"
#: 생성 요청의 유효일(시계 T0 기준 미래)
VALID_UNTIL = (T0 + timedelta(days=30)).date()


def insert_quotation(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    opportunity = opportunity_records.insert_opportunity(world, company_id, owner_user_id, "OPEN")
    tenant = TenantContext(company_id=company_id, user_id=owner_user_id)

    def add(s: Any) -> UUID:
        from sqlalchemy import select

        from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity

        account_id = s.scalar(
            select(Opportunity.account_id).where(Opportunity.id == opportunity.id)
        )
        valid_until: date = VALID_UNTIL
        q = Quotation(
            quote_number=f"{QUOTATION_SEARCH}{new_id().hex[-12:]}",
            opportunity_id=opportunity.id,
            account_id=account_id,
            latest_revision_no=1,
            latest_status=status,
            latest_expires_at=T0 + timedelta(days=31),
            latest_subtotal=Decimal("0"),
            latest_grand_total=Decimal("0"),
            owner_user_id=owner_user_id,
        )
        s.add(q)
        s.flush()
        s.add(
            QuotationRevision(
                quotation_id=q.id,
                revision_no=1,
                status=status,
                currency="KRW",
                valid_until=valid_until,
                expires_at=T0 + timedelta(days=31),
                subtotal=Decimal("0"),
                tax_total=Decimal("0"),
                grand_total=Decimal("0"),
                rounding_mode="HALF_UP",
                tax_calc_mode="LINE",
            )
        )
        s.flush()
        return q.id

    quotation_id: UUID = world.run_as(tenant, add)
    return Record(QUOTATION, quotation_id, company_id, owner_user_id, status)


def new_open_opportunity(world: World, company_id: UUID, owner_user_id: UUID) -> UUID:
    """견적 생성 요청용: 계보가 없는 새 진행 중 기회."""
    return opportunity_records.insert_opportunity(world, company_id, owner_user_id, "OPEN").id


def seed(world: World, owners: list[tuple[UUID, UUID]]) -> None:
    """(기업, 소유자)마다 견적 DRAFT·WITHDRAWN. 고객 레코드(customer_records.seed) 뒤에 부른다."""
    world.makers[QUOTATION] = insert_quotation
    for company_id, owner in owners:
        for status in ("DRAFT", "WITHDRAWN"):
            world.records.append(insert_quotation(world, company_id, owner, status))
