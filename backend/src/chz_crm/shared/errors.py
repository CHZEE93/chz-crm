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
from pydantic import BaseModel, ConfigDict
from starlette.exceptions import HTTPException as StarletteHTTPException

from chz_crm.shared.context import current_trace_id

logger = logging.getLogger(__name__)

PROBLEM_JSON = "application/problem+json"
PROBLEM_TYPE_BASE = "https://chz-crm.invalid/problems/"


class FieldError(BaseModel):
    model_config = ConfigDict(frozen=True)
    field: str
    code: str
    message: str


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
    traceId: str | None  # JSON 필드명은 camelCase (api §2)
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
    ) -> None:
        super().__init__(f"{status} {code}")
        self.status = status
        self.code = code
        self.title = title
        self.detail = detail
        self.errors = list(errors)
        self.next_action = next_action
        self.related = list(related)
        self.headers = headers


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
) -> dict[str, Any]:
    return Problem(
        type=problem_type(code),
        title=title,
        status=status,
        code=code,
        detail=detail,
        traceId=current_trace_id(),
        errors=list(errors),
        nextAction=next_action,
        related=list(related),
    ).model_dump(mode="json")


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


def field_path(loc: Sequence[int | str]) -> str:
    """pydantic `loc` → `lines[0].quantity` 형식."""
    parts = list(loc)
    if parts and parts[0] in _REQUEST_PARTS:
        parts = parts[1:]
    out = ""
    for part in parts:
        if isinstance(part, int):
            out += f"[{part}]"
        elif _IDENT.match(str(part)):
            out += ("." if out else "") + str(part)
        else:
            out += f"[{part!r}]"
    return out


def _validation_code(error_type: str) -> str:
    if error_type == "missing":
        return "REQUIRED"
    return error_type.upper().replace(".", "_")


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
    )


async def _validation_handler(_: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, RequestValidationError):  # pragma: no cover - 등록 타입으로만 호출됨
        raise exc
    errors = [
        FieldError(
            field=field_path(err.get("loc", ())),
            code=_validation_code(str(err.get("type", "invalid"))),
            message=str(err.get("msg", "")),
        )
        for err in exc.errors()
    ]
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
