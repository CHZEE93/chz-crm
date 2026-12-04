"""V1 고객·담당자 테스트 공용: 2개 기업(시드 함수) × 역할별 사용자(실제 로그인) — 교차 스위트 세계와 따로 둔다.

바꾸는 테스트가 많아 RBAC 공용 세계(목록이 한 페이지에 들어가야 한다)를 건드리지 않게 기업을 따로 만든다.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response
from sqlalchemy import Engine, create_engine
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.modules.iam import public as iam
from chz_crm.provisioning import provision_company
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0, role_url
from tests.rbac.conftest import add_member, login_client, make_app

ROLES: tuple[tuple[str, iam.RoleCode], ...] = (
    ("admin", iam.RoleCode.ADMIN),
    ("manager", iam.RoleCode.SALES_MANAGER),
    ("rep", iam.RoleCode.SALES_REP),
    ("rep2", iam.RoleCode.SALES_REP),
    ("integration", iam.RoleCode.INTEGRATION_OPERATOR),
)


@dataclass
class User:
    company: str
    key: str
    company_id: UUID
    user_id: UUID
    email: str
    client: TestClient
    csrf: str

    @property
    def tenant(self) -> TenantContext:
        return TenantContext(company_id=self.company_id, user_id=self.user_id)

    def _headers(self, headers: dict[str, str] | None) -> dict[str, str]:
        return {"X-CSRF-Token": self.csrf, **(headers or {})}

    def get(self, path: str, **params: Any) -> Response:
        return self.client.get(path, params=params or None)

    def post(self, path: str, json: Any = None, headers: dict[str, str] | None = None) -> Response:
        return self.client.post(path, json=json, headers=self._headers(headers))

    def patch(self, path: str, json: Any = None, headers: dict[str, str] | None = None) -> Response:
        return self.client.patch(path, json=json, headers=self._headers(headers))


@dataclass
class Env:
    app: FastAPI
    database: Database
    owner_engine: Engine
    system_user_id: UUID
    companies: dict[str, UUID]
    users: dict[tuple[str, str], User] = field(default_factory=dict)

    def user(self, company: str, key: str) -> User:
        return self.users[(company, key)]

    def run_as(self, tenant: TenantContext, fn: Callable[[Any], Any]) -> Any:
        return self.database.unit_of_work(now=T0, tenant=tenant).run(fn)

    def relogin(self, user: User) -> User:
        """같은 사용자의 새 세션(동시 요청을 다른 클라이언트로 보낼 때)."""
        client, csrf = login_client(self.app, user.email)
        return User(user.company, user.key, user.company_id, user.user_id, user.email, client, csrf)


def build_env(test_db_url: URL, **app_overrides: Any) -> Env:
    owner_engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    app, database = make_app(test_db_url, FrozenClock(T0), **app_overrides)
    companies: dict[str, UUID] = {}
    for key in ("A", "B"):
        with owner_engine.begin() as conn:
            companies[key] = provision_company(conn, name=f"고객 테스트 가상기업 {key}", now=T0)
    with owner_engine.begin() as conn:
        system_user_id = iam.ensure_system_user(conn, now=T0)
    env = Env(app, database, owner_engine, system_user_id, companies)
    for ckey, cid in companies.items():
        for mkey, role in ROLES:
            user_id, email = add_member(
                owner_engine,
                database,
                system_user_id,
                company_id=cid,
                roles=(role,),
                prefix=f"cust-{ckey.lower()}-{mkey}",
            )
            client, csrf = login_client(app, email)
            env.users[(ckey, mkey)] = User(ckey, mkey, cid, user_id, email, client, csrf)
    return env


@pytest.fixture(scope="module")
def env(test_db_url: URL) -> Iterator[Env]:
    e = build_env(test_db_url)
    try:
        yield e
    finally:
        e.database.dispose()
        e.owner_engine.dispose()


def unique_name(prefix: str = "가상 고객") -> str:
    return f"{prefix} {new_id().hex[-10:]}"


def unique_brn() -> str:
    """가상 등록번호(10자리, 하이픈 구분)."""
    digits = str(new_id().int)[-10:]
    return f"{digits[:3]}-{digits[3:5]}-{digits[5:]}"


def create_account(user: User, **fields: Any) -> dict[str, Any]:
    body = {"name": unique_name(), **fields}
    res = user.post("/api/v1/accounts", json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def create_contact(user: User, account_id: str, **fields: Any) -> dict[str, Any]:
    body = {"accountId": account_id, "name": unique_name("가상 담당자"), **fields}
    res = user.post("/api/v1/contacts", json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def if_match(version: int) -> dict[str, str]:
    return {"If-Match": f'"{version}"'}
