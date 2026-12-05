"""iam `CODE_USAGE_GUARD` 구현: Lead가 참조하는 코드(유입 경로 `LEAD_SOURCE`, 부적격 사유 `DISQUALIFY_REASON`)가
쓰이면 코드값 삭제를 거부한다(비활성화만, F-08). 재개로 지워진 부적격 사유는 감사에만 남으므로 사용으로 보지 않는다."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales.infrastructure.lead_models import (
    DISQUALIFY_REASON_CODE_SET,
    LEAD_SOURCE_CODE_SET,
    Lead,
)
from chz_crm.shared.hooks import HookRejection

_COLUMNS = {
    LEAD_SOURCE_CODE_SET: (Lead.source_code, "유입 경로"),
    DISQUALIFY_REASON_CODE_SET: (Lead.disqualify_reason_code, "부적격 사유"),
}


class LeadCodeUsageGuard:
    def check(
        self, session: Session, *, code_set_code: str, code_value_id: UUID
    ) -> HookRejection | None:
        entry = _COLUMNS.get(code_set_code)
        if entry is None:
            return None
        column, label = entry
        used = session.scalar(select(Lead.id).where(column == code_value_id).limit(1))
        if used is None:
            return None
        return HookRejection(
            code=iam.CODE_IN_USE,
            message=f"Lead {label}로 사용 중인 코드는 비활성화만 할 수 있습니다.",
        )


class SalesCodeUsageGuard:
    """sales 모듈의 코드 사용 가드 묶음(훅 자리 하나에 모듈당 구현 하나): Lead 코드 + 손실 사유(V3)."""

    def __init__(self, *guards: iam.CodeUsageGuard) -> None:
        self._guards = guards

    def check(
        self, session: Session, *, code_set_code: str, code_value_id: UUID
    ) -> HookRejection | None:
        for guard in self._guards:
            rejection = guard.check(
                session, code_set_code=code_set_code, code_value_id=code_value_id
            )
            if rejection is not None:
                return rejection
        return None
