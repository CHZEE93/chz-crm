"""활동·Task API (api-conventions §2·§3·§4, C-05). 라우터는 `chz_crm.main`이 `/api/v1` 아래에 단다.

- 조회: 의존성 `Permission`(인증 → 권한 403) → 리소스 스코프(범위 밖 404). 활동·Task에는 요약(SUMMARY) 응답이 없다.
- 명령: 명령 실행기(인증 → CSRF → 전송 멱등 재생 → 권한 → 범위 → If-Match → 실행). `Idempotency-Key`는 모두 **선택**
  (api §8 — 필수는 Lead convert·견적 accept·연동 retry뿐). PATCH·행위는 `If-Match` 필수(428/412), 생성은 불필요.
- 활동 타임라인은 cursor(`limit`·`cursor` → `nextCursor`), Task 목록은 offset(`page`·`pageSize` → `total`).
"""

from __future__ import annotations

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response

from chz_crm.modules.activity.application import activities, present, tasks
from chz_crm.modules.activity.application.access import (
    ACTIVITY_CREATE,
    ACTIVITY_READ,
    ACTIVITY_UPDATE,
    TASK_CANCEL,
    TASK_CHANGE_DUE,
    TASK_COMPLETE,
    TASK_CREATE,
    TASK_READ,
    TASK_REASSIGN,
    TASK_UPDATE,
)
from chz_crm.modules.activity.application.dto import (
    ActivityCreateIn,
    ActivityDetail,
    ActivityItem,
    ActivityPatchIn,
    TaskCancelIn,
    TaskChangeDueIn,
    TaskCreateIn,
    TaskDetail,
    TaskItem,
    TaskPatchIn,
    TaskReassignIn,
)
from chz_crm.modules.iam import public as iam
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    StageFn,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.listing import CursorPage, ListQuery, Page
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

ACTIVITIES = "/activities"
TASKS = "/tasks"


def _auth(ctx: CommandContext) -> iam.Authorization:
    authorization: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
    return authorization


def _activity_result(ctx: CommandContext, activity: Any, *, status: int = 200) -> CommandResult:
    body = present.activity_detail(ctx.session, _auth(ctx), activity)
    location = f"/api/v1{ACTIVITIES}/{activity.id}" if status == 201 else None
    return CommandResult(
        body,
        status=status,
        version=activity.version,
        location=location,
        resource_ref=f"activity:{activity.id}",
    )


def _task_result(ctx: CommandContext, task: Any, *, status: int = 200) -> CommandResult:
    body = present.task_detail(ctx.session, _auth(ctx), task)
    location = f"/api/v1{TASKS}/{task.id}" if status == 201 else None
    return CommandResult(
        body,
        status=status,
        version=task.version,
        location=location,
        resource_ref=f"task:{task.id}",
    )


def _activity_scope(activity_id: UUID, permission: str) -> StageFn:
    def scope(ctx: CommandContext) -> None:
        ctx.target = activities.load_for_command(ctx.session, _auth(ctx), activity_id, permission)

    return scope


def _task_scope(task_id: UUID, permission: str) -> StageFn:
    def scope(ctx: CommandContext) -> None:
        ctx.target = tasks.load_for_command(ctx.session, _auth(ctx), task_id, permission)

    return scope


def _extra_params(extra: dict[str, Any], patches: dict[str, dict[str, Any]]) -> dict[str, Any]:
    """`ListSpec.extra_params`(문자열로만 광고됨)의 OpenAPI 스키마를 열거·uuid로 좁힌다."""
    for param in extra["parameters"]:
        patch = patches.get(param["name"])
        if patch is not None:
            param["schema"] = patch
    return extra


def build_router() -> APIRouter:
    router = APIRouter(tags=["activity"])

    # ------------------------------------------------------------ 활동 조회

    @router.get(
        ACTIVITIES,
        response_model=CursorPage[ActivityItem],
        responses=problem_responses(400, 401, 403),
        openapi_extra=_extra_params(
            activities.ACTIVITY_LIST.openapi_extra(),
            {"opportunityId": {"type": "string", "format": "uuid"}},
        ),
    )
    def list_activities(
        auth: Annotated[iam.Authorization, Depends(ACTIVITY_READ)],
        query: Annotated[ListQuery, Depends(activities.ACTIVITY_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """타임라인(cursor, 발생 시각 내림차순 + id 오름차순). 고객·담당자·Lead·영업기회 상세의 활동 탭.

        `?opportunityId=`는 **원본 Lead의 활동을 포함**한다(`fromLead`). 조회 범위: 자기 활동 + 자기 소유 기회·Lead에
        연결된 활동, 영업 관리자는 전체 — 공유 조회로만 보이는 고객은 근거가 아니다."""

        def fn(s: Any) -> dict[str, Any]:
            rows, next_cursor = activities.list_activities(s, query, auth)
            items = present.activity_items(
                s, rows, opportunity_id=query.extras.get("opportunityId")
            )
            return query.to_cursor_page([i.to_json() for i in items], next_cursor).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{ACTIVITIES}/{{activity_id}}",
        response_model=ActivityDetail,
        responses=problem_responses(401, 403, 404),
    )
    def get_activity(
        activity_id: UUID,
        auth: Annotated[iam.Authorization, Depends(ACTIVITY_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """활동 단건 + `ETag`."""

        def fn(s: Any) -> ActivityDetail:
            return present.activity_detail(s, auth, activities.get_activity(s, activity_id, auth))

        body = uow.run(fn)
        return versioned_response(body, body.version)

    # ------------------------------------------------------------ 활동 생성·수정

    @router.post(
        ACTIVITIES,
        status_code=201,
        response_model=ActivityDetail,
        dependencies=[Depends(ACTIVITY_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 422),
    )
    def create_activity(body: ActivityCreateIn, runner: CommandRunnerDep) -> Response:
        """활동 기록(201 + `Location` + `ETag`). 작성자는 호출자. 연결 대상은 조회 범위 안이어야 한다(범위 밖 404).
        보관 고객 409 `ACCOUNT_ARCHIVED`, 연결 고객 밖·비활성 담당자 409 `CONTACT_NOT_IN_ACCOUNT`."""

        def execute(ctx: CommandContext) -> CommandResult:
            activity = activities.create_activity(ctx.session, _auth(ctx), body, now=ctx.now)
            return _activity_result(ctx, activity, status=201)

        return runner.run(Command(authorize=ACTIVITY_CREATE.authorize, execute=execute))

    @router.patch(
        f"{ACTIVITIES}/{{activity_id}}",
        response_model=ActivityDetail,
        dependencies=[Depends(ACTIVITY_UPDATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 412, 422, 428),
    )
    def update_activity(
        activity_id: UUID, body: ActivityPatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """활동 수정(제목·본문·발생 시각·길이). 작성자 또는 영업 관리자."""
        return runner.run(
            Command(
                authorize=ACTIVITY_UPDATE.authorize,
                scope=_activity_scope(activity_id, "activity.update"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _activity_result(
                    ctx, activities.update_activity(ctx.session, ctx.target, body)
                ),
            )
        )

    # ------------------------------------------------------------ Task 조회

    @router.get(
        TASKS,
        response_model=Page[TaskItem],
        responses=problem_responses(400, 401, 403),
        openapi_extra=_extra_params(
            tasks.TASK_LIST.openapi_extra(),
            {"dueBucket": {"type": "string", "enum": ["OVERDUE", "TODAY", "THIS_WEEK", "LATER"]}},
        ),
    )
    def list_tasks(
        auth: Annotated[iam.Authorization, Depends(TASK_READ)],
        query: Annotated[ListQuery, Depends(tasks.TASK_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        """Task 목록(예정 작업: 마감 시각 오름차순 + id). `isOverdue`·`dueBucket`은 서버가 기업 시간대로 계산하고
        `?dueBucket=`(열린 Task만)으로 거른다. 영업 담당자는 자기 담당 Task만."""

        def fn(s: Any) -> dict[str, Any]:
            rows, total, clock = tasks.list_tasks(s, query, auth)
            items = present.task_items(s, rows, clock)
            return query.to_page([i.to_json() for i in items], total).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(
        f"{TASKS}/{{task_id}}",
        response_model=TaskDetail,
        responses=problem_responses(401, 403, 404),
    )
    def get_task(
        task_id: UUID,
        auth: Annotated[iam.Authorization, Depends(TASK_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        """Task 단건 + `ETag`."""

        def fn(s: Any) -> TaskDetail:
            return present.task_detail(s, auth, tasks.get_task(s, task_id, auth))

        body = uow.run(fn)
        return versioned_response(body, body.version)

    # ------------------------------------------------------------ Task 생성·수정

    @router.post(
        TASKS,
        status_code=201,
        response_model=TaskDetail,
        dependencies=[Depends(TASK_CREATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 422),
    )
    def create_task(body: TaskCreateIn, runner: CommandRunnerDep) -> Response:
        """Task 생성(201). 담당자 기본값은 본인 — 영업 담당자는 본인 배정만(403), 비활성·다른 기업 사용자 409
        `INACTIVE_ASSIGNEE`. 연결 대상은 조회 범위 안이어야 하고 보관 고객은 409 `ACCOUNT_ARCHIVED`."""

        def execute(ctx: CommandContext) -> CommandResult:
            task = tasks.create_task(ctx.session, _auth(ctx), body, now=ctx.now)
            return _task_result(ctx, task, status=201)

        return runner.run(Command(authorize=TASK_CREATE.authorize, execute=execute))

    @router.patch(
        f"{TASKS}/{{task_id}}",
        response_model=TaskDetail,
        dependencies=[Depends(TASK_UPDATE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def update_task(
        task_id: UUID, body: TaskPatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """Task 제목·설명 수정. 열린 Task만(409 `TASK_CLOSED`)."""
        return runner.run(
            Command(
                authorize=TASK_UPDATE.authorize,
                scope=_task_scope(task_id, "task.update"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _task_result(
                    ctx, tasks.update_task(ctx.session, ctx.target, body)
                ),
            )
        )

    # ------------------------------------------------------------ Task 행위

    @router.post(
        f"{TASKS}/{{task_id}}/actions/complete",
        response_model=TaskDetail,
        dependencies=[Depends(TASK_COMPLETE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 428),
    )
    def complete(task_id: UUID, runner: VersionedCommandRunnerDep) -> Response:
        """완료(OPEN → DONE, 서버 시각으로 `completedAt`). 종결 — 이미 종결이면 409 `TASK_CLOSED`."""
        return runner.run(
            Command(
                authorize=TASK_COMPLETE.authorize,
                scope=_task_scope(task_id, "task.complete"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _task_result(
                    ctx, tasks.complete(ctx.session, ctx.target, now=ctx.now)
                ),
            )
        )

    @router.post(
        f"{TASKS}/{{task_id}}/actions/cancel",
        response_model=TaskDetail,
        dependencies=[Depends(TASK_CANCEL.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def cancel(task_id: UUID, body: TaskCancelIn, runner: VersionedCommandRunnerDep) -> Response:
        """취소(OPEN → CANCELLED). 사유 필수(422 `REASON_REQUIRED`). 종결 — 이미 종결이면 409 `TASK_CLOSED`."""
        return runner.run(
            Command(
                authorize=TASK_CANCEL.authorize,
                scope=_task_scope(task_id, "task.cancel"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _task_result(ctx, tasks.cancel(ctx.session, ctx.target, body)),
            )
        )

    @router.post(
        f"{TASKS}/{{task_id}}/actions/change-due",
        response_model=TaskDetail,
        dependencies=[Depends(TASK_CHANGE_DUE.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def change_due(
        task_id: UUID, body: TaskChangeDueIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """기한 변경(열린 Task만, 영업 담당자는 본인 담당만). 이전·새 기한이 감사에 남고 지연이 즉시 다시 판정된다."""
        return runner.run(
            Command(
                authorize=TASK_CHANGE_DUE.authorize,
                scope=_task_scope(task_id, "task.change_due"),
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _task_result(
                    ctx, tasks.change_due(ctx.session, ctx.target, body)
                ),
            )
        )

    @router.post(
        f"{TASKS}/{{task_id}}/actions/reassign",
        response_model=TaskDetail,
        dependencies=[Depends(TASK_REASSIGN.declared)],
        responses=problem_responses(400, 401, 403, 404, 409, 412, 422, 428),
    )
    def reassign(
        task_id: UUID, body: TaskReassignIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        """재배정(영업 관리자, 열린 Task만). 새 담당자는 같은 기업의 활성 사용자(409 `INACTIVE_ASSIGNEE`)."""

        def scope(ctx: CommandContext) -> None:
            ctx.target = tasks.load_for_reassign(
                ctx.session, _auth(ctx), task_id, body.owner_user_id
            )

        return runner.run(
            Command(
                authorize=TASK_REASSIGN.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=lambda ctx: _task_result(
                    ctx, tasks.reassign(ctx.session, ctx.target, body.owner_user_id)
                ),
            )
        )

    return router
