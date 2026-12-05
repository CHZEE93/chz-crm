"""Lead 상태 전이표 (functional-requirements B1, data-model §3.2 "Lead", api-conventions §3 Lead 행위).

전이표는 이 파일 한 곳에 고정한다. 서비스(전이 명령)·`availableActions`·테스트가 모두 이 표를 쓴다.
HTTP·DB를 모르는 순수 규칙.

| 행위 | 이전 | 이후 | 권한 | 입력 |
|---|---|---|---|---|
| start-contact | NEW | CONTACTING | lead.transition | — |
| qualify | CONTACTING | QUALIFIED | lead.transition | — (NEW에서는 409 `LEAD_STEP_SKIPPED`) |
| disqualify | NEW·CONTACTING·QUALIFIED | DISQUALIFIED | lead.transition | 사유 코드(필수), 메모(코드가 요구하면 필수) |
| reopen | DISQUALIFIED | CONTACTING | lead.reopen(영업 관리자) | 사유(필수) |
| convert | QUALIFIED | CONVERTED(종결) | lead.convert | 전환 입력 |

이관(transfer)은 상태를 바꾸지 않는다. 대상은 열린 Lead(NEW·CONTACTING·QUALIFIED, functional-requirements 화면 규칙 6).
"""

from __future__ import annotations

import enum
from dataclasses import dataclass


class LeadStatus(enum.StrEnum):
    NEW = "NEW"
    CONTACTING = "CONTACTING"
    QUALIFIED = "QUALIFIED"
    CONVERTED = "CONVERTED"
    DISQUALIFIED = "DISQUALIFIED"


LEAD_STATUSES: tuple[str, ...] = tuple(s.value for s in LeadStatus)
#: 열린(진행 중) Lead — 수정·이관 대상
OPEN_STATUSES: frozenset[LeadStatus] = frozenset(
    {LeadStatus.NEW, LeadStatus.CONTACTING, LeadStatus.QUALIFIED}
)


class LeadAction(enum.StrEnum):
    START_CONTACT = "start-contact"
    QUALIFY = "qualify"
    DISQUALIFY = "disqualify"
    REOPEN = "reopen"
    CONVERT = "convert"


@dataclass(frozen=True)
class Transition:
    action: LeadAction
    sources: frozenset[LeadStatus]
    target: LeadStatus
    permission: str


TRANSITIONS: dict[LeadAction, Transition] = {
    t.action: t
    for t in (
        Transition(
            LeadAction.START_CONTACT,
            frozenset({LeadStatus.NEW}),
            LeadStatus.CONTACTING,
            "lead.transition",
        ),
        Transition(
            LeadAction.QUALIFY,
            frozenset({LeadStatus.CONTACTING}),
            LeadStatus.QUALIFIED,
            "lead.transition",
        ),
        Transition(
            LeadAction.DISQUALIFY,
            OPEN_STATUSES,
            LeadStatus.DISQUALIFIED,
            "lead.transition",
        ),
        Transition(
            LeadAction.REOPEN,
            frozenset({LeadStatus.DISQUALIFIED}),
            LeadStatus.CONTACTING,
            "lead.reopen",
        ),
        Transition(
            LeadAction.CONVERT,
            frozenset({LeadStatus.QUALIFIED}),
            LeadStatus.CONVERTED,
            "lead.convert",
        ),
    )
}

#: 거부 사유 코드 (api-conventions §6.2). NEW → QUALIFIED 직행만 따로 구분한다.
STEP_SKIPPED = "LEAD_STEP_SKIPPED"
INVALID_TRANSITION = "INVALID_STATE_TRANSITION"


def rejection(action: LeadAction, current: LeadStatus | str) -> str | None:
    """이 상태에서 이 행위를 할 수 없으면 사유 코드, 할 수 있으면 None."""
    status = LeadStatus(current)
    transition = TRANSITIONS[action]
    if status in transition.sources:
        return None
    if action is LeadAction.QUALIFY and status is LeadStatus.NEW:
        return STEP_SKIPPED
    return INVALID_TRANSITION


def is_open(current: LeadStatus | str) -> bool:
    return LeadStatus(current) in OPEN_STATUSES
