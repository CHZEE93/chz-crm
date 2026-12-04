"""입력 폼 조회 API (V1-BE-b): 구성원·공통 코드·판매 단위·세율. 기업 격리, 활성만, 지정 가능 대상과의 일치."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select, text

from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.shared.errors import ApiError
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context
from tests.conftest import T0
from tests.customer.conftest import ROLES, Env, create_account
from tests.rbac.conftest import add_member

L = "/api/v1/lookups"
ALL_ROLES = [key for key, _ in ROLES]


def _items(res: Any) -> list[dict[str, Any]]:
    assert res.status_code == 200, res.text
    assert set(res.json()) == {"items"}
    items: list[dict[str, Any]] = res.json()["items"]
    return items


# ---------------------------------------------------------------- 전 역할 읽기


@pytest.mark.parametrize("role", ALL_ROLES)
def test_every_role_reads_every_lookup(env: Env, role: str) -> None:
    user = env.user("A", role)
    for path in (
        f"{L}/assignable-members",
        f"{L}/code-sets/ACCOUNT_CLASS/values",
        f"{L}/units-of-measure",
        f"{L}/tax-rates",
    ):
        assert _items(user.get(path)), path


# ---------------------------------------------------------------- 배정 가능 구성원


def test_assignable_members_expose_only_id_name_and_roles(env: Env) -> None:
    rep = env.user("A", "rep")
    res = rep.get(f"{L}/assignable-members")
    items = _items(res)
    assert {frozenset(i) for i in items} == {frozenset({"userId", "displayName", "roles"})}
    for item in items:
        assert all(set(r) == {"code", "name"} for r in item["roles"])
    # 이메일·연락처가 어디에도 나가지 않는다
    assert "@" not in res.text
    by_id = {i["userId"]: i for i in items}
    assert {str(env.user("A", k).user_id) for k in ALL_ROLES} <= set(by_id)
    assert [r["code"] for r in by_id[str(env.user("A", "manager").user_id)]["roles"]] == [
        "SALES_MANAGER"
    ]
    assert by_id[str(env.user("A", "rep").user_id)]["roles"][0]["name"] == "영업 담당자"
    names = [i["displayName"] for i in items]
    assert names == sorted(names)


def test_assignable_members_are_company_scoped(env: Env) -> None:
    a = {i["userId"] for i in _items(env.user("A", "rep").get(f"{L}/assignable-members"))}
    b = {i["userId"] for i in _items(env.user("B", "rep").get(f"{L}/assignable-members"))}
    assert a and b and not (a & b)
    assert str(env.user("B", "rep").user_id) not in a


def test_inactive_membership_and_system_user_are_not_listed(env: Env) -> None:
    admin = env.user("A", "admin")
    user_id, _ = add_member(
        env.owner_engine,
        env.database,
        env.system_user_id,
        company_id=admin.company_id,
        roles=(iam.RoleCode.SALES_REP,),
        prefix="lookup-leaver",
    )
    listed = {i["userId"] for i in _items(admin.get(f"{L}/assignable-members"))}
    assert str(user_id) in listed
    env.run_as(
        admin.tenant,
        lambda s: iam.deactivate_membership(
            s, company_id=admin.company_id, user_id=user_id, now=T0
        ),
    )
    listed = {i["userId"] for i in _items(admin.get(f"{L}/assignable-members"))}
    assert str(user_id) not in listed
    assert str(env.system_user_id) not in listed


def _assign(env: Env, owner: Any, user_id: UUID) -> None:
    env.run_as(
        owner.tenant,
        lambda s: iam.lock_assignable_member(s, company_id=owner.company_id, user_id=user_id),
    )


def test_every_listed_member_is_accepted_as_an_owner(env: Env) -> None:
    """목록에 있는데 지정하면 409 `INACTIVE_ASSIGNEE`가 나는 경우가 없다 — 서비스 검사와 실제 지정 API 둘 다."""
    manager = env.user("A", "manager")
    listed = _items(manager.get(f"{L}/assignable-members"))
    assert len(listed) >= len(ALL_ROLES)
    for item in listed:
        user_id = UUID(item["userId"])
        _assign(env, manager, user_id)  # 거부되면 ApiError(409)
        created = manager.post(
            "/api/v1/accounts",
            json={"name": f"소유자 일치 확인 {new_id().hex[-10:]}", "ownerUserId": item["userId"]},
        )
        assert created.status_code == 201, (item, created.text)
        assert created.json()["owner"] == {"id": item["userId"], "name": item["displayName"]}


def test_unlisted_users_are_rejected_as_owners(env: Env) -> None:
    """목록 밖(비활성·다른 기업·없는 사용자)은 모두 같은 409 — 목록과 지정 검사가 어긋나지 않는다."""
    admin, manager = env.user("A", "admin"), env.user("A", "manager")
    leaver, _ = add_member(
        env.owner_engine,
        env.database,
        env.system_user_id,
        company_id=admin.company_id,
        roles=(iam.RoleCode.SALES_REP,),
        prefix="lookup-gone",
    )
    env.run_as(
        admin.tenant,
        lambda s: iam.deactivate_membership(s, company_id=admin.company_id, user_id=leaver, now=T0),
    )
    listed = {i["userId"] for i in _items(manager.get(f"{L}/assignable-members"))}
    for user_id in (leaver, env.user("B", "rep").user_id, new_id(), env.system_user_id):
        assert str(user_id) not in listed
        with pytest.raises(ApiError) as exc:
            _assign(env, manager, user_id)
        assert exc.value.code == "INACTIVE_ASSIGNEE"
        res = manager.post(
            "/api/v1/accounts",
            json={"name": f"목록 밖 {new_id().hex[-10:]}", "ownerUserId": str(user_id)},
        )
        assert res.status_code == 409 and res.json()["code"] == "INACTIVE_ASSIGNEE"


# ---------------------------------------------------------------- 공통 코드


def test_code_values_are_active_only_sorted_and_usable_in_forms(env: Env) -> None:
    rep = env.user("A", "rep")
    items = _items(rep.get(f"{L}/code-sets/ACCOUNT_CLASS/values"))
    assert [i["code"] for i in items] == ["ENTERPRISE", "SME", "PUBLIC"]
    assert {frozenset(i) for i in items} == {
        frozenset({"id", "code", "label", "sortOrder", "requiresNote"})
    }
    assert [i["sortOrder"] for i in items] == sorted(i["sortOrder"] for i in items)
    # 폼이 보내는 값 = 목록의 id
    created = create_account(rep, classificationCode=items[0]["id"])
    assert created["classification"]["id"] == items[0]["id"]
    # requires_note가 그대로 나간다
    loss = _items(rep.get(f"{L}/code-sets/LOSS_REASON/values"))
    assert any(i["requiresNote"] for i in loss) and any(not i["requiresNote"] for i in loss)


def test_inactive_code_values_are_hidden(env: Env) -> None:
    admin = env.user("A", "admin")
    path = f"{L}/code-sets/LEAD_SOURCE/values"
    before = _items(admin.get(path))
    target = next(i for i in before if i["code"] == "OUTBOUND")

    def toggle(active: bool) -> None:
        env.run_as(
            admin.tenant,
            lambda s: iam.update_code_value(s, code_value_id=UUID(target["id"]), is_active=active),
        )

    toggle(False)
    try:
        after = _items(admin.get(path))
        assert [i["code"] for i in after] == [i["code"] for i in before if i is not target]
    finally:
        toggle(True)
    assert _items(admin.get(path)) == before


def test_unknown_or_other_company_code_set_is_404(env: Env) -> None:
    rep = env.user("A", "rep")
    missing = rep.get(f"{L}/code-sets/NO_SUCH_SET/values")
    assert missing.status_code == 404 and missing.json()["code"] == "NOT_FOUND"
    # 코드셋 코드는 대소문자를 구분한다(정확히 일치)
    assert rep.get(f"{L}/code-sets/account_class/values").status_code == 404


def test_code_values_are_company_scoped(env: Env) -> None:
    a = _items(env.user("A", "rep").get(f"{L}/code-sets/ACCOUNT_CLASS/values"))
    b = _items(env.user("B", "rep").get(f"{L}/code-sets/ACCOUNT_CLASS/values"))
    assert {i["code"] for i in a} == {i["code"] for i in b}
    assert not ({i["id"] for i in a} & {i["id"] for i in b})
    # 다른 기업의 코드값 id로는 고객을 만들 수 없다
    res = env.user("A", "rep").post(
        "/api/v1/accounts",
        json={"name": f"교차 {new_id().hex[-8:]}", "classificationCode": b[0]["id"]},
    )
    assert res.status_code == 422


def test_code_set_rows_belong_to_the_company(env: Env) -> None:
    """응답 id가 실제 그 기업의 코드값이다(조회 경로와 저장 경로가 같은 행을 가리킨다)."""
    rep = env.user("A", "rep")
    ids = {UUID(i["id"]) for i in _items(rep.get(f"{L}/code-sets/ACCOUNT_CLASS/values"))}
    rows = env.run_as(
        rep.tenant,
        lambda s: set(
            s.scalars(
                select(CodeValue.id)
                .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
                .where(CodeSet.code == "ACCOUNT_CLASS")
            )
        ),
    )
    assert ids == rows


# ---------------------------------------------------------------- 판매 단위·세율


def test_units_of_measure(env: Env) -> None:
    rep = env.user("A", "rep")
    items = _items(rep.get(f"{L}/units-of-measure"))
    assert {frozenset(i) for i in items} == {frozenset({"id", "code", "name", "decimalPlaces"})}
    by_code = {i["code"]: i for i in items}
    assert by_code["EA"]["decimalPlaces"] == 0 and by_code["KG"]["decimalPlaces"] == 2
    assert [i["code"] for i in items] == sorted(by_code)
    other = {i["id"] for i in _items(env.user("B", "rep").get(f"{L}/units-of-measure"))}
    assert not ({i["id"] for i in items} & other)


def _insert_tax_rate(env: Env, user: Any, code: str, *, active: bool, rate: str) -> None:
    with env.owner_engine.begin() as conn:
        set_db_company_context(conn, user.company_id)
        conn.execute(
            text(
                "INSERT INTO tax_rate (id, company_id, created_at, updated_at, created_by, updated_by, "
                "code, rate, is_default, is_active) VALUES (:id, :c, :t, :t, :u, :u, :code, :rate, false, :a)"
            ),
            {
                "id": new_id(),
                "c": user.company_id,
                "t": T0,
                "u": env.system_user_id,
                "code": code,
                "rate": rate,
                "a": active,
            },
        )


def test_tax_rates_are_active_only_with_default_first(env: Env) -> None:
    rep = env.user("A", "rep")
    suffix = new_id().hex[-6:].upper()
    _insert_tax_rate(env, rep, f"OFF{suffix}", active=False, rate="3.00")
    _insert_tax_rate(env, rep, f"ZERO{suffix}", active=True, rate="0.00")
    items = _items(rep.get(f"{L}/tax-rates"))
    assert {frozenset(i) for i in items} == {frozenset({"id", "code", "rate", "isDefault"})}
    codes = [i["code"] for i in items]
    assert f"OFF{suffix}" not in codes and f"ZERO{suffix}" in codes
    assert items[0]["code"] == "VAT10" and items[0]["isDefault"] is True
    assert items[0]["rate"] == "10.00"  # 소수 2자리 문자열
    assert next(i for i in items if i["code"] == f"ZERO{suffix}")["rate"] == "0.00"
    assert sum(i["isDefault"] for i in items) == 1
    other = {i["code"] for i in _items(env.user("B", "rep").get(f"{L}/tax-rates"))}
    assert f"ZERO{suffix}" not in other


def test_lookup_ids_are_accepted_by_the_product_form(env: Env) -> None:
    """상품 등록 폼의 단위·세율 참조 값은 이 조회의 id로 채울 수 있다."""
    admin = env.user("A", "admin")
    uom = _items(admin.get(f"{L}/units-of-measure"))[0]
    rate = _items(admin.get(f"{L}/tax-rates"))[0]
    res = admin.post(
        "/api/v1/products",
        json={
            "code": f"L-{new_id().hex[-10:]}",
            "name": "조회 값 확인 상품",
            "type": "GOODS",
            "uomId": uom["id"],
            "basePrice": "1000",
            "defaultTaxRateId": rate["id"],
        },
    )
    assert res.status_code == 201, res.text
    assert res.json()["uomId"] == uom["id"] and res.json()["defaultTaxRateId"] == rate["id"]


# ---------------------------------------------------------------- 새 권한 시드 (이미 있는 기업은 provisioning 재실행)


def test_provisioning_rerun_restores_the_new_permissions(env: Env) -> None:
    """이미 있는 기업: 새 권한(lookup.read·contact.deactivate·contact.reactivate) 행이 없어도 재실행이 채운다."""
    from sqlalchemy import delete

    from chz_crm.modules.iam.infrastructure.rbac_models import RolePermission
    from chz_crm.provisioning import seed_company
    from chz_crm.shared.migration_ops import assume_owner_role

    names = ("lookup.read", "contact.deactivate", "contact.reactivate")
    company = env.companies["B"]

    def rows(conn: Any) -> set[tuple[str, str]]:
        set_db_company_context(conn, company)
        return {
            (p.permission, p.scope)
            for p in conn.execute(select(RolePermission)).all()
            if p.permission in names
        }

    with env.owner_engine.begin() as conn:
        assume_owner_role(conn)
        set_db_company_context(conn, company)
        before = rows(conn)
        conn.execute(delete(RolePermission).where(RolePermission.permission.in_(names)))
        assert rows(conn) == set()
    with env.owner_engine.begin() as conn:
        seed_company(conn, company_id=company, now=T0)
    with env.owner_engine.begin() as conn:
        assume_owner_role(conn)
        assert rows(conn) == before
    assert before == {
        (g.permission, g.scope.value)
        for grants in iam.ROLE_GRANTS.values()
        for g in grants
        if g.permission in names
    }
    # 네 역할 모두 lookup.read를 가진다
    assert all(any(g.permission == "lookup.read" for g in gs) for gs in iam.ROLE_GRANTS.values())
