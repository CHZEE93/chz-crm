"""Lead 입력의 DB 없는 검증 — 서비스(`leads`)와 요청 모델(`lead_dto.semantic_errors`)이 같이 쓴다.

스키마 오류와 서비스 오류를 한 응답에 모으려면 같은 규칙을 한 곳에 둬야 어긋나지 않는다(V3-BE-b).
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from chz_crm.shared.api_model import raw_text

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE = re.compile(r"^[0-9+()\-.\s]+$")

Errors = list[tuple[str, str, str]]


def clean(raw: str | None) -> str | None:
    """앞뒤 공백 정리. 비면 None."""
    if raw is None:
        return None
    value = raw.strip()
    return value or None


def check_company_name(errors: Errors, raw: str | None) -> str | None:
    value = clean(raw)
    if value is None:
        errors.append(("companyName", "REQUIRED", "필수 항목입니다."))
    return value


def check_email(errors: Errors, raw: str | None) -> str | None:
    value = clean(raw)
    if value is not None and not _EMAIL.match(value):
        errors.append(("email", "INVALID_FORMAT", "이메일 형식이 아닙니다."))
    return value


def check_phone(errors: Errors, raw: str | None) -> str | None:
    value = clean(raw)
    if value is not None and not _PHONE.match(value):
        errors.append(("phone", "INVALID_FORMAT", "전화번호에 쓸 수 없는 문자가 있습니다."))
    return value


def semantic_errors(data: Mapping[str, Any], *, require_name: bool) -> Errors:
    """요청 본문(camelCase)의 DB 없는 검증. 등록은 `companyName` 필수, 수정은 보낸 필드만."""
    errors: Errors = []
    if require_name or "companyName" in data:
        check_company_name(errors, raw_text(data, "companyName"))
    check_email(errors, raw_text(data, "email"))
    check_phone(errors, raw_text(data, "phone"))
    return errors
