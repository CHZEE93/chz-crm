"""V5 카탈로그 (C-06, E1): 상품 CRUD·활성/비활성·검색·정렬·감사·멱등·낙관적 잠금·`public` 조회 함수·권한 시드.

권한·교차 기업 404는 교차 스위트(`tests/rbac/endpoints.py`)가 확인한다. 여기서는 상품 고유 규칙을 본다.
공용 세계(`world`)의 기업 A·B를 쓰되 코드는 테스트마다 새 값을 써서 서로 영향이 없다.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from httpx import Response
from sqlalchemy import Engine, delete, select

from chz_crm.modules.catalog import public as catalog
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.infrastructure.rbac_models import RolePermission
from chz_crm.modules.iam.infrastructure.reference_models import TaxRate, UnitOfMeasure
from chz_crm.provisioning import seed_company
from chz_crm.shared.audit import AuditLog
from chz_crm.shared.errors import ApiError
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context
from tests.conftest import T0
from tests.rbac.world import Member, World

PRODUCTS = "/api/v1/products"


def _admin(world: World, company: str = "A") -> Member:
    return world.member(company, "admin")


def _first_uom(world: World, member: Member) -> UUID:
    return world.run_as(
        member.tenant, lambda s: next(iter(s.scalars(select(UnitOfMeasure).limit(1)))).id
    )


def _default_tax_rate(world: World, member: Member) -> UUID:
    return world.run_as(
        member.tenant, lambda s: s.scalars(select(TaxRate).where(TaxRate.is_default)).one().id
    )


def _body(world: World, member: Member, **over: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "code": f"T-{new_id().hex[-12:]}",
        "name": "가상 상품",
        "type": "GOODS",
        "uomId": str(_first_uom(world, member)),
        "basePrice": "1000",
    }
    body.update(over)
    return body


def _post(member: Member, path: str, body: Any = None, **headers: str) -> Response:
    return member.client.post(path, json=body, headers={"X-CSRF-Token": member.csrf, **headers})


def _create(world: World, member: Member | None = None, **over: Any) -> dict[str, Any]:
    member = member or _admin(world)
    res = _post(member, PRODUCTS, _body(world, member, **over))
    assert res.status_code == 201, res.text
    out: dict[str, Any] = res.json()
    return out


def _patch(
    member: Member, product: dict[str, Any], body: Any, *, version: int | None = None
) -> Response:
    return member.client.patch(
        f"{PRODUCTS}/{product['id']}",
        json=body,
        headers={
            "X-CSRF-Token": member.csrf,
            "If-Match": f'"{version if version is not None else product["version"]}"',
        },
    )


def _action(
    member: Member, product: dict[str, Any], action: str, version: int | None = None
) -> Response:
    return _post(
        member,
        f"{PRODUCTS}/{product['id']}/actions/{action}",
        None,
        **{"If-Match": f'"{version if version is not None else product["version"]}"'},
    )


def _audit_actions(world: World, member: Member, product_id: str) -> list[str]:
    def fn(s: Any) -> list[str]:
        q = select(AuditLog.action).where(AuditLog.entity_id == UUID(product_id))
        return list(s.scalars(q.order_by(AuditLog.occurred_at, AuditLog.id)))

    out: list[str] = world.run_as(member.tenant, fn)
    return out


# ---------------------------------------------------------------- 생성


def test_create_returns_product_with_etag_location_and_audit(world: World) -> None:
    admin = _admin(world)
    tax = _default_tax_rate(world, admin)
    res = _post(
        admin, PRODUCTS, _body(world, admin, basePrice="12345.5", defaultTaxRateId=str(tax))
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert res.headers["ETag"] == '"1"'
    assert res.headers["Location"] == f"{PRODUCTS}/{body['id']}"
    assert body["basePrice"] == "12345.5000"
    assert body["isActive"] is True and body["isSellable"] is True
    assert body["masterSource"] == "CRM" and body["version"] == 1
    assert body["uomCode"] and body["defaultTaxRateCode"] and body["defaultTaxRate"] == "10.00"
    assert _audit_actions(world, admin, body["id"]) == ["product.create"]


def test_code_is_unique_per_company_not_across_companies(world: World) -> None:
    a, b = _admin(world, "A"), _admin(world, "B")
    first = _create(world, a)
    res = _post(a, PRODUCTS, _body(world, a, code=first["code"]))
    assert res.status_code == 422
    body = res.json()
    assert body["code"] == "VALIDATION_ERROR"
    assert body["errors"][0]["field"] == "code" and body["errors"][0]["code"] == "INVALID_VALUE"
    # 같은 코드라도 다른 기업은 허용
    assert _post(b, PRODUCTS, _body(world, b, code=first["code"])).status_code == 201
    # 실패한 요청이 트랜잭션을 망가뜨리지 않았다
    assert _post(a, PRODUCTS, _body(world, a)).status_code == 201


@pytest.mark.parametrize(
    ("over", "field", "code"),
    [
        ({"basePrice": 1000}, "basePrice", "DECIMAL_STRING_REQUIRED"),
        ({"basePrice": "-1"}, "basePrice", None),
        ({"basePrice": "1.23456"}, "basePrice", "DECIMAL_SCALE_EXCEEDED"),
        ({"type": "OTHER"}, "type", None),
        ({"code": ""}, "code", None),
        ({"name": " 앞공백"}, "name", None),
        ({"uomId": str(new_id())}, "uomId", "INVALID_VALUE"),
        ({"defaultTaxRateId": str(new_id())}, "defaultTaxRateId", "INVALID_VALUE"),
        ({"masterSource": "ERP"}, "masterSource", "UNKNOWN_FIELD"),
        ({"isActive": False}, "isActive", "UNKNOWN_FIELD"),
    ],
)
def test_create_validation(
    world: World, over: dict[str, Any], field: str, code: str | None
) -> None:
    admin = _admin(world)
    res = _post(admin, PRODUCTS, _body(world, admin, **over))
    assert res.status_code == 422, res.text
    errors = res.json()["errors"]
    assert errors[0]["field"] == field
    if code is not None:
        assert errors[0]["code"] == code


def test_other_company_uom_is_rejected(world: World) -> None:
    a, b = _admin(world, "A"), _admin(world, "B")
    res = _post(a, PRODUCTS, _body(world, a, uomId=str(_first_uom(world, b))))
    assert res.status_code == 422 and res.json()["errors"][0]["field"] == "uomId"


def test_create_replays_with_same_idempotency_key(world: World) -> None:
    admin = _admin(world)
    body = _body(world, admin)
    key = {"Idempotency-Key": f"v5-{new_id()}"}
    first = _post(admin, PRODUCTS, body, **key)
    again = _post(admin, PRODUCTS, body, **key)
    assert first.status_code == 201 and again.status_code == 201
    assert again.json() == first.json()
    listed = admin.client.get(PRODUCTS, params={"code[eq]": body["code"]}).json()
    assert listed["total"] == 1
    # 같은 키 + 다른 본문 = 재사용 거부
    reused = _post(admin, PRODUCTS, _body(world, admin), **key)
    assert reused.status_code == 422 and reused.json()["code"] == "IDEMPOTENCY_KEY_REUSED"


# ---------------------------------------------------------------- 수정 (If-Match)


def test_patch_updates_changes_version_and_audits(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    res = _patch(admin, product, {"name": "바뀐 이름", "basePrice": "2000", "isSellable": False})
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["name"], body["basePrice"], body["isSellable"]) == (
        "바뀐 이름",
        "2000.0000",
        False,
    )
    assert body["version"] == 2 and res.headers["ETag"] == '"2"'
    assert body["isActive"] is True  # 상태는 PATCH로 바뀌지 않는다
    assert _audit_actions(world, admin, product["id"]) == ["product.create", "product.update"]


def test_patch_without_change_does_not_bump_version_or_audit(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    res = _patch(admin, product, {"name": product["name"]})
    assert res.status_code == 200 and res.json()["version"] == 1
    assert _audit_actions(world, admin, product["id"]) == ["product.create"]


def test_patch_requires_matching_if_match(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    missing = admin.client.patch(
        f"{PRODUCTS}/{product['id']}",
        json={"name": "x"},
        headers={"X-CSRF-Token": admin.csrf},
    )
    assert missing.status_code == 428
    stale = _patch(admin, product, {"name": "x"}, version=99)
    assert stale.status_code == 412 and stale.json()["code"] == "VERSION_CONFLICT"
    assert stale.json()["currentVersion"] == 1


@pytest.mark.parametrize(
    ("body", "code"),
    [
        ({"isActive": False}, "UNKNOWN_FIELD"),
        ({"masterSource": "ERP"}, "UNKNOWN_FIELD"),
        ({"name": None}, "INVALID_VALUE"),
        ({}, "INVALID_VALUE"),
    ],
)
def test_patch_rejects_state_and_empty_bodies(
    world: World, body: dict[str, Any], code: str
) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    res = _patch(admin, product, body)
    assert res.status_code == 422, res.text
    assert res.json()["errors"][0]["code"] == code


def test_patch_to_duplicate_code_is_422(world: World) -> None:
    admin = _admin(world)
    one, two = _create(world, admin), _create(world, admin)
    res = _patch(admin, two, {"code": one["code"]})
    assert res.status_code == 422 and res.json()["errors"][0]["field"] == "code"
    assert admin.client.get(f"{PRODUCTS}/{two['id']}").json()["code"] == two["code"]


def test_erp_owned_fields_are_read_only(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)

    def to_erp(s: Any) -> None:
        from chz_crm.modules.catalog.application.product_service import get_product

        get_product(s, UUID(product["id"])).master_source = "ERP"  # type: ignore[union-attr]

    world.run_as(admin.tenant, to_erp)
    current = admin.client.get(f"{PRODUCTS}/{product['id']}").json()
    res = _patch(admin, current, {"name": "ERP 원본 수정 시도"})
    assert res.status_code == 422 and res.json()["errors"][0]["field"] == "name"
    # 영업 속성(선택 여부)은 CRM 소유
    assert _patch(admin, current, {"isSellable": False}).status_code == 200


# ---------------------------------------------------------------- 활성·비활성 행위


def test_deactivate_and_activate_actions(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    off = _action(admin, product, "deactivate")
    assert off.status_code == 200 and off.json()["isActive"] is False and off.json()["version"] == 2
    # 이미 비활성: 상태·버전·감사 그대로(재시도 안전)
    again = _action(admin, off.json(), "deactivate")
    assert again.status_code == 200 and again.json()["version"] == 2
    on = _action(admin, again.json(), "activate")
    assert on.status_code == 200 and on.json()["isActive"] is True and on.json()["version"] == 3
    assert _audit_actions(world, admin, product["id"]) == [
        "product.create",
        "product.deactivate",
        "product.activate",
    ]


def test_actions_require_if_match(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    no_header = _post(admin, f"{PRODUCTS}/{product['id']}/actions/deactivate")
    assert no_header.status_code == 428
    assert _action(admin, product, "deactivate", version=7).status_code == 412


def test_no_delete_endpoint(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    res = admin.client.delete(f"{PRODUCTS}/{product['id']}", headers={"X-CSRF-Token": admin.csrf})
    assert res.status_code == 405


# ---------------------------------------------------------------- 목록: 검색·필터·정렬·페이지


def test_list_search_filter_sort_and_page(world: World) -> None:
    admin = _admin(world)
    tag = new_id().hex[-10:]
    cheap = _create(world, admin, code=f"L-{tag}-1", name=f"검색용 {tag} 저가", basePrice="100")
    pricey = _create(
        world, admin, code=f"L-{tag}-2", name=f"검색용 {tag} 고가", basePrice="900", type="SERVICE"
    )
    _action(admin, pricey, "deactivate")

    def ids(**params: str) -> list[str]:
        res = admin.client.get(PRODUCTS, params=params)
        assert res.status_code == 200, res.text
        return [i["id"] for i in res.json()["items"]]

    assert set(ids(q=tag)) == {cheap["id"], pricey["id"]}
    assert ids(q=f"{tag.upper()}-1") == [cheap["id"]]  # 코드 부분 일치(대소문자 무시)
    assert ids(q=tag, **{"type[eq]": "SERVICE"}) == [pricey["id"]]
    assert ids(q=tag, **{"isActive[eq]": "false"}) == [pricey["id"]]
    assert ids(q=tag, sort="-basePrice") == [pricey["id"], cheap["id"]]
    assert ids(q=tag, sort="basePrice") == [cheap["id"], pricey["id"]]
    assert ids(q="%") == []  # LIKE 와일드카드는 문자 그대로
    page = admin.client.get(
        PRODUCTS, params={"q": tag, "pageSize": "1", "page": "2", "sort": "code"}
    )
    assert page.json()["total"] == 2 and page.json()["items"][0]["id"] == pricey["id"]


@pytest.mark.parametrize(
    "params",
    [{"sort": "isActive"}, {"nope[eq]": "x"}, {"pageSize": "500"}, {"type[eq]": "BAD"}],
)
def test_list_rejects_unlisted_fields(world: World, params: dict[str, str]) -> None:
    res = _admin(world).client.get(PRODUCTS, params=params)
    assert res.status_code == 400, res.text


def test_every_role_can_read_but_only_admin_manages(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    for key in ("manager", "rep", "integration"):
        member = world.member("A", key)
        assert member.client.get(f"{PRODUCTS}/{product['id']}").status_code == 200
        assert _post(member, PRODUCTS, _body(world, admin)).status_code == 403
        assert _patch(member, product, {"name": "x"}).status_code == 403
        assert _action(member, product, "deactivate").status_code == 403


def test_other_company_product_is_404(world: World) -> None:
    product = _create(world, _admin(world, "A"))
    b = _admin(world, "B")
    assert b.client.get(f"{PRODUCTS}/{product['id']}").status_code == 404
    assert _patch(b, product, {"name": "x"}).status_code == 404
    assert _action(b, product, "deactivate").status_code == 404


# ---------------------------------------------------------------- 뒤 Task용 public 조회 함수


def test_require_selectable_product(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    pid = UUID(product["id"])

    ref = world.run_as(admin.tenant, lambda s: catalog.require_selectable_product(s, pid))
    assert (ref.code, ref.base_price, ref.type) == (product["code"], Decimal("1000"), "GOODS")

    def rejected(session_fn: Any) -> ApiError:
        with pytest.raises(ApiError) as info:
            world.run_as(admin.tenant, session_fn)
        return info.value

    _action(admin, product, "deactivate")
    err = rejected(lambda s: catalog.require_selectable_product(s, pid, field="lines[0].productId"))
    assert err.status == 422
    assert (err.errors[0].field, err.errors[0].code) == ("lines[0].productId", "INACTIVE_PRODUCT")

    reactivated = _action(admin, admin.client.get(f"{PRODUCTS}/{product['id']}").json(), "activate")
    _patch(admin, reactivated.json(), {"isSellable": False})
    assert rejected(lambda s: catalog.require_selectable_product(s, pid)).errors[0].code == (
        "INACTIVE_PRODUCT"
    )
    # 없는 id·다른 기업 = 404
    assert rejected(lambda s: catalog.require_selectable_product(s, new_id())).status == 404
    other = _admin(world, "B")
    with pytest.raises(ApiError) as info:
        world.run_as(other.tenant, lambda s: catalog.require_selectable_product(s, pid))
    assert info.value.status == 404


# ---------------------------------------------------------------- OpenAPI·권한 시드


def test_openapi_declares_idempotency_key_and_if_match(world: World) -> None:
    spec = world.app.openapi()

    def headers(path: str, method: str) -> dict[str, bool]:
        op = spec["paths"][path][method]
        return {
            p["name"]: p.get("required", False)
            for p in op.get("parameters", [])
            if p["in"] == "header"
        }

    create = headers("/api/v1/products", "post")
    assert create == {"Idempotency-Key": False}
    for path, method in (
        ("/api/v1/products/{product_id}", "patch"),
        ("/api/v1/products/{product_id}/actions/activate", "post"),
        ("/api/v1/products/{product_id}/actions/deactivate", "post"),
    ):
        # If-Match는 OpenAPI에 선택으로 나오지만 실행기가 없으면 428을 낸다(위 테스트)
        assert headers(path, method) == {"Idempotency-Key": False, "If-Match": False}, path
    assert "delete" not in spec["paths"]["/api/v1/products/{product_id}"]
    assert "put" not in spec["paths"]["/api/v1/products/{product_id}"]


def test_provisioning_rerun_restores_catalog_permissions(
    world: World, owner_engine: Engine
) -> None:
    """이미 있는 기업: 권한 행이 비어 있어도 `seed_company`(= provisioning 재실행)가 catalog 권한을 채운다."""
    company = world.companies["B"]

    def rows(conn: Any) -> set[tuple[str, str]]:
        set_db_company_context(conn, company)
        return {
            (p.permission, p.scope)
            for p in conn.execute(select(RolePermission)).all()
            if p.permission.startswith("catalog.")
        }

    from chz_crm.shared.migration_ops import assume_owner_role

    with owner_engine.begin() as conn:
        assume_owner_role(conn)
        set_db_company_context(conn, company)
        before = rows(conn)
        conn.execute(delete(RolePermission).where(RolePermission.permission.like("catalog.%")))
        assert rows(conn) == set()
    with owner_engine.begin() as conn:
        seed_company(conn, company_id=company, now=T0)
    with owner_engine.begin() as conn:
        assume_owner_role(conn)
        assert rows(conn) == before
    assert before == {
        (g.permission, g.scope.value)
        for grants in iam.ROLE_GRANTS.values()
        for g in grants
        if g.permission.startswith("catalog.")
    }


# ---------------------------------------------------------------- availableActions (api §3.1, V1-BE-b)


def _actions(body: dict[str, Any]) -> dict[str, tuple[bool, str | None]]:
    return {a["action"]: (a["enabled"], a["reasonCode"]) for a in body["availableActions"]}


def test_available_actions_follow_state_on_every_single_response(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    on = {
        "update": (True, None),
        "activate": (False, "INVALID_STATE_TRANSITION"),
        "deactivate": (True, None),
    }
    off = {
        "update": (True, None),
        "activate": (True, None),
        "deactivate": (False, "INVALID_STATE_TRANSITION"),
    }
    assert _actions(product) == on  # POST 응답
    assert _actions(admin.client.get(f"{PRODUCTS}/{product['id']}").json()) == on  # 단건 GET
    deactivated = _action(admin, product, "deactivate").json()
    assert _actions(deactivated) == off
    assert _actions(admin.client.get(f"{PRODUCTS}/{product['id']}").json()) == off
    patched = _patch(admin, deactivated, {"name": "바꾼 이름"}).json()  # PATCH 응답
    assert _actions(patched) == off
    assert _actions(_action(admin, patched, "activate").json()) == on


def test_available_actions_omit_what_the_user_may_not_do(world: World) -> None:
    admin = _admin(world)
    product = _create(world, admin)
    for key in ("manager", "rep", "integration"):
        body = world.member("A", key).client.get(f"{PRODUCTS}/{product['id']}").json()
        assert body["availableActions"] == [], key  # catalog.manage가 없으면 행위가 없다


def test_list_items_have_no_available_actions(world: World) -> None:
    admin = _admin(world)
    tag = new_id().hex[-10:]
    _create(world, admin, name=f"행위 목록 {tag}")
    res = admin.client.get(PRODUCTS, params={"q": tag})
    assert res.status_code == 200 and res.json()["items"]
    assert all("availableActions" not in item for item in res.json()["items"])
    assert "availableActions" not in res.text
