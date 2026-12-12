"""시스템 관리 API (V9, api-conventions §2·§3·§3.2): `/admin/users`·`/admin/roles`·`/admin/company`·`/admin/code-sets`.

- 조회·변경 모두 운영 관리자 권한(`admin.user.manage`·`admin.role.manage`·`admin.company.manage`·`admin.code.manage`).
- 변경은 명령 실행기(인증 → CSRF → 멱등 재생 → 권한 → 범위 → If-Match → 실행): `Idempotency-Key`는 선택, `If-Match`는
  PATCH·행위·PUT·DELETE에 필수(428/412), 생성은 불필요. 모든 변경은 감사 기록을 남긴다(`record_audit`).
- 상태(사용자 활성, 코드값 사용 여부)는 PATCH로 바꾸지 않는다 — `actions/*` 행위 엔드포인트(api §3).
- 업무 규칙은 `application.admin_*` 서비스가 맡는다. 이 파일은 요청·응답 변환과 단계 선언만 한다.
"""

from __future__ import annotations

from typing import Annotated, Any, cast, get_args
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from chz_crm.modules.iam.api.admin_dto import (
    AdminCodeSetList,
    AdminCodeSetOut,
    AdminCodeValueItem,
    AdminCodeValueList,
    AdminCodeValueOut,
    AdminCompanyOut,
    AdminRoleList,
    AdminRoleOut,
    AdminUserItem,
    AdminUserOut,
    AdminUserPage,
    CodeValueCreateIn,
    CodeValuePatchIn,
    CompanyPatchIn,
    UserCreateIn,
    UserPatchIn,
    UserRolesIn,
)
from chz_crm.modules.iam.application import admin_codes, admin_company, admin_users
from chz_crm.modules.iam.application.permissions import Permission, context_authorization
from chz_crm.modules.iam.domain.rbac import ROLE_NAMES, Authorization, RoleCode
from chz_crm.shared.api_model import AvailableAction
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.errors import ApiError
from chz_crm.shared.listing import parse_sort_choice
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

USER_MANAGE = Permission("admin.user.manage")
ROLE_MANAGE = Permission("admin.role.manage")
COMPANY_MANAGE = Permission("admin.company.manage")
CODE_MANAGE = Permission("admin.code.manage")

USERS = "/admin/users"
COMPANY = "/admin/company"
CODE_SETS = "/admin/code-sets"


def _not_found() -> ApiError:
    return ApiError(404, "NOT_FOUND", "Not Found")


def _action(name: str, enabled: bool, reason: str | None = None) -> AvailableAction:
    return AvailableAction(action=name, enabled=enabled, reason_code=None if enabled else reason)


def _may(authorization: Authorization, permission: str) -> bool:
    return authorization.has(permission)


# ------------------------------------------------------------------ 표현


def user_item(row: admin_users.UserRow) -> AdminUserItem:
    return AdminUserItem(
        id=row.user.id,
        email=row.user.email,
        display_name=row.user.display_name,
        status=row.membership.status,
        roles=row.roles,
        last_login_at=row.user.last_login_at,
        created_at=row.membership.created_at,
        deactivated_at=row.membership.deactivated_at,
        version=row.membership.version,
    )


def user_out(
    session: Session, authorization: Authorization, row: admin_users.UserRow
) -> AdminUserOut:
    item = user_item(row)
    state = admin_users.action_state(session, authorization, row)
    actions: list[AvailableAction] = []
    if _may(authorization, "admin.user.manage"):
        actions.append(_action("update", True))
    if _may(authorization, "admin.role.manage"):
        actions.append(_action("assign-roles", state.roles_reason is None, state.roles_reason))
    if _may(authorization, "admin.user.manage"):
        actions.append(
            _action("deactivate", state.deactivate_reason is None, state.deactivate_reason)
        )
        actions.append(
            _action("reactivate", state.reactivate_reason is None, state.reactivate_reason)
        )
    return AdminUserOut(
        **{name: getattr(item, name) for name in AdminUserItem.model_fields},
        available_actions=actions,
    )


def company_out(
    session: Session, authorization: Authorization, view: admin_company.CompanyView
) -> AdminCompanyOut:
    c = view.company
    return AdminCompanyOut(
        id=c.id,
        name=c.name,
        base_currency=c.base_currency,
        base_currency_minor_unit=view.minor_unit,
        timezone=c.timezone,
        locale=c.locale,
        settings=dict(c.settings),
        version=c.version,
        available_actions=[_action("update", True)]
        if _may(authorization, "admin.company.manage")
        else [],
    )


def code_value_item(view: admin_codes.ValueView) -> AdminCodeValueItem:
    v = view.value
    return AdminCodeValueItem(
        id=v.id,
        code_set_id=v.code_set_id,
        code=v.code,
        label=v.label,
        requires_note=v.requires_note,
        sort_order=v.sort_order,
        is_active=v.is_active,
        is_system=view.code_set.is_system,
        version=v.version,
    )


def code_value_out(
    session: Session, hooks: Any, authorization: Authorization, view: admin_codes.ValueView
) -> AdminCodeValueOut:
    item = code_value_item(view)
    actions: list[AvailableAction] = []
    if _may(authorization, "admin.code.manage"):
        active = view.value.is_active
        delete_reason = admin_codes.delete_block_reason(session, hooks, view)
        actions = [
            _action("update", True),
            _action("activate", not active, "INVALID_STATE_TRANSITION"),
            _action("deactivate", active, "INVALID_STATE_TRANSITION"),
            _action("delete", delete_reason is None, delete_reason),
        ]
    return AdminCodeValueOut(
        **{name: getattr(item, name) for name in AdminCodeValueItem.model_fields},
        available_actions=actions,
    )


def build_router() -> APIRouter:
    router = APIRouter(tags=["admin"])

    # ============================================================ 역할·사용자

    @router.get("/admin/roles", response_model=AdminRoleList, responses=problem_responses(401, 403))
    def list_roles(_auth: Annotated[Authorization, Depends(USER_MANAGE)]) -> AdminRoleList:
        """역할 선택지(MVP 고정 4종)."""
        return AdminRoleList(items=[AdminRoleOut(code=c, name=ROLE_NAMES[c]) for c in RoleCode])

    @router.get(
        USERS, response_model=AdminUserPage, responses=problem_responses(400, 401, 403, 422)
    )
    def list_users(
        _auth: Annotated[Authorization, Depends(USER_MANAGE)],
        uow: UnitOfWorkDep,
        q: Annotated[
            str | None, Query(max_length=100, description="이메일·표시명 부분 일치")
        ] = None,
        status: Annotated[admin_users.StatusFilter | None, Query()] = None,
        role: Annotated[RoleCode | None, Query()] = None,
        sort: Annotated[
            str,
            Query(
                description="정렬 키 하나: `displayName`(기본)·`email`·`createdAt`. "
                "허용 밖은 400 INVALID_SORT.",
            ),
        ] = "displayName",
        page: Annotated[int, Query(ge=1, le=1_000_000)] = 1,
        page_size: Annotated[int, Query(alias="pageSize", ge=1)] = 50,
    ) -> AdminUserPage:
        """구성원 목록(필터·정렬·페이지는 서버 메모리에서). `sort`: `displayName`(기본)·`email`·`createdAt`."""
        if page_size > 200:  # api §4: 상한 초과는 잘라내지 않고 400
            raise ApiError(
                400, "PAGE_SIZE_EXCEEDED", "Bad Request", detail="pageSize는 200 이하여야 합니다."
            )

        sort_key = cast(
            admin_users.UserSort,
            parse_sort_choice(sort, get_args(admin_users.UserSort), "displayName"),
        )

        def fn(s: Session) -> AdminUserPage:
            rows, total = admin_users.list_users(
                s,
                company_id=_auth.company_id,
                q=q,
                status=status,
                role=role,
                sort=sort_key,
                page=page,
                page_size=page_size,
            )
            return AdminUserPage(
                items=[user_item(r) for r in rows], page=page, page_size=page_size, total=total
            )

        return uow.run(fn)

    @router.get(
        f"{USERS}/{{user_id}}",
        response_model=AdminUserOut,
        responses=problem_responses(401, 403, 404),
    )
    def get_user(
        user_id: UUID, auth: Annotated[Authorization, Depends(USER_MANAGE)], uow: UnitOfWorkDep
    ) -> Response:
        def fn(s: Session) -> AdminUserOut:
            row = admin_users.get_row(s, company_id=auth.company_id, user_id=user_id)
            if row is None:
                raise _not_found()
            return user_out(s, auth, row)

        body = uow.run(fn)
        return versioned_response(body, body.version)

    @router.post(
        USERS,
        status_code=201,
        response_model=AdminUserOut,
        dependencies=[Depends(USER_MANAGE.declared)],
        responses=problem_responses(401, 403, 422),
    )
    def create_user(body: UserCreateIn, runner: CommandRunnerDep) -> Response:
        """사용자 생성: 관리자가 이메일·표시명·초기 비밀번호·역할을 정한다. 이미 있는 이메일은 422."""

        def execute(ctx: CommandContext) -> CommandResult:
            auth = context_authorization(ctx)
            row = admin_users.create_user(
                ctx.session,
                company_id=ctx.tenant.company_id,
                now=ctx.now,
                email=body.email,
                display_name=body.display_name,
                password=body.password.get_secret_value(),
                roles=body.roles,
            )
            return CommandResult(
                user_out(ctx.session, auth, row),
                status=201,
                version=row.membership.version,
                location=f"/api/v1{USERS}/{row.user.id}",
                resource_ref=f"user:{row.user.id}",
            )

        return runner.run(Command(authorize=USER_MANAGE.authorize, execute=execute))

    def _user_scope(user_id: UUID) -> Any:
        def scope(ctx: CommandContext) -> None:
            ctx.target = admin_users.lock_row(
                ctx.session, company_id=ctx.tenant.company_id, user_id=user_id
            )

        return scope

    def _user_command(
        user_id: UUID,
        runner: VersionedCommandRunnerDep,
        permission: Permission,
        run: Any,
    ) -> Response:
        def execute(ctx: CommandContext) -> CommandResult:
            auth = context_authorization(ctx)
            row = run(ctx, auth)
            return CommandResult(user_out(ctx.session, auth, row), version=row.membership.version)

        return runner.run(
            Command(
                authorize=permission.authorize,
                scope=_user_scope(user_id),
                current_version=lambda ctx: ctx.target.membership.version,
                execute=execute,
            )
        )

    @router.patch(
        f"{USERS}/{{user_id}}",
        response_model=AdminUserOut,
        dependencies=[Depends(USER_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 412, 422, 428),
    )
    def update_user(
        user_id: UUID, body: UserPatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """표시명 수정. 상태·역할은 이 경로로 바꾸지 않는다."""
        sent = body.model_fields_set
        if not sent:
            raise admin_users.invalid("", "바꿀 필드를 하나 이상 보내 주세요.")
        if "display_name" in sent and body.display_name is None:
            raise admin_users.invalid("displayName", "비울 수 없는 필드입니다.")

        return _user_command(
            user_id,
            runner,
            USER_MANAGE,
            lambda ctx, auth: admin_users.update_user(
                ctx.session, ctx.target, display_name=body.display_name, now=ctx.now
            ),
        )

    @router.put(
        f"{USERS}/{{user_id}}/roles",
        response_model=AdminUserOut,
        dependencies=[Depends(ROLE_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 409, 412, 422, 428),
    )
    def assign_roles(
        user_id: UUID, body: UserRolesIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """역할 전체 교체(`iam.assign_roles`). 마지막 활성 관리자의 ADMIN 제거는 409 `LAST_ADMIN_REQUIRED`,
        자기 자신의 역할 변경은 409 `SELF_CHANGE_FORBIDDEN`. 바뀌면 그 사용자의 세션이 모두 무효화된다."""
        return _user_command(
            user_id,
            runner,
            ROLE_MANAGE,
            lambda ctx, auth: admin_users.assign_roles(
                ctx.session,
                ctx.target,
                actor_user_id=ctx.tenant.user_id,
                roles=body.roles,
                now=ctx.now,
            ),
        )

    @router.post(
        f"{USERS}/{{user_id}}/actions/deactivate",
        response_model=AdminUserOut,
        dependencies=[Depends(USER_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 409, 412, 428),
    )
    def deactivate_user(user_id: UUID, runner: VersionedCommandRunnerDep) -> Response:
        """비활성화(세션 즉시 폐기). 자기 자신은 409 `SELF_CHANGE_FORBIDDEN`, 마지막 활성 관리자는 409
        `LAST_ADMIN_REQUIRED`, 이미 비활성이면 409 `INVALID_STATE_TRANSITION`."""
        return _user_command(
            user_id,
            runner,
            USER_MANAGE,
            lambda ctx, auth: admin_users.deactivate(
                ctx.session, ctx.target, actor_user_id=ctx.tenant.user_id, now=ctx.now
            ),
        )

    @router.post(
        f"{USERS}/{{user_id}}/actions/reactivate",
        response_model=AdminUserOut,
        dependencies=[Depends(USER_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 409, 412, 428),
    )
    def reactivate_user(user_id: UUID, runner: VersionedCommandRunnerDep) -> Response:
        """재활성화. 이미 활성이면 409 `INVALID_STATE_TRANSITION`."""
        return _user_command(
            user_id,
            runner,
            USER_MANAGE,
            lambda ctx, auth: admin_users.reactivate(ctx.session, ctx.target, now=ctx.now),
        )

    # ============================================================ 기업 설정

    @router.get(COMPANY, response_model=AdminCompanyOut, responses=problem_responses(401, 403))
    def get_company(
        auth: Annotated[Authorization, Depends(COMPANY_MANAGE)], uow: UnitOfWorkDep
    ) -> Response:
        def fn(s: Session) -> AdminCompanyOut:
            return company_out(s, auth, admin_company.get_view(s, company_id=auth.company_id))

        body = uow.run(fn)
        return versioned_response(body, body.version)

    @router.patch(
        COMPANY,
        response_model=AdminCompanyOut,
        dependencies=[Depends(COMPANY_MANAGE.declared)],
        responses=problem_responses(401, 403, 409, 412, 422, 428),
    )
    def update_company(body: CompanyPatchIn, runner: VersionedCommandRunnerDep) -> Response:
        """기업 설정 수정. 기준 통화는 금액 데이터(견적·영업기회)가 있으면 409 `BASE_CURRENCY_LOCKED`."""
        changes = {name: getattr(body, name) for name in body.model_fields_set}

        def execute(ctx: CommandContext) -> CommandResult:
            auth = context_authorization(ctx)
            view = admin_company.update(ctx.session, ctx.hooks, ctx.target, changes)
            return CommandResult(company_out(ctx.session, auth, view), version=view.company.version)

        def scope(ctx: CommandContext) -> None:
            ctx.target = admin_company.lock(ctx.session, company_id=ctx.tenant.company_id)

        return runner.run(
            Command(
                authorize=COMPANY_MANAGE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    # ============================================================ 공통 코드

    @router.get(CODE_SETS, response_model=AdminCodeSetList, responses=problem_responses(401, 403))
    def list_code_sets(
        _auth: Annotated[Authorization, Depends(CODE_MANAGE)], uow: UnitOfWorkDep
    ) -> AdminCodeSetList:
        """코드 그룹(트리). 값 수가 작아 페이지 없음."""

        def fn(s: Session) -> AdminCodeSetList:
            return AdminCodeSetList(
                items=[
                    AdminCodeSetOut(
                        id=cs.id,
                        code=cs.code,
                        name=cs.name,
                        is_system=cs.is_system,
                        value_count=n,
                    )
                    for cs, n in admin_codes.list_sets(s)
                ]
            )

        return uow.run(fn)

    @router.get(
        f"{CODE_SETS}/{{code_set_id}}/values",
        response_model=AdminCodeValueList,
        responses=problem_responses(401, 403, 404),
    )
    def list_code_values(
        code_set_id: UUID, _auth: Annotated[Authorization, Depends(CODE_MANAGE)], uow: UnitOfWorkDep
    ) -> AdminCodeValueList:
        """코드값(비활성 포함, 정렬 순서 → 코드)."""

        def fn(s: Session) -> AdminCodeValueList:
            views = admin_codes.list_values(s, code_set_id)
            if views is None:
                raise _not_found()
            return AdminCodeValueList(items=[code_value_item(v) for v in views])

        return uow.run(fn)

    @router.get(
        f"{CODE_SETS}/{{code_set_id}}/values/{{value_id}}",
        response_model=AdminCodeValueOut,
        responses=problem_responses(401, 403, 404),
    )
    def get_code_value(
        code_set_id: UUID,
        value_id: UUID,
        auth: Annotated[Authorization, Depends(CODE_MANAGE)],
        uow: UnitOfWorkDep,
        request: Request,
    ) -> Response:
        def fn(s: Session) -> AdminCodeValueOut:
            view = admin_codes.get_view(s, code_set_id, value_id)
            if view is None:
                raise _not_found()
            return code_value_out(s, request.app.state.hooks, auth, view)

        body = uow.run(fn)
        return versioned_response(body, body.version)

    @router.post(
        f"{CODE_SETS}/{{code_set_id}}/values",
        status_code=201,
        response_model=AdminCodeValueOut,
        dependencies=[Depends(CODE_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 422),
    )
    def create_code_value(
        code_set_id: UUID, body: CodeValueCreateIn, runner: CommandRunnerDep
    ) -> Response:
        """코드값 추가. 같은 그룹에 같은 코드가 있으면 422."""

        def execute(ctx: CommandContext) -> CommandResult:
            auth = context_authorization(ctx)
            view = admin_codes.create_value(
                ctx.session,
                code_set_id,
                code=body.code,
                label=body.label,
                requires_note=body.requires_note,
                sort_order=body.sort_order,
            )
            return CommandResult(
                code_value_out(ctx.session, ctx.hooks, auth, view),
                status=201,
                version=view.value.version,
                location=f"/api/v1{CODE_SETS}/{code_set_id}/values/{view.value.id}",
                resource_ref=f"code_value:{view.value.id}",
            )

        return runner.run(Command(authorize=CODE_MANAGE.authorize, execute=execute))

    def _value_command(
        code_set_id: UUID, value_id: UUID, runner: VersionedCommandRunnerDep, run: Any
    ) -> Response:
        def scope(ctx: CommandContext) -> None:
            ctx.target = admin_codes.lock_view(ctx.session, code_set_id, value_id)

        def execute(ctx: CommandContext) -> CommandResult:
            auth = context_authorization(ctx)
            result = run(ctx)
            if result is None:  # 삭제
                return CommandResult(None, status=204)
            return CommandResult(
                code_value_out(ctx.session, ctx.hooks, auth, result), version=result.value.version
            )

        return runner.run(
            Command(
                authorize=CODE_MANAGE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.value.version,
                execute=execute,
            )
        )

    @router.patch(
        f"{CODE_SETS}/{{code_set_id}}/values/{{value_id}}",
        response_model=AdminCodeValueOut,
        dependencies=[Depends(CODE_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 409, 412, 422, 428),
    )
    def update_code_value(
        code_set_id: UUID, value_id: UUID, body: CodeValuePatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """표시명·순서·메모 필수·코드 수정. 시스템 그룹의 `code`·`requiresNote` 변경은 409 `SYSTEM_CODE_PROTECTED`."""
        changes = {name: getattr(body, name) for name in body.model_fields_set}
        if not changes:
            raise admin_users.invalid("", "바꿀 필드를 하나 이상 보내 주세요.")
        nulls = [n for n, v in changes.items() if v is None]
        if nulls:
            raise admin_users.invalid(nulls[0], "비울 수 없는 필드입니다.")
        return _value_command(
            code_set_id,
            value_id,
            runner,
            lambda ctx: admin_codes.update_value(ctx.session, ctx.target, changes),
        )

    @router.post(
        f"{CODE_SETS}/{{code_set_id}}/values/{{value_id}}/actions/activate",
        response_model=AdminCodeValueOut,
        dependencies=[Depends(CODE_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 409, 412, 428),
    )
    def activate_code_value(
        code_set_id: UUID, value_id: UUID, runner: VersionedCommandRunnerDep
    ) -> Response:
        return _value_command(
            code_set_id,
            value_id,
            runner,
            lambda ctx: admin_codes.set_active(ctx.session, ctx.target, active=True),
        )

    @router.post(
        f"{CODE_SETS}/{{code_set_id}}/values/{{value_id}}/actions/deactivate",
        response_model=AdminCodeValueOut,
        dependencies=[Depends(CODE_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 409, 412, 428),
    )
    def deactivate_code_value(
        code_set_id: UUID, value_id: UUID, runner: VersionedCommandRunnerDep
    ) -> Response:
        return _value_command(
            code_set_id,
            value_id,
            runner,
            lambda ctx: admin_codes.set_active(ctx.session, ctx.target, active=False),
        )

    @router.delete(
        f"{CODE_SETS}/{{code_set_id}}/values/{{value_id}}",
        status_code=204,
        dependencies=[Depends(CODE_MANAGE.declared)],
        responses=problem_responses(401, 403, 404, 409, 412, 428),
    )
    def delete_code_value(
        code_set_id: UUID, value_id: UUID, runner: VersionedCommandRunnerDep
    ) -> Response:
        """삭제. 시스템 그룹의 값은 409 `SYSTEM_CODE_PROTECTED`, 사용 중인 코드는 409 `CODE_IN_USE`(비활성화만)."""
        return _value_command(
            code_set_id,
            value_id,
            runner,
            lambda ctx: admin_codes.delete_value(ctx.session, ctx.hooks, ctx.target),
        )

    return router
