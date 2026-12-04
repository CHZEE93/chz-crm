"""보안 이벤트 기록기 (rules §5 방식 B, data-model §3.4, F-06).

iam이 선언한 훅 `iam.public.SECURITY_EVENT_RECORDER`를 audit가 구현하고, composition root
(`chz_crm.composition`)가 등록한다. iam은 audit를 import하지 않는다(architecture §4.3, Architect 2026-12-01).

- **세션은 iam이 준다**: 로그인·로그아웃은 iam이 연 보조 풀 독립 트랜잭션(T-2)이고, 기록기는 그 세션에 추가만
  한다 — 커넥션·트랜잭션을 따로 열지 않고 커밋·롤백하지 않는다. iam이 호출을 SAVEPOINT로 감싸므로 기록기가
  예외를 던지면 그 부분만 되돌아가고 요청은 계속된다(실패 횟수·잠금 상태 `login_throttle`은 그대로 커밋).
- **실패 관측** (Architect 공백 A): 기록 실패마다 오류 로그(`traceId`·이벤트 유형·연속 실패 횟수)를 남기고,
  연속 실패가 설정 임계값(`security_event_alert_after_failures`) 이상이면 `CRITICAL` 수준 구조화 로그
  (`event=security_event.write_failing`, `alert=true`)로 운영 경보 대상임을 표시한다. 성공하면 횟수를 0으로 되돌린다.
  외부 경보 연동은 없다. 횟수는 프로세스(기록기 인스턴스) 단위다.
- `detail`의 민감 키(password·token·secret 등, `shared.audit.SENSITIVE_FIELD_PARTS`)는 저장하지 않는다.
- 이메일 (F-06b, Architect 2026-12-01): 원문은 저장하지 않는다. iam이 계산한 `email_hmac`(`login_throttle` 키와
  같은 키·정규화)과 `email_masked`(로컬부 앞 2자 + `***` + `@도메인`)만 받는다. 계정이 있으면 `user_id`도 남는다.

iam 밖에서 세션 없이 기록해야 하는 경우(예: 권한 거부 반복, PHASE 3 이후)는 `record_security_event(database, …)`가
보조 풀 독립 트랜잭션을 열어 같은 기록기로 쓴다.
"""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Mapping
from datetime import datetime
from typing import Any, TypeVar
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.audit.infrastructure import security_event_repository
from chz_crm.modules.iam.public import SecurityEvent, SecurityEventType
from chz_crm.shared.audit import to_jsonable
from chz_crm.shared.context import current_trace_id
from chz_crm.shared.db import Database

logger = logging.getLogger("chz_crm.security_event")

T = TypeVar("T")

#: 길이 상한 (컬럼과 같다)
EVENT_TYPE_MAX = 64
OUTCOME_MAX = 32
EMAIL_HMAC_MAX = 64
EMAIL_MASKED_MAX = 320
IP_MAX = 64
#: 연속 실패 경보 임계값 기본값 (설정 `security_event_alert_after_failures`)
DEFAULT_ALERT_AFTER_FAILURES = 3

SUCCEEDED = "SUCCEEDED"
FAILED = "FAILED"
BLOCKED = "BLOCKED"
#: iam 이벤트 유형 → 결과 (알 수 없는 유형은 기록 시 오류 — 유형을 추가하면 여기도 정한다)
OUTCOME_BY_TYPE: dict[str, str] = {
    SecurityEventType.LOGIN_SUCCEEDED.value: SUCCEEDED,
    SecurityEventType.LOGOUT.value: SUCCEEDED,
    SecurityEventType.ACCOUNT_UNLOCKED.value: SUCCEEDED,
    SecurityEventType.PASSWORD_RESET.value: SUCCEEDED,
    SecurityEventType.PASSWORD_RESET_FAILED.value: FAILED,
    SecurityEventType.LOGIN_FAILED.value: FAILED,
    SecurityEventType.ACCOUNT_LOCKED.value: BLOCKED,
}


class SecurityEventWriter:
    """`iam.public.SecurityEventRecorder` 구현 + 연속 실패 관측. 프로세스에 하나(composition이 만든다)."""

    def __init__(self, *, alert_after_failures: int = DEFAULT_ALERT_AFTER_FAILURES) -> None:
        if alert_after_failures < 1:
            raise ValueError("alert_after_failures는 1 이상")
        self.alert_after_failures = alert_after_failures
        self._lock = threading.Lock()
        self._consecutive_failures = 0

    @property
    def consecutive_failures(self) -> int:
        with self._lock:
            return self._consecutive_failures

    # -------------------------------------------------- iam 훅 (SecurityEventRecorder)

    def record(self, session: Session, event: SecurityEvent) -> None:
        event_type = SecurityEventType(event.event_type).value
        outcome = OUTCOME_BY_TYPE.get(event_type)
        self.write(
            session,
            occurred_at=event.occurred_at,
            event_type=event_type,
            outcome=outcome if outcome is not None else _unknown_type(event_type),
            reason=event.reason.value if event.reason is not None else None,
            company_id=event.company_id,
            user_id=event.user_id,
            actor_user_id=event.actor_user_id,
            session_id=event.session_id,
            email_hmac=event.email_hmac,
            email_masked=event.email_masked,
            ip=event.client_ip,
            trace_id=event.trace_id,
            detail=event.detail,
        )

    # -------------------------------------------------- 일반 기록 (넘겨받은 세션)

    def write(
        self,
        session: Session,
        *,
        occurred_at: datetime,
        event_type: str,
        outcome: str,
        reason: str | None = None,
        company_id: UUID | None = None,
        user_id: UUID | None = None,
        actor_user_id: UUID | None = None,
        session_id: UUID | None = None,
        email_hmac: str | None = None,
        email_masked: str | None = None,
        ip: str | None = None,
        trace_id: str | None = None,
        detail: Mapping[str, Any] | None = None,
    ) -> UUID:
        """넘겨받은 세션에 1건 추가(flush까지). 실패는 관측 로그를 남기고 그대로 올린다."""
        trace = trace_id if trace_id is not None else current_trace_id()
        return self._observed(
            event_type,
            trace,
            lambda: security_event_repository.add(
                session,
                occurred_at=occurred_at,
                event_type=_bounded("event_type", event_type, EVENT_TYPE_MAX),
                outcome=_bounded("outcome", outcome, OUTCOME_MAX),
                reason=reason,
                company_id=company_id,
                user_id=user_id,
                actor_user_id=actor_user_id,
                session_id=session_id,
                email_hmac=_optional_bounded("email_hmac", email_hmac, EMAIL_HMAC_MAX),
                email_masked=email_masked[:EMAIL_MASKED_MAX] if email_masked else None,
                ip=ip[:IP_MAX] if ip else None,
                trace_id=trace,
                detail=to_jsonable(dict(detail or {})),
            ),
        )

    def _observed(self, event_type: str, trace: str | None, fn: Callable[[], T]) -> T:
        try:
            result = fn()
        except Exception:
            with self._lock:
                self._consecutive_failures += 1
                count = self._consecutive_failures
            fields = {
                "event": "security_event.write_failed",
                "traceId": trace,
                "securityEventType": event_type,
                "consecutiveFailures": count,
            }
            logger.exception("security event write failed", extra={"fields": fields})
            if count >= self.alert_after_failures:
                logger.critical(
                    "security event writes are failing repeatedly",
                    extra={
                        "fields": {
                            **fields,
                            "event": "security_event.write_failing",
                            "alert": True,
                            "alertThreshold": self.alert_after_failures,
                        }
                    },
                )
            raise
        with self._lock:
            self._consecutive_failures = 0
        return result


def _bounded(name: str, value: str, limit: int) -> str:
    if not value or len(value) > limit:
        raise ValueError(f"{name}은 1~{limit}자: {value!r}")
    return value


def _optional_bounded(name: str, value: str | None, limit: int) -> str | None:
    return None if value is None else _bounded(name, value, limit)


def _unknown_type(event_type: str) -> str:
    raise ValueError(f"결과를 정하지 않은 보안 이벤트 유형: {event_type} (OUTCOME_BY_TYPE)")


def record_security_event(
    database: Database,
    writer: SecurityEventWriter,
    *,
    occurred_at: datetime,
    event_type: str,
    outcome: str,
    **fields: Any,
) -> UUID:
    """세션이 없는 호출자용: 보조 풀 독립 트랜잭션을 열어 1건 커밋한다(업무 트랜잭션 롤백과 무관).

    iam 로그인·로그아웃 경로는 이 함수가 아니라 훅(`writer.record`)으로 iam의 보조 풀 세션에 기록한다.
    """
    result: UUID = database.unit_of_work(now=occurred_at, tenant=None, aux=True).run(
        lambda s: writer.write(
            s, occurred_at=occurred_at, event_type=event_type, outcome=outcome, **fields
        )
    )
    return result
