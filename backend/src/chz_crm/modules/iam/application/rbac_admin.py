"""역할 시드·역할 배정·소유자 지정 검사 (F-05).

- `seed_company_roles`: 기업 생성 시드(`provisioning.ROLE_SEEDERS`). 기본 역할 4종과 권한표(`domain.rbac`)를
  그 기업에 복사한다. 멱등 — 없는 역할·권한 행만 넣고 기존 행은 덮어쓰지 않는다. 시드 경로(`crm_owner` +
  기업 컨텍스트) 전용.
- `assign_roles`: membership의 역할을 바꾼다(호출하는 쪽 트랜잭션). 바뀌면 그 membership 세션을 즉시 무효화한다
  (`revoke_membership_sessions`, `ROLES_CHANGED`). 권한은 요청마다 다시 읽으므로 세션에 남은 권한은 없다.
- `grant_role_on_seed`: 시드 경로에서 역할 하나를 붙인다(최초 관리자 ADMIN).
- `lock_assignable_member`: 소유자 지정·이관·담당자 배정 대상 검사. 같은 기업의 **활성** membership만
  허용하고, 그 행을 `FOR SHARE`로 잠가 커밋까지 비활성화(`FOR UPDATE`)와 직렬화한다(rules §3.2).
  아니면 409 `INACTIVE_ASSIGNEE` — 없는 사용자·다른 기업 사용자·비활성 사용자를 구분하지 않는다(존재 노출 방지).
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection, delete, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.domain.rbac import (
    ROLE_GRANTS,
    ROLE_NAMES,
    RoleCode,
    validate_grant,
)
from chz_crm.modules.iam.infrastructure import identity_repository as repo
from chz_crm.modules.iam.infrastructure.models import ACTIVE
from chz_crm.modules.iam.infrastructure.rbac_models import MembershipRole, Role, RolePermission
from chz_crm.modules.iam.public import RevokeReason, revoke_membership_sessions
from chz_crm.shared.errors import ApiError
from chz_crm.shared.locking import LockMode, lock_row, lock_rows
from chz_crm.shared.migration_ops import assume_owner_role
from chz_crm.shared.tenancy import set_db_company_context

INACTIVE_ASSIGNEE = "INACTIVE_ASSIGNEE"


class UnknownMembership(LookupError):
    """그 기업에 membership이 없다."""


# ---------------------------------------------------------------- 시드 (crm_owner + 기업 컨텍스트)


def _audit(company_id: UUID, actor_user_id: UUID, now: datetime) -> dict[str, object]:
    return {
        "company_id": company_id,
        "created_at": now,
        "updated_at": now,
        "created_by": actor_user_id,
        "updated_by": actor_user_id,
    }


def seed_company_roles(
    conn: Connection, *, company_id: UUID, actor_user_id: UUID, now: datetime
) -> None:
    assume_owner_role(conn)
    set_db_company_context(conn, company_id)
    session = Session(bind=conn)
    audit = _audit(company_id, actor_user_id, now)
    roles = {r.code: r for r in session.scalars(select(Role).where(Role.company_id == company_id))}
    for code in RoleCode:
        role = roles.get(code.value)
        if role is None:
            role = Role(code=code.value, name=ROLE_NAMES[code], is_system=True, **audit)
            session.add(role)
            session.flush()
        existing = {
            (p.permission, p.scope)
            for p in session.scalars(
                select(RolePermission).where(
                    RolePermission.company_id == company_id, RolePermission.role_id == role.id
                )
            )
        }
        for grant in ROLE_GRANTS[code]:
            validate_grant(grant)  # TEAM(P1)·목록 밖 권한은 시드하지 않는다
            if (grant.permission, grant.scope.value) in existing:
                continue
            session.add(
                RolePermission(
                    role_id=role.id,
                    permission=grant.permission,
                    scope=grant.scope.value,
                    access_level=grant.access_level.value,
                    **audit,
                )
            )
    session.flush()
    session.close()


def grant_role_on_seed(
    conn: Connection,
    *,
    company_id: UUID,
    user_id: UUID,
    role: RoleCode,
    actor_user_id: UUID,
    now: datetime,
) -> None:
    """시드 경로: 기업의 역할을 시드(멱등)한 뒤 그 사용자 membership에 역할 하나를 붙인다(이미 있으면 그대로)."""
    seed_company_roles(conn, company_id=company_id, actor_user_id=actor_user_id, now=now)
    session = Session(bind=conn)
    membership = repo.get_membership(session, company_id=company_id, user_id=user_id)
    if membership is None:
        raise UnknownMembership(f"membership 없음: company={company_id} user={user_id}")
    role_row = session.scalars(
        select(Role).where(Role.company_id == company_id, Role.code == role.value)
    ).one()
    has = session.scalars(
        select(MembershipRole).where(
            MembershipRole.company_id == company_id,
            MembershipRole.membership_id == membership.id,
            MembershipRole.role_id == role_row.id,
        )
    ).one_or_none()
    if has is None:
        session.add(
            MembershipRole(
                membership_id=membership.id,
                role_id=role_row.id,
                **_audit(company_id, actor_user_id, now),
            )
        )
    session.flush()
    session.close()


# ---------------------------------------------------------------- 역할 배정 (업무 트랜잭션)


def assign_roles(
    session: Session,
    *,
    company_id: UUID,
    user_id: UUID,
    roles: Iterable[RoleCode],
    now: datetime,
) -> bool:
    """membership의 역할을 `roles`로 바꾼다. 바뀌었으면 그 membership 세션을 모두 무효화하고 True.

    `company_membership`을 `FOR UPDATE`로 잠근다(rules §3.1 잠금 순서 첫 자리, 비활성화와 같은 잠금).
    기본 역할(`is_system`)만 배정할 수 있다(MVP 고정 세트). 감사 컬럼은 Unit of Work가 채운다.
    """
    wanted = {RoleCode(r).value for r in roles}
    membership = repo.get_membership(
        session, company_id=company_id, user_id=user_id, for_update=True
    )
    if membership is None:
        raise UnknownMembership(f"membership 없음: company={company_id} user={user_id}")
    by_code = {r.code: r for r in session.scalars(select(Role).where(Role.is_system.is_(True)))}
    missing = wanted - set(by_code)
    if missing:
        raise LookupError(f"기업에 역할이 시드되지 않았다: {sorted(missing)}")
    current = {
        mr.role_id: mr
        for mr in session.scalars(
            select(MembershipRole).where(MembershipRole.membership_id == membership.id)
        )
    }
    wanted_ids = {by_code[c].id for c in wanted}
    remove = [rid for rid in current if rid not in wanted_ids]
    add = [rid for rid in wanted_ids if rid not in current]
    if not remove and not add:
        return False
    if remove:
        session.execute(
            delete(MembershipRole)
            .where(
                MembershipRole.membership_id == membership.id, MembershipRole.role_id.in_(remove)
            )
            .execution_options(synchronize_session=False)
        )
    for rid in add:
        session.add(MembershipRole(membership_id=membership.id, role_id=rid))
    session.flush()
    revoke_membership_sessions(
        session, company_id=company_id, user_id=user_id, now=now, reason=RevokeReason.ROLES_CHANGED
    )
    return True


# ---------------------------------------------------------------- 소유자 지정 대상 검사


def inactive_assignee() -> ApiError:
    return ApiError(
        409,
        INACTIVE_ASSIGNEE,
        "Conflict",
        detail="활성 사용자에게만 배정할 수 있습니다. 다른 담당자를 선택해 주세요.",
        next_action="CHOOSE_ASSIGNEE",
    )


def lock_assignable_member(session: Session, *, company_id: UUID, user_id: UUID) -> None:
    """같은 기업의 활성 membership인지 확인하고 `FOR SHARE`로 잠근다. 아니면 409 `INACTIVE_ASSIGNEE`.

    `FOR SHARE`는 커밋까지 유지된다: 비활성화(`FOR UPDATE`)가 먼저 잡았으면 그 커밋 뒤 **최신 상태**를 읽어
    거부하고, 이쪽이 먼저 잡았으면 비활성화가 이 배정의 커밋을 기다린다(rules §3.2). T-1: 이 트랜잭션에서
    잠근 membership 행은 갱신하지 않는다.
    """
    membership = repo.get_membership(session, company_id=company_id, user_id=user_id)
    if membership is None or membership.status != ACTIVE:
        raise inactive_assignee()
    locked = lock_row(session, type(membership), membership.id, LockMode.SHARE)
    if locked is None or locked.status != ACTIVE:
        raise inactive_assignee()


def lock_assignable_members(
    session: Session, *, company_id: UUID, user_ids: Iterable[UUID]
) -> None:
    """여러 사용자를 한 트랜잭션에서 지정할 때(Lead 전환: 고객·담당자·기회 소유자) `lock_assignable_member`를
    한 번에 한다. membership 행을 `id` 오름차순으로 함께 잠근다(rules §3.1 같은 테이블 여러 행 규칙).
    하나라도 활성이 아니면 409 `INACTIVE_ASSIGNEE`."""
    memberships = []
    for user_id in sorted(set(user_ids)):
        membership = repo.get_membership(session, company_id=company_id, user_id=user_id)
        if membership is None or membership.status != ACTIVE:
            raise inactive_assignee()
        memberships.append(membership)
    if not memberships:
        return
    model = type(memberships[0])
    locked = lock_rows(session, model, [m.id for m in memberships], LockMode.SHARE)
    if len(locked) != len(memberships) or any(m.status != ACTIVE for m in locked):
        raise inactive_assignee()
