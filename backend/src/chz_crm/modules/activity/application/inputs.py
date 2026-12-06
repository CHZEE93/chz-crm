"""활동·Task 요청의 DB 없는 검증 (`ApiRequest.semantic_errors`용, 요청 본문 camelCase 그대로).

스키마 검증이 실패했을 때 이 검증을 같은 422 응답에 모은다(모든 필드 오류를 한 번에). 서비스(`activities`·`tasks`)가
스키마를 통과한 입력에 대해 같은 규칙으로 다시 판정한다. DB가 필요한 검증(연결 대상 범위·보관·담당자 소속)은 서비스 몫.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from chz_crm.shared.api_model import raw_text

Errors = list[tuple[str, str, str]]

_LINK_KEYS = ("accountId", "contactId", "leadId", "opportunityId")


def _blank(data: Mapping[str, Any], key: str) -> bool:
    """키가 본문에 있고 문자열이 공백뿐이다(누락·타입 오류는 스키마가 낸다)."""
    value = raw_text(data, key)
    return value is not None and not value.strip()


def activity_create(data: Mapping[str, Any]) -> Errors:
    errors: Errors = []
    kind = raw_text(data, "activityType")
    if kind is not None and kind != "NOTE" and kind in ("CALL", "EMAIL", "VISIT", "MEETING"):
        if raw_text(data, "subject") is None or _blank(data, "subject"):
            errors.append(("subject", "REQUIRED", "필수 항목입니다."))
    if kind == "NOTE":
        if raw_text(data, "body") is None or _blank(data, "body"):
            errors.append(("body", "REQUIRED", "메모 내용을 입력해 주세요."))
        if data.get("durationMin") is not None:
            errors.append(("durationMin", "INVALID_VALUE", "메모에는 길이를 쓸 수 없습니다."))
    if not any(data.get(k) for k in _LINK_KEYS):
        errors.append(
            ("accountId", "REQUIRED", "연결할 고객·담당자·Lead·영업기회를 하나 이상 선택해 주세요.")
        )
    return errors


def task_title(data: Mapping[str, Any], *, required: bool) -> Errors:
    if (required or "title" in data) and (raw_text(data, "title") is None or _blank(data, "title")):
        return [("title", "REQUIRED", "필수 항목입니다.")]
    return []


def task_due(data: Mapping[str, Any]) -> Errors:
    has_date, has_time = data.get("dueDate") is not None, data.get("dueAt") is not None
    if not has_date and not has_time:
        return [("dueDate", "REQUIRED", "기한 날짜 또는 시각을 입력해 주세요.")]
    if has_date and has_time:
        return [("dueAt", "INVALID_VALUE", "기한은 날짜와 시각 중 하나만 입력할 수 있습니다.")]
    return []


def task_create(data: Mapping[str, Any]) -> Errors:
    return task_title(data, required=True) + task_due(data)


def task_cancel(data: Mapping[str, Any]) -> Errors:
    if _blank(data, "reason"):
        return [("reason", "REASON_REQUIRED", "취소 사유를 입력해 주세요.")]
    return []
