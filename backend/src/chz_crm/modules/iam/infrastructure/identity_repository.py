"""RLS 제외 신원 테이블(`app_user`·`company_membership`·`user_session`)의 유일한 접근 경로 (rules §1).

모든 함수가 키(`user_id`·`company_id`·`id`·`token_hash`·`email`)를 인자로 받아 조건에 넣는다. 키 없는 조회
(전체 목록 등)는 두지 않는다. 키 조건이 빠진 ORM 문장은 `identity_guard`가 오류로 막는다.
`company` 조회는 RLS 테이블이라 기업 컨텍스트가 설정된 세션에서만 한다(rules §1 로그인 순서).
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from chz_crm.modules.iam.infrastructure.models import (
    ACTIVE,
    AppUser,
    Company,
    CompanyMembership,
    UserSession,
)

# ---------------------------------------------------------------- app_user


def find_user_by_email(session: Session, email: str) -> AppUser | None:
    """`email`은 정규화된 값(`domain.auth.normalize_email`)."""
    return session.scalars(select(AppUser).where(AppUser.email == email)).one_or_none()


def get_user(session: Session, user_id: UUID, *, for_update: bool = False) -> AppUser | None:
    stmt = select(AppUser).where(AppUser.id == user_id)
    if for_update:
        stmt = stmt.with_for_update()
    return session.scalars(stmt).one_or_none()


# ---------------------------------------------------------------- company_membership


def find_default_membership(session: Session, user_id: UUID) -> CompanyMembership | None:
    return session.scalars(
        select(CompanyMembership).where(
            CompanyMembership.user_id == user_id, CompanyMembership.is_default.is_(True)
        )
    ).one_or_none()


def get_membership(
    session: Session, *, company_id: UUID, user_id: UUID, for_update: bool = False
) -> CompanyMembership | None:
    stmt = select(CompanyMembership).where(
        CompanyMembership.company_id == company_id, CompanyMembership.user_id == user_id
    )
    if for_update:
        stmt = stmt.with_for_update()
    return session.scalars(stmt).one_or_none()


# ---------------------------------------------------------------- user_session


def find_session_by_token_hash(session: Session, token_hash: str) -> UserSession | None:
    return session.scalars(
        select(UserSession).where(UserSession.token_hash == token_hash)
    ).one_or_none()


def revoke_session(
    session: Session, *, session_id: UUID, user_id: UUID, now: datetime, reason: str
) -> int:
    """세션 1건 무효화(로그아웃). 이미 무효면 0."""
    result = session.execute(
        update(UserSession)
        .where(
            UserSession.id == session_id,
            UserSession.user_id == user_id,
            UserSession.revoked_at.is_(None),
        )
        .values(revoked_at=now, revoked_reason=reason)
        .execution_options(synchronize_session=False)
    )
    return int(result.rowcount)  # type: ignore[attr-defined]


def revoke_sessions(
    session: Session,
    *,
    user_id: UUID,
    now: datetime,
    reason: str,
    company_id: UUID | None = None,
) -> int:
    """사용자(기업을 주면 그 기업 membership)의 유효 세션을 모두 무효화한다. 무효화한 건수."""
    stmt = update(UserSession).where(
        UserSession.user_id == user_id, UserSession.revoked_at.is_(None)
    )
    if company_id is not None:
        stmt = stmt.where(UserSession.company_id == company_id)
    result = session.execute(
        stmt.values(revoked_at=now, revoked_reason=reason).execution_options(
            synchronize_session=False
        )
    )
    return int(result.rowcount)  # type: ignore[attr-defined]


# ---------------------------------------------------------------- company (RLS: 기업 컨텍스트 필요)


def get_company(session: Session, company_id: UUID) -> Company | None:
    """기업 컨텍스트가 설정된 세션에서만 부른다. RLS가 자기 기업 행만 보여 준다."""
    return session.scalars(select(Company).where(Company.id == company_id)).one_or_none()


def is_active(status: str) -> bool:
    return status == ACTIVE
