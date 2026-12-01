"""인수 조건 3: 모든 오류 응답이 problem+json이고 code·traceId·errors[]·nextAction·related[]를 가진다.
500 응답에 내부 예외·스택이 없다."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from chz_crm.shared.errors import ApiError, RelatedRef

REQUIRED_FIELDS = {
    "type",
    "title",
    "status",
    "code",
    "detail",
    "traceId",
    "errors",
    "nextAction",
    "related",
}
SECRET = "secret-internal-detail-7f3a"


class Line(BaseModel):
    quantity: int


class Payload(BaseModel):
    lines: list[Line]
    expectedCloseDate: str


@pytest.fixture
def err_client(app: FastAPI) -> Iterator[TestClient]:
    @app.post("/test/validate")
    def validate(payload: Payload) -> dict[str, str]:
        return {"ok": "yes"}

    @app.get("/test/conflict")
    def conflict() -> None:
        raise ApiError(
            409,
            "ACCOUNT_HAS_OPEN_WORK",
            "Conflict",
            detail="열린 거래가 있습니다.",
            next_action="RESOLVE_OPEN_WORK",
            related=[
                RelatedRef(
                    type="quotation",
                    id="0193f1a2-0000-7000-8000-000000000001",
                    label="Q-2026-000123 v2",
                )
            ],
        )

    @app.get("/test/boom")
    def boom() -> None:
        raise RuntimeError(SECRET)

    @app.get("/test/boom-async")
    async def boom_async() -> None:
        raise KeyError(SECRET)

    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


def assert_problem(res, status: int, code: str) -> dict:  # type: ignore[no-untyped-def]
    assert res.status_code == status
    assert res.headers["content-type"].startswith("application/problem+json")
    body = res.json()
    assert set(body) == REQUIRED_FIELDS
    assert body["status"] == status
    assert body["code"] == code
    assert body["type"].startswith("https://chz-crm.invalid/problems/")
    assert isinstance(body["errors"], list)
    assert isinstance(body["related"], list)
    assert body["traceId"] and body["traceId"] == res.headers["X-Trace-Id"]
    return body


def test_404_unknown_route(err_client: TestClient) -> None:
    body = assert_problem(err_client.get("/api/v1/nope"), 404, "NOT_FOUND")
    assert body["errors"] == [] and body["related"] == [] and body["nextAction"] is None


def test_405_method_not_allowed(err_client: TestClient) -> None:
    res = err_client.delete("/api/v1/health")
    assert_problem(res, 405, "METHOD_NOT_ALLOWED")
    assert "GET" in res.headers["allow"]


def test_422_validation_errors_with_field_paths(err_client: TestClient) -> None:
    res = err_client.post("/test/validate", json={"lines": [{"quantity": "abc"}]})
    body = assert_problem(res, 422, "VALIDATION_ERROR")
    assert body["nextAction"] == "FIX_FIELDS"
    fields = {e["field"]: e["code"] for e in body["errors"]}
    assert (
        fields["lines[0].quantity"] == "INVALID_FORMAT"
    )  # F-07 업무 코드 매핑(F-01 임시 INT_PARSING)
    assert fields["expectedCloseDate"] == "REQUIRED"
    for e in body["errors"]:
        assert set(e) == {"field", "code", "message"}


def test_400_malformed_json(err_client: TestClient) -> None:
    """F-07: 본문이 JSON이 아니면 400 형식 오류(api §3·§6.1). F-01은 422였다."""
    res = err_client.post(
        "/test/validate", content=b"{not json", headers={"content-type": "application/json"}
    )
    body = assert_problem(res, 400, "BAD_REQUEST")
    assert body["errors"][0]["code"] == "MALFORMED_JSON"


def test_api_error_with_next_action_and_related(err_client: TestClient) -> None:
    body = assert_problem(err_client.get("/test/conflict"), 409, "ACCOUNT_HAS_OPEN_WORK")
    assert body["nextAction"] == "RESOLVE_OPEN_WORK"
    assert body["related"] == [
        {
            "type": "quotation",
            "id": "0193f1a2-0000-7000-8000-000000000001",
            "label": "Q-2026-000123 v2",
        }
    ]
    assert body["type"] == "https://chz-crm.invalid/problems/account-has-open-work"


@pytest.mark.parametrize("path", ["/test/boom", "/test/boom-async"])
def test_500_hides_internal_details(err_client: TestClient, path: str) -> None:
    res = err_client.get(path)
    body = assert_problem(res, 500, "INTERNAL_ERROR")
    for leaked in (SECRET, "Traceback", "RuntimeError", "KeyError", 'File "'):
        assert leaked not in res.text
    assert body["errors"] == [] and body["related"] == []
