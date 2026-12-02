"""교차 권한 스위트의 세계: 2개 기업 × 역할별 사용자(로그인된 클라이언트) × 소유자별 레코드 (가상 데이터).

- 기업은 기업 생성 시드 함수(`provision_company`)로 만든다 — 역할 4종·권한표가 함께 시드된다(F-05 `ROLE_SEEDERS`).
- 기업마다 사용자 5명: 운영 관리자·영업 관리자·영업 담당자 2명(다른 소유자 확인용)·연동 운영자.
  역할은 `iam.assign_roles`(런타임 역할 crm_app, 업무 트랜잭션)로 붙이고, 각자 실제 로그인한 클라이언트를 갖는다.
- 기대값은 권한표(`iam.ROLE_GRANTS`)와 레코드 소유·상태로 **스코프 함수와 따로** 계산한다(`expected_level`).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from fastapi import FastAPI
from fastapi.testclient import TestClient

from chz_crm.modules.iam import public as iam
from chz_crm.shared.db import Database
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0

SAME_ORIGIN = {"Origin": "https://testserver"}
COMPANY_KEYS = ("A", "B")
#: 기업마다 만드는 사용자: (키, 역할)
MEMBER_ROLES: tuple[tuple[str, iam.RoleCode], ...] = (
    ("admin", iam.RoleCode.ADMIN),
    ("manager", iam.RoleCode.SALES_MANAGER),
    ("rep", iam.RoleCode.SALES_REP),
    ("rep2", iam.RoleCode.SALES_REP),
    ("integration", iam.RoleCode.INTEGRATION_OPERATOR),
)
#: 레코드 소유자로 쓰는 사용자 키
OWNER_KEYS = ("rep", "rep2", "manager")


@dataclass
class Member:
    company_key: str
    key: str
    company_id: UUID
    user_id: UUID
    email: str
    roles: tuple[iam.RoleCode, ...]
    client: TestClient
    csrf: str

    @property
    def label(self) -> str:
        return f"{self.company_key}.{self.key}"

    @property
    def tenant(self) -> TenantContext:
        return TenantContext(company_id=self.company_id, user_id=self.user_id)

    def grants(self, permission: str) -> tuple[iam.Grant, ...]:
        return tuple(g for g in iam.grants_of_roles(self.roles) if g.permission == permission)

    def has(self, permission: str) -> bool:
        return bool(self.grants(permission))


@dataclass(frozen=True)
class Record:
    """리소스 하나의 레코드(기대값 계산용 사실)."""

    resource: str
    id: UUID
    company_id: UUID
    owner_user_id: UUID
    status: str


@dataclass
class World:
    app: FastAPI
    database: Database
    system_user_id: UUID
    companies: dict[str, UUID]
    members: list[Member]
    records: list[Record] = field(default_factory=list)
    #: 리소스 이름 → (world, company_id, owner_user_id, status) → Record
    makers: dict[str, Callable[[World, UUID, UUID, str], Record]] = field(default_factory=dict)

    def member(self, company_key: str, key: str) -> Member:
        return next(m for m in self.members if (m.company_key, m.key) == (company_key, key))

    def anonymous(self) -> TestClient:
        return TestClient(
            self.app,
            base_url="https://testserver",
            headers=SAME_ORIGIN,
            raise_server_exceptions=False,
        )

    def make(self, resource: str, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
        """새 레코드(바꾸는 테스트용 — 공용 레코드는 바꾸지 않는다)."""
        return self.makers[resource](self, company_id, owner_user_id, status)

    def records_of(self, resource: str) -> list[Record]:
        return [r for r in self.records if r.resource == resource]

    def run_as(self, tenant: TenantContext, fn: Callable[[Any], Any]) -> Any:
        return self.database.unit_of_work(now=T0, tenant=tenant).run(fn)


def expected_level(
    member: Member, permission: str, record: Record, *, summary_eligible: Callable[[Record], bool]
) -> iam.AccessLevel:
    """권한표 + 소유·상태로 계산한 기대 접근 수준 (스코프 함수와 독립된 계산)."""
    if record.company_id != member.company_id:
        return iam.AccessLevel.NONE
    best = iam.AccessLevel.NONE
    for grant in member.grants(permission):
        applies = grant.scope is iam.Scope.COMPANY or record.owner_user_id == member.user_id
        if not applies:
            continue
        if grant.access_level is iam.AccessLevel.FULL:
            return iam.AccessLevel.FULL
        if summary_eligible(record):
            best = iam.AccessLevel.SUMMARY
    return best


def unique_email(prefix: str) -> str:
    return f"{prefix}-{new_id()}@rbac.test"
