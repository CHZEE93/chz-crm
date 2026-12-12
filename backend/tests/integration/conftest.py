"""V7 ERP 연동(C-11·C-12) 테스트 공용 (가상 데이터).

- 세계는 견적 테스트와 같다(2개 기업 × 역할별 실제 로그인, 앱 시계 T0 고정). 수주 요청은 **실제 수락 경로**로 만든다.
- Worker는 런타임 역할 `crm_worker`로 접속한 별도 Database와 **별도 시계**(`Rig.clock`)를 쓴다 — 백오프·점유 만료를
  옮겨도 로그인 세션(앱 시계 기준)이 만료되지 않게.
- Mock 시나리오는 어댑터 생성자로 주입한다(운영 경로에 테스트 분기 없음).
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

import pytest
from httpx import Response
from sqlalchemy import select
from sqlalchemy.engine import URL

from chz_crm.modules.integration.application.delivery import SalesOrderDelivery
from chz_crm.modules.integration.application.outbox import OutboxDelivery
from chz_crm.modules.integration.domain.requests import RetryPolicy
from chz_crm.modules.integration.infrastructure.mock_erp import MockErpAdapter, MockScenario
from chz_crm.modules.integration.infrastructure.models import (
    IntegrationAttempt,
    IntegrationRequest,
    MockErpOrder,
)
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import WORKER_ROLE
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.conftest import T0, guarded, make_settings, role_credentials
from tests.customer.conftest import Env, User, build_env, create_contact, if_match
from tests.quotation.conftest import put
from tests.quotation.transition_support import new_quote, prepare

REQUESTS = "/api/v1/integration/requests"
ERP_UOM = "EA"
_seq = iter(range(1, 10**8))


def erp_customer_id() -> str:
    """Mock 가상 마스터에 있는 새 ERP 고객 ID(UNIQUE external_id 때문에 엔터티마다 새 값)."""
    return f"ERP-C-{next(_seq):08d}"


def erp_item_id(uom: str = ERP_UOM) -> str:
    """Mock 가상 마스터에 있는 새 ERP 품목 ID(판매 단위 `uom`)."""
    return f"ERP-I-{uom}-{next(_seq):08d}"


@dataclass
class Rig:
    env: Env
    worker: Database
    clock: FrozenClock

    # ------------------------------------------------------------ Worker 작업

    def adapter(self, scenario: str = "ACCEPT") -> MockErpAdapter:
        return MockErpAdapter(self.worker, self.clock, MockScenario.parse(scenario))

    def delivery(
        self,
        scenario: str | MockErpAdapter = "ACCEPT",
        *,
        jitter: Callable[[int], int] = lambda upper: 0,
        jitter_seconds: int = 0,
    ) -> SalesOrderDelivery:
        erp = scenario if isinstance(scenario, MockErpAdapter) else self.adapter(scenario)
        return SalesOrderDelivery(
            self.worker,
            erp,
            self.clock,
            RetryPolicy(jitter_seconds=jitter_seconds),
            batch_size=50,
            jitter=jitter,
        )

    def outbox(self, scenario: str = "ACCEPT") -> OutboxDelivery:
        return OutboxDelivery(
            self.worker, self.adapter(scenario), self.clock, RetryPolicy(), batch_size=200
        )

    def step(self, d: SalesOrderDelivery, request_id: UUID, company: str = "A") -> bool:
        """`run_once`를 요청 하나로 좁힌 것: 만료면 회수 → 점유 → 전달 → 결과 기록. 점유했으면 True."""
        company_id = self.env.companies[company]
        if d.recover(request_id, company_id):
            return True
        claimed = d.claim(request_id, company_id)
        if claimed is None:
            return False
        outcome = d.deliver(claimed)
        if outcome is not None:
            d.record(claimed, outcome)
        return True

    def advance(self, seconds: int) -> None:
        self.clock.set(self.clock.now() + timedelta(seconds=seconds))

    # ------------------------------------------------------------ 준비

    def accepted(self, company: str = "A") -> UUID:
        """견적을 발송 상태로 만들고 실제 수락 API로 수락 → 생긴 수주 요청 id."""
        env = self.env
        rep = env.user(company, "rep")
        quote = new_quote(env, company)
        prepare(env, quote, "SENT", company=company)
        contact = create_contact(rep, quote["account"]["id"])
        rev = rep.get(f"/api/v1/quotations/{quote['id']}/revisions/1").json()
        res = rep.post(
            f"/api/v1/quotations/{quote['id']}/revisions/1/actions/accept",
            json={
                "contactId": contact["id"],
                "channel": "PURCHASE_ORDER",
                "customerAcceptedAt": (T0 - timedelta(hours=1)).isoformat(),
                "evidenceRef": "PO-V7-0001",
            },
            headers={**if_match(rev["version"]), "Idempotency-Key": f"v7-{new_id().hex}"},
        )
        assert res.status_code == 200, res.text
        revision_id = UUID(res.json()["id"])
        request_id: UUID = env.run_as(
            rep.tenant,
            lambda s: s.scalar(
                select(IntegrationRequest.id).where(
                    IntegrationRequest.source_revision_id == revision_id
                )
            ),
        )
        assert request_id is not None
        return request_id

    # ------------------------------------------------------------ 조회

    def operator(self, company: str = "A") -> User:
        return self.env.user(company, "integration")

    def tenant(self, company: str = "A") -> TenantContext:
        return self.operator(company).tenant

    def row(self, request_id: UUID, company: str = "A") -> IntegrationRequest:
        row: IntegrationRequest = self.env.run_as(
            self.tenant(company), lambda s: s.get(IntegrationRequest, request_id)
        )
        return row

    def attempts(self, request_id: UUID, company: str = "A") -> list[IntegrationAttempt]:
        rows: list[IntegrationAttempt] = self.env.run_as(
            self.tenant(company),
            lambda s: list(
                s.scalars(
                    select(IntegrationAttempt)
                    .where(IntegrationAttempt.request_id == request_id)
                    .order_by(IntegrationAttempt.attempt_no)
                )
            ),
        )
        return rows

    def mock_orders(self, request_id: UUID, company: str = "A") -> list[MockErpOrder]:
        key = self.row(request_id, company).idempotency_key
        rows: list[MockErpOrder] = self.env.run_as(
            self.tenant(company),
            lambda s: list(
                s.scalars(select(MockErpOrder).where(MockErpOrder.idempotency_key == key))
            ),
        )
        return rows

    def detail(self, request_id: UUID, company: str = "A") -> dict[str, Any]:
        res = self.operator(company).get(f"{REQUESTS}/{request_id}")
        assert res.status_code == 200, res.text
        data: dict[str, Any] = res.json()
        return data

    # ------------------------------------------------------------ 운영자 행위

    def put_mappings(
        self,
        request_id: UUID,
        body: dict[str, Any],
        *,
        company: str = "A",
        version: int | None = None,
        user: User | None = None,
    ) -> Response:
        who = user or self.operator(company)
        if version is None:
            version = self.detail(request_id, company)["version"]
        return put(who, f"{REQUESTS}/{request_id}/mappings", json=body, headers=if_match(version))

    def map_all(
        self, request_id: UUID, company: str = "A", *, uom: str | None = ERP_UOM
    ) -> dict[str, Any]:
        lines = [
            {"lineNo": line["lineNo"], "erpItemId": erp_item_id(), "erpUom": uom}
            for line in self.detail(request_id, company)["lines"]
        ]
        res = self.put_mappings(
            request_id,
            {"customer": {"erpCustomerId": erp_customer_id()}, "lines": lines},
            company=company,
        )
        assert res.status_code == 200, res.text
        data: dict[str, Any] = res.json()
        return data

    def retry(
        self,
        request_id: UUID,
        *,
        company: str = "A",
        reason: str | None = "원인 해소 확인",
        key: str | None = "auto",
        version: int | None = None,
        user: User | None = None,
    ) -> Response:
        who = user or self.operator(company)
        if version is None:
            version = self.detail(request_id, company)["version"]
        headers = if_match(version)
        if key is not None:
            headers["Idempotency-Key"] = f"retry-{new_id().hex}" if key == "auto" else key
        body = {} if reason is None else {"reason": reason}
        return who.post(f"{REQUESTS}/{request_id}/actions/retry", json=body, headers=headers)


@pytest.fixture(scope="module")
def rig(test_db_url: URL) -> Iterator[Rig]:
    env = build_env(test_db_url)
    worker = guarded(
        Database(
            make_settings(test_db_url, role_credentials(WORKER_ROLE), app_name="crm-test-v7-worker")
        )
    )
    try:
        yield Rig(env, worker, FrozenClock(T0))
    finally:
        worker.dispose()
        env.database.dispose()
        env.owner_engine.dispose()


@pytest.fixture(autouse=True)
def _reset_worker_clock(rig: Rig) -> Iterator[None]:
    rig.clock.set(T0)
    yield
    rig.clock.set(T0)
