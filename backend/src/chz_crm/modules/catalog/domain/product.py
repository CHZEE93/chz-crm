"""상품 도메인 값 (data-model §3.3, ADR-015)."""

from __future__ import annotations

import enum


class ProductType(enum.StrEnum):
    GOODS = "GOODS"
    SERVICE = "SERVICE"


class MasterSource(enum.StrEnum):
    #: MVP: CRM이 원본. ERP 도입 후(ADR-015) ERP 원본 필드는 CRM에서 읽기 전용.
    CRM = "CRM"
    ERP = "ERP"


#: ERP가 원본일 때 CRM에서 바꿀 수 없는 필드 (ADR-015 "코드·명칭·단위·기준가·활성")
ERP_OWNED_FIELDS: frozenset[str] = frozenset({"code", "name", "type", "uom_id", "base_price"})
