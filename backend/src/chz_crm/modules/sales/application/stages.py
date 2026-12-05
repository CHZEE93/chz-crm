"""기본 파이프라인 단계 조회 (단일 파이프라인, ADR-007). 요청 트랜잭션(기업 컨텍스트)에서 읽기만 한다."""

from __future__ import annotations

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.sales.domain.opportunity_rules import OPEN, StageInfo
from chz_crm.modules.sales.infrastructure.models import Pipeline, PipelineStage


def default_pipeline(session: Session) -> Pipeline:
    pipeline = session.scalars(
        select(Pipeline).where(Pipeline.is_default.is_(True), Pipeline.is_active.is_(True))
    ).one_or_none()
    if pipeline is None:  # pragma: no cover - 기업 생성 시드(F-08)가 항상 만든다
        raise LookupError("기본 파이프라인이 없다 (provisioning 시드 확인)")
    return pipeline


def pipeline_stages(session: Session, pipeline_id: UUID) -> list[PipelineStage]:
    """파이프라인의 모든 단계(비활성 포함), 정렬 순(`sort_order`, 동률은 키)."""
    return list(
        session.scalars(
            select(PipelineStage)
            .where(PipelineStage.pipeline_id == pipeline_id)
            .order_by(PipelineStage.sort_order, PipelineStage.stage_key)
        ).all()
    )


def stages_by_id(session: Session, ids: Iterable[UUID | None]) -> dict[UUID, PipelineStage]:
    wanted = sorted({i for i in ids if i is not None})
    if not wanted:
        return {}
    rows = session.scalars(select(PipelineStage).where(PipelineStage.id.in_(wanted))).all()
    return {s.id: s for s in rows}


def info(stage: PipelineStage) -> StageInfo:
    return StageInfo(
        id=stage.id,
        stage_key=stage.stage_key,
        category=stage.category,
        sort_order=stage.sort_order,
        is_active=stage.is_active,
    )


def first_open_stage(session: Session, pipeline_id: UUID) -> PipelineStage:
    """새 기회의 시작 단계: 활성 진행 단계 중 첫 번째(화면 §4.3 "시작 단계는 첫 진행 단계")."""
    for stage in pipeline_stages(session, pipeline_id):
        if stage.category == OPEN and stage.is_active:
            return stage
    raise LookupError("활성 진행 단계가 없다")  # pragma: no cover - 시드 단계는 지울 수 없다


def category_stage(session: Session, pipeline_id: UUID, category: str) -> PipelineStage:
    """종결 단계(WON·LOST). 범주당 하나(고정 키, ADR-007)."""
    stage = session.scalars(
        select(PipelineStage).where(
            PipelineStage.pipeline_id == pipeline_id, PipelineStage.category == category
        )
    ).first()
    if stage is None:  # pragma: no cover
        raise LookupError(f"{category} 단계가 없다")
    return stage
