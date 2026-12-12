"""수주 요청 상태 머신·조치 사유·재시도 정책 (integration-contract §5.0·§5.3, owner-decisions B-3).

이 모듈은 DB·HTTP를 모른다. Worker(전달)·API(재개·매핑 정정)·`availableActions`가 같은 판정을 쓴다.

```
PENDING ─점유→ PROCESSING ─ACCEPTED/DUPLICATE→ SUCCEEDED(종결)
                         ─일시 오류·점유 만료→ RETRYABLE_FAILURE ─next_attempt_at→ PROCESSING
                         ─조치 필요·영구 오류·재시도 소진→ ACTION_REQUIRED
ACTION_REQUIRED·RETRYABLE_FAILURE ─수동 재개(retry)→ PENDING (자동 재시도 횟수 0)
```

**연동 실패가 견적 ACCEPTED·영업기회 WON을 되돌리는 경로는 없다** — 이 상태 머신은 `integration_request`만 바꾼다.
"""

from __future__ import annotations

import enum
from dataclasses import dataclass
from datetime import datetime, timedelta


class RequestStatus(enum.StrEnum):
    PENDING = "PENDING"
    PROCESSING = "PROCESSING"
    SUCCEEDED = "SUCCEEDED"
    RETRYABLE_FAILURE = "RETRYABLE_FAILURE"
    ACTION_REQUIRED = "ACTION_REQUIRED"


class AttemptResult(enum.StrEnum):
    ACCEPTED = "ACCEPTED"
    DUPLICATE = "DUPLICATE"
    RETRYABLE_ERROR = "RETRYABLE_ERROR"
    PERMANENT_ERROR = "PERMANENT_ERROR"
    ACTION_REQUIRED = "ACTION_REQUIRED"
    CLAIM_EXPIRED = "CLAIM_EXPIRED"


class AttemptTrigger(enum.StrEnum):
    AUTO = "AUTO"
    MANUAL_RESUME = "MANUAL_RESUME"


class ActionCode(enum.StrEnum):
    """ACTION_REQUIRED 조치 사유 코드 — integration-contract §5.0 표 6종 그대로(새 코드 없음, v1.0.14)."""

    UNMAPPED_CUSTOMER = "UNMAPPED_CUSTOMER"
    UNMAPPED_ITEM = "UNMAPPED_ITEM"
    UOM_MISMATCH = "UOM_MISMATCH"
    AMOUNT_MISMATCH = "AMOUNT_MISMATCH"
    REJECTED = "REJECTED"
    RETRY_EXHAUSTED = "RETRY_EXHAUSTED"


@dataclass(frozen=True)
class ActionText:
    #: 사용자에게 보일 한 줄
    message: str
    #: 할 일(연동 운영자)
    guidance: str


#: integration-contract §5.0 "ACTION_REQUIRED 조치 사유 코드별 사용자 문구" 표 (출처: Domain Expert V7, 2026-12-09)
ACTION_TEXTS: dict[ActionCode, ActionText] = {
    ActionCode.UNMAPPED_CUSTOMER: ActionText(
        "ERP에서 이 고객을 찾을 수 없습니다.",
        "요청 상세에서 대상 ERP 고객 ID를 확인하고 매핑을 등록·정정한 뒤 같은 요청을 재시도합니다.",
    ),
    ActionCode.UNMAPPED_ITEM: ActionText(
        "ERP에서 견적 품목을 찾을 수 없습니다.",
        "요청 상세의 문제 행에서 대상 Item과 동등한 판매 단위 매핑을 확인·정정하고 같은 요청을 재시도합니다.",
    ),
    ActionCode.UOM_MISMATCH: ActionText(
        "견적의 판매 단위와 ERP 품목 단위가 일치하지 않습니다.",
        "계약 단위와 매핑 단위를 비교해 동등한 ERP 단위로 정정합니다. 수량 변환이 필요하면 조치 필요 상태를 "
        "유지하고 ERP 담당자에게 이관합니다.",
    ),
    ActionCode.AMOUNT_MISMATCH: ActionText(
        "ERP가 계산한 금액이 고객 수락 견적과 일치하지 않습니다.",
        "ERP의 단가·할인·세금·반올림 적용 결과를 수락 견적과 대조합니다. ERP 측 원인을 해소한 뒤 같은 요청을 "
        "재시도합니다. 수락 금액은 그대로 유지합니다.",
    ),
    ActionCode.REJECTED: ActionText(
        "ERP가 수주 요청을 거부했습니다.",
        "요청 상세에서 거부 사유를 확인하고 ERP 담당자와 원인을 해소합니다. 재처리가 가능해지면 같은 요청을 "
        "재시도합니다.",
    ),
    ActionCode.RETRY_EXHAUSTED: ActionText(
        "자동 재시도 3회 후에도 ERP 수주 처리를 완료하지 못했습니다.",
        "연결 상태와 마지막 시도 이력을 확인합니다. 원인 해소 후 같은 요청을 수동 재개합니다. 재개 시 기존 주문 "
        "참조를 먼저 조회합니다.",
    ),
}

#: 표에 없는 사유 코드의 대체 안내(§5.0)
FALLBACK_ACTION_MESSAGE = "수주 요청에 조치가 필요합니다."


def action_text(code: str | None) -> ActionText | None:
    if code is None:
        return None
    try:
        return ACTION_TEXTS[ActionCode(code)]
    except ValueError:
        return ActionText(FALLBACK_ACTION_MESSAGE, "요청 참조로 연동 운영자에게 문의합니다.")


#: Worker가 점유하는 상태(next_attempt_at 도달)
CLAIMABLE = frozenset({RequestStatus.PENDING, RequestStatus.RETRYABLE_FAILURE})
#: 운영자가 수동 재개할 수 있는 상태(§5.3 `actions/retry`)
RESUMABLE = frozenset({RequestStatus.ACTION_REQUIRED, RequestStatus.RETRYABLE_FAILURE})
#: 매핑 정정을 받는 상태. PROCESSING은 Worker가 쥐고 있고(점유 토큰 = `version`), SUCCEEDED는 종결이다.
MAPPING_EDITABLE = frozenset(
    {RequestStatus.PENDING, RequestStatus.RETRYABLE_FAILURE, RequestStatus.ACTION_REQUIRED}
)


@dataclass(frozen=True)
class RetryPolicy:
    """자동 재시도: 최초 실패 후 최대 `max_auto_retries`회(오너 결정 B-3 = 3). 지연은 `backoff_seconds[n-1]`
    (n = 이번 주기의 실패 횟수) + 0~`jitter_seconds` 지터. 점유 만료 회수도 실패 1회로 센다(§5.0)."""

    max_auto_retries: int = 3
    backoff_seconds: tuple[int, ...] = (60, 300, 900)
    jitter_seconds: int = 0
    claim_timeout_seconds: int = 300

    def __post_init__(self) -> None:
        if len(self.backoff_seconds) < self.max_auto_retries:
            raise ValueError("backoff_seconds는 max_auto_retries 이상이어야 한다")

    def exhausted(self, failures: int) -> bool:
        """이번 주기 실패 횟수(`auto_attempts`, 이번 실패 포함)로 자동 재시도가 다 됐는지."""
        return failures > self.max_auto_retries

    def next_attempt_at(self, now: datetime, failures: int, jitter: int = 0) -> datetime:
        """`failures`번째 실패(1부터) 뒤 다음 시도 시각. `jitter`는 0~`jitter_seconds`(호출하는 쪽이 고른다)."""
        if not 1 <= failures <= self.max_auto_retries:
            raise ValueError(f"재시도 지연은 1~{self.max_auto_retries}번째 실패에만: {failures}")
        if not 0 <= jitter <= self.jitter_seconds:
            raise ValueError(f"지터 범위 밖: {jitter}")
        return now + timedelta(seconds=self.backoff_seconds[failures - 1] + jitter)

    def claim_expires_at(self, now: datetime) -> datetime:
        return now + timedelta(seconds=self.claim_timeout_seconds)


def block_reason_retry(status: str) -> str | None:
    """수동 재개 불가 사유(409 코드). SUCCEEDED·PROCESSING·PENDING = `INTEGRATION_NOT_RETRYABLE`."""
    return None if status in RESUMABLE else "INTEGRATION_NOT_RETRYABLE"


def block_reason_mapping(status: str) -> str | None:
    """매핑 정정 불가 사유. Worker가 처리 중(PROCESSING)이거나 종결(SUCCEEDED)이면 `INTEGRATION_NOT_RETRYABLE`."""
    return None if status in MAPPING_EDITABLE else "INTEGRATION_NOT_RETRYABLE"
