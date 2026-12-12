"""고객·담당자 API (api-conventions §2·§3·§4, C-01·C-02). 라우터는 `chz_crm.main`이 `/api/v1` 아래에 단다.

- 조회: 의존성 `Permission`(인증 → 권한 403) → 리소스 스코프(범위 밖 404). 응답 형태는 접근 수준별(FULL·SUMMARY).
- 명령: 명령 실행기(인증 → CSRF → 전송 멱등 재생 → 권한 → 범위 → If-Match → 실행). `Idempotency-Key`는 모두 선택.
- 단건 FULL 응답에만 `ETag`(SUMMARY는 행위를 할 수 없으므로 버전을 주지 않는다).
"""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse, Response

from chz_crm.modules.customer.application import accounts as account_service
from chz_crm.modules.customer.application import contacts as contact_service
from chz_crm.modules.customer.application import present
from chz_crm.modules.customer.application.access import (
    ACCOUNT_ARCHIVE,
    ACCOUNT_CREATE,
    ACCOUNT_REACTIVATE,
    ACCOUNT_READ,
    ACCOUNT_TRANSFER,
    ACCOUNT_UPDATE,
    CONTACT_CREATE,
    CONTACT_DEACTIVATE,
    CONTACT_REACTIVATE,
    CONTACT_READ,
    CONTACT_TRANSFER,
    CONTACT_UPDATE,
)
from chz_crm.modules.customer.application.dto import (
    AccountCreateIn,
    AccountDetail,
    AccountDuplicateCheckOut,
    AccountItem,
    AccountPatchIn,
    AccountSummary,
    ContactCreateIn,
    ContactDetail,
    ContactDuplicateCheckOut,
    ContactItem,
    ContactPatchIn,
    ContactSummary,
    Jurisdiction,
    ReasonIn,
    RegistrationTypeCode,
    TransferIn,
)
from chz_crm.modules.iam import public as iam
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.listing import ListQuery, Page
from chz_crm.shared.openapi import problem_extension, problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

ACCOUNTS = "/accounts"
CONTACTS = "/contacts"

#: 409 `DUPLICATE_ACCOUNT` 본문 = Problem + `candidates`(접근 가능한 확정 키 충돌 상대)
_DUPLICATE_409 = problem_extension(
    409,
    "DuplicateAccountProblem",
    description=(
        "업무 규칙 거부: DUPLICATE_ACCOUNT(candidates 포함), DUPLICATE_REQUIRES_ADMIN(식별 정보 없음), "
        "INACTIVE_ASSIGNEE, IDEMPOTENCY_IN_PROGRESS, …"
    ),
    properties={
        "candidates": {
            "type": "array",
            "items": {"$ref": "#/components/schemas/DuplicateCandidate"},
            "description": "DUPLICATE_ACCOUNT일 때만 있다",
        }
    },
)

AccountOut = AccountDetail | AccountSummary
ContactOut = ContactDetail | ContactSummary


def _auth(ctx: CommandContext) -> iam.Authorization:
    authorization: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
    return authorization


def _hooks(request: Request) -> HookRegistry:
    hooks: HookRegistry = request.app.state.hooks
    return hooks


def _account_result(
    ctx: CommandContext, account: Any, *, status: int = 200, hooks: HookRegistry | None = None
) -> CommandResult:
    body = present.account_detail(ctx.session, _auth(ctx), account, iam.AccessLevel.FULL, hooks)
    location = f"/api/v1{ACCOUNTS}/{account.id}" if status == 201 else None
    return CommandResult(
        body,
        status=status,
        version=account.version,
        location=location,
        resource_ref=f"account:{account.id}",
    )


def _contact_result(ctx: CommandContext, contact: Any, *, status: int = 200) -> CommandResult:
    body = present.contact_detail(ctx.session, _auth(ctx), contact, iam.AccessLevel.FULL, ctx.hooks)
    location = f"/api/v1{CONTACTS}/{contact.id}" if status == 201 else None
    return CommandResult(
        body,
        status=status,
        version=contact.version,
        location=location,
        resource_ref=f"contact:{contact.id}",
    )


def _detail_response(body: Any) -> Response:
    if body.access_level == "FULL":
        return versioned_response(body, body.version)
    return JSONResponse(body.to_json())


def build_router() -> APIRouter:
    router = APIRouter(tags=["customer"])

    # ------------------------------------------------------------ Account 조회

    @router.get(
        ACCOUNTS,
        response_model=Page[AccountItem | AccountSummary],
        responses=problem_responses(400, 401, 403),
        openapi_extra=account_service.ACCOUNT_LIST.openapi_extra(),
    )
    def list_accounts(
        auth: Annotated[iam.Authorization, Depends(ACCOUNT_READ)],
        query: Annotated[ListQuery, Depends(account_service.ACCOUNT_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """고객 목록·검색(`q`: 고객 코드·표시명·도메인). 다른 담당자의 활성 고객은 요약(SUMMARY)."""

        def fn(s: Any) -> dict[str, Any]:
            rows, total = account_service.list_accounts(s, query, auth)
            items = present.account_items(s, auth.company_id, rows)
            return query.to_page([i.to_json() for i in items], total).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{ACCOUNTS}/duplicate-candidates",
        response_model=AccountDuplicateCheckOut,
        responses=problem_responses(401, 403, 422),
    )
    def account_duplicate_candidates(
        auth: Annotated[iam.Authorization, Depends(ACCOUNT_READ)],
        uow: UnitOfWorkDep,
        name: Annotated[str | None, Query(max_length=200)] = None,
        jurisdiction: Jurisdiction | None = None,
        registration_type: Annotated[
            RegistrationTypeCode | None, Query(alias="registrationType")
        ] = None,
        registration_no: Annotated[str | None, Query(alias="registrationNo", max_length=50)] = None,
        website_domain: Annotated[str | None, Query(alias="websiteDomain", max_length=2048)] = None,
        phone: Annotated[str | None, Query(max_length=50)] = None,
        exclude_account_id: Annotated[UUID | None, Query(alias="excludeAccountId")] = None,
    ) -> JSONResponse:
        """등록 전 중복 후보 확인(저장 없음). 접근 제한 후보는 `restrictedMatch`와 안내 문구만."""
        result = uow.run(
            lambda s: account_service.check_duplicates(
                s,
                auth,
                name=name,
                jurisdiction=jurisdiction,
                registration_type=registration_type,
                registration_no=registration_no,
                website_domain=website_domain,
                phone=phone,
                exclude_account_id=exclude_account_id,
            )
        )
        return JSONResponse(result.to_json())

    @router.get(
        f"{ACCOUNTS}/{{account_id}}",
        response_model=AccountOut,
        responses=problem_responses(401, 403, 404),
    )
    def get_account(
        request: Request,
        account_id: UUID,
        auth: Annotated[iam.Authorization, Depends(ACCOUNT_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """고객 단건. FULL이면 `ETag`, 다른 담당자의 활성 고객은 요약(SUMMARY, `ETag` 없음)."""

        def fn(s: Any) -> Any:
            account, level = account_service.get_account(s, account_id, auth)
            return present.account_detail(s, auth, account, level, _hooks(request))

        return _detail_response(uow.run(fn))

    # ------------------------------------------------------------ Account 명령

    @router.post(
        ACCOUNTS,
        status_code=201,
        response_model=AccountDetail,
        dependencies=[Depends(ACCOUNT_CREATE.declared)],
        responses={**problem_responses(400, 401, 403, 404, 422), **_DUPLICATE_409},
    )
    def create_account(
        request: Request, body: AccountCreateIn, runner: CommandRunnerDep
    ) -> Response:
        """고객 생성(201 + `Location` + `ETag`).

        확정 키 중복은 409, 약한 후보가 있으면 사유(`duplicateOverrideReason`) 필수(422)."""
        database = request.app.state.database

        def execute(ctx: CommandContext) -> CommandResult:
            account = account_service.create_account(
                ctx.session,
                _auth(ctx),
                body,
                allocate_number=lambda: iam.preallocate_number(
                    database, tenant=ctx.tenant, doc_type=iam.DocType.CUSTOMER, now=ctx.now
                ),
                hooks=_hooks(request),
            )
            return _account_result(ctx, account, status=201, hooks=_hooks(request))

        return runner.run(Command(authorize=ACCOUNT_CREATE.authorize, execute=execute))

    @router.patch(
        f"{ACCOUNTS}/{{account_id}}",
        response_model=AccountDetail,
        dependencies=[Depends(ACCOUNT_UPDATE.declared)],
        responses={**problem_responses(400, 401, 403, 404, 412, 422, 428), **_DUPLICATE_409},
    )
    def update_account(
        request: Request,
        account_id: UUID,
        body: AccountPatchIn,
        runner: VersionedCommandRunnerDep,
    ) -> Response:
        """고객 수정(보낸 필드만, `null`은 지우기).

        `addresses`는 목록 전체 교체이고 Account `version`을 올린다. `primaryContactId`는 같은 고객의
        활성 담당자만(409 `CONTACT_NOT_IN_ACCOUNT`). 보관 고객은 409 `ACCOUNT_ARCHIVED`."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = account_service.load_for_command(
                ctx.session, _auth(ctx), account_id, "account.update"
            )

        def execute(ctx: CommandContext) -> CommandResult:
            account = account_service.update_account(
                ctx.session, _auth(ctx), ctx.target, body, hooks=_hooks(request)
            )
            return _account_result(ctx, account, hooks=_hooks(request))

        return runner.run(
            Command(
                authorize=ACCOUNT_UPDATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{ACCOUNTS}/{{account_id}}/actions/archive",
        response_model=AccountDetail,
        dependencies=[Depends(ACCOUNT_ARCHIVE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 428),
    )
    def archive_account(
        request: Request, account_id: UUID, runner: VersionedCommandRunnerDep
    ) -> Response:
        """보관(ACTIVE → ARCHIVED). 열린 기회·유효 미결 견적이 있으면 409 `ACCOUNT_HAS_OPEN_WORK` + `related[]`."""
        hooks = _hooks(request)

        def scope(ctx: CommandContext) -> None:
            ctx.target = account_service.load_for_command(
                ctx.session, _auth(ctx), account_id, "account.archive"
            )

        def execute(ctx: CommandContext) -> CommandResult:
            account = account_service.archive_account(
                ctx.session, hooks, _auth(ctx), ctx.target, ctx.now
            )
            return _account_result(ctx, account, hooks=_hooks(request))

        return runner.run(
            Command(
                authorize=ACCOUNT_ARCHIVE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{ACCOUNTS}/{{account_id}}/actions/reactivate",
        response_model=AccountDetail,
        dependencies=[Depends(ACCOUNT_REACTIVATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 428),
    )
    def reactivate_account(
        request: Request, account_id: UUID, runner: VersionedCommandRunnerDep
    ) -> Response:
        """보관 고객 재활성화(ARCHIVED → ACTIVE, 운영 관리자)."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = account_service.load_for_command(
                ctx.session, _auth(ctx), account_id, "account.reactivate"
            )

        def execute(ctx: CommandContext) -> CommandResult:
            account = account_service.reactivate_account(
                ctx.session, ctx.target, hooks=_hooks(request)
            )
            return _account_result(ctx, account, hooks=_hooks(request))

        return runner.run(
            Command(
                authorize=ACCOUNT_REACTIVATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{ACCOUNTS}/{{account_id}}/actions/transfer",
        response_model=AccountDetail,
        dependencies=[Depends(ACCOUNT_TRANSFER.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def transfer_account(
        request: Request, account_id: UUID, body: TransferIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """소유자 이관(영업 관리자). 새 소유자는 같은 기업의 활성 사용자(아니면 409 `INACTIVE_ASSIGNEE`)."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = account_service.load_for_transfer(
                ctx.session, _auth(ctx), account_id, body.owner_user_id
            )

        def execute(ctx: CommandContext) -> CommandResult:
            account = account_service.transfer_account(ctx.session, ctx.target, body.owner_user_id)
            return _account_result(ctx, account, hooks=_hooks(request))

        return runner.run(
            Command(
                authorize=ACCOUNT_TRANSFER.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    # ------------------------------------------------------------ Contact 조회

    @router.get(
        CONTACTS,
        response_model=Page[ContactItem | ContactSummary],
        responses=problem_responses(400, 401, 403),
        openapi_extra=contact_service.CONTACT_LIST.openapi_extra(),
    )
    def list_contacts(
        auth: Annotated[iam.Authorization, Depends(CONTACT_READ)],
        query: Annotated[ListQuery, Depends(contact_service.CONTACT_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """담당자 목록·검색(`q`: 이름·업무 이메일). 고객 상세 담당자 탭은 `accountId` 필터."""

        def fn(s: Any) -> dict[str, Any]:
            rows, total = contact_service.list_contacts(s, query, auth)
            items = present.contact_items(s, auth.company_id, rows)
            return query.to_page([i.to_json() for i in items], total).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{CONTACTS}/duplicate-candidates",
        response_model=ContactDuplicateCheckOut,
        responses=problem_responses(401, 403, 404, 422),
    )
    def contact_duplicate_candidates(
        auth: Annotated[iam.Authorization, Depends(CONTACT_READ)],
        uow: UnitOfWorkDep,
        account_id: Annotated[UUID, Query(alias="accountId")],
        business_email: Annotated[str, Query(alias="businessEmail", min_length=3, max_length=254)],
        exclude_contact_id: Annotated[UUID | None, Query(alias="excludeContactId")] = None,
    ) -> JSONResponse:
        """같은 고객 안의 같은 업무 이메일 담당자(후보 표시용, 등록은 허용)."""
        result = uow.run(
            lambda s: contact_service.check_duplicates(
                s,
                auth,
                account_id=account_id,
                business_email=business_email,
                exclude_contact_id=exclude_contact_id,
            )
        )
        return JSONResponse(result.to_json())

    @router.get(
        f"{CONTACTS}/{{contact_id}}",
        response_model=ContactOut,
        responses=problem_responses(401, 403, 404),
    )
    def get_contact(
        request: Request,
        contact_id: UUID,
        auth: Annotated[iam.Authorization, Depends(CONTACT_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        def fn(s: Any) -> Any:
            contact, level = contact_service.get_contact(s, contact_id, auth)
            return present.contact_detail(s, auth, contact, level, _hooks(request))

        return _detail_response(uow.run(fn))

    # ------------------------------------------------------------ Contact 명령

    @router.post(
        CONTACTS,
        status_code=201,
        response_model=ContactDetail,
        dependencies=[Depends(CONTACT_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 422),
    )
    def create_contact(body: ContactCreateIn, runner: CommandRunnerDep) -> Response:
        """담당자 생성(201). 소속 고객은 조회 범위 안의 활성 고객(보관이면 409 `ACCOUNT_ARCHIVED`)."""

        def execute(ctx: CommandContext) -> CommandResult:
            contact = contact_service.create_contact(ctx.session, _auth(ctx), body)
            return _contact_result(ctx, contact, status=201)

        return runner.run(Command(authorize=CONTACT_CREATE.authorize, execute=execute))

    @router.patch(
        f"{CONTACTS}/{{contact_id}}",
        response_model=ContactDetail,
        dependencies=[Depends(CONTACT_UPDATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def update_contact(
        contact_id: UUID, body: ContactPatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """담당자 수정(자체 소유권). 소속 고객은 바꿀 수 없다. 보관 고객의 담당자는 409 `ACCOUNT_ARCHIVED`."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = contact_service.load_for_command(
                ctx.session, _auth(ctx), contact_id, "contact.update"
            )

        def execute(ctx: CommandContext) -> CommandResult:
            return _contact_result(
                ctx, contact_service.update_contact(ctx.session, ctx.target, body)
            )

        return runner.run(
            Command(
                authorize=CONTACT_UPDATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{CONTACTS}/{{contact_id}}/actions/transfer",
        response_model=ContactDetail,
        dependencies=[Depends(CONTACT_TRANSFER.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def transfer_contact(
        contact_id: UUID, body: TransferIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """담당자 소유자 이관(영업 관리자)."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = contact_service.load_for_command(
                ctx.session,
                _auth(ctx),
                contact_id,
                "contact.transfer",
                new_owner=body.owner_user_id,
            )

        def execute(ctx: CommandContext) -> CommandResult:
            contact = contact_service.transfer_contact(ctx.session, ctx.target, body.owner_user_id)
            return _contact_result(ctx, contact)

        return runner.run(
            Command(
                authorize=CONTACT_TRANSFER.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    # 비활성화·재활성: 사유 필수(422 `REASON_REQUIRED`). 상태가 이미 그렇다면 409 `INVALID_STATE_TRANSITION`.
    @router.post(
        f"{CONTACTS}/{{contact_id}}/actions/deactivate",
        response_model=ContactDetail,
        dependencies=[Depends(CONTACT_DEACTIVATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def deactivate_contact(
        contact_id: UUID, body: ReasonIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """담당자 비활성화(소유자 또는 영업 관리자, 활성 고객 아래에서만 — 보관 고객이면 409 `ACCOUNT_ARCHIVED`).

        대표 담당자였다면 같은 트랜잭션에서 고객의 대표 지정을 해제한다(고객 `version` 증가)."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = contact_service.load_for_deactivate(ctx.session, _auth(ctx), contact_id)

        def execute(ctx: CommandContext) -> CommandResult:
            contact = contact_service.deactivate_contact(ctx.session, ctx.target, body.reason)
            return _contact_result(ctx, contact)

        return runner.run(
            Command(
                authorize=CONTACT_DEACTIVATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        f"{CONTACTS}/{{contact_id}}/actions/reactivate",
        response_model=ContactDetail,
        dependencies=[Depends(CONTACT_REACTIVATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def reactivate_contact(
        contact_id: UUID, body: ReasonIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """담당자 재활성(영업 관리자). 보관 고객의 담당자는 먼저 고객을 재활성해야 한다(409 `ACCOUNT_ARCHIVED`).
        해제된 대표 지정은 되살리지 않는다."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = contact_service.load_for_command(
                ctx.session, _auth(ctx), contact_id, "contact.reactivate"
            )

        def execute(ctx: CommandContext) -> CommandResult:
            contact = contact_service.reactivate_contact(ctx.session, ctx.target, body.reason)
            return _contact_result(ctx, contact)

        return runner.run(
            Command(
                authorize=CONTACT_REACTIVATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    return router
