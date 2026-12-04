"""기준 정보 조회 (단위·세율) — 다른 모듈이 `iam.public`으로 쓴다 (V5 catalog)."""

from __future__ import annotations

from collections.abc import Collection
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.infrastructure.reference_models import TaxRate, UnitOfMeasure
from chz_crm.modules.iam.public import TaxRateRef, UnitOfMeasureRef


def unit_of_measure_refs(session: Session, ids: Collection[UUID]) -> dict[UUID, UnitOfMeasureRef]:
    if not ids:
        return {}
    rows = session.scalars(select(UnitOfMeasure).where(UnitOfMeasure.id.in_(set(ids))))
    return {
        r.id: UnitOfMeasureRef(id=r.id, code=r.code, name=r.name, decimal_places=r.decimal_places)
        for r in rows
    }


def tax_rate_refs(session: Session, ids: Collection[UUID]) -> dict[UUID, TaxRateRef]:
    if not ids:
        return {}
    rows = session.scalars(select(TaxRate).where(TaxRate.id.in_(set(ids))))
    return {
        r.id: TaxRateRef(id=r.id, code=r.code, rate=r.rate, is_active=r.is_active) for r in rows
    }
