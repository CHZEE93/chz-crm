"""영업기회 전이표 (DE 인수 기준 B, dm §3.2 영업기회, ADR-007). HTTP·DB를 모르는 순수 규칙.

| 현재 | 허용 전이 | 조건 |
|---|---|---|
| OPEN | 다른 활성 진행 단계(change-stage) | 역행(앞 순서 단계)은 사유 필수 |
| OPEN | LOST(lose) | 손실 사유 필수, `requires_note` 코드는 메모 필수 |
| OPEN | WON | 견적 수락 트랜잭션의 `mark_won`만 (API 행위 없음) |
| LOST | 직전 진행 단계(reopen) | 영업 관리자(권한) + 사유. 직전 단계가 비활성이면 활성 진행 단계를 지정 |
| WON | 없음 | 거부 |

- 로직은 단계 `category`·`sort_order`·`is_active`에 건다 — 표시명(`label`)에 걸지 않는다(ADR-007).
- 이관(transfer)은 상태와 무관하게 허용한다(종료 기회도 — 실적은 `closed_owner_user_id`에 남는다, DE 인수 기준 F).
- 일반 수정(PATCH)은 진행 중(OPEN)만. 종결된 기회는 읽기 전용(DE B4 "Won 수정 차단", 화면 §5).
- 규칙 위반은 `RuleViolation`: `field`가 없으면 409 `INVALID_STATE_TRANSITION`, 있으면 422 필드 오류.
- `availableActions`(api §3.1)도 이 함수들로 만든다 — 규칙은 서버 한 곳에만.
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

OPEN = "OPEN"
WON = "WON"
LOST = "LOST"

ADVANCE = "ADVANCE"
REGRESS = "REGRESS"

INVALID_STATE_TRANSITION = "INVALID_STATE_TRANSITION"


@dataclass(frozen=True)
class StageInfo:
    id: UUID
    stage_key: str
    category: str
    sort_order: int
    is_active: bool


class RuleViolation(Exception):
    """전이표 위반. `field`가 있으면 입력 오류(422 `errors[]`), 없으면 상태 충돌(409)."""

    def __init__(self, message: str, *, field: str | None = None, code: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.field = field
        self.code = code or INVALID_STATE_TRANSITION


def _closed_message(status: str) -> str:
    if status == WON:
        return "수주(성공)한 영업기회는 바꿀 수 없습니다."
    return "실패(Lost) 처리된 영업기회입니다. 영업 관리자가 재개한 뒤 진행할 수 있습니다."


def require_open(status: str) -> None:
    """진행 중(OPEN)에서만 가능한 행위(수정·단계 이동·Lost·Won)."""
    if status != OPEN:
        raise RuleViolation(_closed_message(status))


def _text(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def plan_stage_change(
    status: str, current: StageInfo, target: StageInfo, reason: str | None
) -> str:
    """OPEN 단계 간 이동. 앞 순서로 가면 역행(사유 필수). `ADVANCE`·`REGRESS`를 돌려준다."""
    require_open(status)
    if target.category != OPEN:
        raise RuleViolation(
            "성공은 견적 수락으로, 실패는 실패 처리로만 바꿀 수 있습니다.",
            field="stageId",
            code="INVALID_CHOICE",
        )
    if not target.is_active:
        raise RuleViolation(
            "사용하지 않는 단계로는 옮길 수 없습니다.", field="stageId", code="INVALID_CHOICE"
        )
    if target.id == current.id:
        raise RuleViolation("이미 그 단계에 있습니다.")
    if (target.sort_order, target.stage_key) < (current.sort_order, current.stage_key):
        if _text(reason) is None:
            raise RuleViolation(
                "이전 단계로 되돌리려면 사유를 입력해 주세요.",
                field="reason",
                code="REASON_REQUIRED",
            )
        return REGRESS
    return ADVANCE


def check_lose(status: str, *, requires_note: bool, note: str | None) -> None:
    """OPEN → LOST. 손실 사유 코드 검증은 호출자(코드셋·활성)가 먼저 한다."""
    require_open(status)
    if requires_note and _text(note) is None:
        raise RuleViolation(
            "선택한 실패 사유는 메모가 필요합니다.", field="note", code="NOTE_REQUIRED"
        )


def plan_reopen(
    status: str,
    *,
    last_open: StageInfo | None,
    target: StageInfo | None,
    reason: str | None,
) -> StageInfo:
    """LOST → 직전 진행 단계. 직전 단계가 없거나 비활성이면 `targetStageId`(활성 진행 단계) 필수.

    직전 단계가 활성이면 그 단계로만 돌아간다(DE 인수 기준 B 전이표). `targetStageId`를 보냈다면 같은 단계여야 한다.
    """
    if status != LOST:
        if status == WON:
            raise RuleViolation(_closed_message(WON))
        raise RuleViolation("실패(Lost) 처리된 영업기회만 재개할 수 있습니다.")
    if _text(reason) is None:
        raise RuleViolation("재개 사유를 입력해 주세요.", field="reason", code="REASON_REQUIRED")
    if last_open is not None and last_open.is_active and last_open.category == OPEN:
        if target is not None and target.id != last_open.id:
            raise RuleViolation(
                "직전 진행 단계로만 재개할 수 있습니다.",
                field="targetStageId",
                code="INVALID_CHOICE",
            )
        return last_open
    if target is None:
        raise RuleViolation(
            "직전 진행 단계를 쓸 수 없습니다. 재개할 진행 단계를 선택해 주세요.",
            field="targetStageId",
            code="REQUIRED",
        )
    if target.category != OPEN or not target.is_active:
        raise RuleViolation(
            "활성 진행 단계만 선택할 수 있습니다.", field="targetStageId", code="INVALID_CHOICE"
        )
    return target


def check_win(status: str) -> None:
    """OPEN → WON (견적 수락 트랜잭션 전용)."""
    require_open(status)


def blocked_reason(action: str, status: str) -> str | None:
    """`availableActions`의 `enabled: false` 사유(상태만 보는 판단). 없으면 None(가능)."""
    if action in ("update", "change-stage", "lose"):
        return None if status == OPEN else INVALID_STATE_TRANSITION
    if action == "reopen":
        return None if status == LOST else INVALID_STATE_TRANSITION
    if action == "transfer":
        return None
    raise ValueError(f"알 수 없는 행위: {action}")


#: 단건 응답 `availableActions`의 행위와 권한 (api §3.1). `win`은 없다(Won은 견적 수락의 결과).
ACTION_PERMISSIONS: tuple[tuple[str, str], ...] = (
    ("update", "opportunity.update"),
    ("change-stage", "opportunity.change_stage"),
    ("lose", "opportunity.lose"),
    ("reopen", "opportunity.reopen"),
    ("transfer", "opportunity.transfer"),
)
