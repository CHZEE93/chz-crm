"""견적 개정 상태 전이·만료 기록 (V6 C-09, data-model §3.3 전이표·만료, rules §3·§5·§11).

- 행위: submit·approve·reject·send·decline·withdraw (accept는 C-10). 판정은 `transition_rules.block_reason` —
  `availableActions`와 같은 함수.
- 잠금 (rules §3.1·§3.2): `opportunity FOR SHARE`(Lost·단계 변경 `FOR UPDATE`와 경합) → `quotation FOR UPDATE`(파생 값
  `latest_*` 갱신) → `quotation_revision FOR UPDATE`. 잠근 뒤 다시 읽은 상태로 판정하고, 갱신은 `version` 조건부
  (`UPDATE … WHERE id = ? AND version = ?`)라 같은 개정의 동시 전이는 하나만 성공한다(뒤 요청은 잠금 대기 후 바뀐
  상태를 보고 409).
- **만료**(dm §3.3, rules §5 방식 A): 만료된 최신 개정(PENDING_APPROVAL·APPROVED·SENT, `now >= expires_at`)에 첫 변경
  명령이 오면 만료를 1회 기록(상태 EXPIRED, 효력 = `expires_at`, 기록 = now, 이력·감사)하고 `Rejected`를 돌려준다 —
  Unit of Work가 만료 기록만 커밋하고(멱등 `IN_PROGRESS` 행은 지운다) API가 409 `QUOTATION_EXPIRED`로 바꾼다.
  이미 기록된 EXPIRED에 다시 오면 기록 없이 같은 409. 새 개정·기회 Lost는 같은 트랜잭션에서 기록하고 계속한다.
- 업무 시각은 요청의 Clock 하나(`scope_of(session).now`).
"""

from __future__ import annotations

import logging
from collections.abc import Sequence
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.catalog import public as catalog
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application import errors as err
from chz_crm.modules.quotation.application import transition_rules as rules
from chz_crm.modules.quotation.application.dto import QuotationSendIn
from chz_crm.modules.quotation.application.quotations import (
    RevisionTarget,
    _now_actor,
    _sync_latest,
    _text,
    load_revision_for_edit,
    revision_lines,
)
from chz_crm.modules.quotation.domain.pricing import LineInput, calculate_quotation
from chz_crm.modules.quotation.infrastructure.models import (
    EXPIRED,
    Quotation,
    QuotationLine,
    QuotationRevision,
    QuotationStatusHistory,
    mark_expiry_fact,
)
from chz_crm.modules.sales import public as sales
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.context import current_trace_id
from chz_crm.shared.model import new_id
from chz_crm.shared.uow import Rejected

logger = logging.getLogger(__name__)

SUBMIT = rules.SUBMIT
APPROVE = rules.APPROVE
REJECT = rules.REJECT
SEND = rules.SEND
DECLINE = rules.DECLINE
WITHDRAW = rules.WITHDRAW

#: 기회 Lost 자동 철회의 이력 사유(DE A-4 "기회 Lost 사유 참조"는 감사 context에 손실 사유 코드로 남는다)
LOST_WITHDRAW_REASON = "기회 Lost"


# ---------------------------------------------------------------- 판정 입력


def submit_problems_of(
    revision: QuotationRevision,
    lines: Sequence[QuotationLine],
    products: dict[UUID, catalog.ProductState],
    now: datetime,
) -> list[rules.SubmitProblem]:
    """제출 검증(모두 모은다): 유효일 경과, 라인 0건, 비활성·선택 불가 품목(개정 복사 행 포함), 저장 금액 = 재계산값."""
    problems: list[rules.SubmitProblem] = []
    if now >= revision.expires_at:
        problems.append(
            rules.SubmitProblem(
                "validUntil",
                rules.VALID_UNTIL_PASSED,
                "유효일이 지났습니다. 유효일을 오늘 이후로 고친 뒤 제출해 주세요.",
            )
        )
    if not lines:
        problems.append(rules.SubmitProblem("lines", "REQUIRED", "품목을 1개 이상 추가해 주세요."))
        return problems
    for index, line in enumerate(lines):
        product = products.get(line.product_id)
        if product is None or not product.is_selectable:
            problems.append(
                rules.SubmitProblem(
                    f"lines[{index}].productId",
                    rules.INACTIVE_PRODUCT,
                    "비활성이거나 선택할 수 없는 품목입니다. 대체하거나 제거해 주세요.",
                )
            )
    pricing = _pricing_of(revision, lines)
    if pricing.errors:
        problems.extend(rules.SubmitProblem(e.field, e.code, e.message) for e in pricing.errors)
    return problems


def _pricing_of(revision: QuotationRevision, lines: Sequence[QuotationLine]) -> Any:
    return calculate_quotation(
        revision.currency,
        [
            LineInput(
                quantity=line.quantity,
                unit_price=line.unit_price,
                discount_rate=line.discount_rate,
                tax_rate=line.tax_rate,
            )
            for line in lines
        ],
    )


def _money_text(value: Decimal) -> str:
    return format(value.quantize(Decimal("0.0001")), "f")


def amount_mismatch(
    revision: QuotationRevision, lines: Sequence[QuotationLine]
) -> dict[str, str] | None:
    """저장 금액 ≠ 재계산값이면 로그용 합계(고정 4자리 문자열), 같으면 None.

    서버만 금액을 쓰므로 어긋나면 데이터 무결성 문제다(사용자가 고칠 수 없다). 사용자 검증 문제가 아니라
    `availableActions` 사유에 넣지 않는다. 실제 제출 요청만 500으로 드러낸다.
    """
    pricing = _pricing_of(revision, lines)
    if pricing.errors:
        return None  # 한도 초과 등은 사용자 검증 문제(submit_problems_of)
    stored = [(line.line_net, line.line_tax) for line in lines]
    computed = [(p.line_net, p.line_tax) for p in pricing.lines]
    totals = (revision.subtotal, revision.tax_total, revision.grand_total)
    recomputed = (pricing.subtotal, pricing.tax_total, pricing.grand_total)
    if stored == computed and totals == recomputed:
        return None
    return {
        "storedSubtotal": _money_text(totals[0]),
        "storedTaxTotal": _money_text(totals[1]),
        "storedGrandTotal": _money_text(totals[2]),
        "recomputedSubtotal": _money_text(recomputed[0]),
        "recomputedTaxTotal": _money_text(recomputed[1]),
        "recomputedGrandTotal": _money_text(recomputed[2]),
    }


def facts_of(
    quotation: Quotation,
    revision: QuotationRevision,
    *,
    opportunity_open: bool,
    stage_allows_send: bool,
    actor: UUID,
    now: datetime,
    submit_problems: Sequence[rules.SubmitProblem] = (),
) -> rules.Facts:
    return rules.Facts(
        is_latest=revision.revision_no == quotation.latest_revision_no,
        status=revision.status,
        expired=rules.is_expired(revision.status, revision.expires_at, now),
        opportunity_open=opportunity_open,
        stage_allows_send=stage_allows_send,
        self_decision=revision.submitted_by is not None and revision.submitted_by == actor,
        submit_problems=submit_problems,
    )


# ---------------------------------------------------------------- 공통 기록


def _history(
    session: Session,
    revision: QuotationRevision,
    *,
    from_status: str,
    reason: str | None,
    effective_at: datetime,
    recorded_at: datetime,
    actor: UUID,
) -> QuotationStatusHistory:
    row = QuotationStatusHistory(
        id=new_id(),
        revision_id=revision.id,
        from_status=from_status,
        to_status=revision.status,
        reason=reason,
        actor_user_id=actor,
        effective_at=effective_at,
        recorded_at=recorded_at,
    )
    session.add(row)
    return row


def record_expiry(session: Session, quotation: Quotation, revision: QuotationRevision) -> None:
    """만료를 1회 영속화한다(dm §3.3). quotation·revision을 `FOR UPDATE`로 잡은 뒤, 만료본(`needs_expiry_record`)에만.

    거부 + 커밋에서 남을 수 있도록 바뀐 행을 사실 기록으로 표시한다(`mark_expiry_fact`)."""
    now, actor = _now_actor(session)
    from_status = revision.status
    revision.status = EXPIRED
    revision.expired_effective_at = revision.expires_at
    revision.expired_recorded_at = now
    _sync_latest(quotation, revision)
    history = _history(
        session,
        revision,
        from_status=from_status,
        reason=None,
        effective_at=revision.expires_at,
        recorded_at=now,
        actor=actor,
    )
    record_audit(
        session,
        "quotation.expire",
        revision,
        context=AuditContext(
            extra={
                "quotationId": str(quotation.id),
                "revisionNo": revision.revision_no,
                "fromStatus": from_status,
                "effectiveAt": revision.expires_at.isoformat(),
            }
        ),
    )
    session.flush()
    for obj in (quotation, revision, history):
        mark_expiry_fact(session, obj)


def move(
    session: Session,
    quotation: Quotation,
    revision: QuotationRevision,
    to_status: str,
    *,
    action: str,
    reason: str | None = None,
    extra: dict[str, object] | None = None,
) -> None:
    """전이 기록: 상태·이력·계보 파생 값·감사. quotation·revision을 `FOR UPDATE`로 잡고 판정을 마친 뒤 부른다."""
    now, actor = _now_actor(session)
    from_status = revision.status
    revision.status = to_status
    _sync_latest(quotation, revision)
    _history(
        session,
        revision,
        from_status=from_status,
        reason=reason,
        effective_at=now,
        recorded_at=now,
        actor=actor,
    )
    record_audit(
        session,
        f"quotation.{action}",
        revision,
        context=AuditContext(
            reason=reason,
            extra={
                "quotationId": str(quotation.id),
                "revisionNo": revision.revision_no,
                "fromStatus": from_status,
                **(extra or {}),
            },
        ),
    )
    session.flush()


def withdraw(
    session: Session,
    quotation: Quotation,
    revision: QuotationRevision,
    reason: str,
    *,
    extra: dict[str, object] | None = None,
) -> None:
    """→ WITHDRAWN(사유 = `close_reason`). 철회 행위·기회 Lost·즉시 개정이 같이 쓴다."""
    revision.close_reason = reason
    move(
        session,
        quotation,
        revision,
        rules.TRANSITIONS[WITHDRAW][1],
        action=WITHDRAW,
        reason=reason,
        extra=extra,
    )


# ---------------------------------------------------------------- 행위


def load_for_transition(
    session: Session,
    authorization: iam.Authorization,
    quotation_id: UUID,
    revision_no: int,
    permission: str,
) -> RevisionTarget:
    """행위 권한 범위(밖 = 404) → `opportunity FOR SHARE` → `quotation FOR UPDATE` → `quotation_revision FOR UPDATE`."""
    return load_revision_for_edit(
        session, authorization, quotation_id, revision_no, permission=permission
    )


def _expired_rejection() -> Rejected:
    return Rejected(
        code=rules.QUOTATION_EXPIRED,
        detail="유효기간이 지난 견적입니다. 새 개정을 작성해 주세요.",
        next_action="REVISE",
    )


def refuse(
    session: Session, target: RevisionTarget, reason: str, problems: Sequence[rules.SubmitProblem]
) -> Rejected:
    quotation, revision = target.quotation, target.revision
    if reason == rules.NOT_LATEST_REVISION:
        raise err.not_latest(quotation)
    if reason == rules.QUOTATION_EXPIRED:
        now, _ = _now_actor(session)
        if rules.needs_expiry_record(revision.status, revision.expires_at, now):
            record_expiry(session, quotation, revision)
            return _expired_rejection()
        raise _expired_rejection().to_api_error()  # 이미 기록됨 — 이력 추가 없이 같은 409
    if reason == rules.INVALID_STATE_TRANSITION:
        raise err.transition_not_allowed(revision.status, target.opportunity.status)
    if reason == rules.SELF_DECISION_FORBIDDEN:
        raise err.self_decision()
    if reason == rules.STAGE_NOT_ALLOWED:
        raise err.stage_not_allowed()
    raise err.validation_errors((p.field, p.code, p.message) for p in problems)


def apply(
    session: Session,
    authorization: iam.Authorization,
    target: RevisionTarget,
    action: str,
    body: Any,
) -> RevisionTarget | Rejected:
    """전이 하나. 거부는 예외(롤백), 만료 기록은 `Rejected`(커밋), 성공은 갱신된 대상."""
    now, actor = _now_actor(session)
    quotation, revision = target.quotation, target.revision
    problems: list[rules.SubmitProblem] = []
    lines: Sequence[QuotationLine] = []
    if action == SUBMIT:
        lines = revision_lines(session, revision.id)
        products = catalog.product_states(session, [line.product_id for line in lines])
        problems = submit_problems_of(revision, lines, products, now)
    facts = facts_of(
        quotation,
        revision,
        opportunity_open=target.opportunity.status == "OPEN",
        stage_allows_send=(
            sales.stage_allows_quote_send(session, quotation.opportunity_id)
            if action == SEND
            else True
        ),
        actor=actor,
        now=now,
        submit_problems=problems,
    )
    reason = rules.block_reason(action, facts)
    if reason is not None:
        return refuse(session, target, reason, problems)
    mismatch = amount_mismatch(revision, lines) if action == SUBMIT else None
    if mismatch is not None:
        # 사용자가 고칠 수 없는 무결성 문제 → ERROR 로그 + 500(롤백). availableActions 사유가 아니다. 개인정보 없음.
        logger.error(
            "quotation stored amounts differ from recalculation",
            extra={
                "fields": {
                    "event": "quotation.amount_mismatch",
                    "traceId": current_trace_id(),
                    "companyId": str(revision.company_id),
                    "quotationId": str(quotation.id),
                    "revisionId": str(revision.id),
                    "revisionNo": revision.revision_no,
                    **mismatch,
                }
            },
        )
        raise RuntimeError(
            f"quotation revision {revision.id}: stored amounts differ from recalculation"
        )

    to_status = rules.TRANSITIONS[action][1]
    if action == SUBMIT:
        revision.submitted_by = actor
        revision.submitted_at = now
        move(session, quotation, revision, to_status, action=action)
    elif action in (APPROVE, REJECT):
        text = _require_reason(body) if action == REJECT else None
        revision.decided_by = actor
        revision.decided_at = now
        revision.decision_reason = text
        move(session, quotation, revision, to_status, action=action, reason=text)
    elif action == SEND:
        _send(session, quotation, revision, body, now, actor)
    elif action == DECLINE:
        text = _require_reason(body)
        revision.close_reason = text
        move(session, quotation, revision, to_status, action=action, reason=text)
    elif action == WITHDRAW:
        withdraw(session, quotation, revision, _require_reason(body))
    else:  # pragma: no cover - 라우트가 정한 행위만 온다
        raise ValueError(action)
    return target


def _require_reason(body: Any) -> str:
    text = _text(body.reason)
    if text is None:  # 공백뿐인 사유(스키마는 길이만 본다)
        raise err.validation_errors([("reason", "REASON_REQUIRED", "사유를 입력해 주세요.")])
    return text


def _send(
    session: Session,
    quotation: Quotation,
    revision: QuotationRevision,
    body: QuotationSendIn,
    now: datetime,
    actor: UUID,
) -> None:
    sent_at = body.sent_at if body.sent_at is not None else now
    lower = revision.decided_at
    if sent_at.tzinfo is None or sent_at > now or (lower is not None and sent_at < lower):
        raise err.validation_errors(
            [
                (
                    "sentAt",
                    "OUT_OF_RANGE",
                    "발송 일시는 승인 시각 이후, 현재 이전이어야 합니다(시간대 포함).",
                )
            ]
        )
    channel = _text(body.channel)
    revision.sent_at = sent_at
    revision.sent_channel = channel
    revision.sent_recorded_by = actor
    move(
        session,
        quotation,
        revision,
        rules.TRANSITIONS[SEND][1],
        action=SEND,
        extra={"sentAt": sent_at.isoformat(), "channel": channel},
    )
