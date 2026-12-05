"""교차 권한 스위트의 Lead 레코드 생성기 (V2-BE, 가상 데이터).

레코드는 업무 테이블에 소유자 컨텍스트로 직접 넣는다(상태 규칙은 tests/lead). 범위 안 성공 확인은 행위마다
`Endpoint.record_status`(그 행위를 할 수 있는 상태)로 새 레코드를 만든다.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.sales.infrastructure.lead_models import Lead
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.lead import opportunity_double
from tests.rbac.world import Record, World

LEAD = "lead"
LEAD_SEARCH = "가상 리드사"


def _reason_code(s: Any) -> UUID:
    code_id: UUID = s.scalar(
        select(CodeValue.id)
        .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
        .where(CodeSet.code == "DISQUALIFY_REASON", CodeValue.code == "NO_NEED")
    )
    return code_id


def insert_lead(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    def add(s: Any) -> UUID:
        uid = new_id()
        obj = Lead(
            company_name=f"RBAC {LEAD_SEARCH} {uid.hex[-8:]}",
            contact_name="RBAC 가상 리드 담당자",
            email=f"l-{uid.hex[-8:]}@rbac.test",
            status=status,
            disqualify_reason_code=_reason_code(s) if status == "DISQUALIFIED" else None,
            owner_user_id=owner_user_id,
        )
        s.add(obj)
        s.flush()
        return obj.id

    lead_id: UUID = world.run_as(TenantContext(company_id=company_id, user_id=owner_user_id), add)
    return Record(LEAD, lead_id, company_id, owner_user_id, status)


def seed(world: World, owners: list[tuple[UUID, UUID]]) -> None:
    """(기업, 소유자)마다 Lead NEW·DISQUALIFIED."""
    opportunity_double.install()
    world.makers[LEAD] = insert_lead
    for company_id, owner in owners:
        for status in ("NEW", "DISQUALIFIED"):
            world.records.append(insert_lead(world, company_id, owner, status))
