"""영업기회 오류 응답 (api-conventions §6.2·§6.3). 등록된 코드만 쓴다(`shared.error_codes`).

쓰는 코드: 409 `INVALID_STATE_TRANSITION`(전이표 위반·먼저 커밋된 경합), 422 `VALIDATION_ERROR` +
`errors[].code`(`REQUIRED`·`REASON_REQUIRED`·`NOTE_REQUIRED`·`INVALID_CHOICE`·`AMOUNT_LIMIT_EXCEEDED`).
고객 연결 오류(`ACCOUNT_ARCHIVED`·`CONTACT_NOT_IN_ACCOUNT`)는 customer, 배정 오류(`INACTIVE_ASSIGNEE`)는 iam이 낸다.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping

from chz_crm.modules.sales.domain.opportunity_rules import RuleViolation
from chz_crm.shared.errors import ApiError, FieldError, RelatedRef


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


def invalid_transition(detail: str) -> ApiError:
    return ApiError(
        409, "INVALID_STATE_TRANSITION", "Conflict", detail=detail, next_action="RELOAD"
    )


def open_quotation_exists(related: Iterable[Mapping[str, str]]) -> ApiError:
    """Lost 전 유효 미결 견적(PENDING_APPROVAL·APPROVED·SENT)이 있고 `withdrawQuotation`이 없다(DE B4, api §6.2)."""
    return ApiError(
        409,
        "OPEN_QUOTATION_EXISTS",
        "Conflict",
        detail="진행 중인 견적이 있습니다. 견적을 함께 철회하거나 먼저 정리해 주세요.",
        next_action="WITHDRAW_QUOTATION",
        related=[RelatedRef(type=r["type"], id=r["id"], label=r["label"]) for r in related],
    )


def from_rule(violation: RuleViolation, *, field_prefix: str = "") -> ApiError:
    """전이표 위반 → 409(상태) 또는 422(입력 필드)."""
    if violation.field is None:
        return invalid_transition(violation.message)
    return validation_error(f"{field_prefix}{violation.field}", violation.code, violation.message)
