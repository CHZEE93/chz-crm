"""RLS 제외 신원 테이블(`app_user`·`company_membership`·`user_session`)의 유일한 접근 경로 (rules §1).

모든 함수가 키(`user_id`·`company_id`·`id`·`token_hash`·`email`)를 인자로 받아 조건에 넣는다. 키 없는 조회
(전체 목록 등)는 두지 않는다. 키 조건이 빠진 ORM 문장은 `identity_guard`가 오류로 막는다.
`company` 조회는 RLS 테이블이라 기업 컨텍스트가 설정된 세션에서만 한다(rules §1 로그인 순서).
"""

from __future__ import annotations

from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import and_, delete, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from chz_crm.modules.iam.infrastructure.identity_guard import IDENTITY_SCAN
from chz_crm.modules.iam.infrastructure.models import (
    ACTIVE,
    AppUser,
    Company,
    CompanyMembership,
    LoginThrottle,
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


def active_member_rows(session: Session, *, company_id: UUID) -> list[tuple[UUID, UUID, str]]:
    """그 기업의 배정 가능 구성원 `(membership_id, user_id, 표시명)` — 표시명 순.

    `lock_assignable_member`가 받아들이는 대상(그 기업의 활성 membership)의 부분집합이다: 활성 membership에
    더해 사용자 자체가 활성이고 시스템 사용자가 아닌 경우만 낸다. 신원 테이블 두 개를 각자 키 조건으로 읽는다
    (`company_membership.company_id = :c` → `app_user.id IN (…)`).
    """
    memberships = session.execute(
        select(CompanyMembership.id, CompanyMembership.user_id).where(
            CompanyMembership.company_id == company_id, CompanyMembership.status == ACTIVE
        )
    ).all()
    if not memberships:
        return []
    membership_of = {user_id: membership_id for membership_id, user_id in memberships}
    users = session.execute(
        select(AppUser.id, AppUser.display_name)
        .where(AppUser.id.in_(sorted(membership_of)))
        .where(AppUser.status == ACTIVE, AppUser.is_system.is_(False))
    ).all()
    rows = [(membership_of[user_id], user_id, name) for user_id, name in users]
    rows.sort(key=lambda r: (r[2], r[1]))
    return rows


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


# ---------------------------------------------------------------- login_throttle (보조 풀 독립 트랜잭션에서만)

PURGE_BATCH = 100


def lock_throttle(session: Session, key_hash: str, now: datetime) -> LoginThrottle:
    """그 키의 행을 (없으면 횟수 0으로 만들고) 잠가 돌려준다. 같은 이메일 동시 시도는 줄을 선다.

    생성과 잠금을 **한 문장**으로 한다: `INSERT … ON CONFLICT DO UPDATE`(값은 그대로인 갱신) `RETURNING`.
    충돌 시 기존 행을 잠그고 그 행을 돌려주며, 기다리는 사이 행이 지워지면(성공 로그인의 초기화·정리 작업) 서버가
    스스로 다시 시도해 새 행을 만든다. `INSERT … DO NOTHING` 뒤 별도 `SELECT … FOR UPDATE`로 나누면, 충돌해서
    아무것도 안 넣은 뒤 잠금을 쥔 쪽이 행을 지우고 커밋하는 순간 SELECT가 행 없음으로 끝난다(`NoResultFound`→500).
    """
    stmt = (
        pg_insert(LoginThrottle)
        .values(key_hash=key_hash, failed_count=0, locked_until=None, updated_at=now)
        .on_conflict_do_update(
            index_elements=[LoginThrottle.key_hash],
            set_={"failed_count": LoginThrottle.failed_count},  # 값 변경 없이 행 잠금만
        )
        .returning(LoginThrottle)
    )
    row: LoginThrottle = session.scalars(
        select(LoginThrottle).from_statement(stmt).execution_options(populate_existing=True)
    ).one()
    return row


def delete_throttle(session: Session, key_hash: str) -> None:
    session.execute(
        delete(LoginThrottle)
        .where(LoginThrottle.key_hash == key_hash)
        .execution_options(synchronize_session=False)
    )


def purge_expired_locks(
    session: Session,
    *,
    now: datetime,
    keep: str,
    stale_after: timedelta = timedelta(hours=24),
    batch: int = PURGE_BATCH,
) -> int:
    """다른 키의 정리 대상 행을 최대 `batch`건 지운다. 잠긴 행은 건너뛴다.

    대상: (1) 잠금이 끝난 행(끝난 잠금 = 횟수 0과 같다) (2) 잠기지 않은 부분 실패 행 중 마지막 실패(`updated_at`)
    후 `stale_after`가 지난 행. 방금 실패한 행은 남겨 연속 실패 횟수를 유지한다.

    대상 키를 먼저 골라 잠근 뒤(`LIMIT … FOR UPDATE SKIP LOCKED`) 그 키로만 지운다. 한 문장
    `DELETE … WHERE key_hash IN (SELECT … LIMIT n FOR UPDATE SKIP LOCKED)`로 쓰면, 통계가 작은 테이블을
    가리킬 때 계획이 Nested Loop Semi Join이 되어 하위 질의가 바깥 행마다 다시 돌고, 다시 돌 때마다 이미 지운
    행을 건너뛰어 다음 행을 골라 `batch`보다 많이(대상 전부) 지운다(FIX-flaky에서 재현).
    """
    victims = list(
        session.scalars(
            select(LoginThrottle.key_hash)
            .where(
                or_(
                    LoginThrottle.locked_until <= now,
                    and_(
                        LoginThrottle.locked_until.is_(None),
                        LoginThrottle.updated_at <= now - stale_after,
                    ),
                ),
                LoginThrottle.key_hash != keep,
            )
            .limit(batch)
            .with_for_update(skip_locked=True)
            .execution_options(**{IDENTITY_SCAN: "login_throttle.purge_expired"})
        )
    )
    if not victims:
        return 0
    result = session.execute(
        delete(LoginThrottle)
        .where(LoginThrottle.key_hash.in_(victims))
        .execution_options(synchronize_session=False)
    )
    return int(result.rowcount)  # type: ignore[attr-defined]


def member_display_names(
    session: Session, *, company_id: UUID, user_ids: list[UUID]
) -> dict[UUID, str]:
    """그 기업 membership이 있는 사용자의 표시명(소유자 참조 요약용). 다른 기업 사용자는 빠진다."""
    if not user_ids:
        return {}
    rows = session.execute(
        select(AppUser.id, AppUser.display_name)
        .join(CompanyMembership, CompanyMembership.user_id == AppUser.id)
        .where(AppUser.id.in_(user_ids), CompanyMembership.company_id == company_id)
    ).all()
    return {uid: name for uid, name in rows}
