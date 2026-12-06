"""요청 값 정규화 → 저장 값 (dm §3.2). 오류는 필드 경로와 함께 모아 422로 낸다."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from chz_crm.modules.customer.application.errors import validation_errors
from chz_crm.modules.customer.domain import normalization as norm
from chz_crm.modules.customer.domain.normalization import RegistrationNoError
from chz_crm.shared.api_model import raw_text

_MESSAGES = {
    "REQUIRED": "필수 항목입니다.",
    "INVALID_CHOICE": "이 관할에서 쓸 수 없는 식별자 유형입니다.",
    "REGISTRATION_NO_INVALID_CHAR": "이 유형에서 쓸 수 없는 문자가 있습니다.",
    "TOO_LONG": "정규화한 번호가 너무 깁니다.",
    "DOMAIN": "웹 도메인 형식이 아닙니다.",
    "PHONE": "전화번호에 쓸 수 없는 문자가 있습니다.",
    "EMAIL": "이메일 형식이 아닙니다.",
}


@dataclass(frozen=True)
class Registration:
    jurisdiction: str
    type: str
    raw: str
    normalized: str


@dataclass
class Collector:
    """필드 오류를 모은다. 하나라도 있으면 `raise_if_any`가 422를 던진다."""

    errors: list[tuple[str, str, str]] = field(default_factory=list)

    def add(self, path: str, code: str, message_key: str | None = None) -> None:
        self.errors.append((path, code, _MESSAGES[message_key or code]))

    def raise_if_any(self) -> None:
        if self.errors:
            raise validation_errors(self.errors)


def registration(
    errors: Collector, jurisdiction: str | None, type_code: str | None, number: str | None
) -> Registration | None:
    """등록번호 3칸: 모두 비었으면 None, 일부만 있으면 빠진 칸 `REQUIRED`."""
    values = {"jurisdiction": jurisdiction, "registrationType": type_code, "registrationNo": number}
    if all(v is None for v in values.values()):
        return None
    missing = [k for k, v in values.items() if v is None]
    for key in missing:
        errors.add(key, "REQUIRED")
    if missing:
        return None
    if jurisdiction is None or type_code is None or number is None:  # pragma: no cover
        return None
    spec = norm.registration_type(jurisdiction, type_code)
    if spec is None:
        errors.add("registrationType", "INVALID_CHOICE")
        return None
    try:
        normalized = spec.normalize(number)
    except RegistrationNoError:
        errors.add("registrationNo", "REGISTRATION_NO_INVALID_CHAR")
        return None
    if len(normalized) > spec.max_length:
        errors.add("registrationNo", "TOO_LONG")
        return None
    return Registration(jurisdiction, type_code, number.strip(), normalized)


def domain(errors: Collector, raw: str | None, path: str = "websiteDomain") -> str | None:
    if raw is None:
        return None
    try:
        return norm.normalize_domain(raw)
    except norm.DomainError:
        errors.add(path, "INVALID_FORMAT", "DOMAIN")
        return None


def phone(errors: Collector, raw: str | None, path: str = "phone") -> tuple[str | None, str | None]:
    """(입력 표시값, E.164 또는 None)."""
    if raw is None:
        return None, None
    try:
        return raw.strip(), norm.normalize_phone(raw)
    except norm.PhoneError:
        errors.add(path, "INVALID_FORMAT", "PHONE")
        return None, None


def email(
    errors: Collector, raw: str | None, path: str = "businessEmail"
) -> tuple[str | None, str | None]:
    if raw is None:
        return None, None
    try:
        return raw.strip(), norm.normalize_email(raw)
    except norm.EmailError:
        errors.add(path, "INVALID_FORMAT", "EMAIL")
        return None, None


def text(raw: str | None) -> str | None:
    """앞뒤 공백 정리. 비면 None."""
    if raw is None:
        return None
    value = raw.strip()
    return value or None


def semantic_errors(
    data: Mapping[str, Any],
    *,
    require_name: bool,
    registration_fields: bool = False,
    domain_field: bool = False,
    phone_key: str | None = None,
    email_key: str | None = None,
) -> list[tuple[str, str, str]]:
    """요청 본문(camelCase)의 DB 없는 검증 — 스키마 오류와 한 응답에 모은다(`ApiRequest.semantic_errors`).

    서비스(`accounts`·`contacts`)가 쓰는 같은 함수로 판정한다. 등록은 `name` 필수, 수정은 보낸 필드만.
    등록번호는 3칸이 모두 본문에 있을 때(등록) 판정한다(수정은 저장된 값과 합쳐야 해서 서비스가 낸다).
    """
    errors = Collector()
    name = raw_text(data, "name")
    if (require_name or "name" in data) and (name is None or not name.strip()):
        errors.add("name", "REQUIRED")
    if registration_fields:
        jurisdiction = raw_text(data, "jurisdiction")
        type_code = raw_text(data, "registrationType")
        if jurisdiction in (None, "KR") and type_code in (None, "BRN"):
            registration(errors, jurisdiction, type_code, raw_text(data, "registrationNo"))
    if domain_field:
        domain(errors, raw_text(data, "websiteDomain"))
    if phone_key is not None:
        phone(errors, raw_text(data, phone_key), phone_key)
    if email_key is not None:
        email(errors, raw_text(data, email_key), email_key)
    return errors.errors
