"""알림성 이벤트(`outbox_event`) 전달 — Worker 작업 (integration-contract §2·§5.1, rules §9, V7 C-12).

```
PENDING ─점유→ PROCESSING ─ACCEPTED/DUPLICATE→ SENT
                         ─일시 오류(재시도 남음)·점유 만료→ FAILED ─next_attempt_at→ PROCESSING
                         ─영구 오류·재시도 소진→ DEAD (그 aggregate의 후속 이벤트를 막는다)
```

- **순서**: 같은 aggregate(`aggregate_type`, `aggregate_id`) 안에서는 `aggregate_version` 순 — 앞선 이벤트가 SENT가
  아니면(PENDING·PROCESSING·FAILED·DEAD) 뒤 이벤트를 고르지 않는다. aggregate 사이는 `(occurred_at, id)` 순.
  단일 Worker(리더 잠금, T-4)라 이 순서가 지켜진다(§2, V-19).
- 점유·결과 기록은 수주 요청과 같은 3단계(짧은 트랜잭션 → 트랜잭션 밖 전달 → 조건부 갱신). 점유 토큰은
  (`status = PROCESSING`, `claimed_at`, `attempts`) — 회수(attempts +1)나 재점유(claimed_at 변경) 뒤의
  늦은 결과는 버린다.
- 재시도 한도는 수주 요청과 같다(3회, 같은 백오프). `attempts` = 실패 횟수.
- DEAD → PENDING 수동 재처리 API는 이번 범위 밖(계약 없음).
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session, aliased

from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration.application.delivery import random_jitter
from chz_crm.modules.integration.domain.erp import (
    DeliveryKind,
    Envelope,
    ErpPort,
    ErpTransientError,
)
from chz_crm.modules.integration.domain.requests import RetryPolicy
from chz_crm.modules.integration.infrastructure.models import OutboxEvent
from chz_crm.shared.clock import Clock
from chz_crm.shared.db import Database
from chz_crm.shared.tenancy import CROSS_COMPANY_CLAIM, TenantContext

logger = logging.getLogger("chz_crm.integration.outbox")

PENDING, PROCESSING, SENT, FAILED, DEAD = "PENDING", "PROCESSING", "SENT", "FAILED", "DEAD"
CLAIMABLE = (PENDING, FAILED)
CLAIM_EXPIRED_ERROR = "점유 만료(Worker 중단 또는 결과 미상)"


@dataclass(frozen=True)
class ClaimedEvent:
    event_id: UUID
    company_id: UUID
    claimed_at: datetime
    attempts: int
    envelope: Envelope


def envelope_of(row: OutboxEvent) -> Envelope:
    return Envelope(
        event_id=row.id,
        event_type=row.event_type,
        event_version=row.event_version,
        occurred_at=row.occurred_at,
        company_id=row.company_id,
        aggregate_type=row.aggregate_type,
        aggregate_id=row.aggregate_id,
        aggregate_version=row.aggregate_version,
        idempotency_key=row.idempotency_key,
        correlation_id=row.correlation_id,
        causation_id=row.causation_id,
        payload=row.payload,
    )


def _ahead_of(row: Any) -> Any:
    """`row`보다 앞선(같은 aggregate) 미전송 이벤트가 있다 — 있으면 `row`는 아직 보내지 않는다."""
    prev = aliased(OutboxEvent)
    version_prev = func.coalesce(prev.aggregate_version, 0)
    version_row = func.coalesce(row.aggregate_version, 0)
    return exists().where(
        prev.company_id == row.company_id,
        prev.aggregate_type == row.aggregate_type,
        prev.aggregate_id == row.aggregate_id,
        prev.status != SENT,
        prev.id != row.id,
        or_(
            version_prev < version_row,
            and_(
                version_prev == version_row,
                or_(
                    prev.occurred_at < row.occurred_at,
                    and_(prev.occurred_at == row.occurred_at, prev.id < row.id),
                ),
            ),
        ),
    )


class OutboxDelivery:
    def __init__(
        self,
        database: Database,
        erp: ErpPort,
        clock: Clock,
        policy: RetryPolicy | None = None,
        *,
        batch_size: int = 20,
        jitter: Callable[[int], int] = random_jitter,
    ) -> None:
        self.database = database
        self.erp = erp
        self.clock = clock
        self.policy = policy or RetryPolicy()
        self.batch_size = batch_size
        self.jitter = jitter
        self._system_user: UUID | None = None

    def run_once(self) -> int:
        self.recover_expired()
        done = 0
        for event_id, company_id in self.due_keys():
            try:
                claimed = self.claim(event_id, company_id)
                if claimed is None:
                    continue
                done += 1
                outcome = self.deliver(claimed)
                if outcome is not None:
                    self.record(claimed, *outcome)
            except Exception:
                # 한 건의 실패가 묶음의 다른 이벤트를 막지 않는다. 점유 중 실패는 실패 1회로 기록해(백오프·소진이면
                # DEAD) 같은 행이 매 폴링 맨 앞을 차지하지 않게 한다. 점유 뒤 실패는 점유 만료 회수.
                logger.exception(
                    "outbox event processing failed",
                    extra={
                        "fields": {"event": "integration.outbox.error", "eventId": str(event_id)}
                    },
                )
                try:
                    self.fail_unclaimable(event_id, company_id)
                except Exception:
                    logger.exception(
                        "could not record outbox claim failure",
                        extra={
                            "fields": {
                                "event": "integration.outbox.error",
                                "eventId": str(event_id),
                            }
                        },
                    )
        return done

    def fail_unclaimable(self, event_id: UUID, company_id: UUID) -> bool:
        now = self.clock.now()

        def fn(s: Session) -> bool:
            row = s.scalars(
                select(OutboxEvent)
                .where(OutboxEvent.id == event_id, OutboxEvent.status.in_(CLAIMABLE))
                .with_for_update(skip_locked=True)
            ).one_or_none()
            if row is None:
                return False
            self._fail(row, now, "CRM 내부 처리 오류(전달 전)")
            s.flush()
            return True

        failed: bool = self.database.unit_of_work(now=now, tenant=self._tenant(company_id)).run(fn)
        return failed

    # ------------------------------------------------------------ 공통

    def _tenant(self, company_id: UUID) -> TenantContext:
        if self._system_user is None:
            self._system_user = self.database.unit_of_work(now=self.clock.now(), tenant=None).run(
                iam.system_user_id
            )
        return TenantContext(company_id=company_id, user_id=self._system_user)

    def _keys(self, build: Callable[[datetime], Any]) -> list[tuple[UUID, UUID]]:
        now = self.clock.now()

        def fn(s: Session) -> list[tuple[UUID, UUID]]:
            stmt = build(now).execution_options(**{CROSS_COMPANY_CLAIM: True})
            return [(r[0], r[1]) for r in s.execute(stmt).all()]

        keys: list[tuple[UUID, UUID]] = self.database.unit_of_work(now=now, tenant=None).run(fn)
        return keys

    def due_keys(self) -> list[tuple[UUID, UUID]]:
        return self._keys(
            lambda now: (
                select(OutboxEvent.id, OutboxEvent.company_id)
                .where(
                    OutboxEvent.status.in_(CLAIMABLE),
                    OutboxEvent.next_attempt_at <= now,
                    ~_ahead_of(OutboxEvent),
                )
                .order_by(OutboxEvent.occurred_at, OutboxEvent.id)
                .limit(self.batch_size)
            )
        )

    def expired_keys(self) -> list[tuple[UUID, UUID]]:
        return self._keys(
            lambda now: (
                select(OutboxEvent.id, OutboxEvent.company_id)
                .where(OutboxEvent.status == PROCESSING, OutboxEvent.claim_expires_at < now)
                .order_by(OutboxEvent.claim_expires_at, OutboxEvent.id)
                .limit(self.batch_size)
            )
        )

    # ------------------------------------------------------------ 점유·전달·기록

    def claim(self, event_id: UUID, company_id: UUID) -> ClaimedEvent | None:
        now = self.clock.now()

        def fn(s: Session) -> ClaimedEvent | None:
            row = s.scalars(
                select(OutboxEvent)
                .where(
                    OutboxEvent.id == event_id,
                    OutboxEvent.status.in_(CLAIMABLE),
                    OutboxEvent.next_attempt_at <= now,
                    ~_ahead_of(OutboxEvent),
                )
                .with_for_update(of=OutboxEvent, skip_locked=True)
            ).one_or_none()
            if row is None:
                return None
            row.status = PROCESSING
            row.claimed_at = now
            row.claim_expires_at = self.policy.claim_expires_at(now)
            s.flush()
            return ClaimedEvent(row.id, row.company_id, now, row.attempts, envelope_of(row))

        claimed: ClaimedEvent | None = self.database.unit_of_work(
            now=now, tenant=self._tenant(company_id)
        ).run(fn)
        return claimed

    def deliver(self, claimed: ClaimedEvent) -> tuple[DeliveryKind, str | None] | None:
        try:
            result = self.erp.deliver_event(claimed.envelope)
        except ErpTransientError as exc:
            return DeliveryKind.RETRYABLE_ERROR, str(exc) or "일시 오류"
        except Exception:
            logger.exception(
                "outbox delivery outcome unknown; left to claim expiry",
                extra={
                    "fields": {
                        "event": "integration.outbox.unknown",
                        "eventId": str(claimed.event_id),
                    }
                },
            )
            return None
        return result.kind, result.message

    def record(self, claimed: ClaimedEvent, kind: DeliveryKind, message: str | None) -> bool:
        now = self.clock.now()

        def fn(s: Session) -> bool:
            row = s.scalars(
                select(OutboxEvent)
                .where(
                    OutboxEvent.id == claimed.event_id,
                    OutboxEvent.status == PROCESSING,
                    OutboxEvent.claimed_at == claimed.claimed_at,
                    OutboxEvent.attempts == claimed.attempts,
                )
                .with_for_update()
            ).one_or_none()
            if row is None:
                return False
            row.claimed_at = None
            row.claim_expires_at = None
            if kind in (DeliveryKind.ACCEPTED, DeliveryKind.DUPLICATE):
                row.status = SENT
                row.sent_at = now
                row.last_error = None
            elif kind is DeliveryKind.RETRYABLE_ERROR:
                self._fail(row, now, message)
            else:  # 영구 오류·조치 필요: 알림 이벤트에는 조치 상태가 없다 → DEAD
                row.status = DEAD
                row.last_error = message or kind.value
            s.flush()
            return True

        written: bool = self.database.unit_of_work(
            now=now, tenant=self._tenant(claimed.company_id)
        ).run(fn)
        return written

    def _fail(self, row: OutboxEvent, now: datetime, message: str | None) -> None:
        row.attempts += 1
        row.last_error = message
        if self.policy.exhausted(row.attempts):
            row.status = DEAD
            return
        row.status = FAILED
        jitter = self.jitter(self.policy.jitter_seconds)
        row.next_attempt_at = self.policy.next_attempt_at(now, row.attempts, jitter)

    # ------------------------------------------------------------ 점유 만료 회수

    def recover_expired(self) -> int:
        recovered = 0
        for event_id, company_id in self.expired_keys():
            now = self.clock.now()

            def fn(s: Session, event_id: UUID = event_id, now: datetime = now) -> bool:
                row = s.scalars(
                    select(OutboxEvent)
                    .where(
                        OutboxEvent.id == event_id,
                        OutboxEvent.status == PROCESSING,
                        OutboxEvent.claim_expires_at < now,
                    )
                    .with_for_update(skip_locked=True)
                ).one_or_none()
                if row is None:
                    return False
                row.claimed_at = None
                row.claim_expires_at = None
                self._fail(row, now, CLAIM_EXPIRED_ERROR)
                s.flush()
                return True

            if self.database.unit_of_work(now=now, tenant=self._tenant(company_id)).run(fn):
                recovered += 1
        return recovered
