"""activity가 구현하는 상류 동기 훅 (rules §4). composition root가 `provider="activity"`로 등록한다.

| 훅 | 판단 |
|---|---|
| `customer.AccountRelatedCounter` | 고객 단건 `relatedCounts.activities`·`openTasks` |
| `customer.ContactRelatedCounter` | 담당자 단건 `relatedCounts.activities` |
| `sales.LeadRelatedCounter` | Lead 단건 `relatedCounts.activities`·`openTasks` |
| `sales.OpportunityRelatedCounter` | 영업기회 단건 `relatedCounts.activities`·`openTasks` |
| `customer.RelatedActionProvider` | 고객·담당자(활동만) 단건 `availableActions`의 `log-activity`·`add-task` |
| `sales.RelatedActionProvider` | Lead·영업기회 단건 `availableActions`의 `log-activity`·`add-task` |

건수는 **조회자 범위를 적용**해 세고(범위 밖은 세지 않는다), 같은 조회자가 관련 패널 표준 필터로 목록을 불렀을 때의
건수와
같다(api §5). 읽기 권한이 없으면 그 키는 `None`. 읽기만 하고 잠금·갱신은 없다(파생 값을 저장하지 않는다 — T-1).
"""

from __future__ import annotations

from collections.abc import Mapping
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.activity.application import activities, tasks
from chz_crm.modules.activity.application.access import row_level
from chz_crm.modules.activity.application.links import lead_closed, opportunity_closed
from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.shared.api_model import AvailableAction

LOG_ACTIVITY = "log-activity"
ADD_TASK = "add-task"
ACCOUNT_ARCHIVED = "ACCOUNT_ARCHIVED"
TASK_TARGET_CLOSED = "TASK_TARGET_CLOSED"
CONTACT_NOT_IN_ACCOUNT = "CONTACT_NOT_IN_ACCOUNT"


def _pair(
    authorization: iam.Authorization,
    *,
    activity_reason: str | None,
    task_reason: str | None,
    task: bool = True,
) -> list[AvailableAction]:
    """권한이 없는 행위는 뺀다. 권한 판단은 실제 생성과 같다(담당자 기본값 = 본인 → FULL 권한 하나면 충분)."""
    out: list[AvailableAction] = []
    if row_level(authorization, "activity.create", authorization.user_id):
        out.append(
            AvailableAction(
                action=LOG_ACTIVITY, enabled=activity_reason is None, reason_code=activity_reason
            )
        )
    if task and row_level(authorization, "task.create", authorization.user_id):
        out.append(
            AvailableAction(action=ADD_TASK, enabled=task_reason is None, reason_code=task_reason)
        )
    return out


def _archived(account_status: str) -> str | None:
    """`lock_links`의 첫 거부(보관 고객, 잠금 단계). 활동·Task 모두 같다."""
    return ACCOUNT_ARCHIVED if account_status == "ARCHIVED" else None


class RelatedActions:
    """`customer.RelatedActionProvider`·`sales.RelatedActionProvider` 구현 — `availableActions`의 `log-activity`·
    `add-task`. 판정은 `lock_links`와 같은 순서·같은 규칙 함수다: 보관 고객 → 담당자 상태 → 종결 대상(새 Task만)."""

    def account_actions(
        self,
        session: Session,
        *,
        account_id: UUID,
        account_status: str,
        authorization: iam.Authorization,
    ) -> list[AvailableAction]:
        reason = _archived(account_status)
        return _pair(authorization, activity_reason=reason, task_reason=reason)

    def contact_actions(
        self,
        session: Session,
        *,
        contact_id: UUID,
        contact_status: str,
        account_status: str,
        authorization: iam.Authorization,
    ) -> list[AvailableAction]:
        # 담당자에는 Task를 직접 연결하지 않는다(`POST /tasks`에 contactId가 없다) — 활동만.
        reason = _archived(account_status) or (
            CONTACT_NOT_IN_ACCOUNT if contact_status != "ACTIVE" else None
        )
        return _pair(authorization, activity_reason=reason, task_reason=None, task=False)

    def lead_actions(
        self,
        session: Session,
        *,
        lead_id: UUID,
        lead_status: str,
        authorization: iam.Authorization,
    ) -> list[AvailableAction]:
        # Lead 연결만으로는 고객이 채워지지 않는다 → 고객 보관은 영향이 없다.
        return _pair(
            authorization,
            activity_reason=None,
            task_reason=TASK_TARGET_CLOSED if lead_closed(lead_status) else None,
        )

    def opportunity_actions(
        self,
        session: Session,
        *,
        opportunity_id: UUID,
        account_id: UUID,
        opportunity_status: str,
        authorization: iam.Authorization,
    ) -> list[AvailableAction]:
        # 기회에 연결하면 그 기회의 고객이 채워지고 잠긴다(plan_links) — 범위 밖이면 실제 요청은 404라 행위를 빼다.
        account = customer.readable_account(session, authorization, account_id)
        if account is None:
            return []
        archived = _archived(account.status)
        return _pair(
            authorization,
            activity_reason=archived,
            task_reason=archived
            or (TASK_TARGET_CLOSED if opportunity_closed(opportunity_status) else None),
        )


class AccountCounter:
    def counts(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]:
        return {
            "activities": activities.count_visible(session, authorization, account_id=account_id),
            "open_tasks": tasks.count_open(session, authorization, account_id=account_id),
        }


class ContactCounter:
    def counts(
        self, session: Session, *, contact_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]:
        return {
            "activities": activities.count_visible(session, authorization, contact_id=contact_id)
        }


class LeadCounter:
    def counts(
        self, session: Session, *, lead_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]:
        return {
            "activities": activities.count_visible(session, authorization, lead_id=lead_id),
            "open_tasks": tasks.count_open(session, authorization, lead_id=lead_id),
        }


class OpportunityCounter:
    def counts(
        self, session: Session, *, opportunity_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]:
        return {
            "activities": activities.count_visible(
                session, authorization, opportunity_id=opportunity_id
            ),
            "open_tasks": tasks.count_open(session, authorization, opportunity_id=opportunity_id),
        }
