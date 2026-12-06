"""영업기회 API 요청·응답 모델 (api-conventions §3·§4·§5, dm §3.2). JSON은 camelCase.

- 금액은 공용 `Money`(`{currency, amount}`, 통화 자릿수 고정 Decimal 문자열, shared.decimals). 통화는 기업 기준
  통화만 받는다(다르면 422 `INVALID_CHOICE`).
- 영업기회는 요약(SUMMARY) 수준이 없다 — 볼 수 있으면 전체(FULL). 목록 항목에도 `version`이 있다(api §4).
- 상태·단계·소유자는 PATCH로 바꾸지 않는다 — 행위(change-stage·lose·reopen·transfer). `win`은 없다.
- 단건에만 `relatedCounts`·`availableActions`(목록 항목에는 넣지 않는다, api §3.1·§5).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field

from chz_crm.modules.customer.public import AccountRefOut, ContactRef
from chz_crm.shared.api_model import (
    ApiModel,
    ApiRequest,
    AvailableAction,
    CodeRef,
    IntegrationSummary,
    UserRef,
    VersionedModel,
    raw_text,
)
from chz_crm.shared.decimals import Money

OpportunityStatus = Literal["OPEN", "WON", "LOST"]
StageCategory = Literal["OPEN", "WON", "LOST"]
StageKey = Literal["QUALIFICATION", "PROPOSAL", "NEGOTIATION", "WON", "LOST"]
StageTransition = Literal["ADVANCE", "REGRESS", "WIN", "LOSE", "REOPEN", "TRANSFER"]

REASON_MAX = 1000

# ---------------------------------------------------------------- 단계


class StageRef(ApiModel):
    """단계 참조 요약. 로직은 `category`에 건다 — 표시명(`label`)은 설정값(ADR-007)."""

    id: UUID
    stage_key: StageKey
    label: str
    category: StageCategory


class PipelineStageOut(StageRef):
    """`GET /pipeline-stages` 항목: 기본 파이프라인의 단계(정렬 순). Kanban 열·단계 이동 대상의 `stageId`."""

    pipeline_id: UUID
    sort_order: int
    #: 견적 발송은 이 플래그가 true인 단계에서만(DE 화면 규칙 4)
    allows_quote_send: bool
    is_active: bool


class PipelineStageList(ApiModel):
    items: list[PipelineStageOut]


# ---------------------------------------------------------------- 요청


def _blank_name_errors(data: Mapping[str, Any], *, required: bool) -> list[tuple[str, str, str]]:
    """공백뿐인 기회명(서비스의 `REQUIRED`와 같은 규칙) — 스키마 오류와 한 응답에 모은다."""
    if not (required or "name" in data):
        return []
    name = raw_text(data, "name")
    if name is None or name.strip():
        return []
    return [("name", "REQUIRED", "필수 항목입니다.")]


class OpportunityCreateIn(ApiRequest):
    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return _blank_name_errors(data, required=True)

    #: 활성 고객(보관이면 409 `ACCOUNT_ARCHIVED`). 생성 후 바꿀 수 없다
    account_id: UUID
    name: str = Field(min_length=1, max_length=200)
    #: 없으면 본인. 영업 담당자(OWN 범위)는 본인만 지정할 수 있다(403). 비활성·다른 기업은 409 `INACTIVE_ASSIGNEE`
    owner_user_id: UUID | None = None
    #: 고객 담당자 — 같은 고객의 활성 담당자만(아니면 409 `CONTACT_NOT_IN_ACCOUNT`)
    primary_contact_id: UUID | None = None
    #: 예상 공급가액(기업 기준 통화, 통화 자릿수 이하, 0 이상)
    expected_amount: Money | None = None
    expected_close_date: date | None = None


class OpportunityPatchIn(ApiRequest):
    """보낸 필드만 바꾼다. `null`은 값 지우기(`name`은 지울 수 없다). 진행 중(OPEN)만(아니면 409)."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return _blank_name_errors(data, required=False)

    name: str | None = Field(default=None, min_length=1, max_length=200)
    primary_contact_id: UUID | None = None
    expected_amount: Money | None = None
    expected_close_date: date | None = None


class ChangeStageIn(ApiRequest):
    #: 활성 진행(OPEN) 단계
    stage_id: UUID
    #: 앞 순서 단계로 되돌릴 때(역행) 필수(422 `REASON_REQUIRED`)
    reason: str | None = Field(default=None, max_length=REASON_MAX)


class WithdrawQuotationIn(ApiRequest):
    #: 견적 철회 사유(필수)
    reason: str = Field(min_length=1, max_length=REASON_MAX)


class LoseIn(ApiRequest):
    #: 손실 사유 코드값 id(코드셋 `LOSS_REASON`, 활성 값만)
    loss_reason_code: UUID
    #: 메모. `requiresNote` 코드(기타)는 필수(422 `NOTE_REQUIRED`)
    note: str | None = Field(default=None, max_length=REASON_MAX)
    #: 철회 + Lost 한 명령(DE 규칙 2): 유효한 미결 견적(PENDING_APPROVAL·APPROVED·SENT, 만료 전)을 같은 트랜잭션에서
    #: 이 사유로 철회한 뒤 Lost(권한 `quotation.withdraw` 필요, 없으면 403). 없으면 아무 일도 하지 않는다.
    #: 이것 없이 유효한 미결 견적이 있으면 409 `OPEN_QUOTATION_EXISTS`(`related`에 견적). 유효한 DRAFT는 이것과
    #: 무관하게 자동 철회(사유 "기회 Lost"), 만료된 견적은 만료를 기록하고 진행한다. 어느 하나라도 실패하면 모두 롤백
    withdraw_quotation: WithdrawQuotationIn | None = None


class ReopenIn(ApiRequest):
    reason: str = Field(max_length=REASON_MAX)
    #: 복귀 단계. 기본은 직전 진행 단계 — 그 단계가 비활성일 때만 다른 활성 진행 단계를 지정한다
    target_stage_id: UUID | None = None


class OpportunityTransferIn(ApiRequest):
    owner_user_id: UUID


# ---------------------------------------------------------------- 응답


class OpportunityItem(VersionedModel):
    """목록 항목(테이블·Kanban 카드)."""

    id: UUID
    opportunity_number: str
    name: str
    account: AccountRefOut
    stage: StageRef
    status: OpportunityStatus
    expected_amount: Money | None
    expected_close_date: date | None
    owner: UserRef
    #: 종료(WON·LOST) 기록 시각. 진행 중이면 null
    closed_at: datetime | None
    #: LOST일 때 손실 사유
    loss_reason: CodeRef | None
    #: WON일 때 수락 순공급가액
    won_amount: Money | None
    created_at: datetime
    updated_at: datetime


class OpportunityRelatedCounts(ApiModel):
    """탭 건수(조회자 범위 적용, api §5). 활동·Task·견적 모듈(V4·V6) 전에는 null."""

    activities: int | None
    open_tasks: int | None
    quotations: int | None


class OpportunityDetail(OpportunityItem):
    """단건. 응답 헤더 `ETag`."""

    pipeline_id: UUID
    primary_contact: ContactRef | None
    #: 종료 직전의 진행 단계(재개 기본 복귀 단계). 한 번도 종료되지 않았으면 null
    last_open_stage: StageRef | None
    #: 종료 시 담당자(실적 귀속). 진행 중이면 null
    closed_owner: UserRef | None
    #: Lost 메모
    close_note: str | None
    won_quotation_revision_id: UUID | None
    #: 수락(Won)으로 생긴 ERP 수주 요청 요약(api §5 `integration`). Won이 아니면 null (V6 C-10)
    integration: IntegrationSummary | None
    #: Lead 전환으로 만들어졌으면 원본 Lead
    source_lead_id: UUID | None
    related_counts: OpportunityRelatedCounts
    available_actions: list[AvailableAction]


class StageHistoryEntry(ApiModel):
    """단계·상태 전이와 이관 이력 한 건(시각 오름차순). 조회만으로는 생기지 않는다."""

    id: UUID
    transition: StageTransition
    from_stage: StageRef | None
    to_stage: StageRef
    from_status: OpportunityStatus | None
    to_status: OpportunityStatus
    #: 역행·재개 사유, Lost 메모
    reason: str | None
    loss_reason: CodeRef | None
    #: 전이 후 소유자
    owner: UserRef
    amount: Money | None
    changed_at: datetime
    changed_by: UserRef


class StageHistoryList(ApiModel):
    items: list[StageHistoryEntry]


class StageSummaryItem(ApiModel):
    """단계 하나의 건수·예상 공급가액 합(조회자 범위·같은 필터). 기회가 없는 활성 단계도 0으로 나온다."""

    stage: StageRef
    sort_order: int
    count: int
    expected_amount: Money


class StageSummaryOut(ApiModel):
    """`GET /opportunities/stage-summary`: 목록과 같은 필터·같은 스코프 함수. 건수 합 = 같은 필터 목록의 `total`."""

    currency: str
    items: list[StageSummaryItem]
    total: int
