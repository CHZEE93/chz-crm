"""Lead API (api-conventions §2·§3, C-03). 라우터는 `chz_crm.main`이 `/api/v1` 아래에 단다. Lead 전용 파일.

- 조회: 의존성 `Permission`(인증 → 권한 403) → 리소스 스코프(범위 밖 404). 요약(SUMMARY) 응답은 없다.
- 명령: 명령 실행기(인증 → CSRF → 전송 멱등 재생 → 권한 → 범위 → 업무 멱등 → If-Match → 실행).
  `Idempotency-Key`는 전환(`convert`)만 **필수**(없으면 400 `IDEMPOTENCY_KEY_REQUIRED`), 나머지는 선택.
  `If-Match`는 생성 외 모든 명령에 필수(없으면 428).
"""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application import lead_conversion, lead_present, leads
from chz_crm.modules.sales.application.lead_access import (
    LEAD_CONVERT,
    LEAD_CREATE,
    LEAD_READ,
    LEAD_REOPEN,
    LEAD_TRANSFER,
    LEAD_TRANSITION,
    LEAD_UPDATE,
)
from chz_crm.modules.sales.application.lead_dto import (
    LeadConvertIn,
    LeadCreateIn,
    LeadDetail,
    LeadDisqualifyIn,
    LeadItem,
    LeadPatchIn,
    LeadReopenIn,
    LeadTransferIn,
)
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    IdempotencyMode,
    StageFn,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.listing import ListQuery, Page
from chz_crm.shared.openapi import (
    idempotency_key_required,
    problem_extension,
    problem_responses,
)
from chz_crm.shared.uow import UnitOfWorkDep

LEADS = "/leads"

#: 전환 409: 업무 규칙 거부 + 새 고객 확정 키 충돌(`candidates`, 고객 등록과 같은 스키마)
_CONVERT_409 = problem_extension(
    409,
    "DuplicateAccountProblem",
    description=(
        "업무 규칙 거부: ALREADY_CONVERTED(related에 권한 안의 결과), INVALID_STATE_TRANSITION, "
        "CONTACT_NOT_IN_ACCOUNT, ACCOUNT_ARCHIVED, INACTIVE_ASSIGNEE, DUPLICATE_ACCOUNT(candidates 포함), "
        "DUPLICATE_REQUIRES_ADMIN, IDEMPOTENCY_IN_PROGRESS, …"
    ),
    properties={
        "candidates": {
            "type": "array",
            "items": {"$ref": "#/components/schemas/DuplicateCandidate"},
            "description": "DUPLICATE_ACCOUNT일 때만 있다",
        }
    },
)


def _auth(ctx: CommandContext) -> iam.Authorization:
    authorization: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
    return authorization


def _result(ctx: CommandContext, lead: Any, *, status: int = 200) -> CommandResult:
    body = lead_present.lead_detail(ctx.session, _auth(ctx), lead, ctx.hooks)
    location = f"/api/v1{LEADS}/{lead.id}" if status == 201 else None
    return CommandResult(
        body, status=status, version=lead.version, location=location, resource_ref=f"lead:{lead.id}"
    )


def _scope(lead_id: UUID, permission: str) -> StageFn:
    def scope(ctx: CommandContext) -> None:
        ctx.target = leads.load_for_command(ctx.session, _auth(ctx), lead_id, permission)

    return scope


def build_router() -> APIRouter:
    router = APIRouter(tags=["lead"])

    # ------------------------------------------------------------ 조회

    @router.get(
        LEADS,
        response_model=Page[LeadItem],
        responses=problem_responses(400, 401, 403),
        openapi_extra=leads.LEAD_LIST.openapi_extra(),
    )
    def list_leads(
        auth: Annotated[iam.Authorization, Depends(LEAD_READ)],
        query: Annotated[ListQuery, Depends(leads.LEAD_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """Lead 목록·검색(`q`: 회사명·담당자 이름·이메일). 영업 담당자는 자기 소유만."""

        def fn(s: Any) -> dict[str, Any]:
            rows, total = leads.list_leads(s, query, auth)
            items = lead_present.lead_items(s, auth.company_id, rows)
            return query.to_page([i.to_json() for i in items], total).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{LEADS}/{{lead_id}}",
        response_model=LeadDetail,
        responses=problem_responses(401, 403, 404),
    )
    def get_lead(
        request: Request,
        lead_id: UUID,
        auth: Annotated[iam.Authorization, Depends(LEAD_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """Lead 단건 + `ETag`. 전환된 Lead는 `conversion`(권한 범위 밖 결과는 null)."""

        def fn(s: Any) -> LeadDetail:
            return lead_present.lead_detail(
                s, auth, leads.get_lead(s, lead_id, auth), request.app.state.hooks
            )

        body = uow.run(fn)
        return versioned_response(body, body.version)

    # ------------------------------------------------------------ 생성·수정

    @router.post(
        LEADS,
        status_code=201,
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 409, 422),
    )
    def create_lead(body: LeadCreateIn, runner: CommandRunnerDep) -> Response:
        """Lead 생성(201 + `Location` + `ETag`, 상태 NEW). 소유자는 같은 기업의 활성 사용자."""

        def execute(ctx: CommandContext) -> CommandResult:
            return _result(ctx, leads.create_lead(ctx.session, _auth(ctx), body), status=201)

        return runner.run(Command(authorize=LEAD_CREATE.authorize, execute=execute))

    @router.patch(
        f"{LEADS}/{{lead_id}}",
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_UPDATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def update_lead(
        lead_id: UUID, body: LeadPatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """Lead 수정(보낸 필드만). 전환·부적격 Lead는 409 `INVALID_STATE_TRANSITION`."""
        return runner.run(
            Command(
                authorize=LEAD_UPDATE.authorize,
                scope=_scope(lead_id, "lead.update"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(ctx, leads.update_lead(ctx.session, ctx.target, body)),
            )
        )

    # ------------------------------------------------------------ 상태 전이

    @router.post(
        f"{LEADS}/{{lead_id}}/actions/start-contact",
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_TRANSITION.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 428),
    )
    def start_contact(lead_id: UUID, runner: VersionedCommandRunnerDep) -> Response:
        """접촉 시작(NEW → CONTACTING)."""
        return runner.run(
            Command(
                authorize=LEAD_TRANSITION.authorize,
                scope=_scope(lead_id, "lead.transition"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(ctx, leads.start_contact(ctx.session, ctx.target)),
            )
        )

    @router.post(
        f"{LEADS}/{{lead_id}}/actions/qualify",
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_TRANSITION.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 428),
    )
    def qualify(lead_id: UUID, runner: VersionedCommandRunnerDep) -> Response:
        """적격(CONTACTING → QUALIFIED). NEW에서는 409 `LEAD_STEP_SKIPPED`(먼저 접촉 시작)."""
        return runner.run(
            Command(
                authorize=LEAD_TRANSITION.authorize,
                scope=_scope(lead_id, "lead.transition"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(ctx, leads.qualify(ctx.session, ctx.target)),
            )
        )

    @router.post(
        f"{LEADS}/{{lead_id}}/actions/disqualify",
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_TRANSITION.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def disqualify(
        lead_id: UUID, body: LeadDisqualifyIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """부적격 종료(NEW·CONTACTING·QUALIFIED → DISQUALIFIED). 사유 코드 필수, 메모 필수 코드면 메모도."""
        return runner.run(
            Command(
                authorize=LEAD_TRANSITION.authorize,
                scope=_scope(lead_id, "lead.transition"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(ctx, leads.disqualify(ctx.session, ctx.target, body)),
            )
        )

    @router.post(
        f"{LEADS}/{{lead_id}}/actions/reopen",
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_REOPEN.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def reopen(lead_id: UUID, body: LeadReopenIn, runner: VersionedCommandRunnerDep) -> Response:
        """부적격 재개(DISQUALIFIED → CONTACTING, 영업 관리자). 사유 필수."""
        return runner.run(
            Command(
                authorize=LEAD_REOPEN.authorize,
                scope=_scope(lead_id, "lead.reopen"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(ctx, leads.reopen(ctx.session, ctx.target, body)),
            )
        )

    @router.post(
        f"{LEADS}/{{lead_id}}/actions/transfer",
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_TRANSFER.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def transfer(
        lead_id: UUID, body: LeadTransferIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """소유자 이관(영업 관리자, 열린 Lead만). 새 소유자는 같은 기업의 활성 사용자(409 `INACTIVE_ASSIGNEE`)."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = leads.load_for_transfer(
                ctx.session, _auth(ctx), lead_id, body.owner_user_id
            )

        return runner.run(
            Command(
                authorize=LEAD_TRANSFER.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _result(
                    ctx, leads.transfer(ctx.session, ctx.target, body.owner_user_id)
                ),
            )
        )

    # ------------------------------------------------------------ 전환

    @router.post(
        f"{LEADS}/{{lead_id}}/actions/convert",
        response_model=LeadDetail,
        dependencies=[Depends(LEAD_CONVERT.declared)],
        responses={**problem_responses(400, 401, 403, 404, 412, 422, 428), **_CONVERT_409},
        openapi_extra=idempotency_key_required(),
    )
    def convert(
        request: Request, lead_id: UUID, body: LeadConvertIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """전환(QUALIFIED → CONVERTED): 고객·담당자 재사용/생성 + 영업기회 생성을 한 트랜잭션으로.

        `Idempotency-Key` 필수. 이미 전환된 Lead에 같은 입력이면 첫 결과(200, 새 기록 없음), 다른 입력이면 409
        `ALREADY_CONVERTED` + `related`. 어느 단계든 실패하면 전체 롤백."""
        database = request.app.state.database

        def scope(ctx: CommandContext) -> None:
            prepared = lead_conversion.prepare(ctx.session, _auth(ctx), lead_id, body)
            ctx.data["prepared"] = prepared
            ctx.target = prepared.lead

        def authorize_replay(ctx: CommandContext) -> None:
            # 전송 멱등 재생: 행위 권한 + 지금도 범위 안의 Lead인지(소유자 변경 뒤 옛 응답을 돌려주지 않는다)
            LEAD_CONVERT.authorize(ctx)
            leads.find_lead(ctx.session, lead_id, _auth(ctx), "lead.convert")

        def business_idempotency(ctx: CommandContext) -> CommandResult | None:
            if lead_conversion.replay(ctx.session, _auth(ctx), ctx.target, body):
                return _result(ctx, ctx.target)
            return None

        def execute(ctx: CommandContext) -> CommandResult:
            lead = lead_conversion.convert(
                ctx.session,
                _auth(ctx),
                ctx.data["prepared"],
                body,
                now=ctx.now,
                allocate_account_number=lambda: iam.preallocate_number(
                    database, tenant=ctx.tenant, doc_type=iam.DocType.CUSTOMER, now=ctx.now
                ),
                allocate_opportunity_number=lambda: iam.preallocate_number(
                    database, tenant=ctx.tenant, doc_type=iam.DocType.OPPORTUNITY, now=ctx.now
                ),
                hooks=ctx.hooks,
            )
            return _result(ctx, lead)

        return runner.run(
            Command(
                authorize=LEAD_CONVERT.authorize,
                scope=scope,
                business_idempotency=business_idempotency,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
                idempotency=IdempotencyMode.REQUIRED,
                authorize_replay=authorize_replay,
            )
        )

    return router
