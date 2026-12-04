"""교차 권한 스위트의 고객·담당자 레코드 생성기 (V1-BE, 가상 데이터).

레코드는 업무 테이블에 소유자 컨텍스트로 직접 넣는다(스위트가 보는 것은 권한·범위이고, 생성 규칙은 tests/customer).
요약에 나가면 안 되는 필드(전화·직책)에 표식 문구를 넣어 SUMMARY 본문 검사가 잡게 한다.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from chz_crm.modules.customer.domain.normalization import normalize_name
from chz_crm.modules.customer.infrastructure.models import Account, Contact
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0
from tests.rbac.world import Record, World

ACCOUNT = "account"
CONTACT = "contact"
SECRET = "요약에 나가면 안 되는"
ACCOUNT_SEARCH = "가상 고객사"
CONTACT_SEARCH = "가상 담당자"


def insert_account(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    def add(s: Any) -> UUID:
        uid = new_id()
        name = f"RBAC {ACCOUNT_SEARCH} {uid.hex[-8:]}"
        obj = Account(
            account_number=f"RB-{uid.hex[-12:]}",
            name=name,
            name_normalized=normalize_name(name),
            phone=f"{SECRET} 전화",
            status=status,
            archived_at=T0 if status == "ARCHIVED" else None,
            owner_user_id=owner_user_id,
        )
        s.add(obj)
        s.flush()
        return obj.id

    account_id: UUID = world.run_as(
        TenantContext(company_id=company_id, user_id=owner_user_id), add
    )
    record = Record(ACCOUNT, account_id, company_id, owner_user_id, status)
    return record


def _host_account(world: World, company_id: UUID, owner_user_id: UUID) -> UUID:
    """담당자를 붙일 활성 고객(그 소유자의 것이 있으면 그것, 없으면 그 기업의 아무 활성 고객)."""
    active = [
        r for r in world.records_of(ACCOUNT) if r.company_id == company_id and r.status == "ACTIVE"
    ]
    own = [r for r in active if r.owner_user_id == owner_user_id]
    return (own or active)[0].id


def insert_contact(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    account_id = _host_account(world, company_id, owner_user_id)

    def add(s: Any) -> UUID:
        uid = new_id()
        obj = Contact(
            account_id=account_id,
            name=f"RBAC {CONTACT_SEARCH} {uid.hex[-8:]}",
            business_email=f"c-{uid.hex[-8:]}@rbac.test",
            email_normalized=f"c-{uid.hex[-8:]}@rbac.test",
            business_phone="02-000-0000",
            job_title=f"{SECRET} 직책",
            status=status,
            owner_user_id=owner_user_id,
        )
        s.add(obj)
        s.flush()
        return obj.id

    contact_id: UUID = world.run_as(
        TenantContext(company_id=company_id, user_id=owner_user_id), add
    )
    return Record(CONTACT, contact_id, company_id, owner_user_id, status)


def seed(world: World, owners: list[tuple[UUID, UUID]]) -> None:
    """(기업, 소유자)마다 고객 ACTIVE·ARCHIVED, 담당자 ACTIVE·INACTIVE."""
    world.makers[ACCOUNT] = insert_account
    world.makers[CONTACT] = insert_contact
    for company_id, owner in owners:
        for status in ("ACTIVE", "ARCHIVED"):
            world.records.append(insert_account(world, company_id, owner, status))
    for company_id, owner in owners:
        for status in ("ACTIVE", "INACTIVE"):
            world.records.append(insert_contact(world, company_id, owner, status))
