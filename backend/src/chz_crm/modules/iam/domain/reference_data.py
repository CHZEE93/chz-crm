"""기준 정보 시드 값·채번 규칙·기업 설정 스키마 (F-08). HTTP·DB를 모르는 순수 규칙.

시드 값은 전부 가상(예시)이다. 기업 생성 때 이 목록이 기업마다 복사된다(`reference_seed`).

- 코드셋 `is_system=True`: 로직이 값에 의존한다(예: `requires_note`로 메모 필수 판단). 값의 `code`·`requires_note`는
  바꿀 수 없고 지울 수 없다. 표시명(`label`)·정렬·활성만 바꾼다.
- 채번 형식(ADR-014): 고객 `C-000123`(연도 없음, `year=0`), 기회 `O-2026-000045`, 견적 `Q-2026-000123`.
"""

from __future__ import annotations

import enum
import re
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, ValidationError

# ---------------------------------------------------------------- 코드셋


@dataclass(frozen=True)
class CodeValueSeed:
    code: str
    label: str
    requires_note: bool = False
    #: 앞 시드 판의 표시명. 기존 행의 표시명이 이 값 그대로면(관리자가 바꾸지 않았으면) 재시드가 `label`로 고친다
    previous_label: str | None = None
    #: 앞 시드 판의 정렬 순서. 기존 행이 이 값 그대로면 재시드가 새 순서로 고친다
    previous_sort_order: int | None = None


@dataclass(frozen=True)
class CodeSetSeed:
    code: str
    name: str
    is_system: bool
    values: tuple[CodeValueSeed, ...]
    #: 더 이상 시드하지 않는 앞 판의 코드. 재시드가 **비활성화**한다(삭제하지 않는다 — 사용 중일 수 있고 과거 표시를
    #: 보존한다. 시스템 코드값도 활성 변경은 허용된다).
    retired: tuple[str, ...] = ()


#: 정렬 순서는 값 순서 × 10 (`reference_seed`).
CODE_SETS: tuple[CodeSetSeed, ...] = (
    # 손실 사유 6종 — 요구사항 B4·QA 인수 기준 B 표기 (V3 PM 결정). 기타만 메모 필수.
    # F-08 첫 판(가격·경쟁사 선정·예산 없음·시기 불일치·기타)에서 NO_BUDGET·TIMING은 비활성화한다.
    CodeSetSeed(
        "LOSS_REASON",
        "손실 사유",
        True,
        (
            CodeValueSeed("PRICE", "예산/가격", previous_label="가격"),
            CodeValueSeed("COMPETITOR", "경쟁사", previous_label="경쟁사 선정"),
            CodeValueSeed("HOLD", "프로젝트 보류·취소"),
            CodeValueSeed("MISMATCH", "요구 불일치"),
            CodeValueSeed("NO_RESPONSE", "무응답"),
            CodeValueSeed("OTHER", "기타", requires_note=True, previous_sort_order=50),
        ),
        retired=("NO_BUDGET", "TIMING"),
    ),
    CodeSetSeed(
        "DISQUALIFY_REASON",
        "부적격 사유",
        True,
        (
            CodeValueSeed("NO_NEED", "필요 없음"),
            CodeValueSeed("NO_CONTACT", "연락 불가"),
            CodeValueSeed("DUPLICATE", "중복"),
            CodeValueSeed("OTHER", "기타", requires_note=True),
        ),
    ),
    CodeSetSeed(
        "LEAD_SOURCE",
        "리드 출처",
        False,
        (
            CodeValueSeed("WEB", "웹사이트"),
            CodeValueSeed("REFERRAL", "소개"),
            CodeValueSeed("EVENT", "행사"),
            CodeValueSeed("OUTBOUND", "아웃바운드"),
        ),
    ),
    CodeSetSeed(
        "ACCOUNT_CLASS",
        "고객 분류",
        False,
        (
            CodeValueSeed("ENTERPRISE", "대기업"),
            CodeValueSeed("SME", "중소기업"),
            CodeValueSeed("PUBLIC", "공공기관"),
        ),
    ),
)

# ---------------------------------------------------------------- 세율·단위

DEFAULT_TAX_RATE_CODE = "VAT10"
#: 기업 기본 부가세 10% (owner-decisions D-9, 행 세율은 읽기 전용)
DEFAULT_TAX_RATE = Decimal("10.00")


@dataclass(frozen=True)
class UnitSeed:
    code: str
    name: str
    decimal_places: int


UNITS: tuple[UnitSeed, ...] = (
    UnitSeed("EA", "개", 0),
    UnitSeed("SET", "세트", 0),
    UnitSeed("BOX", "박스", 0),
    UnitSeed("HOUR", "시간", 1),
    UnitSeed("KG", "킬로그램", 2),
)

# ---------------------------------------------------------------- 채번 (rules §8, ADR-014)


class DocType(enum.StrEnum):
    CUSTOMER = "CUSTOMER"
    OPPORTUNITY = "OPPORTUNITY"
    QUOTATION = "QUOTATION"


@dataclass(frozen=True)
class DocTypeSpec:
    prefix: str
    #: True면 연도별 행(`year`), False면 `year = 0` 한 행
    yearly: bool
    #: True면 결번 없음(업무 트랜잭션 안 `FOR UPDATE`). False면 결번 허용(보조 풀 짧은 트랜잭션에서 사전 할당)
    gapless: bool


DOC_TYPES: dict[DocType, DocTypeSpec] = {
    DocType.CUSTOMER: DocTypeSpec("C", yearly=False, gapless=False),
    DocType.OPPORTUNITY: DocTypeSpec("O", yearly=True, gapless=False),
    DocType.QUOTATION: DocTypeSpec("Q", yearly=True, gapless=True),
}

NUMBER_WIDTH = 6


def business_year(now: datetime, timezone: str) -> int:
    """업무 번호의 연도: 기업 시간대 기준 달력 연도."""
    return now.astimezone(ZoneInfo(timezone)).year


def format_number(prefix: str, year: int, value: int) -> str:
    """`C-000123`(year=0) 또는 `Q-2026-000123`."""
    seq = f"{value:0{NUMBER_WIDTH}d}"
    return f"{prefix}-{seq}" if year == 0 else f"{prefix}-{year}-{seq}"


# ---------------------------------------------------------------- 기업 설정 스키마 (data-model §3.1)

_LOCALE = re.compile(r"^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$")


class CompanySettingsSchema(BaseModel):
    """`company.settings` jsonb의 허용 키와 값 범위. 선언 밖 키는 거부한다."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    #: 견적 유효 일수 (기본 30일)
    quotation_validity_days: int = Field(default=30, ge=1, le=365)


class ReferenceDataError(Exception):
    """기준 정보 규칙 위반. `code`는 API가 오류 코드로 옮긴다(관리 API는 이 Task 범위 밖)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


SYSTEM_CODE_PROTECTED = "SYSTEM_CODE_PROTECTED"
CODE_IN_USE = "CODE_IN_USE"
INVALID_COMPANY_SETTINGS = "INVALID_COMPANY_SETTINGS"
BASE_CURRENCY_LOCKED = "BASE_CURRENCY_LOCKED"
CURRENCY_NOT_FOUND = "CURRENCY_NOT_FOUND"
NOT_FOUND = "NOT_FOUND"
NUMBERING_MISUSE = "NUMBERING_MISUSE"


def validate_timezone(value: str) -> str:
    try:
        ZoneInfo(value)
    except ZoneInfoNotFoundError, ValueError, OSError:
        raise ReferenceDataError(INVALID_COMPANY_SETTINGS, f"알 수 없는 시간대: {value}") from None
    return value


def validate_locale(value: str) -> str:
    if not _LOCALE.fullmatch(value):
        raise ReferenceDataError(INVALID_COMPANY_SETTINGS, f"로캘 형식이 올바르지 않다: {value}")
    return value


def validate_settings(value: dict[str, Any]) -> dict[str, Any]:
    """스키마를 통과한 설정(기본값 채움). 선언 밖 키·범위 밖 값은 거부."""
    try:
        return CompanySettingsSchema.model_validate(value).model_dump()
    except ValidationError as exc:
        fields = ", ".join(".".join(str(p) for p in e["loc"]) for e in exc.errors())
        raise ReferenceDataError(
            INVALID_COMPANY_SETTINGS, f"기업 설정 값이 올바르지 않다: {fields}"
        ) from None
