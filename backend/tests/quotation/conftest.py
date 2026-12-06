"""V6 견적(C-08) 테스트 공용: 고객 테스트와 같은 세계(2개 기업 × 역할별 실제 로그인), 기업은 따로 만든다.

시계는 T0(2026-11-30 00:00 UTC = 기업 시간대 Asia/Seoul 09:00)에 고정. 상품은 운영 관리자(catalog.manage)가 만든다.
"""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from httpx import Response
from sqlalchemy import select, text
from sqlalchemy.engine import URL

from chz_crm.modules.quotation.infrastructure.models import Quotation, QuotationRevision
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context
from tests.customer.conftest import Env, User, build_env, create_account, if_match, unique_name

__all__ = [
    "Env",
    "User",
    "create_account",
    "if_match",
    "unique_name",
]

QUOTES = "/api/v1/quotations"
OPPS = "/api/v1/opportunities"
PRODUCTS = "/api/v1/products"
VALID_UNTIL = "2026-12-31"


@pytest.fixture(scope="module")
def env(test_db_url: URL) -> Iterator[Env]:
    e = build_env(test_db_url)
    try:
        yield e
    finally:
        e.database.dispose()
        e.owner_engine.dispose()


def put(user: User, path: str, json: Any = None, headers: dict[str, str] | None = None) -> Response:
    return user.client.put(path, json=json, headers={"X-CSRF-Token": user.csrf, **(headers or {})})


def uom_id(user: User) -> str:
    res = user.get("/api/v1/lookups/units-of-measure")
    assert res.status_code == 200, res.text
    return str(res.json()["items"][0]["id"])


def create_product(
    env: Env, company: str, *, base_price: str = "1001", **fields: Any
) -> dict[str, Any]:
    admin = env.user(company, "admin")
    body = {
        "code": f"P-{new_id().hex[-10:]}",
        "name": unique_name("가상 상품"),
        "type": "GOODS",
        "uomId": uom_id(admin),
        "basePrice": base_price,
        **fields,
    }
    res = admin.post(PRODUCTS, json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def deactivate_product(env: Env, company: str, product: dict[str, Any]) -> None:
    admin = env.user(company, "admin")
    current = admin.get(f"{PRODUCTS}/{product['id']}").json()
    res = admin.post(
        f"{PRODUCTS}/{product['id']}/actions/deactivate", headers=if_match(current["version"])
    )
    assert res.status_code == 200, res.text


def create_opportunity(user: User, account_id: str | None = None, **fields: Any) -> dict[str, Any]:
    account = account_id or create_account(user)["id"]
    body = {"accountId": account, "name": unique_name("가상 기회"), **fields}
    res = user.post(OPPS, json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def line(
    product: dict[str, Any], quantity: str = "1.25", unit_price: str = "1001", **extra: Any
) -> dict[str, Any]:
    return {"productId": product["id"], "quantity": quantity, "unitPrice": unit_price, **extra}


def create_quotation(
    user: User,
    opportunity: dict[str, Any],
    lines: list[dict[str, Any]] | None = None,
    **fields: Any,
) -> dict[str, Any]:
    body = {"opportunityId": opportunity["id"], "validUntil": VALID_UNTIL, **fields}
    if lines is not None:
        body["lines"] = lines
    res = user.post(QUOTES, json=body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


def revision_path(quote: dict[str, Any], revision_no: int = 1) -> str:
    return f"{QUOTES}/{quote['id']}/revisions/{revision_no}"


def save_lines(
    user: User, quote: dict[str, Any], lines: list[Any], version: int, revision_no: int = 1
) -> Response:
    return put(
        user, f"{revision_path(quote, revision_no)}/lines", {"lines": lines}, if_match(version)
    )


def set_revision_status(
    env: Env, user: User, quotation_id: str, revision_no: int, status: str
) -> None:
    """다음 단위(C-09)의 전이 대신 저장 상태를 직접 바꾼다(계보 파생 값 latest_status도 함께)."""

    def fn(s: Any) -> None:
        rev = s.scalars(
            select(QuotationRevision).where(
                QuotationRevision.quotation_id == UUID(quotation_id),
                QuotationRevision.revision_no == revision_no,
            )
        ).one()
        rev.status = status
        q = s.get(Quotation, UUID(quotation_id))
        if q.latest_revision_no == revision_no:
            q.latest_status = status

    env.run_as(user.tenant, fn)


def raw(env: Env, user: User, sql: str, params: dict[str, Any] | None = None) -> Any:
    """crm_owner + 그 기업 컨텍스트로 직접 SQL(테스트 준비·관찰 전용)."""
    with env.owner_engine.begin() as conn:
        set_db_company_context(conn, user.company_id)
        result = conn.execute(text(sql), params or {})
        return result.all() if result.returns_rows else []


def quote_sequence(env: Env, user: User) -> int:
    rows = raw(
        env,
        user,
        "SELECT next_value FROM number_sequence WHERE doc_type = 'QUOTATION' ORDER BY year DESC",
    )
    return int(rows[0][0]) if rows else 1


def dec(value: str) -> Decimal:
    return Decimal(value)
