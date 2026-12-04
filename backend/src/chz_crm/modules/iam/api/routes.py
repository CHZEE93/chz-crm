"""인증 API: `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` (api-conventions §9, ADR-012).

- 세션 쿠키: `HttpOnly; Secure; SameSite=Lax; Path=/`, `Max-Age` = 절대 만료(12시간).
- 로그인 실패는 이유와 관계없이 같은 401(`UNAUTHENTICATED`, 같은 문구). 잠긴 계정은 429 `ACCOUNT_LOCKED`
  + `Retry-After`, 같은 IP 분당 시도 초과도 429 `RATE_LIMITED` + `Retry-After`.
- 로그인은 세션이 없어 세션 CSRF 토큰 대신 `Origin`(없으면 `Referer`) 자기 출처 확인을 한다. 로그아웃은 인증 → CSRF.
- `/auth/me`: 사용자, 현재 기업, 역할·권한(행위·범위, F-05 제공자), 기업 설정 요약
  `{baseCurrency, currencyMinorUnit, timezone, locale}`(자릿수는 F-08 제공자), 단계 목록(F-08 제공자), CSRF 토큰.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import APIRouter, FastAPI, Request, Response
from pydantic import Field, SecretStr

from chz_crm.modules.iam import public as contracts
from chz_crm.modules.iam.api import guards
from chz_crm.modules.iam.application import auth_service, tokens
from chz_crm.modules.iam.application.rate_limit import LoginRateLimiter
from chz_crm.shared.api_model import ApiModel, ApiRequest
from chz_crm.shared.command import (
    AuthenticatedMutation,
    AuthenticatedTenant,
    install_request_guards,
)
from chz_crm.shared.config import Settings
from chz_crm.shared.errors import ApiError
from chz_crm.shared.openapi import problem_responses

router = APIRouter(prefix="/auth", tags=["auth"])

LOGIN_FAILED_DETAIL = "이메일 또는 비밀번호가 올바르지 않습니다."


# ---------------------------------------------------------------- 스키마


class LoginIn(ApiRequest):
    email: str = Field(min_length=1, max_length=320)
    password: SecretStr = Field(min_length=1, max_length=1024)


class MeUserOut(ApiModel):
    id: UUID
    email: str
    display_name: str


class MeCompanyOut(ApiModel):
    id: UUID
    name: str


class PermissionOut(ApiModel):
    permission: str
    #: `OWN` | `COMPANY` (TEAM은 P1)
    scope: Literal["OWN", "COMPANY"]
    #: `FULL` | `SUMMARY`(요약 필드만 — api-conventions §3.2의 `S`, D-11). F-05
    access_level: Literal["FULL", "SUMMARY"]


class CompanySettingsOut(ApiModel):
    base_currency: str
    #: 기준 통화 소수 자릿수. 기준 정보(F-08) 전에는 null
    currency_minor_unit: int | None
    timezone: str
    locale: str


class StageOut(ApiModel):
    stage_key: str
    label: str
    category: str
    allows_quote_send: bool
    sort_order: int


class MeOut(ApiModel):
    user: MeUserOut
    company: MeCompanyOut
    #: 역할 코드(`ADMIN`·`SALES_MANAGER`·`SALES_REP`·`INTEGRATION_OPERATOR`). 요청마다 DB에서 읽는다
    roles: list[str]
    #: 권한·범위·접근 수준 (메뉴·버튼 노출용, 최종 판단은 서버)
    permissions: list[PermissionOut]
    company_settings: CompanySettingsOut
    #: 단계 목록(F-08 전에는 빈 목록)
    stages: list[StageOut]
    #: 상태 변경 요청의 `X-CSRF-Token` 헤더 값
    csrf_token: str

    @classmethod
    def of(cls, view: auth_service.MeView, csrf_token: str) -> MeOut:
        return cls(
            user=MeUserOut(id=view.user_id, email=view.email, display_name=view.display_name),
            company=MeCompanyOut(id=view.company_id, name=view.company_name),
            roles=list(view.authorization.roles),
            permissions=[
                PermissionOut(
                    permission=g.permission,
                    scope=g.scope,
                    access_level=g.access_level,
                )
                for g in view.authorization.permissions
            ],
            company_settings=CompanySettingsOut(
                base_currency=view.base_currency,
                currency_minor_unit=view.currency_minor_unit,
                timezone=view.timezone,
                locale=view.locale,
            ),
            stages=[_stage(s) for s in view.stages],
            csrf_token=csrf_token,
        )


def _stage(s: contracts.StageSummary) -> StageOut:
    return StageOut(
        stage_key=s.stage_key,
        label=s.label,
        category=s.category,
        allows_quote_send=s.allows_quote_send,
        sort_order=s.sort_order,
    )


# ---------------------------------------------------------------- 도우미


def client_ip(request: Request) -> str | None:
    settings: Settings = request.app.state.settings
    if settings.auth_client_ip_header:
        value = request.headers.get(settings.auth_client_ip_header)
        if value:
            return value.split(",")[0].strip() or None
    return request.client.host if request.client is not None else None


def _origin_of(url: str) -> str | None:
    parts = urlsplit(url)
    if not parts.scheme or not parts.netloc:
        return None
    return f"{parts.scheme.lower()}://{parts.netloc.lower()}"


def check_login_origin(request: Request, settings: Settings) -> None:
    """로그인 POST의 자기 출처 확인(로그인 CSRF 방지). `Origin`, 없으면 `Referer`의 출처가 허용 출처여야 한다.

    허용 출처는 설정(`auth_allowed_origins`), 비어 있으면 요청 자신의 출처. 둘 다 없는 요청은 거부한다
    (api-conventions·ADR-012에 근거 없음 — 보수적으로 거부). 403 `CSRF_FAILED`.
    """
    origin_header = request.headers.get("origin")
    candidate = origin_header if origin_header is not None else request.headers.get("referer")
    origin = _origin_of(candidate) if candidate else None
    allowed = {o.rstrip("/").lower() for o in settings.auth_allowed_origins} or {
        f"{request.url.scheme}://{request.url.netloc}".lower()
    }
    if origin is None or origin not in allowed:
        raise ApiError(
            403,
            "CSRF_FAILED",
            "Forbidden",
            detail="허용되지 않은 출처의 로그인 요청입니다.",
            next_action="RELOAD",
        )


def _too_many(code: str, retry_after: int, detail: str) -> ApiError:
    return ApiError(
        429,
        code,
        "Too Many Requests",
        detail=detail,
        next_action="RETRY_LATER",
        headers={"Retry-After": str(retry_after)},
    )


def _set_session_cookie(response: Response, settings: Settings, token: str) -> None:
    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=settings.session_absolute_timeout_hours * 3600,
        path="/",
        httponly=True,
        secure=True,
        samesite="lax",
    )


# ---------------------------------------------------------------- 라우트


@router.post("/login", response_model=MeOut, responses=problem_responses(401, 403, 422, 429))
def login(body: LoginIn, request: Request, response: Response) -> MeOut:
    settings: Settings = request.app.state.settings
    check_login_origin(request, settings)
    now = request.state.business_now
    ip = client_ip(request)
    limiter: LoginRateLimiter = request.app.state.login_rate_limiter
    retry_after = limiter.hit(ip or "unknown", now)
    if retry_after is not None:
        raise _too_many(
            "RATE_LIMITED", retry_after, "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요."
        )

    database = request.app.state.database
    hooks = request.app.state.hooks
    try:
        issued = auth_service.login(
            database,
            hooks,
            auth_service.policy_from_settings(settings),
            email=body.email,
            password=body.password.get_secret_value(),
            client_ip=ip,
            now=now,
        )
    except auth_service.LoginFailed:
        raise ApiError(401, "UNAUTHENTICATED", "Unauthorized", detail=LOGIN_FAILED_DETAIL) from None
    except auth_service.AccountLocked as exc:
        raise _too_many(
            "ACCOUNT_LOCKED",
            exc.retry_after_seconds,
            "로그인 실패가 많아 잠시 로그인할 수 없습니다. 잠시 후 다시 시도해 주세요.",
        ) from None

    request.state.principal = issued.principal
    request.state.tenant = issued.principal.tenant
    view = auth_service.current_user(database, hooks, issued.principal, now=now)
    _set_session_cookie(response, settings, issued.token)
    return MeOut.of(view, issued.csrf_token)


@router.post("/logout", status_code=204, responses=problem_responses(401, 403))
def logout(_: AuthenticatedMutation, request: Request) -> Response:
    settings: Settings = request.app.state.settings
    auth_service.logout(
        request.app.state.database,
        request.app.state.hooks,
        request.state.principal,
        client_ip=client_ip(request),
        now=request.state.business_now,
    )
    return Response(status_code=204, headers={"Set-Cookie": guards.clear_cookie_header(settings)})


@router.get("/me", response_model=MeOut, responses=problem_responses(401))
def me(_: AuthenticatedTenant, request: Request) -> MeOut:
    token = guards.session_token(request)
    assert token is not None  # noqa: S101 - 인증 가드를 통과했으면 쿠키가 있다
    view = auth_service.current_user(
        request.app.state.database,
        request.app.state.hooks,
        request.state.principal,
        now=request.state.business_now,
    )
    return MeOut.of(view, tokens.csrf_token_for(token))


def install_auth(app: FastAPI, *, prefix: str) -> None:
    """인증 가드·로그인 시도 제한기·라우터를 앱에 설치한다 (composition root `chz_crm.main`이 부른다)."""
    settings: Settings = app.state.settings
    auth_service.throttle_secret(settings)  # 실패 제한 키가 없으면 시작하지 않는다
    install_request_guards(app, guards.build_request_guards())
    app.state.login_rate_limiter = LoginRateLimiter(
        max_attempts=settings.login_ip_max_attempts,
        window=timedelta(seconds=settings.login_ip_window_seconds),
    )
    app.include_router(router, prefix=prefix)
