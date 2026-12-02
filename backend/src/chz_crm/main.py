"""API 진입점 · composition root.

uvicorn: `uvicorn chz_crm.main:create_app --factory`
모듈 라우터 등록은 이 파일에서, 동기 훅 선언 목록·구현 등록은 `chz_crm.composition`에서 한다(rules §4).
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.api.routes import install_auth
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
    hooks = hooks if hooks is not None else build_hook_registry(settings)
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

    app = FastAPI(title="CHZ CRM API", version="0.1.0", lifespan=lifespan)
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
    return app
