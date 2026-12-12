"""교차 권한 공통 스위트 (F-05 인수 조건 3·4·5·6, ADR-013 "모든 엔드포인트 교차 호출 + 본문 필드 검사").

2개 기업 × 역할별 사용자(실제 로그인) × 등록된 모든 엔드포인트(`tests/rbac/endpoints.py`).
기대값은 권한표(`iam.ROLE_GRANTS`)와 레코드 소유·상태에서 독립적으로 계산한다(`world.expected_level`).
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from httpx import Response

from chz_crm.main import AUTHENTICATED_ROUTES, public_routes
from chz_crm.modules.iam import public as iam
from chz_crm.shared.model import new_id
from tests.rbac.conftest import login_client
from tests.rbac.endpoints import AUTHENTICATED, ENDPOINTS, PUBLIC, Endpoint, Kind
from tests.rbac.world import COMPANY_KEYS, MEMBER_ROLES, Member, Record, World, expected_level

MEMBER_IDS = [f"{c}.{k}" for c in COMPANY_KEYS for k, _ in MEMBER_ROLES]


def _id(e: Endpoint) -> str:
    return f"{e.method} {e.path} [{e.kind}]"


def _member(world: World, label: str) -> Member:
    company_key, key = label.split(".")
    return world.member(company_key, key)


def call(
    world: World,
    endpoint: Endpoint,
    member: Member | None,
    record: Record | None = None,
    *,
    target_id: UUID | None = None,
    client: TestClient | None = None,
    csrf: str | None = None,
) -> Response:
    spec = (
        endpoint.build(world, member, record)
        if member is not None
        else endpoint.build(world, world.members[0], record)
    )
    path = endpoint.path
    if endpoint.path_fill is not None:
        path = path.replace(path[path.index("{") : path.index("}") + 1], endpoint.path_fill)
    elif endpoint.path_for is not None:
        path = endpoint.path_for(target_id or (record.id if record is not None else new_id()))
    elif endpoint.targets_record:
        rid = target_id or (record.id if record is not None else new_id())
        path = path.replace(path[path.index("{") : path.index("}") + 1], str(rid), 1)
    for name, value in endpoint.fills.items():
        path = path.replace(f"{{{name}}}", value)
    headers = dict(spec.headers)
    if member is not None:
        headers["X-CSRF-Token"] = csrf or member.csrf
    c = client or (member.client if member is not None else world.anonymous())
    return c.request(endpoint.method, path, params=spec.params, json=spec.json, headers=headers)


def _without_trace(body: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in body.items() if k != "traceId"}


PERMISSION_ENDPOINTS = [e for e in ENDPOINTS if e.access not in (PUBLIC, AUTHENTICATED)]
RECORD_ENDPOINTS = [e for e in PERMISSION_ENDPOINTS if e.targets_record]
READ_ENDPOINTS = [
    e
    for e in PERMISSION_ENDPOINTS
    if e.kind in (Kind.LIST, Kind.SEARCH, Kind.AGGREGATE, Kind.DETAIL)
]


# ---------------------------------------------------------------- 등록 누락 (조건 5·6)


def test_every_route_is_declared_and_registered_in_the_suite(world: World) -> None:
    """앱의 모든 라우트는 권한 선언 또는 공개·인증만 명시 목록이 있고(조건 5), 이 스위트에 등록돼 있다(조건 6)."""
    declared = iam.route_access(
        world.app, public=public_routes(True), authenticated=AUTHENTICATED_ROUTES
    )
    registered: dict[tuple[str, str], set[str]] = {}
    for e in ENDPOINTS:
        registered.setdefault(e.key, set()).add(e.access)
    missing = sorted({(d.method, d.path) for d in declared} - set(registered))
    assert not missing, f"교차 스위트(tests/rbac/endpoints.py)에 등록되지 않은 라우트: {missing}"
    stale = sorted(set(registered) - {(d.method, d.path) for d in declared})
    assert not stale, f"등록부에 있지만 앱에 없는 라우트: {stale}"
    for d in declared:
        expected = (
            {PUBLIC}
            if d.kind == "PUBLIC"
            else {AUTHENTICATED}
            if d.kind == "AUTHENTICATED"
            else set(d.permissions)
        )
        assert registered[(d.method, d.path)] == expected, (d, registered[(d.method, d.path)])


# ---------------------------------------------------------------- 인증 (공개는 명시 목록만)


@pytest.mark.parametrize("endpoint", ENDPOINTS, ids=_id)
def test_anonymous(world: World, endpoint: Endpoint) -> None:
    res = call(world, endpoint, None)
    if endpoint.access == PUBLIC:
        assert res.status_code == endpoint.ok, res.text
    else:
        assert res.status_code == 401, res.text
        assert res.json()["code"] == "UNAUTHENTICATED"


@pytest.mark.parametrize("label", MEMBER_IDS)
@pytest.mark.parametrize("endpoint", [e for e in ENDPOINTS if e.access == AUTHENTICATED], ids=_id)
def test_authenticated_only_routes_open_to_every_role(
    world: World, endpoint: Endpoint, label: str
) -> None:
    member = _member(world, label)
    if endpoint.ends_session:
        client, csrf = login_client(world.app, member.email)
        res = call(world, endpoint, member, client=client, csrf=csrf)
    else:
        res = call(world, endpoint, member)
    assert res.status_code == endpoint.ok, res.text


# ---------------------------------------------------------------- 403: 행위 권한 없음 (조건 3)


@pytest.mark.parametrize("label", MEMBER_IDS)
@pytest.mark.parametrize("endpoint", PERMISSION_ENDPOINTS, ids=_id)
def test_role_without_permission_gets_403(world: World, endpoint: Endpoint, label: str) -> None:
    member = _member(world, label)
    # 대상은 자기 기업 자기 소유(있으면) — 권한이 없으면 대상과 무관하게 403
    record = next(
        (
            r
            for r in world.records
            if r.company_id == member.company_id and r.owner_user_id == member.user_id
        ),
        None,
    )
    res = call(world, endpoint, member, record)
    if member.has(endpoint.access):
        assert res.status_code != 403, res.text
    else:
        assert res.status_code == 403, res.text
        body = res.json()
        assert body["code"] == "FORBIDDEN" and body["related"] == [] and body["errors"] == []


# ---------------------------------------------------------------- 404: 없음·다른 기업·범위 밖은 같은 본문 (조건 3)


@pytest.mark.parametrize("label", MEMBER_IDS)
@pytest.mark.parametrize("endpoint", RECORD_ENDPOINTS, ids=_id)
def test_missing_other_company_and_out_of_scope_records_share_one_404(
    world: World, endpoint: Endpoint, label: str
) -> None:
    member = _member(world, label)
    if not member.has(endpoint.access):
        pytest.skip("권한 없는 역할은 403 (위 테스트)")
    resource = endpoint.resource
    assert resource is not None
    missing = call(world, endpoint, member, target_id=new_id())
    assert missing.status_code == 404, missing.text
    reference = _without_trace(missing.json())
    assert reference["code"] == "NOT_FOUND"

    hidden = [
        r
        for r in world.records_of(resource.name)
        if expected_level(member, endpoint.access, r, summary_eligible=resource.summary_eligible)
        is iam.AccessLevel.NONE
    ]
    other_company = [r for r in hidden if r.company_id != member.company_id]
    assert other_company, "다른 기업 레코드가 항상 있어야 한다"
    for record in hidden:
        res = call(world, endpoint, member, record)
        assert res.status_code == 404, (record, res.text)
        assert _without_trace(res.json()) == reference, record
        assert res.headers.get("ETag") is None


@pytest.mark.parametrize("label", MEMBER_IDS)
@pytest.mark.parametrize(
    "endpoint", [e for e in PERMISSION_ENDPOINTS if e.kind in (Kind.COMMAND, Kind.CREATE)], ids=_id
)
def test_in_scope_commands_succeed(world: World, endpoint: Endpoint, label: str) -> None:
    """범위 안 대상이면 막지 않는다(과잉 차단 없음). 바꾸는 호출이라 매번 새 레코드를 쓴다."""
    member = _member(world, label)
    if not member.has(endpoint.access):
        pytest.skip("권한 없음")
    resource = endpoint.resource
    assert resource is not None
    record = None
    if endpoint.targets_record:
        record = world.make(
            resource.name, member.company_id, member.user_id, endpoint.record_status
        )
        assert (
            expected_level(
                member, endpoint.access, record, summary_eligible=resource.summary_eligible
            )
            is iam.AccessLevel.FULL
        )
    res = call(world, endpoint, member, record)
    assert res.status_code == endpoint.ok, res.text


# ------------------------------------------------ 목록·검색·집계·단건 = 기대값, 요약 본문 검사 (조건 2·4)


def _expected(world: World, member: Member, endpoint: Endpoint) -> dict[UUID, iam.AccessLevel]:
    resource = endpoint.resource
    assert resource is not None
    result = {}
    for record in world.records_of(resource.name):
        level = expected_level(
            member, resource.read_permission, record, summary_eligible=resource.summary_eligible
        )
        if level is not iam.AccessLevel.NONE:
            result[record.id] = level
    return result


def _check_item(endpoint: Endpoint, item: dict[str, Any], level: str) -> None:
    resource = endpoint.resource
    assert resource is not None
    if level == iam.AccessLevel.SUMMARY:
        extra = set(item) - resource.summary_fields
        assert not extra, f"SUMMARY 응답에 허용 밖 필드: {sorted(extra)}"
        assert "요약에 나가면 안 되는" not in repr(item)


@pytest.mark.parametrize("label", MEMBER_IDS)
@pytest.mark.parametrize("endpoint", READ_ENDPOINTS, ids=_id)
def test_visible_rows_and_levels_match_role_table(
    world: World, endpoint: Endpoint, label: str
) -> None:
    member = _member(world, label)
    if not member.has(endpoint.access):
        pytest.skip("권한 없음")
    resource = endpoint.resource
    assert resource is not None
    expected = _expected(world, member, endpoint)
    known = {r.id for r in world.records_of(resource.name)}

    if endpoint.kind is Kind.DETAIL:
        for record in world.records_of(resource.name):
            res = call(world, endpoint, member, record)
            want = expected.get(record.id)
            if want is None:
                assert res.status_code == 404, (record, res.text)
                continue
            assert res.status_code == 200, (record, res.text)
            item = res.json()
            assert resource.level_of(item) == want
            _check_item(endpoint, item, want)
            assert (res.headers.get("ETag") is not None) == (want is iam.AccessLevel.FULL)
        return

    res = call(world, endpoint, member)
    assert res.status_code == 200, res.text
    body = res.json()
    if endpoint.kind is Kind.AGGREGATE:
        # 집계 = 같은 스코프 함수: 같은 순간의 전체 목록과 접근 수준별 건수가 같다
        listed = member.client.get(resource.list_path, params={"pageSize": "200"}).json()
        items = resource.items(listed)
        levels = [resource.level_of(i) for i in items]
        assert resource.counts(body) == (levels.count("FULL"), levels.count("SUMMARY"))
        assert listed["total"] == len(items)
        return

    items = resource.items(body)
    # cursor 목록(활동 타임라인)에는 total이 없다 — 있으면 한 페이지에 들어가야 한다
    assert body.get("total", len(items)) == len(items), "공용 세계는 한 페이지에 들어간다"
    got = {UUID(i["id"]): resource.level_of(i) for i in items if UUID(i["id"]) in known}
    assert got == {k: v.value for k, v in expected.items()}
    other = {UUID(i["id"]) for i in items} - known
    # 공용 레코드가 아닌 항목(바꾸는 테스트가 만든 레코드)도 모두 자기 기업 것이어야 한다 — 다른 기업 id는 없다
    assert not (other & {r.id for r in world.records if r.company_id != member.company_id})
    for item in items:
        _check_item(endpoint, item, resource.level_of(item))
