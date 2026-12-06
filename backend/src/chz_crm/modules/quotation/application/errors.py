"""견적 오류 응답 (api-conventions §6.2·§6.3). 등록된 코드만 쓴다(`shared.error_codes`).

쓰는 코드: 409 `SECOND_QUOTATION_LINEAGE`(`OPEN_EXISTING`), `QUOTATION_NOT_EDITABLE`(`REVISE`), `NOT_LATEST_REVISION`
(`OPEN_LATEST`), `INVALID_STATE_TRANSITION`(종결 기회·개정할 수 없는 상태, `RELOAD`), C-09: `QUOTATION_EXPIRED`
(`REVISE`, 만료 기록 커밋 — `transitions`), `SELF_DECISION_FORBIDDEN`, `STAGE_NOT_ALLOWED`(`CHANGE_STAGE`),
`OPEN_QUOTATION_EXISTS`(sales가 낸다), 422 `VALIDATION_ERROR`.
고객 연결 오류(`ACCOUNT_ARCHIVED`·`CONTACT_NOT_IN_ACCOUNT`)는 customer가 낸다.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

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


def opportunity_closed() -> ApiError:
    """성공·실패로 종결된 기회에서는 견적 작성·개정·수정을 거부한다(DE 화면 규칙 4)."""
    return ApiError(
        409,
        "INVALID_STATE_TRANSITION",
        "Conflict",
        detail="종결된 영업기회에서는 견적을 작성·수정·개정할 수 없습니다.",
        next_action="RELOAD",
    )


def second_lineage(existing: Any | None, *, visible: bool) -> ApiError:
    """기회당 계보 1개(DE A-5). 조회 범위 안이면 `related`에 기존 계보."""
    related = (
        [RelatedRef(type="quotation", id=str(existing.id), label=existing.quote_number)]
        if existing is not None and visible
        else []
    )
    return ApiError(
        409,
        "SECOND_QUOTATION_LINEAGE",
        "Conflict",
        detail="이 영업기회에는 이미 견적이 있습니다. 기존 견적에서 개정하세요.",
        next_action="OPEN_EXISTING",
        related=related,
    )


def not_latest(quotation: Any) -> ApiError:
    return ApiError(
        409,
        "NOT_LATEST_REVISION",
        "Conflict",
        detail=f"최신 개정은 개정 {quotation.latest_revision_no}입니다.",
        next_action="OPEN_LATEST",
        related=[
            RelatedRef(
                type="quotation",
                id=str(quotation.id),
                label=f"{quotation.quote_number} v{quotation.latest_revision_no}",
            )
        ],
    )


def not_editable() -> ApiError:
    return ApiError(
        409,
        "QUOTATION_NOT_EDITABLE",
        "Conflict",
        detail="작성중(DRAFT) 개정만 수정할 수 있습니다.",
        next_action="REVISE",
    )


def transition_not_allowed(status: str, opportunity_status: str) -> ApiError:
    """전이표 밖이거나(먼저 커밋된 경합 포함) 종결된 기회의 견적."""
    detail = (
        "종결된 영업기회의 견적은 상태를 바꿀 수 없습니다."
        if opportunity_status != "OPEN"
        else f"현재 상태({status})에서는 이 행위를 할 수 없습니다."
    )
    return ApiError(
        409, "INVALID_STATE_TRANSITION", "Conflict", detail=detail, next_action="RELOAD"
    )


def already_accepted(quotation: Any) -> ApiError:
    """이미 수락된 개정에 다른 입력으로 수락(rules §7 업무 멱등). `related`에 견적(조회한 사람은 범위 안)."""
    return ApiError(
        409,
        "ALREADY_ACCEPTED",
        "Conflict",
        detail="이미 다른 내용으로 수락이 기록된 견적입니다.",
        next_action="OPEN_RESULT",
        related=[
            RelatedRef(
                type="quotation",
                id=str(quotation.id),
                label=f"{quotation.quote_number} v{quotation.latest_revision_no}",
            )
        ],
    )


def self_decision() -> ApiError:
    """자기 결정 금지(dm §3.3, V-09): 제출자 본인은 승인·반려할 수 없다(제출자는 철회를 쓴다)."""
    return ApiError(
        409,
        "SELF_DECISION_FORBIDDEN",
        "Conflict",
        detail="본인이 제출한 견적은 승인·반려할 수 없습니다.",
    )


def stage_not_allowed() -> ApiError:
    return ApiError(
        409,
        "STAGE_NOT_ALLOWED",
        "Conflict",
        detail="영업기회를 제안 또는 협상 단계로 옮긴 뒤 발송해 주세요.",
        next_action="CHANGE_STAGE",
    )


def not_revisable(status: str) -> ApiError:
    detail = (
        "작성중(DRAFT) 개정은 새 개정 없이 그대로 수정합니다."
        if status == "DRAFT"
        else f"현재 상태({status})에서는 새 개정을 만들 수 없습니다."
    )
    return ApiError(
        409, "INVALID_STATE_TRANSITION", "Conflict", detail=detail, next_action="RELOAD"
    )
