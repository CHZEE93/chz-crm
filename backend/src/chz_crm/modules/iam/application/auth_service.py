"""로그인·세션·로그아웃·현재 사용자 (ADR-012, api-conventions §9, rules §1·§5).

트랜잭션 구성
- **로그인** (`login`):
  1. 주 풀, 기업 컨텍스트 없음: `app_user`(이메일) → 기본 `company_membership` (RLS 제외 테이블).
  2. 주 풀, **그 기업 컨텍스트 설정 뒤** `company` 조회(RLS) — 컨텍스트 전에 `company`를 읽지 않는다(rules §1).
  3. 비밀번호 검증(트랜잭션 밖, Argon2id). 없는 계정도 더미 해시를 검증한다.
  4. **보조 풀 독립 트랜잭션**(rules §5 방식 B, T-2): `login_throttle` 행(키 = 정규화 이메일 HMAC, 없는 계정도
     같음) `FOR UPDATE` → 잠금 판정·실패 횟수·잠금·해제·성공 시 행 삭제·끝난 잠금 행 정리(최대 100건)
     + 보안 이벤트 기록(`SECURITY_EVENT_RECORDER`, 기록기마다 SAVEPOINT — 기록 실패는 오류 로그만
     남기고 계속). 실패 횟수·잠금 상태 갱신이 실패하면 요청이 실패한다. 요청이 뒤에서 실패해도 남는다.
  5. 주 풀, 기업 컨텍스트: membership 재확인 → `user_session` 생성.
- **요청 인증** (`authenticate`): 주 풀 짧은 트랜잭션. 토큰 해시로 세션 조회 → 무효·만료 판정 → 사용자·
  membership 활성 재확인(비활성이면 그 자리에서 세션 무효화) → 마지막 활동·유휴 만료 갱신. 업무 트랜잭션 전.
- **로그아웃**: 주 풀에서 세션 무효화 → 보조 풀에서 보안 이벤트.
- 실패 응답: 없는 계정·틀린 비밀번호·비활성 사용자·비활성 membership·시스템 사용자는 **모두 같은 401**.
  잠금 중(맞는 비밀번호 포함, 없는 계정도 같음)은 429 `ACCOUNT_LOCKED` + `Retry-After`(api §6.1 "로그인 시도 제한").
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as contracts
from chz_crm.modules.iam.application import ports, tokens
from chz_crm.modules.iam.domain.auth import (
    CLEARED,
    LockoutPolicy,
    LockoutState,
    SessionPolicy,
    SessionState,
    after_failure,
    mask_email,
    normalize_email,
    session_state,
)
from chz_crm.modules.iam.infrastructure import identity_repository as repo
from chz_crm.modules.iam.infrastructure import passwords
from chz_crm.modules.iam.infrastructure.models import (
    ACTIVE,
    INACTIVE,
    AppUser,
    CompanyMembership,
    UserSession,
)
from chz_crm.modules.iam.public import (
    PasswordResetRefused,
    PasswordResetResult,
    Principal,
    RevokeReason,
)
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.tenancy import TenantContext

Reason = contracts.SecurityEventReason
EventType = contracts.SecurityEventType


class LoginThrottleKeyMissing(RuntimeError):
    """로그인 실패 제한 키(`CRM_LOGIN_THROTTLE_KEY`)가 없거나 짧다. API를 시작하지 않는다."""


MIN_THROTTLE_KEY_LENGTH = 32


@dataclass(frozen=True)
class AuthPolicy:
    session: SessionPolicy
    lockout: LockoutPolicy
    #: 정규화 이메일 HMAC 비밀 키 (repr에 나오지 않게)
    throttle_secret: str = field(repr=False, default="")
    #: 잠기지 않은 부분 실패 행을 지우는 기준(마지막 실패 후)과 한 번에 지우는 최대 건수
    throttle_stale_after: timedelta = timedelta(hours=24)
    throttle_purge_batch: int = 100


@dataclass(frozen=True)
class IssuedSession:
    token: str
    csrf_token: str
    principal: Principal
    absolute_expires_at: datetime


class LoginFailed(Exception):
    """401: 자격 증명이 맞지 않거나 로그인할 수 없는 계정. 사유는 응답에 내보내지 않는다."""

    def __init__(self, reason: Reason) -> None:
        super().__init__(reason.value)
        self.reason = reason


class AccountLocked(Exception):
    """429: 연속 실패로 잠긴 계정."""

    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__(f"locked for {retry_after_seconds}s")
        self.retry_after_seconds = retry_after_seconds


class SessionRejected(Exception):
    """401: 세션 없음·무효(`UNAUTHENTICATED`) 또는 만료(`SESSION_EXPIRED`)."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


UNAUTHENTICATED = "UNAUTHENTICATED"
SESSION_EXPIRED = "SESSION_EXPIRED"


# ---------------------------------------------------------------- 로그인


@dataclass(frozen=True)
class _Candidate:
    user_id: UUID
    password_hash: str | None
    company_id: UUID | None
    #: 로그인 가능 여부 판정(비밀번호와 무관). None이면 가능
    ineligible: Reason | None


def _load_candidate(database: Database, now: datetime, email: str) -> _Candidate | None:
    def read(session: Session) -> _Candidate | None:
        user = repo.find_user_by_email(session, email)
        if user is None:
            return None
        membership = repo.find_default_membership(session, user.id)
        ineligible: Reason | None = None
        if user.is_system:
            ineligible = Reason.SYSTEM_USER
        elif user.status != ACTIVE:
            ineligible = Reason.USER_INACTIVE
        elif membership is None or membership.status != ACTIVE:
            ineligible = Reason.NO_ACTIVE_MEMBERSHIP
        return _Candidate(
            user_id=user.id,
            password_hash=user.password_hash,
            company_id=membership.company_id if membership is not None else None,
            ineligible=ineligible,
        )

    candidate: _Candidate | None = database.unit_of_work(now=now, tenant=None).run(read)
    if candidate is None or candidate.ineligible is not None or candidate.company_id is None:
        return candidate

    # 기업이 정해진 뒤에만 기업 컨텍스트를 설정하고 company(RLS)를 읽는다 (rules §1 로그인 순서)
    tenant = TenantContext(company_id=candidate.company_id, user_id=candidate.user_id)

    def company_active(session: Session) -> bool:
        company = repo.get_company(session, candidate.company_id)  # type: ignore[arg-type]
        return company is not None and company.status == ACTIVE

    if not database.unit_of_work(now=now, tenant=tenant).run(company_active):
        return _Candidate(
            user_id=candidate.user_id,
            password_hash=candidate.password_hash,
            company_id=candidate.company_id,
            ineligible=Reason.COMPANY_INACTIVE,
        )
    return candidate


@dataclass(frozen=True)
class _Verdict:
    ok: bool
    reason: Reason | None = None
    retry_after: int | None = None


def _record(hooks: HookRegistry, session: Session, event: contracts.SecurityEvent) -> None:
    ports.record_security_event(hooks, session, event)  # 실패는 SAVEPOINT로 격리·로그 (요청은 계속)


def _apply_attempt(
    session: Session,
    hooks: HookRegistry,
    policy: AuthPolicy,
    *,
    now: datetime,
    email: str,
    key: str,
    client_ip: str | None,
    candidate: _Candidate | None,
    password_ok: bool,
) -> _Verdict:
    """보조 풀 독립 트랜잭션 안: 잠금 판정·실패 횟수(`login_throttle`)·이벤트. 결과와 무관하게 커밋된다.

    실패 횟수·잠금은 **정규화 이메일 키** 기준이다 — 없는 계정도 같은 규칙으로 세고 잠긴다(계정 존재 노출 방지).
    로그인할 수 없는 계정(비활성·시스템 등)은 비밀번호가 맞아도 실패로 센다(어느 경우든 같은 응답).
    """

    def event(event_type: EventType, reason: Reason | None = None, **kw: object) -> None:
        _record(
            hooks,
            session,
            contracts.SecurityEvent(
                event_type=event_type,
                occurred_at=now,
                user_id=candidate.user_id if candidate is not None else None,
                email_hmac=key,
                email_masked=mask_email(email),
                client_ip=client_ip,
                reason=reason,
                **kw,  # type: ignore[arg-type]
            ),
        )

    throttle = repo.lock_throttle(session, key, now)
    state = LockoutState(failed_count=throttle.failed_count, locked_until=throttle.locked_until)
    if state.is_locked(now):
        event(EventType.LOGIN_FAILED, Reason.ACCOUNT_LOCKED)
        assert state.locked_until is not None  # noqa: S101 - is_locked가 보장
        wait = math.ceil((state.locked_until - now).total_seconds())
        _purge(session, policy, now, key)
        return _Verdict(ok=False, reason=Reason.ACCOUNT_LOCKED, retry_after=max(1, wait))
    if state.lock_expired(now):
        state = CLEARED
        event(EventType.ACCOUNT_UNLOCKED, Reason.LOCK_EXPIRED)

    reason: Reason | None = None
    user: AppUser | None = None
    if candidate is None:
        reason = Reason.UNKNOWN_ACCOUNT
    elif not password_ok:
        reason = Reason.WRONG_PASSWORD
    else:
        # 비밀번호는 맞다. 사용자 상태는 잠근 행으로 다시 본다(1단계 뒤 바뀌었을 수 있음).
        user = repo.get_user(session, candidate.user_id, for_update=True)
        reason = candidate.ineligible
        if reason is None and (user is None or user.status != ACTIVE):
            reason = Reason.USER_INACTIVE

    if reason is not None:
        nxt = after_failure(state, policy.lockout, now)
        throttle.failed_count = nxt.failed_count
        throttle.locked_until = nxt.locked_until
        throttle.updated_at = now
        event(EventType.LOGIN_FAILED, reason)
        if nxt.locked_until is not None:
            event(EventType.ACCOUNT_LOCKED, Reason.TOO_MANY_FAILURES)
        _purge(session, policy, now, key)
        return _Verdict(ok=False, reason=reason)

    assert candidate is not None and user is not None  # noqa: S101 - 위 분기가 보장
    session.delete(throttle)  # 성공: 그 이메일 키의 횟수 초기화 = 행 삭제
    user.last_login_at = now
    user.updated_at = now
    event(EventType.LOGIN_SUCCEEDED, company_id=candidate.company_id)
    _purge(session, policy, now, key)
    return _Verdict(ok=True)


def _purge(session: Session, policy: AuthPolicy, now: datetime, keep: str) -> None:
    repo.purge_expired_locks(
        session,
        now=now,
        keep=keep,
        stale_after=policy.throttle_stale_after,
        batch=policy.throttle_purge_batch,
    )


def login(
    database: Database,
    hooks: HookRegistry,
    policy: AuthPolicy,
    *,
    email: str,
    password: str,
    client_ip: str | None,
    now: datetime,
) -> IssuedSession:
    """성공하면 새 세션. 실패는 `LoginFailed`(401) 또는 `AccountLocked`(429)."""
    login_id = normalize_email(email)
    candidate = _load_candidate(database, now, login_id)
    # 없는 계정도 같은 파라미터의 더미 해시로 Argon2 검증을 한 번 한다(응답 시간 차이 방지)
    password_ok = passwords.verify_password(
        candidate.password_hash if candidate is not None else None, password
    )
    key = tokens.login_key(policy.throttle_secret, login_id)

    verdict: _Verdict = database.unit_of_work(now=now, tenant=None, aux=True).run(
        lambda s: _apply_attempt(
            s,
            hooks,
            policy,
            now=now,
            email=login_id,
            key=key,
            client_ip=client_ip,
            candidate=candidate,
            password_ok=password_ok,
        )
    )
    if not verdict.ok:
        if verdict.retry_after is not None:
            raise AccountLocked(verdict.retry_after)
        raise LoginFailed(verdict.reason or Reason.WRONG_PASSWORD)

    assert candidate is not None and candidate.company_id is not None  # noqa: S101 - ok면 보장
    return _create_session(
        database, policy.session, candidate, password=password, client_ip=client_ip, now=now
    )


def _create_session(
    database: Database,
    policy: SessionPolicy,
    candidate: _Candidate,
    *,
    password: str,
    client_ip: str | None,
    now: datetime,
) -> IssuedSession:
    assert candidate.company_id is not None  # noqa: S101
    tenant = TenantContext(company_id=candidate.company_id, user_id=candidate.user_id)
    token = tokens.new_session_token()
    csrf = tokens.csrf_token_for(token)

    def create(session: Session) -> Principal:
        membership = repo.get_membership(
            session, company_id=tenant.company_id, user_id=tenant.user_id, for_update=True
        )
        if membership is None or membership.status != ACTIVE:
            raise LoginFailed(Reason.NO_ACTIVE_MEMBERSHIP)  # 검증 뒤 비활성화된 경합
        user = repo.get_user(session, tenant.user_id)
        if user is not None and user.password_hash and passwords.needs_rehash(user.password_hash):
            user.password_hash = passwords.hash_password(password)
            user.updated_at = now
        row = UserSession(
            user_id=tenant.user_id,
            company_id=tenant.company_id,
            token_hash=tokens.token_hash(token),
            csrf_token_hash=tokens.token_hash(csrf),
            created_at=now,
            last_seen_at=now,
            idle_expires_at=policy.idle_expiry(now),
            absolute_expires_at=policy.absolute_expiry(now),
        )
        session.add(row)
        session.flush()
        return Principal(
            user_id=row.user_id,
            company_id=row.company_id,
            session_id=row.id,
            csrf_token_hash=row.csrf_token_hash,
        )

    principal: Principal = database.unit_of_work(now=now, tenant=tenant).run(create)
    return IssuedSession(
        token=token,
        csrf_token=csrf,
        principal=principal,
        absolute_expires_at=policy.absolute_expiry(now),
    )


# ---------------------------------------------------------------- 요청 인증


@dataclass(frozen=True)
class _Rejection:
    code: str


def authenticate(
    database: Database, policy: SessionPolicy, *, token: str, now: datetime
) -> Principal:
    """세션 토큰으로 주체를 찾는다. 실패는 `SessionRejected`. 성공하면 유휴 만료를 늘린다."""

    def check(session: Session) -> Principal | _Rejection:
        row = repo.find_session_by_token_hash(session, tokens.token_hash(token))
        if row is None:
            return _Rejection(UNAUTHENTICATED)
        state = session_state(
            now=now,
            revoked_at=row.revoked_at,
            idle_expires_at=row.idle_expires_at,
            absolute_expires_at=row.absolute_expires_at,
        )
        if state is SessionState.REVOKED:
            return _Rejection(UNAUTHENTICATED)
        if state is not SessionState.VALID:
            return _Rejection(SESSION_EXPIRED)
        user = repo.get_user(session, row.user_id)
        membership = repo.get_membership(session, company_id=row.company_id, user_id=row.user_id)
        reason: RevokeReason | None = None
        if user is None or user.status != ACTIVE:
            reason = RevokeReason.USER_DEACTIVATED
        elif membership is None or membership.status != ACTIVE:
            reason = RevokeReason.MEMBERSHIP_DEACTIVATED
        if reason is not None:
            row.revoked_at = now
            row.revoked_reason = reason.value
            return _Rejection(UNAUTHENTICATED)
        row.last_seen_at = now
        row.idle_expires_at = policy.idle_expiry(now)
        return Principal(
            user_id=row.user_id,
            company_id=row.company_id,
            session_id=row.id,
            csrf_token_hash=row.csrf_token_hash,
        )

    result: Principal | _Rejection = database.unit_of_work(now=now, tenant=None).run(check)
    if isinstance(result, _Rejection):
        raise SessionRejected(result.code)
    return result


# ---------------------------------------------------------------- 로그아웃


def logout(
    database: Database,
    hooks: HookRegistry,
    principal: Principal,
    *,
    client_ip: str | None,
    now: datetime,
) -> None:
    database.unit_of_work(now=now, tenant=None).run(
        lambda s: repo.revoke_session(
            s,
            session_id=principal.session_id,
            user_id=principal.user_id,
            now=now,
            reason=RevokeReason.LOGOUT.value,
        )
    )
    database.unit_of_work(now=now, tenant=None, aux=True).run(
        lambda s: _record(
            hooks,
            s,
            contracts.SecurityEvent(
                event_type=EventType.LOGOUT,
                occurred_at=now,
                user_id=principal.user_id,
                company_id=principal.company_id,
                client_ip=client_ip,
                session_id=principal.session_id,
            ),
        )
    )


# ------------------------------------------------ 세션 무효화·membership·잠금 해제 (호출하는 쪽 트랜잭션)


def revoke_membership_sessions(
    session: Session, *, company_id: UUID, user_id: UUID, now: datetime, reason: RevokeReason
) -> int:
    """그 기업 membership으로 발급된 유효 세션을 모두 무효화한다. F-05가 역할 변경 시
    `reason=RevokeReason.ROLES_CHANGED`로 같은 트랜잭션에서 부른다. 무효화한 건수."""
    return repo.revoke_sessions(
        session, user_id=user_id, company_id=company_id, now=now, reason=reason.value
    )


def revoke_user_sessions(
    session: Session, *, user_id: UUID, now: datetime, reason: RevokeReason
) -> int:
    """사용자의 모든 기업 세션을 무효화한다(사용자 비활성화 등)."""
    return repo.revoke_sessions(session, user_id=user_id, now=now, reason=reason.value)


def deactivate_membership(
    session: Session, *, company_id: UUID, user_id: UUID, now: datetime
) -> bool:
    """membership 비활성화 + 그 membership 세션 즉시 무효화. 이미 비활성이면 False.

    rules §3.1 잠금 순서의 첫 자리(`company_membership`)를 `FOR UPDATE`로 잠근다.
    """
    membership: CompanyMembership | None = repo.get_membership(
        session, company_id=company_id, user_id=user_id, for_update=True
    )
    if membership is None or membership.status != ACTIVE:
        return False
    membership.status = INACTIVE
    membership.deactivated_at = now
    membership.updated_at = now
    session.flush()
    revoke_membership_sessions(
        session,
        company_id=company_id,
        user_id=user_id,
        now=now,
        reason=RevokeReason.MEMBERSHIP_DEACTIVATED,
    )
    return True


def unlock_account(
    session: Session,
    hooks: HookRegistry,
    *,
    user_id: UUID,
    now: datetime,
    actor_user_id: UUID,
    settings: Settings,
) -> bool:
    """운영 관리자의 수동 잠금 해제(owner-decisions §6). 그 사용자 이메일 키의 실패 횟수·잠금을 지운다.
    잠겨 있지 않으면 False. `settings`는 실패 제한 키(HMAC 비밀 키)를 얻는 데 쓴다.

    호출하는 쪽 트랜잭션(관리 행위)에서 부르고, 보안 이벤트도 같은 세션에 기록한다(행위가 롤백되면 함께 롤백).
    사용자 관리 API는 이 Task 범위 밖이다.
    """
    user = repo.get_user(session, user_id)
    if user is None:
        return False
    key = tokens.login_key(policy_from_settings(settings).throttle_secret, user.email)
    throttle = repo.lock_throttle(session, key, now)
    if not LockoutState(throttle.failed_count, throttle.locked_until).is_locked(now):
        if throttle.failed_count == 0:
            session.delete(throttle)  # 방금 만든 빈 행을 남기지 않는다
        return False
    session.delete(throttle)
    _record(
        hooks,
        session,
        contracts.SecurityEvent(
            event_type=EventType.ACCOUNT_UNLOCKED,
            occurred_at=now,
            user_id=user_id,
            reason=Reason.MANUAL,
            actor_user_id=actor_user_id,
        ),
    )
    return True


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
    """관리자 비밀번호 재설정(P3-0b, 운영 명령). 그 이메일의 사용자가 없으면 None.

    성공·실패(대상 없음·시스템 사용자) 모두 보안 이벤트를 남긴다(`PASSWORD_RESET`·`PASSWORD_RESET_FAILED`).
    시스템 사용자는
    이벤트를 남긴 뒤 `PasswordResetRefused`를 던진다(호출하는 쪽이 예외 전에 커밋해야 이벤트가 남는다).

    한 트랜잭션에서: 새 Argon2id 해시 저장 → 그 사용자의 **모든 세션 무효화**(`PASSWORD_RESET`) → 이메일 키의
    실패 횟수·잠금 삭제 → 보안 이벤트 `PASSWORD_RESET`(대상 사용자·행위자, 비밀번호·이메일 원문 없음).
    호출하는 쪽이 커밋한다. 비밀번호는 로그·예외·반환값에 담지 않는다.
    """
    normalized = normalize_email(email)
    key = tokens.login_key(policy_from_settings(settings).throttle_secret, normalized)

    def record(event_type: EventType, reason: Reason, target: UUID | None, **kw: object) -> None:
        _record(
            hooks,
            session,
            contracts.SecurityEvent(
                event_type=event_type,
                occurred_at=now,
                user_id=target,
                reason=reason,
                actor_user_id=actor_user_id,
                trace_id=trace_id,
                detail=actor_detail,
                **kw,  # type: ignore[arg-type]
            ),
        )

    user = repo.find_user_by_email(session, normalized)
    if user is None:
        record(
            EventType.PASSWORD_RESET_FAILED,
            Reason.UNKNOWN_ACCOUNT,
            None,
            email_hmac=key,
            email_masked=mask_email(normalized),
        )
        return None
    if user.is_system:
        record(EventType.PASSWORD_RESET_FAILED, Reason.SYSTEM_USER, user.id)
        raise PasswordResetRefused("시스템 사용자는 비밀번호를 재설정할 수 없다")
    user = repo.get_user(session, user.id, for_update=True) or user
    user.password_hash = passwords.hash_password(new_password)
    user.updated_at = now
    session.flush()
    revoked = repo.revoke_sessions(
        session, user_id=user.id, now=now, reason=RevokeReason.PASSWORD_RESET.value
    )
    throttle = repo.lock_throttle(session, key, now)
    cleared = throttle.failed_count > 0 or throttle.locked_until is not None
    session.delete(throttle)
    record(EventType.PASSWORD_RESET, Reason.MANUAL, user.id)
    return PasswordResetResult(user_id=user.id, revoked_sessions=revoked, lock_cleared=cleared)


# ---------------------------------------------------------------- 현재 사용자 (/auth/me)


@dataclass(frozen=True)
class MeView:
    user_id: UUID
    email: str
    display_name: str
    company_id: UUID
    company_name: str
    base_currency: str
    currency_minor_unit: int | None
    timezone: str
    locale: str
    authorization: contracts.AuthorizationSummary
    stages: tuple[contracts.StageSummary, ...]


def current_user(
    database: Database, hooks: HookRegistry, principal: Principal, *, now: datetime
) -> MeView:
    """기업 컨텍스트(세션의 기업)를 설정한 트랜잭션에서 사용자·기업·제공자 값을 모은다."""

    def read(session: Session) -> MeView:
        user = repo.get_user(session, principal.user_id)
        company = repo.get_company(session, principal.company_id)
        if user is None or company is None:
            raise SessionRejected(UNAUTHENTICATED)
        return MeView(
            user_id=user.id,
            email=user.email,
            display_name=user.display_name,
            company_id=company.id,
            company_name=company.name,
            base_currency=company.base_currency,
            currency_minor_unit=ports.currency_minor_unit(
                hooks, session, currency_code=company.base_currency
            ),
            timezone=company.timezone,
            locale=company.locale,
            authorization=ports.authorization_for(
                hooks, session, company_id=company.id, user_id=user.id
            ),
            stages=ports.stages(hooks, session, company_id=company.id),
        )

    view: MeView = database.unit_of_work(now=now, tenant=principal.tenant).run(read)
    return view


def policy_from_settings(settings: Settings) -> AuthPolicy:
    """운영 수치는 모두 설정 값 (owner-decisions §6)."""
    return AuthPolicy(
        session=SessionPolicy(
            idle_timeout=timedelta(minutes=settings.session_idle_timeout_minutes),
            absolute_timeout=timedelta(hours=settings.session_absolute_timeout_hours),
        ),
        lockout=LockoutPolicy(
            max_failures=settings.login_max_failures,
            lock_duration=timedelta(seconds=settings.login_lock_seconds),
        ),
        throttle_secret=throttle_secret(settings),
        throttle_stale_after=timedelta(hours=settings.login_throttle_stale_hours),
        throttle_purge_batch=settings.login_throttle_purge_batch,
    )


def throttle_secret(settings: Settings) -> str:
    """설정의 실패 제한 키. 없거나 32자 미만이면 `LoginThrottleKeyMissing`(값은 메시지에 넣지 않는다)."""
    secret = settings.login_throttle_key
    value = secret.get_secret_value() if secret is not None else ""
    if len(value) < MIN_THROTTLE_KEY_LENGTH:
        raise LoginThrottleKeyMissing(
            f"CRM_LOGIN_THROTTLE_KEY가 없거나 {MIN_THROTTLE_KEY_LENGTH}자 미만이다 — API를 시작하지 않는다"
        )
    return value
