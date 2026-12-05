"""Lead 오류 응답 (api-conventions §6.2 409 코드, §6.3 422). 등록된 코드만 쓴다(`shared.error_codes`)."""

from __future__ import annotations

from collections.abc import Iterable

from chz_crm.modules.sales.domain.lead_states import STEP_SKIPPED
from chz_crm.shared.errors import ApiError, FieldError, RelatedRef

_TRANSITION_DETAIL = "현재 상태에서는 할 수 없는 작업입니다. 최신 상태를 확인해 주세요."


def validation_errors(items: Iterable[tuple[str, str, str]]) -> ApiError:
    errors = [FieldError(field=f, code=c, message=m) for f, c, m in items]
    return ApiError(
        422,
        "VALIDATION_ERROR",
        "Validation failed",
        detail=f"{len(errors)}개 항목을 확인해 주세요.",
        errors=errors,
        next_action="FIX_FIELDS",
    )


def validation_error(field: str, code: str, message: str) -> ApiError:
    return validation_errors([(field, code, message)])


def transition_rejected(code: str, detail: str | None = None) -> ApiError:
    """전이표 거부: NEW → QUALIFIED 직행은 `LEAD_STEP_SKIPPED`, 그 밖은 `INVALID_STATE_TRANSITION`."""
    if code == STEP_SKIPPED:
        return ApiError(
            409,
            STEP_SKIPPED,
            "Conflict",
            detail="신규 Lead는 먼저 접촉을 시작해야 적격으로 바꿀 수 있습니다.",
            next_action="START_CONTACT",
        )
    return ApiError(
        409,
        "INVALID_STATE_TRANSITION",
        "Conflict",
        detail=detail or _TRANSITION_DETAIL,
        next_action="RELOAD",
    )


def already_converted(related: Iterable[RelatedRef]) -> ApiError:
    """다른 입력으로 이미 전환된 Lead (rules §7). `related`에는 조회자 권한 안의 결과만."""
    return ApiError(
        409,
        "ALREADY_CONVERTED",
        "Conflict",
        detail="이미 다른 내용으로 전환된 Lead입니다. 전환 결과를 확인해 주세요.",
        next_action="OPEN_RESULT",
        related=list(related),
    )
