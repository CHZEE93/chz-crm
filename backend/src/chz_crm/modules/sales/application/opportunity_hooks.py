"""sales가 구현하는 상류 동기 훅 (rules §4). composition root가 `provider="sales"`로 등록한다.

| 훅 | 판단 |
|---|---|
| `customer.AccountArchiveGuard` (필수) | 그 고객에 열린(OPEN) 기회가 있으면 보관 거부 `ACCOUNT_HAS_OPEN_WORK` |
| `iam.CodeUsageGuard` | 손실 사유(`LOSS_REASON`) 코드값이 기회·전이 이력에 쓰였으면 삭제 거부(비활성화만) |
| `iam.BaseCurrencyChangeGuard` | 금액(예상 공급가액·수락 공급가액)이 있는 기회가 있으면 기준 통화 변경 거부 |

모두 호출한 쪽의 세션(같은 트랜잭션)만 쓰고 잠금을 새로 잡지 않는다. 보관 가드는 보관 트랜잭션이 잡은
`account FOR UPDATE` 아래에서 실행되고, 기회 생성·재개는 `account FOR SHARE`를 잡으므로 두 쪽이 직렬화된다
(rules §3.2 "열린 기회·미결 견적이 있으면 보관 거부").
"""

from __future__ import annotations

from collections.abc import Mapping
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application.opportunities import (
    count_visible,
    open_opportunities_of_account,
)
from chz_crm.modules.sales.application.opportunity_access import OPPORTUNITY_SCOPE
from chz_crm.modules.sales.infrastructure.opportunity_models import (
    LOSS_REASON_CODE_SET,
    OPEN,
    Opportunity,
    OpportunityStageHistory,
)
from chz_crm.shared.hooks import HookRejection

ACCOUNT_HAS_OPEN_WORK = "ACCOUNT_HAS_OPEN_WORK"


class OpportunityArchiveGuard:
    """열린 기회가 있으면 보관 거부. `related`에는 조회자가 볼 수 있는 기회만 넣는다(api §6 `related`)."""

    def check(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> HookRejection | None:
        open_rows = open_opportunities_of_account(session, account_id)
        if not open_rows:
            return None
        visible: set[UUID] = set()
        if authorization.has("opportunity.read"):
            scope = OPPORTUNITY_SCOPE.resolve(authorization)
            visible = set(
                session.scalars(
                    select(Opportunity.id).where(
                        scope.condition, Opportunity.id.in_([o.id for o in open_rows])
                    )
                )
            )
        return HookRejection(
            code=ACCOUNT_HAS_OPEN_WORK,
            message="열린 영업기회가 있어 보관할 수 없습니다.",
            related=tuple(
                {
                    "type": "opportunity",
                    "id": str(o.id),
                    "label": f"{o.opportunity_number} {o.name}",
                }
                for o in open_rows
                if o.id in visible
            ),
        )


class LossReasonCodeUsageGuard:
    """손실 사유 코드값이 기회(현재 Lost 사유) 또는 전이 이력(재개된 과거 Lost 포함)에 쓰였으면 사용 중."""

    def check(
        self, session: Session, *, code_set_code: str, code_value_id: UUID
    ) -> HookRejection | None:
        if code_set_code != LOSS_REASON_CODE_SET:
            return None
        used = session.scalar(
            select(Opportunity.id).where(Opportunity.loss_reason_code == code_value_id).limit(1)
        ) or session.scalar(
            select(OpportunityStageHistory.id)
            .where(OpportunityStageHistory.loss_reason_code == code_value_id)
            .limit(1)
        )
        if used is None:
            return None
        return HookRejection(
            code=iam.CODE_IN_USE,
            message="영업기회 실패 사유로 사용 중인 코드는 비활성화만 할 수 있습니다.",
        )


class OpportunityBaseCurrencyGuard:
    """금액이 기록된 기회가 있으면 기준 통화를 바꿀 수 없다(금액의 통화 자릿수가 기준 통화에 묶여 있다)."""

    def check(self, session: Session, *, company_id: UUID) -> HookRejection | None:
        used = session.scalar(
            select(Opportunity.id)
            .where(
                Opportunity.company_id == company_id,
                or_(Opportunity.expected_amount.isnot(None), Opportunity.won_amount.isnot(None)),
            )
            .limit(1)
        )
        if used is None:
            return None
        return HookRejection(
            code=iam.BASE_CURRENCY_LOCKED,
            message="금액이 기록된 영업기회가 있어 기준 통화를 바꿀 수 없습니다.",
        )


class OpportunityAccountCounter:
    """고객 단건 `relatedCounts.openOpportunities` = `/opportunities?accountId={id}&status=OPEN`의 `total`."""

    def counts(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]:
        return {
            "open_opportunities": count_visible(
                session, authorization, account_id=account_id, status=OPEN
            )
        }
