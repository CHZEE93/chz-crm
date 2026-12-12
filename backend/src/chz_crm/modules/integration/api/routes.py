"""연동 요청 API (integration-contract §5.3, api-conventions §3·§3.2·§4, V7 C-11·C-12). `chz_crm.main`이 `/api/v1`
아래에 단다.

- 권한: 조회 `integration.read`, 재개 `integration.retry`, 매핑 정정 `integration.mapping.manage` — 기본 역할 중
  연동 운영자(`INTEGRATION_OPERATOR`)만 갖는다(COMPANY). 범위는 같은 기업 전체(소유자 없음).
- `GET /integration/requests` — cursor 목록(`limit`·`cursor` → `nextCursor`), 기본 정렬 `-createdAt`.
- `GET /integration/requests/summary` — 상태별 건수(탭), 목록 필터 중 `status` 제외.
- `GET /integration/requests/{id}` — 단건 + `ETag`: 시도 이력·조치 사유 코드·문구·현재/마지막 매핑·`availableActions`
  (`retry`·`update-mappings`).
- `PUT /integration/requests/{id}/mappings` — 매핑 등록·정정. `If-Match` 필수(요청 `version`), 성공하면 +1.
  `Idempotency-Key` 선택. 상업 스냅샷·해시 불변.
- `POST /integration/requests/{id}/actions/retry` — 수동 재개. `If-Match` 필수, `Idempotency-Key` **필수**
  (없으면 400 `IDEMPOTENCY_KEY_REQUIRED`), 사유 필수(422 `REASON_REQUIRED`).
"""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response

from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration.application import requests as service
from chz_crm.modules.integration.application.access import (
    INTEGRATION_MAPPING_MANAGE,
    INTEGRATION_READ,
    INTEGRATION_RETRY,
)
from chz_crm.modules.integration.application.dto import (
    IntegrationMappingsIn,
    IntegrationRequestDetail,
    IntegrationRequestItem,
    IntegrationRequestSummaryOut,
    IntegrationRetryIn,
)
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    IdempotencyMode,
    StageFn,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.listing import CursorPage, ListQuery
from chz_crm.shared.openapi import idempotency_key_required, problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

REQUESTS = "/integration/requests"
REQUEST = f"{REQUESTS}/{{request_id}}"


def _auth(ctx: CommandContext) -> iam.Authorization:
    authorization: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
    return authorization


def _result(ctx: CommandContext, request: Any) -> CommandResult:
    body = service.request_detail(ctx.session, _auth(ctx), request)
    return CommandResult(
        body,
        version=request.version,
        resource_ref=f"integration_request:{request.id}",
    )


def _scope(request_id: UUID, permission: str) -> StageFn:
    def scope(ctx: CommandContext) -> None:
        ctx.target = service.load_for_command(ctx.session, _auth(ctx), request_id, permission)

    return scope


def build_router() -> APIRouter:
    router = APIRouter(tags=["integration"])

    @router.get(
        REQUESTS,
        response_model=CursorPage[IntegrationRequestItem],
        responses=problem_responses(400, 401, 403),
        openapi_extra=service.REQUEST_LIST.openapi_extra(),
    )
    def list_requests(
        auth: Annotated[iam.Authorization, Depends(INTEGRATION_READ)],
        query: Annotated[ListQuery, Depends(service.REQUEST_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """연동 요청 목록(cursor). 검색어 `q` = 견적 번호·고객명·고객 번호·외부 주문 참조."""

        def fn(s: Any) -> dict[str, Any]:
            rows, next_cursor = service.list_requests(s, query, auth)
            items = [service.request_item(r).to_json() for r in rows]
            return query.to_cursor_page(items, next_cursor).to_json()

        return JSONResponse(uow.run(fn))

    summary_extra = service.REQUEST_SUMMARY.openapi_extra()
    summary_extra["parameters"] = [
        p for p in summary_extra["parameters"] if p["name"] not in service.SUMMARY_HIDDEN_PARAMS
    ]

    # `/{request_id}`보다 먼저 등록한다(경로 `summary`가 id 자리로 해석되지 않게)
    @router.get(
        f"{REQUESTS}/summary",
        response_model=IntegrationRequestSummaryOut,
        responses=problem_responses(400, 401, 403),
        openapi_extra=summary_extra,
    )
    def request_summary(
        auth: Annotated[iam.Authorization, Depends(INTEGRATION_READ)],
        query: Annotated[ListQuery, Depends(service.REQUEST_SUMMARY.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """상태별 건수(탭): `{total, byStatus: [{status, count}]}` — 모든 상태, 0 포함. 목록과 같은 필터(`q`·`isMock`·
        `createdAt`·`actionCode`·`sourceRevisionId`)를 받고 `status`는 받지 않는다."""
        return JSONResponse(uow.run(lambda s: service.status_counts(s, query, auth).to_json()))

    @router.get(
        REQUEST,
        response_model=IntegrationRequestDetail,
        responses=problem_responses(401, 403, 404),
    )
    def get_request(
        request_id: UUID,
        auth: Annotated[iam.Authorization, Depends(INTEGRATION_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """연동 요청 단건 + `ETag`(시도 이력·조치 사유·매핑·`availableActions`)."""

        def fn(s: Any) -> IntegrationRequestDetail:
            return service.request_detail(s, auth, service.get_request(s, request_id, auth))

        body = uow.run(fn)
        return versioned_response(body, body.version)

    @router.put(
        f"{REQUEST}/mappings",
        response_model=IntegrationRequestDetail,
        dependencies=[Depends(INTEGRATION_MAPPING_MANAGE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def update_mappings(
        request_id: UUID, body: IntegrationMappingsIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """ERP 매핑 등록·정정(고객·라인 품목·단위). 공통 매핑 테이블에 저장되어 다른 요청에도 쓰인다. 상업 스냅샷은
        바꾸지 않는다. PROCESSING·SUCCEEDED 요청은 409 `INTEGRATION_NOT_RETRYABLE`. 다른 고객·품목에 이미 연결된
        ERP ID는 422 `EXTERNAL_ID_ALREADY_LINKED`, 요청에 없는 라인 번호·같은 품목의 다른 매핑은 422 `INVALID_VALUE`."""
        return runner.run(
            Command(
                authorize=INTEGRATION_MAPPING_MANAGE.authorize,
                scope=_scope(request_id, "integration.mapping.manage"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(
                    ctx,
                    service.update_mappings(
                        ctx.session, ctx.target, body, now=ctx.now, actor=ctx.tenant.user_id
                    ),
                ),
            )
        )

    @router.post(
        f"{REQUEST}/actions/retry",
        response_model=IntegrationRequestDetail,
        dependencies=[Depends(INTEGRATION_RETRY.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
        openapi_extra=idempotency_key_required(),
    )
    def retry(
        request_id: UUID, body: IntegrationRetryIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """수동 재개(ACTION_REQUIRED·RETRYABLE_FAILURE → PENDING, 자동 재시도 0). 같은 키·같은 상업 스냅샷, 매핑은
        다음 전달 때 새로 읽는다. 그 밖의 상태는 409 `INTEGRATION_NOT_RETRYABLE`. `Idempotency-Key` 필수."""
        return runner.run(
            Command(
                authorize=INTEGRATION_RETRY.authorize,
                scope=_scope(request_id, "integration.retry"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(
                    ctx, service.retry(ctx.session, ctx.target, body, now=ctx.now)
                ),
                idempotency=IdempotencyMode.REQUIRED,
            )
        )

    return router
