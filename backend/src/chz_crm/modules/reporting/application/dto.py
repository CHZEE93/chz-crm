"""대시보드 집계 응답 스키마 (api-conventions §10, data-model §5, V8 C-13). 금액은 Money(통화 + 고정 자릿수 문자열)."""

from __future__ import annotations

from datetime import date, datetime
from uuid import UUID

from chz_crm.shared.api_model import ApiModel, UserRef
from chz_crm.shared.decimals import Money

#: 지표 정의 코드 (응답 `definition`, 정의 본문은 dm §5)
PIPELINE_DEFINITION = "PIPELINE_OPEN_BY_EXPECTED_CLOSE_V1"
CLOSE_DEFINITION = "CLOSED_BY_CLOSED_AT_V1"
OWNER_DEFINITION = "OWNER_CLOSED_OWNER_V1"
QUOTATION_DEFINITION = "QUOTATION_LATEST_EFFECTIVE_STATUS_V1"


class ReportMeta(ApiModel):
    """모든 집계 응답의 머리: 계산 시각(서버 Clock)과 지표 정의 코드."""

    as_of: datetime
    definition: str


class StageSummary(ApiModel):
    stage_id: UUID
    stage_key: str
    label: str
    sort_order: int
    count: int
    #: 통화별 금액 합(기회는 기업 기준 통화 하나). 건수 0이어도 0 금액을 담는다.
    amounts: list[Money]


class PipelineSummary(ReportMeta):
    """진행(OPEN) 기회의 단계별 건수·예상 금액. `from`/`to` = 예상 수주일(양끝 포함)."""

    period_from: date | None
    period_to: date | None
    stages: list[StageSummary]
    total_count: int
    total_amounts: list[Money]


class LossReasonSummary(ApiModel):
    code_id: UUID
    code: str
    label: str
    count: int


class ClosedBucket(ApiModel):
    count: int
    amounts: list[Money]


class CloseSummary(ReportMeta):
    """기간 내 종료(`closed_at`, 기업 시간대 양끝 포함) Won·Lost. 성공률 = Won/(Won+Lost), 분모 0이면 null"""

    period_from: date | None
    period_to: date | None
    won: ClosedBucket
    lost: ClosedBucket
    success_rate: str | None
    lost_reasons: list[LossReasonSummary]


class OwnerPerformance(ApiModel):
    user: UserRef
    won_count: int
    won_amounts: list[Money]
    open_count: int


class OwnerSummary(ReportMeta):
    """담당자별 Won(종료 시 담당자, 기간 내 종료)과 현재 진행 건수(기간 무관)."""

    period_from: date | None
    period_to: date | None
    owners: list[OwnerPerformance]


class QuotationStatusCount(ApiModel):
    status: str
    count: int


class QuotationSummary(ReportMeta):
    """계보별 최신 개정의 유효 상태(만료 반영)별 건수. 현재 스냅샷, 날짜 필터 없음. 모든 상태를 담는다."""

    statuses: list[QuotationStatusCount]
    total_count: int
