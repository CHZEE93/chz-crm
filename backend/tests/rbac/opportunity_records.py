"""교차 권한 스위트의 영업기회 레코드 생성기 (V3-BE, 가상 데이터).

레코드는 업무 테이블에 소유자 컨텍스트로 직접 넣는다(생성 규칙은 tests/sales). 상태는 `OPEN`·`LOST`.
영업기회는 요약 수준이 없다(볼 수 있으면 FULL) — 스위트가 그 기대값을 권한표에서 계산한다.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.modules.customer.infrastructure.models import Account
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.sales.infrastructure.models import PipelineStage
from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0
from tests.rbac.world import Record, World

OPPORTUNITY = "opportunity"
OPPORTUNITY_SEARCH = "가상 기회"


def stage_id(world: World, company_id: UUID, owner_user_id: UUID, stage_key: str) -> UUID:
    def fn(s: Any) -> UUID:
        return s.scalar(select(PipelineStage.id).where(PipelineStage.stage_key == stage_key))

    result: UUID = world.run_as(TenantContext(company_id=company_id, user_id=owner_user_id), fn)
    return result


def loss_reason_id(world: World, company_id: UUID, user_id: UUID, code: str = "PRICE") -> UUID:
    def fn(s: Any) -> UUID:
        return s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == "LOSS_REASON", CodeValue.code == code)
        )

    result: UUID = world.run_as(TenantContext(company_id=company_id, user_id=user_id), fn)
    return result


def insert_opportunity(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    tenant = TenantContext(company_id=company_id, user_id=owner_user_id)

    def add(s: Any) -> UUID:
        account_id = s.scalar(
            select(Account.id).where(Account.status == "ACTIVE").order_by(Account.id).limit(1)
        )
        stages = {st.stage_key: st for st in s.scalars(select(PipelineStage)).all()}
        qualification = stages["QUALIFICATION"]
        uid = new_id()
        obj = Opportunity(
            opportunity_number=f"RB-O-{uid.hex[-12:]}",
            name=f"RBAC {OPPORTUNITY_SEARCH} {uid.hex[-8:]}",
            account_id=account_id,
            pipeline_id=qualification.pipeline_id,
            stage_id=qualification.id,
            status="OPEN",
            owner_user_id=owner_user_id,
        )
        if status == "LOST":
            reason = s.scalar(
                select(CodeValue.id)
                .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
                .where(CodeSet.code == "LOSS_REASON", CodeValue.code == "PRICE")
            )
            obj.stage_id = stages["LOST"].id
            obj.status = "LOST"
            obj.last_open_stage_id = qualification.id
            obj.closed_at = T0
            obj.closed_owner_user_id = owner_user_id
            obj.loss_reason_code = reason
        s.add(obj)
        s.flush()
        return obj.id

    opportunity_id: UUID = world.run_as(tenant, add)
    return Record(OPPORTUNITY, opportunity_id, company_id, owner_user_id, status)


def seed(world: World, owners: list[tuple[UUID, UUID]]) -> None:
    """(기업, 소유자)마다 기회 OPEN·LOST. 고객 레코드(customer_records.seed) 뒤에 부른다."""
    world.makers[OPPORTUNITY] = insert_opportunity
    for company_id, owner in owners:
        for status in ("OPEN", "LOST"):
            world.records.append(insert_opportunity(world, company_id, owner, status))
