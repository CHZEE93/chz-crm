"""Mock ERP 어댑터 (integration-contract §6, V7 C-11). 설정 `CRM_ERP_ADAPTER=mock`일 때만 쓰인다.

**키당 모의 주문 1건, 같은 참조 반환**: `mock_erp_order UNIQUE(company_id, idempotency_key)`. 같은 키에 다른
`commercialHash`가 오면 충돌(PERMANENT_ERROR) — 주문을 새로 만들거나 덮어쓰지 않는다. 주문은 Mock 자신의 트랜잭션에
커밋된다(외부 시스템과 같이 CRM 결과 기록과 독립).

**가상 ERP 마스터**(Mock 고정 규칙, 가상 데이터: 고객 `ERP-C-0001`처럼 `ERP-C-`+숫자, 품목 `ERP-I-EA-0001`처럼
`ERP-I-<판매 단위>-`+숫자 — 단위가 ID에 들어 있다)와 대조해 조치 필요 사유를 낸다 —
기본 시나리오(ACCEPT)에서도 재현된다:
- 고객 매핑이 없거나 마스터에 없는 ERP 고객 ID → `UNMAPPED_CUSTOMER`
- 품목 매핑이 없거나 마스터에 없는 ERP Item → `UNMAPPED_ITEM`(라인별)
- 보낼 단위(`erpUom`, 없으면 계약 단위 `uomCode`)가 ERP Item 단위와 다름 → `UOM_MISMATCH`(라인별)

**시나리오**(설정 `CRM_ERP_MOCK_SCENARIO`, 테스트는 생성자로 주입 — 운영 경로에 테스트 분기 없음):

| 시나리오 | 동작 |
|---|---|
| `ACCEPT` | 위 매핑 대조 후 주문 생성(`SO-MOCK-000001`) |
| `ACCEPT_THEN_LOSE_RESPONSE` | 주문은 만들고 응답 유실(`ErpTransientError`) → 다음 시도의 `lookup`이 같은 참조 |
| `FAIL_N_TIMES:<n>` | 키마다 처음 n번 RETRYABLE_ERROR 후 ACCEPT. n ≥ 4면 재시도 소진(`RETRY_EXHAUSTED`) 경로 |
| `UNMAPPED_ITEM` / `UOM_MISMATCH` / `AMOUNT_MISMATCH` | 매핑과 무관하게 첫 라인에 그 사유(ACTION_REQUIRED) |
| `REJECT` | PERMANENT_ERROR(ERP 거부) → `REJECTED` |
| `CRASH_DURING_PROCESSING` | 처리 중 예외(`MockCrash`) — Worker 중단 흉내, 점유 만료 회수 경로 |

`UNMAPPED_CUSTOMER`·`UNMAPPED_ITEM`·`UOM_MISMATCH`는 기본 시나리오에서 매핑 값으로도 재현된다(개발 환경: 매핑 정정 API로
마스터에 없는 ID·다른 단위를 넣으면 된다). `RETRY_EXHAUSTED` = `FAIL_N_TIMES:4`.
"""

from __future__ import annotations

import logging
import re
import threading
from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import func, select

from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration.domain.erp import (
    DeliveryKind,
    DeliveryResult,
    Envelope,
    ErpTransientError,
    LookupResult,
)
from chz_crm.modules.integration.domain.requests import ActionCode
from chz_crm.modules.integration.infrastructure.models import MockErpOrder
from chz_crm.shared.clock import Clock
from chz_crm.shared.db import Database
from chz_crm.shared.model import new_id
from chz_crm.shared.sql import tenant_sql
from chz_crm.shared.tenancy import TenantContext

logger = logging.getLogger("chz_crm.integration.mock_erp")

#: 가상 ERP 고객 마스터(가상 데이터): `ERP-C-` + 숫자 4~8자리인 ID는 있는 고객이다(예: `ERP-C-0001`)
MOCK_ERP_CUSTOMER = re.compile(r"^ERP-C-\d{4,8}$")
#: 가상 ERP 품목 마스터: `ERP-I-<판매 단위>-` + 숫자 4~8자리 — 단위가 ID에 들어 있다(예: `ERP-I-EA-0001`은 EA 품목).
#: 단위는 기준 단위 코드와 같은 체계(EA·SET·BOX·HOUR·KG …).
MOCK_ERP_ITEM = re.compile(r"^ERP-I-(?P<uom>[A-Z]{1,16})-\d{4,8}$")


def mock_item_uom(item_id: str | None) -> str | None:
    """가상 마스터의 품목 판매 단위. 마스터에 없는 품목이면 None."""
    match = MOCK_ERP_ITEM.match(item_id or "")
    return match.group("uom") if match else None


ORDER_PREFIX = "SO-MOCK-"

SCENARIOS = (
    "ACCEPT",
    "ACCEPT_THEN_LOSE_RESPONSE",
    "FAIL_N_TIMES",
    "UNMAPPED_ITEM",
    "UOM_MISMATCH",
    "AMOUNT_MISMATCH",
    "REJECT",
    "CRASH_DURING_PROCESSING",
)


class MockCrash(RuntimeError):
    """`CRASH_DURING_PROCESSING`: 처리 중 Worker가 죽은 것과 같다 — 결과를 기록하지 않는다(점유 만료 회수)."""


@dataclass(frozen=True)
class MockScenario:
    name: str = "ACCEPT"
    #: FAIL_N_TIMES의 n
    times: int = 0

    @classmethod
    def parse(cls, raw: str) -> MockScenario:
        """`ACCEPT`, `FAIL_N_TIMES:3` 등. 형식이 틀리면 `ValueError`(Worker가 시작하지 않는다)."""
        name, _, arg = raw.strip().partition(":")
        name = name.upper()
        if name not in SCENARIOS:
            raise ValueError(f"알 수 없는 Mock 시나리오: {raw!r} (가능: {', '.join(SCENARIOS)})")
        if name == "FAIL_N_TIMES":
            if not arg.isdigit() or int(arg) < 1:
                raise ValueError(f"FAIL_N_TIMES:<n>(n ≥ 1) 형식이어야 한다: {raw!r}")
            return cls(name, int(arg))
        if arg:
            raise ValueError(f"{name}에는 인자가 없다: {raw!r}")
        return cls(name)


def _item(target: str, code: ActionCode, line_no: int | None = None) -> dict[str, Any]:
    return {"target": target, "lineNo": line_no, "code": code.value}


def _action(code: ActionCode, items: list[dict[str, Any]], message: str) -> DeliveryResult:
    return DeliveryResult(
        DeliveryKind.ACTION_REQUIRED,
        action_code=code.value,
        action_detail={"message": message, "items": items},
        message=message,
    )


def mapping_issues(payload: Mapping[str, Any]) -> DeliveryResult | None:
    """가상 마스터와 매핑 대조. 문제가 있으면 우선순위(고객 → 품목 → 단위)의 첫 사유로 ACTION_REQUIRED.
    항목(`items`)에는 찾은 문제를 모두 담는다."""
    commercial = payload["commercial"]
    mapping = payload.get("mapping") or {}
    items: list[dict[str, Any]] = []
    customer_id = (mapping.get("customer") or {}).get("erpCustomerId")
    if not MOCK_ERP_CUSTOMER.match(customer_id or ""):
        items.append(_item("CUSTOMER", ActionCode.UNMAPPED_CUSTOMER))
    by_line = {m["lineNo"]: m for m in mapping.get("lines") or []}
    for line in commercial.get("lines") or []:
        m = by_line.get(line["lineNo"]) or {}
        item_uom = mock_item_uom(m.get("erpItemId"))
        if item_uom is None:
            items.append(_item("LINE", ActionCode.UNMAPPED_ITEM, line["lineNo"]))
            continue
        uom = m.get("erpUom") or line["uomCode"]
        if uom != item_uom:
            items.append(_item("LINE", ActionCode.UOM_MISMATCH, line["lineNo"]))
    if not items:
        return None
    first = next(
        code
        for code in (
            ActionCode.UNMAPPED_CUSTOMER,
            ActionCode.UNMAPPED_ITEM,
            ActionCode.UOM_MISMATCH,
        )
        if any(i["code"] == code.value for i in items)
    )
    return _action(first, items, "모의 ERP: 매핑을 확인해 주세요.")


class MockErpAdapter:
    """`ErpPort` Mock 구현. 주문 저장은 `mock_erp_order`(그 기업 컨텍스트, Worker 역할)."""

    is_mock = True

    def __init__(
        self, database: Database, clock: Clock, scenario: MockScenario | None = None
    ) -> None:
        self.database = database
        self.clock = clock
        self.scenario = scenario or MockScenario()
        self._failures: dict[str, int] = defaultdict(int)
        self._lock = threading.Lock()
        self._system_user: UUID | None = None

    # ------------------------------------------------------------ 포트

    def deliver(self, envelope: Envelope) -> DeliveryResult:
        payload = envelope.payload
        key = envelope.idempotency_key
        name = self.scenario.name
        if name == "CRASH_DURING_PROCESSING":
            raise MockCrash(f"모의 Worker 중단: {key}")
        if name == "FAIL_N_TIMES":
            with self._lock:
                if self._failures[key] < self.scenario.times:
                    self._failures[key] += 1
                    n = self._failures[key]
                    return DeliveryResult(
                        DeliveryKind.RETRYABLE_ERROR,
                        message=f"모의 ERP 일시 오류({n}/{self.scenario.times})",
                    )
        if name == "REJECT":
            return DeliveryResult(
                DeliveryKind.PERMANENT_ERROR, message="모의 ERP가 수주 요청을 거부했습니다."
            )
        first_line = next(iter(payload["commercial"].get("lines") or []), None)
        line_no = first_line["lineNo"] if first_line else None
        if name == "AMOUNT_MISMATCH":
            return _action(
                ActionCode.AMOUNT_MISMATCH,
                [_item("LINE", ActionCode.AMOUNT_MISMATCH, line_no)],
                "모의 ERP 재계산 금액이 수락 금액과 다릅니다.",
            )
        if name in ("UNMAPPED_ITEM", "UOM_MISMATCH"):
            code = ActionCode(name)
            return _action(code, [_item("LINE", code, line_no)], f"모의 ERP: {name}")
        issue = mapping_issues(payload)
        if issue is not None:
            return issue
        result = self._order(envelope.company_id, key, str(payload["commercialHash"]))
        if name == "ACCEPT_THEN_LOSE_RESPONSE" and result.kind is DeliveryKind.ACCEPTED:
            raise ErpTransientError(f"모의 응답 유실(주문 {result.external_ref}은 생성됨)")
        return result

    def lookup(self, company_id: UUID, idempotency_key: str) -> LookupResult:
        def fn(s: Any) -> LookupResult:
            row = s.scalars(
                select(MockErpOrder).where(MockErpOrder.idempotency_key == idempotency_key)
            ).one_or_none()
            if row is None:
                return LookupResult(found=False)
            return LookupResult(
                found=True,
                external_ref=row.order_ref,
                commercial_hash=f"sha256:{row.commercial_snapshot_hash}",
            )

        result: LookupResult = self._uow(company_id).run(fn)
        return result

    def deliver_event(self, envelope: Envelope) -> DeliveryResult:
        """알림성 이벤트는 수신(ACCEPTED)만 한다(§5.1 — 계약을 일찍 검증하는 목적).
        `CRASH_DURING_PROCESSING`·`FAIL_N_TIMES`는 같게 적용한다."""
        if self.scenario.name == "CRASH_DURING_PROCESSING":
            raise MockCrash(f"모의 Worker 중단: {envelope.idempotency_key}")
        if self.scenario.name == "FAIL_N_TIMES":
            key = f"event:{envelope.event_id}"
            with self._lock:
                if self._failures[key] < self.scenario.times:
                    self._failures[key] += 1
                    return DeliveryResult(DeliveryKind.RETRYABLE_ERROR, message="모의 일시 오류")
        logger.info(
            "mock erp received event",
            extra={
                "fields": {
                    "event": "integration.mock_erp.event",
                    "eventType": envelope.event_type,
                    "eventId": str(envelope.event_id),
                }
            },
        )
        return DeliveryResult(DeliveryKind.ACCEPTED)

    # ------------------------------------------------------------ 모의 주문

    def _uow(self, company_id: UUID) -> Any:
        if self._system_user is None:
            self._system_user = self.database.unit_of_work(now=self.clock.now(), tenant=None).run(
                iam.system_user_id
            )
        tenant = TenantContext(company_id=company_id, user_id=self._system_user)
        return self.database.unit_of_work(now=self.clock.now(), tenant=tenant)

    def _order(self, company_id: UUID, key: str, commercial_hash: str) -> DeliveryResult:
        hash_hex = commercial_hash.removeprefix("sha256:")

        def fn(s: Any) -> DeliveryResult:
            existing = s.scalars(
                select(MockErpOrder).where(MockErpOrder.idempotency_key == key)
            ).one_or_none()
            if existing is None:
                count = s.scalar(select(func.count()).select_from(MockErpOrder)) or 0
                ref = f"{ORDER_PREFIX}{count + 1:06d}"
                inserted = tenant_sql(
                    s,
                    "INSERT INTO mock_erp_order (id, company_id, created_at, updated_at, created_by, "
                    "updated_by, idempotency_key, order_ref, commercial_snapshot_hash) VALUES "
                    "(:id, :company_id, :now, :now, :actor, :actor, :key, :ref, :hash) "
                    "ON CONFLICT (company_id, idempotency_key) DO NOTHING RETURNING order_ref",
                    {
                        "id": new_id(),
                        "now": self.clock.now(),
                        "actor": self._system_user,
                        "key": key,
                        "ref": ref,
                        "hash": hash_hex,
                    },
                ).scalar_one_or_none()
                if inserted is not None:
                    return DeliveryResult(DeliveryKind.ACCEPTED, external_ref=inserted)
                existing = s.scalars(
                    select(MockErpOrder).where(MockErpOrder.idempotency_key == key)
                ).one()
            if existing.commercial_snapshot_hash != hash_hex:
                return DeliveryResult(
                    DeliveryKind.PERMANENT_ERROR,
                    message="같은 요청 키에 다른 상업 스냅샷 — 충돌(주문을 만들거나 덮어쓰지 않음)",
                )
            return DeliveryResult(DeliveryKind.DUPLICATE, external_ref=existing.order_ref)

        result: DeliveryResult = self._uow(company_id).run(fn)
        return result
