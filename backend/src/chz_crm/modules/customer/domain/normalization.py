"""고객 식별 값 정규화 (data-model §3.2 "중복 고객", functional-requirements A2·A3). HTTP·DB를 모르는 순수 규칙.

- **확정 키** `(관할, 식별자 유형, 정규화 번호)`: 유형별 레지스트리(`REGISTRATION_TYPES`)가 허용 구분자만 지우고
  선행 0은 유지한다. 허용 문자 밖(예: 점)은 `REGISTRATION_NO_INVALID_CHAR`. 예: KR/BRN은 하이픈·공백을 허용하므로
  `001-234`와 `001 234`는 `001234`로 같고 `1234`와는 다르다.
- **후보 신호**: 이름(유니코드 NFKC·공백 제거·대소문자 무시), 웹 도메인(스킴·경로·포트·`www.` 제거, 소문자, 공용 도메인
  제외), 전화(E.164로 표준화할 수 있을 때만), 같은 고객 안의 업무 이메일(소문자).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

# ---------------------------------------------------------------- 확정 키 정규화 레지스트리


class RegistrationNoError(ValueError):
    """등록번호에 그 유형이 허용하지 않는 문자가 있다(422 `REGISTRATION_NO_INVALID_CHAR`)."""


@dataclass(frozen=True)
class RegistrationType:
    """식별자 유형 하나의 정규화 규칙."""

    jurisdiction: str
    code: str
    label: str
    #: 지우는 구분자(정규화 결과에 남지 않는다)
    separators: frozenset[str]
    #: 남는 문자 하나의 허용 패턴
    allowed: re.Pattern[str]
    max_length: int = 30

    def normalize(self, raw: str) -> str:
        """허용 구분자만 지우고 선행 0은 그대로 둔다. 허용 밖 문자는 `RegistrationNoError`."""
        kept = [c for c in raw.strip() if c not in self.separators]
        if not kept or any(self.allowed.fullmatch(c) is None for c in kept):
            raise RegistrationNoError(f"{self.jurisdiction}/{self.code}: 허용되지 않는 문자")
        return "".join(kept)


_DIGIT = re.compile(r"[0-9]")

#: 관할 → 유형 코드 → 규칙. MVP는 KR/BRN(사업자등록번호) 1종 (V-08). 새 유형은 여기에만 더한다.
REGISTRATION_TYPES: dict[tuple[str, str], RegistrationType] = {
    ("KR", "BRN"): RegistrationType(
        jurisdiction="KR",
        code="BRN",
        label="사업자등록번호",
        separators=frozenset({"-", " "}),
        allowed=_DIGIT,
    ),
}

JURISDICTIONS: tuple[str, ...] = tuple(sorted({j for j, _ in REGISTRATION_TYPES}))
REGISTRATION_TYPE_CODES: tuple[str, ...] = tuple(sorted({t for _, t in REGISTRATION_TYPES}))


def registration_type(jurisdiction: str, code: str) -> RegistrationType | None:
    return REGISTRATION_TYPES.get((jurisdiction, code))


# ---------------------------------------------------------------- 후보 신호


def normalize_name(name: str) -> str:
    """표시명 정규화: NFKC → 공백 모두 제거 → casefold."""
    text = unicodedata.normalize("NFKC", name)
    return "".join(text.split()).casefold()


#: 공용 메일·포털 도메인: 웹 도메인 후보 신호에서 뺀다(같은 도메인이어도 같은 고객이 아니다).
PUBLIC_DOMAINS: frozenset[str] = frozenset(
    {
        "gmail.com",
        "googlemail.com",
        "naver.com",
        "daum.net",
        "hanmail.net",
        "kakao.com",
        "nate.com",
        "outlook.com",
        "hotmail.com",
        "live.com",
        "yahoo.com",
        "yahoo.co.kr",
        "icloud.com",
        "me.com",
        "msn.com",
    }
)

_LABEL = re.compile(r"^(?!-)[a-z0-9-]{1,63}(?<!-)$")


class DomainError(ValueError):
    """웹 도메인으로 해석할 수 없다(422 `INVALID_FORMAT`)."""


def normalize_domain(raw: str) -> str:
    """웹 주소·도메인 → 소문자 호스트 이름(스킴·경로·포트·`www.` 제거). 해석할 수 없으면 `DomainError`."""
    value = raw.strip().lower()
    value = re.sub(r"^[a-z][a-z0-9+.-]*://", "", value)
    value = re.split(r"[/?#]", value, maxsplit=1)[0]
    value = value.rsplit("@", 1)[-1]
    value = value.split(":", 1)[0].rstrip(".")
    if value.startswith("www."):
        value = value[4:]
    try:
        value = value.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise DomainError("도메인 형식이 아님") from exc
    labels = value.split(".")
    if len(value) > 253 or len(labels) < 2 or not all(_LABEL.match(x) for x in labels):
        raise DomainError("도메인 형식이 아님")
    if labels[-1].isdigit():
        raise DomainError("도메인 형식이 아님")
    return value


def domain_signal(domain: str | None) -> str | None:
    """후보 신호로 쓰는 도메인(공용 도메인은 None)."""
    if domain is None or domain in PUBLIC_DOMAINS:
        return None
    return domain


class PhoneError(ValueError):
    """전화번호에 쓸 수 없는 문자가 있다(422 `INVALID_FORMAT`)."""


_PHONE_CHARS = re.compile(r"^[0-9+()\-. ]+$")
#: 국가 번호 없이 0으로 시작하는 국내 번호의 기본 국가 번호(MVP: 한국)
DEFAULT_COUNTRY_CALLING_CODE = "82"


def normalize_phone(raw: str) -> str | None:
    """전화번호 → E.164(`+821012345678`). 표준화할 수 없으면 None(후보 신호가 아님). 허용 밖 문자는 `PhoneError`."""
    value = raw.strip()
    if not _PHONE_CHARS.match(value) or value.count("+") > 1 or "+" in value[1:]:
        raise PhoneError("전화번호 형식이 아님")
    digits = re.sub(r"[^0-9]", "", value)
    if value.startswith("+"):
        e164 = digits
    elif digits.startswith("00"):
        e164 = digits[2:]
    elif digits.startswith("0"):
        e164 = DEFAULT_COUNTRY_CALLING_CODE + digits[1:]
    else:
        return None
    if not 8 <= len(e164) <= 15 or e164.startswith("0"):
        return None
    return "+" + e164


_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class EmailError(ValueError):
    """업무 이메일 형식이 아니다(422 `INVALID_FORMAT`)."""


def normalize_email(raw: str) -> str:
    value = raw.strip().lower()
    if not _EMAIL.match(value) or len(value) > 254:
        raise EmailError("이메일 형식이 아님")
    return value
