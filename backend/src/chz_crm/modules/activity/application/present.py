"""응답 만들기: 참조 요약(작성자·담당자·고객·담당자·Lead·기회), 지연·구간 계산, availableActions (api §3.1·§5).

`availableActions`는 상태(종결 여부)와 권한 함수(`access.row_level`)에서 만든다 — 규칙이 한 곳. 목록 항목에는 넣지
않는다.
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.activity.application import tasks as task_service
from chz_crm.modules.activity.application.access import row_level
from chz_crm.modules.activity.application.dto import (
    ActivityDetail,
    ActivityItem,
    LinkedLeadRef,
    LinkedOpportunityRef,
    TaskDetail,
    TaskItem,
)
from chz_crm.modules.activity.domain.task_rules import (
    DueBounds,
    due_date_of,
    is_closed,
    is_overdue,
)
from chz_crm.modules.activity.infrastructure.models import TASK_OPEN, Activity, Task
from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales import public as sales
from chz_crm.shared.api_model import AvailableAction, UserRef

# ---------------------------------------------------------------- 참조 요약


class _Refs:
    def __init__(
        self,
        session: Session,
        company_id: UUID,
        *,
        users: Sequence[UUID],
        accounts: Sequence[UUID | None],
        contacts: Sequence[UUID | None] = (),
        leads: Sequence[UUID | None] = (),
        opportunities: Sequence[UUID | None] = (),
    ) -> None:
        self.users = iam.member_display_names(session, company_id=company_id, user_ids=list(users))
        self.accounts = customer.account_refs(session, [i for i in accounts if i is not None])
        self.contacts = customer.contact_refs(session, [i for i in contacts if i is not None])
        self.leads = sales.lead_links(session, [i for i in leads if i is not None])
        self.opportunities = sales.opportunity_links(
            session, [i for i in opportunities if i is not None]
        )

    def user(self, user_id: UUID) -> UserRef:
        return UserRef(id=user_id, name=self.users.get(user_id))

    def lead(self, lead_id: UUID | None) -> LinkedLeadRef | None:
        link = self.leads.get(lead_id) if lead_id is not None else None
        return LinkedLeadRef(id=link.id, company_name=link.company_name) if link else None

    def opportunity(self, opportunity_id: UUID | None) -> LinkedOpportunityRef | None:
        link = self.opportunities.get(opportunity_id) if opportunity_id is not None else None
        return (
            LinkedOpportunityRef(
                id=link.id, name=link.name, opportunity_number=link.opportunity_number
            )
            if link
            else None
        )


# ---------------------------------------------------------------- 활동


def _activity_fields(a: Activity, refs: _Refs, *, from_lead_of: UUID | None) -> dict[str, object]:
    return {
        "id": a.id,
        "activity_type": a.activity_type,
        "subject": a.subject,
        "body": a.body,
        "occurred_at": a.occurred_at,
        "duration_min": a.duration_min,
        "author": refs.user(a.owner_user_id),
        "account": refs.accounts.get(a.account_id) if a.account_id else None,
        "contact": refs.contacts.get(a.contact_id) if a.contact_id else None,
        "lead": refs.lead(a.lead_id),
        "opportunity": refs.opportunity(a.opportunity_id),
        # 기회 타임라인에서 그 기회에 직접 연결되지 않은 활동 = 원본 Lead의 활동
        "from_lead": from_lead_of is not None and a.opportunity_id != from_lead_of,
        "created_at": a.created_at,
        "updated_at": a.updated_at,
        "version": a.version,
    }


def _activity_refs(session: Session, rows: Sequence[Activity]) -> _Refs:
    company_id = rows[0].company_id if rows else iam_company(session)
    return _Refs(
        session,
        company_id,
        users=[a.owner_user_id for a in rows],
        accounts=[a.account_id for a in rows],
        contacts=[a.contact_id for a in rows],
        leads=[a.lead_id for a in rows],
        opportunities=[a.opportunity_id for a in rows],
    )


def iam_company(session: Session) -> UUID:
    from chz_crm.shared.tenancy import require_tenant

    return require_tenant(session).company_id


def activity_items(
    session: Session, rows: Sequence[Activity], *, opportunity_id: str | None = None
) -> list[ActivityItem]:
    """타임라인 항목. `opportunity_id`(요청의 `?opportunityId=`)가 있으면 원본 Lead의 활동에 `fromLead`가 붙는다."""
    if not rows:
        return []
    refs = _activity_refs(session, rows)
    focus = UUID(opportunity_id) if opportunity_id is not None else None
    return [ActivityItem(**_activity_fields(a, refs, from_lead_of=focus)) for a in rows]


def activity_actions(authorization: iam.Authorization, activity: Activity) -> list[AvailableAction]:
    actions: list[AvailableAction] = []
    if row_level(authorization, "activity.update", activity.owner_user_id):
        actions.append(AvailableAction(action="update", enabled=True, reason_code=None))
    return actions


def activity_detail(
    session: Session, authorization: iam.Authorization, activity: Activity
) -> ActivityDetail:
    refs = _activity_refs(session, [activity])
    return ActivityDetail(
        **_activity_fields(activity, refs, from_lead_of=None),
        available_actions=activity_actions(authorization, activity),
    )


# ---------------------------------------------------------------- Task


def _task_fields(t: Task, refs: _Refs, bounds: DueBounds) -> dict[str, object]:
    overdue = is_overdue(t.status, t.due_at, bounds.now)
    return {
        "id": t.id,
        "title": t.title,
        "description": t.description,
        "due_at": t.due_at,
        "due_date_only": t.due_date_only,
        "due_date": due_date_of(t.due_at, bounds.tz) if t.due_date_only else None,
        "status": t.status,
        "is_overdue": overdue,
        "due_bucket": bounds.bucket(t.due_at).value if t.status == TASK_OPEN else None,
        "completed_at": t.completed_at,
        "cancel_reason": t.cancel_reason,
        "owner": refs.user(t.owner_user_id),
        "account": refs.accounts.get(t.account_id) if t.account_id else None,
        "lead": refs.lead(t.lead_id),
        "opportunity": refs.opportunity(t.opportunity_id),
        "reopened_from_task_id": t.reopened_from_task_id,
        "created_at": t.created_at,
        "updated_at": t.updated_at,
        "version": t.version,
    }


def _task_refs(session: Session, rows: Sequence[Task]) -> _Refs:
    company_id = rows[0].company_id if rows else iam_company(session)
    return _Refs(
        session,
        company_id,
        users=[t.owner_user_id for t in rows],
        accounts=[t.account_id for t in rows],
        leads=[t.lead_id for t in rows],
        opportunities=[t.opportunity_id for t in rows],
    )


def task_items(session: Session, rows: Sequence[Task], bounds: DueBounds) -> list[TaskItem]:
    if not rows:
        return []
    refs = _task_refs(session, rows)
    return [TaskItem(**_task_fields(t, refs, bounds)) for t in rows]


def task_actions(authorization: iam.Authorization, task: Task) -> list[AvailableAction]:
    owner = task.owner_user_id
    blocked = "TASK_CLOSED" if is_closed(task.status) else None
    actions: list[AvailableAction] = []
    for action, permission in (
        ("update", "task.update"),
        ("complete", "task.complete"),
        ("cancel", "task.cancel"),
        ("change-due", "task.change_due"),
        ("reassign", "task.reassign"),
    ):
        if row_level(authorization, permission, owner):
            actions.append(
                AvailableAction(action=action, enabled=blocked is None, reason_code=blocked)
            )
    return actions


def task_detail(
    session: Session,
    authorization: iam.Authorization,
    task: Task,
    bounds: DueBounds | None = None,
) -> TaskDetail:
    bounds = bounds or task_service.bounds_of(session)
    refs = _task_refs(session, [task])
    return TaskDetail(
        **_task_fields(task, refs, bounds),
        available_actions=task_actions(authorization, task),
    )
