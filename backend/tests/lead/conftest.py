"""V2 Lead 테스트 공용: 2개 기업(시드 함수) × 역할별 사용자(실제 로그인) — 고객 테스트와 같은 세계 구성.

전환은 실제 영업기회(V3 `sales.public.create_opportunity`)를 만든다.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import func, select
from sqlalchemy.engine import URL

from chz_crm.modules.customer.infrastructure.models import Account, Contact
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.sales.infrastructure.opportunity_models import Opportunity
from chz_crm.shared.audit import AuditLog
from chz_crm.shared.model import new_id
from tests.customer.conftest import Env, User, build_env, if_match

LEADS = "/api/v1/leads"


@pytest.fixture(scope="module")
def env(test_db_url: URL) -> Iterator[Env]:
    e = build_env(test_db_url)
    try:
        yield e
    finally:
        e.database.dispose()
        e.owner_engine.dispose()


def unique(prefix: str) -> str:
    return f"{prefix} {new_id().hex[-10:]}"


def code_id(env: Env, company: str, code_set: str, code: str) -> str:
    admin = env.user(company, "admin")

    def fn(s: Any) -> UUID:
        value: UUID = s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == code_set, CodeValue.code == code)
        )
        return value

    return str(env.run_as(admin.tenant, fn))


def create_lead(user: User, **fields: Any) -> dict[str, Any]:
    body = {"companyName": unique("가상 리드사"), **fields}
    res = user.post(LEADS, json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def act(
    user: User,
    lead: dict[str, Any],
    action: str,
    json: Any = None,
    headers: dict[str, str] | None = None,
) -> Any:
    return user.post(
        f"{LEADS}/{lead['id']}/actions/{action}",
        json=json,
        headers={**if_match(lead["version"]), **(headers or {})},
    )


def advance(user: User, lead: dict[str, Any], *actions: str) -> dict[str, Any]:
    for action in actions:
        res = act(user, lead, action)
        assert res.status_code == 200, res.text
        lead = res.json()
    return lead


def qualified_lead(user: User, **fields: Any) -> dict[str, Any]:
    return advance(user, create_lead(user, **fields), "start-contact", "qualify")


def key() -> dict[str, str]:
    return {"Idempotency-Key": str(new_id())}


def convert_body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "account": {"mode": "NEW", "name": unique("전환 고객")},
        "contact": {"mode": "NEW", "name": unique("전환 담당자")},
        "opportunity": {"name": "전환 기회"},
    }
    body.update(overrides)
    return body


def counts(env: Env, company: str) -> tuple[int, int, int]:
    """그 기업의 (고객 수, 담당자 수, 영업기회 수) — 관리자 컨텍스트로 직접 센다."""
    admin = env.user(company, "admin")

    def fn(s: Any) -> tuple[int, int, int]:
        accounts = s.scalar(select(func.count()).select_from(Account))
        contacts = s.scalar(select(func.count()).select_from(Contact))
        opportunities = s.scalar(select(func.count()).select_from(Opportunity))
        return int(accounts), int(contacts), int(opportunities)

    result: tuple[int, int, int] = env.run_as(admin.tenant, fn)
    return result


def opportunity_row(env: Env, company: str, opportunity_id: str) -> dict[str, Any]:
    """영업기회 행의 값(전환 결과 확인용)."""
    admin = env.user(company, "admin")

    def fn(s: Any) -> dict[str, Any]:
        o = s.get(Opportunity, UUID(opportunity_id))
        return {
            "account_id": str(o.account_id),
            "primary_contact_id": str(o.primary_contact_id),
            "owner_user_id": o.owner_user_id,
            "source_lead_id": str(o.source_lead_id),
            "expected_amount": o.expected_amount,
            "status": o.status,
            "name": o.name,
        }

    result: dict[str, Any] = env.run_as(admin.tenant, fn)
    return result


def audit_actions(env: Env, company: str, entity_id: str) -> list[str]:
    admin = env.user(company, "admin")

    def fn(s: Any) -> list[str]:
        q = select(AuditLog.action).where(AuditLog.entity_id == UUID(entity_id))
        return list(s.scalars(q.order_by(AuditLog.occurred_at, AuditLog.id)))

    result: list[str] = env.run_as(admin.tenant, fn)
    return result
