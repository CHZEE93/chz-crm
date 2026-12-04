"""customer 오류 응답 (api-conventions §6.2 409 코드, §6.3 422). 등록된 코드만 쓴다(`shared.error_codes`)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from chz_crm.shared.errors import ApiError, FieldError, RelatedRef

#: 접근 제한 후보 안내(행·건수·신호 유형·식별 정보 없음 — PM 조정 1, DE 인수 기준 A)
RESTRICTED_MESSAGE = (
    "확인이 필요한 유사 고객이 있을 수 있습니다. 운영 관리자에게 확인을 요청하세요."
)


def validation_error(field: str, code: str, message: str) -> ApiError:
    return validation_errors([(field, code, message)])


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


def account_archived() -> ApiError:
    return ApiError(
        409,
        "ACCOUNT_ARCHIVED",
        "Conflict",
        detail="보관된 고객입니다. 활성 고객을 선택하거나 운영 관리자에게 재활성화를 요청하세요.",
        next_action="CHOOSE_ACTIVE_ACCOUNT",
    )


def invalid_transition(detail: str) -> ApiError:
    return ApiError(
        409, "INVALID_STATE_TRANSITION", "Conflict", detail=detail, next_action="RELOAD"
    )


def contact_not_in_account() -> ApiError:
    return ApiError(
        409,
        "CONTACT_NOT_IN_ACCOUNT",
        "Conflict",
        detail="선택한 담당자는 이 고객의 활성 담당자가 아닙니다.",
        next_action="CHOOSE_CONTACT",
    )


def account_has_open_work(related: Iterable[Mapping[str, str]]) -> ApiError:
    return ApiError(
        409,
        "ACCOUNT_HAS_OPEN_WORK",
        "Conflict",
        detail="열린 영업기회나 진행 중인 견적이 있어 보관할 수 없습니다. 먼저 정리해 주세요.",
        next_action="RESOLVE_OPEN_WORK",
        related=[RelatedRef(type=r["type"], id=r["id"], label=r["label"]) for r in related],
    )


def duplicate_account(candidates: list[dict[str, Any]]) -> ApiError:
    return ApiError(
        409,
        "DUPLICATE_ACCOUNT",
        "Conflict",
        detail="같은 등록번호의 고객이 있습니다. 기존 고객을 선택해 주세요.",
        next_action="SELECT_EXISTING",
        extensions={"candidates": candidates},
    )


def duplicate_requires_admin() -> ApiError:
    """제한 후보: 일반 문구 + traceId만(본문에 행·건수·식별 정보 없음)."""
    return ApiError(
        409,
        "DUPLICATE_REQUIRES_ADMIN",
        "Conflict",
        detail=RESTRICTED_MESSAGE,
        next_action="CONTACT_ADMIN",
    )
