"""수주 요청 전달 — Worker 작업 (integration-contract §5.0, rules §9, data-model §3.4, V7 C-11).

한 건 처리 = 짧은 트랜잭션 3단계. **외부 호출은 트랜잭션 밖**이다.

1. **점유**(`claim`, 그 기업 컨텍스트): `integration_request FOR UPDATE SKIP LOCKED` + 조건(상태 PENDING·
   RETRYABLE_FAILURE, `next_attempt_at <= now`)을 다시 확인 → PROCESSING, `claimed_at`·`claim_expires_at`, 시도 행
   (`trigger`, 그 시도에 쓴 매핑 `resolved_mapping` — 매핑은 이때 새로 읽는다). 점유 토큰 = 갱신된 `version`.
2. **전달**(트랜잭션 밖): 이전 시도가 있으면 **먼저 `lookup`**(응답 유실·점유 만료·재개 복구) — 같은 해시면 그 주문
   참조로 성공(DUPLICATE), 다른 해시면 충돌(PERMANENT_ERROR). 없으면 `deliver`. 일시 오류(`ErpTransientError`)는
   RETRYABLE_ERROR. **그 밖의 예외는 결과 미상**이므로 기록하지 않는다 — 점유 만료 회수 뒤 `lookup`으로 확인한다.
3. **결과 기록**(조건부 갱신): `id`·`status = PROCESSING`·`version = 점유 토큰`인 행만 `FOR UPDATE`로 다시 잡아
   상태·시도 결과를 한 트랜잭션에 쓴다. 토큰이 맞지 않으면(회수됨) 아무것도 쓰지 않는다. 실패하면 전체 롤백 —
   PROCESSING + 결과 없는 시도로 남고 점유 만료 회수가 이어받는다(어중간한 상태 없음).

**점유 만료 회수**(`recover_expired`): `PROCESSING AND claim_expires_at < now` → 시도 결과 `CLAIM_EXPIRED`,
실패 1회로 센다 (자동 재시도 횟수 포함) → RETRYABLE_FAILURE(백오프) 또는 소진이면 ACTION_REQUIRED(`RETRY_EXHAUSTED`).

**후보 고르기**: 교차 기업 SELECT(잠금 없음, `CROSS_COMPANY_CLAIM`)로 키(id, company_id)만 먼저 고르고, 키마다 그 기업
컨텍스트 트랜잭션에서 잠근다(단일 문장 `UPDATE … IN (SELECT … SKIP LOCKED)` 금지 — rules §3 체크리스트).

연동 실패는 `integration_request`만 바꾼다 — 견적 ACCEPTED·영업기회 WON을 되돌리는 경로는 없다.
"""

from __future__ import annotations

import logging
import random
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration.application import mappings
from chz_crm.modules.integration.domain.erp import (
    SALES_ORDER_REQUESTED,
    DeliveryKind,
    DeliveryResult,
    Envelope,
    ErpPort,
    ErpTransientError,
)
from chz_crm.modules.integration.domain.requests import (
    CLAIMABLE,
    ActionCode,
    AttemptResult,
    AttemptTrigger,
    RequestStatus,
    RetryPolicy,
)
from chz_crm.modules.integration.infrastructure.models import (
    IntegrationAttempt,
    IntegrationRequest,
)
from chz_crm.shared.clock import Clock
from chz_crm.shared.context import trace_id_var
from chz_crm.shared.db import Database
from chz_crm.shared.tenancy import CROSS_COMPANY_CLAIM, TenantContext

logger = logging.getLogger("chz_crm.integration.delivery")

EVENT_VERSION = 1
AGGREGATE_TYPE = "sales_order_request"
CLAIM_EXPIRED_ERROR = "점유 만료(Worker 중단 또는 결과 미상) — 다음 시도는 주문 조회부터"
INTERNAL_ERROR = "CRM 내부 처리 오류(전달 전) — 로그의 traceId로 확인"

JitterFn = Callable[[int], int]


def random_jitter(upper: int) -> int:
    """0~`upper`초 균등 지터(재시도 시각 분산용, 업무 값 아님)."""
    return random.randint(0, upper) if upper > 0 else 0  # noqa: S311 - 보안 용도 아님


@dataclass(frozen=True)
class Claimed:
    request_id: UUID
    company_id: UUID
    #: 점유 토큰(점유 트랜잭션이 올린 `version`)
    version: int
    attempt_id: UUID
    attempt_no: int
    lookup_first: bool
    idempotency_key: str
    commercial_hash: str
    envelope: Envelope


@dataclass(frozen=True)
class Outcome:
    """전달 결과(트랜잭션 밖에서 만든 값). `result`는 시도 결과 코드."""

    result: AttemptResult
    delivery: DeliveryResult


def _uuid_or_none(value: Any) -> UUID | None:
    try:
        return UUID(str(value)) if value else None
    except ValueError:
        return None


def envelope_of(row: IntegrationRequest, mapping: dict[str, Any]) -> Envelope:
    """§3.1 Envelope + §3.2 `crm.sales_order.requested` 페이로드(상업 스냅샷 그대로 + 해시 + 이번 매핑)."""
    snapshot = row.commercial_snapshot
    requested_by = _uuid_or_none((snapshot.get("request") or {}).get("requestedBy"))
    return Envelope(
        event_id=row.event_id,
        event_type=SALES_ORDER_REQUESTED,
        event_version=EVENT_VERSION,
        occurred_at=row.created_at,
        company_id=row.company_id,
        aggregate_type=AGGREGATE_TYPE,
        aggregate_id=row.id,
        aggregate_version=1,
        idempotency_key=row.idempotency_key,
        correlation_id=row.source_revision_id,
        actor={"type": "USER", "userId": str(requested_by)} if requested_by else None,
        payload={
            "commercial": snapshot,
            "commercialHash": f"sha256:{row.commercial_snapshot_hash}",
            "mapping": mapping,
        },
    )


class SalesOrderDelivery:
    """수주 요청 전달 작업. Worker 리더가 `run_once`를 부른다(테스트는 단계 함수를 직접 부른다)."""

    def __init__(
        self,
        database: Database,
        erp: ErpPort,
        clock: Clock,
        policy: RetryPolicy | None = None,
        *,
        batch_size: int = 20,
        jitter: JitterFn = random_jitter,
    ) -> None:
        self.database = database
        self.erp = erp
        self.clock = clock
        self.policy = policy or RetryPolicy()
        self.batch_size = batch_size
        self.jitter = jitter
        self._system_user: UUID | None = None

    # ------------------------------------------------------------ 진입점

    def run_once(self) -> int:
        """만료 회수 → 도달한 요청을 최대 `batch_size`건 처리. 처리(점유)한 건수."""
        self.recover_expired()
        done = 0
        for request_id, company_id in self.due_keys():
            try:
                done += self.process(request_id, company_id)
            except Exception:
                # 한 건의 실패(그 트랜잭션은 롤백됨)가 묶음의 다른 요청을 막지 않는다. 점유 뒤 실패는 점유 만료로
                # 회수된다. 점유 중 실패는 `fail_unclaimable`이 실패 1회로 기록한다 — 그대로 두면 같은 행이
                # 매 폴링 맨 앞에 다시 뽑혀 묶음을 채우고 다른 요청을 굶긴다.
                logger.exception(
                    "sales order processing failed",
                    extra={
                        "fields": {
                            "event": "integration.delivery.error",
                            "requestId": str(request_id),
                        }
                    },
                )
                try:
                    self.fail_unclaimable(request_id, company_id)
                except Exception:
                    logger.exception(
                        "could not record claim failure",
                        extra={
                            "fields": {
                                "event": "integration.delivery.error",
                                "requestId": str(request_id),
                            }
                        },
                    )
        return done

    def process(self, request_id: UUID, company_id: UUID) -> int:
        """한 건: 점유 → 전달 → 결과 기록. 점유했으면 1."""
        claimed = self.claim(request_id, company_id)
        if claimed is None:
            return 0
        outcome = self.deliver(claimed)
        if outcome is not None:
            self.record(claimed, outcome)
        return 1

    def fail_unclaimable(self, request_id: UUID, company_id: UUID) -> bool:
        """점유 단계에서 예외가 난 요청(아직 점유 대상 상태)을 실패 1회로 기록한다: 시도 행(RETRYABLE_ERROR,
        매핑 없음) + 백오프, 소진이면 ACTION_REQUIRED(`RETRY_EXHAUSTED`) — 운영자 화면에 드러난다."""
        now = self.clock.now()

        def fn(s: Session) -> bool:
            row = s.scalars(
                select(IntegrationRequest)
                .where(
                    IntegrationRequest.id == request_id,
                    IntegrationRequest.status.in_([st.value for st in CLAIMABLE]),
                )
                .with_for_update(skip_locked=True)
            ).one_or_none()
            if row is None:
                return False
            prior = (
                s.scalar(
                    select(func.max(IntegrationAttempt.attempt_no)).where(
                        IntegrationAttempt.request_id == row.id
                    )
                )
                or 0
            )
            attempt = IntegrationAttempt(
                request_id=row.id,
                attempt_no=prior + 1,
                trigger=AttemptTrigger.AUTO.value,
                started_at=now,
                finished_at=now,
                result=AttemptResult.RETRYABLE_ERROR.value,
                error=INTERNAL_ERROR,
            )
            s.add(attempt)
            self._fail(row, attempt, now, INTERNAL_ERROR)
            s.flush()
            return True

        failed: bool = self.database.unit_of_work(now=now, tenant=self._tenant(company_id)).run(fn)
        return failed

    # ------------------------------------------------------------ 공통

    def _system(self) -> UUID:
        if self._system_user is None:
            self._system_user = self.database.unit_of_work(now=self.clock.now(), tenant=None).run(
                iam.system_user_id
            )
        return self._system_user

    def _tenant(self, company_id: UUID) -> TenantContext:
        return TenantContext(company_id=company_id, user_id=self._system())

    def _keys(self, build: Callable[[datetime], Any]) -> list[tuple[UUID, UUID]]:
        now = self.clock.now()

        def fn(s: Session) -> list[tuple[UUID, UUID]]:
            stmt = build(now).execution_options(**{CROSS_COMPANY_CLAIM: True})
            return [(r[0], r[1]) for r in s.execute(stmt).all()]

        keys: list[tuple[UUID, UUID]] = self.database.unit_of_work(now=now, tenant=None).run(fn)
        return keys

    def due_keys(self) -> list[tuple[UUID, UUID]]:
        """점유 후보(잠금 없음): 점유 부분 인덱스 조건 그대로 + `next_attempt_at` 순."""
        return self._keys(
            lambda now: (
                select(IntegrationRequest.id, IntegrationRequest.company_id)
                .where(
                    IntegrationRequest.status.in_([s.value for s in CLAIMABLE]),
                    IntegrationRequest.next_attempt_at <= now,
                )
                .order_by(IntegrationRequest.next_attempt_at, IntegrationRequest.id)
                .limit(self.batch_size)
            )
        )

    def expired_keys(self) -> list[tuple[UUID, UUID]]:
        return self._keys(
            lambda now: (
                select(IntegrationRequest.id, IntegrationRequest.company_id)
                .where(
                    IntegrationRequest.status == RequestStatus.PROCESSING.value,
                    IntegrationRequest.claim_expires_at < now,
                )
                .order_by(IntegrationRequest.claim_expires_at, IntegrationRequest.id)
                .limit(self.batch_size)
            )
        )

    # ------------------------------------------------------------ 1. 점유

    def claim(self, request_id: UUID, company_id: UUID) -> Claimed | None:
        now = self.clock.now()
        trace = _uuid_or_none(trace_id_var.get())

        def fn(s: Session) -> Claimed | None:
            row = s.scalars(
                select(IntegrationRequest)
                .where(
                    IntegrationRequest.id == request_id,
                    IntegrationRequest.status.in_([st.value for st in CLAIMABLE]),
                    IntegrationRequest.next_attempt_at <= now,
                )
                .with_for_update(skip_locked=True)
            ).one_or_none()
            if row is None:  # 다른 점유자가 먼저 잡았거나 이미 바뀌었다
                return None
            prior = (
                s.scalar(
                    select(func.max(IntegrationAttempt.attempt_no)).where(
                        IntegrationAttempt.request_id == row.id
                    )
                )
                or 0
            )
            trigger = (
                AttemptTrigger.MANUAL_RESUME
                if row.status == RequestStatus.PENDING.value and prior > 0
                else AttemptTrigger.AUTO
            )
            mapping = mappings.resolve(s, row.commercial_snapshot, now=now)
            attempt = IntegrationAttempt(
                request_id=row.id,
                attempt_no=prior + 1,
                trigger=trigger.value,
                resolved_mapping=mapping,
                started_at=now,
                trace_id=trace,
            )
            s.add(attempt)
            row.status = RequestStatus.PROCESSING.value
            row.claimed_at = now
            row.claim_expires_at = self.policy.claim_expires_at(now)
            s.flush()
            return Claimed(
                request_id=row.id,
                company_id=row.company_id,
                version=row.version,
                attempt_id=attempt.id,
                attempt_no=attempt.attempt_no,
                lookup_first=prior > 0,
                idempotency_key=row.idempotency_key,
                commercial_hash=f"sha256:{row.commercial_snapshot_hash}",
                envelope=envelope_of(row, mapping),
            )

        claimed: Claimed | None = self.database.unit_of_work(
            now=now, tenant=self._tenant(company_id)
        ).run(fn)
        return claimed

    # ------------------------------------------------------------ 2. 전달 (트랜잭션 밖)

    def deliver(self, claimed: Claimed) -> Outcome | None:
        """결과를 돌려준다. 결과 미상(예상하지 못한 예외)이면 None — 기록하지 않고 점유 만료에 맡긴다."""
        try:
            if claimed.lookup_first:
                found = self.erp.lookup(claimed.company_id, claimed.idempotency_key)
                if found.found:
                    if found.commercial_hash == claimed.commercial_hash:
                        return Outcome(
                            AttemptResult.DUPLICATE,
                            DeliveryResult(DeliveryKind.DUPLICATE, external_ref=found.external_ref),
                        )
                    return Outcome(
                        AttemptResult.PERMANENT_ERROR,
                        DeliveryResult(
                            DeliveryKind.PERMANENT_ERROR,
                            message="ERP에 같은 키의 다른 상업 스냅샷이 있습니다(충돌).",
                        ),
                    )
            result = self.erp.deliver(claimed.envelope)
        except ErpTransientError as exc:
            return Outcome(
                AttemptResult.RETRYABLE_ERROR,
                DeliveryResult(DeliveryKind.RETRYABLE_ERROR, message=str(exc) or "일시 오류"),
            )
        except Exception:
            logger.exception(
                "sales order delivery outcome unknown; left to claim expiry",
                extra={
                    "fields": {
                        "event": "integration.delivery.unknown",
                        "requestId": str(claimed.request_id),
                        "attemptNo": claimed.attempt_no,
                    }
                },
            )
            return None
        return Outcome(AttemptResult(result.kind.value), result)

    # ------------------------------------------------------------ 3. 결과 기록 (조건부 갱신)

    def record(self, claimed: Claimed, outcome: Outcome) -> bool:
        """점유 토큰이 맞을 때만 쓴다. 썼으면 True."""
        now = self.clock.now()

        def fn(s: Session) -> bool:
            row = s.scalars(
                select(IntegrationRequest)
                .where(
                    IntegrationRequest.id == claimed.request_id,
                    IntegrationRequest.status == RequestStatus.PROCESSING.value,
                    IntegrationRequest.version == claimed.version,
                )
                .with_for_update()
            ).one_or_none()
            attempt = s.get(IntegrationAttempt, claimed.attempt_id)
            if row is None or attempt is None or attempt.result is not None:
                logger.warning(
                    "claim lost before result was recorded",
                    extra={
                        "fields": {
                            "event": "integration.delivery.claim_lost",
                            "requestId": str(claimed.request_id),
                            "attemptNo": claimed.attempt_no,
                        }
                    },
                )
                return False
            self.apply(row, attempt, outcome, now)
            s.flush()
            return True

        written: bool = self.database.unit_of_work(
            now=now, tenant=self._tenant(claimed.company_id)
        ).run(fn)
        return written

    def apply(
        self,
        row: IntegrationRequest,
        attempt: IntegrationAttempt,
        outcome: Outcome,
        now: datetime,
    ) -> None:
        """상태 머신(§5.0) 한 걸음 — 요청과 시도를 같은 트랜잭션에서 바꾼다."""
        delivery = outcome.delivery
        attempt.finished_at = now
        attempt.result = outcome.result.value
        attempt.error = delivery.message
        row.claimed_at = None
        row.claim_expires_at = None
        kind = delivery.kind
        if kind in (DeliveryKind.ACCEPTED, DeliveryKind.DUPLICATE):
            row.status = RequestStatus.SUCCEEDED.value
            row.external_order_ref = delivery.external_ref
            row.is_mock = bool(self.erp.is_mock)
            row.action_code = None
            row.action_detail = None
        elif kind is DeliveryKind.RETRYABLE_ERROR:
            self._fail(row, attempt, now, delivery.message)
        elif kind is DeliveryKind.ACTION_REQUIRED:
            code = ActionCode(delivery.action_code or ActionCode.REJECTED.value)
            self._action_required(row, attempt, code, delivery.action_detail, delivery.message)
        else:  # PERMANENT_ERROR: ERP 거부·키 충돌 → ACTION_REQUIRED(REJECTED)
            self._action_required(
                row,
                attempt,
                ActionCode.REJECTED,
                {"message": delivery.message, "items": []},
                delivery.message,
            )

    def _action_required(
        self,
        row: IntegrationRequest,
        attempt: IntegrationAttempt | None,
        code: ActionCode,
        detail: dict[str, Any] | None,
        message: str | None,
    ) -> None:
        row.status = RequestStatus.ACTION_REQUIRED.value
        row.action_code = code.value
        row.action_detail = detail or {"message": message, "items": []}
        if attempt is not None:
            attempt.action_code = code.value

    def _fail(
        self,
        row: IntegrationRequest,
        attempt: IntegrationAttempt | None,
        now: datetime,
        message: str | None,
    ) -> None:
        """일시 실패 1회(점유 만료 포함): 횟수 +1 → 백오프 또는 소진(ACTION_REQUIRED RETRY_EXHAUSTED)."""
        row.auto_attempts += 1
        if self.policy.exhausted(row.auto_attempts):
            self._action_required(
                row,
                attempt,
                ActionCode.RETRY_EXHAUSTED,
                {"message": message, "items": []},
                message,
            )
            return
        row.status = RequestStatus.RETRYABLE_FAILURE.value
        row.action_code = None
        row.action_detail = None
        jitter = self.jitter(self.policy.jitter_seconds)
        row.next_attempt_at = self.policy.next_attempt_at(now, row.auto_attempts, jitter)

    # ------------------------------------------------------------ 점유 만료 회수

    def recover_expired(self) -> int:
        recovered = 0
        for request_id, company_id in self.expired_keys():
            if self.recover(request_id, company_id):
                recovered += 1
        return recovered

    def recover(self, request_id: UUID, company_id: UUID) -> bool:
        now = self.clock.now()

        def fn(s: Session) -> bool:
            row = s.scalars(
                select(IntegrationRequest)
                .where(
                    IntegrationRequest.id == request_id,
                    IntegrationRequest.status == RequestStatus.PROCESSING.value,
                    IntegrationRequest.claim_expires_at < now,
                )
                .with_for_update(skip_locked=True)
            ).one_or_none()
            if row is None:
                return False
            open_attempts = s.scalars(
                select(IntegrationAttempt).where(
                    IntegrationAttempt.request_id == row.id,
                    IntegrationAttempt.result.is_(None),
                )
            ).all()
            for attempt in open_attempts:
                attempt.finished_at = now
                attempt.result = AttemptResult.CLAIM_EXPIRED.value
                attempt.error = CLAIM_EXPIRED_ERROR
            row.claimed_at = None
            row.claim_expires_at = None
            self._fail(row, open_attempts[-1] if open_attempts else None, now, CLAIM_EXPIRED_ERROR)
            s.flush()
            logger.warning(
                "expired claim recovered",
                extra={
                    "fields": {
                        "event": "integration.delivery.claim_expired",
                        "requestId": str(row.id),
                        "status": row.status,
                    }
                },
            )
            return True

        recovered: bool = self.database.unit_of_work(now=now, tenant=self._tenant(company_id)).run(
            fn
        )
        return recovered
