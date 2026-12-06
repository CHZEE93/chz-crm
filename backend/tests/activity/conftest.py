"""V4 활동·Task 테스트 공용: 2개 기업(시드 함수) × 역할별 사용자(실제 로그인) + **조작할 수 있는 Clock**.

기업은 다른 테스트와 따로 만든다(바꾸는 테스트가 많다). Task 지연 경계 테스트가 시계를 옮긴다 — 시계는 모듈 안에서
공유되므로 각 테스트는 필요하면 시계를 직접 정하고, 기본 시각(`NOW`)으로 되돌려 둔다.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.modules.iam import public as iam
from chz_crm.provisioning import provision_company
from chz_crm.shared.audit import AuditLog
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.model import new_id
from tests.conftest import T0, role_url
from tests.customer.conftest import (
    ROLES,
    Env,
    User,
    create_account,
    create_contact,
    if_match,
    unique_name,
)
from tests.rbac.conftest import add_member, login_client, make_app

__all__ = [
    "ACTIVITIES",
    "NOW",
    "TASKS",
    "Env",
    "Rig",
    "User",
    "activity_audit",
    "create_account",
    "create_activity",
    "create_contact",
    "create_task",
    "if_match",
    "unique_name",
]

ACTIVITIES = "/api/v1/activities"
TASKS = "/api/v1/tasks"
#: 기본 업무 시각 — 2026-11-30 12:00 KST (기업 시간대 Asia/Seoul)
NOW = datetime(2026, 11, 30, 3, 0, tzinfo=UTC)


class Rig:
    """`Env` + 시계."""

    def __init__(self, env: Env, clock: FrozenClock) -> None:
        self.env = env
        self.clock = clock

    def user(self, company: str, key: str) -> User:
        return self.env.user(company, key)

    def at(self, when: datetime) -> None:
        self.clock.set(when)

    def reset(self) -> None:
        self.clock.set(NOW)


def _build(test_db_url: URL) -> tuple[Rig, Any]:
    from sqlalchemy import create_engine

    owner_engine = create_engine(role_url(test_db_url, OWNER_ROLE), poolclass=NullPool)
    clock = FrozenClock(NOW)
    # 시계를 며칠씩 옮기는 테스트가 있어 세션 만료 시간을 늘린다(세션 만료 자체는 f04가 검증한다)
    app, database = make_app(
        test_db_url,
        clock,
        session_idle_timeout_minutes=10**6,
        session_absolute_timeout_hours=10**6,
    )
    companies: dict[str, UUID] = {}
    for key in ("A", "B"):
        with owner_engine.begin() as conn:
            companies[key] = provision_company(conn, name=f"활동 테스트 가상기업 {key}", now=T0)
    with owner_engine.begin() as conn:
        system_user_id = iam.ensure_system_user(conn, now=T0)
    env = Env(app, database, owner_engine, system_user_id, companies)
    for ckey, cid in companies.items():
        for mkey, role in ROLES:
            user_id, email = add_member(
                owner_engine,
                database,
                system_user_id,
                company_id=cid,
                roles=(role,),
                prefix=f"act-{ckey.lower()}-{mkey}",
            )
            client, csrf = login_client(app, email)
            env.users[(ckey, mkey)] = User(ckey, mkey, cid, user_id, email, client, csrf)
    return Rig(env, clock), env


@pytest.fixture(scope="module")
def rig(test_db_url: URL) -> Iterator[Rig]:
    r, env = _build(test_db_url)
    try:
        yield r
    finally:
        env.database.dispose()
        env.owner_engine.dispose()


def create_activity(user: User, **fields: Any) -> dict[str, Any]:
    body = {"activityType": "CALL", "subject": unique_name("가상 통화"), **fields}
    res = user.post(ACTIVITIES, json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def create_task(user: User, **fields: Any) -> dict[str, Any]:
    body = {"title": unique_name("가상 작업"), "dueDate": "2026-12-10", **fields}
    res = user.post(TASKS, json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def activity_audit(env: Env, user: User, entity_id: str) -> list[tuple[str, dict[str, Any]]]:
    """(행위, 변경 필드) 목록 — 감사 기록 확인."""

    def fn(s: Any) -> list[tuple[str, dict[str, Any]]]:
        q = select(AuditLog).where(AuditLog.entity_id == UUID(entity_id))
        rows = s.scalars(q.order_by(AuditLog.occurred_at, AuditLog.id))
        return [(r.action, dict(r.changes)) for r in rows]

    result: list[tuple[str, dict[str, Any]]] = env.run_as(user.tenant, fn)
    return result


def new_key() -> dict[str, str]:
    return {"Idempotency-Key": str(new_id())}
