"""Audit 모듈 모델: 보안 이벤트 `security_event` (data-model §3.4, rules §1·§5, F-06).

- **RLS 제외 테이블**(`PRE_COMPANY_TABLES`): 로그인 전처럼 기업 컨텍스트가 없을 때도 기록하므로 `company_id`는
  NULL 허용이고 RLS 정책이 없다. 그래서 **전용 리포지토리**(`security_event_repository`)만 이 모델을 쓴다
  (`tests/f06/test_security_event.py`의 정적 검사). 조회(P1)는 기업 조건을 코드로 강제해 읽는다(rules §5).
- **추가 전용 기록**: 런타임 역할에 UPDATE·DELETE·TRUNCATE 권한이 없다(마이그레이션 0008, `rls_check`).
  상태를 담지 않는다 — 로그인 실패 횟수·잠금 상태는 iam의 `login_throttle`이다(Architect 2026-12-01).
- FK는 create_table에서 함께: `company_id → company`, `user_id`·`actor_user_id → app_user`(모두 NULL 허용).
  참조 무결성 검사는 RLS를 받지 않는다.
- 컬럼은 iam `SecurityEvent`(F-04)와 맞춘다: `client_ip` → `ip`(data-model 이름), `email_hmac`·`email_masked`(F-06b),
  `session_id`·`reason`·`actor_user_id`. data-model ERD에 없는 F-06 추가 컬럼: `outcome`·`trace_id`(설계 이탈 1, 수용),
  `session_id`·`reason`·`actor_user_id`(F-04 이벤트 필드). `session_id`는 FK 없는 참조(세션 행 정리와 무관하게 남긴다).

감사 로그 `audit_log`(업무 감사)는 이 모듈이 아니라 `chz_crm.shared.audit`에 있다(모든 모듈이 쓰는 헬퍼).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import DateTime, ForeignKeyConstraint, Index, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import APP_USER_TABLE, COMPANY_TABLE, new_id

SECURITY_EVENT_TABLE = "security_event"


class SecurityEventRecord(Base):
    __tablename__ = SECURITY_EVENT_TABLE
    __table_args__ = (
        ForeignKeyConstraint(["company_id"], [f"{COMPANY_TABLE}.id"]),
        ForeignKeyConstraint(["user_id"], [f"{APP_USER_TABLE}.id"]),
        ForeignKeyConstraint(["actor_user_id"], [f"{APP_USER_TABLE}.id"]),
        Index("ix_security_event_company_id_occurred_at", "company_id", "occurred_at"),
        Index("ix_security_event_user_id_occurred_at", "user_id", "occurred_at"),
        Index("ix_security_event_occurred_at", "occurred_at"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    #: 업무 시각(Clock) — 요청 시작 시 얻은 값
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    #: iam `SecurityEventType` 값 (LOGIN_SUCCEEDED, LOGIN_FAILED, ACCOUNT_LOCKED, ACCOUNT_UNLOCKED, LOGOUT, PASSWORD_RESET)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    #: SUCCEEDED, FAILED, BLOCKED (이벤트 유형에서 정한다, 결과 필터용)
    outcome: Mapped[str] = mapped_column(String(32), nullable=False)
    #: iam `SecurityEventReason` 값
    reason: Mapped[str | None] = mapped_column(String(64))
    #: 기업 컨텍스트가 없으면 NULL (로그인 전)
    company_id: Mapped[UUID | None] = mapped_column(Uuid)
    #: 대상 사용자. 없는 계정이면 NULL
    user_id: Mapped[UUID | None] = mapped_column(Uuid)
    #: 수동 해제 등 행위자가 따로 있을 때
    actor_user_id: Mapped[UUID | None] = mapped_column(Uuid)
    session_id: Mapped[UUID | None] = mapped_column(Uuid)
    #: 로그인 시도 ID의 HMAC-SHA256 16진(`login_throttle` 키와 같은 키·정규화). 이메일 원문은 저장하지 않는다(F-06b)
    email_hmac: Mapped[str | None] = mapped_column(String(64))
    #: 로그인 시도 ID의 마스킹 표시(로컬부 앞 2자 + `***` + `@도메인`)
    email_masked: Mapped[str | None] = mapped_column(String(320))
    ip: Mapped[str | None] = mapped_column(String(64))
    trace_id: Mapped[str | None] = mapped_column(String(64))
    detail: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
