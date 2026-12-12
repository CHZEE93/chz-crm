"""연동 요청 API 스키마 (integration-contract §5.0·§5.3, api-conventions §3·§4·§5, V7 C-11·C-12).

금액·수량·율은 수락 시점 상업 스냅샷의 고정 자릿수 Decimal 문자열 그대로다(재계산하지 않는다).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field

from chz_crm.shared.api_model import (
    ApiModel,
    ApiRequest,
    AvailableAction,
    IntegrationRequestStatus,
    VersionedModel,
    raw_text,
)

ActionCode = Literal[
    "UNMAPPED_CUSTOMER",
    "UNMAPPED_ITEM",
    "UOM_MISMATCH",
    "AMOUNT_MISMATCH",
    "REJECTED",
    "RETRY_EXHAUSTED",
]
AttemptResult = Literal[
    "ACCEPTED",
    "DUPLICATE",
    "RETRYABLE_ERROR",
    "PERMANENT_ERROR",
    "ACTION_REQUIRED",
    "CLAIM_EXPIRED",
]
AttemptTrigger = Literal["AUTO", "MANUAL_RESUME"]
RequestType = Literal["SALES_ORDER"]


# ---------------------------------------------------------------- 참조


class QuotationRefOut(ApiModel):
    """수락된 견적 개정 참조(스냅샷 값)."""

    id: UUID
    quote_number: str
    revision_id: UUID
    revision_no: int


class CustomerRefOut(ApiModel):
    """고객 참조(수락 시점 스냅샷 값)."""

    id: UUID
    account_number: str
    name: str


class TotalsOut(ApiModel):
    subtotal: str
    tax_total: str
    grand_total: str


# ---------------------------------------------------------------- 매핑


class CustomerMappingOut(ApiModel):
    #: 현재 `external_ref`(CUSTOMER)의 ERP 고객 ID. 없으면 null
    erp_customer_id: str | None


class LineMappingOut(ApiModel):
    line_no: int
    erp_item_id: str | None
    #: 매핑 단위. null이면 계약 단위(`uomCode`)를 그대로 보낸다
    erp_uom: str | None


class ResolvedMappingOut(ApiModel):
    """한 시도에 실제로 쓴 매핑(`integration_attempt.resolved_mapping`, 해시 대상 아님 — §3.2 `mapping`)."""

    resolved_at: datetime
    customer: CustomerMappingOut
    lines: list[LineMappingOut]


class RequestLineOut(ApiModel):
    """상업 스냅샷 라인 + 현재 매핑. 운영자가 계약 단위와 매핑 단위를 비교한다(§5.3)."""

    line_no: int
    product_id: UUID
    product_code: str
    product_name: str
    #: 계약(견적) 단위
    uom_code: str
    quantity: str
    unit_price: str
    discount_rate: str
    line_net: str
    tax_rate: str
    line_tax: str
    #: 현재 `external_ref`(PRODUCT) 매핑. 없으면 `erpItemId`·`erpUom` 모두 null
    mapping: LineMappingOut


class ActionItemOut(ApiModel):
    """조치가 필요한 항목(`actionDetail.items`). 고객 또는 라인 번호."""

    target: Literal["CUSTOMER", "LINE"]
    line_no: int | None
    code: ActionCode
    message: str | None


class ActionDetailOut(ApiModel):
    #: ERP(Mock)가 돌려준 원문 사유(있으면)
    message: str | None
    items: list[ActionItemOut]


# ---------------------------------------------------------------- 시도


class AttemptOut(ApiModel):
    attempt_no: int
    trigger: AttemptTrigger
    started_at: datetime
    #: 진행 중(PROCESSING)이면 null
    finished_at: datetime | None
    result: AttemptResult | None
    #: 이 시도의 결과로 남은 조치 사유(ACTION_REQUIRED로 갔을 때)
    action_code: ActionCode | None
    #: 오류 요약(일시 오류·거부 사유 등). 내부 스택 등은 넣지 않는다
    error: str | None
    resolved_mapping: ResolvedMappingOut | None


# ---------------------------------------------------------------- 요청


class IntegrationRequestItem(VersionedModel):
    """목록 항목(api §4 — `version` 포함, `availableActions`는 없음)."""

    id: UUID
    request_type: RequestType
    target_system: Literal["ERP"]
    target_id: str
    status: IntegrationRequestStatus
    action_code: ActionCode | None
    #: 이번 주기 자동 시도 실패 횟수(점유 만료 포함). 수동 재개 때 0
    auto_attempts: int
    #: 다음 자동 시도 예정 시각 — PENDING·RETRYABLE_FAILURE일 때만, 그 밖에는 null
    next_attempt_at: datetime | None
    external_order_ref: str | None
    is_mock: bool
    quotation: QuotationRefOut
    customer: CustomerRefOut
    currency: str
    grand_total: str
    created_at: datetime
    updated_at: datetime


class IntegrationRequestDetail(IntegrationRequestItem):
    """단건(§5.3 `GET /integration/requests/{id}`): 상태, 시도 이력, 마지막 매핑, 조치 항목, availableActions."""

    #: 조치 사유 사용자 문구(integration-contract §5.0 표). ACTION_REQUIRED가 아니면 null
    action_message: str | None
    #: 연동 운영자가 할 일(같은 표). ACTION_REQUIRED가 아니면 null
    action_guidance: str | None
    action_detail: ActionDetailOut | None
    #: 자동 재시도 한도(오너 결정 B-3 = 3)
    max_auto_retries: int
    idempotency_key: str
    event_id: UUID
    #: `sha256:<hex>` — 상업 스냅샷 해시(불변)
    commercial_hash: str
    #: PROCESSING일 때 점유 만료 시각(지나면 Worker가 회수)
    claim_expires_at: datetime | None
    totals: TotalsOut
    customer_mapping: CustomerMappingOut
    lines: list[RequestLineOut]
    last_resolved_mapping: ResolvedMappingOut | None
    #: 시도 이력(오래된 순, 모두 보존)
    attempts: list[AttemptOut]
    available_actions: list[AvailableAction]


# ---------------------------------------------------------------- 요청 본문


def _blank(data: Mapping[str, Any], key: str) -> bool:
    value = raw_text(data, key)
    return value is not None and not value.strip()


class IntegrationRetryIn(ApiRequest):
    """수동 재개(ACTION_REQUIRED·RETRYABLE_FAILURE → PENDING). 사유는 감사에 남는다."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        if _blank(data, "reason"):
            return [("reason", "REASON_REQUIRED", "재시도 사유를 입력해 주세요.")]
        return []

    #: 재시도 사유(필수) — 비어 있으면 422 `REASON_REQUIRED`
    reason: str = Field(min_length=1, max_length=500)


class CustomerMappingIn(ApiRequest):
    erp_customer_id: str = Field(min_length=1, max_length=100)


class LineMappingIn(ApiRequest):
    #: 요청 상업 스냅샷의 라인 번호
    line_no: int = Field(ge=1)
    erp_item_id: str = Field(min_length=1, max_length=100)
    #: 동등한 판매 단위의 ERP 단위 코드. null이면 계약 단위를 그대로 쓴다(수량 환산 없음)
    erp_uom: str | None = Field(default=None, min_length=1, max_length=32)


class IntegrationMappingsIn(ApiRequest):
    """매핑 등록·정정(§5.3). 공통 매핑 테이블(`external_ref`)에 저장되어 이후 다른 요청에도 쓰인다.
    상업 스냅샷·해시는 바뀌지 않는다. 고객·라인 중 하나 이상."""

    customer: CustomerMappingIn | None = None
    lines: list[LineMappingIn] = Field(default_factory=list, max_length=200)


# ---------------------------------------------------------------- 상태별 건수 (탭)


class StatusCountOut(ApiModel):
    status: IntegrationRequestStatus
    count: int


class IntegrationRequestSummaryOut(ApiModel):
    """`GET /integration/requests/summary` — 목록과 같은 필터(상태 제외)의 상태별 건수.
    모든 상태를 0 포함해 고정 순서로."""

    total: int
    by_status: list[StatusCountOut]
