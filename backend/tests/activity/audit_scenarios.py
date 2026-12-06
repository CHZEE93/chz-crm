"""V4 활동·Task 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다.

행위자는 시나리오 기업의 구성원(ADMIN + SALES_MANAGER 권한 — 재배정 포함), 재배정의 새 담당자는
`ScenarioContext.peer_user_id`. 활동은 시나리오가 만든 고객에 연결한다.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any
from uuid import UUID

from chz_crm.modules.activity.application import activities, tasks
from chz_crm.modules.activity.application.dto import (
    ActivityCreateIn,
    ActivityPatchIn,
    TaskCancelIn,
    TaskChangeDueIn,
    TaskCreateIn,
    TaskPatchIn,
)
from chz_crm.shared.model import new_id
from tests.customer.audit_scenarios import authorization
from tests.customer.audit_scenarios import create_account as create_audit_account

if TYPE_CHECKING:
    from tests.f06.audit_coverage import ScenarioContext


# ---------------------------------------------------------------- 활동


def create_activity(ctx: ScenarioContext) -> UUID:
    account_id = create_audit_account(ctx)
    auth = authorization(ctx)
    body = ActivityCreateIn.model_validate(
        {
            "activityType": "CALL",
            "subject": f"감사 시나리오 통화 {new_id().hex}",
            "accountId": str(account_id),
        }
    )
    uow = ctx.uow()
    result: UUID = uow.run(lambda s: activities.create_activity(s, auth, body, now=uow.now).id)
    return result


def _update_activity(ctx: ScenarioContext) -> UUID:
    activity_id = create_activity(ctx)
    auth = authorization(ctx)
    body = ActivityPatchIn.model_validate({"body": "감사 시나리오 수정 본문"})
    ctx.uow().run(
        lambda s: activities.update_activity(
            s, activities.load_for_command(s, auth, activity_id, "activity.update"), body
        )
    )
    return activity_id


# ---------------------------------------------------------------- Task


def create_task(ctx: ScenarioContext) -> UUID:
    auth = authorization(ctx)
    body = TaskCreateIn.model_validate(
        {"title": f"감사 시나리오 작업 {new_id().hex}", "dueDate": "2026-12-31"}
    )
    uow = ctx.uow()
    result: UUID = uow.run(lambda s: tasks.create_task(s, auth, body, now=uow.now).id)
    return result


def _command(ctx: ScenarioContext, task_id: UUID, permission: str, fn: Callable[..., Any]) -> None:
    auth = authorization(ctx)
    ctx.uow().run(lambda s: fn(s, tasks.load_for_command(s, auth, task_id, permission)))


def update_task(ctx: ScenarioContext, task_id: UUID) -> None:
    body = TaskPatchIn.model_validate({"title": "감사 시나리오 새 제목"})
    _command(ctx, task_id, "task.update", lambda s, t: tasks.update_task(s, t, body))


def complete(ctx: ScenarioContext, task_id: UUID) -> None:
    uow = ctx.uow()
    auth = authorization(ctx)
    uow.run(
        lambda s: tasks.complete(
            s, tasks.load_for_command(s, auth, task_id, "task.complete"), now=uow.now
        )
    )


def cancel(ctx: ScenarioContext, task_id: UUID) -> None:
    body = TaskCancelIn.model_validate({"reason": "감사 시나리오 취소"})
    _command(ctx, task_id, "task.cancel", lambda s, t: tasks.cancel(s, t, body))


def change_due(ctx: ScenarioContext, task_id: UUID) -> None:
    body = TaskChangeDueIn.model_validate({"dueDate": "2027-01-15"})
    _command(ctx, task_id, "task.change_due", lambda s, t: tasks.change_due(s, t, body))


def reassign(ctx: ScenarioContext, task_id: UUID) -> None:
    assert ctx.peer_user_id is not None
    peer = ctx.peer_user_id
    auth = authorization(ctx)
    ctx.uow().run(
        lambda s: tasks.reassign(s, tasks.load_for_reassign(s, auth, task_id, peer), peer)
    )


def _after(prepare: Callable[[ScenarioContext], UUID], command: Callable[..., None]) -> Any:
    def run(ctx: ScenarioContext) -> UUID:
        task_id = prepare(ctx)
        command(ctx, task_id)
        return task_id

    return run


#: (행위, 시나리오)
SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("activity.create", create_activity),
    ("activity.update", _update_activity),
    ("task.create", create_task),
    ("task.update", _after(create_task, update_task)),
    ("task.complete", _after(create_task, complete)),
    ("task.cancel", _after(create_task, cancel)),
    ("task.change_due", _after(create_task, change_due)),
    ("task.reassign", _after(create_task, reassign)),
]

#: 상태 전이 명령: (행위, 준비, 명령, (이전, 이후))
TRANSITIONS: list[
    tuple[
        str,
        Callable[[ScenarioContext], UUID],
        Callable[[ScenarioContext, UUID], object],
        tuple[str, str],
    ]
] = [
    ("task.complete", create_task, complete, ("OPEN", "DONE")),
    ("task.cancel", create_task, cancel, ("OPEN", "CANCELLED")),
]
