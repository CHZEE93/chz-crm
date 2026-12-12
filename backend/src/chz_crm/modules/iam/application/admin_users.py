"""사용자·구성원·역할 관리 서비스 (V9): 목록·단건·생성·수정·역할 배정·비활성/재활성.

- 사용자 = `app_user`(전역 신원) + 이 기업의 `company_membership`. 응답 `version`은 membership 버전이다 —
  표시명 수정·역할 배정·비활성/재활성이 모두 membership을 갱신해 버전을 올린다(`If-Match`).
- **잠금**: 변경 명령은 대상 membership과 **그 기업의 활성 ADMIN membership 전체**를 한 번에 `FOR UPDATE`로 잠근다
  (`lock_rows`, id 오름차순, rules §3.1 첫 자리). 마지막 관리자 판정은 이 잠금 **뒤** 최신 값으로 한다 — 서로 다른
  두 관리자를 동시에 내리는 요청은 같은 잠금 집합에서 직렬화돼 둘 다 통과하지 않는다.
- **초기 비밀번호**는 Argon2id로 해시해 `app_user.password_hash`에만 저장한다. 응답·감사·로그·예외에 담지 않는다.
  사용자 생성 로직은 `create_user` 한 곳에 모았다(초대 방식으로 바뀌면 이 함수만 바꾼다).
- 비활성화의 "열린 소유 레코드 이관 안내" 훅은 코드에 없다(설계 이탈로 보고) — 소유 레코드는 그대로 두고, 담당자 지정은
  `lock_assignable_member`가 비활성 사용자를 거부한다.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from chz_crm.modules.iam.application import auth_service, rbac_admin
from chz_crm.modules.iam.domain.auth import mask_email, normalize_email
from chz_crm.modules.iam.domain.rbac import Authorization, RoleCode
from chz_crm.modules.iam.infrastructure import identity_repository as repo
from chz_crm.modules.iam.infrastructure import passwords
from chz_crm.modules.iam.infrastructure.models import (
    ACTIVE,
    INACTIVE,
    AppUser,
    CompanyMembership,
)
from chz_crm.modules.iam.infrastructure.rbac_models import MembershipRole, Role
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.errors import ApiError, FieldError
from chz_crm.shared.locking import LockMode, lock_rows
from chz_crm.shared.model import new_id

StatusFilter = Literal["ACTIVE", "INACTIVE"]
UserSort = Literal["displayName", "email", "createdAt"]

LAST_ADMIN = "LAST_ADMIN_REQUIRED"
SELF_CHANGE = "SELF_CHANGE_FORBIDDEN"
INVALID_TRANSITION = "INVALID_STATE_TRANSITION"
_ROLE_ORDER = {c: i for i, c in enumerate(RoleCode)}


@dataclass
class UserRow:
    membership: CompanyMembership
    user: AppUser
    roles: list[RoleCode]


@dataclass(frozen=True)
class ActionState:
    """행위별 불가 사유(등록된 오류 코드). None이면 할 수 있다."""

    roles_reason: str | None
    deactivate_reason: str | None
    reactivate_reason: str | None


# ------------------------------------------------------------------ 오류


def invalid(field: str, message: str, code: str = "INVALID_VALUE") -> ApiError:
    return invalid_many([(field, code, message)])


def invalid_many(errors: Sequence[tuple[str, str, str]]) -> ApiError:
    return ApiError(
        422,
        "VALIDATION_ERROR",
        "Validation failed",
        detail=f"{len(errors)}개 항목을 확인해 주세요.",
        errors=[FieldError(field=f, code=c, message=m) for f, c, m in errors],
        next_action="FIX_FIELDS",
    )


def _email_taken() -> ApiError:
    return ApiError(
        409,
        "EMAIL_ALREADY_REGISTERED",
        "Conflict",
        detail="이미 등록된 이메일입니다. 다른 이메일을 입력해 주세요.",
    )


def _conflict(code: str, detail: str) -> ApiError:
    return ApiError(409, code, "Conflict", detail=detail)


def _not_found() -> ApiError:
    return ApiError(404, "NOT_FOUND", "Not Found")


# ------------------------------------------------------------------ 조회


def _roles_of(session: Session, membership_ids: Sequence[UUID]) -> dict[UUID, list[RoleCode]]:
    out: dict[UUID, list[RoleCode]] = {mid: [] for mid in membership_ids}
    if not membership_ids:
        return out
    rows = session.execute(
        select(MembershipRole.membership_id, Role.code)
        .join(Role, Role.id == MembershipRole.role_id)
        .where(MembershipRole.membership_id.in_(list(membership_ids)))
    ).all()
    for membership_id, code in rows:
        try:
            out[membership_id].append(RoleCode(code))
        except ValueError:  # MVP는 기본 역할 4종만 — 모르는 코드는 건너뛴다
            continue
    for roles in out.values():
        roles.sort(key=lambda c: _ROLE_ORDER[c])
    return out


def _rows(session: Session, memberships: Sequence[CompanyMembership]) -> list[UserRow]:
    if not memberships:
        return []
    by_user = {m.user_id: m for m in memberships}
    users = session.scalars(select(AppUser).where(AppUser.id.in_(sorted(by_user)))).all()
    roles = _roles_of(session, [m.id for m in memberships])
    return [UserRow(by_user[u.id], u, roles[by_user[u.id].id]) for u in users if not u.is_system]


def list_users(
    session: Session,
    *,
    company_id: UUID,
    q: str | None,
    status: StatusFilter | None,
    role: RoleCode | None,
    sort: UserSort,
    page: int,
    page_size: int,
) -> tuple[list[UserRow], int]:
    """기업 구성원 전체를 읽어 필터·정렬·페이지는 서버 메모리에서 한다(기업당 수십~수백 명 규모).
    신원 테이블은 키 조건(`company_id`) 없이는 읽을 수 없어 SQL 조인·정렬을 쓰지 않는다."""
    memberships = list(
        session.scalars(select(CompanyMembership).where(CompanyMembership.company_id == company_id))
    )
    rows = _rows(session, memberships)
    if status is not None:
        rows = [r for r in rows if r.membership.status == status]
    if role is not None:
        rows = [r for r in rows if role in r.roles]
    if q:
        needle = q.strip().lower()
        rows = [
            r
            for r in rows
            if needle in r.user.email.lower() or needle in r.user.display_name.lower()
        ]
    keys = {
        "displayName": lambda r: (r.user.display_name.lower(), str(r.user.id)),
        "email": lambda r: (r.user.email, str(r.user.id)),
        "createdAt": lambda r: (r.membership.created_at, str(r.user.id)),
    }
    rows.sort(key=keys[sort])
    total = len(rows)
    start = (page - 1) * page_size
    return rows[start : start + page_size], total


def get_row(session: Session, *, company_id: UUID, user_id: UUID) -> UserRow | None:
    membership = repo.get_membership(session, company_id=company_id, user_id=user_id)
    if membership is None:
        return None
    rows = _rows(session, [membership])
    return rows[0] if rows else None


def _active_admin_membership_ids(session: Session, company_id: UUID) -> set[UUID]:
    """활성 membership(+활성 비시스템 사용자) 중 ADMIN 역할을 가진 것."""
    holder_ids = set(
        session.scalars(
            select(MembershipRole.membership_id)
            .join(Role, Role.id == MembershipRole.role_id)
            .where(Role.code == RoleCode.ADMIN.value)
        )
    )
    if not holder_ids:
        return set()
    memberships = session.scalars(
        select(CompanyMembership).where(
            CompanyMembership.company_id == company_id,
            CompanyMembership.id.in_(sorted(holder_ids)),
        )
    )
    active = [m for m in memberships if m.status == ACTIVE]
    return {r.membership.id for r in _rows(session, active) if r.user.status == ACTIVE}


def lock_row(session: Session, *, company_id: UUID, user_id: UUID) -> UserRow:
    """대상 membership + 활성 ADMIN membership 전체를 잠그고 최신 값으로 돌려준다. 없으면 404."""
    row = get_row(session, company_id=company_id, user_id=user_id)
    if row is None:
        raise _not_found()
    ids = {row.membership.id} | _active_admin_membership_ids(session, company_id)
    lock_rows(session, CompanyMembership, ids, LockMode.UPDATE)
    fresh = get_row(session, company_id=company_id, user_id=user_id)
    if fresh is None:  # 잠그는 사이에 지워질 일은 없지만 방어
        raise _not_found()
    return fresh


# ------------------------------------------------------------------ 행위 가능 여부


def _is_last_admin(session: Session, row: UserRow) -> bool:
    if RoleCode.ADMIN not in row.roles or row.membership.status != ACTIVE:
        return False
    return _active_admin_membership_ids(session, row.membership.company_id) <= {row.membership.id}


def action_state(session: Session, authorization: Authorization, row: UserRow) -> ActionState:
    active = row.membership.status == ACTIVE
    is_self = row.user.id == authorization.user_id
    roles_reason: str | None = None
    if is_self:
        roles_reason = SELF_CHANGE
    elif not active:
        roles_reason = INVALID_TRANSITION
    deactivate_reason: str | None = None
    if not active:
        deactivate_reason = INVALID_TRANSITION
    elif is_self:
        deactivate_reason = SELF_CHANGE
    elif _is_last_admin(session, row):
        deactivate_reason = LAST_ADMIN
    reactivate_reason = INVALID_TRANSITION if active or row.user.status != ACTIVE else None
    return ActionState(roles_reason, deactivate_reason, reactivate_reason)


# ------------------------------------------------------------------ 변경


def _touch(membership: CompanyMembership, now: datetime) -> None:
    """membership을 갱신 대상으로 표시해 버전을 올린다. 같은 시각 값이어도(고정 Clock·같은 마이크로초) UPDATE가 나가게
    `updated_at`을 변경으로 강제한다 — 표시명·역할처럼 membership 컬럼이 아닌 변경도 `If-Match` 버전을 올려야 한다."""
    membership.updated_at = now
    flag_modified(membership, "updated_at")


def create_user(
    session: Session,
    *,
    company_id: UUID,
    now: datetime,
    email: str,
    display_name: str,
    password: str,
    roles: Sequence[RoleCode],
) -> UserRow:
    """사용자 생성(관리자가 정한 초기 비밀번호). 이미 있는 이메일은 422. 비밀번호는 해시만 저장한다."""
    normalized = normalize_email(email)
    if repo.find_user_by_email(session, normalized) is not None:
        raise _email_taken()
    user = AppUser(
        id=new_id(),
        email=normalized,
        password_hash=passwords.hash_password(password),
        display_name=display_name,
        status=ACTIVE,
        is_system=False,
        created_at=now,
        updated_at=now,
    )
    membership = CompanyMembership(
        id=new_id(),
        company_id=company_id,
        user_id=user.id,
        status=ACTIVE,
        is_default=True,
        created_at=now,
        updated_at=now,
    )
    try:
        with session.begin_nested():
            session.add(user)
            session.flush()
            session.add(membership)
            session.flush()
    except IntegrityError:  # 같은 이메일의 동시 생성
        raise _email_taken() from None
    wanted = sorted(set(roles), key=lambda c: _ROLE_ORDER[c])
    rbac_admin.assign_roles(session, company_id=company_id, user_id=user.id, roles=wanted, now=now)
    record_audit(
        session,
        "membership.create",
        entity_id=membership.id,
        changes={
            "status": (None, ACTIVE),
            "displayName": (None, display_name),
            "roles": (None, [r.value for r in wanted]),
        },
        context=AuditContext(
            extra={
                "userId": str(user.id),
                "emailMasked": mask_email(normalized),
                "roles": [r.value for r in wanted],
            }
        ),
    )
    return UserRow(membership, user, wanted)


def update_user(
    session: Session, row: UserRow, *, display_name: str | None, now: datetime
) -> UserRow:
    if display_name is not None and display_name != row.user.display_name:
        old = row.user.display_name
        user = repo.get_user(session, row.user.id, for_update=True) or row.user
        user.display_name = display_name
        user.updated_at = now
        _touch(row.membership, now)
        session.flush()
        record_audit(
            session,
            "membership.update",
            entity_id=row.membership.id,
            changes={"displayName": (old, display_name)},
        )
    return row


def assign_roles(
    session: Session,
    row: UserRow,
    *,
    actor_user_id: UUID,
    roles: Sequence[RoleCode],
    now: datetime,
) -> UserRow:
    """역할 전체 교체. 자기 자신 409, 마지막 활성 관리자의 ADMIN 제거 409, 비활성 구성원 409."""
    if row.user.id == actor_user_id:
        raise _conflict(
            SELF_CHANGE, "자기 자신의 역할은 바꿀 수 없습니다. 다른 관리자에게 요청해 주세요."
        )
    if row.membership.status != ACTIVE:
        raise _conflict(INVALID_TRANSITION, "비활성 사용자의 역할은 바꿀 수 없습니다.")
    wanted = sorted(set(roles), key=lambda c: _ROLE_ORDER[c])
    if RoleCode.ADMIN not in wanted and _is_last_admin(session, row):
        raise _conflict(LAST_ADMIN, "마지막 운영 관리자의 관리자 역할은 제거할 수 없습니다.")
    before = [r.value for r in row.roles]
    changed = rbac_admin.assign_roles(
        session, company_id=row.membership.company_id, user_id=row.user.id, roles=wanted, now=now
    )
    if changed:
        _touch(row.membership, now)
        session.flush()
        record_audit(
            session,
            "membership.assign_roles",
            entity_id=row.membership.id,
            changes={"roles": (before, [r.value for r in wanted])},
            context=AuditContext(extra={"userId": str(row.user.id)}),
        )
    row.roles = wanted
    return row


def deactivate(session: Session, row: UserRow, *, actor_user_id: UUID, now: datetime) -> UserRow:
    if row.membership.status != ACTIVE:
        raise _conflict(INVALID_TRANSITION, "이미 비활성인 사용자입니다.")
    if row.user.id == actor_user_id:
        raise _conflict(SELF_CHANGE, "자기 자신은 비활성화할 수 없습니다.")
    if _is_last_admin(session, row):
        raise _conflict(LAST_ADMIN, "마지막 운영 관리자는 비활성화할 수 없습니다.")
    auth_service.deactivate_membership(
        session, company_id=row.membership.company_id, user_id=row.user.id, now=now
    )
    record_audit(
        session,
        "membership.deactivate",
        entity_id=row.membership.id,
        changes={"status": (ACTIVE, INACTIVE)},
        context=AuditContext(extra={"userId": str(row.user.id)}),
    )
    return row


def reactivate(session: Session, row: UserRow, *, now: datetime) -> UserRow:
    if row.membership.status == ACTIVE or row.user.status != ACTIVE:
        raise _conflict(INVALID_TRANSITION, "재활성화할 수 없는 사용자입니다.")
    row.membership.status = ACTIVE
    row.membership.deactivated_at = None
    _touch(row.membership, now)
    session.flush()
    record_audit(
        session,
        "membership.reactivate",
        entity_id=row.membership.id,
        changes={"status": (INACTIVE, ACTIVE)},
        context=AuditContext(extra={"userId": str(row.user.id)}),
    )
    return row


__all__ = ["INACTIVE", "ActionState", "StatusFilter", "UserRow", "UserSort"]
