"""`/auth/me` 단계 목록 제공자 (F-08 인수 조건 6): iam의 `COMPANY_REFERENCE_PROVIDER`를 sales가 구현한다.

기본(활성) 파이프라인의 활성 단계를 `sort_order` 순으로 돌려준다. 통화 자릿수는 모른다(iam 구현이 답한다).
요청 트랜잭션(기업 컨텍스트 설정됨)의 세션만 쓴다 — 새 커넥션·트랜잭션을 열지 않는다(rules §4).
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.public import StageSummary
from chz_crm.modules.sales.infrastructure.models import Pipeline, PipelineStage


class StageReference:
    def currency_minor_unit(self, session: Session, *, currency_code: str) -> int | None:
        return None

    def stages(self, session: Session, *, company_id: UUID) -> Sequence[StageSummary]:
        rows = session.scalars(
            select(PipelineStage)
            .join(
                Pipeline,
                (Pipeline.company_id == PipelineStage.company_id)
                & (Pipeline.id == PipelineStage.pipeline_id),
            )
            .where(
                PipelineStage.company_id == company_id,
                Pipeline.is_default.is_(True),
                Pipeline.is_active.is_(True),
                PipelineStage.is_active.is_(True),
            )
            .order_by(PipelineStage.sort_order, PipelineStage.stage_key)
        )
        return tuple(
            StageSummary(
                stage_key=s.stage_key,
                label=s.label,
                category=s.category,
                allows_quote_send=s.allows_quote_send,
                sort_order=s.sort_order,
            )
            for s in rows
        )
