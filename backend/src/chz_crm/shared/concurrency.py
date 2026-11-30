"""낙관적 동시성: ETag 발급과 `If-Match` 검사 (api-conventions §7, ADR-009, 기술 사실 D-3).

- 발급: 강한 ETag `"<version>"`. 단건 응답 헤더 `ETag` + 본문 `version`(목록 항목에도 `version`).
- `If-Match` 검사(`check_if_match`):
  - 없음 → 428 `PRECONDITION_REQUIRED`
  - `"3"`·`W/"3"` → 정수 3으로 비교(의도된 완화: RFC 9110 §13.1.1 강한 비교 이탈, D-3 결정).
    일치 → 진행, 불일치 → 412 `VERSION_CONFLICT` + `currentVersion` + 현재 `ETag`
  - 형식 오류(따옴표 없음·숫자 아님·빈 값), 여러 태그 목록, `*` → 400 `BAD_REQUEST`
    (`*`은 버전 검사를 건너뛰는 요청이라 지원하지 않는 형식으로 거부 — 잠정, `IF_MATCH_STAR_ERROR`)
- `VersionConflict`(F-02 Unit of Work: `ensure_version`, flush 시점 `StaleDataError`) → 412.
  flush 시점 경합은 현재 버전을 모르므로 `currentVersion: null`.

검사 순서는 멱등 재생·권한·범위·업무 멱등 **뒤**다(rules §7). 직접 부르지 말고 명령 실행기
(`chz_crm.shared.command`)의 `current_version` 단계로 쓴다. 단건 응답은 `versioned_response`.
"""

from __future__ import annotations

import re
from typing import Annotated, Any

from fastapi import FastAPI, Header, Request
from fastapi.responses import JSONResponse

from chz_crm.shared.api_model import ApiModel
from chz_crm.shared.errors import ApiError, problem_response
from chz_crm.shared.uow import VersionConflict

IF_MATCH_HEADER = "If-Match"
ETAG_HEADER = "ETag"

#: `If-Match: *`의 응답 (잠정 결정 2026-11-30: 400 BAD_REQUEST. Architect 확인 대기 — 바꾸려면 여기만)
IF_MATCH_STAR_ERROR: tuple[int, str, str] = (400, "BAD_REQUEST", "Bad Request")
_MAX_VERSION = 2**31 - 1
_TAG = re.compile(r'^(W/)?"([0-9]{1,10})"$')

IF_MATCH_DESCRIPTION = (
    '낙관적 잠금 버전. 응답의 ETag 또는 본문 version을 `"3"` 형식으로 보낸다(`W/"3"`도 같은 버전으로 본다). '
    "없으면 428, 버전이 다르면 412(currentVersion 포함), 형식 오류·`*`·여러 태그는 400."
)

#: 엔드포인트 시그니처에 넣어 OpenAPI에 헤더를 드러낸다. 값 검사는 명령 실행기가 순서에 맞춰 한다.
IfMatchHeader = Annotated[
    str | None, Header(alias=IF_MATCH_HEADER, description=IF_MATCH_DESCRIPTION)
]


def etag(version: int) -> str:
    """강한 ETag `"<version>"`."""
    return f'"{int(version)}"'


def etag_headers(version: int) -> dict[str, str]:
    return {ETAG_HEADER: etag(version)}


def versioned_response(body: ApiModel, version: int, *, status: int = 200) -> JSONResponse:
    """단건 응답: 본문(`version` 포함) + `ETag`."""
    return JSONResponse(body.to_json(), status_code=status, headers=etag_headers(version))


def _bad_if_match(detail: str) -> ApiError:
    return ApiError(400, "BAD_REQUEST", "Bad Request", detail=detail)


def parse_if_match(raw: str) -> int:
    """`If-Match` 값 → 정수 버전. 받지 않는 형식은 400 (`*`은 `IF_MATCH_STAR_ERROR`)."""
    value = raw.strip()
    if value == "*":
        status, code, title = IF_MATCH_STAR_ERROR
        raise ApiError(
            status,
            code,
            title,
            detail='If-Match에는 특정 버전 태그(예: "3")가 필요합니다. "*"는 지원하지 않습니다.',
        )
    if "," in value:
        raise _bad_if_match('If-Match에는 버전 태그 하나만 보낼 수 있습니다(예: "3").')
    m = _TAG.match(value)
    if m is None:
        raise _bad_if_match('If-Match 형식이 올바르지 않습니다(예: "3").')
    version = int(m.group(2))
    if version > _MAX_VERSION:
        raise _bad_if_match("If-Match 버전 값이 범위를 벗어났습니다.")
    return version


def precondition_required() -> ApiError:
    return ApiError(
        428,
        "PRECONDITION_REQUIRED",
        "Precondition Required",
        detail="If-Match 헤더가 필요합니다. 최신 데이터의 버전을 보내 주세요.",
        next_action="RELOAD",
    )


def version_conflict(current_version: int | None) -> ApiError:
    return ApiError(
        412,
        "VERSION_CONFLICT",
        "Precondition Failed",
        detail="다른 사용자가 먼저 변경했습니다. 최신 데이터를 다시 불러와 확인해 주세요.",
        next_action="RELOAD",
        headers=etag_headers(current_version) if current_version is not None else None,
        extensions={"currentVersion": current_version},
    )


def check_if_match(raw: str | None, current_version: int) -> int:
    """`If-Match`를 현재 버전과 비교한다. 일치하면 요청 버전을 돌려준다."""
    if raw is None or raw.strip() == "":
        raise precondition_required()
    expected = parse_if_match(raw)
    if expected != current_version:
        raise version_conflict(current_version)
    return expected


async def _version_conflict_handler(_: Request, exc: Exception) -> JSONResponse:
    if not isinstance(exc, VersionConflict):  # pragma: no cover - 등록 타입으로만 호출됨
        raise exc
    err = version_conflict(exc.current_version)
    return problem_response(
        err.status,
        err.code,
        err.title,
        detail=err.detail,
        next_action=err.next_action,
        headers=err.headers,
        extensions=err.extensions,
    )


def install_concurrency_handlers(app: FastAPI) -> None:
    app.add_exception_handler(VersionConflict, _version_conflict_handler)


def version_conflict_schema() -> dict[str, Any]:
    """OpenAPI: 412 본문 = Problem + `currentVersion`."""
    return {
        "allOf": [
            {"$ref": "#/components/schemas/Problem"},
            {
                "type": "object",
                "required": ["currentVersion"],
                "properties": {"currentVersion": {"type": ["integer", "null"]}},
            },
        ]
    }
