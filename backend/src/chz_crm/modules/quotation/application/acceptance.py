"""견적 수락 트랜잭션 (V6 C-10, dm §3.3 수락, rules §3·§4·§7, FR D2·D6·인수 기준 D).

한 트랜잭션(하나라도 실패하면 전체 롤백 — 수락·Won·수주 요청 셋 다 없다):
1. 잠금 `account FOR SHARE`(담당자 비활성화와 경합) → `opportunity FOR UPDATE` → `quotation FOR UPDATE` →
   `quotation_revision FOR UPDATE` (rules §3.1·§3.2 수락 트랜잭션).
2. 업무 멱등(`acceptance_input_hash`, rules §7): 이미 수락된 개정에 같은 정규화 입력 → 첫 결과(200, 새 기록 없음),
   다른 입력 → 409 `ALREADY_ACCEPTED`. 명령 실행기의 업무 멱등 단계라 `If-Match`보다 먼저다(옛 버전으로 재시도 가능).
3. 상태 판정(`transition_rules.block_reason(ACCEPT)` — availableActions와 같은 함수): 최신·SENT·만료 전·진행 기회.
   만료면 만료를 기록하고 409 `QUOTATION_EXPIRED`(거부 + 커밋).
4. 증빙 검증(모든 필드 오류를 한 번에 422).
5. 개정 ACCEPTED(조건부 갱신 = 잠금 + version) + 계보 `accepted_revision_id` + 상태 이력·감사 →
   `sales.public.mark_won`(won_amount = 공급가액 합) → `QUOTATION_ACCEPTED_HANDLER`(연동: 수주 요청 + Outbox).
판정 시각은 서버 기록 시각(요청의 Clock) — 기록 시각은 소급할 수 없다(V-11).
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application import errors as err
from chz_crm.modules.quotation.application import transition_rules as rules
from chz_crm.modules.quotation.application import transitions
from chz_crm.modules.quotation.application.access import QUOTATION_SCOPE
from chz_crm.modules.quotation.application.dto import QuotationAcceptIn
from chz_crm.modules.quotation.application.quotations import (
    RevisionTarget,
    _now_actor,
    _text,
    find_revision,
    revision_lines,
)
from chz_crm.modules.quotation.infrastructure.models import (
    ACCEPTED,
    Quotation,
    QuotationRevision,
)
from chz_crm.modules.sales import public as sales
from chz_crm.shared.hashing import input_hash
from chz_crm.shared.locking import LockMode, lock_row
from chz_crm.shared.uow import Rejected

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")
_URL = re.compile(r"^https?://[^\s/?#]+\.[^\s/?#]+(?:[/?#]\S*)?$", re.IGNORECASE)


def load_for_accept(
    session: Session, authorization: iam.Authorization, quotation_id: UUID, revision_no: int
) -> RevisionTarget:
    """행위 권한(`quotation.accept`) 범위(밖 = 404) → account FOR SHARE → opportunity FOR UPDATE → quotation FOR UPDATE
    → 잠근 뒤 범위 재확인 → quotation_revision FOR UPDATE."""
    found, _ = QUOTATION_SCOPE.get(session, quotation_id, authorization, "quotation.accept")
    customer.lock_linkable_account(session, found.account_id)
    link = sales.lock_opportunity_for_update(session, found.opportunity_id)
    if lock_row(session, Quotation, quotation_id, LockMode.UPDATE) is None:
        raise iam.not_found()
    quotation, _ = QUOTATION_SCOPE.get(session, quotation_id, authorization, "quotation.accept")
    revision = find_revision(session, quotation.id, revision_no)
    locked = lock_row(session, QuotationRevision, revision.id, LockMode.UPDATE)
    if locked is None:  # pragma: no cover - 같은 트랜잭션에서 방금 읽었다
        raise iam.not_found()
    return RevisionTarget(quotation, locked, link)


# ---------------------------------------------------------------- 정규화·업무 멱등


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC)


def normalized_input(body: QuotationAcceptIn) -> dict[str, Any]:
    """업무 멱등 비교 입력(정규화): 공백 정리, 시각은 UTC, 빈 메모 = null."""
    accepted_at = body.customer_accepted_at
    return {
        "contactId": str(body.contact_id),
        "channel": body.channel,
        "channelNote": _text(body.channel_note),
        "customerAcceptedAt": (
            _utc(accepted_at).isoformat() if accepted_at.tzinfo is not None else None
        ),
        "evidenceRef": _text(body.evidence_ref),
    }


def acceptance_hash(body: QuotationAcceptIn) -> str:
    return input_hash(normalized_input(body))


def replay(
    session: Session,
    authorization: iam.Authorization,
    target: RevisionTarget,
    body: QuotationAcceptIn,
) -> RevisionTarget | None:
    """이미 수락된 개정이면: 같은 입력 → 그대로(첫 결과 재반환, 권한은 앞 단계가 다시 확인했다), 다른 입력 → 409."""
    revision = target.revision
    if revision.status != ACCEPTED:
        return None
    if revision.acceptance_input_hash == acceptance_hash(body):
        return target
    raise err.already_accepted(target.quotation)


# ---------------------------------------------------------------- 증빙 검증


def evidence_errors(
    session: Session,
    quotation: Quotation,
    revision: QuotationRevision,
    body: QuotationAcceptIn,
    now: datetime,
) -> list[tuple[str, str, str]]:
    """증빙 필드 오류(모두 모은다, FR 인수 기준 D)."""
    errors: list[tuple[str, str, str]] = []
    if not customer.is_active_contact_of(
        session, account_id=quotation.account_id, contact_id=body.contact_id
    ):
        errors.append(("contactId", "INVALID_CHOICE", "이 고객의 활성 담당자를 선택해 주세요."))
    if body.channel == "OTHER" and _text(body.channel_note) is None:
        errors.append(("channelNote", "REQUIRED", "기타 채널은 사유를 입력해 주세요."))
    accepted_at = body.customer_accepted_at
    sent_at = revision.sent_at
    if (
        accepted_at.tzinfo is None
        or accepted_at > now
        or (sent_at is not None and accepted_at < sent_at)
    ):
        errors.append(
            (
                "customerAcceptedAt",
                "ACCEPTED_AT_OUT_OF_RANGE",
                "실제 수락 시각은 발송 시각 이후, 현재 이전이어야 합니다(시간대 포함).",
            )
        )
    ref = _text(body.evidence_ref)
    if ref is None:
        errors.append(
            ("evidenceRef", "EVIDENCE_REF_REQUIRED", "증빙 문서 번호나 URL을 입력해 주세요.")
        )
    elif _CONTROL.search(ref) or (
        ref.lower().startswith(("http://", "https://")) and not _URL.match(ref)
    ):
        errors.append(
            (
                "evidenceRef",
                "INVALID_FORMAT",
                "증빙 참조는 한 줄의 문서 번호나 올바른 URL이어야 합니다.",
            )
        )
    return errors


# ---------------------------------------------------------------- 수락


def accept(
    session: Session,
    authorization: iam.Authorization,
    target: RevisionTarget,
    body: QuotationAcceptIn,
    *,
    hooks: Any,
) -> RevisionTarget | Rejected:
    from chz_crm.modules.quotation.public import QUOTATION_ACCEPTED_HANDLER

    now, actor = _now_actor(session)
    quotation, revision = target.quotation, target.revision
    facts = transitions.facts_of(
        quotation,
        revision,
        opportunity_open=target.opportunity.status == "OPEN",
        stage_allows_send=True,
        actor=actor,
        now=now,
    )
    reason = rules.block_reason(rules.ACCEPT, facts)
    if reason is not None:
        return transitions.refuse(session, target, reason, ())
    errors = evidence_errors(session, quotation, revision, body, now)
    if errors:
        raise err.validation_errors(errors)
    if hooks is None:  # pragma: no cover - 앱은 항상 레지스트리를 둔다(필수 훅)
        raise RuntimeError("훅 레지스트리 없이 수락할 수 없다(QUOTATION_ACCEPTED_HANDLER 필수)")

    revision.accepted_contact_id = body.contact_id
    revision.acceptance_channel = body.channel
    revision.acceptance_channel_note = _text(body.channel_note)
    revision.acceptance_evidence_ref = _text(body.evidence_ref)
    revision.customer_accepted_at = body.customer_accepted_at
    revision.accepted_recorded_at = now
    revision.accepted_recorded_by = actor
    revision.acceptance_input_hash = acceptance_hash(body)
    quotation.accepted_revision_id = revision.id
    transitions.move(
        session,
        quotation,
        revision,
        ACCEPTED,
        action=rules.ACCEPT,
        extra={"channel": body.channel, "opportunityId": str(quotation.opportunity_id)},
    )
    sales.mark_won(
        session,
        quotation.opportunity_id,
        won_quotation_revision_id=revision.id,
        won_amount=revision.subtotal,
    )
    event = accepted_event(session, quotation, revision, actor)
    for handler in hooks.implementations(QUOTATION_ACCEPTED_HANDLER):
        handler.handle(session, event)
    session.flush()
    return target


def accepted_event(
    session: Session, quotation: Quotation, revision: QuotationRevision, actor: UUID
) -> Any:
    from chz_crm.modules.quotation.public import AcceptedLine, QuotationAccepted

    if revision.customer_accepted_at is None or revision.accepted_recorded_at is None:
        raise RuntimeError("수락 기록 전 이벤트")  # pragma: no cover
    return QuotationAccepted(
        quotation_id=quotation.id,
        quote_number=quotation.quote_number,
        revision_id=revision.id,
        revision_no=revision.revision_no,
        revision_version=revision.version,
        opportunity_id=quotation.opportunity_id,
        account_id=quotation.account_id,
        currency=revision.currency,
        subtotal=revision.subtotal,
        tax_total=revision.tax_total,
        grand_total=revision.grand_total,
        rounding_mode=revision.rounding_mode,
        tax_calc_mode=revision.tax_calc_mode,
        valid_until=revision.valid_until,
        acceptance_channel=revision.acceptance_channel or "",
        customer_accepted_at=revision.customer_accepted_at,
        accepted_recorded_at=revision.accepted_recorded_at,
        accepted_by=actor,
        lines=tuple(
            AcceptedLine(
                line_no=line.line_no,
                product_id=line.product_id,
                product_code=line.product_code,
                product_name=line.product_name,
                uom_code=line.uom_code,
                quantity=line.quantity,
                unit_price=line.unit_price,
                discount_rate=line.discount_rate,
                line_net=line.line_net,
                tax_rate=line.tax_rate,
                line_tax=line.line_tax,
            )
            for line in revision_lines(session, revision.id)
        ),
    )
