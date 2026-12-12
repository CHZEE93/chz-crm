"""IAM 모델 (data-model §3.1).

- `company` (F-03): 기업 컬럼 규약의 예외(자기 자신이 기업)지만 RLS는 적용한다: 정책 식
  `id = current_setting('app.company_id')::uuid` (rules §2, `chz_crm.shared.rls`).
  런타임 역할(`crm_app`·`crm_worker`)은 `company`에 INSERT·DELETE 권한이 없고, UPDATE는 자기 기업 행만.
  기업 생성은 마이그레이션·시드 경로(`migration_ops.create_company`, `crm_owner` + 기업 컨텍스트)에서만 한다.
  `base_currency` → `currency` FK는 F-08(0010)이 부트스트랩 관리자로 걸었다.
- `app_user`·`company_membership`·`user_session` (F-04): **RLS 제외**(기업 이전 단계, rules §1
  `PRE_COMPANY_TABLES`). DB 정책이 없으므로 iam 전용 리포지토리(`identity_repository`)만 접근하고, 모든 조회·
  갱신에 키 조건(`user_id`·`company_id`·`id`·`token_hash`·`email`)을 코드로 강제한다. 키 조건 없는 ORM 문장은
  `identity_guard`가 오류로 막는다.

설계 이탈(F-04, 보고서 참조):
- `login_throttle`(Architect 확정 반영): 로그인 실패 제한(owner-decisions §6)의 유일한 상태 저장소. 키는
  정규화 이메일의 HMAC-SHA256(원문 저장 없음)이라 없는 계정도 같은 규칙으로 센다. RLS 제외(`PRE_COMPANY_TABLES`),
  요청이 실패해도 남아야 하므로 보조 풀 독립 트랜잭션으로 갱신한다. data-model §3.1 ERD에 없는 테이블이다.
- 세 테이블에 `created_at`(·`updated_at`), `user_session.revoked_reason`을 더했다(운영 추적용).
- `company_membership` `UNIQUE(company_id, user_id)`(소유자 복합 FK 대상, data-model §1.1)와
  기본 membership 하나(`UNIQUE(user_id) WHERE is_default`), `user_session (company_id, user_id)` →
  `company_membership` 복합 FK.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.modules.iam.infrastructure import identity_guard as _identity_guard  # noqa: F401 - 키 조건 가드 등록
from chz_crm.shared.db import Base
from chz_crm.shared.model import (
    APP_USER_TABLE,
    COMPANY_TABLE,
    LOGIN_THROTTLE_TABLE,
    Versioned,
    new_id,
)

COMPANY_STATUSES = ("ACTIVE", "INACTIVE")
USER_STATUSES = ("ACTIVE", "INACTIVE")
MEMBERSHIP_STATUSES = ("ACTIVE", "INACTIVE")
ACTIVE = "ACTIVE"
INACTIVE = "INACTIVE"


class Company(Versioned, Base):
    __tablename__ = COMPANY_TABLE
    __table_args__ = (
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="status"),
        # nil UUID는 기업 id가 될 수 없다: Worker 멱등 정리의 sentinel 컨텍스트(F-07 0005)와 겹치지 않게
        CheckConstraint("id <> '00000000-0000-0000-0000-000000000000'::uuid", name="id_not_nil"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    #: ISO 4217 코드 (FK → currency, F-08)
    base_currency: Mapped[str] = mapped_column(
        String(3), ForeignKey("currency.code"), nullable=False
    )
    #: IANA 시간대 (예: Asia/Seoul)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    #: BCP 47 (예: ko-KR)
    locale: Mapped[str] = mapped_column(String(35), nullable=False)
    settings: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="ACTIVE", server_default="ACTIVE"
    )


class AppUser(Base):
    """전역 신원. 기업 소속·역할·활성은 membership 단위(data-model §3.1)."""

    __tablename__ = APP_USER_TABLE
    __table_args__ = (
        UniqueConstraint("email"),
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="status"),
        CheckConstraint("email = lower(email)", name="email_lowercase"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    #: 로그인 ID. 앞뒤 공백 제거·소문자로 정규화해 저장한다(유일).
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    #: Argon2id PHC 문자열. 응답·로그에 내보내지 않는다. 시스템 사용자는 NULL(로그인 불가).
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    display_name: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ACTIVE)
    #: 시스템 사용자(Worker 행위자 등, F-08 시드). 로그인할 수 없다.
    is_system: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class CompanyMembership(Versioned, Base):
    """기업 소속. 로그인하면 `is_default` membership의 기업이 현재 기업이 된다(D-10, V-22)."""

    __tablename__ = "company_membership"
    __table_args__ = (
        # 소유자 복합 FK `company_fk("owner_user_id", "company_membership", "user_id")`의 대상(data-model §1.1)
        UniqueConstraint("company_id", "user_id"),
        # membership_role 복합 FK `(company_id, membership_id)`의 대상 (F-05, 0011)
        UniqueConstraint("company_id", "id"),
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="status"),
        CheckConstraint(
            "(status = 'ACTIVE') = (deactivated_at IS NULL)", name="deactivated_at_status"
        ),
        # 사용자당 기본 membership은 하나
        Index("ix_company_membership_user_id", "user_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    company_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{COMPANY_TABLE}.id"), nullable=False
    )
    user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey(f"{APP_USER_TABLE}.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default=ACTIVE)
    is_default: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    deactivated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class UserSession(Base):
    """서버 세션 저장소. 세션 토큰·CSRF 토큰은 해시(SHA-256)만 저장한다(ADR-012 v0.3)."""

    __tablename__ = "user_session"
    __table_args__ = (
        UniqueConstraint("token_hash"),
        ForeignKeyConstraint(
            ["company_id", "user_id"],
            ["company_membership.company_id", "company_membership.user_id"],
        ),
        Index("ix_user_session_user_id", "user_id"),
        Index("ix_user_session_company_id_user_id", "company_id", "user_id"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    user_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey(f"{APP_USER_TABLE}.id"), nullable=False)
    #: 세션의 현재 기업(로그인 시 기본 membership). 기업 전환은 MVP 밖.
    company_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey(f"{COMPANY_TABLE}.id"), nullable=False
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    csrf_token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    idle_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    absolute_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    #: LOGOUT · MEMBERSHIP_DEACTIVATED · USER_DEACTIVATED · ROLES_CHANGED · ...
    revoked_reason: Mapped[str | None] = mapped_column(String(32), nullable=True)


class LoginThrottle(Base):
    """로그인 실패 제한 상태 (owner-decisions §6: 같은 계정 연속 20회 실패 → 1분 잠금).

    키는 정규화 이메일의 HMAC-SHA256(`application.tokens.login_key`) — 이메일 원문을 저장하지 않고, 계정 존재와
    무관하게 같은 규칙으로 센다(계정 존재 노출 방지). 행은 실패가 있을 때만 있다: 성공하면 지우고, 잠금이 끝난
    행은 다음 시도 때 초기화하거나 로그인 시도마다 최대 100건씩 함께 지운다(만료되면 어차피 횟수 0).
    """

    __tablename__ = LOGIN_THROTTLE_TABLE
    __table_args__ = (
        CheckConstraint("failed_count >= 0", name="failed_count"),
        Index("ix_login_throttle_locked_until", "locked_until"),
    )

    #: HMAC-SHA256 16진 64자
    key_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    failed_count: Mapped[int] = mapped_column(Integer, nullable=False)
    #: 잠금 만료 시각. 이 시각 전에는 맞는 비밀번호도 거부한다
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


# 사용자당 기본 membership은 하나 (부분 유일 인덱스)
Index(
    "uq_company_membership_user_id_default",
    CompanyMembership.user_id,
    unique=True,
    postgresql_where=CompanyMembership.is_default,
)
