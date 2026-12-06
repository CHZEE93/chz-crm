"""activity 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1). 구현은 application에 있고 호출 시점에 가져온다.

V4 활동·Task (C-05): 활동은 Customer·Sales에 의존한다(반대 방향 금지). 상류의 탭 건수는 상류 모듈이 선언한 선택 훅에
Activity가 구현을 등록해 채운다 — composition root가 `provider="activity"`로 등록한다.

| 진입점 | 상류 훅 | 용도 |
|---|---|---|
| `account_related_counter()` | `customer.ACCOUNT_RELATED_COUNTER` | 고객 `relatedCounts.activities`·`openTasks` |
| `contact_related_counter()` | `customer.CONTACT_RELATED_COUNTER` | 담당자 `relatedCounts.activities` |
| `lead_related_counter()` | `sales.LEAD_RELATED_COUNTER` | Lead `relatedCounts.activities`·`openTasks` |
| `opportunity_related_counter()` | `sales.OPPORTUNITY_RELATED_COUNTER` | 기회 `relatedCounts.activities`·`openTasks` |
| `customer_related_actions()` | `customer.RELATED_ACTION_PROVIDER` | 고객·담당자 `availableActions` 행위 |
| `sales_related_actions()` | `sales.RELATED_ACTION_PROVIDER` | Lead·기회 `availableActions` 행위 |

활동 유형(`CALL|EMAIL|VISIT|MEETING|NOTE`)은 고정 열거라 코드셋이 아니다 — F-08 코드 사용 훅(`CODE_USAGE_GUARD`)에
등록할 것이 없다.
"""

from __future__ import annotations

from chz_crm.modules.customer import public as customer
from chz_crm.modules.customer.public import AccountRelatedCounter, ContactRelatedCounter
from chz_crm.modules.sales import public as sales
from chz_crm.modules.sales.public import LeadRelatedCounter, OpportunityRelatedCounter


def account_related_counter() -> AccountRelatedCounter:
    """`customer.ACCOUNT_RELATED_COUNTER` 구현(활동·열린 Task 건수)."""
    from chz_crm.modules.activity.application.hooks import AccountCounter

    return AccountCounter()


def contact_related_counter() -> ContactRelatedCounter:
    """`customer.CONTACT_RELATED_COUNTER` 구현(활동 건수)."""
    from chz_crm.modules.activity.application.hooks import ContactCounter

    return ContactCounter()


def lead_related_counter() -> LeadRelatedCounter:
    """`sales.LEAD_RELATED_COUNTER` 구현(활동·열린 Task 건수)."""
    from chz_crm.modules.activity.application.hooks import LeadCounter

    return LeadCounter()


def opportunity_related_counter() -> OpportunityRelatedCounter:
    """`sales.OPPORTUNITY_RELATED_COUNTER` 구현(활동·열린 Task 건수)."""
    from chz_crm.modules.activity.application.hooks import OpportunityCounter

    return OpportunityCounter()


def customer_related_actions() -> customer.RelatedActionProvider:
    """`customer.RELATED_ACTION_PROVIDER` 구현(고객 `log-activity`·`add-task`, 담당자 `log-activity`)."""
    from chz_crm.modules.activity.application.hooks import RelatedActions

    return RelatedActions()


def sales_related_actions() -> sales.RelatedActionProvider:
    """`sales.RELATED_ACTION_PROVIDER` 구현(Lead·영업기회 `log-activity`·`add-task`)."""
    from chz_crm.modules.activity.application.hooks import RelatedActions

    return RelatedActions()


__all__ = [
    "account_related_counter",
    "contact_related_counter",
    "customer_related_actions",
    "lead_related_counter",
    "opportunity_related_counter",
    "sales_related_actions",
]
