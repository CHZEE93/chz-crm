"""quotation이 구현하는 상류 동기 훅 (rules §4). composition root가 `provider="quotation"`으로 등록한다.

| 훅 | 판단 |
|---|---|
| `customer.AccountRelatedCounter` | 고객 `relatedCounts.quotations` = `/quotations?accountId=`의 `total` |
| `sales.OpportunityRelatedCounter` | 기회 `relatedCounts.quotations` = `/quotations?opportunityId=`의 `total` |
| `sales.RelatedActionProvider` | 영업기회 단건 `availableActions`의 `create-quotation`(Lead에는 없음) |
| `iam.BaseCurrencyChangeGuard` | 견적이 하나라도 있으면 기준 통화 변경 거부(개정 금액 자릿수가 기준 통화에 묶임) |

건수는 조회자 범위를 적용한다(범위 밖은 세지 않는다).

`iam.CodeUsageGuard`는 등록하지 않는다 — 견적은 공통 코드값(`code_value`)을 참조하지 않는다(단위·세율은 행의 스냅샷
값이고 FK가 없다). 읽기만 하고 잠금·갱신은 없다(T-1). 다음 단위(C-09·C-10)의 `OpportunityLoseHook`·
`OpportunityOwnerChangedHook`·`AccountArchiveGuard` 구현은 여기 없다.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application.access import row_level
from chz_crm.modules.quotation.application.quotations import count_visible, lineage_of_opportunity
from chz_crm.modules.quotation.infrastructure.models import Quotation
from chz_crm.modules.sales import public as sales
from chz_crm.shared.api_model import AvailableAction
from chz_crm.shared.hooks import HookRejection

CREATE_QUOTATION = "create-quotation"


class AccountCounter:
    def counts(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]:
        return {"quotations": count_visible(session, authorization, account_id=account_id)}


class OpportunityCounter:
    def counts(
        self, session: Session, *, opportunity_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]:
        return {"quotations": count_visible(session, authorization, opportunity_id=opportunity_id)}


class RelatedActions:
    """영업기회 단건의 `create-quotation`. 판정은 생성 명령과 같은 순서: 권한(기회 소유자 기준
    `quotation.create`) → 보관 고객(`ACCOUNT_ARCHIVED`) → 종결 기회(`INVALID_STATE_TRANSITION`) →
    이미 계보 있음(`SECOND_QUOTATION_LINEAGE`)."""

    def lead_actions(
        self, session: Session, *, lead_id: UUID, lead_status: str, authorization: iam.Authorization
    ) -> Sequence[AvailableAction]:
        return []

    def opportunity_actions(
        self,
        session: Session,
        *,
        opportunity_id: UUID,
        account_id: UUID,
        opportunity_status: str,
        authorization: iam.Authorization,
    ) -> Sequence[AvailableAction]:
        # 견적 소유자 = 기회 소유자(생성 명령도 기회 소유자로 권한 범위를 본다)
        link = sales.opportunity_links(session, [opportunity_id]).get(opportunity_id)
        if link is None or not row_level(authorization, "quotation.create", link.owner_user_id):
            return []
        account = customer.readable_account(session, authorization, account_id)
        reason: str | None = None
        if account is not None and account.status == "ARCHIVED":
            reason = "ACCOUNT_ARCHIVED"
        elif opportunity_status != "OPEN":
            reason = "INVALID_STATE_TRANSITION"
        elif lineage_of_opportunity(session, opportunity_id) is not None:
            reason = "SECOND_QUOTATION_LINEAGE"
        return [
            AvailableAction(action=CREATE_QUOTATION, enabled=reason is None, reason_code=reason)
        ]


class QuotationBaseCurrencyGuard:
    """견적이 있으면 기준 통화를 바꿀 수 없다(개정 `currency`·금액 자릿수가 기준 통화를 복사해 저장돼 있다)."""

    def check(self, session: Session, *, company_id: UUID) -> HookRejection | None:
        used = session.scalar(
            select(Quotation.id).where(Quotation.company_id == company_id).limit(1)
        )
        if used is None:
            return None
        return HookRejection(
            code=iam.BASE_CURRENCY_LOCKED,
            message="견적이 있어 기준 통화를 바꿀 수 없습니다.",
        )
