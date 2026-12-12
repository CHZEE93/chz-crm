"""API 진입점 · composition root.

uvicorn: `uvicorn chz_crm.main:create_app --factory`
모듈 라우터 등록은 이 파일에서, 동기 훅 선언 목록·구현 등록은 `chz_crm.composition`에서 한다(rules §4).
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from chz_crm.composition import assemble, registered_metadata
from chz_crm.modules.activity.api.routes import build_router as build_activity_router
from chz_crm.modules.audit.api.routes import build_router as build_audit_router
from chz_crm.modules.catalog.api.routes import build_router as build_catalog_router
from chz_crm.modules.customer.api.routes import build_router as build_customer_router
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.api.admin_routes import build_router as build_admin_router
from chz_crm.modules.iam.api.lookups import router as lookup_router
from chz_crm.modules.iam.api.routes import install_auth
from chz_crm.modules.integration.api.routes import build_router as build_integration_router
from chz_crm.modules.quotation.api.routes import build_router as build_quotation_router
from chz_crm.modules.reporting.api.routes import build_router as build_reporting_router
from chz_crm.modules.sales.api.lead_routes import build_router as build_lead_router
from chz_crm.modules.sales.api.opportunity_routes import build_router as build_opportunity_router
from chz_crm.ops import health
from chz_crm.shared.clock import Clock, SystemClock
from chz_crm.shared.concurrency import install_concurrency_handlers
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.decimals import set_currency_minor_units
from chz_crm.shared.errors import install_error_handlers
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.logging import configure_logging
from chz_crm.shared.openapi import install_openapi
from chz_crm.shared.request_context import RequestContextMiddleware

API_PREFIX = "/api/v1"
logger = logging.getLogger("chz_crm.main")

#: 권한 선언 없이 열리는 라우트 — **이 목록으로만** 공개한다(F-05). (메서드, 경로) → 근거
PUBLIC_ROUTES: dict[tuple[str, str], str] = {
    ("GET", f"{API_PREFIX}/health"): "헬스 검사(api §9: 세션·CSRF 검사 밖)",
    ("POST", f"{API_PREFIX}/auth/login"): "로그인(세션 전 — 자기 출처 확인·시도 제한, ADR-012)",
}
#: 문서 경로 — `Settings.docs_enabled`가 켜졌을 때만 열리고 공개 목록에 든다(운영 기본: 꺼짐)
DOC_ROUTES: dict[tuple[str, str], str] = {
    ("GET", "/openapi.json"): "OpenAPI 문서(FastAPI 기본, 계약 원천)",
    ("GET", "/docs"): "OpenAPI 문서 화면(FastAPI 기본)",
    ("GET", "/docs/oauth2-redirect"): "OpenAPI 문서 화면 보조(FastAPI 기본)",
    ("GET", "/redoc"): "OpenAPI 문서 화면(FastAPI 기본)",
}


def public_routes(docs_enabled: bool) -> dict[tuple[str, str], str]:
    """앱이 가진 공개 라우트 목록. 문서 경로는 켠 앱만 포함한다."""
    return {**PUBLIC_ROUTES, **DOC_ROUTES} if docs_enabled else dict(PUBLIC_ROUTES)


#: 로그인만 필요하고 특정 권한이 없는 라우트(F-05). (메서드, 경로) → 근거
AUTHENTICATED_ROUTES: dict[tuple[str, str], str] = {
    ("GET", f"{API_PREFIX}/auth/me"): "현재 사용자·권한 조회(모든 역할, api §9)",
    ("POST", f"{API_PREFIX}/auth/logout"): "로그아웃(모든 역할)",
    ("GET", f"{API_PREFIX}/pipeline-stages"): "파이프라인 단계 조회(모든 역할, V3 stageId)",
    # V1-BE-b 입력 폼 참조 값 조회: 모든 역할이 읽는 기업 공용 값(구성원은 id·표시 이름·역할만)
    ("GET", f"{API_PREFIX}/lookups/assignable-members"): "소유자 지정·이관 후보(모든 역할)",
    ("GET", f"{API_PREFIX}/lookups/code-sets/{{code_set}}/values"): "공통 코드 활성 값(모든 역할)",
    ("GET", f"{API_PREFIX}/lookups/units-of-measure"): "판매 단위(모든 역할)",
    ("GET", f"{API_PREFIX}/lookups/tax-rates"): "활성 세율(모든 역할)",
}


def _link_currency_minor_units(database: Database) -> None:
    """통화 자릿수 원본을 `currency` 테이블로 연결한다(F-08, `decimals.set_currency_minor_units`).

    읽지 못하면(DB 장애 등) ISO 4217 기본값을 쓰고 오류 로그를 남긴다 — 시작을 막지 않는다(헬스 체크가 보고).
    """
    try:
        set_currency_minor_units(iam.load_currency_minor_units(database.engine))
    except Exception:
        logger.exception("currency 테이블을 읽지 못해 기본 통화 자릿수를 쓴다")


def create_app(
    settings: Settings | None = None,
    *,
    clock: Clock | None = None,
    database: Database | None = None,
    configure_logs: bool = True,
    hooks: HookRegistry | None = None,
) -> FastAPI:
    # 동기 훅(rules §4): 필수 훅이 빠졌으면 MissingHookError로 시작하지 않는다. DB 연결보다 먼저 확인한다.
    settings = settings or Settings()  # 값은 환경 변수에서 (DB 연결 없음)
    # 조립 지점(composition): ORM 모델 전체 등록 + 훅 등록 + 필수 훅 검사 — Worker 진입점과 같다
    if hooks is None:
        hooks = assemble(settings)
    else:
        registered_metadata()
        hooks.validate()
    clock = clock or SystemClock()
    owns_database = database is None
    database = database or Database(settings)
    if configure_logs:
        configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        _link_currency_minor_units(database)
        yield
        if owns_database:
            database.dispose()

    docs_on = settings.docs_on()
    app = FastAPI(
        title="CHZ CRM API",
        version="0.1.0",
        lifespan=lifespan,
        openapi_url="/openapi.json" if docs_on else None,
        docs_url="/docs" if docs_on else None,
        redoc_url="/redoc" if docs_on else None,
    )
    app.state.settings = settings
    app.state.clock = clock
    app.state.database = database
    app.state.hooks = hooks

    install_error_handlers(app)
    install_concurrency_handlers(app)  # VersionConflict → 412 (F-07)
    install_auth(app, prefix=API_PREFIX)  # 세션 쿠키 인증·CSRF 가드 + /auth 라우터 (F-04)
    install_openapi(app)  # 오류 problem+json 스키마 (F-07)
    app.add_middleware(RequestContextMiddleware, clock=clock)

    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(build_catalog_router(), prefix=API_PREFIX)  # V5 상품 카탈로그
    app.include_router(build_customer_router(), prefix=API_PREFIX)  # V1 고객·담당자 (C-01·C-02)
    app.include_router(build_lead_router(), prefix=API_PREFIX)  # V2 Lead (C-03)
    app.include_router(build_opportunity_router(), prefix=API_PREFIX)  # V3 영업기회 (C-04)
    app.include_router(build_activity_router(), prefix=API_PREFIX)  # V4 활동·Task (C-05)
    app.include_router(build_quotation_router(), prefix=API_PREFIX)  # V6 견적 (C-08)
    app.include_router(build_reporting_router(), prefix=API_PREFIX)  # V8 대시보드 집계 (C-13)
    app.include_router(build_integration_router(), prefix=API_PREFIX)  # V7 ERP 연동 (C-11·C-12)
    app.include_router(build_admin_router(), prefix=API_PREFIX)  # V9 시스템 관리 (C-14)
    app.include_router(build_audit_router(), prefix=API_PREFIX)  # V9 감사 기록 조회
    app.include_router(
        lookup_router, prefix=API_PREFIX
    )  # V1-BE-b 입력 폼 조회 (구성원·코드·단위·세율)
    # F-05: 모든 라우트는 권한 선언 또는 위 명시 목록 중 하나. 없으면 시작하지 않는다.
    iam.check_route_access(app, public=public_routes(docs_on), authenticated=AUTHENTICATED_ROUTES)
    return app
