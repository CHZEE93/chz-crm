"""교차 권한 스위트의 견적 레코드 생성기 (V6-BE C-08·C-09, 가상 데이터).

레코드마다 소유자의 새 진행 중 기회를 만들고(기회당 계보 1개) 그 위에 계보 + 개정 1 + 행 1개를 업무 테이블에 직접
넣는다(생성 규칙은 tests/quotation). 상태는 개정 1의 저장 상태 — 공용 레코드는 `DRAFT`·`WITHDRAWN`, 전이 성공 확인용
새 레코드는 그 행위의 출발 상태(`PENDING_APPROVAL`·`APPROVED`·`SENT`). 범위 안 전이가 성공하도록:
- 행은 활성 품목 1개(수량 1 × 1000, 세율 10% → 1000 + 100), 저장 금액 = 재계산값(제출 검증 통과).
- 제출자는 시스템 사용자(승인자 본인 ≠ 제출자 — 자기 결정 금지), 승인자는 소유자.
- `APPROVED`·`SENT`의 기회는 제안 단계(발송 허용).
견적은 요약 수준이 없다 — 견적 소유자 = 기회 소유자.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from chz_crm.modules.quotation.infrastructure.models import (
    Quotation,
    QuotationLine,
    QuotationRevision,
)
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0
from tests.rbac import opportunity_records
from tests.rbac.world import Record, World

QUOTATION = "quotation"
QUOTATION_SEARCH = "RB-Q-"
#: 생성 요청의 유효일(시계 T0 기준 미래)
VALID_UNTIL = (T0 + timedelta(days=30)).date()
_SUBMITTED = ("PENDING_APPROVAL", "APPROVED", "SENT")
_DECIDED = ("APPROVED", "SENT")
#: 수락(C-10) 요청의 고객 담당자(SENT 레코드의 고객에 만든다)·실제 수락 시각(발송 T0-1h 이상, 현재 T0 이하)
ACCEPT_CONTACT_NAME = "RBAC 수락 담당자"
PRODUCT_CODE = "RB-P-QUOTE"
ACCEPTED_AT = (T0 - timedelta(minutes=30)).isoformat()


def insert_quotation(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    opportunity = opportunity_records.insert_opportunity(world, company_id, owner_user_id, "OPEN")
    tenant = TenantContext(company_id=company_id, user_id=owner_user_id)

    def add(s: Any) -> UUID:
        from sqlalchemy import select

        from chz_crm.modules.catalog.infrastructure.models import Product
        from chz_crm.modules.customer.infrastructure.models import Contact
        from chz_crm.modules.iam.infrastructure.reference_models import UnitOfMeasure
        from chz_crm.modules.sales.infrastructure.models import PipelineStage
        from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity

        opp = s.get(Opportunity, opportunity.id)
        if status in _DECIDED:
            opp.stage_id = s.scalar(
                select(PipelineStage.id).where(PipelineStage.stage_key == "PROPOSAL")
            )
        uom = s.scalars(select(UnitOfMeasure).order_by(UnitOfMeasure.id).limit(1)).one()
        # 기업당 품목 1개를 같이 쓴다(공용 목록이 한 페이지를 넘지 않게)
        product = s.scalars(select(Product).where(Product.code == PRODUCT_CODE)).one_or_none()
        if product is None:
            product = Product(
                code=PRODUCT_CODE,
                name="RBAC 견적 품목",
                type="GOODS",
                uom_id=uom.id,
                base_price=Decimal("1000"),
            )
            s.add(product)
            s.flush()
        valid_until: date = VALID_UNTIL
        q = Quotation(
            quote_number=f"{QUOTATION_SEARCH}{new_id().hex[-12:]}",
            opportunity_id=opp.id,
            account_id=opp.account_id,
            latest_revision_no=1,
            latest_status=status,
            latest_expires_at=T0 + timedelta(days=31),
            latest_subtotal=Decimal("1000"),
            latest_grand_total=Decimal("1100"),
            owner_user_id=owner_user_id,
        )
        s.add(q)
        s.flush()
        rev = QuotationRevision(
            quotation_id=q.id,
            revision_no=1,
            status=status,
            currency="KRW",
            valid_until=valid_until,
            expires_at=T0 + timedelta(days=31),
            subtotal=Decimal("1000"),
            tax_total=Decimal("100"),
            grand_total=Decimal("1100"),
            rounding_mode="HALF_UP",
            tax_calc_mode="LINE",
        )
        if status in _SUBMITTED:
            rev.submitted_by = world.system_user_id
            rev.submitted_at = T0 - timedelta(days=2)
        if status in _DECIDED:
            rev.decided_by = owner_user_id
            rev.decided_at = T0 - timedelta(days=1)
        if status == "SENT":
            rev.sent_at = T0 - timedelta(hours=1)
            rev.sent_recorded_by = owner_user_id
            exists = s.scalar(
                select(Contact.id).where(
                    Contact.account_id == opp.account_id, Contact.name == ACCEPT_CONTACT_NAME
                )
            )
            if exists is None:
                s.add(
                    Contact(
                        account_id=opp.account_id,
                        name=ACCEPT_CONTACT_NAME,
                        status="ACTIVE",
                        owner_user_id=owner_user_id,
                    )
                )
        s.add(rev)
        s.flush()
        s.add(
            QuotationLine(
                revision_id=rev.id,
                line_no=1,
                product_id=product.id,
                product_code=product.code,
                product_name=product.name,
                uom_code=uom.code,
                quantity=Decimal("1"),
                unit_price=Decimal("1000"),
                discount_rate=Decimal("0"),
                line_net=Decimal("1000"),
                tax_rate=Decimal("10"),
                line_tax=Decimal("100"),
            )
        )
        s.flush()
        return q.id  # type: ignore[no-any-return]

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


def acceptance_contact(world: World, member: Any, record: Record | None) -> UUID:
    """그 견적 고객의 활성 담당자 id. 보이지 않으면(다른 기업·범위 밖) 임의 id — 403·404가 먼저다."""
    if record is None:
        return new_id()
    tenant = TenantContext(company_id=member.company_id, user_id=member.user_id)

    def find(s: Any) -> UUID | None:
        from sqlalchemy import select

        from chz_crm.modules.customer.infrastructure.models import Contact

        account_id = s.scalar(select(Quotation.account_id).where(Quotation.id == record.id))
        if account_id is None:
            return None
        found: UUID | None = s.scalar(
            select(Contact.id)
            .where(Contact.account_id == account_id, Contact.name == ACCEPT_CONTACT_NAME)
            .limit(1)
        )
        return found

    return world.run_as(tenant, find) or new_id()
