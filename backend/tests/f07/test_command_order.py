"""인수 조건 5와 검사 순서 (rules §7):
인증 → CSRF → 전송 멱등 재생 → 권한 → 데이터 범위 → 업무 멱등 → If-Match → 상태·규칙.

인증·CSRF·권한은 아직 없으므로(F-04·F-05) 대역 가드·단계 함수로 순서를 기록해 증명한다.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import Request

from chz_crm.shared.command import STAGE_ORDER, CommandResult, RequestGuards, Stage
from chz_crm.shared.errors import ApiError
from chz_crm.shared.tenancy import TenantContext
from tests.f07.conftest import AppFactory, F07App, Tenants, count_rows, item_body

ITEMS = "/api/v1/f07/items"


def _guards(log: list[str], *, csrf_ok: bool = True) -> RequestGuards:
    def authenticate(request: Request) -> TenantContext:
        log.append("authenticate")
        tenant = getattr(request.state, "tenant", None)
        if tenant is None:
            raise ApiError(401, "UNAUTHENTICATED", "Unauthenticated")
        return tenant  # type: ignore[no-any-return]

    def csrf(request: Request) -> None:
        log.append("csrf")
        if not csrf_ok:
            raise ApiError(403, "CSRF_FAILED", "Forbidden")

    return RequestGuards(authenticate=authenticate, csrf=csrf)


@pytest.fixture
def ordered(make_f07_app: AppFactory) -> F07App:
    f07 = make_f07_app()
    f07.app.state.request_guards = _guards(f07.hooks.log)
    return f07


def _create(f07: F07App, tenants: Tenants) -> dict[str, Any]:
    res = f07.client.post(ITEMS, json=item_body(), headers=tenants.a.headers)
    assert res.status_code == 201
    return res.json()


def _rename(
    f07: F07App,
    tenants: Tenants,
    item_id: str,
    *,
    if_match: str,
    key: str | None,
    name: str = "새 이름",
):  # type: ignore[no-untyped-def]
    headers = {**tenants.a.headers, "If-Match": if_match}
    if key is not None:
        headers["Idempotency-Key"] = key
    return f07.client.post(
        f"{ITEMS}/{item_id}/actions/rename", json={"name": name}, headers=headers
    )


def test_stage_order_constant_matches_rules() -> None:
    assert [s.value for s in STAGE_ORDER] == [
        "authenticate",
        "csrf",
        "idempotency_replay",
        "authorize",
        "scope",
        "business_idempotency",
        "if_match",
        "execute",
    ]


def test_first_request_runs_every_stage_in_order(ordered: F07App, tenants: Tenants) -> None:
    item = _create(ordered, tenants)
    ordered.hooks.log.clear()
    ordered.hooks.trails.clear()

    res = _rename(ordered, tenants, item["id"], if_match='"1"', key="ord-1")
    assert res.status_code == 200
    assert ordered.hooks.log == [
        "authenticate",
        "csrf",
        "authorize",
        "scope",
        "business_idempotency",
        "if_match",
        "execute",
    ]
    # 실행기가 남긴 전체 단계(전송 멱등 재생 포함)
    assert ordered.hooks.trails == [[s.value for s in STAGE_ORDER]]


def test_retry_with_stale_if_match_and_same_key_replays_first_response(
    ordered: F07App, tenants: Tenants
) -> None:
    """인수 조건 5: 응답 유실 뒤 옛 버전 If-Match + 같은 키 재시도 → 412가 아니라 첫 응답 재생."""
    item = _create(ordered, tenants)
    first = _rename(ordered, tenants, item["id"], if_match='"1"', key="lost-1")
    assert first.status_code == 200 and first.json()["version"] == 2
    ordered.hooks.log.clear()

    retry = _rename(ordered, tenants, item["id"], if_match='"1"', key="lost-1")
    assert retry.status_code == 200, retry.text
    assert retry.json() == first.json()
    assert retry.headers["ETag"] == '"2"'
    # 재생: 범위·업무 멱등·If-Match·실행을 거치지 않고 권한만 다시 본다
    assert ordered.hooks.log == ["authenticate", "csrf", "authorize:replay"]
    assert ordered.hooks.executed == 2  # 생성 1 + 이름 변경 1. 재시도는 실행하지 않았다

    # 대조군: 키 없이 옛 버전으로 보내면 412
    no_key = _rename(ordered, tenants, item["id"], if_match='"1"', key=None)
    assert no_key.status_code == 412 and no_key.json()["currentVersion"] == 2


def test_business_idempotency_precedes_if_match(ordered: F07App, tenants: Tenants) -> None:
    """업무 멱등이 첫 결과를 돌려주면 If-Match(옛 버전)를 보지 않는다."""
    item = _create(ordered, tenants)
    _rename(ordered, tenants, item["id"], if_match='"1"', key=None)
    ordered.hooks.business_result = CommandResult({"id": item["id"], "first": True}, version=2)
    ordered.hooks.log.clear()

    res = _rename(ordered, tenants, item["id"], if_match='"1"', key=None)
    assert res.status_code == 200 and res.json() == {"id": item["id"], "first": True}
    assert "if_match" not in ordered.hooks.log and "execute" not in ordered.hooks.log


def test_csrf_failure_stops_before_idempotency(
    make_f07_app: AppFactory, tenants: Tenants, admin_engine: Any
) -> None:
    f07 = make_f07_app()
    f07.app.state.request_guards = _guards(f07.hooks.log, csrf_ok=False)
    res = f07.client.post(
        ITEMS, json=item_body(), headers={**tenants.a.headers, "Idempotency-Key": "csrf-1"}
    )
    assert res.status_code == 403 and res.json()["code"] == "CSRF_FAILED"
    assert f07.hooks.log == ["authenticate", "csrf"]
    assert count_rows(admin_engine, "idempotency_record", tenants.a.ctx.company_id) == 0


def test_unauthenticated_stops_first(ordered: F07App) -> None:
    res = ordered.client.post(ITEMS, json=item_body(), headers={"Idempotency-Key": "anon"})
    assert res.status_code == 401
    assert ordered.hooks.log == ["authenticate"]


def test_default_guard_requires_tenant(f07: F07App) -> None:
    res = f07.client.post(ITEMS, json=item_body())
    assert res.status_code == 401 and res.json()["code"] == "UNAUTHENTICATED"


def test_permission_denied_before_scope_and_rollback(
    ordered: F07App, tenants: Tenants, admin_engine: Any
) -> None:
    item = _create(ordered, tenants)
    ordered.hooks.deny_users.add(tenants.a.ctx.user_id)
    ordered.hooks.log.clear()
    res = _rename(ordered, tenants, item["id"], if_match='"1"', key="deny-1")
    assert res.status_code == 403
    assert ordered.hooks.log == ["authenticate", "csrf", "authorize"]
    assert (
        count_rows(
            admin_engine, "idempotency_record", tenants.a.ctx.company_id, "idem_key = 'deny-1'"
        )
        == 0
    )


def test_scope_404_before_if_match(ordered: F07App, tenants: Tenants) -> None:
    """다른 기업의 대상은 If-Match 검사 전에 404(존재 노출 없음)."""
    item = _create(ordered, tenants)
    ordered.hooks.log.clear()
    res = ordered.client.post(
        f"{ITEMS}/{item['id']}/actions/rename",
        json={"name": "x"},
        headers={**tenants.b.headers, "If-Match": '"999"'},
    )
    assert res.status_code == 404
    assert "if_match" not in ordered.hooks.log


def test_stage_enter_rejects_out_of_order() -> None:
    from chz_crm.shared.command import CommandContext

    ctx = CommandContext(session=None, tenant=None, now=None, request=None)  # type: ignore[arg-type]
    ctx.enter(Stage.SCOPE)
    with pytest.raises(RuntimeError, match="검사 순서 위반"):
        ctx.enter(Stage.AUTHORIZE)
