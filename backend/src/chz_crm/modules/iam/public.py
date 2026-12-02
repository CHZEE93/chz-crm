"""iam 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

F-04가 여는 자리 — 세 자리 모두 필수 `HookPoint`이고, 기본 구현(아무것도 하지 않음·빈 값)이
`chz_crm.composition`에 등록돼 있다. 뒤 Task는 자기 구현을 **더 등록**한다
(결과가 합쳐지므로 기본 구현은 그대로 둬도 된다).

| 자리 | 채울 Task | 호출 시점·세션 |
|---|---|---|
| `SECURITY_EVENT_RECORDER` | F-06 (`security_event`) | 로그인 성공·실패, 잠금·해제, 로그아웃 |
| `AUTHORIZATION_PROVIDER` | F-05 (역할·권한·범위) | `/auth/me`. 요청 트랜잭션(기업 컨텍스트 설정됨) |
| `COMPANY_REFERENCE_PROVIDER` | F-08 (통화 자릿수·단계 목록) | `/auth/me`. 요청 트랜잭션(기업 컨텍스트 설정됨) |

구현 규칙(rules §4와 같음): 넘겨받은 세션만 쓰고 새 커넥션·트랜잭션을 열거나 커밋·롤백하지 않는다.

보안 이벤트 세션: 로그인·로그아웃은 iam이 연 **보조 풀 독립 트랜잭션**(rules §5 방식 B, T-2)이고 기업
컨텍스트가 없다(`security_event`는 RLS 제외, `company_id` NULL 허용). iam은 기록 호출을 **SAVEPOINT로 감싸**
기록기가 예외를 던져도 그 부분만 되돌리고 오류 로그(`traceId`·이벤트 유형)를 남긴 뒤 요청을 계속한다
(Architect 결정 2026-12-01). 로그인 실패 횟수·잠금 상태는 보안 이벤트가 아니라 `login_throttle` 행이며, 그 기록이
실패하면 요청이 실패한다.

그 밖의 진입점
- 세션 무효화(호출하는 쪽 트랜잭션): `revoke_membership_sessions`(F-05 역할 변경 시
  `reason=RevokeReason.ROLES_CHANGED`), `revoke_user_sessions`, `deactivate_membership`,
  수동 잠금 해제 `unlock_account`.
- 인증된 요청: 라우트는 `chz_crm.shared.command.AuthenticatedTenant`·`AuthenticatedMutation`·명령 실행기를 쓴다.
  `request.state.principal`은 `Principal`(사용자·기업·세션).
"""

from __future__ import annotations

import enum
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy import Connection, Engine
from sqlalchemy.orm import Session

from chz_crm.modules.iam.domain.reference_data import (
    BASE_CURRENCY_LOCKED,
    CODE_IN_USE,
    DOC_TYPES,
    INVALID_COMPANY_SETTINGS,
    SYSTEM_CODE_PROTECTED,
    DocType,
    ReferenceDataError,
    business_year,
    format_number,
    validate_locale,
    validate_timezone,
)
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.hooks import HookPoint, HookRegistry, HookRejection
from chz_crm.shared.tenancy import TenantContext

# ---------------------------------------------------------------- 인증 주체·세션 무효화 사유


@dataclass(frozen=True)
class Principal:
    """인증된 요청의 주체 (ADR-012 `CurrentPrincipal`의 신원·기업 부분. 역할·범위는 F-05)."""

    user_id: UUID
    company_id: UUID
    session_id: UUID
    csrf_token_hash: str

    @property
    def tenant(self) -> TenantContext:
        return TenantContext(company_id=self.company_id, user_id=self.user_id)


class RevokeReason(enum.StrEnum):
    LOGOUT = "LOGOUT"
    MEMBERSHIP_DEACTIVATED = "MEMBERSHIP_DEACTIVATED"
    USER_DEACTIVATED = "USER_DEACTIVATED"
    #: F-05가 역할 변경 시 `revoke_membership_sessions(..., reason=ROLES_CHANGED)`로 부른다
    ROLES_CHANGED = "ROLES_CHANGED"


# ---------------------------------------------------------------- 보안 이벤트 (F-06이 기록기를 단다)


class SecurityEventType(enum.StrEnum):
    LOGIN_SUCCEEDED = "LOGIN_SUCCEEDED"
    LOGIN_FAILED = "LOGIN_FAILED"
    ACCOUNT_LOCKED = "ACCOUNT_LOCKED"
    ACCOUNT_UNLOCKED = "ACCOUNT_UNLOCKED"
    LOGOUT = "LOGOUT"


class SecurityEventReason(enum.StrEnum):
    # LOGIN_FAILED
    UNKNOWN_ACCOUNT = "UNKNOWN_ACCOUNT"
    WRONG_PASSWORD = "WRONG_PASSWORD"  # noqa: S105 - 사유 코드(비밀값 아님)
    ACCOUNT_LOCKED = "ACCOUNT_LOCKED"
    USER_INACTIVE = "USER_INACTIVE"
    SYSTEM_USER = "SYSTEM_USER"
    NO_ACTIVE_MEMBERSHIP = "NO_ACTIVE_MEMBERSHIP"
    COMPANY_INACTIVE = "COMPANY_INACTIVE"
    # ACCOUNT_LOCKED
    TOO_MANY_FAILURES = "TOO_MANY_FAILURES"
    # ACCOUNT_UNLOCKED
    LOCK_EXPIRED = "LOCK_EXPIRED"
    MANUAL = "MANUAL"


@dataclass(frozen=True)
class SecurityEvent:
    """보안 이벤트 한 건. 비밀번호·토큰 등 비밀값과 **이메일 원문**은 담지 않는다(F-06b)."""

    event_type: SecurityEventType
    occurred_at: datetime
    #: 대상 사용자. 없는 계정으로 로그인 실패하면 None
    user_id: UUID | None = None
    #: 기업이 정해졌으면 그 기업(로그인 성공·로그아웃). 로그인 전 실패는 None
    company_id: UUID | None = None
    #: 시도한 로그인 ID의 HMAC-SHA256 16진 — `login_throttle` 키와 같은 키·정규화(F-06b). 로그인 실패 추적용
    email_hmac: str | None = None
    #: 시도한 로그인 ID의 마스킹 표시(로컬부 앞 2자 + `***` + `@도메인`, `mask_email`)
    email_masked: str | None = None
    client_ip: str | None = None
    session_id: UUID | None = None
    reason: SecurityEventReason | None = None
    #: 수동 해제 등 행위자가 따로 있을 때
    actor_user_id: UUID | None = None


@runtime_checkable
class SecurityEventRecorder(Protocol):
    def record(self, session: Session, event: SecurityEvent) -> None:
        """`session`에 기록만 한다(커밋·롤백은 iam). 예외를 던져도 된다 — iam이 SAVEPOINT로 되돌리고
        오류 로그를 남기며, 로그인·로그아웃 요청은 실패시키지 않는다."""
        ...


SECURITY_EVENT_RECORDER: HookPoint[SecurityEventRecorder] = HookPoint(
    "iam.SecurityEventRecorder", SecurityEventRecorder, required=True
)


class NoopSecurityEventRecorder:
    """기본 구현: 아무것도 기록하지 않는다. F-06이 `security_event` 기록기를 등록한다."""

    def record(self, session: Session, event: SecurityEvent) -> None:
        return None


# ---------------------------------------------------------------- 역할·권한 (F-05)


@dataclass(frozen=True)
class PermissionGrant:
    """`<resource>.<action>` 권한과 범위(`OWN`·`COMPANY`, api-conventions §3.2)."""

    permission: str
    scope: str


@dataclass(frozen=True)
class AuthorizationSummary:
    roles: tuple[str, ...] = ()
    permissions: tuple[PermissionGrant, ...] = ()


@runtime_checkable
class AuthorizationProvider(Protocol):
    def authorization_for(
        self, session: Session, *, company_id: UUID, user_id: UUID
    ) -> AuthorizationSummary: ...


AUTHORIZATION_PROVIDER: HookPoint[AuthorizationProvider] = HookPoint(
    "iam.AuthorizationProvider", AuthorizationProvider, required=True
)


class EmptyAuthorizationProvider:
    """기본 구현: 역할·권한 없음(F-05 전). 메뉴·버튼은 모두 숨겨진다(최종 판단은 서버)."""

    def authorization_for(
        self, session: Session, *, company_id: UUID, user_id: UUID
    ) -> AuthorizationSummary:
        return AuthorizationSummary()


# ---------------------------------------------------------------- 기준 정보 (F-08)


@dataclass(frozen=True)
class StageSummary:
    """`/auth/me` 단계 목록 항목 (api-conventions §9)."""

    stage_key: str
    label: str
    category: str
    allows_quote_send: bool
    sort_order: int


@runtime_checkable
class CompanyReferenceProvider(Protocol):
    def currency_minor_unit(self, session: Session, *, currency_code: str) -> int | None:
        """통화 자릿수. 모르면 None."""
        ...

    def stages(self, session: Session, *, company_id: UUID) -> Sequence[StageSummary]: ...


COMPANY_REFERENCE_PROVIDER: HookPoint[CompanyReferenceProvider] = HookPoint(
    "iam.CompanyReferenceProvider", CompanyReferenceProvider, required=True
)


class EmptyCompanyReferenceProvider:
    """기본 구현(F-08 전): 통화 자릿수 모름(None), 단계 목록 없음."""

    def currency_minor_unit(self, session: Session, *, currency_code: str) -> int | None:
        return None

    def stages(self, session: Session, *, company_id: UUID) -> Sequence[StageSummary]:
        return ()


# ---------------------------------------------------------------- 세션 무효화·membership·잠금 해제 (facade)
# 구현은 application에 있다. public이 application을 모듈 수준에서 import하면 순환(application → public)이
# 생기므로 호출 시점에 가져온다.


def revoke_membership_sessions(
    session: Session, *, company_id: UUID, user_id: UUID, now: datetime, reason: RevokeReason
) -> int:
    """그 기업 membership으로 발급된 유효 세션을 모두 즉시 무효화한다(호출하는 쪽 트랜잭션). 건수."""
    from chz_crm.modules.iam.application import auth_service

    return auth_service.revoke_membership_sessions(
        session, company_id=company_id, user_id=user_id, now=now, reason=reason
    )


def revoke_user_sessions(
    session: Session, *, user_id: UUID, now: datetime, reason: RevokeReason
) -> int:
    """사용자의 모든 기업 세션을 즉시 무효화한다(호출하는 쪽 트랜잭션). 건수."""
    from chz_crm.modules.iam.application import auth_service

    return auth_service.revoke_user_sessions(session, user_id=user_id, now=now, reason=reason)


def deactivate_membership(
    session: Session, *, company_id: UUID, user_id: UUID, now: datetime
) -> bool:
    """membership 비활성화 + 그 membership 세션 즉시 무효화. 이미 비활성이면 False."""
    from chz_crm.modules.iam.application import auth_service

    return auth_service.deactivate_membership(
        session, company_id=company_id, user_id=user_id, now=now
    )


def unlock_account(
    session: Session,
    hooks: HookRegistry,
    *,
    user_id: UUID,
    now: datetime,
    actor_user_id: UUID,
    settings: Settings,
) -> bool:
    """운영 관리자의 수동 잠금 해제(owner-decisions §6). 잠겨 있지 않으면 False."""
    from chz_crm.modules.iam.application import auth_service

    return auth_service.unlock_account(
        session, hooks, user_id=user_id, now=now, actor_user_id=actor_user_id, settings=settings
    )


# ---------------------------------------------------------------- 기준 정보·채번 (F-08)
# 기준 정보 시드·채번·코드값 보호·기업 설정 검증. 구현은 application에 있다(호출 시점에 가져온다).


@runtime_checkable
class CodeUsageGuard(Protocol):
    """코드값이 업무 데이터에서 쓰이는지 알려 준다. 쓰이면 `HookRejection`(삭제는 거부, 비활성화만 가능).

    코드를 참조하는 하류 모듈(리드·기회 등, PHASE 3)이 구현한다. 선택 훅이다(구현 0개면 '사용 중 아님').
    """

    def check(
        self, session: Session, *, code_set_code: str, code_value_id: UUID
    ) -> HookRejection | None: ...


CODE_USAGE_GUARD: HookPoint[CodeUsageGuard] = HookPoint("iam.CodeUsageGuard", CodeUsageGuard)


@runtime_checkable
class BaseCurrencyChangeGuard(Protocol):
    """기업의 거래 데이터(견적·기회·금액을 가진 행)가 있으면 `HookRejection` — 기준 통화를 바꿀 수 없다.

    거래 테이블을 만드는 하류 모듈(PHASE 3)이 구현한다. 선택 훅이다(구현 0개면 '거래 데이터 없음').
    """

    def check(self, session: Session, *, company_id: UUID) -> HookRejection | None: ...


BASE_CURRENCY_CHANGE_GUARD: HookPoint[BaseCurrencyChangeGuard] = HookPoint(
    "iam.BaseCurrencyChangeGuard", BaseCurrencyChangeGuard
)


def company_reference_provider() -> CompanyReferenceProvider:
    """`/auth/me` 제공자의 통화 자릿수 부분(`currency` 테이블). composition이 `iam`으로 등록한다."""
    from chz_crm.modules.iam.application.reference_provider import CurrencyReference

    return CurrencyReference()


def load_currency_minor_units(engine: Engine) -> dict[str, int]:
    """`currency` 테이블의 통화별 minor unit. 앱 시작 시 `shared.decimals.set_currency_minor_units()`에 넘긴다."""
    from chz_crm.modules.iam.application import reference_provider

    return reference_provider.load_currency_minor_units(engine)


def ensure_system_user(conn: Connection, *, now: datetime) -> UUID:
    """SYSTEM 행위자용 `app_user`(로그인 불가)를 만들거나 기존 id를 돌려준다. 시드 경로 전용(crm_owner)."""
    from chz_crm.modules.iam.application import reference_seed

    return reference_seed.ensure_system_user(conn, now=now)


def seed_company_reference(
    conn: Connection, *, company_id: UUID, actor_user_id: UUID, now: datetime
) -> None:
    """한 기업의 iam 기준 정보(코드셋·세율·단위·채번 행·설정 기본값) 시드(멱등). 시드 경로 전용."""
    from chz_crm.modules.iam.application import reference_seed

    reference_seed.seed_company_reference(
        conn, company_id=company_id, actor_user_id=actor_user_id, now=now
    )


def list_company_ids(engine: Engine) -> list[UUID]:
    """모든 기업 id. 부트스트랩 관리자(RLS 우회) 접속의 엔진으로만 의미가 있다(시드 서비스 전용)."""
    from chz_crm.modules.iam.application import reference_seed

    return reference_seed.list_company_ids(engine)


def allocate_gapless_number(session: Session, doc_type: DocType) -> str:
    """결번 없는 번호(견적)를 **업무 트랜잭션 안에서** 발급한다(`number_sequence FOR UPDATE`, 잠금 순서 마지막)."""
    from chz_crm.modules.iam.application import numbering

    return numbering.allocate_gapless_number(session, doc_type)


def preallocate_number(
    database: Database, *, tenant: TenantContext, doc_type: DocType, now: datetime
) -> str:
    """결번 허용 번호(고객·기회)를 보조 풀의 짧은 독립 트랜잭션으로 미리 발급한다."""
    from chz_crm.modules.iam.application import numbering

    return numbering.preallocate_number(database, tenant=tenant, doc_type=doc_type, now=now)


def update_code_value(session: Session, **kwargs: Any) -> Any:
    """코드값 변경(시스템 코드값은 표시명·정렬·활성만). 위반은 `ReferenceDataError`."""
    from chz_crm.modules.iam.application import reference_admin

    return reference_admin.update_code_value(session, **kwargs)


def delete_code_value(session: Session, hooks: HookRegistry, *, code_value_id: UUID) -> None:
    """코드값 삭제(시스템 코드값·사용 중인 코드는 거부). 위반은 `ReferenceDataError`."""
    from chz_crm.modules.iam.application import reference_admin

    reference_admin.delete_code_value(session, hooks, code_value_id=code_value_id)


def update_company_settings(session: Session, hooks: HookRegistry, **kwargs: Any) -> Any:
    """기업 설정 변경(스키마 검증, 거래 데이터가 있으면 기준 통화 변경 거부). 위반은 `ReferenceDataError`."""
    from chz_crm.modules.iam.application import reference_admin

    return reference_admin.update_company_settings(session, hooks, **kwargs)


__all__ = [
    "AUTHORIZATION_PROVIDER",
    "BASE_CURRENCY_CHANGE_GUARD",
    "BASE_CURRENCY_LOCKED",
    "CODE_IN_USE",
    "CODE_USAGE_GUARD",
    "COMPANY_REFERENCE_PROVIDER",
    "DOC_TYPES",
    "INVALID_COMPANY_SETTINGS",
    "SECURITY_EVENT_RECORDER",
    "SYSTEM_CODE_PROTECTED",
    "AuthorizationProvider",
    "AuthorizationSummary",
    "BaseCurrencyChangeGuard",
    "CodeUsageGuard",
    "CompanyReferenceProvider",
    "DocType",
    "EmptyAuthorizationProvider",
    "EmptyCompanyReferenceProvider",
    "NoopSecurityEventRecorder",
    "PermissionGrant",
    "Principal",
    "ReferenceDataError",
    "RevokeReason",
    "SecurityEvent",
    "SecurityEventReason",
    "SecurityEventRecorder",
    "SecurityEventType",
    "StageSummary",
    "allocate_gapless_number",
    "business_year",
    "company_reference_provider",
    "deactivate_membership",
    "delete_code_value",
    "ensure_system_user",
    "format_number",
    "list_company_ids",
    "load_currency_minor_units",
    "preallocate_number",
    "revoke_membership_sessions",
    "revoke_user_sessions",
    "seed_company_reference",
    "unlock_account",
    "update_code_value",
    "update_company_settings",
    "validate_locale",
    "validate_timezone",
]
