"""sales 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1). 구현은 application에 있고 호출 시점에 가져온다.

F-08: 기본 파이프라인·단계 5개 시드(`seed_company_pipeline`)와 `/auth/me` 단계 목록 제공자(`stage_reference_provider`).

V3 영업기회 (C-04):

| 진입점 | 호출자 | 용도 |
|---|---|---|
| `create_opportunity(session, NewOpportunity(...), ...)` | Lead 전환(V2) | 전환 트랜잭션 안에서 기회 생성 |
| `mark_won(session, opportunity_id, ...)` | 견적 수락(V6) | OPEN → WON |
| `opportunity_refs` · `is_opportunity_visible` | 전환 결과·다른 모듈의 참조 요약 | 읽기 |
| `opportunity_archive_guard()` 등 | composition root | 상류 훅 구현(보관 가드·코드 사용·기준 통화) |

V6 견적 (C-09) — 견적이 구현하는 필수 훅(rules §4, 상류 sales는 quotation을 import하지 않는다):

| 훅 | 호출 시점 | 구현 |
|---|---|---|
| `OPPORTUNITY_LOSE_HOOK` | Lost(`opportunity FOR UPDATE` 뒤) | 미결 차단·DRAFT 자동 철회·철회·만료 기록 |
| `OPPORTUNITY_OWNER_CHANGED_HOOK` | 이관(`opportunity FOR UPDATE` 뒤) | 견적 소유자 동기화 |
| `stage_allows_quote_send(session, id)` | 발송 판정(`opportunity FOR SHARE` 뒤) | 단계의 `allows_quote_send` |
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy import Connection
from sqlalchemy.orm import Session

from chz_crm.modules.customer.public import AccountArchiveGuard, AccountRelatedCounter
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.public import CodeUsageGuard, CompanyReferenceProvider
from chz_crm.shared.api_model import AvailableAction, IntegrationSummary
from chz_crm.shared.hooks import HookPoint, HookRejection


def seed_company_pipeline(
    conn: Connection, *, company_id: UUID, actor_user_id: UUID, now: datetime
) -> None:
    """한 기업의 기본 파이프라인·단계 5개를 시드한다(멱등). 시드 경로 전용(`crm_owner` + 기업 컨텍스트)."""
    from chz_crm.modules.sales.application import pipeline_seed

    pipeline_seed.seed_company_pipeline(
        conn, company_id=company_id, actor_user_id=actor_user_id, now=now
    )


def pipeline_seed_summary(conn: Connection, *, company_id: UUID) -> dict[str, int]:
    """시드 명령 요약용: 그 기업의 파이프라인 단계 수(시드 경로 전용)."""
    from chz_crm.modules.sales.application import pipeline_seed

    return pipeline_seed.pipeline_seed_summary(conn, company_id=company_id)


def stage_reference_provider() -> CompanyReferenceProvider:
    """`/auth/me` 단계 목록 제공자. composition이 `sales`로 등록한다."""
    from chz_crm.modules.sales.application.stage_reference import StageReference

    return StageReference()


def code_usage_guard() -> CodeUsageGuard:
    """iam `CODE_USAGE_GUARD` 구현(sales 전체: Lead 유입 경로·부적격 사유 + 손실 사유). composition이 `sales`로
    등록한다 — 훅 자리 하나에 모듈당 구현은 하나다."""
    from chz_crm.modules.sales.application.lead_code_usage import (
        LeadCodeUsageGuard,
        SalesCodeUsageGuard,
    )

    return SalesCodeUsageGuard(LeadCodeUsageGuard(), loss_reason_code_usage_guard())


# ---------------------------------------------------------------- 영업기회 (V3)


@dataclass(frozen=True)
class NewOpportunity:
    """기회 생성 입력. 시작 단계는 기본 파이프라인의 첫 활성 진행 단계(OPEN)이고 호출자가 고르지 않는다."""

    account_id: UUID
    name: str
    #: 소유자. 호출자가 `iam.lock_assignable_member`로 먼저 잠근 활성 구성원
    owner_user_id: UUID
    #: 고객 담당자(그 고객의 ACTIVE 담당자만 — 아니면 409 `CONTACT_NOT_IN_ACCOUNT`)
    primary_contact_id: UUID | None = None
    #: 예상 공급가액(기업 기준 통화 자릿수 이하, 0 이상, 통화 단위 999,999,999,999 이하)
    expected_amount: Decimal | None = None
    expected_close_date: date | None = None
    #: Lead 전환이면 원본 Lead id(`opportunity.source_lead_id`)
    source_lead_id: UUID | None = None


@dataclass(frozen=True)
class OpportunityRef:
    id: UUID
    opportunity_number: str
    name: str
    account_id: UUID
    owner_user_id: UUID
    #: `OPEN` · `WON` · `LOST`
    status: str
    version: int


def _ref(obj: object) -> OpportunityRef:
    return OpportunityRef(
        id=obj.id,  # type: ignore[attr-defined]
        opportunity_number=obj.opportunity_number,  # type: ignore[attr-defined]
        name=obj.name,  # type: ignore[attr-defined]
        account_id=obj.account_id,  # type: ignore[attr-defined]
        owner_user_id=obj.owner_user_id,  # type: ignore[attr-defined]
        status=obj.status,  # type: ignore[attr-defined]
        version=obj.version,  # type: ignore[attr-defined]
    )


def create_opportunity(
    session: Session,
    data: NewOpportunity,
    *,
    allocate_number: Callable[[], str],
    field_prefix: str = "",
) -> OpportunityRef:
    """업무 트랜잭션 안에서 영업기회를 만든다(감사 `opportunity.create`, 전이 이력 없음).

    **호출 전제(호출자 책임)** — rules §3.1 잠금 순서 `company_membership → lead → account → opportunity`:
    1. 권한: `opportunity.create`와 소유자 지정 범위(OWN 범위면 본인만)를 호출자가 확인했다.
    2. 잠금: 소유자 `iam.lock_assignable_member`(membership FOR SHARE) → (Lead 전환이면 `lead FOR UPDATE`) →
       기존 고객 `customer.lock_linkable_account`(account FOR SHARE, 보관이면 409). 같은 트랜잭션에서 막 만든
       고객·담당자는 잠그지 않아도 된다.
    3. 번호: `allocate_number`는 결번 허용 사전 할당 —
       `lambda: iam.preallocate_number(database, tenant=..., doc_type=iam.DocType.OPPORTUNITY, now=...)`
       (보조 풀 독립 트랜잭션, rules §8). 검증을 통과한 뒤에만 부른다.
    검증(여기서): 기회명 필수·200자, 예상 공급가액, 고객 담당자. 입력 오류는 422 `VALIDATION_ERROR`이고
    `errors[].field`는 `field_prefix` + `name` | `expectedAmount.amount`(예: `field_prefix="opportunity."`).
    """
    from chz_crm.modules.sales.application import opportunities

    obj = opportunities.insert_opportunity(
        session,
        opportunities.OpportunityInput(
            account_id=data.account_id,
            name=data.name,
            owner_user_id=data.owner_user_id,
            primary_contact_id=data.primary_contact_id,
            expected_amount=data.expected_amount,
            expected_close_date=data.expected_close_date,
            source_lead_id=data.source_lead_id,
        ),
        allocate_number=allocate_number,
        field_prefix=field_prefix,
    )
    return _ref(obj)


def mark_won(
    session: Session,
    opportunity_id: UUID,
    *,
    won_quotation_revision_id: UUID,
    won_amount: Decimal,
) -> OpportunityRef:
    """견적 수락 트랜잭션 전용 OPEN → WON(`closed_at`·`closed_owner_user_id`·`won_amount`·이력 WIN·감사).

    잠금: `opportunity FOR UPDATE`(수락 트랜잭션의 첫 잠금, rules §3.2). 진행 중이 아니면 409
    `INVALID_STATE_TRANSITION`, 없음·다른 기업은 404. `won_amount`는 수락 개정의 순공급가액(기준 통화 자릿수).
    """
    from chz_crm.modules.sales.application import opportunities

    return _ref(
        opportunities.mark_won(
            session,
            opportunity_id,
            won_quotation_revision_id=won_quotation_revision_id,
            won_amount=won_amount,
        )
    )


def opportunity_refs(session: Session, ids: Sequence[UUID]) -> dict[UUID, OpportunityRef]:
    """기회 참조 요약(범위 검사 없음 — 호출자가 확인한다). 없는 id·다른 기업 id는 빠진다."""
    from sqlalchemy import select

    from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity

    wanted = sorted(set(ids))
    if not wanted:
        return {}
    rows = session.scalars(select(Opportunity).where(Opportunity.id.in_(wanted))).all()
    return {o.id: _ref(o) for o in rows}


def is_opportunity_visible(
    session: Session, authorization: iam.Authorization, opportunity_id: UUID
) -> bool:
    """조회자의 `opportunity.read` 범위 안인가(결과 링크를 보여 줄지 — 범위 밖은 존재를 드러내지 않는다)."""
    from chz_crm.modules.sales.application import opportunities

    return bool(opportunities.count_visible(session, authorization, id=opportunity_id))


def opportunity_archive_guard() -> AccountArchiveGuard:
    """`customer.ACCOUNT_ARCHIVE_GUARD` 구현(열린 기회). composition이 `sales`로 등록한다(필수 구현 모듈)."""
    from chz_crm.modules.sales.application.opportunity_hooks import OpportunityArchiveGuard

    return OpportunityArchiveGuard()


def loss_reason_code_usage_guard() -> iam.CodeUsageGuard:
    """iam `CODE_USAGE_GUARD` 구현(손실 사유 `LOSS_REASON`)."""
    from chz_crm.modules.sales.application.opportunity_hooks import LossReasonCodeUsageGuard

    return LossReasonCodeUsageGuard()


def account_related_counter() -> AccountRelatedCounter:
    """`customer.ACCOUNT_RELATED_COUNTER` 구현(고객 단건 `relatedCounts.openOpportunities`)."""
    from chz_crm.modules.sales.application.opportunity_hooks import OpportunityAccountCounter

    return OpportunityAccountCounter()


def base_currency_change_guard() -> iam.BaseCurrencyChangeGuard:
    """iam `BASE_CURRENCY_CHANGE_GUARD` 구현(금액이 있는 기회)."""
    from chz_crm.modules.sales.application.opportunity_hooks import OpportunityBaseCurrencyGuard

    return OpportunityBaseCurrencyGuard()


# ---------------------------------------------------------------- 활동·Task (V4)


@runtime_checkable
class LeadRelatedCounter(Protocol):
    """Lead 단건 `relatedCounts`의 하류 리소스 건수(api §5). 키는 `activities`·`open_tasks`. 조회자 범위를 적용한 건수 —
    `/activities?leadId=`·`/tasks?leadId=&status=OPEN`의 `total`과 같다. 읽기 권한이 없으면 `None`."""

    def counts(
        self, session: Session, *, lead_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]: ...


@runtime_checkable
class OpportunityRelatedCounter(Protocol):
    """영업기회 단건 `relatedCounts`의 하류 리소스 건수. 키는 `activities`·`open_tasks`·`quotations`(V6)."""

    def counts(
        self, session: Session, *, opportunity_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]: ...


#: 선택 훅(V4): 활동·Task 모듈이 자기 건수를 등록한다. 등록이 없는 키는 `null`.
LEAD_RELATED_COUNTER: HookPoint[LeadRelatedCounter] = HookPoint(
    "sales.LeadRelatedCounter", LeadRelatedCounter
)
OPPORTUNITY_RELATED_COUNTER: HookPoint[OpportunityRelatedCounter] = HookPoint(
    "sales.OpportunityRelatedCounter", OpportunityRelatedCounter
)


@runtime_checkable
class RelatedActionProvider(Protocol):
    """Lead·영업기회 단건 `availableActions`에 하류(활동·Task) 행위를 보탠다(api §3.1, V4-BE-b).

    Lead는 상류가 읽은 상태만 넘기고, 영업기회는 고객 보관 여부를 구현이 `customer`로 확인한다.
    """

    def lead_actions(
        self, session: Session, *, lead_id: UUID, lead_status: str, authorization: iam.Authorization
    ) -> Sequence[AvailableAction]: ...

    def opportunity_actions(
        self,
        session: Session,
        *,
        opportunity_id: UUID,
        account_id: UUID,
        opportunity_status: str,
        authorization: iam.Authorization,
    ) -> Sequence[AvailableAction]: ...


#: 선택 훅(V4-BE-b): 활동 모듈이 `log-activity`·`add-task`를 등록한다. 등록이 없으면 두 행위는 나타나지 않는다.
RELATED_ACTION_PROVIDER: HookPoint[RelatedActionProvider] = HookPoint(
    "sales.RelatedActionProvider", RelatedActionProvider
)


@runtime_checkable
class OpportunityLoseHook(Protocol):
    """Lost 직전 하류(견적)의 판단·정리(rules §4, DE A-4·규칙 2). 같은 세션·같은 트랜잭션.

    호출 전제: 호출자가 `opportunity FOR UPDATE`를 잡았고 Lost 입력 검증을 마쳤다. 구현은 잠금 순서대로
    `quotation FOR UPDATE` → `quotation_revision FOR UPDATE`를 잡는다. 유효한 미결 견적이 남아 있고
    `withdraw_reason`이 없으면 `HookRejection(code="OPEN_QUOTATION_EXISTS", related=…)`(조회 범위 밖 견적은
    `related`에 넣지 않는다). 철회 권한이 없으면 403을 직접 낸다(트랜잭션 전체 롤백).
    """

    def before_lose(
        self,
        session: Session,
        *,
        opportunity_id: UUID,
        authorization: iam.Authorization,
        withdraw_reason: str | None,
    ) -> HookRejection | None: ...


#: 필수 훅(V6 C-09): 견적이 구현한다. 미등록이면 앱 시작 실패
OPPORTUNITY_LOSE_HOOK: HookPoint[OpportunityLoseHook] = HookPoint(
    "sales.OpportunityLoseHook",
    OpportunityLoseHook,
    required=True,
    required_providers=("quotation",),
)


@runtime_checkable
class OpportunityOwnerChangedHook(Protocol):
    """영업기회 이관 직후(같은 트랜잭션) 하류 소유자 동기화. 호출 전제: 새 소유자 `company_membership FOR SHARE`
    → `opportunity FOR UPDATE`를 잡았다. 구현은 잠금 순서대로 자기 행을 `FOR UPDATE`로 잡는다."""

    def owner_changed(
        self, session: Session, *, opportunity_id: UUID, owner_user_id: UUID
    ) -> None: ...


#: 필수 훅(V6 C-09): 견적이 구현한다(견적 소유자 = 기회 소유자)
OPPORTUNITY_OWNER_CHANGED_HOOK: HookPoint[OpportunityOwnerChangedHook] = HookPoint(
    "sales.OpportunityOwnerChangedHook",
    OpportunityOwnerChangedHook,
    required=True,
    required_providers=("quotation",),
)


@runtime_checkable
class IntegrationSummaryProvider(Protocol):
    """수락 개정의 ERP 수주 요청 요약(api §5 `integration`). 연동(integration)이 구현한다 — 상류(sales·quotation)는
    연동을 import하지 않는다. 요청이 없으면 None. 읽기만 한다(V6 C-10)."""

    def summary(
        self, session: Session, *, source_revision_id: UUID
    ) -> IntegrationSummary | None: ...


#: 선택 훅(V6 C-10): 영업기회 단건 `integration`(Won 기회의 수락 개정 기준). 등록이 없으면 null
OPPORTUNITY_INTEGRATION_SUMMARY: HookPoint[IntegrationSummaryProvider] = HookPoint(
    "sales.OpportunityIntegrationSummary", IntegrationSummaryProvider
)


def lock_opportunity_for_update(session: Session, opportunity_id: UUID) -> OpportunityLink:
    """견적 수락 트랜잭션의 첫 업무 잠금 `opportunity FOR UPDATE`(rules §3.2) — 뒤이어 `mark_won`이 같은 행을 바꾼다.
    없음·다른 기업 404. 범위 검사 없음(호출자가 견적 범위로 확인했다)."""
    from chz_crm.modules.sales.application import activity_links
    from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity
    from chz_crm.shared.locking import LockMode, lock_row

    opportunity = lock_row(session, Opportunity, opportunity_id, LockMode.UPDATE)
    if opportunity is None:
        raise iam.not_found()
    return activity_links.opportunity_link_of(opportunity)


def stage_allows_quote_send(session: Session, opportunity_id: UUID) -> bool:
    """기회의 현재 단계가 견적 발송 허용(`allows_quote_send`, 제안·협상)인가. 범위 검사 없음 — 호출자가 기회를
    `FOR SHARE`로 잠근 뒤 부른다(단계 변경 `FOR UPDATE`와 직렬화, rules §3.2). 없는 기회는 False."""
    from sqlalchemy import select

    from chz_crm.modules.sales.infrastructure.models import PipelineStage
    from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity

    allowed = session.scalar(
        select(PipelineStage.allows_quote_send)
        .join(Opportunity, Opportunity.stage_id == PipelineStage.id)
        .where(Opportunity.id == opportunity_id)
    )
    return bool(allowed)


from chz_crm.modules.sales.application.activity_links import (  # noqa: E402
    LeadLink,
    OpportunityLink,
    OwnedSalesRecords,
)


def owned_sales_records(user_id: UUID) -> OwnedSalesRecords:
    """조회자가 소유한 기회·Lead(와 기회의 원본 Lead)를 고르는 서브쿼리 — 활동 조회 범위의 근거(architecture §6.3)."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.owned_sales_records(user_id)


def resolve_lead(
    session: Session, authorization: iam.Authorization, lead_id: UUID
) -> LeadLink | None:
    """조회자의 Lead 읽기 범위 안이면 참조(잠그지 않음), 아니면 None(없음·범위 밖·권한 없음을 구분하지 않는다)."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.resolve_lead(session, authorization, lead_id)


def resolve_opportunity(
    session: Session, authorization: iam.Authorization, opportunity_id: UUID
) -> OpportunityLink | None:
    """`resolve_lead`와 같은 규칙의 영업기회."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.resolve_opportunity(session, authorization, opportunity_id)


def lock_lead_shared(session: Session, lead_id: UUID) -> LeadLink:
    """새 연결 대상 Lead를 `lead FOR SHARE`로 잠그고 잠근 뒤 상태를 돌려준다(rules §3.1 순서: lead → account →
    opportunity). 없음 404. T-1: 이 트랜잭션에서 그 행을 갱신하지 않는다."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.lock_lead_shared(session, lead_id)


def lock_opportunity_shared(session: Session, opportunity_id: UUID) -> OpportunityLink:
    """`lock_lead_shared`와 같은 규칙의 영업기회(`opportunity FOR SHARE`)."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.lock_opportunity_shared(session, opportunity_id)


def lead_links(session: Session, ids: Sequence[UUID]) -> dict[UUID, LeadLink]:
    """Lead 참조 요약(범위 검사 없음 — 호출자가 확인한다). 없는 id·다른 기업 id는 빠진다."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.lead_links(session, ids)


def opportunity_links(session: Session, ids: Sequence[UUID]) -> dict[UUID, OpportunityLink]:
    """영업기회 참조 요약(범위 검사 없음)."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.opportunity_links(session, ids)


def opportunity_primary_contact(session: Session, opportunity_id: UUID) -> UUID | None:
    """기회의 고객 담당자 id(없으면 None). 견적 생성 시 고객 담당자 기본값(V6). 범위 검사 없음."""
    from sqlalchemy import select

    from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity

    return session.scalar(
        select(Opportunity.primary_contact_id).where(Opportunity.id == opportunity_id)
    )


def source_lead_ids(session: Session, opportunity_ids: Sequence[UUID]) -> dict[UUID, UUID]:
    """기회 id → 원본 Lead id(Lead 전환으로 생긴 기회만)."""
    from chz_crm.modules.sales.application import activity_links

    return activity_links.source_lead_ids(session, opportunity_ids)


from chz_crm.modules.sales.application.dashboard import (  # noqa: E402
    ClosedSummary as DashboardClosedSummary,
)
from chz_crm.modules.sales.application.dashboard import (  # noqa: E402
    LossReasonCount as DashboardLossReasonCount,
)
from chz_crm.modules.sales.application.dashboard import (  # noqa: E402
    OwnerTotal as DashboardOwnerTotal,
)
from chz_crm.modules.sales.application.dashboard import (  # noqa: E402
    StageTotal as DashboardStageTotal,
)


def dashboard_open_by_stage(
    session: Session,
    authorization: iam.Authorization,
    *,
    close_from: date | None,
    close_to: date | None,
) -> list[DashboardStageTotal]:
    """대시보드: 진행 기회의 단계별 건수·예상 금액 합(영업기회 목록과 같은 스코프, V8 C-13)."""
    from chz_crm.modules.sales.application import dashboard

    return dashboard.open_by_stage(session, authorization, close_from=close_from, close_to=close_to)


def dashboard_closed_summary(
    session: Session,
    authorization: iam.Authorization,
    *,
    start: datetime | None,
    end: datetime | None,
) -> DashboardClosedSummary:
    """대시보드: 기간(`closed_at` ∈ [start, end)) Won·Lost 건수·금액, Lost 사유별 건수."""
    from chz_crm.modules.sales.application import dashboard

    return dashboard.closed_summary(session, authorization, start=start, end=end)


def dashboard_owner_totals(
    session: Session,
    authorization: iam.Authorization,
    *,
    start: datetime | None,
    end: datetime | None,
) -> list[DashboardOwnerTotal]:
    """대시보드: 담당자별 Won 건수·금액(종료 시 담당자)과 현재 진행 건수."""
    from chz_crm.modules.sales.application import dashboard

    return dashboard.owner_totals(session, authorization, start=start, end=end)


__all__ = [
    "LEAD_RELATED_COUNTER",
    "OPPORTUNITY_INTEGRATION_SUMMARY",
    "OPPORTUNITY_LOSE_HOOK",
    "OPPORTUNITY_OWNER_CHANGED_HOOK",
    "OPPORTUNITY_RELATED_COUNTER",
    "RELATED_ACTION_PROVIDER",
    "DashboardClosedSummary",
    "DashboardLossReasonCount",
    "DashboardOwnerTotal",
    "DashboardStageTotal",
    "IntegrationSummaryProvider",
    "LeadLink",
    "LeadRelatedCounter",
    "NewOpportunity",
    "OpportunityLink",
    "OpportunityLoseHook",
    "OpportunityOwnerChangedHook",
    "OpportunityRef",
    "OpportunityRelatedCounter",
    "OwnedSalesRecords",
    "RelatedActionProvider",
    "account_related_counter",
    "base_currency_change_guard",
    "code_usage_guard",
    "create_opportunity",
    "dashboard_closed_summary",
    "dashboard_open_by_stage",
    "dashboard_owner_totals",
    "is_opportunity_visible",
    "lead_links",
    "lock_lead_shared",
    "lock_opportunity_for_update",
    "lock_opportunity_shared",
    "loss_reason_code_usage_guard",
    "mark_won",
    "opportunity_archive_guard",
    "opportunity_links",
    "opportunity_primary_contact",
    "opportunity_refs",
    "owned_sales_records",
    "pipeline_seed_summary",
    "resolve_lead",
    "resolve_opportunity",
    "seed_company_pipeline",
    "source_lead_ids",
    "stage_allows_quote_send",
    "stage_reference_provider",
]
