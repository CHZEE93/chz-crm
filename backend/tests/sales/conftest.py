"""V3 영업기회 테스트 공용: 고객 테스트와 같은 세계(2개 기업 × 역할별 실제 로그인), 기업은 따로 만든다."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select
from sqlalchemy.engine import URL

from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from tests.customer.conftest import Env, User, build_env, create_account, if_match, unique_name

__all__ = [
    "Env",
    "User",
    "code_id",
    "create_account",
    "create_opportunity",
    "if_match",
    "stage_ids",
    "unique_name",
]

OPPS = "/api/v1/opportunities"


@pytest.fixture(scope="module")
def env(test_db_url: URL) -> Iterator[Env]:
    e = build_env(test_db_url)
    try:
        yield e
    finally:
        e.database.dispose()
        e.owner_engine.dispose()


def stage_ids(user: User) -> dict[str, str]:
    """단계 키 → id (`GET /pipeline-stages`)."""
    res = user.get("/api/v1/pipeline-stages")
    assert res.status_code == 200, res.text
    return {s["stageKey"]: s["id"] for s in res.json()["items"]}


def code_id(env: Env, user: User, code_set: str, code: str) -> str:
    def fn(s: Any) -> UUID:
        return s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == code_set, CodeValue.code == code)
        )

    return str(env.run_as(user.tenant, fn))


def create_opportunity(user: User, account_id: str, **fields: Any) -> dict[str, Any]:
    body = {"accountId": account_id, "name": unique_name("가상 기회"), **fields}
    res = user.post(OPPS, json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def act(user: User, opp: dict[str, Any], verb: str, body: Any = None) -> Any:
    return user.post(
        f"{OPPS}/{opp['id']}/actions/{verb}", json=body, headers=if_match(opp["version"])
    )
