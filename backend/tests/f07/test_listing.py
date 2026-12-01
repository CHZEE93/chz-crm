"""인수 조건 6·7: 목록 봉투, 페이지 크기 상한, 정렬 마지막 기준 id, 화이트리스트 밖 필터·정렬 400,
cursor 목록은 조회 중 새 행이 추가돼도 중복·누락이 없다 (api §4)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from chz_crm.shared.errors import ApiError
from chz_crm.shared.listing import FieldType, ListSpec, PageMode, SortField
from tests.f07.conftest import F07App, Tenant, Tenants, item_body
from tests.f07.sample_app import FEED, ITEM_LIST, Item

ITEMS = "/api/v1/f07/items"
FEED_URL = "/api/v1/f07/feed"
T = datetime(2026, 11, 1, tzinfo=UTC)


def _seed(f07: F07App, tenant: Tenant, **body: Any) -> dict[str, Any]:
    res = f07.client.post(ITEMS, json=item_body(**body), headers=tenant.headers)
    assert res.status_code == 201, res.text
    return res.json()


def _get(f07: F07App, tenant: Tenant, url: str, params: Any = None) -> Any:
    return f07.client.get(url, params=params, headers=tenant.headers)


# ------------------------------------------------------------------ offset (인수 조건 6)


def test_offset_envelope_and_tenant_count(f07: F07App, tenants: Tenants) -> None:
    for i in range(3):
        _seed(f07, tenants.a, name=f"a{i}")
    _seed(f07, tenants.b, name="b0")  # 다른 기업 행은 total에도 들어가지 않는다

    res = _get(f07, tenants.a, ITEMS, {"page": 1, "pageSize": 2})
    assert res.status_code == 200
    body = res.json()
    assert set(body) == {"items", "page", "pageSize", "total"}
    assert body["page"] == 1 and body["pageSize"] == 2 and body["total"] == 3
    assert [i["name"] for i in body["items"]] == ["a0", "a1"]
    assert all("version" in i for i in body["items"])

    page2 = _get(f07, tenants.a, ITEMS, {"page": 2, "pageSize": 2}).json()
    assert [i["name"] for i in page2["items"]] == ["a2"]
    beyond = _get(f07, tenants.a, ITEMS, {"page": 9}).json()
    assert beyond["items"] == [] and beyond["total"] == 3


@pytest.mark.parametrize(("param", "value"), [("pageSize", "201"), ("pageSize", "1000")])
def test_page_size_over_200_is_400(f07: F07App, tenants: Tenants, param: str, value: str) -> None:
    res = _get(f07, tenants.a, ITEMS, {param: value})
    assert res.status_code == 400
    assert res.json()["code"] == "PAGE_SIZE_EXCEEDED"
    assert res.json()["errors"][0]["field"] == "pageSize"


def test_page_size_200_is_allowed(f07: F07App, tenants: Tenants) -> None:
    assert _get(f07, tenants.a, ITEMS, {"pageSize": "200"}).status_code == 200
    assert _get(f07, tenants.a, FEED_URL, {"limit": "201"}).json()["code"] == "PAGE_SIZE_EXCEEDED"


@pytest.mark.parametrize(
    "params", [{"page": "0"}, {"pageSize": "0"}, {"page": "x"}, {"page": "-1"}]
)
def test_bad_pagination_is_400(f07: F07App, tenants: Tenants, params: dict[str, str]) -> None:
    res = _get(f07, tenants.a, ITEMS, params)
    assert res.status_code == 400 and res.json()["code"] == "BAD_REQUEST"
    assert res.json()["errors"][0]["code"] == "INVALID_PAGINATION"


def test_sort_always_ends_with_id(f07: F07App, tenants: Tenants) -> None:
    ids = [_seed(f07, tenants.a, name="같은 이름")["id"] for _ in range(4)]
    asc = [i["id"] for i in _get(f07, tenants.a, ITEMS, {"sort": "name"}).json()["items"]]
    desc = [i["id"] for i in _get(f07, tenants.a, ITEMS, {"sort": "-name"}).json()["items"]]
    assert asc == sorted(ids) and desc == sorted(ids)  # 동률이면 id ASC

    query = ITEM_LIST.parse([("sort", "-quantity,name")])
    assert [(k.name, k.descending) for k in query.sort] == [
        ("quantity", True),
        ("name", False),
        ("id", False),
    ]
    explicit = ITEM_LIST.parse([("sort", "name,-id")])
    assert [(k.name, k.descending) for k in explicit.sort] == [("name", False), ("id", True)]


@pytest.mark.parametrize("sort", ["secret", "name,name", "-unknown", "id,name", ""])
def test_sort_outside_whitelist_is_400(f07: F07App, tenants: Tenants, sort: str) -> None:
    res = _get(f07, tenants.a, ITEMS, {"sort": sort})
    if sort == "":
        assert res.status_code == 200  # 빈 값 = 기본 정렬
        return
    assert res.status_code == 400
    assert res.json()["code"] == "INVALID_SORT"
    assert res.json()["errors"][0]["code"] == "SORT_NOT_ALLOWED"


@pytest.mark.parametrize(
    "params",
    [
        {"secret": "1"},  # 선언 밖 필드
        {"name[gt]": "a"},  # 허용되지 않은 연산자
        {"name[like]": "a"},  # 없는 연산자
        {"cf.region": "SEOUL"},  # 사용자 정의 필드(P2)
        {"cf[region]": "SEOUL"},
        {"createdBy": "x"},  # 공통 컬럼도 선언해야 허용
        {"status": "UNKNOWN"},  # 열거 밖 값
        {"quantity[gte]": "1.23456"},  # 자릿수 초과
        {"quantity[gte]": "1e3"},
        {"occurredAt[lt]": "2026-11-01T00:00:00"},  # 시간대 없음
        {"id": "not-a-uuid"},
        {"unitPrice[isNull]": "yes"},
        {"quantity[isNull]": "true"},  # NOT NULL 컬럼은 isNull 없음
    ],
)
def test_filter_outside_whitelist_is_400(
    f07: F07App, tenants: Tenants, params: dict[str, str]
) -> None:
    res = _get(f07, tenants.a, ITEMS, params)
    assert res.status_code == 400, res.text
    assert res.json()["code"] == "INVALID_FILTER"
    assert res.json()["errors"][0]["field"] == next(iter(params))


def test_repeated_operator_key_is_400(f07: F07App, tenants: Tenants) -> None:
    res = _get(f07, tenants.a, ITEMS, [("quantity[gte]", "1"), ("quantity[gte]", "2")])
    assert res.status_code == 400
    assert res.json()["errors"][0]["code"] == "DUPLICATE_PARAMETER"


def test_filters(f07: F07App, tenants: Tenants) -> None:
    a = _seed(
        f07,
        tenants.a,
        name="알파 50%",
        quantity="1",
        unitPrice=None,
        occurredAt="2026-11-01T00:00:00Z",
    )
    b = _seed(f07, tenants.a, name="베타", quantity="2.5", occurredAt="2026-11-10T00:00:00Z")
    c = _seed(
        f07,
        tenants.a,
        name="감마",
        quantity="10",
        discountRate="5.5",
        occurredAt="2026-11-01T00:00:00Z",
    )

    def names(params: Any) -> list[str]:
        res = _get(f07, tenants.a, ITEMS, params)
        assert res.status_code == 200, res.text
        return sorted(i["id"] for i in res.json()["items"])

    assert names({"quantity[gte]": "2.5"}) == sorted([b["id"], c["id"]])
    assert names({"quantity[lt]": "2.5"}) == [a["id"]]
    assert names({"quantity[ne]": "2.5"}) == sorted([a["id"], c["id"]])
    assert names({"name[contains]": "50%"}) == [a["id"]]  # % 는 글자 그대로
    assert names({"name[contains]": "_"}) == []
    assert names({"unitPrice[isNull]": "true"}) == [a["id"]]
    assert names({"unitPrice[isNull]": "false"}) == sorted([b["id"], c["id"]])
    assert names({"discountRate": "5.5"}) == [c["id"]]
    assert names({"occurredAt[gte]": "2026-11-05T00:00:00Z"}) == [b["id"]]
    assert names([("id", a["id"]), ("id", c["id"])]) == sorted([a["id"], c["id"]])  # 반복 = IN
    assert names({"id[in]": f"{a['id']},{b['id']}"}) == sorted([a["id"], b["id"]])
    assert names([("status", "OPEN"), ("status", "CLOSED")]) == sorted([a["id"], b["id"], c["id"]])
    assert names({"status": "CLOSED"}) == []
    assert names({"q": "베"}) == [b["id"]]
    assert names({"scope": "mine"}) == sorted([a["id"], b["id"], c["id"]])  # 넘김 파라미터


# ------------------------------------------------------------------ cursor (인수 조건 7)


def test_cursor_pages_have_no_duplicates_or_gaps_while_rows_are_added(
    f07: F07App, tenants: Tenants
) -> None:
    # 같은 시각(동률)을 섞는다 → id가 동률을 가른다
    times = [T + timedelta(hours=h) for h in (5, 4, 4, 4, 3, 2, 2, 1)]
    original = [
        _seed(f07, tenants.a, name=f"o{i}", occurredAt=t.isoformat())["id"]
        for i, t in enumerate(times)
    ]
    _seed(f07, tenants.b, name="other", occurredAt=T.isoformat())  # 다른 기업

    seen: list[str] = []
    res = _get(f07, tenants.a, FEED_URL, {"limit": 3}).json()
    assert set(res) == {"items", "nextCursor"}
    seen += [i["id"] for i in res["items"]]
    boundary = res["items"][-1]

    # 조회 도중 행 추가: 이미 지난 범위(더 최근), 경계와 같은 시각(id가 더 큼 → 뒤쪽), 아직 안 본 범위
    newer = _seed(f07, tenants.a, name="newer", occurredAt=(T + timedelta(hours=9)).isoformat())[
        "id"
    ]
    tie = _seed(f07, tenants.a, name="tie", occurredAt=boundary["occurredAt"])["id"]
    older = _seed(f07, tenants.a, name="older", occurredAt=(T + timedelta(minutes=30)).isoformat())[
        "id"
    ]

    cursor = res["nextCursor"]
    pages = 1
    while cursor:
        page = _get(f07, tenants.a, FEED_URL, {"limit": 3, "cursor": cursor})
        assert page.status_code == 200, page.text
        body = page.json()
        seen += [i["id"] for i in body["items"]]
        cursor = body["nextCursor"]
        pages += 1
        assert pages < 10

    assert len(seen) == len(set(seen))  # 중복 없음
    assert set(original) <= set(seen)  # 원래 행 누락 없음
    assert tie in seen and older in seen  # 아직 지나지 않은 범위에 추가된 행은 보인다
    assert newer not in seen  # 이미 지난 범위(앞쪽)에 추가된 행은 다음 페이지에 끼어들지 않는다
    # 순서: occurredAt DESC, id ASC
    rows = {i: n for i, n in zip(original, times, strict=True)}
    ordered = [i for i in seen if i in rows]
    assert ordered == sorted(original, key=lambda i: (-rows[i].timestamp(), i))


def test_cursor_last_page_has_null_next_cursor(f07: F07App, tenants: Tenants) -> None:
    _seed(f07, tenants.a)
    body = _get(f07, tenants.a, FEED_URL, {"limit": 5}).json()
    assert len(body["items"]) == 1 and body["nextCursor"] is None


@pytest.mark.parametrize("cursor", ["garbage", "e30", "eyJ2IjoxfQ"])
def test_invalid_cursor_is_400(f07: F07App, tenants: Tenants, cursor: str) -> None:
    res = _get(f07, tenants.a, FEED_URL, {"cursor": cursor})
    assert res.status_code == 400
    assert res.json()["errors"][0]["code"] == "INVALID_CURSOR"


def test_cursor_bound_to_sort(f07: F07App, tenants: Tenants) -> None:
    for _ in range(3):
        _seed(f07, tenants.a)
    cursor = _get(f07, tenants.a, FEED_URL, {"limit": 1}).json()["nextCursor"]
    res = _get(f07, tenants.a, FEED_URL, {"limit": 1, "cursor": cursor, "sort": "occurredAt"})
    assert res.status_code == 400 and res.json()["errors"][0]["code"] == "INVALID_CURSOR"


def test_spec_declaration_checks() -> None:
    with pytest.raises(ValueError, match="NOT NULL"):
        ListSpec(
            id_column=Item.id,
            sorts={"price": SortField(Item.unit_price, FieldType.DECIMAL, nullable=True)},
            mode=PageMode.CURSOR,
        )
    with pytest.raises(ValueError, match="예약"):
        ListSpec(id_column=Item.id, sorts={"page": SortField(Item.name, FieldType.STRING)})
    with pytest.raises(ApiError):
        FEED.parse([("page", "1")])  # cursor 목록에 offset 파라미터 → 400
