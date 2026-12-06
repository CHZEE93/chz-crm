"""activity가 구현하는 상류 동기 훅 (rules §4). composition root가 `provider="activity"`로 등록한다.

| 훅 | 판단 |
|---|---|
| `customer.AccountRelatedCounter` | 고객 단건 `relatedCounts.activities`·`openTasks` |
| `customer.ContactRelatedCounter` | 담당자 단건 `relatedCounts.activities` |
| `sales.LeadRelatedCounter` | Lead 단건 `relatedCounts.activities`·`openTasks` |
| `sales.OpportunityRelatedCounter` | 영업기회 단건 `relatedCounts.activities`·`openTasks` |

건수는 **조회자 범위를 적용**해 세고(범위 밖은 세지 않는다), 같은 조회자가 관련 패널 표준 필터로 목록을 불렀을 때의
건수와
같다(api §5). 읽기 권한이 없으면 그 키는 `None`. 읽기만 하고 잠금·갱신은 없다(파생 값을 저장하지 않는다 — T-1).
"""

from __future__ import annotations

from collections.abc import Mapping
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.activity.application import activities, tasks
from chz_crm.modules.iam import public as iam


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
