"""요청 가드: 세션 쿠키 인증과 CSRF (ADR-012, api-conventions §9, rules §7 검사 순서의 처음 두 단계).

`chz_crm.main`이 `install_request_guards(app, build_request_guards())`로 설치한다. 명령 실행기
(`shared.command.CommandRunner`)와 의존성(`AuthenticatedTenant`·`AuthenticatedMutation`)이 이 가드를 부른다.

- 인증: 쿠키의 세션 토큰 → `user_session`(해시) 조회 → 무효·만료·비활성 판정 → `request.state.principal`,
  `request.state.tenant = TenantContext(company_id, user_id)`. 한 요청에서 두 번 불려도 DB는 한 번만 본다.
  없음·무효는 401 `UNAUTHENTICATED`, 만료는 401 `SESSION_EXPIRED`(쿠키 삭제 헤더 포함).
- CSRF: 상태 변경 메서드(POST·PUT·PATCH·DELETE)에 `X-CSRF-Token` 필수. 없거나 세션의 CSRF 해시와 다르면
  403 `CSRF_FAILED`. 인증 뒤에만 검사한다(토큰이 세션에 묶여 있다). 로그인은 세션이 없어 이 가드 밖이다.
"""

from __future__ import annotations

from fastapi import Request

from chz_crm.modules.iam.application import auth_service, tokens
from chz_crm.modules.iam.public import Principal
from chz_crm.shared.command import RequestGuards
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.errors import ApiError
from chz_crm.shared.tenancy import TenantContext

CSRF_HEADER = "X-CSRF-Token"
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})


def clear_cookie_header(settings: Settings) -> str:
    return f"{settings.session_cookie_name}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax"


def session_token(request: Request) -> str | None:
    settings: Settings = request.app.state.settings
    token = request.cookies.get(settings.session_cookie_name)
    return token or None


def authenticate_request(request: Request) -> TenantContext:
    principal = getattr(request.state, "principal", None)
    if isinstance(principal, Principal):
        return principal.tenant
    settings: Settings = request.app.state.settings
    token = session_token(request)
    if token is None:
        raise ApiError(401, "UNAUTHENTICATED", "Unauthorized", next_action="LOGIN")
    database: Database = request.app.state.database
    try:
        principal = auth_service.authenticate(
            database,
            auth_service.policy_from_settings(settings).session,
            token=token,
            now=request.state.business_now,
        )
    except auth_service.SessionRejected as exc:
        raise ApiError(
            401,
            exc.code,
            "Unauthorized",
            detail="세션이 만료되었습니다. 다시 로그인해 주세요."
            if exc.code == auth_service.SESSION_EXPIRED
            else None,
            next_action="LOGIN",
            headers={"Set-Cookie": clear_cookie_header(settings)},
        ) from None
    request.state.principal = principal
    request.state.tenant = principal.tenant
    return principal.tenant


def check_csrf(request: Request) -> None:
    if request.method in SAFE_METHODS:
        return
    principal = getattr(request.state, "principal", None)
    if not isinstance(principal, Principal) or not tokens.matches(
        request.headers.get(CSRF_HEADER), principal.csrf_token_hash
    ):
        raise ApiError(
            403,
            "CSRF_FAILED",
            "Forbidden",
            detail="보안 토큰이 없거나 맞지 않습니다. 화면을 새로고침해 주세요.",
            next_action="RELOAD",
        )


def build_request_guards() -> RequestGuards:
    return RequestGuards(authenticate=authenticate_request, csrf=check_csrf)
