"""iam이 `public.py`에 선언한 훅 자리를 부르는 쪽 도우미 (F-04).

- 보안 이벤트: 호출마다 SAVEPOINT. 기록기가 예외를 던지면 그 SAVEPOINT만 되돌리고 오류 로그(`traceId`·이벤트
  유형)를 남긴 뒤 계속한다 — 보안 이벤트 기록 실패로 로그인·로그아웃을 실패시키지 않는다(Architect 결정
  2026-12-01). 같은 트랜잭션의 실패 횟수·잠금 상태 갱신은 그대로 커밋된다.
- 제공자: 등록된 구현의 결과를 합친다(기본 구현은 빈 값이라 뒤 Task의 구현만 남는다).
"""

from __future__ import annotations

import logging
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.iam.public import (
    AUTHORIZATION_PROVIDER,
    COMPANY_REFERENCE_PROVIDER,
    SECURITY_EVENT_RECORDER,
    AuthorizationSummary,
    PermissionGrant,
    SecurityEvent,
    StageSummary,
)
from chz_crm.shared.context import current_trace_id
from chz_crm.shared.hooks import HookRegistry

logger = logging.getLogger("chz_crm.iam.security_event")


def record_security_event(hooks: HookRegistry, session: Session, event: SecurityEvent) -> bool:
    """등록된 기록기를 모두 부른다. 기록기마다 SAVEPOINT로 감싸 실패를 격리한다. 모두 성공하면 True."""
    ok = True
    for recorder in hooks.implementations(SECURITY_EVENT_RECORDER):
        try:
            with session.begin_nested():
                recorder.record(session, event)
        except Exception:
            ok = False
            logger.exception(
                "security event record failed",
                extra={
                    "fields": {
                        "event": "security_event.record_failed",
                        "traceId": current_trace_id(),
                        "securityEventType": event.event_type.value,
                        "recorder": type(recorder).__name__,
                    }
                },
            )
    return ok


def authorization_for(
    hooks: HookRegistry, session: Session, *, company_id: UUID, user_id: UUID
) -> AuthorizationSummary:
    """등록된 구현의 결과를 합친다(중복 제거, 순서 유지)."""
    roles: dict[str, None] = {}
    grants: dict[PermissionGrant, None] = {}
    for provider in hooks.implementations(AUTHORIZATION_PROVIDER):
        summary = provider.authorization_for(session, company_id=company_id, user_id=user_id)
        roles.update(dict.fromkeys(summary.roles))
        grants.update(dict.fromkeys(summary.permissions))
    return AuthorizationSummary(roles=tuple(roles), permissions=tuple(grants))


def currency_minor_unit(hooks: HookRegistry, session: Session, *, currency_code: str) -> int | None:
    """첫 번째로 값을 아는 구현의 값."""
    for provider in hooks.implementations(COMPANY_REFERENCE_PROVIDER):
        value = provider.currency_minor_unit(session, currency_code=currency_code)
        if value is not None:
            return value
    return None


def stages(hooks: HookRegistry, session: Session, *, company_id: UUID) -> tuple[StageSummary, ...]:
    result: list[StageSummary] = []
    for provider in hooks.implementations(COMPANY_REFERENCE_PROVIDER):
        result.extend(provider.stages(session, company_id=company_id))
    return tuple(sorted(result, key=lambda s: (s.sort_order, s.stage_key)))
