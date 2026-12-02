"""`security_event` 전용 리포지토리 (rules §1 "RLS 제외 테이블은 전용 리포지토리만 접근").

RLS가 없는 테이블이므로 이 파일 밖에서 `SecurityEventRecord`를 쓰지 않는다(정적 검사: tests/f06).
지금은 추가만 있다. 조회(감사 조회 API, P1)를 더할 때는 `company_id` 조건을 인자로 강제한다(rules §5).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.audit.infrastructure.models import SecurityEventRecord


def add(
    session: Session,
    *,
    occurred_at: datetime,
    event_type: str,
    outcome: str,
    reason: str | None,
    company_id: UUID | None,
    user_id: UUID | None,
    actor_user_id: UUID | None,
    session_id: UUID | None,
    email_hmac: str | None,
    email_masked: str | None,
    ip: str | None,
    trace_id: str | None,
    detail: dict[str, Any],
) -> UUID:
    """보안 이벤트 1건을 넘겨받은 세션에 추가하고 flush한다(커밋·롤백은 호출한 쪽)."""
    row = SecurityEventRecord(
        occurred_at=occurred_at,
        event_type=event_type,
        outcome=outcome,
        reason=reason,
        company_id=company_id,
        user_id=user_id,
        actor_user_id=actor_user_id,
        session_id=session_id,
        email_hmac=email_hmac,
        email_masked=email_masked,
        ip=ip,
        trace_id=trace_id,
        detail=detail,
    )
    session.add(row)
    session.flush()
    return row.id
