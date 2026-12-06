"""교차 권한 스위트의 활동·Task 레코드 생성기 (V4-BE, 가상 데이터).

레코드는 업무 테이블에 소유자 컨텍스트로 직접 넣는다(생성 규칙은 tests/activity).

- 활동은 **소유자가 소유한 Lead에 연결**한다 — 그러면 "자기 활동 + 자기 소유 Lead 연결"이 모두 같은
  소유자를 가리켜 권한표 기대값(소유자 기준)과 스코프 함수가 같은 결과를 낸다. 소유자와 다른 사람의 근거
  (공유 고객·원본 Lead 이관)는 tests/activity/test_scope.py가 따로 고정한다.
- Task는 담당자(`owner_user_id`) 기준. 상태는 `OPEN`·`DONE`.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from chz_crm.modules.activity.infrastructure.models import Activity, Task
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext
from tests.rbac import lead_records
from tests.rbac.world import Record, World

ACTIVITY = "activity"
ACTIVITY_SEARCH = "가상 활동"
TASK = "task"
TASK_SEARCH = "가상 작업"


def owned_lead(world: World, company_id: UUID, owner_user_id: UUID) -> Record:
    """소유자가 소유한 공용 Lead 레코드(새 Lead를 만들지 않는다 — Lead 목록 크기를 키우지 않는다)."""
    return next(
        r
        for r in world.records_of(lead_records.LEAD)
        if r.company_id == company_id and r.owner_user_id == owner_user_id and r.status == "NEW"
    )


def insert_activity(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    lead = owned_lead(world, company_id, owner_user_id)

    def add(s: Any) -> UUID:
        uid = new_id()
        obj = Activity(
            activity_type="CALL",
            subject=f"RBAC {ACTIVITY_SEARCH} {uid.hex[-8:]}",
            body="RBAC 가상 활동 본문",
            occurred_at=datetime(2026, 11, 20, 9, 0, tzinfo=UTC),
            lead_id=lead.id,
            owner_user_id=owner_user_id,
        )
        s.add(obj)
        s.flush()
        return obj.id

    activity_id: UUID = world.run_as(
        TenantContext(company_id=company_id, user_id=owner_user_id), add
    )
    return Record(ACTIVITY, activity_id, company_id, owner_user_id, status)


def insert_task(world: World, company_id: UUID, owner_user_id: UUID, status: str) -> Record:
    def add(s: Any) -> UUID:
        uid = new_id()
        done = status == "DONE"
        obj = Task(
            title=f"RBAC {TASK_SEARCH} {uid.hex[-8:]}",
            due_at=datetime(2026, 12, 20, 15, 0, tzinfo=UTC),
            due_date_only=True,
            status="DONE" if done else "OPEN",
            completed_at=datetime(2026, 11, 29, 1, 0, tzinfo=UTC) if done else None,
            owner_user_id=owner_user_id,
        )
        s.add(obj)
        s.flush()
        return obj.id

    task_id: UUID = world.run_as(TenantContext(company_id=company_id, user_id=owner_user_id), add)
    return Record(TASK, task_id, company_id, owner_user_id, status)


def seed(world: World, owners: list[tuple[UUID, UUID]]) -> None:
    """(기업, 소유자)마다 활동 1건, Task OPEN·DONE."""
    world.makers[ACTIVITY] = insert_activity
    world.makers[TASK] = insert_task
    for company_id, owner in owners:
        world.records.append(insert_activity(world, company_id, owner, "ACTIVE"))
        for status in ("OPEN", "DONE"):
            world.records.append(insert_task(world, company_id, owner, status))
