"""견적 API (api-conventions §2·§3·§4, data-model §3.3, V6 C-08). 라우터는 `chz_crm.main`이 `/api/v1` 아래에 단다.

- 조회: 의존성 `Permission`(인증 → 권한 403) → 리소스 스코프(범위 밖 404). 견적은 요약 수준이 없다.
- 명령: 명령 실행기(인증 → CSRF → 전송 멱등 재생 → 권한 → 범위 → If-Match → 실행). `Idempotency-Key`는 모두 **선택**.
  - 생성 `POST /quotations`: `If-Match` 없음.
  - 머리 정보 `PATCH …/revisions/{revNo}`·라인 `PUT …/revisions/{revNo}/lines`: `If-Match` = **개정** `version`(필수).
  - 새 개정 `POST /quotations/{id}/actions/revise`: `If-Match` = **계보** `version`(필수).
    SENT 즉시 개정·만료 기록 포함.
  - 상태 전이 `POST /quotations/{id}/revisions/{revNo}/actions/{submit|approve|reject|send|decline|withdraw}` (C-09):
    `If-Match` = **개정** `version`(필수), 응답은 개정 단건(`ETag` = 개정 `version`). 계보 `version`도 1 오른다.
    만료된 최신 개정(PENDING_APPROVAL·APPROVED·SENT, `now >= expiresAt`)에 오면 만료를 1회 기록·커밋하고
    409 `QUOTATION_EXPIRED`(멱등 키에 묶지 않는다, rules §5 방식 A·§7 T-3).
  - 수락 `…/actions/accept`(C-10): `Idempotency-Key` **필수**, 업무 멱등(`acceptance_input_hash`),
    수락·Won·수주 요청 한 트랜잭션.
- 계산 미리보기 `POST /quotations/calculate`: 저장 없음, 인증 → CSRF → 권한(`quotation.create`). 항상 200 + `errors[]`
  (본문이 JSON이 아니면 400). `Idempotency-Key`·`If-Match`를 받지 않는다.
"""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response

from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application import acceptance, present, transitions
from chz_crm.modules.quotation.application import quotations as service
from chz_crm.modules.quotation.application.access import (
    QUOTATION_ACCEPT,
    QUOTATION_APPROVE,
    QUOTATION_CREATE,
    QUOTATION_READ,
    QUOTATION_SEND,
    QUOTATION_SUBMIT,
    QUOTATION_WITHDRAW,
)
from chz_crm.modules.quotation.application.dto import (
    QuotationAcceptIn,
    QuotationCalculateIn,
    QuotationCalculateOut,
    QuotationCreateIn,
    QuotationDeclineIn,
    QuotationDetail,
    QuotationItem,
    QuotationLinesIn,
    QuotationRejectIn,
    QuotationRevisionDetail,
    QuotationRevisionList,
    QuotationRevisionPatchIn,
    QuotationSendIn,
    QuotationWithdrawIn,
    ReviseIn,
)
from chz_crm.shared.command import (
    AuthenticatedMutation,
    Command,
    CommandContext,
    CommandResult,
    CommandRunner,
    CommandRunnerDep,
    IdempotencyMode,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.listing import ListQuery, Page
from chz_crm.shared.openapi import idempotency_key_required, problem_responses
from chz_crm.shared.uow import Rejected, UnitOfWorkDep

QUOTATIONS = "/quotations"
REVISION = f"{QUOTATIONS}/{{quotation_id}}/revisions/{{revision_no}}"


def _auth(ctx: CommandContext) -> iam.Authorization:
    authorization: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
    return authorization


def _detail_result(ctx: CommandContext, quotation: Any, *, status: int = 200) -> CommandResult:
    body = present.quotation_detail(ctx.session, _auth(ctx), quotation, ctx.hooks)
    location = f"/api/v1{QUOTATIONS}/{quotation.id}" if status == 201 else None
    return CommandResult(
        body,
        status=status,
        version=quotation.version,
        location=location,
        resource_ref=f"quotation:{quotation.id}",
    )


def _revision_result(ctx: CommandContext, target: service.RevisionTarget) -> CommandResult:
    body = present.revision_detail(ctx.session, _auth(ctx), target.quotation, target.revision)
    return CommandResult(
        body,
        version=target.revision.version,
        resource_ref=f"quotation_revision:{target.revision.id}",
    )


def build_router() -> APIRouter:
    router = APIRouter(tags=["quotation"])

    # ------------------------------------------------------------ 조회

    @router.get(
        QUOTATIONS,
        response_model=Page[QuotationItem],
        responses=problem_responses(400, 401, 403),
        openapi_extra=service.QUOTATION_LIST.openapi_extra(),
    )
    def list_quotations(
        auth: Annotated[iam.Authorization, Depends(QUOTATION_READ)],
        query: Annotated[ListQuery, Depends(service.QUOTATION_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """견적 계보 목록(최신 개정 기준)·검색(`q`: 견적 번호). 고객·기회 상세 견적 탭은 `accountId`·`opportunityId`.

        `status` = 저장 상태, `effectiveStatus` = 유효 상태(만료 반영 — 항목의 `effectiveStatus`와 같은 규칙, 서버 시각
        기준). 승인함은 `effectiveStatus=PENDING_APPROVAL&sort=submittedAt`. `submittedAt` 정렬(최신 개정의 제출 시각)은
        미제출(null)이 오름차순에서 마지막, 내림차순에서 처음이다."""

        def fn(s: Any) -> dict[str, Any]:
            rows, total = service.list_quotations(s, query, auth)
            items = present.quotation_items(s, auth.company_id, rows)
            return query.to_page([i.to_json() for i in items], total).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{QUOTATIONS}/{{quotation_id}}",
        response_model=QuotationDetail,
        responses=problem_responses(401, 403, 404),
    )
    def get_quotation(
        request: Request,
        quotation_id: UUID,
        auth: Annotated[iam.Authorization, Depends(QUOTATION_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """견적 계보 단건(`ETag` = 계보 `version`): 머리 정보·참조·최신 개정(행·합계)·개정 목록·`availableActions`."""

        def fn(s: Any) -> QuotationDetail:
            quotation = service.get_quotation(s, quotation_id, auth)
            return present.quotation_detail(s, auth, quotation, request.app.state.hooks)

        body = uow.run(fn)
        return versioned_response(body, body.version)

    @router.get(
        f"{QUOTATIONS}/{{quotation_id}}/revisions",
        response_model=QuotationRevisionList,
        responses=problem_responses(401, 403, 404),
    )
    def list_revisions(
        quotation_id: UUID,
        auth: Annotated[iam.Authorization, Depends(QUOTATION_READ)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """개정 목록(개정 번호 내림차순, 개정 드롭다운·`개정·상태 이력` 탭)."""

        def fn(s: Any) -> dict[str, Any]:
            quotation = service.get_quotation(s, quotation_id, auth)
            return present.revision_list(s, quotation).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        REVISION,
        response_model=QuotationRevisionDetail,
        responses=problem_responses(401, 403, 404),
    )
    def get_revision(
        quotation_id: UUID,
        revision_no: int,
        auth: Annotated[iam.Authorization, Depends(QUOTATION_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """개정 단건(`ETag` = 개정 `version`): 행·합계·상태 이력·이 개정에 대한 `availableActions`.

        이전 개정은 읽기 전용."""

        def fn(s: Any) -> QuotationRevisionDetail:
            target = service.get_revision(s, quotation_id, revision_no, auth)
            return present.revision_detail(s, auth, target.quotation, target.revision)

        body = uow.run(fn)
        return versioned_response(body, body.version)

    # ------------------------------------------------------------ 계산 미리보기

    @router.post(
        f"{QUOTATIONS}/calculate",
        response_model=QuotationCalculateOut,
        responses=problem_responses(400, 401, 403),
    )
    def calculate(
        tenant: AuthenticatedMutation,
        auth: Annotated[iam.Authorization, Depends(QUOTATION_CREATE)],
        body: QuotationCalculateIn,
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """저장 없는 금액 미리보기(항상 200). 저장 API와 같은 검증 함수 — `errors[]`의 형태·경로·코드가 422와 같다.

        잘못된 행은 행 금액이 `null`, 잘못된 행이 있거나 문서 한도(합계·200행)를 넘으면 합계 세 칸이 `null`."""

        def fn(s: Any) -> dict[str, Any]:
            return service.calculate(s, auth, body).to_json()

        return JSONResponse(uow.run(fn))

    # ------------------------------------------------------------ 생성·수정·행위

    @router.post(
        QUOTATIONS,
        status_code=201,
        response_model=QuotationDetail,
        dependencies=[Depends(QUOTATION_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 422),
    )
    def create_quotation(body: QuotationCreateIn, runner: CommandRunnerDep) -> Response:
        """영업기회에서 견적 계보 + 개정 1(DRAFT)을 만든다(201 + `Location` + `ETag`). 견적 번호는 결번 없이 발급.

        고객은 기회의 고객, 소유자는 기회 소유자. 기회가 범위 밖·없음 404, 종결 409 `INVALID_STATE_TRANSITION`,
        이미 계보가 있음 409 `SECOND_QUOTATION_LINEAGE`(`related`에 기존 계보), 보관 고객 409 `ACCOUNT_ARCHIVED`,
        다른 고객·비활성 담당자 409 `CONTACT_NOT_IN_ACCOUNT`. 입력·행 오류는 모두 한 번에 422."""

        def execute(ctx: CommandContext) -> CommandResult:
            quotation = service.create_quotation(ctx.session, _auth(ctx), body)
            return _detail_result(ctx, quotation, status=201)

        return runner.run(Command(authorize=QUOTATION_CREATE.authorize, execute=execute))

    @router.patch(
        REVISION,
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def update_revision(
        quotation_id: UUID,
        revision_no: int,
        body: QuotationRevisionPatchIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """DRAFT 개정 머리 정보(유효일·거래 조건·고객 담당자) 수정. `If-Match` = 개정 `version`.

        최신이 아닌 개정 409 `NOT_LATEST_REVISION`, DRAFT가 아님 409 `QUOTATION_NOT_EDITABLE`, 종결 기회 409
        `INVALID_STATE_TRANSITION`."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_revision_for_edit(
                ctx.session,
                _auth(ctx),
                quotation_id,
                revision_no,
                lock_account="contact_id" in body.model_fields_set and body.contact_id is not None,
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _revision_result(ctx, service.update_revision(ctx.session, ctx.target, body))

        return runner.run(
            Command(
                authorize=QUOTATION_CREATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.revision.version,
                execute=execute,
            )
        )

    @router.put(
        f"{REVISION}/lines",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def replace_lines(
        quotation_id: UUID,
        revision_no: int,
        body: QuotationLinesIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """DRAFT 개정의 라인 일괄 교체(목록 전체, 최대 200행). `If-Match` = 개정 `version`, 성공하면 +1.

        서버가 금액 모듈로 다시 계산한 값이 정본이다(클라이언트 합계는 받지 않는다). 행 오류는 모든 행을 한 번에 422."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_revision_for_edit(
                ctx.session, _auth(ctx), quotation_id, revision_no
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _revision_result(ctx, service.replace_lines(ctx.session, ctx.target, body))

        return runner.run(
            Command(
                authorize=QUOTATION_CREATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.revision.version,
                execute=execute,
            )
        )

    @router.post(
        f"{QUOTATIONS}/{{quotation_id}}/actions/revise",
        response_model=QuotationDetail,
        dependencies=[Depends(QUOTATION_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def revise(quotation_id: UUID, body: ReviseIn, runner: VersionedCommandRunnerDep) -> Response:
        """최신 개정을 복사해 새 DRAFT 개정(`revisionNo` = 최신 + 1)을 만든다. `If-Match` = 계보 `version`.

        원본은 REJECTED·WITHDRAWN·DECLINED·EXPIRED 저장 상태의 최신 개정, 또는 SENT(즉시 개정: 원본 WITHDRAWN + 새
        DRAFT를 한 트랜잭션, `reason`이 철회 사유), 또는 유효기간이 지난 PENDING_APPROVAL·APPROVED·SENT(만료를 기록한
        뒤 복사). 최신이 아님 409 `NOT_LATEST_REVISION`, 그 밖의 상태(유효기간 안의 PENDING_APPROVAL·APPROVED, DRAFT)
        409 `INVALID_STATE_TRANSITION`, 종결 기회 409 `INVALID_STATE_TRANSITION`."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = service.load_quotation_for_revise(ctx.session, _auth(ctx), quotation_id)

        def execute(ctx: CommandContext) -> CommandResult:
            return _detail_result(ctx, service.revise(ctx.session, ctx.target, body))

        return runner.run(
            Command(
                authorize=QUOTATION_CREATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.quotation.version,
                execute=execute,
            )
        )

    # ------------------------------------------------------------ 상태 전이 (C-09)

    def transition(
        runner: CommandRunner,
        quotation_id: UUID,
        revision_no: int,
        action: str,
        permission: iam.Permission,
        body: Any = None,
    ) -> Response:
        def scope(ctx: CommandContext) -> None:
            ctx.target = transitions.load_for_transition(
                ctx.session, _auth(ctx), quotation_id, revision_no, permission.permission
            )

        def execute(ctx: CommandContext) -> CommandResult | Rejected:
            result = transitions.apply(ctx.session, _auth(ctx), ctx.target, action, body)
            if isinstance(result, Rejected):
                return result
            return _revision_result(ctx, result)

        return runner.run(
            Command(
                authorize=permission.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.revision.version,
                execute=execute,
            )
        )

    transition_errors = problem_responses(400, 401, 403, 404, 409, 412, 422, 428)

    def accept_command(
        runner: CommandRunner, quotation_id: UUID, revision_no: int, body: QuotationAcceptIn
    ) -> Response:
        def scope(ctx: CommandContext) -> None:
            ctx.target = acceptance.load_for_accept(
                ctx.session, _auth(ctx), quotation_id, revision_no
            )

        def business_idempotency(ctx: CommandContext) -> CommandResult | None:
            replayed = acceptance.replay(ctx.session, _auth(ctx), ctx.target, body)
            return _revision_result(ctx, replayed) if replayed is not None else None

        def execute(ctx: CommandContext) -> CommandResult | Rejected:
            result = acceptance.accept(ctx.session, _auth(ctx), ctx.target, body, hooks=ctx.hooks)
            if isinstance(result, Rejected):
                return result
            return _revision_result(ctx, result)

        return runner.run(
            Command(
                authorize=QUOTATION_ACCEPT.authorize,
                scope=scope,
                business_idempotency=business_idempotency,
                current_version=lambda ctx: ctx.target.revision.version,
                execute=execute,
                idempotency=IdempotencyMode.REQUIRED,
            )
        )

    @router.post(
        f"{REVISION}/actions/submit",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_SUBMIT.declared)],
        responses=transition_errors,
    )
    def submit(quotation_id: UUID, revision_no: int, runner: VersionedCommandRunnerDep) -> Response:
        """승인 요청(DRAFT → PENDING_APPROVAL). 본문 없음. `If-Match` = 개정 `version`.

        제출 검증은 모두 한 번에 422 `errors[]`: 유효일 경과 `validUntil` `VALID_UNTIL_PASSED`, 라인 0건 `lines`
        `REQUIRED`, 비활성·선택 불가 품목 `lines[i].productId` `INACTIVE_PRODUCT`(개정 복사로 들어온 행 포함),
        저장 금액과 재계산값 불일치·한도 초과 `totals`·`lines[i].*`. 최신 아님 409 `NOT_LATEST_REVISION`, DRAFT가 아님
        409 `INVALID_STATE_TRANSITION`, 종결 기회 409 `INVALID_STATE_TRANSITION`."""
        return transition(runner, quotation_id, revision_no, transitions.SUBMIT, QUOTATION_SUBMIT)

    @router.post(
        f"{REVISION}/actions/approve",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_APPROVE.declared)],
        responses=transition_errors,
    )
    def approve(
        quotation_id: UUID, revision_no: int, runner: VersionedCommandRunnerDep
    ) -> Response:
        """승인(PENDING_APPROVAL → APPROVED, 영업 관리자). 본문 없음. 전 견적 단일 승인.

        제출자 본인 409 `SELF_DECISION_FORBIDDEN`. 만료 409 `QUOTATION_EXPIRED`(만료 기록은 커밋)."""
        return transition(runner, quotation_id, revision_no, transitions.APPROVE, QUOTATION_APPROVE)

    @router.post(
        f"{REVISION}/actions/reject",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_APPROVE.declared)],
        responses=transition_errors,
    )
    def reject(
        quotation_id: UUID,
        revision_no: int,
        body: QuotationRejectIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """반려(PENDING_APPROVAL → REJECTED, 영업 관리자, 사유 필수). 제출자 본인 409 `SELF_DECISION_FORBIDDEN`
        (제출자는 철회를 쓴다). 만료 409 `QUOTATION_EXPIRED`."""
        return transition(
            runner, quotation_id, revision_no, transitions.REJECT, QUOTATION_APPROVE, body
        )

    @router.post(
        f"{REVISION}/actions/send",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_SEND.declared)],
        responses=transition_errors,
    )
    def send(
        quotation_id: UUID,
        revision_no: int,
        body: QuotationSendIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """발송 기록(APPROVED → SENT). 영업기회 단계가 발송 허용(`allowsQuoteSend`, 제안·협상)이 아니면 409
        `STAGE_NOT_ALLOWED`. 만료 409 `QUOTATION_EXPIRED`. `sentAt` 범위 밖 422 `OUT_OF_RANGE`."""
        return transition(runner, quotation_id, revision_no, transitions.SEND, QUOTATION_SEND, body)

    @router.post(
        f"{REVISION}/actions/accept",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_ACCEPT.declared)],
        responses=transition_errors,
        openapi_extra=idempotency_key_required(),
    )
    def accept(
        quotation_id: UUID,
        revision_no: int,
        body: QuotationAcceptIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """고객 수락 기록(SENT → ACCEPTED, C-10). `Idempotency-Key` **필수**(없으면 400 `IDEMPOTENCY_KEY_REQUIRED`).

        한 트랜잭션: 개정 ACCEPTED + 계보 `acceptedRevisionId` + 영업기회 WON(`wonAmount` = 공급가액 합) + ERP 수주 요청
        생성(PENDING, 상업 스냅샷 고정) + 이벤트 `crm.quotation.accepted`. 하나라도 실패하면 모두 롤백.
        증빙 오류는 모두 한 번에 422(`contactId` `INVALID_CHOICE`, `channelNote` `REQUIRED`, `customerAcceptedAt`
        `ACCEPTED_AT_OUT_OF_RANGE`, `evidenceRef` `EVIDENCE_REF_REQUIRED`·`INVALID_FORMAT`). 이미 수락된 개정: 같은
        입력이면 첫 결과 200(새 기록 없음), 다른 입력이면 409 `ALREADY_ACCEPTED`(`related`에 견적). 만료 409
        `QUOTATION_EXPIRED`(만료 기록 커밋), 최신 아님 409 `NOT_LATEST_REVISION`, SENT 아님·종결 기회 409
        `INVALID_STATE_TRANSITION`."""
        return accept_command(runner, quotation_id, revision_no, body)

    @router.post(
        f"{REVISION}/actions/decline",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_ACCEPT.declared)],
        responses=transition_errors,
    )
    def decline(
        quotation_id: UUID,
        revision_no: int,
        body: QuotationDeclineIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """고객 거절 기록(SENT → DECLINED, 사유 필수). 영업기회는 진행 중 그대로. 만료 409 `QUOTATION_EXPIRED`."""
        return transition(
            runner, quotation_id, revision_no, transitions.DECLINE, QUOTATION_ACCEPT, body
        )

    @router.post(
        f"{REVISION}/actions/withdraw",
        response_model=QuotationRevisionDetail,
        dependencies=[Depends(QUOTATION_WITHDRAW.declared)],
        responses=transition_errors,
    )
    def withdraw(
        quotation_id: UUID,
        revision_no: int,
        body: QuotationWithdrawIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """철회(DRAFT·PENDING_APPROVAL·APPROVED·SENT → WITHDRAWN, 사유 필수). 유효일이 지난 DRAFT도 철회할 수 있다.
        만료된 PENDING_APPROVAL·APPROVED·SENT는 409 `QUOTATION_EXPIRED`(만료 기록은 커밋)."""
        return transition(
            runner, quotation_id, revision_no, transitions.WITHDRAW, QUOTATION_WITHDRAW, body
        )

    return router
