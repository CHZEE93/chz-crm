"""감사 기록 조회 API (V9, api-conventions §3.3): `GET /audit-logs` — 읽기 전용, 권한 `audit.read`(운영 관리자).

cursor(`limit`·`cursor` → `nextCursor`). 변경 행위가 없어 `If-Match`·`Idempotency-Key`는 없다.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.audit.application import audit_logs
from chz_crm.modules.iam import public as iam
from chz_crm.shared.api_model import ApiModel, UserRef
from chz_crm.shared.audit import AuditLog
from chz_crm.shared.listing import CursorPage, ListQuery
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

AUDIT_READ = iam.Permission("audit.read")


class AuditLogItem(ApiModel):
    id: UUID
    occurred_at: datetime
    actor: UserRef
    actor_type: Literal["USER", "SYSTEM", "INTEGRATION"]
    action: str
    entity_type: str
    entity_id: UUID
    #: `{ 필드: [이전, 이후] }` — 민감·연락처 필드는 `***`
    changes: dict[str, Any]
    reason: str | None
    request_ref: str | None
    trace_id: str | None


def build_router() -> APIRouter:
    router = APIRouter(tags=["audit"])

    @router.get(
        "/audit-logs",
        response_model=CursorPage[AuditLogItem],
        responses=problem_responses(400, 401, 403),
        openapi_extra=audit_logs.AUDIT_LOG_LIST.openapi_extra(),
    )
    def list_audit_logs(
        auth: Annotated[iam.Authorization, Depends(AUDIT_READ)],
        query: Annotated[ListQuery, Depends(audit_logs.AUDIT_LOG_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> CursorPage[AuditLogItem]:
        """감사 기록(최신순). 필터: `occurredAt[gte|lt]`(기간)·`actorUserId`·`entityType`·`entityId`·`action`."""

        def fn(s: Session) -> tuple[list[AuditLogItem], str | None]:
            rows, next_cursor = query.fetch_cursor(s, select(AuditLog))
            names = iam.member_display_names(
                s, company_id=auth.company_id, user_ids=list({r.actor_user_id for r in rows})
            )
            items: list[AuditLogItem] = []
            for r in rows:
                reason, request_ref = audit_logs.public_context(r.context)
                items.append(
                    AuditLogItem(
                        id=r.id,
                        occurred_at=r.occurred_at,
                        actor=UserRef(id=r.actor_user_id, name=names.get(r.actor_user_id)),
                        actor_type=r.actor_type,
                        action=r.action,
                        entity_type=r.entity_type,
                        entity_id=r.entity_id,
                        changes=audit_logs.mask_changes(r.changes),
                        reason=reason,
                        request_ref=request_ref,
                        trace_id=r.trace_id,
                    )
                )
            return items, next_cursor

        items, next_cursor = uow.run(fn)
        return query.to_cursor_page(items, next_cursor)

    return router
