"""라우트 권한 선언·검사 (F-05, ADR-013, api-conventions §6.1 403·404 구분).

모든 라우트는 다음 중 하나로 접근 규칙을 **선언**한다. 선언이 없는 라우트가 있으면 앱이 시작하지 않는다
(`check_route_access`, `chz_crm.main.create_app`).

1. **권한**: `Permission("<resource>.<action>")`.
   - 조회 라우트: 의존성으로 쓴다 — `auth: Annotated[Authorization, Depends(ACCOUNT_READ)]`.
     인증 → 권한 조회(요청마다 DB, 세션에 복사하지 않음) → 없으면 403 `FORBIDDEN`.
   - 명령 라우트(명령 실행기): 검사 순서(인증 → CSRF → 재생 → **권한** → 범위 …)를 지키려고 권한 검사는
     `Command(authorize=ACCOUNT_UPDATE.authorize, ...)`에서 하고, 라우트에는 선언만 단다 —
     `dependencies=[Depends(ACCOUNT_UPDATE.declared)]`(실행 시 아무것도 하지 않는다).
2. **공개**·**인증만** 라우트: composition root(`chz_crm.main`)의 명시 목록 `PUBLIC_ROUTES`·`AUTHENTICATED_ROUTES`.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from fastapi import FastAPI, Request
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute, iter_route_contexts
from starlette.routing import BaseRoute, Mount, Route

from chz_crm.modules.iam.application.authorization import forbidden, load_authorization
from chz_crm.modules.iam.domain.rbac import Authorization, check_permission
from chz_crm.shared.command import CommandContext, require_authenticated
from chz_crm.shared.db import Database

#: 한 요청 안에서만 쓰는 권한 조회 결과(요청이 끝나면 사라진다 — 세션·쿠키에 두지 않는다)
_REQUEST_CACHE = "crm_authorization"
#: 명령 단계 사이에서 권한 결과를 넘기는 `CommandContext.data` 키
CONTEXT_KEY = "authorization"

RouteKey = tuple[str, str]  # (메서드, 경로)


def request_authorization(request: Request) -> Authorization:
    """조회 라우트: 인증 뒤 현재 membership 권한을 짧은 트랜잭션으로 읽는다(한 요청에 한 번)."""
    tenant = require_authenticated(request)
    cached = getattr(request.state, _REQUEST_CACHE, None)
    if isinstance(cached, Authorization) and (cached.company_id, cached.user_id) == (
        tenant.company_id,
        tenant.user_id,
    ):
        return cached
    database: Database = request.app.state.database
    authorization: Authorization = database.unit_of_work(
        now=request.state.business_now, tenant=tenant
    ).run(lambda s: load_authorization(s, company_id=tenant.company_id, user_id=tenant.user_id))
    setattr(request.state, _REQUEST_CACHE, authorization)
    return authorization


def context_authorization(ctx: CommandContext) -> Authorization:
    """명령: 같은 업무 트랜잭션에서 권한을 읽는다(재생 경로도 다시 읽는다)."""
    authorization = load_authorization(
        ctx.session, company_id=ctx.tenant.company_id, user_id=ctx.tenant.user_id
    )
    ctx.data[CONTEXT_KEY] = authorization
    return authorization


@dataclass(frozen=True)
class _Declaration:
    """명령 라우트의 권한 선언(실행 시 아무것도 하지 않는다). 검사는 `Permission.authorize`."""

    permission: str

    def __call__(self) -> None:
        return None


@dataclass(frozen=True)
class Permission:
    """권한 하나의 선언·검사. 모듈 수준 상수로 만든다(없는 권한 문자열은 import 시점에 실패)."""

    permission: str
    declared: _Declaration = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        check_permission(self.permission)
        object.__setattr__(self, "declared", _Declaration(self.permission))

    def __call__(self, request: Request) -> Authorization:
        """조회 라우트 의존성: 인증 → 권한(없으면 403)."""
        authorization = request_authorization(request)
        if not authorization.has(self.permission):
            raise forbidden()
        return authorization

    def authorize(self, ctx: CommandContext) -> None:
        """명령 실행기 `authorize` 단계: 권한이 없으면 403. 결과는 `ctx.data["authorization"]`."""
        if not context_authorization(ctx).has(self.permission):
            raise forbidden()


# ---------------------------------------------------------------- 선언 검사


class RouteAccessUndeclared(RuntimeError):
    """권한 선언도, 공개·인증만 목록도 없는 라우트가 있다(또는 목록이 실제 라우트와 어긋난다)."""


@dataclass(frozen=True)
class RouteAccess:
    method: str
    path: str
    #: `PUBLIC` · `AUTHENTICATED` · `PERMISSION`
    kind: str
    permissions: tuple[str, ...] = ()


def _walk(dependant: Dependant) -> Iterable[Any]:
    for dep in dependant.dependencies:
        if dep.call is not None:
            yield dep.call
        yield from _walk(dep)


def declared_permissions(route: APIRoute) -> tuple[str, ...]:
    found: dict[str, None] = {}
    for call in _walk(route.dependant):
        if isinstance(call, Permission | _Declaration):
            found[call.permission] = None
    return tuple(found)


def route_keys(app: FastAPI) -> list[tuple[RouteKey, BaseRoute]]:
    """앱의 모든 HTTP 라우트(메서드, 실제 경로) → 원래 라우트. HEAD는 GET에 딸린 것으로 보고 뺀다.

    `include_router`로 붙은 라우트는 FastAPI가 묶음(`app.routes`의 하위 라우터 항목)으로 두므로
    `fastapi.routing.iter_route_contexts`로 펼친다(접두사가 붙은 실제 경로). 권한 선언은 라우트 자신의
    의존성(데코레이터 `dependencies`·매개변수 `Depends`)에서 찾는다 — 라우터 단위 의존성으로 선언하지 않는다.
    """
    keys: list[tuple[RouteKey, BaseRoute]] = []
    for ctx in iter_route_contexts(app.routes):
        route = ctx.original_route
        if isinstance(route, Mount):
            raise RouteAccessUndeclared(f"마운트된 하위 앱은 선언 검사를 할 수 없다: {ctx.path}")
        if not isinstance(route, Route) or ctx.path is None:
            raise RouteAccessUndeclared(
                f"검사할 수 없는 라우트 형태: {type(route).__name__} {ctx.path}"
            )
        for method in sorted(m for m in (ctx.methods or set()) if m != "HEAD"):
            keys.append(((method, ctx.path), route))
    return keys


def route_access(
    app: FastAPI,
    *,
    public: Mapping[RouteKey, str],
    authenticated: Mapping[RouteKey, str],
) -> list[RouteAccess]:
    """라우트마다 선언된 접근 규칙. 선언이 없거나 둘 이상이면 `RouteAccessUndeclared`."""
    result: list[RouteAccess] = []
    problems: list[str] = []
    seen: set[RouteKey] = set()
    for key, route in route_keys(app):
        seen.add(key)
        method, path = key
        perms = declared_permissions(route) if isinstance(route, APIRoute) else ()
        kinds = [
            k
            for k, present in (
                ("PUBLIC", key in public),
                ("AUTHENTICATED", key in authenticated),
                ("PERMISSION", bool(perms)),
            )
            if present
        ]
        if len(kinds) != 1:
            problems.append(f"{method} {path}: 선언 {kinds or '없음'}")
            continue
        result.append(RouteAccess(method, path, kinds[0], perms))
    for listed in sorted((set(public) | set(authenticated)) - seen):
        problems.append(f"{listed[0]} {listed[1]}: 목록에 있지만 라우트가 없다")
    if problems:
        raise RouteAccessUndeclared(
            "라우트 접근 선언 오류 — 권한(iam.public.Permission) 또는 공개·인증만 명시 목록이 정확히 하나 "
            "있어야 한다:\n  " + "\n  ".join(problems)
        )
    return result


def check_route_access(
    app: FastAPI,
    *,
    public: Mapping[RouteKey, str],
    authenticated: Mapping[RouteKey, str],
) -> None:
    route_access(app, public=public, authenticated=authenticated)
