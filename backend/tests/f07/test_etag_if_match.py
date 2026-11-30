"""인수 조건 1: 강한 ETag 발급, If-Match 누락 428, 불일치 412 + 현재 버전, `W/` 형식도 받는다.
`*`·여러 태그·형식 오류는 400 (api §7, D-3, 잠정 결정 2026-11-30)."""

from __future__ import annotations

from typing import Any

import pytest

from chz_crm.shared.concurrency import parse_if_match
from chz_crm.shared.errors import ApiError
from tests.f07.conftest import F07App, Tenants, item_body


def _create(f07: F07App, tenants: Tenants) -> dict[str, Any]:
    res = f07.client.post("/api/v1/f07/items", json=item_body(), headers=tenants.a.headers)
    assert res.status_code == 201, res.text
    return res.json()


def _rename(
    f07: F07App, tenants: Tenants, item_id: str, if_match: str | None, name: str = "새 이름"
):  # type: ignore[no-untyped-def]
    headers = dict(tenants.a.headers)
    if if_match is not None:
        headers["If-Match"] = if_match
    return f07.client.post(
        f"/api/v1/f07/items/{item_id}/actions/rename", json={"name": name}, headers=headers
    )


def test_strong_etag_on_create_and_get(f07: F07App, tenants: Tenants) -> None:
    res = f07.client.post("/api/v1/f07/items", json=item_body(), headers=tenants.a.headers)
    assert res.status_code == 201
    assert res.headers["ETag"] == '"1"'  # 강한 ETag (W/ 없음)
    assert res.json()["version"] == 1
    assert res.headers["Location"] == f"/api/v1/f07/items/{res.json()['id']}"

    got = f07.client.get(f"/api/v1/f07/items/{res.json()['id']}", headers=tenants.a.headers)
    assert got.status_code == 200
    assert got.headers["ETag"] == '"1"' and got.json()["version"] == 1


def test_if_match_missing_is_428(f07: F07App, tenants: Tenants) -> None:
    item = _create(f07, tenants)
    res = _rename(f07, tenants, item["id"], None)
    assert res.status_code == 428
    assert res.headers["content-type"].startswith("application/problem+json")
    assert res.json()["code"] == "PRECONDITION_REQUIRED"


@pytest.mark.parametrize("tag", ['"1"', 'W/"1"', ' "1" '])
def test_if_match_strong_and_weak_both_match(f07: F07App, tenants: Tenants, tag: str) -> None:
    item = _create(f07, tenants)
    res = _rename(f07, tenants, item["id"], tag)
    assert res.status_code == 200, res.text
    assert res.json()["version"] == 2
    assert res.headers["ETag"] == '"2"'  # 응답은 항상 강한 ETag


@pytest.mark.parametrize("tag", ['"1"', 'W/"1"', '"3"'])
def test_if_match_mismatch_is_412_with_current_version(
    f07: F07App, tenants: Tenants, tag: str
) -> None:
    item = _create(f07, tenants)
    assert _rename(f07, tenants, item["id"], '"1"', name="v2").status_code == 200
    res = _rename(f07, tenants, item["id"], tag)
    assert res.status_code == 412
    body = res.json()
    assert body["code"] == "VERSION_CONFLICT"
    assert body["currentVersion"] == 2
    assert body["nextAction"] == "RELOAD"
    assert res.headers["ETag"] == '"2"'


@pytest.mark.parametrize(
    "tag",
    [
        "*",
        '"1", "2"',
        'W/"1", "1"',
        "1",
        '"abc"',
        "W/1",
        '""',
        '"-1"',
        '"1.0"',
        'w/"1"',
        '"99999999999"',
    ],
)
def test_if_match_unsupported_forms_are_400(f07: F07App, tenants: Tenants, tag: str) -> None:
    item = _create(f07, tenants)
    res = _rename(f07, tenants, item["id"], tag)
    assert res.status_code == 400, res.text
    assert res.json()["code"] == "BAD_REQUEST"
    # 아무것도 바뀌지 않았다
    got = f07.client.get(f"/api/v1/f07/items/{item['id']}", headers=tenants.a.headers)
    assert got.json()["version"] == 1


def test_star_detail_asks_for_specific_version() -> None:
    with pytest.raises(ApiError) as exc:
        parse_if_match("*")
    assert exc.value.status == 400
    assert exc.value.detail is not None and "특정 버전" in exc.value.detail


def test_version_conflict_exception_maps_to_412(f07: F07App, tenants: Tenants) -> None:
    """F-02 `ensure_version`의 VersionConflict → 412 + currentVersion."""
    item = _create(f07, tenants)
    res = f07.client.post(
        f"/api/v1/f07/items/{item['id']}/actions/stale", headers=tenants.a.headers
    )
    assert res.status_code == 412
    assert res.json()["code"] == "VERSION_CONFLICT"
    assert res.json()["currentVersion"] == 1


def test_list_items_carry_version(f07: F07App, tenants: Tenants) -> None:
    item = _create(f07, tenants)
    _rename(f07, tenants, item["id"], '"1"')
    res = f07.client.get("/api/v1/f07/items", headers=tenants.a.headers)
    assert res.status_code == 200
    assert [i["version"] for i in res.json()["items"]] == [2]
