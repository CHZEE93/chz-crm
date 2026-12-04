"""정규화 규칙 (dm §3.2 "중복 고객", QA 인수 기준 A의 경계값). DB 없이 순수 함수."""

from __future__ import annotations

from typing import get_args

import pytest

from chz_crm.modules.customer.application.dto import Jurisdiction, RegistrationTypeCode
from chz_crm.modules.customer.domain import normalization as norm


def brn(raw: str) -> str:
    spec = norm.registration_type("KR", "BRN")
    assert spec is not None
    return spec.normalize(raw)


def test_allowed_separators_are_removed_and_leading_zeros_kept() -> None:
    assert brn("001-234") == "001234"
    assert brn("001 234") == "001234"
    assert brn("001-234") == brn("001 234")
    assert brn("1234") == "1234"
    assert brn("1234") != brn("001-234")
    assert brn(" 123-45-67890 ") == "1234567890"


@pytest.mark.parametrize("raw", ["001.234", "001/234", "12A4", "１２３", "", "- -", "001_234"])
def test_characters_outside_the_type_are_rejected(raw: str) -> None:
    with pytest.raises(norm.RegistrationNoError):
        brn(raw)


def test_api_enums_match_the_registry() -> None:
    assert set(get_args(Jurisdiction)) == set(norm.JURISDICTIONS)
    assert set(get_args(RegistrationTypeCode)) == set(norm.REGISTRATION_TYPE_CODES)
    assert norm.registration_type("KR", "XX") is None


def test_name_normalization() -> None:
    assert norm.normalize_name("  Daesung  Machinery ") == norm.normalize_name("daesungmachinery")
    assert norm.normalize_name("대성 기계(주)") == norm.normalize_name("대성기계(주)")
    assert norm.normalize_name("ＡＢＣ") == "abc"  # NFKC 전각 → 반각


@pytest.mark.parametrize(
    ("raw", "domain"),
    [
        ("https://www.Example.co.kr/path?q=1", "example.co.kr"),
        ("example.com", "example.com"),
        ("http://shop.example.com:8080", "shop.example.com"),
        ("WWW.EXAMPLE.COM.", "example.com"),
    ],
)
def test_domain_normalization(raw: str, domain: str) -> None:
    assert norm.normalize_domain(raw) == domain


@pytest.mark.parametrize("raw", ["localhost", "not a domain", "http://", "1.2.3.4", "-a.com"])
def test_invalid_domains(raw: str) -> None:
    with pytest.raises(norm.DomainError):
        norm.normalize_domain(raw)


def test_public_domains_are_not_signals() -> None:
    assert norm.domain_signal("gmail.com") is None
    assert norm.domain_signal("naver.com") is None
    assert norm.domain_signal("example.co.kr") == "example.co.kr"


@pytest.mark.parametrize(
    ("raw", "e164"),
    [
        ("02-1234-5678", "+82212345678"),
        ("010 1234 5678", "+821012345678"),
        ("+82 10-1234-5678", "+821012345678"),
        ("0082-2-1234-5678", "+82212345678"),
        ("1234", None),  # 국가 번호를 알 수 없다 → 후보 신호 아님
        ("0-1", None),  # 너무 짧다
    ],
)
def test_phone_e164(raw: str, e164: str | None) -> None:
    assert norm.normalize_phone(raw) == e164


@pytest.mark.parametrize("raw", ["02-1234-ABCD", "+82+10", "12+34"])
def test_phone_rejects_other_characters(raw: str) -> None:
    with pytest.raises(norm.PhoneError):
        norm.normalize_phone(raw)


def test_email() -> None:
    assert norm.normalize_email(" Kim@Example.COM ") == "kim@example.com"
    with pytest.raises(norm.EmailError):
        norm.normalize_email("not-an-email")
