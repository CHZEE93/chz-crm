"""API 진입점 · composition root.

uvicorn: `uvicorn chz_crm.main:create_app --factory`
모듈 라우터 등록, 동기 훅 등록(F-09)은 이 파일에서 한다.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI

from chz_crm.ops import health
from chz_crm.shared.clock import Clock, SystemClock
from chz_crm.shared.command import install_request_guards
from chz_crm.shared.concurrency import install_concurrency_handlers
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.errors import install_error_handlers
from chz_crm.shared.logging import configure_logging
from chz_crm.shared.openapi import install_openapi
from chz_crm.shared.request_context import RequestContextMiddleware

API_PREFIX = "/api/v1"


def create_app(
    settings: Settings | None = None,
    *,
    clock: Clock | None = None,
    database: Database | None = None,
    configure_logs: bool = True,
) -> FastAPI:
    settings = settings or Settings()  # 값은 환경 변수에서
    clock = clock or SystemClock()
    owns_database = database is None
    database = database or Database(settings)
    if configure_logs:
        configure_logging(settings.log_level)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        if owns_database:
            database.dispose()

    app = FastAPI(title="CHZ CRM API", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.clock = clock
    app.state.database = database

    install_error_handlers(app)
    install_concurrency_handlers(app)  # VersionConflict → 412 (F-07)
    install_request_guards(app)  # 인증·CSRF 가드 자리 (F-04가 바꾼다)
    install_openapi(app)  # 오류 problem+json 스키마 (F-07)
    app.add_middleware(RequestContextMiddleware, clock=clock)

    app.include_router(health.router, prefix=API_PREFIX)
    return app
