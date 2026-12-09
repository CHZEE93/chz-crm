"""대시보드 집계 API (api-conventions §10, V8 C-13). 라우터는 `chz_crm.main`이 `/api/v1` 아래에 단다. 읽기 전용 GET.

- 권한 `report.read`(영업 담당자 OWN, 영업 관리자 COMPANY; 없으면 403). 행 범위는 기회·견적 목록과 같은 스코프 함수.
- 쿼리 `from`·`to`(YYYY-MM-DD, 기업 시간대, 양끝 포함, 둘 다 선택). 형식 오류·`from > to`는 422.
  견적 현황은 날짜 필터가 없다(현재 스냅샷).
"""

from __future__ import annotations

from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse

from chz_crm.modules.iam import public as iam
from chz_crm.modules.reporting.application import service
from chz_crm.modules.reporting.application.dto import (
    CloseSummary,
    OwnerSummary,
    PipelineSummary,
    QuotationSummary,
)
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

REPORT_READ = iam.Permission("report.read")
REPORTS = "/reports"

FromDate = Annotated[
    date | None,
    Query(alias="from", description="시작일(YYYY-MM-DD, 기업 시간대, 포함)"),
]
ToDate = Annotated[
    date | None,
    Query(description="종료일(YYYY-MM-DD, 기업 시간대, 포함)"),
]
Auth = Annotated[iam.Authorization, Depends(REPORT_READ)]


def build_router() -> APIRouter:
    router = APIRouter(tags=["reporting"])
    errors = problem_responses(401, 403, 422)

    @router.get(f"{REPORTS}/pipeline-summary", response_model=PipelineSummary, responses=errors)
    def pipeline_summary(
        auth: Auth, uow: UnitOfWorkDep, from_: FromDate = None, to: ToDate = None
    ) -> JSONResponse:
        """진행(OPEN) 기회의 단계별 건수·예상 금액 합(통화별). `from`/`to` = 예상 수주일."""

        def fn(s: Any) -> dict[str, Any]:
            return service.pipeline_summary(s, auth, from_, to).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(f"{REPORTS}/close-performance", response_model=CloseSummary, responses=errors)
    def close_performance(
        auth: Auth, uow: UnitOfWorkDep, from_: FromDate = None, to: ToDate = None
    ) -> JSONResponse:
        """기간 내 Won·Lost 건수·금액(통화별)·성공률·Lost 사유별 건수. `from`/`to` = 종료일(기업 시간대)."""

        def fn(s: Any) -> dict[str, Any]:
            return service.close_performance(s, auth, from_, to).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(f"{REPORTS}/owner-performance", response_model=OwnerSummary, responses=errors)
    def owner_performance(
        auth: Auth, uow: UnitOfWorkDep, from_: FromDate = None, to: ToDate = None
    ) -> JSONResponse:
        """담당자별 Won 건수·금액(종료 시 담당자, 종료일 기준)과 현재 진행 건수."""

        def fn(s: Any) -> dict[str, Any]:
            return service.owner_performance(s, auth, from_, to).to_json()

        return JSONResponse(uow.run(fn))

    @router.get(f"{REPORTS}/quotation-summary", response_model=QuotationSummary, responses=errors)
    def quotation_summary(auth: Auth, uow: UnitOfWorkDep) -> JSONResponse:
        """계보별 최신 개정의 유효 상태(만료 반영)별 건수(현재 스냅샷)."""

        def fn(s: Any) -> dict[str, Any]:
            return service.quotation_summary(s, auth).to_json()

        return JSONResponse(uow.run(fn))

    return router
