"""활동·Task 오류 응답 (api-conventions §6.2 409 코드, §6.3 422). 등록된 코드만 쓴다(`shared.error_codes`)."""

from __future__ import annotations

from collections.abc import Iterable

from chz_crm.shared.errors import ApiError, FieldError, RelatedRef


def validation_errors(items: Iterable[tuple[str, str, str]]) -> ApiError:
    """모든 필드 오류를 한 번에 422 `errors[]`로."""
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


def task_closed() -> ApiError:
    """완료·취소된 Task 조작 — 다시 해야 하면 원본을 참조하는 새 Task를 만든다."""
    return ApiError(
        409,
        "TASK_CLOSED",
        "Conflict",
        detail="이미 완료되었거나 취소된 작업은 바꿀 수 없습니다. 다시 해야 하면 새 작업을 만들어 주세요.",
        next_action="CREATE_FOLLOW_UP",
    )


def task_target_closed(detail: str, related: Iterable[RelatedRef] = ()) -> ApiError:
    """종결된 Lead·영업기회에 새 Task를 연결하려 함(409). 진행 중인 대상에 등록한다."""
    return ApiError(
        409,
        "TASK_TARGET_CLOSED",
        "Conflict",
        detail=detail,
        next_action="CHOOSE_OPEN_TARGET",
        related=list(related),
    )
