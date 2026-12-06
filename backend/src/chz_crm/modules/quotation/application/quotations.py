"""견적 서비스: 목록·단건·개정 조회, 계산 미리보기, 생성(첫 DRAFT), DRAFT 머리 정보·라인 저장, 새 개정 (V6 C-08).

잠금 (rules §3.1 순서 `… → account → opportunity → quotation → quotation_revision → … → number_sequence`, §3.2):
- 생성: `account FOR SHARE`(보관과 경합) → `opportunity FOR SHARE`(Lost·단계 변경과 경합) → 계보 중복 확인 → 채번
  (`number_sequence FOR UPDATE`, 마지막) → 삽입. 같은 기회의 동시 생성은 `UNIQUE(company_id, opportunity_id)`가
  하나만 남기고(뒤 요청 409 `SECOND_QUOTATION_LINEAGE`), 롤백되면 견적 번호도 돌아간다(결번 없음, rules §8).
- 머리 정보·라인 저장: (담당자 변경이면 `account FOR SHARE`) → `opportunity FOR SHARE` → `quotation FOR UPDATE`
  (파생 값 `latest_*` 갱신) → `quotation_revision FOR UPDATE`. 공유 잠금한 행은 갱신하지 않는다(T-1).
- 새 개정: `opportunity FOR SHARE` → `quotation FOR UPDATE` → 원본 개정 `FOR UPDATE` → (종결 기록이 필요하면 flush) →
  새 개정 삽입(부분 유일 인덱스가 걸린 연속 변경은 flush를 나눈다, rules §11).
- 업무 시각은 요청의 Clock(`scope_of(session).now`) 하나. `expires_at` = (`valid_until` + 1일) 00:00 기업 시간대 → UTC.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application import errors as err
from chz_crm.modules.quotation.application.access import QUOTATION_SCOPE, row_level
from chz_crm.modules.quotation.application.dto import (
    CalculatedLine,
    QuotationCalculateIn,
    QuotationCalculateOut,
    QuotationCreateIn,
    QuotationLinesIn,
    QuotationRevisionPatchIn,
    ReviseIn,
)
from chz_crm.modules.quotation.application.lines import (
    CheckedLine,
    ExistingLine,
    LineCheck,
    ValidLines,
    check_lines,
)
from chz_crm.modules.quotation.domain.pricing import ROUNDING_MODE, TAX_CALC_MODE
from chz_crm.modules.quotation.infrastructure.models import (
    DRAFT,
    EXPIRED,
    EXPIRING_STATUSES,
    REVISION_STATUSES,
    SENT,
    Quotation,
    QuotationLine,
    QuotationRevision,
    QuotationStatusHistory,
)
from chz_crm.modules.sales import public as sales
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.decimals import format_decimal
from chz_crm.shared.errors import FieldError
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, SortField
from chz_crm.shared.locking import LockMode, lock_row
from chz_crm.shared.tenancy import require_tenant, scope_of

OPEN = "OPEN"
LINEAGE_UNIQUE = "uq_quotation_company_id_opportunity_id"


def _like(q: str) -> str:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _search(q: str) -> Any:
    return or_(Quotation.quote_number.ilike(_like(q), escape="\\"))


def effective_status_expression(now: datetime) -> Any:
    """목록 SQL의 유효 상태 — `present.effective_status`와 같은 규칙(저장 상태가 PENDING_APPROVAL·APPROVED·SENT이고
    `now >= expires_at`이면 EXPIRED). `now`는 요청의 앱 Clock 값을 바인드한다(SQL `now()` 금지, rules §6)."""
    return case(
        (
            and_(
                Quotation.latest_status.in_(EXPIRING_STATUSES),
                Quotation.latest_expires_at <= now,
            ),
            EXPIRED,
        ),
        else_=Quotation.latest_status,
    )


#: 목록 정렬 `submittedAt`: 최신 개정의 제출 시각(상관 서브쿼리 — 계보에 파생 컬럼을 두지 않는다)
_LATEST_SUBMITTED_AT = (
    select(QuotationRevision.submitted_at)
    .where(
        QuotationRevision.quotation_id == Quotation.id,
        QuotationRevision.revision_no == Quotation.latest_revision_no,
    )
    .correlate(Quotation)
    .scalar_subquery()
)
EFFECTIVE_STATUS_FILTER = "effectiveStatus"

#: 견적 목록 선언 — 목록·고객/기회 상세 견적 탭(`accountId`·`opportunityId`, api §4 관련 패널 필터)이 같이 쓴다.
#: 검색: 견적 번호. 동률은 id ASC(파서가 붙인다).
#: - `effectiveStatus` 필터: 유효 상태(만료 반영). 선언의 컬럼은 자리표시이고 `list_quotations`가 요청 Clock으로
#:   만든 식(`effective_status_expression`)으로 바꿔 끼운다. `status`는 저장 상태 그대로.
#: - `submittedAt` 정렬: 최신 개정의 제출 시각. 미제출(null)은 오름차순에서 마지막, 내림차순에서 처음(PostgreSQL 기본).
QUOTATION_LIST = ListSpec(
    id_column=Quotation.id,
    filters={
        "accountId": FilterField(Quotation.account_id, FieldType.UUID),
        "opportunityId": FilterField(Quotation.opportunity_id, FieldType.UUID),
        "ownerUserId": FilterField(Quotation.owner_user_id, FieldType.UUID),
        "status": FilterField(Quotation.latest_status, FieldType.ENUM, choices=REVISION_STATUSES),
        EFFECTIVE_STATUS_FILTER: FilterField(
            Quotation.latest_status, FieldType.ENUM, choices=REVISION_STATUSES
        ),
        "quoteNumber": FilterField(Quotation.quote_number, FieldType.STRING),
        "expiresAt": FilterField(Quotation.latest_expires_at, FieldType.DATETIME),
        "createdAt": FilterField(Quotation.created_at, FieldType.DATETIME),
        "updatedAt": FilterField(Quotation.updated_at, FieldType.DATETIME),
    },
    sorts={
        "quoteNumber": SortField(Quotation.quote_number, FieldType.STRING),
        "expiresAt": SortField(Quotation.latest_expires_at, FieldType.DATETIME),
        "latestSubtotal": SortField(Quotation.latest_subtotal, FieldType.DECIMAL),
        "latestGrandTotal": SortField(Quotation.latest_grand_total, FieldType.DECIMAL),
        "submittedAt": SortField(_LATEST_SUBMITTED_AT, FieldType.DATETIME, nullable=True),
        "createdAt": SortField(Quotation.created_at, FieldType.DATETIME),
        "updatedAt": SortField(Quotation.updated_at, FieldType.DATETIME),
    },
    default_sort=("-updatedAt",),
    search=_search,
)


@dataclass(frozen=True)
class RevisionTarget:
    quotation: Quotation
    revision: QuotationRevision
    opportunity: sales.OpportunityLink


@dataclass(frozen=True)
class QuotationTarget:
    quotation: Quotation
    opportunity: sales.OpportunityLink


# ---------------------------------------------------------------- 공통


def _now_actor(session: Session) -> tuple[datetime, UUID]:
    scope = scope_of(session)
    tenant = require_tenant(session)
    if scope is None:  # pragma: no cover - require_tenant가 먼저 거부
        raise RuntimeError("Unit of Work 세션이 아니다")
    return scope.now, tenant.user_id


def company_currency(session: Session) -> str:
    return iam.company_base_currency(session, company_id=require_tenant(session).company_id)


def _zone(session: Session) -> ZoneInfo:
    return ZoneInfo(iam.company_timezone(session, company_id=require_tenant(session).company_id))


def expires_at_of(valid_until: date, zone: ZoneInfo) -> datetime:
    """(유효일 + 1일) 00:00 기업 시간대 → UTC (rules §6, dm §3.3 만료)."""
    return datetime.combine(valid_until + timedelta(days=1), time(0), zone).astimezone(UTC)


def _check_valid_until(
    errors: list[tuple[str, str, str]], valid_until: date, now: datetime, zone: ZoneInfo
) -> None:
    if valid_until < now.astimezone(zone).date():
        errors.append(("validUntil", "OUT_OF_RANGE", "유효일은 오늘(기업 시간대) 이후여야 합니다."))


def _text(raw: str | None) -> str | None:
    if raw is None:
        return None
    value = raw.strip()
    return value or None


def _history(
    session: Session,
    revision: QuotationRevision,
    *,
    from_status: str | None,
    reason: str | None = None,
) -> None:
    now, actor = _now_actor(session)
    session.add(
        QuotationStatusHistory(
            revision_id=revision.id,
            from_status=from_status,
            to_status=revision.status,
            reason=reason,
            actor_user_id=actor,
            effective_at=now,
            recorded_at=now,
        )
    )


def _sync_latest(quotation: Quotation, revision: QuotationRevision) -> None:
    """계보 파생 값 = 최신 개정 사본 (dm §3.3 v1.0.9). quotation은 `FOR UPDATE`로 잡은 뒤 부른다."""
    quotation.latest_revision_no = revision.revision_no
    quotation.latest_status = revision.status
    quotation.latest_expires_at = revision.expires_at
    quotation.latest_subtotal = revision.subtotal
    quotation.latest_grand_total = revision.grand_total


def _insert_lines(
    session: Session, revision: QuotationRevision, lines: Sequence[CheckedLine]
) -> None:
    for line_no, line in enumerate(lines, start=1):
        row = QuotationLine(
            revision_id=revision.id,
            line_no=line_no,
            product_id=line.product_id,
            product_code=line.product_code,
            product_name=line.product_name,
            description=line.description,
            uom_code=line.uom_code,
            quantity=line.quantity,
            unit_price=line.unit_price,
            discount_rate=line.discount_rate,
            line_net=line.line_net,
            tax_rate=line.tax_rate,
            line_tax=line.line_tax,
        )
        if line.kept_id is not None:
            row.id = line.kept_id  # 유지한 행은 id도 그대로(삭제 flush 뒤 같은 id로 다시 넣는다)
        session.add(row)


def revision_lines(session: Session, revision_id: UUID) -> list[QuotationLine]:
    return list(
        session.scalars(
            select(QuotationLine)
            .where(QuotationLine.revision_id == revision_id)
            .order_by(QuotationLine.line_no, QuotationLine.id)
        ).all()
    )


def _existing(lines: Sequence[QuotationLine]) -> dict[UUID, ExistingLine]:
    return {
        line.id: ExistingLine(
            id=line.id,
            product_id=line.product_id,
            product_code=line.product_code,
            product_name=line.product_name,
            uom_code=line.uom_code,
            tax_rate=line.tax_rate,
        )
        for line in lines
    }


def _require_valid(check: LineCheck, extra: Sequence[tuple[str, str, str]] = ()) -> ValidLines:
    """머리 정보 오류(`extra`)와 행 오류를 한 번에 422로. 없으면 저장할 행·합계."""
    items = [*extra, *((e.field, e.code, e.message) for e in check.errors)]
    valid = check.valid()
    if items or valid is None:
        raise err.validation_errors(items)
    return valid


# ---------------------------------------------------------------- 조회


def with_effective_status(query: ListQuery, now: datetime) -> ListQuery:
    """`effectiveStatus` 필터 조건의 컬럼을 이 요청 시각의 유효 상태 식으로 바꾼다(연산자·값은 파서 결과 그대로)."""
    expression = effective_status_expression(now)
    filters = tuple(
        replace(cond, field=replace(cond.field, column=expression))
        if cond.name == EFFECTIVE_STATUS_FILTER
        else cond
        for cond in query.filters
    )
    return replace(query, filters=filters)


def list_quotations(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[Quotation], int]:
    now, _ = _now_actor(session)
    rows, total = QUOTATION_SCOPE.list_page(
        session, with_effective_status(query, now), authorization
    )
    return [obj for obj, _ in rows], total


def get_quotation(
    session: Session, quotation_id: UUID, authorization: iam.Authorization
) -> Quotation:
    obj, _ = QUOTATION_SCOPE.get(session, quotation_id, authorization)
    return obj  # type: ignore[no-any-return]


def find_revision(session: Session, quotation_id: UUID, revision_no: int) -> QuotationRevision:
    revision = session.scalars(
        select(QuotationRevision).where(
            QuotationRevision.quotation_id == quotation_id,
            QuotationRevision.revision_no == revision_no,
        )
    ).one_or_none()
    if revision is None:
        raise iam.not_found()
    return revision


def get_revision(
    session: Session, quotation_id: UUID, revision_no: int, authorization: iam.Authorization
) -> RevisionTarget:
    quotation = get_quotation(session, quotation_id, authorization)
    revision = find_revision(session, quotation.id, revision_no)
    link = sales.opportunity_links(session, [quotation.opportunity_id])[quotation.opportunity_id]
    return RevisionTarget(quotation, revision, link)


def revisions_of(session: Session, quotation_id: UUID) -> list[QuotationRevision]:
    return list(
        session.scalars(
            select(QuotationRevision)
            .where(QuotationRevision.quotation_id == quotation_id)
            .order_by(QuotationRevision.revision_no.desc())
        ).all()
    )


def count_visible(session: Session, authorization: iam.Authorization, **filters: Any) -> int | None:
    """`/quotations?<filters>`의 `total`과 같은 값(조회자 범위). 읽기 권한이 없으면 None(api §5 relatedCounts)."""
    if not authorization.has("quotation.read"):
        return None
    scope = QUOTATION_SCOPE.resolve(authorization)
    stmt = select(func.count()).select_from(Quotation).where(scope.condition)
    for name, value in filters.items():
        stmt = stmt.where(getattr(Quotation, name) == value)
    return int(session.scalar(stmt) or 0)


def lineage_of_opportunity(session: Session, opportunity_id: UUID) -> Quotation | None:
    return session.scalars(
        select(Quotation).where(Quotation.opportunity_id == opportunity_id)
    ).one_or_none()


# ---------------------------------------------------------------- 계산 미리보기


def _amount(value: Any, minor_unit: int | None) -> str | None:
    if value is None or minor_unit is None:
        return None
    return format_decimal(value, minor_unit)


def calculate(
    session: Session, authorization: iam.Authorization, body: QuotationCalculateIn
) -> QuotationCalculateOut:
    """저장 없는 미리보기. 저장과 같은 `check_lines`. 편집 중인 개정을 주면 그 개정의 행 스냅샷을 쓴다."""
    head: list[tuple[str, str, str]] = []
    existing: dict[UUID, ExistingLine] = {}
    raw_qid, raw_rev = body.quotation_id, body.revision_no
    if raw_qid is not None or raw_rev is not None:
        existing = _calculate_context(session, authorization, raw_qid, raw_rev, head)
    currency = company_currency(session)
    check = check_lines(
        session, currency=currency, lines=body.lines, extras=body.model_extra, existing=existing
    )
    minor_unit = check.pricing.minor_unit
    errors = [FieldError(field=f, code=c, message=m) for f, c, m in head] + list(check.errors)
    has_errors = bool(errors)
    return QuotationCalculateOut(
        currency=currency,
        rounding_mode=ROUNDING_MODE,
        tax_calc_mode=TAX_CALC_MODE,
        lines=[
            CalculatedLine(
                product_id=row.product_id,
                quantity=row.quantity,
                unit_price=row.unit_price,
                discount_rate=row.discount_rate,
                tax_rate=row.tax_rate,
                line_net=_amount(row.line_net, minor_unit),
                line_tax=_amount(row.line_tax, minor_unit),
                line_total=_amount(row.line_total, minor_unit),
            )
            for row in check.rows
        ],
        subtotal=None if has_errors else _amount(check.subtotal, minor_unit),
        tax_total=None if has_errors else _amount(check.tax_total, minor_unit),
        grand_total=None if has_errors else _amount(check.grand_total, minor_unit),
        errors=errors,
    )


def _calculate_context(
    session: Session,
    authorization: iam.Authorization,
    raw_qid: Any,
    raw_rev: Any,
    head: list[tuple[str, str, str]],
) -> dict[UUID, ExistingLine]:
    try:
        qid = UUID(raw_qid) if isinstance(raw_qid, str) else None
    except ValueError:
        qid = None
    rev = raw_rev if isinstance(raw_rev, int) and not isinstance(raw_rev, bool) else None
    if qid is None:
        head.append(("quotationId", "INVALID_VALUE", "견적을 찾을 수 없습니다."))
        return {}
    if rev is None or rev < 1:
        head.append(("revisionNo", "INVALID_VALUE", "개정 번호를 확인해 주세요."))
        return {}
    found = session.execute(
        QUOTATION_SCOPE.select(authorization, "quotation.create").where(Quotation.id == qid)
    ).one_or_none()
    if found is None:
        head.append(("quotationId", "INVALID_VALUE", "견적을 찾을 수 없습니다."))
        return {}
    revision = session.scalars(
        select(QuotationRevision).where(
            QuotationRevision.quotation_id == qid, QuotationRevision.revision_no == rev
        )
    ).one_or_none()
    if revision is None:
        head.append(("revisionNo", "INVALID_VALUE", "개정 번호를 확인해 주세요."))
        return {}
    return _existing(revision_lines(session, revision.id))


# ---------------------------------------------------------------- 생성


def _new_revision(
    *,
    quotation_id: UUID,
    revision_no: int,
    currency: str,
    valid_until: date,
    expires_at: datetime,
    terms: str | None,
    totals: tuple[Decimal, Decimal, Decimal],
    copied_from: QuotationRevision | None = None,
) -> QuotationRevision:
    return QuotationRevision(
        quotation_id=quotation_id,
        revision_no=revision_no,
        copied_from_revision_id=copied_from.id if copied_from is not None else None,
        status=DRAFT,
        currency=currency,
        valid_until=valid_until,
        expires_at=expires_at,
        subtotal=totals[0],
        tax_total=totals[1],
        grand_total=totals[2],
        rounding_mode=ROUNDING_MODE,
        tax_calc_mode=TAX_CALC_MODE,
        terms=terms,
    )


def create_quotation(
    session: Session, authorization: iam.Authorization, body: QuotationCreateIn
) -> Quotation:
    """`POST /quotations`: 계보 + 개정 1(DRAFT) + 행. 견적 번호는 마지막에 결번 없이 발급한다."""
    link = sales.resolve_opportunity(session, authorization, body.opportunity_id)
    if link is None or not row_level(authorization, "quotation.create", link.owner_user_id):
        raise iam.not_found()
    now, _ = _now_actor(session)
    zone = _zone(session)
    currency = company_currency(session)

    # 입력 검증(DB 조회 포함)은 잠금·채번 전에 모두 모은다 — 오류는 한 번에 422
    errors: list[tuple[str, str, str]] = []
    _check_valid_until(errors, body.valid_until, now, zone)
    check = check_lines(session, currency=currency, lines=body.lines, extras=body.model_extra)
    valid = _require_valid(check, errors)

    # 잠금: account FOR SHARE → opportunity FOR SHARE (rules §3.1·§3.2)
    customer.lock_linkable_account(session, link.account_id)
    locked = sales.lock_opportunity_shared(session, link.id)
    if locked.status != OPEN:
        raise err.opportunity_closed()
    existing = lineage_of_opportunity(session, locked.id)
    if existing is not None:
        raise err.second_lineage(existing, visible=_visible(session, authorization, existing))
    contact_id = body.contact_id
    if "contact_id" not in body.model_fields_set:
        contact_id = _opportunity_contact(session, locked.id)
    if contact_id is not None:
        customer.check_linkable_contact(
            session, account_id=locked.account_id, contact_id=contact_id
        )

    # 채번은 잠금 순서의 마지막(number_sequence FOR UPDATE). 롤백되면 번호도 돌아간다(결번 없음)
    quote_number = iam.allocate_gapless_number(session, iam.DocType.QUOTATION)
    expires_at = expires_at_of(body.valid_until, zone)
    quotation = Quotation(
        quote_number=quote_number,
        opportunity_id=locked.id,
        account_id=locked.account_id,
        contact_id=contact_id,
        latest_revision_no=1,
        latest_status=DRAFT,
        latest_expires_at=expires_at,
        latest_subtotal=valid.subtotal,
        latest_grand_total=valid.grand_total,
        owner_user_id=locked.owner_user_id,
    )
    try:
        with session.begin_nested():
            session.add(quotation)
            session.flush()
    except IntegrityError as exc:
        if LINEAGE_UNIQUE not in str(exc.orig):
            raise
        # 같은 기회의 동시 생성: 먼저 커밋된 계보가 이긴다. 이 요청은 롤백되고 번호도 돌아간다
        winner = lineage_of_opportunity(session, locked.id)
        visible = winner is not None and _visible(session, authorization, winner)
        raise err.second_lineage(winner, visible=visible) from None
    revision = _new_revision(
        quotation_id=quotation.id,
        revision_no=1,
        currency=currency,
        valid_until=body.valid_until,
        expires_at=expires_at,
        terms=_text(body.terms),
        totals=(valid.subtotal, valid.tax_total, valid.grand_total),
    )
    session.add(revision)
    session.flush()
    _insert_lines(session, revision, valid.lines)
    _history(session, revision, from_status=None)
    session.flush()
    record_audit(
        session,
        "quotation.create",
        quotation,
        context=AuditContext(
            extra={"revisionNo": 1, "lineCount": len(valid.lines), "currency": currency}
        ),
    )
    return quotation


def _opportunity_contact(session: Session, opportunity_id: UUID) -> UUID | None:
    return sales.opportunity_primary_contact(session, opportunity_id)


def _visible(session: Session, authorization: iam.Authorization, quotation: Quotation) -> bool:
    return bool(count_visible(session, authorization, id=quotation.id))


# ---------------------------------------------------------------- DRAFT 편집


def load_revision_for_edit(
    session: Session,
    authorization: iam.Authorization,
    quotation_id: UUID,
    revision_no: int,
    *,
    lock_account: bool = False,
    permission: str = "quotation.create",
) -> RevisionTarget:
    """편집·전이 대상: 행위 권한 범위(범위 밖 404) → (담당자 변경) account FOR SHARE → opportunity FOR SHARE →
    quotation FOR UPDATE → 잠근 뒤 범위 재확인 → quotation_revision FOR UPDATE."""
    found, _ = QUOTATION_SCOPE.get(session, quotation_id, authorization, permission)
    if lock_account:
        customer.lock_linkable_account(session, found.account_id)
    link = sales.lock_opportunity_shared(session, found.opportunity_id)
    if lock_row(session, Quotation, quotation_id, LockMode.UPDATE) is None:
        raise iam.not_found()
    quotation, _ = QUOTATION_SCOPE.get(session, quotation_id, authorization, permission)
    revision = find_revision(session, quotation.id, revision_no)
    locked = lock_row(session, QuotationRevision, revision.id, LockMode.UPDATE)
    if locked is None:  # pragma: no cover - 같은 트랜잭션에서 방금 읽었다
        raise iam.not_found()
    return RevisionTarget(quotation, locked, link)


def _check_editable(target: RevisionTarget) -> None:
    if target.revision.revision_no != target.quotation.latest_revision_no:
        raise err.not_latest(target.quotation)
    if target.revision.status != DRAFT:
        raise err.not_editable()
    if target.opportunity.status != OPEN:
        raise err.opportunity_closed()


def _touch(session: Session, revision: QuotationRevision) -> None:
    """개정 `version`을 명시적으로 1 올린다(api §7 "라인 변경은 개정 version을 명시적으로 1 올린다")."""
    now, actor = _now_actor(session)
    revision.updated_at = now
    revision.updated_by = actor
    flag_modified(revision, "updated_at")


def update_revision(
    session: Session, target: RevisionTarget, body: QuotationRevisionPatchIn
) -> RevisionTarget:
    """DRAFT 머리 정보(유효일·거래 조건·고객 담당자). 보낸 필드만."""
    _check_editable(target)
    quotation, revision = target.quotation, target.revision
    sent = body.model_fields_set
    now, _ = _now_actor(session)
    zone = _zone(session)
    errors: list[tuple[str, str, str]] = []
    if "valid_until" in sent:
        if body.valid_until is None:
            errors.append(("validUntil", "REQUIRED", "유효일은 지울 수 없습니다."))
        else:
            _check_valid_until(errors, body.valid_until, now, zone)
    if errors:
        raise err.validation_errors(errors)

    extra: dict[str, object] = {"quotationId": str(quotation.id), "part": "header"}
    if "contact_id" in sent and body.contact_id != quotation.contact_id:
        if body.contact_id is not None:
            customer.check_linkable_contact(
                session, account_id=quotation.account_id, contact_id=body.contact_id
            )
        extra["contactId"] = [_str(quotation.contact_id), _str(body.contact_id)]
        quotation.contact_id = body.contact_id
    if "valid_until" in sent and body.valid_until is not None:
        revision.valid_until = body.valid_until
        revision.expires_at = expires_at_of(body.valid_until, zone)
    if "terms" in sent:
        revision.terms = _text(body.terms)
    _touch(session, revision)
    _sync_latest(quotation, revision)
    # 변경 필드 diff는 flush 전에 읽는다(감사 헬퍼는 세션 변경 이력으로 diff를 만든다)
    record_audit(session, "quotation.revision_update", revision, context=AuditContext(extra=extra))
    session.flush()
    return target


def _str(value: UUID | None) -> str | None:
    return None if value is None else str(value)


def replace_lines(
    session: Session, target: RevisionTarget, body: QuotationLinesIn
) -> RevisionTarget:
    """DRAFT 라인 일괄 교체. 서버가 다시 계산한 합계를 개정·계보 파생 값에 저장한다."""
    _check_editable(target)
    quotation, revision = target.quotation, target.revision
    old_lines = revision_lines(session, revision.id)
    check = check_lines(
        session,
        currency=revision.currency,
        lines=body.lines,
        extras=body.model_extra,
        existing=_existing(old_lines),
    )
    valid = _require_valid(check)

    old_count = len(old_lines)
    for line in old_lines:
        session.delete(line)
    session.flush()  # 삭제를 먼저 — 같은 (revision_id, line_no)·유지 행 id로 다시 넣는다
    _insert_lines(session, revision, valid.lines)
    revision.subtotal = valid.subtotal
    revision.tax_total = valid.tax_total
    revision.grand_total = valid.grand_total
    _touch(session, revision)
    _sync_latest(quotation, revision)
    record_audit(
        session,
        "quotation.revision_update",
        revision,
        context=AuditContext(
            extra={
                "quotationId": str(quotation.id),
                "part": "lines",
                "lineCount": [old_count, len(valid.lines)],
            }
        ),
    )
    session.flush()
    return target


# ---------------------------------------------------------------- 새 개정


def load_quotation_for_revise(
    session: Session, authorization: iam.Authorization, quotation_id: UUID
) -> QuotationTarget:
    found, _ = QUOTATION_SCOPE.get(session, quotation_id, authorization, "quotation.create")
    link = sales.lock_opportunity_shared(session, found.opportunity_id)
    if lock_row(session, Quotation, quotation_id, LockMode.UPDATE) is None:
        raise iam.not_found()
    quotation, _ = QUOTATION_SCOPE.get(session, quotation_id, authorization, "quotation.create")
    return QuotationTarget(quotation, link)


def revise(session: Session, target: QuotationTarget, body: ReviseIn) -> Quotation:
    """최신 개정을 복사해 새 DRAFT. 행·세율·유효일·거래 조건을 그대로 복사한다.

    원본: 종결(REJECTED·WITHDRAWN·DECLINED·EXPIRED) 그대로, SENT는 즉시 개정(같은 트랜잭션에서 WITHDRAWN, 사유 =
    `reason`), 만료본(PENDING_APPROVAL·APPROVED·SENT, `now >= expires_at`)은 만료를 기록한 뒤 복사한다. 원본 종결을
    먼저 flush한 뒤 새 개정을 삽입한다(부분 유일 인덱스, rules §11). 판정은 `transition_rules.revise_reason`."""
    from chz_crm.modules.quotation.application import transition_rules as rules
    from chz_crm.modules.quotation.application import transitions

    quotation = target.quotation
    reason = _text(body.reason)
    if reason is None:
        raise err.validation_errors([("reason", "REASON_REQUIRED", "사유를 입력해 주세요.")])
    if body.from_revision_no != quotation.latest_revision_no:
        source_exists = session.scalar(
            select(QuotationRevision.id).where(
                QuotationRevision.quotation_id == quotation.id,
                QuotationRevision.revision_no == body.from_revision_no,
            )
        )
        if source_exists is None:
            raise err.validation_errors(
                [("fromRevisionNo", "INVALID_VALUE", "없는 개정 번호입니다.")]
            )
        raise err.not_latest(quotation)
    if target.opportunity.status != OPEN:
        raise err.opportunity_closed()
    source = find_revision(session, quotation.id, body.from_revision_no)
    source = lock_row(session, QuotationRevision, source.id, LockMode.UPDATE) or source
    now, actor = _now_actor(session)
    facts = transitions.facts_of(
        quotation,
        source,
        opportunity_open=True,
        stage_allows_send=True,
        actor=actor,
        now=now,
    )
    if rules.revise_reason(facts) is not None:
        raise err.not_revisable(source.status)

    # 원본을 먼저 종결하고 flush한 뒤 새 개정을 삽입한다(부분 유일 인덱스가 걸린 연속 변경, rules §11)
    original_status = source.status
    if rules.needs_expiry_record(source.status, source.expires_at, now):
        transitions.record_expiry(session, quotation, source)
    elif source.status == SENT:
        transitions.withdraw(session, quotation, source, reason, extra={"immediateRevision": True})
    session.flush()
    copied = revision_lines(session, source.id)
    revision = _new_revision(
        quotation_id=quotation.id,
        revision_no=quotation.latest_revision_no + 1,
        currency=source.currency,
        valid_until=source.valid_until,
        expires_at=source.expires_at,
        terms=source.terms,
        totals=(source.subtotal, source.tax_total, source.grand_total),
        copied_from=source,
    )
    session.add(revision)
    session.flush()
    for line in copied:
        session.add(
            QuotationLine(
                revision_id=revision.id,
                line_no=line.line_no,
                product_id=line.product_id,
                product_code=line.product_code,
                product_name=line.product_name,
                description=line.description,
                uom_code=line.uom_code,
                quantity=line.quantity,
                unit_price=line.unit_price,
                discount_rate=line.discount_rate,
                line_net=line.line_net,
                tax_rate=line.tax_rate,
                line_tax=line.line_tax,
            )
        )
    _history(session, revision, from_status=None, reason=reason)
    _sync_latest(quotation, revision)
    session.flush()
    record_audit(
        session,
        "quotation.revise",
        quotation,
        context=AuditContext(
            reason=reason,
            extra={
                "fromRevisionNo": source.revision_no,
                "revisionNo": revision.revision_no,
                "sourceStatus": original_status,
            },
        ),
    )
    return quotation
