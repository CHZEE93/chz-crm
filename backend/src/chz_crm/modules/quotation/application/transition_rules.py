"""견적 개정 전이표와 판정 함수 (data-model §3.3 단일본, V6 C-09). DB를 모르는 순수 함수.

**실제 요청의 거부(`transitions.apply`)와 `availableActions`(`present`)가 같은 함수를 쓴다** — 규칙이 한 곳에만 있다
(api §3.1). 사유 코드는 api §6.2의 409 코드(+ 제출 검증의 422 업무 코드)다.

| 행위 | 저장 상태(전) | 저장 상태(후) | 권한 |
|---|---|---|---|
| submit | DRAFT | PENDING_APPROVAL | `quotation.submit` |
| approve | PENDING_APPROVAL | APPROVED | `quotation.approve` (제출자 본인 불가) |
| reject | PENDING_APPROVAL | REJECTED | `quotation.approve` (제출자 본인 불가, 사유) |
| send | APPROVED | SENT | `quotation.send` (기회 단계 `allows_quote_send`) |
| accept (C-10) | SENT | ACCEPTED | `quotation.accept` (증빙, 수락·Won·수주 요청 한 트랜잭션) |
| decline | SENT | DECLINED | `quotation.accept` (사유) |
| withdraw | DRAFT·PENDING_APPROVAL·APPROVED·SENT | WITHDRAWN | `quotation.withdraw` (사유) |
| (만료) | PENDING_APPROVAL·APPROVED·SENT | EXPIRED | 첫 변경 명령이 기록 |

판정 순서(첫 사유): 최신 개정 아님 `NOT_LATEST_REVISION` → 만료(유효 상태 EXPIRED) `QUOTATION_EXPIRED` →
종결 기회 또는 전이표 밖 `INVALID_STATE_TRANSITION` → 자기 결정 `SELF_DECISION_FORBIDDEN` → 발송 단계
`STAGE_NOT_ALLOWED` → 제출 검증(`VALID_UNTIL_PASSED` → `INACTIVE_PRODUCT` → 그 밖 `QUOTATION_INCOMPLETE`).
DRAFT는 만료 전이가 없다(유효일이 지나면 제출만 422 `VALID_UNTIL_PASSED`).
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

from chz_crm.modules.quotation.infrastructure.models import (
    ACCEPTED,
    APPROVED,
    DECLINED,
    DRAFT,
    EXPIRED,
    EXPIRING_STATUSES,
    PENDING_APPROVAL,
    REJECTED,
    REVISABLE_STATUSES,
    SENT,
    WITHDRAWN,
)

SUBMIT = "submit"
APPROVE = "approve"
REJECT = "reject"
SEND = "send"
ACCEPT = "accept"
DECLINE = "decline"
WITHDRAW = "withdraw"
REVISE = "revise"

#: 전이 행위 → (허용 저장 상태, 결과 상태, 권한)
TRANSITIONS: dict[str, tuple[tuple[str, ...], str, str]] = {
    SUBMIT: ((DRAFT,), PENDING_APPROVAL, "quotation.submit"),
    APPROVE: ((PENDING_APPROVAL,), APPROVED, "quotation.approve"),
    REJECT: ((PENDING_APPROVAL,), REJECTED, "quotation.approve"),
    SEND: ((APPROVED,), SENT, "quotation.send"),
    ACCEPT: ((SENT,), ACCEPTED, "quotation.accept"),
    DECLINE: ((SENT,), DECLINED, "quotation.accept"),
    WITHDRAW: ((DRAFT, PENDING_APPROVAL, APPROVED, SENT), WITHDRAWN, "quotation.withdraw"),
}
#: availableActions에 나오는 순서
TRANSITION_ACTIONS: tuple[str, ...] = (SUBMIT, APPROVE, REJECT, SEND, ACCEPT, DECLINE, WITHDRAW)

NOT_LATEST_REVISION = "NOT_LATEST_REVISION"
QUOTATION_EXPIRED = "QUOTATION_EXPIRED"
INVALID_STATE_TRANSITION = "INVALID_STATE_TRANSITION"
SELF_DECISION_FORBIDDEN = "SELF_DECISION_FORBIDDEN"
STAGE_NOT_ALLOWED = "STAGE_NOT_ALLOWED"
VALID_UNTIL_PASSED = "VALID_UNTIL_PASSED"
INACTIVE_PRODUCT = "INACTIVE_PRODUCT"
QUOTATION_INCOMPLETE = "QUOTATION_INCOMPLETE"


def is_expired(status: str, expires_at: datetime, now: datetime) -> bool:
    """유효 상태가 EXPIRED인가: 이미 기록된 EXPIRED, 또는 PENDING_APPROVAL·APPROVED·SENT이고 `now >= expires_at`."""
    return status == EXPIRED or (status in EXPIRING_STATUSES and now >= expires_at)


def needs_expiry_record(status: str, expires_at: datetime, now: datetime) -> bool:
    """만료를 아직 기록하지 않은 만료본(첫 변경 명령이 1회 기록한다)."""
    return status in EXPIRING_STATUSES and now >= expires_at


@dataclass(frozen=True)
class SubmitProblem:
    field: str
    code: str
    message: str


@dataclass(frozen=True)
class Facts:
    """판정 입력. 서비스는 잠근 뒤 읽은 값으로, 조회는 읽은 값으로 만든다."""

    is_latest: bool
    status: str
    expired: bool
    opportunity_open: bool
    stage_allows_send: bool
    #: 행위자 = 제출자
    self_decision: bool
    #: 제출 검증 문제(제출 판정에만 쓴다)
    submit_problems: Sequence[SubmitProblem] = ()


def submit_reason(problems: Sequence[SubmitProblem]) -> str | None:
    if not problems:
        return None
    codes = {p.code for p in problems}
    for code in (VALID_UNTIL_PASSED, INACTIVE_PRODUCT):
        if code in codes:
            return code
    return QUOTATION_INCOMPLETE  # 라인 0건·필수 누락·한도 초과 등(범용 VALIDATION_ERROR는 사유로 쓰지 않는다)


def block_reason(action: str, facts: Facts) -> str | None:
    """전이 행위가 지금 안 되는 첫 사유(된다면 None). 권한은 여기서 보지 않는다(호출자가 거른다)."""
    allowed_from, _, _ = TRANSITIONS[action]
    if not facts.is_latest:
        return NOT_LATEST_REVISION
    if facts.expired:
        return QUOTATION_EXPIRED
    if not facts.opportunity_open or facts.status not in allowed_from:
        return INVALID_STATE_TRANSITION
    if action in (APPROVE, REJECT) and facts.self_decision:
        return SELF_DECISION_FORBIDDEN
    if action == SEND and not facts.stage_allows_send:
        return STAGE_NOT_ALLOWED
    if action == SUBMIT:
        return submit_reason(facts.submit_problems)
    return None


def revise_reason(facts: Facts) -> str | None:
    """새 개정: 최신 개정이 종결(REJECTED·WITHDRAWN·DECLINED·EXPIRED)이거나 SENT(즉시 개정)이거나 만료본."""
    if not facts.is_latest:
        return NOT_LATEST_REVISION
    if not facts.opportunity_open:
        return INVALID_STATE_TRANSITION
    if facts.status in REVISABLE_STATUSES or facts.status == SENT or facts.expired:
        return None
    return INVALID_STATE_TRANSITION
