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
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any, Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy import Connection, Engine
from sqlalchemy.orm import Session

from chz_crm.modules.iam.domain.auth import mask_email, normalize_email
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

if TYPE_CHECKING:
    from chz_crm.modules.iam.application.seed_admin import CompanyPreparer, SeedAdminSettings
    from chz_crm.modules.iam.application.seed_dev_users import DevUserSettings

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
    #: 관리자 비밀번호 재설정 명령(P3-0b) — 그 사용자의 모든 세션
    PASSWORD_RESET = "PASSWORD_RESET"  # noqa: S105 - 사유 코드(비밀값 아님)


# ---------------------------------------------------------------- 보안 이벤트 (F-06이 기록기를 단다)


class SecurityEventType(enum.StrEnum):
    LOGIN_SUCCEEDED = "LOGIN_SUCCEEDED"
    LOGIN_FAILED = "LOGIN_FAILED"
    ACCOUNT_LOCKED = "ACCOUNT_LOCKED"
    ACCOUNT_UNLOCKED = "ACCOUNT_UNLOCKED"
    LOGOUT = "LOGOUT"
    #: 관리자 비밀번호 재설정(P3-0b). 비밀번호는 기록하지 않는다
    PASSWORD_RESET = "PASSWORD_RESET"  # noqa: S105 - 이벤트 유형(비밀값 아님)
    #: 대상 없음·시스템 사용자 등으로 거부된 재설정 시도
    PASSWORD_RESET_FAILED = "PASSWORD_RESET_FAILED"  # noqa: S105 - 이벤트 유형(비밀값 아님)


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
    #: 요청 밖(CLI)에서 기록할 때 명령 실행 1회마다 새로 만든 추적 ID. 없으면 요청 컨텍스트의 값
    trace_id: str | None = None
    #: 행위자 맥락 등 부가 정보(비밀값 금지). 예: CLI 실행 주체 `{actorType, osUser, host}`
    detail: Mapping[str, Any] | None = None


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
    """`<resource>.<action>` 권한과 범위(`OWN`·`COMPANY`)·접근 수준(`FULL`·`SUMMARY`, api-conventions §3.2)."""

    permission: str
    scope: str
    #: `SUMMARY` = 요약 필드만(api-conventions §3.2의 `S`, D-11). F-05
    access_level: str = "FULL"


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
    """빈 구현: 역할·권한 없음. 앱은 F-05의 `rbac_authorization_provider()`를 등록한다(테스트 대역용)."""

    def authorization_for(
        self, session: Session, *, company_id: UUID, user_id: UUID
    ) -> AuthorizationSummary:
        return AuthorizationSummary()


def rbac_authorization_provider() -> AuthorizationProvider:
    """`/auth/me` 역할·권한 제공자(F-05, `role`·`role_permission`·`membership_role`). composition이 등록한다."""
    from chz_crm.modules.iam.application.rbac_provider import RbacAuthorizationProvider

    return RbacAuthorizationProvider()


# ---------------------------------------------------------------- RBAC·데이터 범위 (F-05, ADR-013)
# PHASE 3 모듈이 쓰는 진입점:
# - 권한 선언·검사: 모듈 수준 상수 `ACCOUNT_READ = Permission("account.read")`.
#   조회 라우트 `Depends(ACCOUNT_READ)` → `Authorization`(없으면 403). 명령 라우트는
#   `dependencies=[Depends(ACCOUNT_UPDATE.declared)]` + `Command(authorize=ACCOUNT_UPDATE.authorize, ...)`.
# - 리소스 스코프 등록: `ACCOUNT_SCOPE = register_resource_scope("account", entity=Account,
#   read_permission="account.read", fn=account_scope)`. `fn(authorization, permission) -> RowScope`,
#   소유자 기반이면 `owner_scope(...)`. 목록 `ACCOUNT_SCOPE.select(...)`, 단건 `.get(...)`(범위 밖 404),
#   집계 `.count_by_level(...)`. 명령의 범위 단계는 `ACCOUNT_SCOPE.get(..., permission="account.update",
#   for_update=True)`.
# - 소유자 지정·이관·배정: `lock_assignable_member(session, company_id=..., user_id=...)` (409 INACTIVE_ASSIGNEE).
# - 교차 권한 스위트 등록: `tests/rbac/endpoints.py` (backend/README "RBAC").

from chz_crm.modules.iam.application.authorization import (  # noqa: E402
    RESOURCE_SCOPES,
    ResourceScope,
    RowScope,
    forbidden,
    load_authorization,
    not_found,
    owner_scope,
    register_resource_scope,
)
from chz_crm.modules.iam.application.permissions import (  # noqa: E402 - 위 계약 타입 정의 뒤에 둔다
    CONTEXT_KEY as AUTHORIZATION_CONTEXT_KEY,
)
from chz_crm.modules.iam.application.permissions import (  # noqa: E402
    Permission,
    RouteAccess,
    RouteAccessUndeclared,
    check_route_access,
    route_access,
)
from chz_crm.modules.iam.domain.rbac import (  # noqa: E402
    PERMISSIONS,
    ROLE_GRANTS,
    ROLE_NAMES,
    SUPPORTED_SCOPES,
    AccessLevel,
    Authorization,
    Grant,
    RoleCode,
    Scope,
    ScopeNotSupported,
    UnknownPermission,
    grants_of_roles,
    parse_scope,
)


def seed_company_roles(
    conn: Connection, *, company_id: UUID, actor_user_id: UUID, now: datetime
) -> None:
    """한 기업의 기본 역할 4종·권한표 시드(멱등). 시드 경로 전용(`provisioning.ROLE_SEEDERS`)."""
    from chz_crm.modules.iam.application import rbac_admin

    rbac_admin.seed_company_roles(conn, company_id=company_id, actor_user_id=actor_user_id, now=now)


def role_seeder(conn: Connection, company_id: UUID, actor_user_id: UUID, now: datetime) -> None:
    """`provisioning.CompanySeeder` 형태의 역할 시드."""
    seed_company_roles(conn, company_id=company_id, actor_user_id=actor_user_id, now=now)


def assign_roles(
    session: Session, *, company_id: UUID, user_id: UUID, roles: Sequence[RoleCode], now: datetime
) -> bool:
    """membership 역할 변경(호출하는 쪽 트랜잭션). 바뀌면 그 membership 세션을 즉시 무효화하고 True."""
    from chz_crm.modules.iam.application import rbac_admin

    return rbac_admin.assign_roles(
        session, company_id=company_id, user_id=user_id, roles=roles, now=now
    )


def lock_assignable_member(session: Session, *, company_id: UUID, user_id: UUID) -> None:
    """소유자·담당자 지정 대상이 같은 기업의 활성 membership인지 확인하고 `FOR SHARE`로 잠근다.
    아니면 409 `INACTIVE_ASSIGNEE`(rules §3.2)."""
    from chz_crm.modules.iam.application import rbac_admin

    rbac_admin.lock_assignable_member(session, company_id=company_id, user_id=user_id)


def lock_assignable_members(
    session: Session, *, company_id: UUID, user_ids: Collection[UUID]
) -> None:
    """여러 소유자를 한 트랜잭션에서 지정할 때(Lead 전환) membership 행을 `id` 오름차순으로 함께 `FOR SHARE`.
    하나라도 활성이 아니면 409 `INACTIVE_ASSIGNEE`. 이미 잠근 행을 `lock_assignable_member`로 다시 잡아도 된다."""
    from chz_crm.modules.iam.application import rbac_admin

    rbac_admin.lock_assignable_members(session, company_id=company_id, user_ids=user_ids)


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


class PasswordResetRefused(Exception):
    """시스템 사용자(로그인 불가 행위자)의 비밀번호는 재설정하지 않는다."""


@dataclass(frozen=True)
class PasswordResetResult:
    user_id: UUID
    revoked_sessions: int
    lock_cleared: bool


def reset_password_by_email(
    session: Session,
    hooks: HookRegistry,
    *,
    email: str,
    new_password: str,
    now: datetime,
    actor_user_id: UUID,
    settings: Settings,
    trace_id: str | None = None,
    actor_detail: Mapping[str, Any] | None = None,
) -> PasswordResetResult | None:
    """관리자 비밀번호 재설정(운영 명령). 사용자가 없으면 None. 모든 세션 무효화·잠금 해제·보안 이벤트 포함."""
    from chz_crm.modules.iam.application import auth_service

    return auth_service.reset_password_by_email(
        session,
        hooks,
        email=email,
        new_password=new_password,
        now=now,
        actor_user_id=actor_user_id,
        settings=settings,
        trace_id=trace_id,
        actor_detail=actor_detail,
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


def system_user_id(session: Session) -> UUID:
    """시드된 SYSTEM 행위자(`app_user.is_system`)의 id — Worker 작업의 `created_by`·`updated_by`(V7 C-11).

    읽기만 한다(만들지 않는다). 없으면 시드 누락이므로 `LookupError`."""
    from chz_crm.modules.iam.application.reference_seed import SYSTEM_USER_EMAIL
    from chz_crm.modules.iam.infrastructure import identity_repository

    user = identity_repository.find_user_by_email(session, SYSTEM_USER_EMAIL)
    if user is None or not user.is_system:
        raise LookupError("시스템 사용자가 시드되지 않았다 (python -m chz_crm.provisioning)")
    return user.id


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


def company_seed_summary(conn: Connection, *, company_id: UUID) -> dict[str, int]:
    """시드 명령 요약용: 그 기업의 코드셋·코드값·세율·단위·역할·권한 행 수(시드 경로 전용)."""
    from chz_crm.modules.iam.application import reference_seed

    return reference_seed.company_seed_summary(conn, company_id=company_id)


# ---------------------------------------------------------------- 시드 명령 (진입점은 chz_crm.provisioning)


def load_seed_admin_settings() -> SeedAdminSettings:
    """`CRM_SEED_ADMIN_*`·`CRM_SEED_COMPANY_*` 환경 변수 → 최초 관리자 시드 설정(비밀번호는 환경 변수로만)."""
    from chz_crm.modules.iam.application.seed_admin import SeedAdminSettings

    return SeedAdminSettings()


def seed_admin(
    conn: Connection, seed: SeedAdminSettings, *, now: datetime, prepare_company: CompanyPreparer
) -> UUID | None:
    """최초 관리자 시드(F-04·F-05). 기업은 `prepare_company`로 준비한다(기준 정보·역할 포함, 멱등)."""
    from chz_crm.modules.iam.application import seed_admin as module

    return module.seed_admin(conn, seed, now=now, prepare_company=prepare_company)


def default_company_of(conn: Connection, email: str) -> UUID | None:
    """이 이메일 사용자의 기본 기업 id(시드 경로 전용). 없으면 None."""
    from chz_crm.modules.iam.application import seed_admin as module

    return module.default_company_of(conn, email)


def load_dev_user_settings() -> DevUserSettings:
    """`CRM_SEED_DEV_PASSWORD`·`CRM_SEED_*_EMAIL` 환경 변수 → 역할별 개발 시드 사용자 설정(P3-0b)."""
    from chz_crm.modules.iam.application.seed_dev_users import DevUserSettings

    return DevUserSettings()


def seed_dev_users(
    conn: Connection,
    seed: DevUserSettings,
    *,
    env: str,
    now: datetime,
    prepare_company: CompanyPreparer,
) -> list[UUID]:
    """역할별 개발·CI 시드 사용자 3종(운영이면 거부). 대상 기업은 먼저 `prepare_company`로 준비한다."""
    from chz_crm.modules.iam.application import seed_dev_users as module

    return module.seed_dev_users(conn, seed, env=env, now=now, prepare_company=prepare_company)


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


from chz_crm.modules.iam.application.lookups import CodeValueRef  # noqa: E402


def member_display_names(
    session: Session, *, company_id: UUID, user_ids: Sequence[UUID]
) -> dict[UUID, str]:
    """그 기업 membership이 있는 사용자의 표시명(소유자 참조 요약, PHASE 3). 다른 기업 사용자는 빠진다."""
    from chz_crm.modules.iam.application import lookups

    return lookups.member_display_names(session, company_id=company_id, user_ids=user_ids)


def code_values(session: Session, ids: Sequence[UUID]) -> dict[UUID, CodeValueRef]:
    """공통 코드값 id → 참조 요약(코드셋 코드·코드·표시명·활성). 없는 id·다른 기업 id는 빠진다."""
    from chz_crm.modules.iam.application import lookups

    return lookups.code_values(session, ids)


def company_base_currency(session: Session, *, company_id: UUID) -> str:
    """기업 기준 통화(ISO 4217, 금액 자릿수의 기준). 요청 트랜잭션(같은 기업 컨텍스트)에서 읽는다(V3)."""
    from chz_crm.modules.iam.application import company_info

    return company_info.base_currency(session, company_id=company_id)


def company_timezone(session: Session, *, company_id: UUID) -> str:
    """기업 시간대(IANA 이름, Task 기한 경계의 기준). 요청 트랜잭션(같은 기업 컨텍스트)에서 읽는다(V4)."""
    from chz_crm.modules.iam.application import company_info

    return company_info.timezone(session, company_id=company_id)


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


# ---------------------------------------------------------------- 기준 정보 조회 (단위·세율) — catalog 등 다른 모듈용
@dataclass(frozen=True)
class UnitOfMeasureRef:
    id: UUID
    code: str
    name: str
    decimal_places: int


@dataclass(frozen=True)
class TaxRateRef:
    id: UUID
    code: str
    #: 퍼센트, 소수 2자리
    rate: Decimal
    is_active: bool


def unit_of_measure_refs(session: Session, ids: Collection[UUID]) -> dict[UUID, UnitOfMeasureRef]:
    """현재 기업 컨텍스트의 판매 단위(자동 기업 필터). 없는 id는 결과에 없다."""
    from chz_crm.modules.iam.application import reference_lookup

    return reference_lookup.unit_of_measure_refs(session, ids)


def tax_rate_refs(session: Session, ids: Collection[UUID]) -> dict[UUID, TaxRateRef]:
    """현재 기업 컨텍스트의 세율. 없는 id는 결과에 없다."""
    from chz_crm.modules.iam.application import reference_lookup

    return reference_lookup.tax_rate_refs(session, ids)


def default_tax_rate(session: Session) -> TaxRateRef | None:
    """현재 기업의 기본 세율(시드 10%). 견적 행 세율의 기본값(품목 기본 세율이 없을 때, dm §1.3). 없으면 None."""
    from chz_crm.modules.iam.application import reference_lookup

    return reference_lookup.default_tax_rate(session)


__all__ = [
    "AUTHORIZATION_CONTEXT_KEY",
    "AUTHORIZATION_PROVIDER",
    "BASE_CURRENCY_CHANGE_GUARD",
    "BASE_CURRENCY_LOCKED",
    "CODE_IN_USE",
    "CODE_USAGE_GUARD",
    "COMPANY_REFERENCE_PROVIDER",
    "DOC_TYPES",
    "INVALID_COMPANY_SETTINGS",
    "PERMISSIONS",
    "RESOURCE_SCOPES",
    "ROLE_GRANTS",
    "ROLE_NAMES",
    "SECURITY_EVENT_RECORDER",
    "SUPPORTED_SCOPES",
    "SYSTEM_CODE_PROTECTED",
    "AccessLevel",
    "Authorization",
    "AuthorizationProvider",
    "AuthorizationSummary",
    "BaseCurrencyChangeGuard",
    "CodeUsageGuard",
    "CodeValueRef",
    "CompanyReferenceProvider",
    "DocType",
    "EmptyAuthorizationProvider",
    "EmptyCompanyReferenceProvider",
    "Grant",
    "NoopSecurityEventRecorder",
    "PasswordResetRefused",
    "PasswordResetResult",
    "Permission",
    "PermissionGrant",
    "Principal",
    "ReferenceDataError",
    "ResourceScope",
    "RevokeReason",
    "RoleCode",
    "RouteAccess",
    "RouteAccessUndeclared",
    "RowScope",
    "Scope",
    "ScopeNotSupported",
    "SecurityEvent",
    "SecurityEventReason",
    "SecurityEventRecorder",
    "SecurityEventType",
    "StageSummary",
    "TaxRateRef",
    "UnitOfMeasureRef",
    "UnknownPermission",
    "allocate_gapless_number",
    "assign_roles",
    "business_year",
    "check_route_access",
    "code_values",
    "company_base_currency",
    "company_reference_provider",
    "company_seed_summary",
    "company_timezone",
    "deactivate_membership",
    "default_company_of",
    "default_tax_rate",
    "delete_code_value",
    "ensure_system_user",
    "forbidden",
    "format_number",
    "grants_of_roles",
    "list_company_ids",
    "load_authorization",
    "load_currency_minor_units",
    "load_dev_user_settings",
    "load_seed_admin_settings",
    "lock_assignable_member",
    "lock_assignable_members",
    "mask_email",
    "member_display_names",
    "normalize_email",
    "not_found",
    "owner_scope",
    "parse_scope",
    "preallocate_number",
    "rbac_authorization_provider",
    "register_resource_scope",
    "reset_password_by_email",
    "revoke_membership_sessions",
    "revoke_user_sessions",
    "role_seeder",
    "route_access",
    "seed_admin",
    "seed_company_reference",
    "seed_company_roles",
    "seed_dev_users",
    "system_user_id",
    "tax_rate_refs",
    "unit_of_measure_refs",
    "unlock_account",
    "update_code_value",
    "update_company_settings",
    "validate_locale",
    "validate_timezone",
]
