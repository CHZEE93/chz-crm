"""ERP 매핑(`external_ref`) 조회·등록·정정 (integration-contract §3.2 `mapping`·§5.3, data-model §3.4).

- 상업 스냅샷에는 매핑이 없다(V-17). 전달할 때마다 `resolve`로 현재 값을 읽어 `integration_attempt.resolved_mapping`에
  남긴다. 형식은 §3.2 `mapping`과 같다: `{resolvedAt, customer: {erpCustomerId}, lines: [{lineNo, erpItemId, erpUom}]}`.
- 대상 ERP는 MVP 1개(`target_id = default`, 오너 결정). 품목 매핑은 Item + UOM 조합(`external_uom`).
- 등록·정정은 "없으면 만들고 있으면 고친다"를 `INSERT … ON CONFLICT DO UPDATE … RETURNING` 한 문장으로 한다.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from chz_crm.modules.integration.infrastructure.models import ExternalRef
from chz_crm.shared.model import new_id
from chz_crm.shared.sql import tenant_sql

ERP = "ERP"
#: 연동 대상 ERP 식별자. MVP는 기업당 ERP 1개(Mock) — 다중 대상은 P2
DEFAULT_TARGET_ID = "default"
CUSTOMER = "CUSTOMER"
PRODUCT = "PRODUCT"


@dataclass(frozen=True)
class ItemMapping:
    erp_item_id: str
    erp_uom: str | None


@dataclass(frozen=True)
class CurrentMappings:
    customer: str | None
    #: CRM 품목 id → 매핑
    products: Mapping[UUID, ItemMapping]


def snapshot_customer_id(snapshot: Mapping[str, Any]) -> UUID:
    return UUID(str(snapshot["customer"]["crmId"]))


def snapshot_lines(snapshot: Mapping[str, Any]) -> list[Mapping[str, Any]]:
    lines: list[Mapping[str, Any]] = snapshot.get("lines") or []
    return lines


def current(session: Session, snapshot: Mapping[str, Any]) -> CurrentMappings:
    """스냅샷의 고객·품목에 대한 현재 매핑(같은 기업·같은 대상 ERP)."""
    customer_id = snapshot_customer_id(snapshot)
    product_ids = {UUID(str(line["productCrmId"])) for line in snapshot_lines(snapshot)}
    conditions = [and_(ExternalRef.entity_type == CUSTOMER, ExternalRef.entity_id == customer_id)]
    if product_ids:
        conditions.append(
            and_(ExternalRef.entity_type == PRODUCT, ExternalRef.entity_id.in_(product_ids))
        )
    rows = session.execute(
        select(
            ExternalRef.entity_type,
            ExternalRef.entity_id,
            ExternalRef.external_id,
            ExternalRef.external_uom,
        ).where(
            ExternalRef.system == ERP,
            ExternalRef.target_id == DEFAULT_TARGET_ID,
            or_(*conditions),
        )
    ).all()
    customer: str | None = None
    products: dict[UUID, ItemMapping] = {}
    for entity_type, entity_id, external_id, external_uom in rows:
        if entity_type == CUSTOMER:
            customer = external_id
        else:
            products[entity_id] = ItemMapping(external_id, external_uom)
    return CurrentMappings(customer=customer, products=products)


def resolve(session: Session, snapshot: Mapping[str, Any], *, now: datetime) -> dict[str, Any]:
    """§3.2 `mapping` 부분(해시 대상 아님). 매핑이 없는 항목은 null로 둔다 — 판정은 ERP(Mock)가 한다."""
    found = current(session, snapshot)
    lines = []
    for line in snapshot_lines(snapshot):
        item = found.products.get(UUID(str(line["productCrmId"])))
        lines.append(
            {
                "lineNo": line["lineNo"],
                "erpItemId": item.erp_item_id if item else None,
                "erpUom": item.erp_uom if item else None,
            }
        )
    return {
        "resolvedAt": now.isoformat(),
        "customer": {"erpCustomerId": found.customer},
        "lines": lines,
    }


# ---------------------------------------------------------------- 등록·정정


@dataclass(frozen=True)
class MappingChange:
    entity_type: str
    entity_id: UUID
    external_id: str
    external_uom: str | None
    #: 오류 위치(요청 본문 경로) — 다른 엔터티와 ERP ID가 겹칠 때 쓴다
    field: str


def owners_of_external_ids(
    session: Session, entity_type: str, external_ids: Sequence[str]
) -> dict[str, UUID]:
    """이미 다른 엔터티에 연결된 ERP ID(`UNIQUE(…, external_id)` 사전 확인)."""
    if not external_ids:
        return {}
    rows = session.execute(
        select(ExternalRef.external_id, ExternalRef.entity_id).where(
            ExternalRef.system == ERP,
            ExternalRef.target_id == DEFAULT_TARGET_ID,
            ExternalRef.entity_type == entity_type,
            ExternalRef.external_id.in_(external_ids),
        )
    ).all()
    return {external_id: entity_id for external_id, entity_id in rows}


def existing(session: Session, changes: Sequence[MappingChange]) -> dict[tuple[str, UUID], Any]:
    """변경 전 값(감사 `changes`용): (유형, 엔터티) → (external_id, external_uom)."""
    if not changes:
        return {}
    conditions = [
        and_(ExternalRef.entity_type == c.entity_type, ExternalRef.entity_id == c.entity_id)
        for c in changes
    ]
    rows = session.execute(
        select(
            ExternalRef.entity_type,
            ExternalRef.entity_id,
            ExternalRef.external_id,
            ExternalRef.external_uom,
        ).where(
            ExternalRef.system == ERP,
            ExternalRef.target_id == DEFAULT_TARGET_ID,
            or_(*conditions),
        )
    ).all()
    return {(t, e): (x, u) for t, e, x, u in rows}


_UPSERT = (
    "INSERT INTO external_ref (id, company_id, created_at, updated_at, created_by, updated_by, "
    "system, target_id, entity_type, entity_id, external_id, external_uom, linked_at, linked_by) "
    "VALUES (:id, :company_id, :now, :now, :actor, :actor, :system, :target_id, :entity_type, "
    ":entity_id, :external_id, :external_uom, :now, :actor) "
    "ON CONFLICT (company_id, system, target_id, entity_type, entity_id) DO UPDATE SET "
    "external_id = EXCLUDED.external_id, external_uom = EXCLUDED.external_uom, "
    "linked_at = EXCLUDED.linked_at, linked_by = EXCLUDED.linked_by, "
    "updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by "
    "RETURNING id"
)


def upsert(session: Session, change: MappingChange, *, now: datetime, actor: UUID) -> UUID:
    """한 문장으로 등록·정정하고 행 id를 돌려준다."""
    row_id: UUID = tenant_sql(
        session,
        _UPSERT,
        {
            "id": new_id(),
            "now": now,
            "actor": actor,
            "system": ERP,
            "target_id": DEFAULT_TARGET_ID,
            "entity_type": change.entity_type,
            "entity_id": change.entity_id,
            "external_id": change.external_id,
            "external_uom": change.external_uom,
        },
    ).scalar_one()
    return row_id
