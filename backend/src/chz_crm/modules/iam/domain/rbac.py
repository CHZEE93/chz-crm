"""역할·권한·범위·접근 수준 (F-05, ADR-013, architecture §6.2~§6.3, api-conventions §3.2).

**권한표는 이 파일 한 곳에 있다**(`_TABLE`). 기업 생성 시드(`application.rbac_admin.seed_company_roles`)가 이 표를
기업마다 `role`·`role_permission`으로 복사하고, 교차 권한 테스트의 기대값도 이 표에서 만든다.
api-conventions §3.2 표와 칸이 1:1로 같다 — 문서 표를 고치면 이 표도 함께 고친다.

- 권한 = `<resource>.<action>`. 범위(`Scope`)는 OWN·COMPANY만 동작한다. TEAM은 P1(오너 결정 B-4)이라
  지정하면 `ScopeNotSupported`로 거부한다(DB CHECK도 OWN·COMPANY만 받는다).
- 표의 칸: `O` = OWN 전체, `C` = COMPANY 전체, `S` = COMPANY 요약(SUMMARY, D-11), `O+S` = 자기 소유 전체 +
  같은 기업 다른 레코드 요약. 빈칸 = 권한 없음.
- 접근 수준(`AccessLevel`) FULL / SUMMARY / NONE은 행 단위 결과다. 권한 행(`Grant`)에는 FULL·SUMMARY만 있다.
- 운영 관리자(ADMIN)는 견적 본문·수락 증빙·영업 거래 권한이 없다 — 영업 역할을 따로 받았을 때만 본다
  (DE 인수 기준 G, architecture §6.2). 표에 그대로 반영돼 있다.
"""

from __future__ import annotations

import enum
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from uuid import UUID


class Scope(enum.StrEnum):
    OWN = "OWN"
    #: P1(오너 결정 B-4). 컬럼 값으로만 예약 — 지정하면 거부한다.
    TEAM = "TEAM"
    COMPANY = "COMPANY"


#: 지금 동작하는 범위. TEAM은 P1.
SUPPORTED_SCOPES: frozenset[Scope] = frozenset({Scope.OWN, Scope.COMPANY})


class AccessLevel(enum.StrEnum):
    FULL = "FULL"
    SUMMARY = "SUMMARY"
    NONE = "NONE"


class RoleCode(enum.StrEnum):
    ADMIN = "ADMIN"
    SALES_MANAGER = "SALES_MANAGER"
    SALES_REP = "SALES_REP"
    INTEGRATION_OPERATOR = "INTEGRATION_OPERATOR"


#: 표시명 (architecture §6.2)
ROLE_NAMES: Mapping[RoleCode, str] = {
    RoleCode.ADMIN: "운영 관리자",
    RoleCode.SALES_MANAGER: "영업 관리자",
    RoleCode.SALES_REP: "영업 담당자",
    RoleCode.INTEGRATION_OPERATOR: "연동 운영자",
}


class ScopeNotSupported(ValueError):
    """TEAM 범위(P1) 또는 알 수 없는 범위를 지정했다."""


class UnknownPermission(ValueError):
    """권한 목록(`PERMISSIONS`)에 없는 권한 문자열."""


@dataclass(frozen=True)
class Grant:
    """`role_permission` 한 행: 권한·범위·접근 수준."""

    permission: str
    scope: Scope
    access_level: AccessLevel = AccessLevel.FULL


# ---------------------------------------------------------------- 권한표 (api-conventions §3.2와 같은 칸)
#: 열 순서: 영업 담당자, 영업 관리자, 운영 관리자, 연동 운영자
_COLUMNS: tuple[RoleCode, ...] = (
    RoleCode.SALES_REP,
    RoleCode.SALES_MANAGER,
    RoleCode.ADMIN,
    RoleCode.INTEGRATION_OPERATOR,
)
_TABLE: tuple[tuple[str, str, str, str, str], ...] = (
    # 권한                         담당자   관리자  운영관리자  연동운영자
    ("account.read", "O+S", "C", "C", "S"),
    ("account.create", "O", "C", "C", ""),
    ("account.update", "O", "C", "C", ""),
    ("account.archive", "O", "C", "C", ""),
    ("account.reactivate", "", "", "C", ""),
    ("account.transfer", "", "C", "", ""),
    ("contact.read", "O+S", "C", "C", "S"),
    ("contact.create", "O", "C", "C", ""),
    ("contact.update", "O", "C", "C", ""),
    ("contact.transfer", "", "C", "", ""),
    # 담당자 비활성화(소유자 또는 영업 관리자)·재활성(영업 관리자) — functional-requirements A5. 운영 관리자는 제외
    ("contact.deactivate", "O", "C", "", ""),
    ("contact.reactivate", "", "C", "", ""),
    ("lead.read", "O", "C", "", ""),
    ("lead.create", "O", "C", "", ""),
    ("lead.update", "O", "C", "", ""),
    ("lead.transition", "O", "C", "", ""),
    ("lead.reopen", "", "C", "", ""),
    ("lead.convert", "O", "C", "", ""),
    ("lead.transfer", "", "C", "", ""),
    ("opportunity.read", "O", "C", "", ""),
    ("opportunity.create", "O", "C", "", ""),
    ("opportunity.update", "O", "C", "", ""),
    ("opportunity.change_stage", "O", "C", "", ""),
    ("opportunity.lose", "O", "C", "", ""),
    ("opportunity.reopen", "", "C", "", ""),
    ("opportunity.transfer", "", "C", "", ""),
    ("activity.read", "O", "C", "", ""),
    ("activity.create", "O", "C", "", ""),
    ("activity.update", "O", "C", "", ""),
    ("task.read", "O", "C", "", ""),
    ("task.create", "O", "C", "", ""),
    ("task.update", "O", "C", "", ""),
    ("task.complete", "O", "C", "", ""),
    ("task.cancel", "O", "C", "", ""),
    ("task.change_due", "O", "C", "", ""),
    ("task.reassign", "", "C", "", ""),
    ("quotation.read", "O", "C", "", ""),
    ("quotation.create", "O", "C", "", ""),
    ("quotation.submit", "O", "C", "", ""),
    ("quotation.withdraw", "O", "C", "", ""),
    ("quotation.approve", "", "C", "", ""),
    ("quotation.send", "O", "C", "", ""),
    ("quotation.accept", "O", "C", "", ""),
    ("quotation.evidence.read", "O", "C", "", ""),
    ("catalog.read", "C", "C", "C", "C"),
    ("catalog.manage", "", "", "C", ""),
    # 입력 폼 참조 값 조회(구성원·공통 코드·판매 단위·세율) — 모든 역할이 읽는다
    ("lookup.read", "C", "C", "C", "C"),
    ("report.read", "O", "C", "", ""),
    ("integration.read", "", "", "", "C"),
    ("integration.retry", "", "", "", "C"),
    ("integration.mapping.manage", "", "", "", "C"),
    ("audit.read", "", "", "C", ""),
    ("admin.user.manage", "", "", "C", ""),
    ("admin.role.manage", "", "", "C", ""),
    ("admin.company.manage", "", "", "C", ""),
    ("admin.code.manage", "", "", "C", ""),
    ("admin.pipeline.manage", "", "", "C", ""),
)


def _cell(permission: str, cell: str) -> tuple[Grant, ...]:
    match cell:
        case "":
            return ()
        case "O":
            return (Grant(permission, Scope.OWN),)
        case "C":
            return (Grant(permission, Scope.COMPANY),)
        case "S":
            return (Grant(permission, Scope.COMPANY, AccessLevel.SUMMARY),)
        case "O+S":
            return (
                Grant(permission, Scope.OWN),
                Grant(permission, Scope.COMPANY, AccessLevel.SUMMARY),
            )
    raise ValueError(f"권한표 칸 형식 오류: {permission} {cell!r}")


def _build() -> tuple[frozenset[str], Mapping[RoleCode, tuple[Grant, ...]]]:
    permissions: list[str] = []
    grants: dict[RoleCode, list[Grant]] = {role: [] for role in _COLUMNS}
    for permission, *cells in _TABLE:
        if permission in permissions:
            raise ValueError(f"권한표 중복: {permission}")
        permissions.append(permission)
        for role, cell in zip(_COLUMNS, cells, strict=True):
            grants[role].extend(_cell(permission, cell))
    return frozenset(permissions), {role: tuple(g) for role, g in grants.items()}


#: 전체 권한 목록 (api-conventions §3.2)
PERMISSIONS: frozenset[str]
#: 기본 역할별 권한 (시드 원천)
ROLE_GRANTS: Mapping[RoleCode, tuple[Grant, ...]]
PERMISSIONS, ROLE_GRANTS = _build()


def check_permission(permission: str) -> str:
    if permission not in PERMISSIONS:
        raise UnknownPermission(f"권한 목록에 없는 권한: {permission!r} (iam.domain.rbac._TABLE)")
    return permission


def parse_scope(value: str) -> Scope:
    """저장·입력 값 → 범위. TEAM(P1)과 알 수 없는 값은 `ScopeNotSupported`."""
    try:
        scope = Scope(value)
    except ValueError:
        raise ScopeNotSupported(f"알 수 없는 범위: {value!r}") from None
    if scope not in SUPPORTED_SCOPES:
        raise ScopeNotSupported(
            f"{scope} 범위는 P1이다(오너 결정 B-4) — OWN·COMPANY만 지정할 수 있다"
        )
    return scope


def validate_grant(grant: Grant) -> Grant:
    check_permission(grant.permission)
    parse_scope(grant.scope)
    if grant.access_level not in (AccessLevel.FULL, AccessLevel.SUMMARY):
        raise ValueError(f"권한 행의 접근 수준은 FULL·SUMMARY만: {grant}")
    return grant


@dataclass(frozen=True)
class Authorization:
    """요청 시점에 DB에서 읽은 현재 membership의 역할·권한 (세션에 복사하지 않는다).

    활성 membership이 아니면 역할·권한이 비어 있다.
    """

    company_id: UUID
    user_id: UUID
    roles: frozenset[str] = frozenset()
    grants: tuple[Grant, ...] = ()
    _index: Mapping[str, tuple[Grant, ...]] = field(
        default_factory=dict, init=False, repr=False, compare=False
    )

    def __post_init__(self) -> None:
        index: dict[str, list[Grant]] = {}
        for grant in self.grants:
            parse_scope(grant.scope)  # TEAM(P1)이 저장돼 있으면 여기서 거부
            index.setdefault(grant.permission, []).append(grant)
        object.__setattr__(self, "_index", {k: tuple(v) for k, v in index.items()})

    def has(self, permission: str) -> bool:
        return permission in self._index

    def grants_for(self, permission: str) -> tuple[Grant, ...]:
        return self._index.get(permission, ())


def grants_of_roles(roles: Iterable[RoleCode]) -> tuple[Grant, ...]:
    """기본 역할 묶음의 권한(중복 제거, 표 순서). 여러 역할을 가진 사용자의 기대값 계산용."""
    seen: dict[Grant, None] = {}
    for role in roles:
        seen.update(dict.fromkeys(ROLE_GRANTS[role]))
    return tuple(seen)
