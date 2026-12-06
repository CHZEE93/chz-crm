"""활동·Task 권한 선언과 리소스 스코프 함수 (F-05, ADR-013, architecture §6.3, api §3.2).

**활동 조회 범위** (V-06, 인수 기준 G): 영업 담당자(OWN)는
1. 자기 소유(작성) 활동,
2. **자기 소유 기회·Lead에 연결된 활동**(고객·담당자에만 연결된 남의 활동은 아니다),
3. 자기 소유 기회의 원본 Lead에 연결된 활동(기회 타임라인에 원본 Lead 활동이 들어가므로 같은 근거)

만 본다. 공유 조회(SUMMARY)로 보이는 고객은 근거가 **되지 않는다** — 다른 담당자의 고객 화면에서 그 고객의 남의 활동은
보이지
않는다. 영업 관리자(COMPANY)는 같은 기업 전체. 수정 같은 행위 권한은 소유자(작성자) 기준이다.

**Task 범위**: 담당자(`owner_user_id`) 기준. 연결 레코드를 읽을 수 있다는 이유로 타인 Task는 보이지 않는다(화면 규칙 6).
요약(SUMMARY) 수준은 없고, 범위 밖은 없는 레코드와 같은 404.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import ColumnElement, false, literal, or_, true

from chz_crm.modules.activity.infrastructure.models import Activity, Task
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales import public as sales

ACTIVITY_READ = iam.Permission("activity.read")
ACTIVITY_CREATE = iam.Permission("activity.create")
ACTIVITY_UPDATE = iam.Permission("activity.update")
TASK_READ = iam.Permission("task.read")
TASK_CREATE = iam.Permission("task.create")
TASK_UPDATE = iam.Permission("task.update")
TASK_COMPLETE = iam.Permission("task.complete")
TASK_CANCEL = iam.Permission("task.cancel")
TASK_CHANGE_DUE = iam.Permission("task.change_due")
TASK_REASSIGN = iam.Permission("task.reassign")


def activity_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    """읽기는 위 규칙, 그 밖의 행위 권한은 소유자(작성자) 기준(`iam.owner_scope`)."""
    if permission != "activity.read":
        return iam.owner_scope(
            authorization, permission, owner_column=Activity.owner_user_id.expression
        )
    conditions: list[ColumnElement[bool]] = []
    for grant in authorization.grants_for(permission):
        if grant.access_level is not iam.AccessLevel.FULL:
            continue  # 활동에는 요약 수준이 없다
        if grant.scope is iam.Scope.COMPANY:
            conditions.append(true())
        elif grant.scope is iam.Scope.OWN:
            owned = sales.owned_sales_records(authorization.user_id)
            conditions.append(
                or_(
                    Activity.owner_user_id == authorization.user_id,
                    Activity.opportunity_id.in_(owned.opportunity_ids),
                    Activity.lead_id.in_(owned.lead_ids),
                    Activity.lead_id.in_(owned.source_lead_ids),
                )
            )
        else:
            raise iam.ScopeNotSupported(f"{grant.scope} 범위는 P1이다: {grant}")
    if not conditions:
        return iam.RowScope(condition=false(), level=literal("NONE"), empty=True)
    return iam.RowScope(condition=or_(*conditions), level=literal(iam.AccessLevel.FULL.value))


def task_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    return iam.owner_scope(authorization, permission, owner_column=Task.owner_user_id.expression)


ACTIVITY_SCOPE = iam.register_resource_scope(
    "activity", entity=Activity, read_permission="activity.read", fn=activity_scope
)
TASK_SCOPE = iam.register_resource_scope(
    "task", entity=Task, read_permission="task.read", fn=task_scope
)


def row_level(authorization: iam.Authorization, permission: str, owner_user_id: Any) -> bool:
    """이 사용자가 이 소유자의 행에 `permission`을 FULL로 쓸 수 있는가(availableActions·담당자 지정 검사용)."""
    for grant in authorization.grants_for(permission):
        if grant.access_level is not iam.AccessLevel.FULL:
            continue
        if grant.scope is iam.Scope.COMPANY or owner_user_id == authorization.user_id:
            return True
    return False
