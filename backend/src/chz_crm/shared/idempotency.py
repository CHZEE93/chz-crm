"""전송 멱등 저장소 `idempotency_record` (rules §7, api-conventions §8, data-model §3.4).

`(company_id, user_id, idem_key)`마다 한 행. 요청 처리 흐름(검사 순서 포함)은 명령 실행기
(`chz_crm.shared.command`)가 맡고, 이 모듈은 저장소 연산과 오류만 둔다.

- `begin`: 업무 변경과 **같은 트랜잭션**에서 `IN_PROGRESS` 삽입. 삽입만 `lock_timeout` 구간에 둔다(M-3).
  - 같은 키의 미커밋 삽입이 있으면 유일 인덱스에서 대기한다.
  - 앞 요청이 커밋 → `23505` → `IdempotencyKeyCommitted`(실행기가 **새 트랜잭션에서** 다시 읽어 재생).
  - 앞 요청이 롤백 → 삽입 성공, 처음 요청처럼 진행.
  - 상한 초과 → `55P03`(트랜잭션 중단) → 409 `IDEMPOTENCY_IN_PROGRESS`(업무 트랜잭션 롤백과 함께).
- `complete`: 성공(2xx)이면 같은 트랜잭션에서 `COMPLETED` + 응답 저장. 성공한 응답만 키에 묶인다.
- `discard`: 거부 + 커밋(rules §5 방식 A)이면 커밋 전에 `IN_PROGRESS` 행 삭제(`uow.on_rejected_commit`).
- 일반 거부(422·409·412·403)는 업무 트랜잭션 롤백으로 행이 사라진다 — 키를 다시 쓸 수 있다.
- `purge_expired`: 보존(기본 24시간)이 지난 기록 삭제. **현재 기업 컨텍스트 안에서만** 지운다(RLS 대상).
  Worker 연결·교차 기업 정리 방식은 Architect 결정 대기(보고서 참조).

`user_id` → `app_user` FK는 보류 목록(`PENDING_FOREIGN_KEYS`)에 있다(F-04). RLS 정책은 F-03 병합 뒤 붙인다.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
    delete,
    select,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Mapped, Session, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.errors import ApiError
from chz_crm.shared.lock_timeout import is_lock_timeout, lock_timeout_window
from chz_crm.shared.model import CompanyScoped

IDEMPOTENCY_KEY_HEADER = "Idempotency-Key"
IN_PROGRESS = "IN_PROGRESS"
COMPLETED = "COMPLETED"
STATUSES = (IN_PROGRESS, COMPLETED)
KEY_MAX_LENGTH = 200
UNIQUE_KEY_CONSTRAINT = "uq_idempotency_record_company_id_user_id_idem_key"
#: 키 형식: 출력 가능한 ASCII(공백 제외) 1~200자. 화면은 전송마다 UUID를 만든다(api §8).
_KEY_PATTERN = re.compile(r"^[\x21-\x7e]{1,200}$")

IDEMPOTENCY_KEY_DESCRIPTION = (
    "전송 멱등 키(출력 가능한 ASCII 1~200자, 보통 UUID). 보내기마다 새 키, 응답을 못 받은 같은 본문만 같은 키로 "
    "재전송. 같은 키·같은 요청이면 첫 성공 응답을 재생, 같은 키·다른 요청이면 422 IDEMPOTENCY_KEY_REUSED, "
    "앞 요청이 처리 중이면 409 IDEMPOTENCY_IN_PROGRESS."
)


class IdempotencyRecord(CompanyScoped, Base):
    __tablename__ = "idempotency_record"
    __company_table_args__ = (
        UniqueConstraint("company_id", "user_id", "idem_key"),
        CheckConstraint("status IN ('IN_PROGRESS', 'COMPLETED')", name="status"),
        CheckConstraint(
            "status = 'IN_PROGRESS' OR response_status IS NOT NULL", name="completed_response"
        ),
        Index("ix_idempotency_record_company_id_expires_at", "company_id", "expires_at"),
    )

    #: 키 소유 사용자. FK → app_user는 보류(F-04, `PENDING_FOREIGN_KEYS`).
    user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    idem_key: Mapped[str] = mapped_column(String(KEY_MAX_LENGTH), nullable=False)
    #: 요청 해시(메서드·경로·쿼리·본문, `chz_crm.shared.hashing.request_hash`)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    response_status: Mapped[int | None] = mapped_column(Integer)
    response_body: Mapped[Any | None] = mapped_column(JSONB)
    #: 재생할 응답 헤더(`ETag`, `Location`). data-model ERD에 없는 F-07 추가 컬럼.
    response_headers: Mapped[dict[str, str] | None] = mapped_column(JSONB)
    resource_ref: Mapped[str | None] = mapped_column(String(200))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


# ------------------------------------------------------------------ 오류


class IdempotencyKeyCommitted(Exception):
    """같은 키의 앞 요청이 대기 중에 커밋됐다(23505). 새 트랜잭션에서 다시 읽어 재생한다."""


def key_reused() -> ApiError:
    return ApiError(
        422,
        "IDEMPOTENCY_KEY_REUSED",
        "Idempotency key reused",
        detail="같은 멱등 키로 다른 요청을 보냈습니다. 요청이 바뀌면 새 키를 쓰세요.",
    )


def in_progress() -> ApiError:
    return ApiError(
        409,
        "IDEMPOTENCY_IN_PROGRESS",
        "Conflict",
        detail="같은 요청을 아직 처리하고 있습니다. 잠시 후 같은 키로 다시 시도해 주세요.",
        next_action="RETRY_LATER",
    )


#: 필수 엔드포인트(전환·수락·재시도)에서 키가 없을 때 (잠정 결정 2026-11-30: 400. Architect 확인 대기)
KEY_REQUIRED_STATUS = 400


def key_required() -> ApiError:
    return ApiError(
        KEY_REQUIRED_STATUS,
        "IDEMPOTENCY_KEY_REQUIRED",
        "Bad Request",
        detail="이 요청에는 Idempotency-Key 헤더가 필요합니다.",
    )


def validate_key(raw: str | None) -> str | None:
    """헤더 값 검사. 형식 오류는 400 `BAD_REQUEST`. 없으면 None."""
    if raw is None:
        return None
    if not _KEY_PATTERN.match(raw):
        raise ApiError(
            400,
            "BAD_REQUEST",
            "Bad Request",
            detail="Idempotency-Key는 공백 없는 ASCII 1~200자여야 합니다.",
        )
    return raw


# ------------------------------------------------------------------ 저장소 연산


def find(session: Session, *, user_id: UUID, key: str) -> IdempotencyRecord | None:
    """현재 기업 컨텍스트에서 키의 기록(커밋된 것만 보인다)."""
    return session.scalars(
        select(IdempotencyRecord).where(
            IdempotencyRecord.user_id == user_id, IdempotencyRecord.idem_key == key
        )
    ).one_or_none()


def is_expired(record: IdempotencyRecord, now: datetime) -> bool:
    return record.expires_at <= now


def _is_key_unique_violation(exc: IntegrityError) -> bool:
    orig = exc.orig
    if getattr(orig, "sqlstate", None) != "23505":
        return False
    diag = getattr(orig, "diag", None)
    return getattr(diag, "constraint_name", None) == UNIQUE_KEY_CONSTRAINT


def begin(
    session: Session,
    *,
    user_id: UUID,
    key: str,
    request_hash: str,
    now: datetime,
    retention: timedelta,
    lock_timeout_ms: int,
    expired: IdempotencyRecord | None = None,
) -> IdempotencyRecord:
    """`IN_PROGRESS` 삽입. 만료된 옛 기록(`expired`)이 있으면 같은 구간에서 지우고 새로 넣는다."""
    record = IdempotencyRecord(
        user_id=user_id,
        idem_key=key,
        request_hash=request_hash,
        status=IN_PROGRESS,
        expires_at=now + retention,
    )
    try:
        with lock_timeout_window(session, lock_timeout_ms):
            if expired is not None:
                session.delete(expired)
                session.flush()
            session.add(record)
            session.flush()
    except IntegrityError as exc:
        if _is_key_unique_violation(exc):
            raise IdempotencyKeyCommitted(key) from exc
        raise
    except DBAPIError as exc:
        if is_lock_timeout(exc):
            raise in_progress() from exc
        raise
    return record


def complete(
    session: Session,
    record: IdempotencyRecord,
    *,
    status: int,
    body: Any,
    headers: dict[str, str],
    resource_ref: str | None,
) -> None:
    record.status = COMPLETED
    record.response_status = status
    record.response_body = body
    record.response_headers = headers or None
    record.resource_ref = resource_ref
    session.flush()


def discard(session: Session, record: IdempotencyRecord) -> None:
    """거부 + 커밋 직전에 `IN_PROGRESS` 행을 지운다(rules §7 T-3)."""
    session.delete(record)
    session.flush()


def purge_expired(session: Session, *, now: datetime, batch_size: int = 1000) -> int:
    """현재 기업의 만료 기록을 최대 `batch_size`건 지우고 지운 수를 돌려준다(Worker 정리 작업용)."""
    ids = list(
        session.scalars(
            select(IdempotencyRecord.id)
            .where(IdempotencyRecord.expires_at <= now)
            .order_by(IdempotencyRecord.expires_at, IdempotencyRecord.id)
            .limit(batch_size)
        )
    )
    if not ids:
        return 0
    session.execute(
        delete(IdempotencyRecord).where(IdempotencyRecord.id.in_(ids)),
        execution_options={"synchronize_session": False},
    )
    return len(ids)
