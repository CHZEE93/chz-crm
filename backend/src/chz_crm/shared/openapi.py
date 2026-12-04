"""OpenAPI 보강 (api-conventions §1·§6, F-07).

- 오류 응답은 모두 `application/problem+json` + `Problem` 스키마로 바꾼다. FastAPI 기본 422
  (`HTTPValidationError`)는 실제 응답과 다르므로 지운다.
- 412는 `VersionConflictProblem`(Problem + `currentVersion`).
- 라우트는 `responses=problem_responses(400, 412, 428)`로 낼 수 있는 오류를 선언한다.
- 목록 필터·정렬·페이지 파라미터는 `ListSpec.openapi_extra()`(라우트 `openapi_extra`)가 넣고,
  `If-Match`·`Idempotency-Key` 헤더는 명령 실행기 의존성(`chz_crm.shared.command`)이 드러낸다.
"""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi
from pydantic.json_schema import models_json_schema

from chz_crm.shared.concurrency import version_conflict_schema
from chz_crm.shared.error_codes import FIELD_CODES, NEXT_ACTIONS, PROBLEM_CODES
from chz_crm.shared.errors import PROBLEM_JSON, Problem

_DESCRIPTIONS: dict[int, str] = {
    400: "형식 오류·허용되지 않은 필터/정렬·페이지 크기 초과 (INVALID_FILTER, INVALID_SORT, PAGE_SIZE_EXCEEDED, …)",
    401: "인증 필요·세션 만료 (UNAUTHENTICATED, SESSION_EXPIRED)",
    403: "권한 없음·CSRF 토큰 없음·불일치 (FORBIDDEN, CSRF_FAILED)",
    404: "없음 또는 범위 밖",
    409: "업무 규칙 거부·멱등 처리 중 (IDEMPOTENCY_IN_PROGRESS, …)",
    412: "If-Match 버전 불일치 (VERSION_CONFLICT, currentVersion 포함)",
    422: "입력 검증 실패 (VALIDATION_ERROR + errors[].code, IDEMPOTENCY_KEY_REUSED)",
    428: "If-Match 없음 (PRECONDITION_REQUIRED)",
    429: "로그인 시도 제한 (RATE_LIMITED: IP 과다 시도, ACCOUNT_LOCKED: 계정 잠금, Retry-After 헤더)",
}

_PROBLEM_REF = "#/components/schemas/Problem"
_VERSION_CONFLICT_REF = "#/components/schemas/VersionConflictProblem"


def problem_responses(*statuses: int) -> dict[int | str, dict[str, Any]]:
    """라우트 `responses=`용. 본문 스키마는 `install_openapi`가 problem+json으로 맞춘다."""
    return {s: {"description": _DESCRIPTIONS.get(s, "오류"), "model": Problem} for s in statuses}


def _problem_content(status: int) -> dict[str, Any]:
    ref = _VERSION_CONFLICT_REF if status == 412 else _PROBLEM_REF
    return {PROBLEM_JSON: {"schema": {"$ref": ref}}}


def _inject_code_enums(components: dict[str, Any]) -> None:
    """코드 열거값은 `error_codes` 등록 목록에서만 만든다(손으로 적은 사본 없음)."""
    components["Problem"]["properties"]["code"]["enum"] = sorted(PROBLEM_CODES)
    components["FieldError"]["properties"]["code"]["enum"] = sorted(FIELD_CODES)
    components["Problem"]["properties"]["nextAction"] = {
        "anyOf": [{"type": "string", "enum": sorted(NEXT_ACTIONS)}, {"type": "null"}]
    }


def customize_openapi(schema: dict[str, Any]) -> dict[str, Any]:
    components = schema.setdefault("components", {}).setdefault("schemas", {})
    _, defs = models_json_schema(
        [(Problem, "serialization")], ref_template="#/components/schemas/{model}"
    )
    components.update(defs.get("$defs", {}))
    _inject_code_enums(components)
    components["VersionConflictProblem"] = version_conflict_schema()
    for name in ("HTTPValidationError", "ValidationError"):
        components.pop(name, None)

    for path_item in schema.get("paths", {}).values():
        for operation in path_item.values():
            if not isinstance(operation, dict) or "responses" not in operation:
                continue
            for status_text, response in operation["responses"].items():
                if not status_text.isdigit() or int(status_text) < 400:
                    continue
                status = int(status_text)
                response["content"] = _problem_content(status)
                if response.get("description") in (None, "Validation Error"):
                    response["description"] = _DESCRIPTIONS.get(status, "오류")
    return schema


def install_openapi(app: FastAPI) -> None:
    def openapi() -> dict[str, Any]:
        if app.openapi_schema is None:
            app.openapi_schema = customize_openapi(
                get_openapi(
                    title=app.title,
                    version=app.version,
                    routes=app.routes,
                    description=app.description,
                )
            )
        return app.openapi_schema

    app.openapi = openapi  # type: ignore[method-assign]
