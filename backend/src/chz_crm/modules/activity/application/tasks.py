"""Task 서비스: 목록·단건·생성·수정·완료·취소·기한 변경·재배정 (C-05, 요구사항 C2·인수 기준 C·화면 규칙 6).

- 기한: 날짜만 입력하면 기업 시간대 선택일 다음 날 00:00(`domain.task_rules`), 시각 입력은 그 시각. 지연은 저장하지
  않고 `status = 'OPEN' AND now >= due_at`(앱 업무 시각)로 계산한다. 구간 필터 `dueBucket`도 같은 UTC 경계로 만든다.
- 상태 `OPEN → DONE | CANCELLED`(종결). 종결 Task는 수정·기한 변경·재배정·재종결 불가(409 `TASK_CLOSED`). 완료는 서버
  Clock으로
  `completed_at`, 취소는 사유 필수(422 `REASON_REQUIRED`).
- 담당자 지정(생성·재배정)은 `company_membership FOR SHARE`(비활성 membership 거부, rules §3.2)를 **먼저** 잡는다
  (`company_membership → lead → account → opportunity` 순서, rules §3.1). 영업 담당자는 본인 배정만, 재배정은 영업
  관리자.
- 변경은 감사(`record_audit`, 변경된 필드 [이전, 이후] + 취소 사유)를 남긴다.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from chz_crm.modules.activity.application import errors as err
from chz_crm.modules.activity.application.access import TASK_SCOPE, row_level
from chz_crm.modules.activity.application.dto import (
    TaskCancelIn,
    TaskChangeDueIn,
    TaskCreateIn,
    TaskPatchIn,
)
from chz_crm.modules.activity.application.links import lock_links, plan_links
from chz_crm.modules.activity.domain.task_rules import (
    DueBounds,
    DueBucket,
    due_at_from_date,
    due_bounds,
    is_closed,
)
from chz_crm.modules.activity.infrastructure.models import (
    TASK_CANCELLED,
    TASK_DONE,
    TASK_OPEN,
    TASK_STATUSES,
    Task,
)
from chz_crm.modules.iam import public as iam
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.errors import ApiError, FieldError
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, Op, SortField
from chz_crm.shared.tenancy import require_tenant, scope_of

# ---------------------------------------------------------------- 시각·시간대


def timezone_of(session: Session) -> ZoneInfo:
    tenant = require_tenant(session)
    return ZoneInfo(iam.company_timezone(session, company_id=tenant.company_id))


def bounds_of(session: Session) -> DueBounds:
    """요청의 업무 시각과 기업 시간대로 만든 기한 구간 경계."""
    scope = scope_of(session)
    if scope is None:  # pragma: no cover - require_tenant가 먼저 거부
        raise RuntimeError("Unit of Work 세션이 아니다")
    return due_bounds(scope.now, timezone_of(session))


# ---------------------------------------------------------------- 목록


def _search(q: str) -> Any:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    return or_(Task.title.ilike(pattern, escape="\\"), Task.description.ilike(pattern, escape="\\"))


#: Task 목록 선언(offset) — 예정 작업은 마감 시각 오름차순(동률 id ASC). 관련 패널 표준 필터(api §4): `accountId`·
#: `leadId`·`opportunityId`·`status`. `dueBucket`은 서버가 기업 시간대로 계산한 구간(열린 Task만)이라 `extras`로
# 처리한다.
TASK_LIST = ListSpec(
    id_column=Task.id,
    filters={
        "status": FilterField(Task.status, FieldType.ENUM, choices=TASK_STATUSES),
        "ownerUserId": FilterField(Task.owner_user_id, FieldType.UUID),
        "accountId": FilterField(Task.account_id, FieldType.UUID),
        "leadId": FilterField(Task.lead_id, FieldType.UUID),
        "opportunityId": FilterField(Task.opportunity_id, FieldType.UUID),
        "dueAt": FilterField(Task.due_at, FieldType.DATETIME),
        "createdAt": FilterField(Task.created_at, FieldType.DATETIME),
    },
    sorts={
        "dueAt": SortField(Task.due_at, FieldType.DATETIME),
        "createdAt": SortField(Task.created_at, FieldType.DATETIME),
        "title": SortField(Task.title, FieldType.STRING),
    },
    default_sort=("dueAt",),
    search=_search,
    extra_params={
        "dueBucket": (
            "기한 구간 `OVERDUE|TODAY|THIS_WEEK|LATER`. 주면 결과를 열린(OPEN) Task로 한정한다"
            "(status를 따로 주지 않아도). "
            "OPEN이 아닌 status와 함께 주면 400 INVALID_FILTER. 기업 시간대 기준, 응답 `dueBucket`과 같다."
        )
    },
)


def bucket_condition(bucket: DueBucket, bounds: DueBounds) -> ColumnElement[bool]:
    """열린 Task의 구간 조건 — `DueBounds.bucket`과 같은 경계(UTC 순간)."""
    open_ = Task.status == TASK_OPEN
    if bucket is DueBucket.OVERDUE:
        return open_ & (Task.due_at <= bounds.now)
    if bucket is DueBucket.TODAY:
        return open_ & (Task.due_at > bounds.now) & (Task.due_at <= bounds.end_of_today)
    if bucket is DueBucket.THIS_WEEK:
        return open_ & (Task.due_at > bounds.end_of_today) & (Task.due_at <= bounds.end_of_week)
    return open_ & (Task.due_at > bounds.end_of_week)


def list_tasks(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[Task], int, DueBounds]:
    bounds = bounds_of(session)
    filtered = query.where(TASK_SCOPE.select(authorization))
    raw = query.extras.get("dueBucket")
    if raw is not None:
        try:
            bucket = DueBucket(raw)
        except ValueError:
            raise ApiError(
                400,
                "INVALID_FILTER",
                "Bad Request",
                errors=[
                    FieldError(
                        field="dueBucket",
                        code="INVALID_FILTER_VALUE",
                        message="OVERDUE, TODAY, THIS_WEEK, LATER 중 하나여야 합니다.",
                    )
                ],
            ) from None
        for cond in query.filters:  # 구간은 열린 Task에만 해당 — 다른 status와 함께 주면 거부
            if cond.name == "status" and not (
                cond.op in (Op.EQ, Op.IN) and {str(v) for v in cond.values} <= {TASK_OPEN}
            ):
                raise ApiError(
                    400,
                    "INVALID_FILTER",
                    "Bad Request",
                    errors=[
                        FieldError(
                            field="status",
                            code="INVALID_FILTER_VALUE",
                            message="dueBucket은 열린(OPEN) Task에만 쓸 수 있습니다.",
                        )
                    ],
                )
        filtered = filtered.where(bucket_condition(bucket, bounds))
    total = session.scalar(select(func.count()).select_from(filtered.order_by(None).subquery()))
    page = query.order(filtered).limit(query.page_size).offset((query.page - 1) * query.page_size)
    rows = [task for task, _ in session.execute(page).all()]
    return rows, int(total or 0), bounds


def count_open(
    session: Session,
    authorization: iam.Authorization,
    *,
    account_id: UUID | None = None,
    lead_id: UUID | None = None,
    opportunity_id: UUID | None = None,
) -> int | None:
    """`/tasks?<필터>&status=OPEN`의 `total`과 같은 값(조회자 범위). 읽기 권한이 없으면 None."""
    if not authorization.has("task.read"):
        return None
    scope = TASK_SCOPE.resolve(authorization)
    stmt = select(func.count()).select_from(Task).where(scope.condition, Task.status == TASK_OPEN)
    if account_id is not None:
        stmt = stmt.where(Task.account_id == account_id)
    if lead_id is not None:
        stmt = stmt.where(Task.lead_id == lead_id)
    if opportunity_id is not None:
        stmt = stmt.where(Task.opportunity_id == opportunity_id)
    return int(session.scalar(stmt) or 0)


def get_task(session: Session, task_id: UUID, authorization: iam.Authorization) -> Task:
    task, _ = TASK_SCOPE.get(session, task_id, authorization)
    return task  # type: ignore[no-any-return]


def find_task(
    session: Session, task_id: UUID, authorization: iam.Authorization, permission: str
) -> Task:
    """행위 권한 범위 안의 Task(잠그지 않음). 범위 밖·없음 = 404."""
    task, _ = TASK_SCOPE.get(session, task_id, authorization, permission)
    return task  # type: ignore[no-any-return]


def load_for_command(
    session: Session, authorization: iam.Authorization, task_id: UUID, permission: str
) -> Task:
    """행위 대상: 행위 권한 범위 확인(범위 밖 404) → `task FOR UPDATE` → 잠근 뒤 범위 재확인."""
    find_task(session, task_id, authorization, permission)
    # Task는 잠금 순서(rules §3.1)에 없는 말단 행이다 — 자기 행만 `FOR UPDATE`로 잠근다(기업 자동 필터 적용).
    # 담당자 지정(재배정)은 호출자가 membership `FOR SHARE`를 먼저 잡았다(membership → task)
    stmt = (
        select(Task)
        .where(Task.id == task_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if session.scalars(stmt).one_or_none() is None:
        raise iam.not_found()
    return find_task(session, task_id, authorization, permission)


# ---------------------------------------------------------------- 입력 검증


class _Errors(list[tuple[str, str, str]]):
    def raise_if_any(self) -> None:
        if self:
            raise err.validation_errors(self)


def clean(raw: str | None) -> str | None:
    if raw is None:
        return None
    value = raw.strip()
    return value or None


def _due(
    errors: _Errors, tz: ZoneInfo, due_date: date | None, due_at: datetime | None
) -> tuple[datetime, bool] | None:
    """`dueDate`(날짜만) 또는 `dueAt`(시각) 정확히 하나 → (`due_at`, `due_date_only`)."""
    if due_date is None and due_at is None:
        errors.append(("dueDate", "REQUIRED", "기한 날짜 또는 시각을 입력해 주세요."))
        return None
    if due_date is not None and due_at is not None:
        errors.append(
            ("dueAt", "INVALID_VALUE", "기한은 날짜와 시각 중 하나만 입력할 수 있습니다.")
        )
        return None
    if due_date is not None:
        return due_at_from_date(due_date, tz), True
    assert due_at is not None  # noqa: S101 - 위에서 걸러짐
    return due_at, False


# ---------------------------------------------------------------- 생성·수정


def create_task(
    session: Session, authorization: iam.Authorization, body: TaskCreateIn, *, now: datetime
) -> Task:
    errors = _Errors()
    title = clean(body.title)
    if title is None:
        errors.append(("title", "REQUIRED", "필수 항목입니다."))
    tz = timezone_of(session)
    due = _due(errors, tz, body.due_date, body.due_at)
    links = plan_links(
        session,
        authorization,
        account_id=body.account_id,
        contact_id=None,
        lead_id=body.lead_id,
        opportunity_id=body.opportunity_id,
        errors=errors,
        require_one=False,
    )
    if body.reopened_from_task_id is not None:
        origin = find_task(session, body.reopened_from_task_id, authorization, "task.read")
        if not is_closed(origin.status):
            errors.append(
                (
                    "reopenedFromTaskId",
                    "INVALID_VALUE",
                    "완료되었거나 취소된 작업만 다시 만들 수 있습니다.",
                )
            )
    errors.raise_if_any()
    assert title is not None and due is not None  # noqa: S101 - 위에서 오류로 거부

    owner = body.owner_user_id or authorization.user_id
    if not row_level(authorization, "task.create", owner):
        raise iam.forbidden()
    # 잠금 순서(rules §3.1): company_membership → lead → account → opportunity
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=owner)
    lock_links(session, authorization, links, new_task=True)
    task = Task(
        title=title,
        description=clean(body.description),
        due_at=due[0],
        due_date_only=due[1],
        status=TASK_OPEN,
        reopened_from_task_id=body.reopened_from_task_id,
        account_id=links.account_id,
        lead_id=links.lead_id,
        opportunity_id=links.opportunity_id,
        owner_user_id=owner,
    )
    session.add(task)
    session.flush()
    record_audit(session, "task.create", task)
    return task


def _require_open(task: Task) -> None:
    if is_closed(task.status):
        raise err.task_closed()


def update_task(session: Session, task: Task, body: TaskPatchIn) -> Task:
    """`task FOR UPDATE`를 잡은 뒤 부른다. 제목·설명만. 종결 Task는 409 `TASK_CLOSED`."""
    _require_open(task)
    sent = body.model_fields_set
    errors = _Errors()
    if "title" in sent:
        title = clean(body.title)
        if title is None:
            errors.append(("title", "REQUIRED", "필수 항목입니다."))
        else:
            task.title = title
    errors.raise_if_any()
    if "description" in sent:
        task.description = clean(body.description)
    session.flush()
    record_audit(session, "task.update", task)
    return task


# ---------------------------------------------------------------- 행위


def complete(session: Session, task: Task, *, now: datetime) -> Task:
    _require_open(task)
    task.status = TASK_DONE
    task.completed_at = now
    session.flush()
    record_audit(session, "task.complete", task)
    return task


def cancel(session: Session, task: Task, body: TaskCancelIn) -> Task:
    _require_open(task)
    reason = clean(body.reason)
    if reason is None:
        raise err.validation_error("reason", "REASON_REQUIRED", "취소 사유를 입력해 주세요.")
    task.status = TASK_CANCELLED
    task.cancel_reason = reason
    session.flush()
    record_audit(session, "task.cancel", task, context=AuditContext(reason=reason))
    return task


def change_due(session: Session, task: Task, body: TaskChangeDueIn) -> Task:
    """열린 Task의 기한 변경. 이전·새 기한이 감사(`due_at`·`due_date_only` [이전, 이후])에 남는다."""
    _require_open(task)
    errors = _Errors()
    due = _due(errors, timezone_of(session), body.due_date, body.due_at)
    errors.raise_if_any()
    assert due is not None  # noqa: S101 - 위에서 오류로 거부
    task.due_at, task.due_date_only = due
    session.flush()
    record_audit(session, "task.change_due", task)
    return task


def load_for_reassign(
    session: Session, authorization: iam.Authorization, task_id: UUID, new_owner: UUID
) -> Task:
    """재배정 대상: 범위 확인(404) → 새 담당자 `company_membership FOR SHARE`(비활성 409) → `task FOR UPDATE`."""
    find_task(session, task_id, authorization, "task.reassign")
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=new_owner)
    return load_for_command(session, authorization, task_id, "task.reassign")


def reassign(session: Session, task: Task, new_owner: UUID) -> Task:
    """열린 Task만 재배정한다. 같은 담당자면 변경 없음."""
    _require_open(task)
    if task.owner_user_id != new_owner:
        task.owner_user_id = new_owner
        session.flush()
        record_audit(session, "task.reassign", task)
    return task
