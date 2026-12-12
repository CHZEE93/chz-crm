"""교차 권한 스위트의 시스템 관리 레코드 생성기 (V9-BE, 가상 데이터).

- `admin_user`: 사용자(+membership). 상태 `ACTIVE`·`INACTIVE`(비활성은 재활성화 확인용).
- `admin_code_set`: 시스템이 아닌 가상 코드 그룹(코드값 추가·목록의 대상).
- `admin_code_value`: 위 그룹의 코드값(삭제 가능). 값 id → 그룹 id는 `VALUE_SET`(경로 `{code_set_id}` 채우기).
- 공용 레코드의 소유자는 관리 권한이 없는 사용자(연동 운영자)다 — 관리자 호출이 공용 레코드를 바꾸지 않게 한다.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.modules.iam.application import admin_users
from chz_crm.modules.iam.domain.rbac import RoleCode
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0
from tests.rbac.world import Record, World

ADMIN_USER = "admin_user"
ADMIN_CODE_SET = "admin_code_set"
ADMIN_CODE_VALUE = "admin_code_value"
TEST_SET_CODE = "RBAC_TEST_SET"

#: 코드값 id → 코드 그룹 id (경로 채우기용)
VALUE_SET: dict[UUID, UUID] = {}


def insert_user(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    def add(s: Any) -> UUID:
        uid = new_id()
        row = admin_users.create_user(
            s,
            company_id=company_id,
            now=T0,
            email=f"admin-rec-{uid.hex[-12:]}@rbac.test",
            display_name=f"가상 사용자 {status}",
            password="rbac-initial-pw-000",
            roles=[RoleCode.SALES_REP],
        )
        if status == "INACTIVE":
            admin_users.deactivate(s, row, actor_user_id=owner_user_id, now=T0)
        return row.user.id

    user_id: UUID = world.run_as(TenantContext(company_id=company_id, user_id=owner_user_id), add)
    return Record(ADMIN_USER, user_id, company_id, owner_user_id, status)


def _ensure_set(s: Any, company_id: UUID, user_id: UUID) -> UUID:
    existing = s.scalar(select(CodeSet.id).where(CodeSet.code == TEST_SET_CODE))
    if existing is not None:
        return existing  # type: ignore[no-any-return]
    obj = CodeSet(code=TEST_SET_CODE, name="RBAC 가상 코드 그룹", is_system=False)
    s.add(obj)
    s.flush()
    return obj.id  # type: ignore[no-any-return]


def insert_code_set(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    set_id: UUID = world.run_as(
        TenantContext(company_id=company_id, user_id=owner_user_id),
        lambda s: _ensure_set(s, company_id, owner_user_id),
    )
    return Record(ADMIN_CODE_SET, set_id, company_id, owner_user_id, status)


def insert_code_value(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    def add(s: Any) -> tuple[UUID, UUID]:
        set_id = _ensure_set(s, company_id, owner_user_id)
        uid = new_id()
        value = CodeValue(
            code_set_id=set_id,
            code=f"V_{uid.hex[-12:].upper()}",
            label=f"가상 코드 {status}",
            sort_order=10,
            is_active=status == "ACTIVE",
        )
        s.add(value)
        s.flush()
        return set_id, value.id

    set_id, value_id = world.run_as(
        TenantContext(company_id=company_id, user_id=owner_user_id), add
    )
    VALUE_SET[value_id] = set_id
    return Record(ADMIN_CODE_VALUE, value_id, company_id, owner_user_id, status)


def seed(world: World, owners: list[tuple[UUID, UUID]]) -> None:
    """(기업, 소유자)마다 사용자 활성·비활성, 코드 그룹 1개, 코드값 활성·비활성."""
    world.makers[ADMIN_USER] = insert_user
    world.makers[ADMIN_CODE_SET] = insert_code_set
    world.makers[ADMIN_CODE_VALUE] = insert_code_value
    for company_id, owner in owners:
        for status in ("ACTIVE", "INACTIVE"):
            world.records.append(insert_user(world, company_id, owner, status))
            world.records.append(insert_code_value(world, company_id, owner, status))
        world.records.append(insert_code_set(world, company_id, owner, "ACTIVE"))
