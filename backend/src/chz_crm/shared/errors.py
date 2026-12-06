"""오류 응답: RFC 9457 Problem Details + 확장 필드 (api-conventions §6).

모든 오류 응답은 `application/problem+json`이고 아래 필드를 항상 가진다:
`type`, `title`, `status`, `code`, `detail`, `traceId`, `errors[]`, `nextAction`, `related[]`.
해당 사항이 없으면 `detail`·`nextAction`은 null, `errors`·`related`는 빈 배열이다.
500 응답에는 내부 예외 내용·스택을 넣지 않는다.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Iterable, Sequence
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, field_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from chz_crm.shared.context import current_trace_id
from chz_crm.shared.error_codes import FIELD_CODES, business_code, check_registered, message_for

logger = logging.getLogger(__name__)

PROBLEM_JSON = "application/problem+json"
PROBLEM_TYPE_BASE = "https://chz-crm.invalid/problems/"


class FieldError(BaseModel):
    model_config = ConfigDict(frozen=True)
    field: str
    code: str
    message: str

    @field_validator("code")
    @classmethod
    def _registered(cls, value: str) -> str:
        if value not in FIELD_CODES:
            raise ValueError(f"등록되지 않은 필드 오류 코드: {value!r} (error_codes.FIELD_CODES)")
        return value


class RelatedRef(BaseModel):
    """`related[]` 고정 형식 (api §6). 권한 범위 밖 리소스는 넣지 않는다."""

    model_config = ConfigDict(frozen=True)
    type: str
    id: str
    label: str


class Problem(BaseModel):
    """OpenAPI에 노출하는 오류 본문 스키마."""

    type: str
    title: str
    status: int
    code: str
    detail: str | None
    traceId: str  # 항상 값이 있다(미들웨어가 요청마다 부여). JSON 필드명은 camelCase (api §2)
    errors: list[FieldError]
    nextAction: str | None
    related: list[RelatedRef]


class ApiError(Exception):
    """업무·요청 오류. 핸들러가 problem+json으로 바꾼다."""

    def __init__(
        self,
        status: int,
        code: str,
        title: str,
        *,
        detail: str | None = None,
        errors: Iterable[FieldError] = (),
        next_action: str | None = None,
        related: Iterable[RelatedRef] = (),
        headers: dict[str, str] | None = None,
        extensions: dict[str, Any] | None = None,
    ) -> None:
        check_registered(code, next_action)
        super().__init__(f"{status} {code}")
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.errors = list(errors)
        self.next_action = next_action
        self.related = list(related)
        self.headers = headers
        #: 고정 필드 밖 확장 멤버(예: 412 `currentVersion`). 고정 필드 이름은 쓸 수 없다.
        self.extensions = dict(extensions or {})


def problem_type(code: str) -> str:
    return PROBLEM_TYPE_BASE + code.lower().replace("_", "-")


def problem_body(
    status: int,
    code: str,
    title: str,
    *,
    detail: str | None = None,
    errors: Sequence[FieldError] = (),
    next_action: str | None = None,
    related: Sequence[RelatedRef] = (),
    extensions: dict[str, Any] | None = None,
) -> dict[str, Any]:
    check_registered(code, next_action)
    body = Problem(
        type=problem_type(code),
        title=title,
        status=status,
        code=code,
        detail=detail,
        traceId=current_trace_id() or "",
        errors=list(errors),
        nextAction=next_action,
        related=list(related),
    ).model_dump(mode="json")
    for key, value in (extensions or {}).items():
        if key in body:
            raise ValueError(f"확장 멤버가 고정 필드와 겹친다: {key}")
        body[key] = value
    return body


def problem_response(
    status: int,
    code: str,
    title: str,
    *,
    detail: str | None = None,
    errors: Sequence[FieldError] = (),
    next_action: str | None = None,
    related: Sequence[RelatedRef] = (),
    headers: dict[str, str] | None = None,
    extensions: dict[str, Any] | None = None,
) -> JSONResponse:
    return JSONResponse(
        problem_body(
            status,
            code,
            title,
            detail=detail,
            errors=errors,
            next_action=next_action,
            related=related,
            extensions=extensions,
        ),
        status_code=status,
        media_type=PROBLEM_JSON,
        headers=headers,
    )


INTERNAL_ERROR_DETAIL = "요청을 처리하지 못했습니다. 문의 시 요청 참조(traceId)를 알려 주세요."


def internal_error_body() -> dict[str, Any]:
    return problem_body(
        500, "INTERNAL_ERROR", "Internal Server Error", detail=INTERNAL_ERROR_DETAIL
    )


# ------------------------------------------------------------------ 변환 규칙

_HTTP_CODES: dict[int, tuple[str, str]] = {
    400: ("BAD_REQUEST", "Bad Request"),
    401: ("UNAUTHENTICATED", "Unauthenticated"),
    403: ("FORBIDDEN", "Forbidden"),
    404: ("NOT_FOUND", "Not Found"),
    405: ("METHOD_NOT_ALLOWED", "Method Not Allowed"),
    406: ("NOT_ACCEPTABLE", "Not Acceptable"),
    413: ("PAYLOAD_TOO_LARGE", "Payload Too Large"),
    415: ("UNSUPPORTED_MEDIA_TYPE", "Unsupported Media Type"),
    429: ("RATE_LIMITED", "Too Many Requests"),
    503: ("SERVICE_UNAVAILABLE", "Service Unavailable"),
}

_REQUEST_PARTS = {"body", "query", "path", "header", "cookie"}
_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


#: 판별 유니온(`Field(discriminator=...)`)의 태그 구간. 태그는 열거값(UPPER_SNAKE)이고 필드 이름은 camelCase라
#: 겹치지 않는다. 경로에서 빼서 `account.NEW.phone`이 아니라 `account.phone`으로 낸다(V2 Lead 전환 입력).
_UNION_TAG = re.compile(r"^[A-Z][A-Z0-9_]*$")


def field_path(loc: Sequence[int | str]) -> str:
    """pydantic `loc` → `lines[0].quantity` 형식."""
    parts = list(loc)
    if parts and parts[0] in _REQUEST_PARTS:
        parts = parts[1:]
    out = ""
    for part in parts:
        if isinstance(part, int):
            out += f"[{part}]"
        elif _UNION_TAG.match(str(part)):
            continue
        elif _IDENT.match(str(part)):
            out += ("." if out else "") + str(part)
        else:
            out += f"[{part!r}]"
    return out


async def _api_error_handler(_: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, ApiError):  # pragma: no cover - 등록 타입으로만 호출됨
        raise exc
    return problem_response(
        exc.status,
        exc.code,
        exc.title,
        detail=exc.detail,
        errors=exc.errors,
        next_action=exc.next_action,
        related=exc.related,
        headers=exc.headers,
        extensions=exc.extensions,
    )


def field_errors(raw_errors: Iterable[Any]) -> list[FieldError]:
    """Pydantic 오류 목록 → `errors[]`. 코드는 업무 코드(F-07 매핑, `error_codes`),
    경로는 camelCase(요청 모델 alias) + 배열 인덱스. Pydantic 영문 문구는 내보내지 않는다."""
    out: list[FieldError] = []
    for err in raw_errors:
        error_type = str(err.get("type", ""))
        loc = err.get("loc", ())
        null_text = error_type == "string_type" and err.get("input") is None
        if is_reason_field(loc) and (error_type in _REASON_MISSING_TYPES or null_text):
            # 사유 필드 누락·빈값은 어디서나 `REASON_REQUIRED`(api §6.3). 공백뿐인 값은 서비스가 같은 코드로 낸다.
            out.append(
                FieldError(
                    field=field_path(loc), code="REASON_REQUIRED", message="사유를 입력해 주세요."
                )
            )
            continue
        code = business_code(error_type)
        out.append(FieldError(field=field_path(loc), code=code, message=message_for(code, err)))
    return out


#: 사유 필드 이름(요청 모델의 camelCase alias). 누락·빈값이면 `REASON_REQUIRED`.
_REASON_FIELDS = frozenset({"reason", "duplicateOverrideReason"})
_REASON_MISSING_TYPES = frozenset({"missing", "string_too_short"})


def is_reason_field(loc: Sequence[int | str]) -> bool:
    return bool(loc) and str(loc[-1]) in _REASON_FIELDS


def _semantic_errors(request: Request, body: Any) -> list[FieldError]:
    """요청 본문 모델이 `semantic_errors`를 선언했으면 DB 없는 서비스 검증 결과를 가져온다(모든 오류 한 번에)."""
    if not isinstance(body, dict):
        return []
    route = request.scope.get("route")
    body_field = getattr(route, "body_field", None)
    model = getattr(getattr(body_field, "field_info", None), "annotation", None)
    check = getattr(model, "semantic_errors", None)
    if not callable(check):
        return []
    try:
        return [FieldError(field=f, code=c, message=m) for f, c, m in check(body)]
    except Exception:  # 보조 검사 실패가 스키마 오류 응답을 막지 않는다
        logger.exception("semantic_errors 실패: %s", model)
        return []


def _merge_semantic(errors: list[FieldError], extra: list[FieldError]) -> list[FieldError]:
    """스키마 오류가 이미 있는 필드는 그대로 두고, 나머지 필드의 서비스 검증 오류를 덧붙인다."""
    seen = {e.field for e in errors}
    return errors + [e for e in extra if e.field not in seen]


async def _validation_handler(request: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, RequestValidationError):  # pragma: no cover - 등록 타입으로만 호출됨
        raise exc
    raw = list(exc.errors())
    if any(err.get("type") == "json_invalid" for err in raw):
        # 본문 자체가 JSON이 아니면 형식 오류 400 (api §3 calculate "JSON으로 해석되지 않을 때만 400",
        # §6.1 "400 형식 오류"). F-01은 422였다.
        return problem_response(
            400,
            "BAD_REQUEST",
            "Bad Request",
            detail="요청 본문을 JSON으로 해석할 수 없습니다.",
            errors=[FieldError(field="", code="MALFORMED_JSON", message="JSON 형식 오류입니다.")],
        )
    errors = _merge_semantic(field_errors(raw), _semantic_errors(request, exc.body))
    return problem_response(
        422,
        "VALIDATION_ERROR",
        "Validation failed",
        detail=f"{len(errors)}개 항목을 확인해 주세요.",
        errors=errors,
        next_action="FIX_FIELDS",
    )


async def _http_exception_handler(_: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, StarletteHTTPException):  # pragma: no cover - 등록 타입으로만 호출됨
        raise exc
    code, title = _HTTP_CODES.get(exc.status_code, ("HTTP_ERROR", "HTTP Error"))
    # Starlette가 만든 detail(예: "Not Found")은 노출해도 내부 정보가 아니다.
    detail = exc.detail if isinstance(exc.detail, str) and exc.detail != title else None
    headers = dict(exc.headers) if exc.headers else None
    return problem_response(exc.status_code, code, title, detail=detail, headers=headers)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, _api_error_handler)
    app.add_exception_handler(RequestValidationError, _validation_handler)
    app.add_exception_handler(StarletteHTTPException, _http_exception_handler)
    # 처리되지 않은 예외(500)는 RequestContextMiddleware가 잡는다: 응답 헤더에 X-Trace-Id를 붙이고
    # 스택은 로그에만 남긴다.
