"""기업 생성 시 기본 파이프라인·단계 5개 시드 (F-08, rules §2 "시드 경로").

`crm_owner` + 기업 컨텍스트에서 INSERT한다. 멱등: 기본 파이프라인이 있으면 없는 단계 키만 채우고 기존 값(표시명·순서)은
덮어쓰지 않는다.
단, 앞 판 시드 표시명(검증·수주·실주) 그대로인 단계만 문서 용어(자격 확인·성공·실패)로 바꾼다.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection, select
from sqlalchemy.orm import Session

from chz_crm.modules.sales.domain.pipeline_data import DEFAULT_PIPELINE_NAME, STAGES
from chz_crm.modules.sales.infrastructure.models import Pipeline, PipelineStage
from chz_crm.shared.migration_ops import assume_owner_role
from chz_crm.shared.tenancy import set_db_company_context


def seed_company_pipeline(
    conn: Connection, *, company_id: UUID, actor_user_id: UUID, now: datetime
) -> None:
    assume_owner_role(conn)
    set_db_company_context(conn, company_id)
    session = Session(bind=conn)
    audit = {
        "company_id": company_id,
        "created_at": now,
        "updated_at": now,
        "created_by": actor_user_id,
        "updated_by": actor_user_id,
    }
    pipeline = session.scalars(
        select(Pipeline).where(Pipeline.company_id == company_id, Pipeline.is_default.is_(True))
    ).one_or_none()
    if pipeline is None:
        pipeline = Pipeline(name=DEFAULT_PIPELINE_NAME, is_default=True, is_active=True, **audit)
        session.add(pipeline)
        session.flush()
    existing = {
        s.stage_key: s
        for s in session.scalars(
            select(PipelineStage).where(
                PipelineStage.company_id == company_id, PipelineStage.pipeline_id == pipeline.id
            )
        )
    }
    for stage in STAGES:
        current = existing.get(stage.stage_key)
        if current is not None:
            # 앞 시드 판 표시명 그대로인 것만 새 표시명으로(관리자가 고친 표시명은 유지. 키·순서는 건드리지 않는다)
            if stage.previous_label is not None and current.label == stage.previous_label:
                current.label = stage.label
                current.updated_at = now
                current.updated_by = actor_user_id
        else:
            session.add(
                PipelineStage(
                    pipeline_id=pipeline.id,
                    stage_key=stage.stage_key,
                    label=stage.label,
                    sort_order=stage.sort_order,
                    category=stage.category,
                    allows_quote_send=stage.allows_quote_send,
                    is_active=True,
                    **audit,
                )
            )
    session.flush()
    session.close()


def pipeline_seed_summary(conn: Connection, *, company_id: UUID) -> dict[str, int]:
    """시드 명령 요약: 그 기업의 파이프라인 단계 수(시드 경로, crm_owner + 기업 컨텍스트)."""
    from sqlalchemy import func

    assume_owner_role(conn)
    set_db_company_context(conn, company_id)
    session = Session(bind=conn)
    try:
        stages = session.scalar(
            select(func.count())
            .select_from(PipelineStage)
            .where(PipelineStage.company_id == company_id)
        )
    finally:
        session.close()
    return {"pipeline_stages": int(stages or 0)}
