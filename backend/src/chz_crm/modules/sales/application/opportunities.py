"""영업기회 서비스: 목록·단건·생성·수정·단계 이동·Lost·재개·이관·Won(견적 수락용)·단계 요약·이력 (V3 C-04).

잠금 (rules §3.1 순서 `company_membership → lead → account → opportunity → … → number_sequence`, §3.2):
- 생성: 소유자 `company_membership FOR SHARE` → 고객 `account FOR SHARE`(보관과 경합 — 보관은 `account FOR UPDATE`)
  → 삽입. 번호는 보조 풀 독립 트랜잭션에서 사전 할당(결번 허용, rules §8).
- 행위·수정: 대상 `opportunity FOR UPDATE`(잠근 뒤 범위 재확인). 이관은 새 소유자 membership을 먼저.
  재개(LOST → OPEN)와 고객 담당자 지정은 `account FOR SHARE`를 먼저 잡는다 — 열린 기회가 다시 생기거나 담당자가
  연결되는 일이 보관·담당자 비활성화(`account FOR UPDATE`)와 직렬화된다.
- 모든 전이: 조건부 갱신(`version` — `UPDATE … WHERE id = ? AND version = ?`, ADR-009) + 잠금 +
  `opportunity_stage_history` + 감사(rules §3, ADR-007).
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.application import opportunity_errors as err
from chz_crm.modules.sales.application import stages as stage_repo
from chz_crm.modules.sales.application.opportunity_access import OPPORTUNITY_SCOPE, row_level
from chz_crm.modules.sales.application.opportunity_dto import (
    ChangeStageIn,
    LoseIn,
    OpportunityCreateIn,
    OpportunityPatchIn,
    ReopenIn,
)
from chz_crm.modules.sales.domain import opportunity_rules as rules
from chz_crm.modules.sales.infrastructure.models import PipelineStage
from chz_crm.modules.sales.infrastructure.opportunity_models import (
    ADVANCE,
    LOSE,
    LOSS_REASON_CODE_SET,
    LOST,
    OPEN,
    OPPORTUNITY_STATUSES,
    REOPEN,
    TRANSFER,
    WIN,
    WON,
    Opportunity,
    OpportunityStageHistory,
)
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.decimals import Money, currency_minor_unit
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, Op, SortField
from chz_crm.shared.locking import LockMode, lock_row
from chz_crm.shared.tenancy import require_tenant, scope_of

#: 금액 한도: 통화 단위 999,999,999,999 (dm §1.2, 오너 결정 D-9a)
AMOUNT_LIMIT = Decimal("999999999999")


def _like(q: str) -> str:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _search(q: str) -> Any:
    pattern = _like(q)
    return or_(
        Opportunity.opportunity_number.ilike(pattern, escape="\\"),
        Opportunity.name.ilike(pattern, escape="\\"),
    )


#: 영업기회 목록 선언 — 테이블·Kanban(`?stageId=`)·고객 상세 기회 탭(`accountId`·`status`)·단계 요약이 같이 쓴다.
#: 검색: 기회 번호·기회명. 동률은 id ASC(파서가 붙인다).
OPPORTUNITY_LIST = ListSpec(
    id_column=Opportunity.id,
    filters={
        "status": FilterField(Opportunity.status, FieldType.ENUM, choices=OPPORTUNITY_STATUSES),
        "stageId": FilterField(Opportunity.stage_id, FieldType.UUID),
        "accountId": FilterField(Opportunity.account_id, FieldType.UUID),
        "ownerUserId": FilterField(Opportunity.owner_user_id, FieldType.UUID),
        "closedOwnerUserId": FilterField(
            Opportunity.closed_owner_user_id, FieldType.UUID, nullable=True
        ),
        "opportunityNumber": FilterField(Opportunity.opportunity_number, FieldType.STRING),
        "expectedCloseDate": FilterField(
            Opportunity.expected_close_date, FieldType.DATE, nullable=True
        ),
        "closedAt": FilterField(Opportunity.closed_at, FieldType.DATETIME, nullable=True),
        "createdAt": FilterField(Opportunity.created_at, FieldType.DATETIME),
        "updatedAt": FilterField(Opportunity.updated_at, FieldType.DATETIME),
    },
    sorts={
        "name": SortField(Opportunity.name, FieldType.STRING),
        "opportunityNumber": SortField(Opportunity.opportunity_number, FieldType.STRING),
        "expectedAmount": SortField(Opportunity.expected_amount, FieldType.DECIMAL, nullable=True),
        "expectedCloseDate": SortField(
            Opportunity.expected_close_date, FieldType.DATE, nullable=True
        ),
        "closedAt": SortField(Opportunity.closed_at, FieldType.DATETIME, nullable=True),
        "createdAt": SortField(Opportunity.created_at, FieldType.DATETIME),
        "updatedAt": SortField(Opportunity.updated_at, FieldType.DATETIME),
    },
    default_sort=("expectedCloseDate",),
    search=_search,
)


# ---------------------------------------------------------------- 공통


def _now_actor(session: Session) -> tuple[datetime, UUID]:
    scope = scope_of(session)
    tenant = require_tenant(session)
    if scope is None:  # pragma: no cover - require_tenant가 먼저 거부
        raise RuntimeError("Unit of Work 세션이 아니다")
    return scope.now, tenant.user_id


def _text(raw: str | None) -> str | None:
    if raw is None:
        return None
    value = raw.strip()
    return value or None


Errors = list[tuple[str, str, str]]


def check_amount(
    errors: Errors, amount: Decimal | None, currency: str, path: str
) -> Decimal | None:
    """기준 통화 자릿수·0 이상·한도(통화 단위 999,999,999,999)."""
    if amount is None:
        return None
    scale = currency_minor_unit(currency)
    if amount < 0:
        errors.append((path, "OUT_OF_RANGE", "0 이상이어야 합니다."))
    elif amount != amount.quantize(Decimal(1).scaleb(-scale)):
        errors.append(
            (path, "DECIMAL_SCALE_EXCEEDED", f"소수점 이하 {scale}자리까지 입력할 수 있습니다.")
        )
    elif amount > AMOUNT_LIMIT:
        errors.append((path, "AMOUNT_LIMIT_EXCEEDED", "금액 한도를 넘었습니다."))
    return amount


def _money(errors: Errors, money: Money | None, currency: str, path: str) -> Decimal | None:
    if money is None:
        return None
    if money.currency != currency:
        errors.append(
            (f"{path}.currency", "INVALID_CHOICE", f"기업 기준 통화({currency})만 쓸 수 있습니다.")
        )
        return None
    return check_amount(errors, money.amount, currency, f"{path}.amount")


def _raise_if_any(errors: Errors) -> None:
    if errors:
        raise err.validation_errors(errors)


def _history(
    session: Session,
    opportunity: Opportunity,
    *,
    transition: str,
    from_stage_id: UUID | None,
    from_status: str | None,
    reason: str | None = None,
    loss_reason_code: UUID | None = None,
) -> OpportunityStageHistory:
    now, actor = _now_actor(session)
    row = OpportunityStageHistory(
        opportunity_id=opportunity.id,
        from_stage_id=from_stage_id,
        to_stage_id=opportunity.stage_id,
        from_status=from_status,
        to_status=opportunity.status,
        transition=transition,
        reason=reason,
        loss_reason_code=loss_reason_code,
        owner_user_id_snapshot=opportunity.owner_user_id,
        amount_snapshot=opportunity.expected_amount,
        changed_at=now,
        changed_by=actor,
    )
    session.add(row)
    session.flush()
    return row


def company_currency(session: Session) -> str:
    return iam.company_base_currency(session, company_id=require_tenant(session).company_id)


# ---------------------------------------------------------------- 조회


def list_opportunities(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[Opportunity], int]:
    rows, total = OPPORTUNITY_SCOPE.list_page(session, query, authorization)
    return [obj for obj, _ in rows], total


def get_opportunity(
    session: Session, opportunity_id: UUID, authorization: iam.Authorization
) -> Opportunity:
    obj, _ = OPPORTUNITY_SCOPE.get(session, opportunity_id, authorization)
    return obj  # type: ignore[no-any-return]


def count_visible(session: Session, authorization: iam.Authorization, **filters: Any) -> int | None:
    """`/opportunities?<filters>`의 `total`과 같은 값(조회자 범위). 읽기 권한이 없으면 None."""
    if not authorization.has("opportunity.read"):
        return None
    scope = OPPORTUNITY_SCOPE.resolve(authorization)
    stmt = select(func.count()).select_from(Opportunity).where(scope.condition)
    for name, value in filters.items():
        stmt = stmt.where(getattr(Opportunity, name) == value)
    return int(session.scalar(stmt) or 0)


@dataclass(frozen=True)
class StageCount:
    stage: PipelineStage
    count: int
    amount: Decimal


def _filtered_categories(query: ListQuery) -> set[str]:
    """`status` 필터가 허용하는 단계 범주(영업기회 상태 = 단계 범주). 필터가 없으면 전체."""
    allowed = set(OPPORTUNITY_STATUSES)
    for cond in query.filters:
        if cond.name != "status":
            continue
        values = {str(v) for v in cond.values}
        if cond.op is Op.EQ:
            allowed &= values
        elif cond.op is Op.NE:
            allowed -= values
        elif cond.op is Op.IN:
            allowed &= values
    return allowed


def stage_summary(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[StageCount], int]:
    """단계별 건수·예상 공급가액 합 — 목록과 **같은 스코프 함수·같은 필터**(dm §5, Frontend §2.5).

    기본 파이프라인의 활성 단계와, 비활성이어도 기회가 있는 단계를 정렬 순으로. 건수 합 = 같은 필터 목록 `total`.
    """
    scoped = query.where(OPPORTUNITY_SCOPE.select(authorization)).subquery()
    rows = session.execute(
        select(
            scoped.c.stage_id,
            func.count(),
            func.coalesce(func.sum(scoped.c.expected_amount), 0),
        ).group_by(scoped.c.stage_id)
    ).all()
    counts = {stage_id: (int(n), Decimal(total)) for stage_id, n, total in rows}
    pipeline = stage_repo.default_pipeline(session)
    out: list[StageCount] = []
    seen: set[UUID] = set()
    categories = _filtered_categories(query)
    for stage in stage_repo.pipeline_stages(session, pipeline.id):
        n, amount = counts.get(stage.id, (0, Decimal(0)))
        if stage.category not in categories:
            continue  # `status` 필터에 해당하지 않는 범주(성공·실패 등)의 단계는 응답에서 뺀다
        if stage.is_active or n:
            out.append(StageCount(stage, n, amount))
            seen.add(stage.id)
    # 다른 파이프라인의 단계(MVP 단일 파이프라인이라 생기지 않는다)도 건수가 빠지지 않게 덧붙인다
    extra = stage_repo.stages_by_id(session, [s for s in counts if s not in seen])
    for stage_id, stage in sorted(extra.items(), key=lambda kv: (kv[1].sort_order, kv[0])):
        n, amount = counts[stage_id]
        out.append(StageCount(stage, n, amount))
    return out, sum(c.count for c in out)


def stage_history(session: Session, opportunity: Opportunity) -> list[OpportunityStageHistory]:
    return list(
        session.scalars(
            select(OpportunityStageHistory)
            .where(OpportunityStageHistory.opportunity_id == opportunity.id)
            .order_by(OpportunityStageHistory.changed_at, OpportunityStageHistory.id)
        ).all()
    )


def load_for_command(
    session: Session,
    authorization: iam.Authorization,
    opportunity_id: UUID,
    permission: str,
    *,
    new_owner: UUID | None = None,
    lock_account: bool = False,
) -> Opportunity:
    """행위 대상: 행위 권한 범위 확인(범위 밖 404) → (이관) 새 소유자 membership FOR SHARE → (재개·담당자 지정)
    고객 `account FOR SHARE`(보관이면 409 `ACCOUNT_ARCHIVED`) → `opportunity FOR UPDATE` → 잠근 뒤 범위 재확인."""
    found, _ = OPPORTUNITY_SCOPE.get(session, opportunity_id, authorization, permission)
    if new_owner is not None:
        iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=new_owner)
    if lock_account:
        customer.lock_linkable_account(session, found.account_id)
    if lock_row(session, Opportunity, opportunity_id, LockMode.UPDATE) is None:
        raise iam.not_found()
    locked, _ = OPPORTUNITY_SCOPE.get(session, opportunity_id, authorization, permission)
    return locked  # type: ignore[no-any-return]


# ---------------------------------------------------------------- 생성 (API·Lead 전환 공용)


@dataclass(frozen=True)
class OpportunityInput:
    """생성 입력(검증 전). `sales.public.NewOpportunity`와 같은 필드."""

    account_id: UUID
    name: str
    owner_user_id: UUID
    primary_contact_id: UUID | None = None
    expected_amount: Decimal | None = None
    expected_close_date: date | None = None
    source_lead_id: UUID | None = None


def insert_opportunity(
    session: Session,
    data: OpportunityInput,
    *,
    allocate_number: Callable[[], str],
    field_prefix: str = "",
) -> Opportunity:
    """기회 행을 만든다(시작 단계 = 첫 활성 진행 단계, OPEN). 감사 `opportunity.create`.

    **호출 전제**(호출하는 쪽 책임, rules §3.1·§3.2): 같은 업무 트랜잭션에서 소유자를
    `iam.lock_assignable_member`(membership FOR SHARE)로, 기존 고객을 `customer.lock_linkable_account`
    (account FOR SHARE, 활성 확인)로 **이 순서대로** 먼저 잠갔다(같은 트랜잭션에서 막 만든 고객은 잠그지 않아도 된다).
    권한(`opportunity.create`·소유자 지정 범위)도 호출하는 쪽이 확인했다.
    여기서 확인하는 것: 기회명, 예상 공급가액(기준 통화 자릿수·0 이상·한도), 고객 담당자(그 고객의 활성 담당자).
    입력 오류는 422(필드 경로 앞에 `field_prefix`), 담당자 오류는 409 `CONTACT_NOT_IN_ACCOUNT`.
    """
    errors: Errors = []
    name = _text(data.name)
    if name is None:
        errors.append((f"{field_prefix}name", "REQUIRED", "필수 항목입니다."))
    elif len(name) > 200:
        errors.append((f"{field_prefix}name", "TOO_LONG", "200자까지 입력할 수 있습니다."))
    currency = company_currency(session)
    amount = check_amount(
        errors, data.expected_amount, currency, f"{field_prefix}expectedAmount.amount"
    )
    _raise_if_any(errors)
    if data.primary_contact_id is not None:
        customer.check_linkable_contact(
            session, account_id=data.account_id, contact_id=data.primary_contact_id
        )
    pipeline = stage_repo.default_pipeline(session)
    start = stage_repo.first_open_stage(session, pipeline.id)
    opportunity = Opportunity(
        opportunity_number=allocate_number(),
        name=name,
        account_id=data.account_id,
        primary_contact_id=data.primary_contact_id,
        pipeline_id=pipeline.id,
        stage_id=start.id,
        status=OPEN,
        expected_amount=amount,
        expected_close_date=data.expected_close_date,
        source_lead_id=data.source_lead_id,
        owner_user_id=data.owner_user_id,
    )
    session.add(opportunity)
    session.flush()
    context = (
        AuditContext(extra={"sourceLeadId": str(data.source_lead_id)})
        if data.source_lead_id is not None
        else None
    )
    record_audit(session, "opportunity.create", opportunity, context=context)
    return opportunity


def create_opportunity(
    session: Session,
    authorization: iam.Authorization,
    body: OpportunityCreateIn,
    *,
    allocate_number: Callable[[], str],
) -> Opportunity:
    """`POST /opportunities`: 기존 활성 고객으로 직접 등록(DE B3)."""
    errors: Errors = []
    if _text(body.name) is None:
        errors.append(("name", "REQUIRED", "필수 항목입니다."))
    currency = company_currency(session)
    amount = _money(errors, body.expected_amount, currency, "expectedAmount")
    _raise_if_any(errors)

    owner = body.owner_user_id or authorization.user_id
    # OWN 범위 사용자는 본인 소유로만 만든다(남의 소유로 만들면 자기 범위 밖 레코드가 된다)
    if not row_level(authorization, "opportunity.create", owner):
        raise iam.forbidden()
    # 잠금 순서: company_membership(FOR SHARE) → account(FOR SHARE) (rules §3.1)
    iam.lock_assignable_member(session, company_id=authorization.company_id, user_id=owner)
    customer.lock_linkable_account(session, body.account_id)
    return insert_opportunity(
        session,
        OpportunityInput(
            account_id=body.account_id,
            name=body.name,
            owner_user_id=owner,
            primary_contact_id=body.primary_contact_id,
            expected_amount=amount,
            expected_close_date=body.expected_close_date,
        ),
        allocate_number=allocate_number,
    )


# ---------------------------------------------------------------- 수정


def update_opportunity(
    session: Session, opportunity: Opportunity, body: OpportunityPatchIn
) -> Opportunity:
    """`opportunity FOR UPDATE`(담당자 지정이면 `account FOR SHARE` 먼저)를 잡은 뒤 부른다. 진행 중만."""
    try:
        rules.require_open(opportunity.status)
    except rules.RuleViolation as exc:
        raise err.from_rule(exc) from None
    sent = body.model_fields_set
    errors: Errors = []
    changes: dict[str, Any] = {}
    if "name" in sent:
        name = _text(body.name)
        if name is None:
            errors.append(("name", "REQUIRED", "필수 항목입니다."))
        else:
            changes["name"] = name
    if "expected_amount" in sent:
        changes["expected_amount"] = _money(
            errors, body.expected_amount, company_currency(session), "expectedAmount"
        )
    if "expected_close_date" in sent:
        changes["expected_close_date"] = body.expected_close_date
    _raise_if_any(errors)
    if "primary_contact_id" in sent:
        pid = body.primary_contact_id
        if pid is not None and pid != opportunity.primary_contact_id:
            customer.check_linkable_contact(
                session, account_id=opportunity.account_id, contact_id=pid
            )
        changes["primary_contact_id"] = pid
    changed = False
    for key, value in changes.items():
        if getattr(opportunity, key) != value:
            setattr(opportunity, key, value)
            changed = True
    if changed:
        session.flush()
        record_audit(session, "opportunity.update", opportunity)
    return opportunity


# ---------------------------------------------------------------- 단계 이동·Lost·재개·이관·Won


def _stage_or_invalid(
    stages: dict[UUID, PipelineStage], stage_id: UUID, pipeline_id: UUID, field: str
) -> PipelineStage:
    stage = stages.get(stage_id)
    if stage is None or stage.pipeline_id != pipeline_id:
        raise err.validation_error(field, "INVALID_CHOICE", "선택할 수 없는 단계입니다.")
    return stage


def change_stage(session: Session, opportunity: Opportunity, body: ChangeStageIn) -> Opportunity:
    """OPEN 단계 간 이동(전후). 역행은 사유 필수. `opportunity FOR UPDATE`를 잡은 뒤 부른다."""
    stages = stage_repo.stages_by_id(session, [opportunity.stage_id, body.stage_id])
    current = stages[opportunity.stage_id]
    target = _stage_or_invalid(stages, body.stage_id, opportunity.pipeline_id, "stageId")
    try:
        rules.require_open(opportunity.status)
        kind = rules.plan_stage_change(
            opportunity.status, stage_repo.info(current), stage_repo.info(target), body.reason
        )
    except rules.RuleViolation as exc:
        raise err.from_rule(exc) from None
    reason = _text(body.reason)
    opportunity.stage_id = target.id
    session.flush()
    _history(
        session,
        opportunity,
        transition=kind,
        from_stage_id=current.id,
        from_status=OPEN,
        reason=reason,
    )
    record_audit(
        session,
        "opportunity.change_stage",
        opportunity,
        context=AuditContext(reason=reason, extra={"transition": kind, "regress": kind != ADVANCE}),
    )
    return opportunity


def lose(
    session: Session,
    opportunity: Opportunity,
    body: LoseIn,
    *,
    hooks: HookRegistry,
    authorization: iam.Authorization,
) -> Opportunity:
    """OPEN → LOST. 손실 사유 필수(코드셋 `LOSS_REASON`, 활성), `requires_note` 코드는 메모 필수.

    입력 검증 뒤 견적 훅(`OPPORTUNITY_LOSE_HOOK`, V6 C-09)을 같은 트랜잭션에서 부른다: 유효 미결 견적이 남으면
    409 `OPEN_QUOTATION_EXISTS`, `withdrawQuotation`이면 철회 후 진행, 유효 DRAFT는 자동 철회. 어느 쪽이든 실패하면
    견적 철회와 Lost가 함께 롤백된다(DE 규칙 2). 잠금: `opportunity FOR UPDATE`(호출 전) → 훅의 `quotation FOR UPDATE`.
    """
    from chz_crm.modules.sales.public import OPPORTUNITY_LOSE_HOOK

    try:
        rules.require_open(opportunity.status)
    except rules.RuleViolation as exc:
        raise err.from_rule(exc) from None
    code = iam.code_values(session, [body.loss_reason_code]).get(body.loss_reason_code)
    if code is None or code.code_set != LOSS_REASON_CODE_SET or not code.is_active:
        raise err.validation_error(
            "lossReasonCode", "INVALID_CHOICE", "선택할 수 없는 실패 사유입니다."
        )
    try:
        rules.check_lose(opportunity.status, requires_note=code.requires_note, note=body.note)
    except rules.RuleViolation as exc:
        raise err.from_rule(exc) from None
    withdraw = body.withdraw_quotation
    withdraw_reason = _text(withdraw.reason) if withdraw is not None else None
    if withdraw is not None and withdraw_reason is None:
        raise err.validation_error(
            "withdrawQuotation.reason", "REASON_REQUIRED", "사유를 입력해 주세요."
        )
    rejections = hooks.run_guards(
        OPPORTUNITY_LOSE_HOOK,
        lambda hook: hook.before_lose(
            session,
            opportunity_id=opportunity.id,
            authorization=authorization,
            withdraw_reason=withdraw_reason,
        ),
    )
    if rejections:
        raise err.open_quotation_exists([r for rej in rejections for r in rej.related])
    now, _ = _now_actor(session)
    note = _text(body.note)
    lost = stage_repo.category_stage(session, opportunity.pipeline_id, LOST)
    from_stage = opportunity.stage_id
    opportunity.last_open_stage_id = from_stage
    opportunity.stage_id = lost.id
    opportunity.status = LOST
    opportunity.closed_at = now
    opportunity.closed_owner_user_id = opportunity.owner_user_id
    opportunity.loss_reason_code = code.id
    opportunity.close_note = note
    session.flush()
    _history(
        session,
        opportunity,
        transition=LOSE,
        from_stage_id=from_stage,
        from_status=OPEN,
        reason=note,
        loss_reason_code=code.id,
    )
    record_audit(
        session,
        "opportunity.lose",
        opportunity,
        context=AuditContext(reason=note, extra={"lossReasonCode": code.code}),
    )
    return opportunity


def reopen(session: Session, opportunity: Opportunity, body: ReopenIn) -> Opportunity:
    """LOST → 직전 진행 단계(영업 관리자 + 사유). 종료 실적(`closed_at`·`closed_owner_user_id`)을 되돌린다.

    `account FOR SHARE`(보관 고객이면 409) → `opportunity FOR UPDATE`를 잡은 뒤 부른다.
    """
    stages = stage_repo.stages_by_id(
        session, [opportunity.stage_id, opportunity.last_open_stage_id, body.target_stage_id]
    )
    target = None
    if body.target_stage_id is not None:
        target = _stage_or_invalid(
            stages, body.target_stage_id, opportunity.pipeline_id, "targetStageId"
        )
    last_open = (
        stages.get(opportunity.last_open_stage_id) if opportunity.last_open_stage_id else None
    )
    try:
        chosen = rules.plan_reopen(
            opportunity.status,
            last_open=stage_repo.info(last_open) if last_open is not None else None,
            target=stage_repo.info(target) if target is not None else None,
            reason=body.reason,
        )
    except rules.RuleViolation as exc:
        raise err.from_rule(exc) from None
    reason = _text(body.reason)
    from_stage = opportunity.stage_id
    opportunity.stage_id = chosen.id
    opportunity.status = OPEN
    opportunity.closed_at = None
    opportunity.closed_owner_user_id = None
    opportunity.loss_reason_code = None
    opportunity.close_note = None
    session.flush()
    _history(
        session,
        opportunity,
        transition=REOPEN,
        from_stage_id=from_stage,
        from_status=LOST,
        reason=reason,
    )
    record_audit(session, "opportunity.reopen", opportunity, context=AuditContext(reason=reason))
    return opportunity


def transfer(
    session: Session, opportunity: Opportunity, new_owner: UUID, *, hooks: HookRegistry
) -> Opportunity:
    """소유자 이관(영업 관리자). 상태와 무관 — 종료 실적은 `closed_owner_user_id`에 남는다(DE 인수 기준 F).

    새 소유자 `company_membership FOR SHARE` → `opportunity FOR UPDATE`를 잡은 뒤 부른다. 같은 소유자면 변화 없음.
    견적 소유자는 같은 트랜잭션에서 `OPPORTUNITY_OWNER_CHANGED_HOOK`(V6 C-09, 견적이 `quotation FOR UPDATE`)이
    따라 바꾼다.
    """
    from chz_crm.modules.sales.public import OPPORTUNITY_OWNER_CHANGED_HOOK

    if opportunity.owner_user_id == new_owner:
        return opportunity
    opportunity.owner_user_id = new_owner
    session.flush()
    for hook in hooks.implementations(OPPORTUNITY_OWNER_CHANGED_HOOK):
        hook.owner_changed(session, opportunity_id=opportunity.id, owner_user_id=new_owner)
    _history(
        session,
        opportunity,
        transition=TRANSFER,
        from_stage_id=opportunity.stage_id,
        from_status=opportunity.status,
    )
    record_audit(session, "opportunity.transfer", opportunity)
    return opportunity


def mark_won(
    session: Session,
    opportunity_id: UUID,
    *,
    won_quotation_revision_id: UUID,
    won_amount: Decimal,
) -> Opportunity:
    """OPEN → WON (견적 수락 트랜잭션 전용, dm §3.3·rules §4). 수락 순공급가액·수락 개정을 기록한다.

    잠금: 수락 트랜잭션의 첫 잠금 `opportunity FOR UPDATE`(rules §3.2). 호출자가 이미 잡았으면 다시 잡지 않는다.
    없음·다른 기업 → 404, 진행 중이 아니면 409 `INVALID_STATE_TRANSITION`.
    """
    opportunity = lock_row(session, Opportunity, opportunity_id, LockMode.UPDATE)
    if opportunity is None:
        raise iam.not_found()
    try:
        rules.check_win(opportunity.status)
    except rules.RuleViolation as exc:
        raise err.from_rule(exc) from None
    errors: Errors = []
    amount = check_amount(errors, won_amount, company_currency(session), "wonAmount")
    _raise_if_any(errors)
    now, _ = _now_actor(session)
    won = stage_repo.category_stage(session, opportunity.pipeline_id, WON)
    from_stage = opportunity.stage_id
    opportunity.last_open_stage_id = from_stage
    opportunity.stage_id = won.id
    opportunity.status = WON
    opportunity.closed_at = now
    opportunity.closed_owner_user_id = opportunity.owner_user_id
    opportunity.won_amount = amount
    opportunity.won_quotation_revision_id = won_quotation_revision_id
    session.flush()
    _history(session, opportunity, transition=WIN, from_stage_id=from_stage, from_status=OPEN)
    record_audit(
        session,
        "opportunity.win",
        opportunity,
        context=AuditContext(extra={"quotationRevisionId": str(won_quotation_revision_id)}),
    )
    return opportunity


def open_opportunities_of_account(session: Session, account_id: UUID) -> Sequence[Opportunity]:
    """그 고객의 열린 기회(보관 가드용, 범위 무관 — 거부 판단은 모든 열린 기회로 한다)."""
    return list(
        session.scalars(
            select(Opportunity)
            .where(Opportunity.account_id == account_id, Opportunity.status == OPEN)
            .order_by(Opportunity.opportunity_number, Opportunity.id)
        ).all()
    )
