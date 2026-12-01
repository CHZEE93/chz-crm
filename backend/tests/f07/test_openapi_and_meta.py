"""OpenAPI 보강(필터·정렬·페이지 파라미터, If-Match·Idempotency-Key 헤더, 오류 스키마),
보류 FK 목록, 직접 SQL 허용 목록."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from sqlalchemy import Engine, inspect

from chz_crm.devtools import raw_sql_check as rc
from chz_crm.devtools.schema_conventions import DEFERRED_FOREIGN_KEYS
from tests.f07.conftest import F07App


def _schema(f07: F07App) -> dict[str, Any]:
    res = f07.client.get("/openapi.json")
    assert res.status_code == 200
    return res.json()  # type: ignore[no-any-return]


def _param_names(op: dict[str, Any], where: str) -> set[str]:
    return {p["name"] for p in op.get("parameters", []) if p["in"] == where}


def test_list_parameters_are_documented(f07: F07App) -> None:
    op = _schema(f07)["paths"]["/api/v1/f07/items"]["get"]
    names = _param_names(op, "query")
    assert {"page", "pageSize", "sort", "q", "scope"} <= names
    assert {
        "quantity",
        "quantity[gte]",
        "quantity[in]",
        "name[contains]",
        "unitPrice[isNull]",
    } <= names
    assert "name[gt]" not in names and "quantity[isNull]" not in names
    page_size = next(p for p in op["parameters"] if p["name"] == "pageSize")
    assert page_size["schema"]["maximum"] == 200

    feed = _schema(f07)["paths"]["/api/v1/f07/feed"]["get"]
    assert {"limit", "cursor", "sort", "status"} <= _param_names(feed, "query")
    assert "page" not in _param_names(feed, "query")


def test_common_headers_are_documented(f07: F07App) -> None:
    paths = _schema(f07)["paths"]
    rename = paths["/api/v1/f07/items/{item_id}/actions/rename"]["post"]
    assert {"If-Match", "Idempotency-Key"} <= _param_names(rename, "header")
    create = paths["/api/v1/f07/items"]["post"]
    assert _param_names(create, "header") == {"Idempotency-Key"}


def test_error_responses_use_problem_schema(f07: F07App) -> None:
    schema = _schema(f07)
    components = schema["components"]["schemas"]
    assert "HTTPValidationError" not in components and "ValidationError" not in components
    assert {"Problem", "VersionConflictProblem", "FieldError", "RelatedRef"} <= set(components)

    rename = schema["paths"]["/api/v1/f07/items/{item_id}/actions/rename"]["post"]["responses"]
    assert rename["422"]["content"] == {
        "application/problem+json": {"schema": {"$ref": "#/components/schemas/Problem"}}
    }
    assert rename["412"]["content"]["application/problem+json"]["schema"] == {
        "$ref": "#/components/schemas/VersionConflictProblem"
    }
    assert "428" in rename and "200" in rename
    # 목록 봉투와 Decimal 문자열 스키마
    page = components["Page_ItemOut_"]
    assert set(page["properties"]) == {"items", "page", "pageSize", "total"}
    item = components["ItemOut"]["properties"]
    assert item["quantity"]["type"] == "string"
    assert "version" in components["ItemOut"]["required"]


def test_user_fk_was_added_by_f04(admin_engine: Engine) -> None:
    """보류였던 `user_id → app_user` FK는 F-04(0007)가 부트스트랩 관리자로 걸었다."""
    assert not any(t == "idempotency_record" for t, _ in DEFERRED_FOREIGN_KEYS)
    fks = inspect(admin_engine).get_foreign_keys("idempotency_record")
    assert sorted((tuple(fk["constrained_columns"]), fk["referred_table"]) for fk in fks) == [
        (("company_id",), "company"),
        (("created_by",), "app_user"),
        (("updated_by",), "app_user"),
        (("user_id",), "app_user"),
    ]


def test_lock_timeout_helper_is_the_only_new_raw_sql() -> None:
    assert "shared/lock_timeout.py" in rc.ALLOWED_FILES
    shared = Path(rc.PACKAGE_ROOT) / "shared"
    for name in ("idempotency.py", "command.py", "listing.py", "concurrency.py"):
        assert rc.check_paths([shared / name]) == []
    assert rc.check_paths() == []
