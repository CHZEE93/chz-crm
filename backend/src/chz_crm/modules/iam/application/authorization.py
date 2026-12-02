"""요청 시점 권한 조회와 리소스 스코프 함수 (F-05, ADR-013, architecture §6.3).

- `load_authorization`: 현재 membership의 역할·권한을 **요청마다 DB에서** 읽는다(세션에 복사하지 않는다).
  활성 membership이 아니면 빈 권한. 호출하는 쪽 트랜잭션(기업 컨텍스트 설정됨)을 쓴다.
- `RowScope`: 스코프 함수의 결과 — 행 조건(`condition`)과 행별 접근 수준 식(`level`, SQL CASE).
  목록·단건·검색·집계가 같은 결과를 쓴다(`ResourceScope.select`·`get`·`count_by_level`).
- `owner_scope`: 소유자 기반 리소스의 표준 스코프 계산. OWN = `owner_column = 나`, COMPANY = 조건 없음,
  SUMMARY 권한 행은 `summary_when`(예: 활성 레코드만)을 만족하는 행에만 요약 수준을 준다. TEAM은 거부(P1).
- `ResourceScope`: 리소스별 **단일 스코프 함수**를 이름과 묶어 등록한다(`RESOURCE_SCOPES`).

이 모듈은 `iam.public`을 import하지 않는다(public이 이 모듈을 모듈 수준에서 다시 내보낸다).
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, TypeVar
from uuid import UUID

from sqlalchemy import ColumnElement, Select, and_, case, false, func, literal, or_, select, true
from sqlalchemy.orm import Session

from chz_crm.modules.iam.domain.rbac import (
    AccessLevel,
    Authorization,
    Grant,
    Scope,
    ScopeNotSupported,
    parse_scope,
)
from chz_crm.modules.iam.infrastructure import identity_repository as repo
from chz_crm.modules.iam.infrastructure.models import ACTIVE
from chz_crm.modules.iam.infrastructure.rbac_models import MembershipRole, Role, RolePermission
from chz_crm.shared.errors import ApiError
from chz_crm.shared.listing import ListQuery

E = TypeVar("E")


# ---------------------------------------------------------------- 권한 조회 (요청마다)


def load_authorization(session: Session, *, company_id: UUID, user_id: UUID) -> Authorization:
    """현재 membership의 역할·권한. membership이 없거나 비활성이면 빈 권한."""
    membership = repo.get_membership(session, company_id=company_id, user_id=user_id)
    if membership is None or membership.status != ACTIVE:
        return Authorization(company_id=company_id, user_id=user_id)
    rows = session.execute(
        select(
            Role.code, RolePermission.permission, RolePermission.scope, RolePermission.access_level
        )
        .select_from(MembershipRole)
        .join(
            Role,
            and_(Role.company_id == MembershipRole.company_id, Role.id == MembershipRole.role_id),
        )
        .outerjoin(
            RolePermission,
            and_(RolePermission.company_id == Role.company_id, RolePermission.role_id == Role.id),
        )
        .where(MembershipRole.membership_id == membership.id)
        .order_by(Role.code, RolePermission.permission, RolePermission.scope)
    ).all()
    roles: dict[str, None] = {}
    grants: dict[Grant, None] = {}
    for code, permission, scope, level in rows:
        roles[code] = None
        if permission is not None:
            grants[Grant(permission, parse_scope(scope), AccessLevel(level))] = None
    return Authorization(
        company_id=company_id, user_id=user_id, roles=frozenset(roles), grants=tuple(grants)
    )


# ---------------------------------------------------------------- 스코프 함수 결과


def not_found() -> ApiError:
    """없음·다른 기업·범위 밖은 같은 404 본문 (api-conventions §6, DE 인수 기준 G)."""
    return ApiError(404, "NOT_FOUND", "Not Found")


def forbidden() -> ApiError:
    """행위 권한 없음 (api-conventions §6.1)."""
    return ApiError(403, "FORBIDDEN", "Forbidden")


@dataclass(frozen=True)
class RowScope:
    """행 조건 + 행별 접근 수준. `level`은 `'FULL'|'SUMMARY'|'NONE'`을 내는 SQL 식."""

    condition: ColumnElement[bool]
    level: ColumnElement[str]
    #: 어떤 행도 볼 수 없다(권한 행 없음)
    empty: bool = False

    def apply(self, stmt: Select[Any]) -> Select[Any]:
        return stmt.where(self.condition)


def level_case(full: ColumnElement[bool], summary: ColumnElement[bool]) -> ColumnElement[str]:
    return case(
        (full, literal(AccessLevel.FULL.value)),
        (summary, literal(AccessLevel.SUMMARY.value)),
        else_=literal(AccessLevel.NONE.value),
    )


def owner_scope(
    authorization: Authorization,
    permission: str,
    *,
    owner_column: ColumnElement[Any],
    summary_when: ColumnElement[bool] | None = None,
) -> RowScope:
    """소유자 기반 리소스의 표준 스코프(architecture §6.3). 기업 조건은 RLS·자동 기업 필터가 먼저 건다.

    권한 행마다: OWN → `owner_column = 나`, COMPANY → 조건 없음. 접근 수준 SUMMARY 행은 `summary_when`도
    만족해야 한다. 여러 행이면 FULL이 SUMMARY보다 앞선다. TEAM 권한 행은 `ScopeNotSupported`(P1).
    """
    full: list[ColumnElement[bool]] = []
    summary: list[ColumnElement[bool]] = []
    for grant in authorization.grants_for(permission):
        if grant.scope is Scope.COMPANY:
            row: ColumnElement[bool] = true()
        elif grant.scope is Scope.OWN:
            row = owner_column == authorization.user_id
        else:
            raise ScopeNotSupported(f"{grant.scope} 범위는 P1이다: {grant}")
        if grant.access_level is AccessLevel.FULL:
            full.append(row)
        else:
            summary.append(row if summary_when is None else and_(row, summary_when))
    if not full and not summary:
        return RowScope(condition=false(), level=literal(AccessLevel.NONE.value), empty=True)
    full_cond = or_(*full) if full else false()
    summary_cond = or_(*summary) if summary else false()
    return RowScope(
        condition=or_(full_cond, summary_cond), level=level_case(full_cond, summary_cond)
    )


ScopeFunction = Callable[[Authorization, str], RowScope]


@dataclass(frozen=True)
class ResourceScope:
    """리소스 하나의 단일 스코프 함수. 목록·단건·검색·집계·행위 대상 조회가 모두 이 객체를 거친다.

    `fn(authorization, permission)`이 행 조건과 접근 수준을 돌려준다. `permission`은 그 요청의 행위 권한
    (조회 = `<resource>.read`, 수정 = `<resource>.update` …). 행위 권한의 범위로 대상 행이 정해진다.
    """

    name: str
    entity: type[Any]
    read_permission: str
    fn: ScopeFunction

    def resolve(self, authorization: Authorization, permission: str | None = None) -> RowScope:
        return self.fn(authorization, permission or self.read_permission)

    def select(self, authorization: Authorization, permission: str | None = None) -> Select[Any]:
        """`SELECT entity, access_level WHERE <행 조건>` — 목록·검색용(정렬·페이지는 호출하는 쪽)."""
        scope = self.resolve(authorization, permission)
        return scope.apply(select(self.entity, scope.level.label("access_level")))

    def get(
        self,
        session: Session,
        entity_id: UUID,
        authorization: Authorization,
        permission: str | None = None,
        *,
        for_update: bool = False,
    ) -> tuple[Any, AccessLevel]:
        """단건 + 접근 수준. 없음·다른 기업·범위 밖은 같은 404. `for_update`면 대상 행만 `FOR UPDATE`."""
        stmt = self.select(authorization, permission).where(self.entity.id == entity_id)
        if for_update:
            stmt = stmt.with_for_update(of=self.entity)
        row = session.execute(stmt).one_or_none()
        if row is None:
            raise not_found()
        obj, level = row
        return obj, AccessLevel(level)

    def list_page(
        self,
        session: Session,
        query: ListQuery,
        authorization: Authorization,
        permission: str | None = None,
    ) -> tuple[list[tuple[Any, AccessLevel]], int]:
        """목록·검색(offset): 같은 스코프 + 목록 파서의 필터·검색·정렬·페이지. ((행, 접근 수준) 목록, 전체 건수)."""
        filtered = query.where(self.select(authorization, permission))
        total = session.scalar(select(func.count()).select_from(filtered.order_by(None).subquery()))
        page = (
            query.order(filtered).limit(query.page_size).offset((query.page - 1) * query.page_size)
        )
        rows = [(obj, AccessLevel(level)) for obj, level in session.execute(page).all()]
        return rows, int(total or 0)

    def count_by_level(
        self, session: Session, authorization: Authorization, permission: str | None = None
    ) -> Mapping[AccessLevel, int]:
        """집계: 접근 수준별 건수(같은 스코프 함수)."""
        scope = self.resolve(authorization, permission)
        level = scope.level.label("access_level")
        stmt = (
            select(level, func.count())
            .select_from(self.entity)
            .where(scope.condition)
            .group_by(level)
        )
        counts = {AccessLevel.FULL: 0, AccessLevel.SUMMARY: 0}
        for name, n in session.execute(stmt).all():
            counts[AccessLevel(name)] = int(n)
        return counts


#: 등록된 리소스 스코프 (이름 → 객체). PHASE 3 모듈이 `iam.public.register_resource_scope`로 더한다.
RESOURCE_SCOPES: dict[str, ResourceScope] = {}


def register_resource_scope(
    name: str, *, entity: type[Any], read_permission: str, fn: ScopeFunction
) -> ResourceScope:
    """리소스 스코프 함수를 등록한다. 같은 이름의 다른 함수를 다시 등록하면 오류(리소스당 하나)."""
    from chz_crm.modules.iam.domain.rbac import check_permission

    check_permission(read_permission)
    existing = RESOURCE_SCOPES.get(name)
    if existing is not None and (existing.entity is not entity or existing.fn is not fn):
        raise ValueError(f"리소스 스코프 함수는 리소스당 하나: {name}")
    resource = ResourceScope(name=name, entity=entity, read_permission=read_permission, fn=fn)
    RESOURCE_SCOPES[name] = resource
    return resource
