"""대시보드용 견적 현황 집계(읽기 전용, V8 C-13, dm §5).

- 계보별 최신 개정(`quotation.latest_status`)의 **유효 상태**별 건수. 유효 상태 식은 견적 목록의
  `effectiveStatus`와 같은 `effective_status_expression`(요청 Clock 바인드)을 재사용한다. 날짜 필터 없음.
- 행 범위는 견적 목록과 같은 스코프 함수(`QUOTATION_SCOPE`, `quotation.read`).
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application.access import QUOTATION_SCOPE
from chz_crm.modules.quotation.application.quotations import effective_status_expression
from chz_crm.modules.quotation.infrastructure.models import REVISION_STATUSES, Quotation


def effective_status_counts(
    session: Session, authorization: iam.Authorization, now: datetime
) -> dict[str, int]:
    """유효 상태 → 건수. 모든 상태를 `REVISION_STATUSES` 순서로 담는다(없으면 0)."""
    status = effective_status_expression(now).label("effective_status")
    stmt = select(status, func.count(Quotation.id)).group_by(status)
    stmt = QUOTATION_SCOPE.resolve(authorization).apply(stmt)
    found = {name: int(n) for name, n in session.execute(stmt).all()}
    return {name: found.get(name, 0) for name in REVISION_STATUSES}
