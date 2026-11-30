"""헬스 체크: DB 연결까지 확인해 200 (F-01 인수 조건 1)."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Request
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from chz_crm.shared.db import Database
from chz_crm.shared.errors import ApiError, Problem

logger = logging.getLogger(__name__)

router = APIRouter(tags=["ops"])


class HealthResponse(BaseModel):
    status: str
    database: str


@router.get(
    "/health",
    response_model=HealthResponse,
    responses={503: {"model": Problem, "content": {"application/problem+json": {}}}},
)
def health(request: Request) -> HealthResponse:
    database: Database = request.app.state.database
    try:
        with database.engine.connect() as conn:
            conn.execute(text("SELECT 1")).scalar_one()
    except SQLAlchemyError as exc:
        logger.warning(
            "health check: database unavailable",
            extra={"fields": {"event": "health.db_unavailable", "error": type(exc).__name__}},
        )
        raise ApiError(
            503,
            "SERVICE_UNAVAILABLE",
            "Service Unavailable",
            detail="데이터베이스에 연결할 수 없습니다.",
        ) from exc
    return HealthResponse(status="ok", database="ok")
