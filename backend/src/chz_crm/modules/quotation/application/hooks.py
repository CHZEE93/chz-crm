"""quotation이 구현하는 상류 동기 훅 (rules §4). composition root가 `provider="quotation"`으로 등록한다.

| 훅 | 판단 |
|---|---|
| `customer.AccountRelatedCounter` | 고객 `relatedCounts.quotations` = `/quotations?accountId=`의 `total` |
| `sales.OpportunityRelatedCounter` | 기회 `relatedCounts.quotations` = `/quotations?opportunityId=`의 `total` |
| `sales.RelatedActionProvider` | 영업기회 단건 `availableActions`의 `create-quotation`(Lead에는 없음) |
| `iam.BaseCurrencyChangeGuard` | 견적이 하나라도 있으면 기준 통화 변경 거부(개정 금액 자릿수가 기준 통화에 묶임) |
| `customer.AccountArchiveGuard` (C-09, 필수) | 유효한 미결 견적(최신 개정, 만료 전)이 있으면 보관 거부 |
| `sales.OpportunityLoseHook` (C-09, 필수) | Lost 전: 미결 차단·DRAFT 자동 철회·철회·만료 기록 |
| `sales.OpportunityOwnerChangedHook` (C-09, 필수) | 기회 이관 시 견적 소유자 동기화 |

건수는 조회자 범위를 적용한다(범위 밖은 세지 않는다). `related`도 조회 범위 안의 견적만 넣는다.

`iam.CodeUsageGuard`는 등록하지 않는다 — 견적은 공통 코드값(`code_value`)을 참조하지 않는다(단위·세율은 행의 스냅샷
값이고 FK가 없다). 건수·가드는 읽기만 한다(T-1). Lost·이관 훅은 호출자의 `opportunity FOR UPDATE` 다음에
`quotation FOR UPDATE`(→ `quotation_revision FOR UPDATE`)를 잡는다(rules §3.1 순서).
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application import transition_rules, transitions
from chz_crm.modules.quotation.application.access import QUOTATION_SCOPE, row_level
from chz_crm.modules.quotation.application.quotations import (
    count_visible,
    find_revision,
    lineage_of_opportunity,
)
from chz_crm.modules.quotation.infrastructure.models import (
    APPROVED,
    DRAFT,
    EXPIRING_STATUSES,
    PENDING_APPROVAL,
    SENT,
    Quotation,
    QuotationRevision,
)
from chz_crm.modules.sales import public as sales
from chz_crm.shared.api_model import AvailableAction
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.hooks import HookRejection
from chz_crm.shared.locking import LockMode, lock_row
from chz_crm.shared.tenancy import scope_of

CREATE_QUOTATION = "create-quotation"
#: 영업기회 단건의 고객 수락 바로가기(api §3.1 — 이름은 문서 그대로)
ACCEPT_LATEST = "acceptLatestQuotation"


def _now(session: Session) -> datetime:
    scope = scope_of(session)
    if scope is None:  # pragma: no cover - Unit of Work 세션에서만 부른다
        raise RuntimeError("Unit of Work 세션이 아니다")
    return scope.now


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
        lineage = lineage_of_opportunity(session, opportunity_id)
        if reason is None and lineage is not None:
            reason = "SECOND_QUOTATION_LINEAGE"
        actions = [
            AvailableAction(action=CREATE_QUOTATION, enabled=reason is None, reason_code=reason)
        ]
        accept = self._accept_latest(session, lineage, opportunity_status, authorization)
        if accept is not None:
            actions.append(accept)
        return actions

    @staticmethod
    def _accept_latest(
        session: Session,
        lineage: Quotation | None,
        opportunity_status: str,
        authorization: iam.Authorization,
    ) -> AvailableAction | None:
        """고객 수락 바로가기(api §3.1, DE 화면 규칙 1): 계보가 있고 수락 권한이 있을 때만 항목. 판정은 견적 개정의
        `accept`와 같은 함수 — 최신·유효한 SENT일 때만 enabled. 대상은 그 기회의 유일 계보의 최신 개정."""
        if lineage is None or not row_level(
            authorization, "quotation.accept", lineage.owner_user_id
        ):
            return None
        latest = find_revision(session, lineage.id, lineage.latest_revision_no)
        facts = transitions.facts_of(
            lineage,
            latest,
            opportunity_open=opportunity_status == "OPEN",
            stage_allows_send=True,
            actor=authorization.user_id,
            now=_now(session),
        )
        reason = transition_rules.block_reason(transition_rules.ACCEPT, facts)
        return AvailableAction(action=ACCEPT_LATEST, enabled=reason is None, reason_code=reason)


#: 계보의 최신 개정이 이 저장 상태이고 만료 전(`now < latest_expires_at`)이면 "유효한 미결 견적"(DE 인수 기준 A·D).
#: 유효일이 지난 DRAFT는 미결이 아니다(dm §3.3 "DRAFT와 만료").
OPEN_WORK_STATUSES = (DRAFT, PENDING_APPROVAL, APPROVED, SENT)


def _related(quotation: Quotation) -> dict[str, str]:
    return {
        "type": "quotation",
        "id": str(quotation.id),
        "label": f"{quotation.quote_number} v{quotation.latest_revision_no}",
    }


def _visible_ids(
    session: Session, authorization: iam.Authorization, ids: Sequence[UUID]
) -> set[UUID]:
    if not ids or not authorization.has("quotation.read"):
        return set()
    scope = QUOTATION_SCOPE.resolve(authorization)
    return set(session.scalars(select(Quotation.id).where(scope.condition, Quotation.id.in_(ids))))


class QuotationArchiveGuard:
    """`customer.AccountArchiveGuard`(필수 구현 모듈 `quotation`): 그 고객에 유효한 미결 견적이 있으면 보관 거부.

    보관 트랜잭션의 `account FOR UPDATE` 아래에서 실행된다. 견적 생성은 `account FOR SHARE`를 잡으므로 직렬화된다
    (rules §3.2). 판정은 계보 파생 값(`latest_status`·`latest_expires_at`, 최신 개정과 같은 트랜잭션에서 갱신)으로 한다.
    """

    def check(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> HookRejection | None:
        now = _now(session)
        rows = session.scalars(
            select(Quotation)
            .where(
                Quotation.account_id == account_id,
                Quotation.latest_status.in_(OPEN_WORK_STATUSES),
                Quotation.latest_expires_at > now,
            )
            .order_by(Quotation.quote_number, Quotation.id)
        ).all()
        if not rows:
            return None
        visible = _visible_ids(session, authorization, [q.id for q in rows])
        return HookRejection(
            code="ACCOUNT_HAS_OPEN_WORK",
            message="진행 중인 견적이 있어 보관할 수 없습니다.",
            related=tuple(_related(q) for q in rows if q.id in visible),
        )


class QuotationLoseHook:
    """`sales.OpportunityLoseHook`: Lost 직전(같은 트랜잭션) 견적 정리 (DE A-4·A-7·규칙 2, rules §3.2·§4).

    잠금: 호출자의 `opportunity FOR UPDATE` 다음에 `quotation FOR UPDATE` → `quotation_revision FOR UPDATE`.
    최신 개정이 — 유효한 DRAFT: 자동 철회(사유 "기회 Lost"). 유효일 지난 DRAFT: 그대로. 만료본: 만료 기록 후 진행.
    유효한 PENDING_APPROVAL·APPROVED·SENT: `withdraw_reason`이 있으면 철회(권한 `quotation.withdraw`, 없으면 403),
    없으면 `OPEN_QUOTATION_EXISTS`. 종결 상태: 할 일 없음.
    """

    def before_lose(
        self,
        session: Session,
        *,
        opportunity_id: UUID,
        authorization: iam.Authorization,
        withdraw_reason: str | None,
    ) -> HookRejection | None:
        found = lineage_of_opportunity(session, opportunity_id)
        if found is None:
            return None
        quotation = lock_row(session, Quotation, found.id, LockMode.UPDATE)
        if quotation is None:  # pragma: no cover - 같은 트랜잭션에서 방금 읽었다
            return None
        latest = find_revision(session, quotation.id, quotation.latest_revision_no)
        revision = lock_row(session, QuotationRevision, latest.id, LockMode.UPDATE) or latest
        now = _now(session)
        if revision.status == DRAFT:
            if now < revision.expires_at:
                transitions.withdraw(
                    session,
                    quotation,
                    revision,
                    transitions.LOST_WITHDRAW_REASON,
                    extra={"opportunityLost": True, "opportunityId": str(opportunity_id)},
                )
            return None
        if revision.status not in EXPIRING_STATUSES:
            return None
        if now >= revision.expires_at:
            transitions.record_expiry(session, quotation, revision)
            return None
        if withdraw_reason is None:
            visible = _visible_ids(session, authorization, [quotation.id])
            return HookRejection(
                code="OPEN_QUOTATION_EXISTS",
                message="진행 중인 견적이 있습니다.",
                related=(_related(quotation),) if quotation.id in visible else (),
            )
        if not row_level(authorization, "quotation.withdraw", quotation.owner_user_id):
            raise iam.forbidden()
        transitions.withdraw(
            session,
            quotation,
            revision,
            withdraw_reason,
            extra={"opportunityLost": True, "opportunityId": str(opportunity_id)},
        )
        return None


class QuotationOwnerSync:
    """`sales.OpportunityOwnerChangedHook`: 견적 소유자 = 기회 소유자(이관 트랜잭션 안, `quotation FOR UPDATE`).

    과거 승인자·작성자·제출자는 바꾸지 않는다(DE 화면 규칙 6)."""

    def owner_changed(self, session: Session, *, opportunity_id: UUID, owner_user_id: UUID) -> None:
        found = lineage_of_opportunity(session, opportunity_id)
        if found is None:
            return
        quotation = lock_row(session, Quotation, found.id, LockMode.UPDATE)
        if quotation is None or quotation.owner_user_id == owner_user_id:
            return
        quotation.owner_user_id = owner_user_id
        record_audit(
            session,
            "quotation.owner_sync",
            quotation,
            context=AuditContext(extra={"opportunityId": str(opportunity_id)}),
        )
        session.flush()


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
