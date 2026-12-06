"""V6 견적 C-09 테스트 공용: 상태 준비(직접 기록), 전이 호출, 이력·감사 관찰. 가상 데이터.

준비는 업무 테이블에 직접 쓴다(테스트 데이터 — 전이 경로 자체는 각 테스트가 API로 부른다). 견적 소유자는 영업 담당자
`rep`, 제출자는 `rep`(그래서 영업 관리자 `manager`의 승인은 자기 결정이 아니다).
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from httpx import Response
from sqlalchemy import select

from chz_crm.modules.quotation.infrastructure.models import Quotation, QuotationRevision
from chz_crm.modules.sales.infrastructure.models import PipelineStage
from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity
from tests.conftest import T0
from tests.quotation.conftest import (
    QUOTES,
    Env,
    User,
    create_opportunity,
    create_product,
    create_quotation,
    if_match,
    line,
    raw,
)

BODIES: dict[str, Any] = {
    "submit": None,
    "approve": None,
    "reject": {"reason": "가격 재검토"},
    "send": {},
    "decline": {"reason": "고객 예산 부족"},
    "withdraw": {"reason": "조건 변경"},
}
ACTIONS = tuple(BODIES)
#: 저장 상태 → 허용 전이 (dm §3.3 전이표)
ALLOWED: dict[str, set[str]] = {
    "DRAFT": {"submit", "withdraw"},
    "PENDING_APPROVAL": {"approve", "reject", "withdraw"},
    "APPROVED": {"send", "withdraw"},
    "SENT": {"decline", "withdraw"},
}
RESULT = {
    "submit": "PENDING_APPROVAL",
    "approve": "APPROVED",
    "reject": "REJECTED",
    "send": "SENT",
    "decline": "DECLINED",
    "withdraw": "WITHDRAWN",
}
SUBMITTED = ("PENDING_APPROVAL", "APPROVED", "SENT", "REJECTED", "DECLINED", "ACCEPTED", "EXPIRED")
DECIDED = ("APPROVED", "SENT", "REJECTED", "DECLINED", "ACCEPTED")


def new_quote(env: Env, company: str = "A", owner: str = "rep", **fields: Any) -> dict[str, Any]:
    user = env.user(company, owner)
    product = create_product(env, company)
    return create_quotation(user, create_opportunity(user), lines=[line(product)], **fields)


def prepare(
    env: Env,
    quote: dict[str, Any],
    status: str,
    *,
    company: str = "A",
    submitter: str = "rep",
    stage: str = "PROPOSAL",
    expired: bool = False,
) -> None:
    """개정 1을 `status`로(제출·결정·발송 필드 포함), 기회를 `stage`로, `expired`면 만료 시각을 과거로."""
    rep = env.user(company, "rep")
    submitter_id = env.user(company, submitter).user_id
    decider_id = env.user(company, "manager").user_id
    if decider_id == submitter_id:  # pragma: no cover - 준비 규칙
        decider_id = rep.user_id

    def fn(s: Any) -> None:
        q = s.get(Quotation, UUID(quote["id"]))
        rev = s.scalars(
            select(QuotationRevision).where(
                QuotationRevision.quotation_id == q.id, QuotationRevision.revision_no == 1
            )
        ).one()
        rev.status = status
        if status in SUBMITTED:
            rev.submitted_by = submitter_id
            rev.submitted_at = T0 - timedelta(days=2)
        if status in DECIDED:
            rev.decided_by = decider_id
            rev.decided_at = T0 - timedelta(days=1)
        if status in ("SENT", "DECLINED", "ACCEPTED"):
            rev.sent_at = T0 - timedelta(hours=2)
            rev.sent_recorded_by = rep.user_id
        if status == "EXPIRED":
            rev.expired_effective_at = rev.expires_at
            rev.expired_recorded_at = T0
        if expired:
            rev.expires_at = T0 - timedelta(minutes=1)
            q.latest_expires_at = rev.expires_at
        q.latest_status = status
        opp = s.get(Opportunity, q.opportunity_id)
        opp.stage_id = s.scalar(select(PipelineStage.id).where(PipelineStage.stage_key == stage))

    env.run_as(rep.tenant, fn)


def revision(user: User, quote: dict[str, Any], revision_no: int = 1) -> dict[str, Any]:
    res = user.get(f"{QUOTES}/{quote['id']}/revisions/{revision_no}")
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


def actions_of(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {a["action"]: a for a in body["availableActions"]}


def act(
    user: User,
    quote: dict[str, Any],
    action: str,
    *,
    version: int | None = None,
    body: Any = "default",
    revision_no: int = 1,
    headers: dict[str, str] | None = None,
) -> Response:
    if version is None:
        version = revision(user, quote, revision_no)["version"]
    payload = BODIES[action] if body == "default" else body
    return user.post(
        f"{QUOTES}/{quote['id']}/revisions/{revision_no}/actions/{action}",
        json=payload,
        headers={**if_match(version), **(headers or {})},
    )


def stored(env: Env, user: User, quote: dict[str, Any], revision_no: int = 1) -> dict[str, Any]:
    rows = raw(
        env,
        user,
        "SELECT r.id, r.status, r.version, q.latest_status, q.version AS qv, r.close_reason, "
        "r.decided_by, r.submitted_by, r.expired_effective_at, r.expired_recorded_at, q.owner_user_id "
        "FROM quotation_revision r JOIN quotation q ON q.id = r.quotation_id "
        "WHERE q.id = :q AND r.revision_no = :n",
        {"q": quote["id"], "n": revision_no},
    )
    return dict(rows[0]._mapping)


def history(env: Env, user: User, revision_id: Any) -> list[dict[str, Any]]:
    rows = raw(
        env,
        user,
        "SELECT from_status, to_status, reason, actor_user_id, effective_at, recorded_at "
        "FROM quotation_status_history WHERE revision_id = :r ORDER BY recorded_at, id",
        {"r": str(revision_id)},
    )
    return [dict(r._mapping) for r in rows]


def audits(env: Env, user: User, entity_id: Any, action: str) -> list[dict[str, Any]]:
    rows = raw(
        env,
        user,
        "SELECT action, context, changes FROM audit_log WHERE entity_id = :e AND action = :a",
        {"e": str(entity_id), "a": action},
    )
    return [dict(r._mapping) for r in rows]


@contextmanager
def clock_at(env: Env, when: datetime) -> Iterator[None]:
    """앱 Clock을 옮긴다(세션 수명이 업무 시각 기준이라 그 시각에 새로 로그인한 사용자를 쓴다). 끝나면 T0로."""
    clock = env.app.state.clock
    clock.set(when)
    try:
        yield
    finally:
        clock.set(T0)
