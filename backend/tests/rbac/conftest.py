"""RBAC 교차 스위트·F-05 테스트 공용 fixture (가상 데이터, 런타임 역할 crm_app 앱)."""

from __future__ import annotations

from collections.abc import Callable, Iterator
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, select, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.composition import build_hook_registry
from chz_crm.devtools.migrations_check import admin_url
from chz_crm.main import create_app
from chz_crm.modules.iam import public as iam
from chz_crm.provisioning import provision_company
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE
from chz_crm.shared.migration_ops import enable_tenant_rls
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0, guarded, make_settings, role_credentials, role_url
from tests.f04.conftest import PASSWORD, create_account
from tests.rbac import (
    activity_records,
    admin_records,
    customer_records,
    integration_records,
    lead_records,
    opportunity_records,
    quotation_records,
    sample,
)
from tests.rbac.world import (
    COMPANY_KEYS,
    MEMBER_ROLES,
    OWNER_KEYS,
    SAME_ORIGIN,
    Member,
    Record,
    World,
    unique_email,
)

APP_NAME = "crm-test-rbac"


@pytest.fixture(scope="session", autouse=True)
def rbac_sample_tables(test_db_url: URL) -> Iterator[None]:
    """샘플 테이블을 crm_owner 소유로 만들고 RLS를 붙인다(기본 권한으로 crm_app이 쓴다)."""
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        sample.F05Base.metadata.create_all(conn, tables=sample.SAMPLE_TABLES)
        for table in sample.SAMPLE_TABLES:
            enable_tenant_rls(table.name, conn)
    yield
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        sample.F05Base.metadata.drop_all(conn, tables=sample.SAMPLE_TABLES)
    engine.dispose()


def make_app(test_db_url: URL, clock: FrozenClock, **overrides: object) -> tuple[FastAPI, Database]:
    values: dict[str, object] = {"app_name": APP_NAME, "login_ip_max_attempts": 100000}
    values.update(overrides)
    settings = make_settings(test_db_url, role_credentials(APP_ROLE), **values)
    database = guarded(Database(settings))
    app = create_app(
        settings, clock=clock, database=database, configure_logs=False, hooks=build_hook_registry()
    )
    app.include_router(sample.build_router())
    return app, database


def new_client(app: FastAPI) -> TestClient:
    return TestClient(
        app, base_url="https://testserver", headers=SAME_ORIGIN, raise_server_exceptions=False
    )


def login_client(app: FastAPI, email: str, password: str = PASSWORD) -> tuple[TestClient, str]:
    client = new_client(app)
    res = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return client, res.json()["csrfToken"]


def add_member(
    owner_engine: Engine,
    database: Database,
    system_user_id: UUID,
    *,
    company_id: UUID,
    roles: tuple[iam.RoleCode, ...],
    prefix: str = "member",
) -> tuple[UUID, str]:
    """가상 사용자 + 기본 membership + 역할(iam.assign_roles, crm_app 업무 트랜잭션)."""
    account = create_account(owner_engine, company_id=company_id, email=unique_email(prefix))
    if roles:
        database.unit_of_work(
            now=T0, tenant=TenantContext(company_id=company_id, user_id=system_user_id)
        ).run(
            lambda s: iam.assign_roles(
                s, company_id=company_id, user_id=account.user_id, roles=roles, now=T0
            )
        )
    return account.user_id, account.email


def insert_sample(
    world: World, company_id: UUID, owner_user_id: UUID, status: str, code: str | None = None
) -> Record:
    def add(s: object) -> UUID:
        obj = sample.SampleAccount(
            code=code or f"S-{owner_user_id.hex[:6]}-{status[:1]}",
            name=f"가상 고객 {status}",
            status=status,
            owner_user_id=owner_user_id,
            note="요약에 나가면 안 되는 메모",
        )
        s.add(obj)  # type: ignore[attr-defined]
        s.flush()  # type: ignore[attr-defined]
        return obj.id

    sample_id: UUID = world.run_as(TenantContext(company_id=company_id, user_id=owner_user_id), add)
    return Record("f05_sample_account", sample_id, company_id, owner_user_id, status)


@pytest.fixture(scope="session")
def world(test_db_url: URL) -> Iterator[World]:
    """2개 기업 × 역할별 사용자(로그인 완료) × 소유자별 활성·보관 샘플 레코드. 공용 레코드는 바꾸지 않는다."""
    owner_engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    clock = FrozenClock(T0)
    app, database = make_app(test_db_url, clock)
    try:
        companies: dict[str, UUID] = {}
        for key in COMPANY_KEYS:
            with owner_engine.begin() as conn:
                companies[key] = provision_company(conn, name=f"RBAC 가상기업 {key}", now=T0)
        with owner_engine.begin() as conn:
            system_user_id = iam.ensure_system_user(conn, now=T0)
        members: list[Member] = []
        for ckey in COMPANY_KEYS:
            for mkey, role in MEMBER_ROLES:
                user_id, email = add_member(
                    owner_engine,
                    database,
                    system_user_id,
                    company_id=companies[ckey],
                    roles=(role,),
                    prefix=f"{ckey.lower()}-{mkey}",
                )
                client, csrf = login_client(app, email)
                members.append(
                    Member(ckey, mkey, companies[ckey], user_id, email, (role,), client, csrf)
                )
        w = World(
            app=app,
            database=database,
            system_user_id=system_user_id,
            companies=companies,
            members=members,
            makers={"f05_sample_account": insert_sample, "catalog_product": insert_product},
        )
        for ckey in COMPANY_KEYS:
            for okey in OWNER_KEYS:
                owner = w.member(ckey, okey)
                for status in ("ACTIVE", "ARCHIVED"):
                    w.records.append(insert_sample(w, owner.company_id, owner.user_id, status))
        # V1 고객·담당자 (tests/rbac/customer_records.py)
        customer_records.seed(
            w,
            [
                (w.member(ckey, okey).company_id, w.member(ckey, okey).user_id)
                for ckey in COMPANY_KEYS
                for okey in OWNER_KEYS
            ],
        )
        # V3 영업기회 (tests/rbac/opportunity_records.py) — 고객 레코드 뒤(활성 고객에 붙인다)
        opportunity_records.seed(
            w,
            [
                (w.member(ckey, okey).company_id, w.member(ckey, okey).user_id)
                for ckey in COMPANY_KEYS
                for okey in OWNER_KEYS
            ],
        )
        # V2 Lead (tests/rbac/lead_records.py)
        lead_records.seed(
            w,
            [
                (w.member(ckey, okey).company_id, w.member(ckey, okey).user_id)
                for ckey in COMPANY_KEYS
                for okey in OWNER_KEYS
            ],
        )
        # V4 활동·Task (tests/rbac/activity_records.py) — Lead 레코드 뒤(활동이 소유자의 Lead에 연결된다)
        activity_records.seed(
            w,
            [
                (w.member(ckey, okey).company_id, w.member(ckey, okey).user_id)
                for ckey in COMPANY_KEYS
                for okey in OWNER_KEYS
            ],
        )
        # V6 견적 (tests/rbac/quotation_records.py) — 레코드마다 소유자의 새 기회 위에 계보 하나
        quotation_records.seed(
            w,
            [
                (w.member(ckey, okey).company_id, w.member(ckey, okey).user_id)
                for ckey in COMPANY_KEYS
                for okey in OWNER_KEYS
            ],
        )
        # V7 연동 요청 (tests/rbac/integration_records.py) — 견적 생성기로 만든 개정을 가리킨다
        integration_records.seed(
            w,
            [
                (w.member(ckey, okey).company_id, w.member(ckey, okey).user_id)
                for ckey in COMPANY_KEYS
                for okey in OWNER_KEYS
            ],
        )
        for ckey in COMPANY_KEYS:
            # 상품 레코드의 소유자 = catalog.manage 없는 사용자: 403 테스트가 공용 레코드를 바꾸지 않게 한다
            admin_records.seed(
                w,
                [(w.member(ckey, "integration").company_id, w.member(ckey, "integration").user_id)],
            )
            creator = w.member(ckey, "integration")
            for status in ("ACTIVE", "INACTIVE"):
                w.records.append(insert_product(w, creator.company_id, creator.user_id, status))
        yield w
    finally:
        database.dispose()
        owner_engine.dispose()


@pytest.fixture
def fresh_member(world: World, owner_engine: Engine) -> Callable[..., tuple[UUID, str]]:
    """바꾸는 테스트용 새 사용자(공용 사용자의 세션·역할을 건드리지 않는다)."""

    def make(company_key: str = "A", roles: tuple[iam.RoleCode, ...] = ()) -> tuple[UUID, str]:
        return add_member(
            owner_engine,
            world.database,
            world.system_user_id,
            company_id=world.companies[company_key],
            roles=roles,
            prefix="fresh",
        )

    return make


def insert_product(
    world: World, company_id: UUID, owner_user_id: UUID, status: str, code: str | None = None
) -> Record:
    """V5 상품 레코드(상품은 기업 공용이라 소유자는 만든 사용자일 뿐). `status`: ACTIVE → 활성, 그 밖 → 비활성."""
    from decimal import Decimal

    from chz_crm.modules.catalog.application import product_service as svc
    from chz_crm.modules.iam.infrastructure.reference_models import UnitOfMeasure
    from chz_crm.shared.model import new_id

    def add(s: object) -> UUID:
        uom = next(iter(s.scalars(select(UnitOfMeasure).limit(1))))  # type: ignore[attr-defined]
        product = svc.create_product(
            s,  # type: ignore[arg-type]
            svc.ProductInput(
                code=code or f"P-{new_id().hex[-12:]}",
                name=f"가상 상품 {status}",
                type="GOODS",
                uom_id=uom.id,
                base_price=Decimal("1000"),
            ),
        )
        if status != "ACTIVE":
            svc.set_active(s, product, active=False)  # type: ignore[arg-type]
        return product.id

    pid: UUID = world.run_as(TenantContext(company_id=company_id, user_id=owner_user_id), add)
    return Record("catalog_product", pid, company_id, owner_user_id, status)
