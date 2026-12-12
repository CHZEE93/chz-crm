"""422 `errors[].code` 업무 코드 체계와 Pydantic 오류 유형 매핑 (api-conventions §6.2, F-07).

F-01은 Pydantic 오류 유형 이름을 대문자로 바꿔 냈다(임시 규칙). **Pydantic 내부 유형 이름은 계약이 아니다.**
F-07부터 요청 검증 오류의 `errors[].code`는 이 모듈의 업무 코드만 낸다.

- 업무 검증(공용 타입·application 계층)이 직접 내는 코드는 `PydanticCustomError("<UPPER_SNAKE>", "<한국어 문구>")`
  처럼 대문자 유형으로 올리면 그대로 통과한다(`FIELD_CODES`에 등록된 것만).
- Pydantic 기본 유형은 `PYDANTIC_TYPE_TO_CODE`(명시 매핑) → 접미사 규칙 → `INVALID_VALUE` 순으로 바꾼다.
  매핑표 밖 유형이 새로 생겨도 내부 이름이 응답에 나가지 않는다.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import Any

# ------------------------------------------------------------------ 필드 오류 코드 (errors[].code)

#: api-conventions §6.2에 있는 코드
DOCUMENTED_FIELD_CODES: frozenset[str] = frozenset(
    {
        "REQUIRED",
        "DECIMAL_SCALE_EXCEEDED",
        "AMOUNT_LIMIT_EXCEEDED",
        "LINE_COUNT_EXCEEDED",
        "QUANTITY_LIMIT_EXCEEDED",
        "PRICE_LIMIT_EXCEEDED",
        "INACTIVE_PRODUCT",
        "VALID_UNTIL_PASSED",
        "TAX_RATE_READ_ONLY",
        "REASON_REQUIRED",
        "NOTE_REQUIRED",
        "REGISTRATION_NO_INVALID_CHAR",
        "ACCEPTED_AT_OUT_OF_RANGE",
        "EVIDENCE_REF_REQUIRED",
        "EXTERNAL_ID_ALREADY_LINKED",  # V7 매핑 정정: ERP ID가 다른 고객·품목에 이미 연결됨
    }
)

#: F-07에서 새로 정한 코드 (api §6.3 공통 검증 코드, v1.0.6)
F07_FIELD_CODES: frozenset[str] = frozenset(
    {
        # 일반 입력 검증 (Pydantic 기본 유형의 업무 코드)
        "INVALID_TYPE",  # 형이 다름(문자열 자리에 객체 등)
        "INVALID_FORMAT",  # 형식 해석 실패(날짜·UUID·정수 문자열 등)
        "INVALID_CHOICE",  # 허용 값(열거·리터럴) 밖
        "TOO_SHORT",  # 문자열·목록 최소 길이 미만
        "TOO_LONG",  # 문자열·목록 최대 길이 초과
        "OUT_OF_RANGE",  # 수 범위·날짜 과거/미래 조건 위반
        "UNKNOWN_FIELD",  # 선언되지 않은 필드(요청 모델은 extra=forbid)
        "INVALID_VALUE",  # 그 밖의 값 오류(기본값)
        # Decimal 공용 타입 (data-model §1.4)
        "DECIMAL_STRING_REQUIRED",  # JSON number로 보냄 — 문자열만 받는다
        "INVALID_DECIMAL",  # 숫자 문자열 형식 아님(지수·부호·앞자리 0 등)
        "DECIMAL_PRECISION_EXCEEDED",  # 정수부 자릿수가 DB 정밀도 초과
        "CURRENCY_NOT_SUPPORTED",  # 자릿수를 알 수 없는 통화
        # 목록 파서 (400 응답의 errors[])
        "FILTER_NOT_ALLOWED",  # 화이트리스트 밖 필드·연산자, cf.*
        "INVALID_FILTER_VALUE",  # 필터 값 해석 실패
        "DUPLICATE_PARAMETER",  # 한 번만 올 수 있는 키가 반복
        "SORT_NOT_ALLOWED",  # 화이트리스트 밖 정렬 필드
        "PAGE_SIZE_EXCEEDED",  # pageSize·limit 상한(200) 초과
        "INVALID_PAGINATION",  # page·pageSize·limit 형식
        "INVALID_CURSOR",  # 커서 해석 실패·정렬 불일치
        # 요청 본문
        "MALFORMED_JSON",  # 본문이 JSON으로 해석되지 않음 (400)
    }
)

FIELD_CODES: frozenset[str] = DOCUMENTED_FIELD_CODES | F07_FIELD_CODES

# ------------------------------------------------------------------ 최상위 오류 코드·nextAction

#: 지금 코드가 실제로 내는 최상위 코드(공통·IAM). 업무 모듈은 `register_problem_codes`로 더한다.
USED_PROBLEM_CODES: set[str] = {
    # HTTP 일반 (`errors._HTTP_CODES`와 같은 집합)
    "BAD_REQUEST",
    "UNAUTHENTICATED",
    "FORBIDDEN",
    "NOT_FOUND",
    "METHOD_NOT_ALLOWED",
    "NOT_ACCEPTABLE",
    "PAYLOAD_TOO_LARGE",
    "UNSUPPORTED_MEDIA_TYPE",
    "RATE_LIMITED",
    "ACCOUNT_LOCKED",  # 로그인 계정 잠금(429) — IP 과다 시도(RATE_LIMITED)와 구분(P3-0b)
    "SERVICE_UNAVAILABLE",
    "HTTP_ERROR",
    "INTERNAL_ERROR",
    # 검증·동시성·멱등
    "VALIDATION_ERROR",
    "VERSION_CONFLICT",
    "PRECONDITION_REQUIRED",
    "IDEMPOTENCY_KEY_REQUIRED",
    "IDEMPOTENCY_KEY_REUSED",
    "IDEMPOTENCY_IN_PROGRESS",
    # 목록 파서 (400)
    "INVALID_FILTER",
    "INVALID_SORT",
    "PAGE_SIZE_EXCEEDED",
    # 인증·세션
    "SESSION_EXPIRED",
    "CSRF_FAILED",
    # 소유자·담당자 지정 (F-05 `iam.lock_assignable_member`)
    "INACTIVE_ASSIGNEE",
    # V9 시스템 관리 (사용자·역할·공통 코드·기업 설정)
    "LAST_ADMIN_REQUIRED",
    "SELF_CHANGE_FORBIDDEN",
    "SYSTEM_CODE_PROTECTED",
    "CODE_IN_USE",
    "BASE_CURRENCY_LOCKED",
    "EMAIL_ALREADY_REGISTERED",
    # V1 고객·담당자 (C-01·C-02)
    "INVALID_STATE_TRANSITION",
    "DUPLICATE_ACCOUNT",
    "DUPLICATE_REQUIRES_ADMIN",
    "ACCOUNT_HAS_OPEN_WORK",
    "ACCOUNT_ARCHIVED",
    "CONTACT_NOT_IN_ACCOUNT",
    # V2 Lead (C-03)
    "ALREADY_CONVERTED",
    "LEAD_STEP_SKIPPED",
    # V4 활동·Task (C-05)
    "TASK_CLOSED",
    "TASK_TARGET_CLOSED",
    # V6 견적 (C-08)
    "SECOND_QUOTATION_LINEAGE",
    "QUOTATION_NOT_EDITABLE",
    "NOT_LATEST_REVISION",
    # V6 견적 상태 전이 (C-09)
    "OPEN_QUOTATION_EXISTS",
    "QUOTATION_EXPIRED",
    "SELF_DECISION_FORBIDDEN",
    "STAGE_NOT_ALLOWED",
    # V6 견적 수락 (C-10)
    "ALREADY_ACCEPTED",
    # V6 견적 availableActions 사유 (submit 불가: 라인 0건·필수 누락)
    "QUOTATION_INCOMPLETE",
    # V7 ERP 연동 (C-11): 재개·매핑 정정 불가 상태(SUCCEEDED·PROCESSING 등)
    "INTEGRATION_NOT_RETRYABLE",
}

#: api-conventions §6.2에 문서화됐지만 **아직 구현되지 않아 쓰는 곳이 없는** 409 업무 코드(PHASE 3 등).
#: 해당 업무 Task가 구현하면 이 목록에서 `USED_PROBLEM_CODES`로 옮긴다. OpenAPI enum에는 둘 다 들어간다.
UNUSED_DOCUMENTED_PROBLEM_CODES: frozenset[str] = frozenset()

#: 등록 목록 전체 = OpenAPI `Problem.code` enum의 단일 원천(api §6). 목록 밖 코드는 `ApiError` 생성 시 거부된다.
PROBLEM_CODES: set[str] = set(USED_PROBLEM_CODES) | set(UNUSED_DOCUMENTED_PROBLEM_CODES)

#: 지금 쓰는 `nextAction`. (`LOGIN`은 구현에 있으나 api-conventions §6에는 아직 없다.)
USED_NEXT_ACTIONS: set[str] = {
    "FIX_FIELDS",
    "RELOAD",
    "RETRY_LATER",
    "LOGIN",
    "CHOOSE_ASSIGNEE",
    # V1 고객·담당자
    "SELECT_EXISTING",
    "CONTACT_ADMIN",
    "RESOLVE_OPEN_WORK",
    "CHOOSE_ACTIVE_ACCOUNT",
    "CHOOSE_CONTACT",
    # V2 Lead
    "OPEN_RESULT",
    "START_CONTACT",
    # V4 Task
    "CREATE_FOLLOW_UP",
    "CHOOSE_OPEN_TARGET",
    # V6 견적
    "OPEN_EXISTING",
    "REVISE",
    "OPEN_LATEST",
    "WITHDRAW_QUOTATION",
    "CHANGE_STAGE",
}

#: §6.2에 문서화됐지만 아직 쓰는 곳이 없는 `nextAction`.
UNUSED_DOCUMENTED_NEXT_ACTIONS: frozenset[str] = frozenset()

NEXT_ACTIONS: set[str] = set(USED_NEXT_ACTIONS) | set(UNUSED_DOCUMENTED_NEXT_ACTIONS)


def register_problem_codes(*codes: str, next_actions: Iterable[str] = ()) -> None:
    """업무 모듈이 자기 최상위 오류 코드·nextAction을 등록한다(모듈 import 시점)."""
    for code in codes:
        if not _UPPER_CODE.match(code):
            raise ValueError(f"오류 코드는 UPPER_SNAKE여야 한다: {code!r}")
    PROBLEM_CODES.update(codes)
    NEXT_ACTIONS.update(next_actions)


def check_registered(code: str, next_action: str | None) -> None:
    """등록 밖 코드·nextAction으로 오류를 만들면 즉시 실패한다(프로그래밍 오류)."""
    if code not in PROBLEM_CODES:
        raise ValueError(f"등록되지 않은 오류 코드: {code!r} (error_codes.PROBLEM_CODES)")
    if next_action is not None and next_action not in NEXT_ACTIONS:
        raise ValueError(f"등록되지 않은 nextAction: {next_action!r} (error_codes.NEXT_ACTIONS)")


# ------------------------------------------------------------------ Pydantic 유형 → 업무 코드

#: 명시 매핑. 키는 `pydantic_core.core_schema.ErrorType`의 값.
PYDANTIC_TYPE_TO_CODE: Mapping[str, str] = {
    # 누락
    "missing": "REQUIRED",
    "missing_argument": "REQUIRED",
    "missing_keyword_only_argument": "REQUIRED",
    "missing_positional_only_argument": "REQUIRED",
    # 선언 밖 필드
    "extra_forbidden": "UNKNOWN_FIELD",
    "unexpected_keyword_argument": "UNKNOWN_FIELD",
    "unexpected_positional_argument": "UNKNOWN_FIELD",
    "no_such_attribute": "UNKNOWN_FIELD",
    # 길이
    "string_too_short": "TOO_SHORT",
    "too_short": "TOO_SHORT",
    "bytes_too_short": "TOO_SHORT",
    "string_too_long": "TOO_LONG",
    "too_long": "TOO_LONG",
    "bytes_too_long": "TOO_LONG",
    "url_too_long": "TOO_LONG",
    # 범위
    "greater_than": "OUT_OF_RANGE",
    "greater_than_equal": "OUT_OF_RANGE",
    "less_than": "OUT_OF_RANGE",
    "less_than_equal": "OUT_OF_RANGE",
    "multiple_of": "OUT_OF_RANGE",
    "finite_number": "OUT_OF_RANGE",
    "int_parsing_size": "OUT_OF_RANGE",
    "date_past": "OUT_OF_RANGE",
    "date_future": "OUT_OF_RANGE",
    "datetime_past": "OUT_OF_RANGE",
    "datetime_future": "OUT_OF_RANGE",
    # 선택지
    "enum": "INVALID_CHOICE",
    "literal_error": "INVALID_CHOICE",
    "union_tag_invalid": "INVALID_CHOICE",
    "union_tag_not_found": "INVALID_CHOICE",
    # 형식
    "string_pattern_mismatch": "INVALID_FORMAT",
    "string_not_ascii": "INVALID_FORMAT",
    "string_unicode": "INVALID_FORMAT",
    "bytes_invalid_encoding": "INVALID_FORMAT",
    "uuid_version": "INVALID_FORMAT",
    "url_scheme": "INVALID_FORMAT",
    "url_syntax_violation": "INVALID_FORMAT",
    "date_from_datetime_inexact": "INVALID_FORMAT",
    "datetime_object_invalid": "INVALID_FORMAT",
    "timezone_aware": "INVALID_FORMAT",
    "timezone_naive": "INVALID_FORMAT",
    "timezone_offset": "INVALID_FORMAT",
    "int_from_float": "INVALID_FORMAT",
    "json_invalid": "MALFORMED_JSON",
    # Decimal (Pydantic 기본 Decimal 제약을 쓴 경우)
    "decimal_max_places": "DECIMAL_SCALE_EXCEEDED",
    "decimal_max_digits": "DECIMAL_PRECISION_EXCEEDED",
    "decimal_whole_digits": "DECIMAL_PRECISION_EXCEEDED",
    "decimal_parsing": "INVALID_DECIMAL",
    "decimal_type": "INVALID_DECIMAL",
}

_UPPER_CODE = re.compile(r"^[A-Z][A-Z0-9_]*$")


def business_code(error_type: str) -> str:
    """Pydantic 오류 유형(또는 업무 코드) → `errors[].code`. 결과는 항상 `FIELD_CODES` 안이다."""
    if _UPPER_CODE.match(error_type):
        return error_type if error_type in FIELD_CODES else "INVALID_VALUE"
    mapped = PYDANTIC_TYPE_TO_CODE.get(error_type)
    if mapped is not None:
        return mapped
    if error_type.endswith("_type"):
        return "INVALID_TYPE"
    if error_type.endswith("_parsing"):
        return "INVALID_FORMAT"
    return "INVALID_VALUE"


# ------------------------------------------------------------------ 문구 (한국어, 화면 표시 가능)

_MESSAGES: Mapping[str, str] = {
    "REQUIRED": "필수 항목입니다.",
    "UNKNOWN_FIELD": "알 수 없는 항목입니다.",
    "INVALID_TYPE": "값의 형식이 올바르지 않습니다.",
    "INVALID_FORMAT": "값의 형식이 올바르지 않습니다.",
    "INVALID_CHOICE": "허용되지 않는 값입니다.",
    "TOO_SHORT": "길이가 너무 짧습니다.",
    "TOO_LONG": "길이가 너무 깁니다.",
    "OUT_OF_RANGE": "허용 범위를 벗어났습니다.",
    "INVALID_VALUE": "값이 올바르지 않습니다.",
    "MALFORMED_JSON": "요청 본문을 JSON으로 해석할 수 없습니다.",
    "DECIMAL_SCALE_EXCEEDED": "허용된 소수 자릿수를 넘었습니다.",
    "DECIMAL_PRECISION_EXCEEDED": "허용된 자릿수를 넘었습니다.",
    "INVALID_DECIMAL": "숫자 형식이 아닙니다.",
}


def message_for(code: str, error: Mapping[str, Any]) -> str:
    """업무 코드의 한국어 문구. 업무 코드로 직접 올린 오류는 그 문구를 쓴다."""
    error_type = str(error.get("type", ""))
    if _UPPER_CODE.match(error_type) and error_type in FIELD_CODES:
        return str(error.get("msg", "")) or _MESSAGES.get(code, "값이 올바르지 않습니다.")
    ctx = error.get("ctx") or {}
    if code == "TOO_LONG" and "max_length" in ctx:
        return f"최대 {ctx['max_length']}자(개)까지 입력할 수 있습니다."
    if code == "TOO_SHORT" and "min_length" in ctx:
        return f"최소 {ctx['min_length']}자(개) 이상 입력해야 합니다."
    if code == "DECIMAL_SCALE_EXCEEDED" and "decimal_places" in ctx:
        return f"소수점 이하 {ctx['decimal_places']}자리까지 입력할 수 있습니다."
    return _MESSAGES.get(code, "값이 올바르지 않습니다.")
