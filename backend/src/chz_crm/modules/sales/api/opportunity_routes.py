"""영업기회 API (api-conventions §2·§3·§4, V3 C-04). 라우터는 `chz_crm.main`이 `/api/v1` 아래에 단다.

- 조회: 의존성 `Permission`(인증 → 권한 403) → 리소스 스코프(범위 밖 404). 영업기회는 요약 수준이 없다.
- 명령: 명령 실행기(인증 → CSRF → 전송 멱등 재생 → 권한 → 범위 → If-Match → 실행). `Idempotency-Key`는 모두 **선택**
  (api §8 — 필수는 Lead convert·견적 accept·연동 retry뿐). PATCH·행위는 `If-Match` 필수(428/412).
- 행위: `change-stage`·`lose`·`reopen`·`transfer`. **`win`은 없다**(Won은 견적 수락의 결과, `sales.public.mark_won`).
- Kanban = 목록 API를 단계별로(`?stageId=`) 부르고, 열 머리의 건수·합계는 `stage-summary`(같은 필터·같은 스코프).
"""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application import opportunities as service
from chz_crm.modules.sales.application import opportunity_present as present
from chz_crm.modules.sales.application import stages as stage_repo
from chz_crm.modules.sales.application.opportunity_access import (
    OPPORTUNITY_CHANGE_STAGE,
    OPPORTUNITY_CREATE,
    OPPORTUNITY_LOSE,
    OPPORTUNITY_READ,
    OPPORTUNITY_REOPEN,
    OPPORTUNITY_TRANSFER,
    OPPORTUNITY_UPDATE,
)
from chz_crm.modules.sales.application.opportunity_dto import (
    ChangeStageIn,
    LoseIn,
    OpportunityCreateIn,
    OpportunityDetail,
    OpportunityItem,
    OpportunityPatchIn,
    OpportunityTransferIn,
    PipelineStageList,
    ReopenIn,
    StageHistoryList,
    StageSummaryOut,
)
from chz_crm.shared.command import (
    AuthenticatedTenant,
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.listing import ListQuery, Page
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

OPPORTUNITIES = "/opportunities"
PIPELINE_STAGES = "/pipeline-stages"


def _auth(ctx: CommandContext) -> iam.Authorization:
    authorization: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
    return authorization


def _result(ctx: CommandContext, opportunity: Any, *, status: int = 200) -> CommandResult:
    body = present.opportunity_detail(ctx.session, _auth(ctx), opportunity, ctx.hooks)
    location = f"/api/v1{OPPORTUNITIES}/{opportunity.id}" if status == 201 else None
    return CommandResult(
        body,
        status=status,
        version=opportunity.version,
        location=location,
        resource_ref=f"opportunity:{opportunity.id}",
    )


def build_router() -> APIRouter:
    router = APIRouter(tags=["sales"])

    # ------------------------------------------------------------ 단계

    @router.get(PIPELINE_STAGES, response_model=PipelineStageList, responses=problem_responses(401))
    def list_pipeline_stages(tenant: AuthenticatedTenant, uow: UnitOfWorkDep) -> JSONResponse:
        """기본 파이프라인의 단계(정렬 순, 비활성 포함). Kanban 열과 단계 이동·재개 대상의 `stageId` 조회 경로."""

        def fn(s: Any) -> dict[str, Any]:
            pipeline = stage_repo.default_pipeline(s)
            items = [
                present.pipeline_stage_out(x) for x in stage_repo.pipeline_stages(s, pipeline.id)
            ]
            return PipelineStageList(items=items).to_json()

        return JSONResponse(uow.run(fn))

    # ------------------------------------------------------------ 조회

    @router.get(
        OPPORTUNITIES,
        response_model=Page[OpportunityItem],
        responses=problem_responses(400, 401, 403),
        openapi_extra=service.OPPORTUNITY_LIST.openapi_extra(),
    )
    def list_opportunities(
        auth: Annotated[iam.Authorization, Depends(OPPORTUNITY_READ)],
        query: Annotated[ListQuery, Depends(service.OPPORTUNITY_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """영업기회 목록·검색(`q`: 기회 번호·기회명).

        Kanban은 단계별로 `stageId`, 고객 상세 기회 탭은 `accountId`·`status`."""

        def fn(s: Any) -> dict[str, Any]:
            rows, total = service.list_opportunities(s, query, auth)
            items = present.opportunity_items(s, auth.company_id, rows)
            return query.to_page([i.to_json() for i in items], total).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{OPPORTUNITIES}/stage-summary",
        response_model=StageSummaryOut,
        responses=problem_responses(400, 401, 403),
        openapi_extra=service.OPPORTUNITY_LIST.openapi_extra(),
    )
    def opportunity_stage_summary(
        auth: Annotated[iam.Authorization, Depends(OPPORTUNITY_READ)],
        query: Annotated[ListQuery, Depends(service.OPPORTUNITY_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """단계별 건수·예상 공급가액 합(Kanban 열 머리). 목록과 같은 필터·검색·스코프 — 페이지·정렬은 쓰지 않는다.

        건수 합(`total`) = 같은 필터 목록의 `total`. 기회가 없는 활성 단계도 0으로 나온다."""

        def fn(s: Any) -> dict[str, Any]:
            counts, total = service.stage_summary(s, query, auth)
            return present.stage_summary_out(s, counts, total).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{OPPORTUNITIES}/{{opportunity_id}}",
        response_model=OpportunityDetail,
        responses=problem_responses(401, 403, 404),
    )
    def get_opportunity(
        request: Request,
        opportunity_id: UUID,
        auth: Annotated[iam.Authorization, Depends(OPPORTUNITY_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """영업기회 단건(`ETag`). `availableActions`는 같은 전이표·권한으로 만든다(표시용, 최종 판단은 행위 호출 시)."""

        def fn(s: Any) -> OpportunityDetail:
            return present.opportunity_detail(
                s,
                auth,
                service.get_opportunity(s, opportunity_id, auth),
                request.app.state.hooks,
            )

        body = uow.run(fn)
        return versioned_response(body, body.version)

    @router.get(
        f"{OPPORTUNITIES}/{{opportunity_id}}/stage-history",
        response_model=StageHistoryList,
        responses=problem_responses(401, 403, 404),
    )
    def get_stage_history(
        opportunity_id: UUID,
        auth: Annotated[iam.Authorization, Depends(OPPORTUNITY_READ)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """단계·상태 전이와 이관 이력(시각 오름차순, 화면 `변경 이력`). 조회만으로는 이력이 생기지 않는다."""

        def fn(s: Any) -> dict[str, Any]:
            opportunity = service.get_opportunity(s, opportunity_id, auth)
            rows = service.stage_history(s, opportunity)
            return StageHistoryList(
                items=present.history_entries(s, auth.company_id, rows)
            ).to_json()

        return JSONResponse(uow.run(fn))

    # ------------------------------------------------------------ 생성·수정

    @router.post(
        OPPORTUNITIES,
        status_code=201,
        response_model=OpportunityDetail,
        dependencies=[Depends(OPPORTUNITY_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 422),
    )
    def create_opportunity(
        request: Request, body: OpportunityCreateIn, runner: CommandRunnerDep
    ) -> Response:
        """기존 활성 고객으로 영업기회 등록(201 + `Location` + `ETag`). 시작 단계는 첫 활성 진행 단계.

        보관 고객 409 `ACCOUNT_ARCHIVED`, 다른 고객·비활성 담당자 409 `CONTACT_NOT_IN_ACCOUNT`,
        비활성 소유자 409 `INACTIVE_ASSIGNEE`, 영업 담당자가 남을 소유자로 지정하면 403."""
        database = request.app.state.database

        def execute(ctx: CommandContext) -> CommandResult:
            opportunity = service.create_opportunity(
                ctx.session,
                _auth(ctx),
                body,
                allocate_number=lambda: iam.preallocate_number(
                    database, tenant=ctx.tenant, doc_type=iam.DocType.OPPORTUNITY, now=ctx.now
                ),
            )
            return _result(ctx, opportunity, status=201)

        return runner.run(Command(authorize=OPPORTUNITY_CREATE.authorize, execute=execute))

    @router.patch(
        f"{OPPORTUNITIES}/{{opportunity_id}}",
        response_model=OpportunityDetail,
        dependencies=[Depends(OPPORTUNITY_UPDATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def update_opportunity(
        opportunity_id: UUID, body: OpportunityPatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """기회명·고객 담당자·예상 공급가액·예상 수주일 수정(보낸 필드만). 진행 중만(종결 409).

        고객·단계·상태·소유자는 바꿀 수 없다(고객은 생성 후 고정, 나머지는 행위)."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_for_command(
                ctx.session,
                _auth(ctx),
                opportunity_id,
                "opportunity.update",
                lock_account=body.primary_contact_id is not None,
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _result(ctx, service.update_opportunity(ctx.session, ctx.target, body))

        return runner.run(
            Command(
                authorize=OPPORTUNITY_UPDATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    # ------------------------------------------------------------ 행위

    @router.post(
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/change-stage",
        response_model=OpportunityDetail,
        dependencies=[Depends(OPPORTUNITY_CHANGE_STAGE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def change_stage(
        opportunity_id: UUID, body: ChangeStageIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """진행 단계 간 이동(전후). 앞 순서로 되돌리면 `reason` 필수(422 `REASON_REQUIRED`).

        성공·실패 단계로는 옮길 수 없다(422 `INVALID_CHOICE` — 성공은 견적 수락, 실패는 `lose`). 종결 기회는 409."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_for_command(
                ctx.session, _auth(ctx), opportunity_id, "opportunity.change_stage"
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _result(ctx, service.change_stage(ctx.session, ctx.target, body))

        return runner.run(
            Command(
                authorize=OPPORTUNITY_CHANGE_STAGE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/lose",
        response_model=OpportunityDetail,
        dependencies=[Depends(OPPORTUNITY_LOSE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def lose(opportunity_id: UUID, body: LoseIn, runner: VersionedCommandRunnerDep) -> Response:
        """실패(Lost) 처리. 손실 사유 필수(코드셋 `LOSS_REASON`).

        메모 필수 코드(기타)는 `note` 필수(422 `NOTE_REQUIRED`).

        견적(V6): 유효한 미결 견적(PENDING_APPROVAL·APPROVED·SENT)이 있으면 409 `OPEN_QUOTATION_EXISTS`
        (`withdrawQuotation`을 주면 같은 트랜잭션에서 철회 후 Lost). 유효한 DRAFT는 자동 철회(사유 "기회 Lost"),
        만료된 견적은 만료를 기록한다.

        종료 기록: `closedAt`(서버 시각)·종료 시 담당자. 진행 중이 아니면 409."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_for_command(
                ctx.session, _auth(ctx), opportunity_id, "opportunity.lose"
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _result(
                ctx,
                service.lose(
                    ctx.session, ctx.target, body, hooks=ctx.hooks, authorization=_auth(ctx)
                ),
            )

        return runner.run(
            Command(
                authorize=OPPORTUNITY_LOSE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/reopen",
        response_model=OpportunityDetail,
        dependencies=[Depends(OPPORTUNITY_REOPEN.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def reopen(opportunity_id: UUID, body: ReopenIn, runner: VersionedCommandRunnerDep) -> Response:
        """실패 기회 재개(영업 관리자, 사유 필수). 직전 진행 단계로 돌아가고 종료 기록을 되돌린다.

        직전 단계가 비활성이면 `targetStageId`(활성 진행 단계) 필수. 보관 고객의 기회는 409 `ACCOUNT_ARCHIVED`."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_for_command(
                ctx.session, _auth(ctx), opportunity_id, "opportunity.reopen", lock_account=True
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _result(ctx, service.reopen(ctx.session, ctx.target, body))

        return runner.run(
            Command(
                authorize=OPPORTUNITY_REOPEN.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/transfer",
        response_model=OpportunityDetail,
        dependencies=[Depends(OPPORTUNITY_TRANSFER.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def transfer(
        opportunity_id: UUID, body: OpportunityTransferIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """소유자 이관(영업 관리자). 종료 기회도 가능 — 종료 실적은 종료 시 담당자에 남는다.

        새 소유자는 같은 기업의 활성 사용자(아니면 409 `INACTIVE_ASSIGNEE`).
        견적 소유자도 같은 트랜잭션에서 따라간다."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_for_command(
                ctx.session,
                _auth(ctx),
                opportunity_id,
                "opportunity.transfer",
                new_owner=body.owner_user_id,
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _result(
                ctx,
                service.transfer(ctx.session, ctx.target, body.owner_user_id, hooks=ctx.hooks),
            )

        return runner.run(
            Command(
                authorize=OPPORTUNITY_TRANSFER.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    return router
