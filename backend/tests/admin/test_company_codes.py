"""V9 기업 설정·공통 코드 API: 권한·기업 격리·기준 통화 가드·사용 중/시스템 코드 삭제 거부·If-Match·422 전체 필드."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from tests.admin.conftest import CODE_SETS, COMPANY, call, new_company_admins
from tests.customer.conftest import Env, User, create_account
from tests.quotation.conftest import create_opportunity


def _actions(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {a["action"]: a for a in body["availableActions"]}


def _set(admin: User, code: str) -> dict[str, Any]:
    sets = admin.get(CODE_SETS).json()["items"]
    return next(s for s in sets if s["code"] == code)


def _values(admin: User, set_id: str) -> list[dict[str, Any]]:
    res = admin.get(f"{CODE_SETS}/{set_id}/values")
    assert res.status_code == 200, res.text
    items: list[dict[str, Any]] = res.json()["items"]
    return items


def _add(admin: User, set_id: str, **fields: Any) -> dict[str, Any]:
    body = {"code": f"T_{uuid4().hex[-10:].upper()}", "label": "가상 코드", **fields}
    res = call(admin, "POST", f"{CODE_SETS}/{set_id}/values", body)
    assert res.status_code == 201, res.text
    data: dict[str, Any] = res.json()
    return data


# ---------------------------------------------------------------- 기업 설정


def test_company_requires_admin_permission(env: Env) -> None:
    for key in ("manager", "rep", "integration"):
        user = env.user("A", key)
        assert user.get(COMPANY).status_code == 403
        assert call(user, "PATCH", COMPANY, {"name": "침범"}, version=1).status_code == 403


def test_company_read_patch_and_if_match(env: Env) -> None:
    admin_a, admin_b = env.user("A", "admin"), env.user("B", "admin")
    before_b = admin_b.get(COMPANY).json()
    res = admin_a.get(COMPANY)
    body = res.json()
    assert res.status_code == 200 and res.headers["ETag"] == f'"{body["version"]}"'
    assert body["baseCurrency"] == "KRW" and body["baseCurrencyMinorUnit"] == 0
    assert body["timezone"] == "Asia/Seoul" and [a["action"] for a in body["availableActions"]] == [
        "update"
    ]
    assert call(admin_a, "PATCH", COMPANY, {"name": "새 기업명"}).status_code == 428
    stale = call(admin_a, "PATCH", COMPANY, {"name": "새 기업명"}, version=body["version"] + 50)
    assert stale.status_code == 412 and stale.json()["currentVersion"] == body["version"]
    ok = call(
        admin_a, "PATCH", COMPANY, {"name": "새 기업명", "timezone": "UTC"}, version=body["version"]
    )
    assert (
        ok.status_code == 200
        and ok.json()["name"] == "새 기업명"
        and ok.json()["timezone"] == "UTC"
    )
    assert ok.json()["version"] == body["version"] + 1
    back = call(admin_a, "PATCH", COMPANY, {"timezone": "Asia/Seoul"}, version=ok.json()["version"])
    assert back.status_code == 200
    # 다른 기업은 바뀌지 않는다(기업 격리)
    assert admin_b.get(COMPANY).json() == before_b
    # 바뀐 것이 없으면 버전이 오르지 않는다
    same = call(
        admin_a, "PATCH", COMPANY, {"timezone": "Asia/Seoul"}, version=back.json()["version"]
    )
    assert same.status_code == 200 and same.json()["version"] == back.json()["version"]


def test_company_patch_reports_every_field_error_at_once(env: Env) -> None:
    admin = env.user("A", "admin")
    version = admin.get(COMPANY).json()["version"]
    res = call(
        admin,
        "PATCH",
        COMPANY,
        {"name": " ", "timezone": "Mars/Base", "baseCurrency": "ZZZ"},
        version=version,
    )
    assert res.status_code == 422
    assert {e["field"] for e in res.json()["errors"]} == {"name", "timezone"}
    # 형식 검사는 통과하지만 값이 틀린 항목(시간대·통화)은 서비스가 같은 응답에 모은다
    res = call(
        admin, "PATCH", COMPANY, {"timezone": "Mars/Base", "baseCurrency": "ZZZ"}, version=version
    )
    assert res.status_code == 422
    codes = {e["field"]: e["code"] for e in res.json()["errors"]}
    assert codes == {"timezone": "INVALID_CHOICE", "baseCurrency": "INVALID_CHOICE"}
    for body in ({}, {"locale": "en-US"}, {"name": None}):
        assert call(admin, "PATCH", COMPANY, body, version=version).status_code == 422, body
    assert admin.get(COMPANY).json()["version"] == version  # 아무것도 저장되지 않았다


def test_base_currency_changes_only_without_amount_data(env: Env) -> None:
    # 금액 데이터가 없는 기업: 바꿀 수 있다(자릿수도 따라간다)
    (fresh,) = new_company_admins(env, 1, "ccy")
    cur = fresh.get(COMPANY).json()
    res = call(fresh, "PATCH", COMPANY, {"baseCurrency": "USD"}, version=cur["version"])
    assert res.status_code == 200, res.text
    assert res.json()["baseCurrency"] == "USD" and res.json()["baseCurrencyMinorUnit"] == 2

    # 영업기회(금액 데이터)가 있는 기업: 409 BASE_CURRENCY_LOCKED, 설정은 그대로
    admin = env.user("B", "admin")
    rep_b = env.user("B", "rep")
    create_opportunity(
        rep_b, create_account(rep_b)["id"], expectedAmount={"currency": "KRW", "amount": "1000"}
    )
    before = admin.get(COMPANY).json()
    locked = call(admin, "PATCH", COMPANY, {"baseCurrency": "USD"}, version=before["version"])
    assert locked.status_code == 409 and locked.json()["code"] == "BASE_CURRENCY_LOCKED"
    assert admin.get(COMPANY).json() == before
    # 같은 통화를 다시 보내는 것은 변경이 아니라 통과한다
    same = call(
        admin, "PATCH", COMPANY, {"baseCurrency": before["baseCurrency"]}, version=before["version"]
    )
    assert same.status_code == 200
    # 통화를 바꾸지 않는 다른 항목은 계속 바꿀 수 있다
    name = call(admin, "PATCH", COMPANY, {"name": "잠금 기업"}, version=before["version"])
    assert name.status_code == 200


def test_company_change_is_audited(env: Env) -> None:
    admin = env.user("A", "admin")
    version = admin.get(COMPANY).json()["version"]
    call(admin, "PATCH", COMPANY, {"name": "감사 기업"}, version=version)
    items = admin.get("/api/v1/audit-logs", action="company.update", limit=200).json()["items"]
    assert items and items[-1]["entityType"] == "company"
    assert items[-1]["changes"]["name"][1] == "감사 기업"


# ---------------------------------------------------------------- 공통 코드: 권한·격리


def test_codes_require_admin_permission(env: Env) -> None:
    admin = env.user("A", "admin")
    cs = _set(admin, "ACCOUNT_CLASS")
    value = _values(admin, cs["id"])[0]
    for key in ("manager", "rep", "integration"):
        user = env.user("A", key)
        assert user.get(CODE_SETS).status_code == 403
        assert user.get(f"{CODE_SETS}/{cs['id']}/values").status_code == 403
        body = {"code": "X_1", "label": "x"}
        assert call(user, "POST", f"{CODE_SETS}/{cs['id']}/values", body).status_code == 403
        path = f"{CODE_SETS}/{cs['id']}/values/{value['id']}"
        assert call(user, "PATCH", path, {"label": "x"}, version=1).status_code == 403
        assert call(user, "DELETE", path, version=1).status_code == 403


def test_codes_are_company_scoped(env: Env) -> None:
    admin_a, admin_b = env.user("A", "admin"), env.user("B", "admin")
    set_a, set_b = _set(admin_a, "ACCOUNT_CLASS"), _set(admin_b, "ACCOUNT_CLASS")
    assert set_a["id"] != set_b["id"]
    value_b = _values(admin_b, set_b["id"])[0]
    mine = _add(admin_a, set_a["id"])
    assert mine["id"] not in {v["id"] for v in _values(admin_b, set_b["id"])}
    # A 관리자가 B의 그룹·값을 부르면 없는 id와 같은 404
    missing = admin_a.get(f"{CODE_SETS}/{uuid4()}/values")
    assert missing.status_code == 404
    assert admin_a.get(f"{CODE_SETS}/{set_b['id']}/values").status_code == 404
    path_b = f"{CODE_SETS}/{set_b['id']}/values/{value_b['id']}"
    assert admin_a.get(path_b).status_code == 404
    assert call(admin_a, "PATCH", path_b, {"label": "침범"}, version=1).status_code == 404
    assert call(admin_a, "POST", f"{path_b}/actions/deactivate", version=1).status_code == 404
    assert call(admin_a, "DELETE", path_b, version=1).status_code == 404
    assert (
        call(
            admin_a, "POST", f"{CODE_SETS}/{set_b['id']}/values", {"code": "ZZ_1", "label": "x"}
        ).status_code
        == 404
    )
    # 그룹 id와 값 id가 안 맞으면 404
    assert (
        admin_a.get(
            f"{CODE_SETS}/{_set(admin_a, 'LEAD_SOURCE')['id']}/values/{mine['id']}"
        ).status_code
        == 404
    )
    assert _values(admin_b, set_b["id"])[0]["label"] == value_b["label"]


def test_code_sets_list_marks_system_sets(env: Env) -> None:
    admin = env.user("A", "admin")
    by_code = {s["code"]: s for s in admin.get(CODE_SETS).json()["items"]}
    assert by_code["LOSS_REASON"]["isSystem"] is True and by_code["LOSS_REASON"]["valueCount"] >= 6
    assert by_code["ACCOUNT_CLASS"]["isSystem"] is False


# ---------------------------------------------------------------- 공통 코드: 추가·수정


def test_create_code_value_validation_and_duplicates(env: Env) -> None:
    admin = env.user("A", "admin")
    cs = _set(admin, "LEAD_SOURCE")
    path = f"{CODE_SETS}/{cs['id']}/values"
    created = _add(admin, cs["id"], requiresNote=True, sortOrder=77)
    assert (
        created["isActive"] is True
        and created["requiresNote"] is True
        and created["sortOrder"] == 77
    )
    assert created["version"] == 1 and created["isSystem"] is False
    assert {"update", "activate", "deactivate", "delete"} == set(_actions(created))
    dup = call(admin, "POST", path, {"code": created["code"], "label": "중복"})
    assert dup.status_code == 422 and dup.json()["errors"][0]["field"] == "code"
    res = call(
        admin, "POST", path, {"code": "lower", "label": " ", "sortOrder": -1, "requiresNote": "x"}
    )
    assert res.status_code == 422
    assert {e["field"] for e in res.json()["errors"]} == {
        "code",
        "label",
        "sortOrder",
        "requiresNote",
    }
    assert call(admin, "POST", path, {"label": "코드 없음"}).status_code == 422


def test_update_code_value_rules(env: Env) -> None:
    admin = env.user("A", "admin")
    cs = _set(admin, "LEAD_SOURCE")
    value = _add(admin, cs["id"])
    path = f"{CODE_SETS}/{cs['id']}/values/{value['id']}"
    assert call(admin, "PATCH", path, {"label": "바꿈"}).status_code == 428
    assert call(admin, "PATCH", path, {"label": "바꿈"}, version=9).status_code == 412
    ok = call(
        admin, "PATCH", path, {"label": "바꿈", "sortOrder": 5, "requiresNote": True}, version=1
    )
    assert ok.status_code == 200 and ok.json()["label"] == "바꿈" and ok.json()["version"] == 2
    renamed = call(admin, "PATCH", path, {"code": f"R_{uuid4().hex[-8:].upper()}"}, version=2)
    assert renamed.status_code == 200
    taken = _add(admin, cs["id"])["code"]
    assert call(admin, "PATCH", path, {"code": taken}, version=3).status_code == 422
    for body in ({}, {"label": None}, {"isActive": False}):
        assert call(admin, "PATCH", path, body, version=3).status_code == 422, body

    # 시스템 그룹: 표시명·순서는 바뀌지만 code·requiresNote는 409
    loss = _set(admin, "LOSS_REASON")
    other = next(v for v in _values(admin, loss["id"]) if v["code"] == "OTHER")
    lp = f"{CODE_SETS}/{loss['id']}/values/{other['id']}"
    assert other["isSystem"] is True
    assert (
        call(admin, "PATCH", lp, {"label": "기타 사유"}, version=other["version"]).status_code
        == 200
    )
    ver = admin.get(lp).json()["version"]
    for body in ({"code": "CHANGED"}, {"requiresNote": False}):
        res = call(admin, "PATCH", lp, body, version=ver)
        assert res.status_code == 409 and res.json()["code"] == "SYSTEM_CODE_PROTECTED", body
    same = call(admin, "PATCH", lp, {"code": "OTHER", "requiresNote": True}, version=ver)
    assert same.status_code == 200  # 같은 값을 보내는 것은 변경이 아니다
    assert call(admin, "PATCH", lp, {"label": "기타"}, version=ver).status_code in (200, 412)


def test_activate_and_deactivate(env: Env) -> None:
    admin = env.user("A", "admin")
    cs = _set(admin, "LEAD_SOURCE")
    value = _add(admin, cs["id"])
    path = f"{CODE_SETS}/{cs['id']}/values/{value['id']}"
    assert call(admin, "POST", f"{path}/actions/deactivate").status_code == 428
    off = call(admin, "POST", f"{path}/actions/deactivate", version=1)
    assert off.status_code == 200 and off.json()["isActive"] is False
    acts = _actions(off.json())
    assert acts["deactivate"] == {
        "action": "deactivate",
        "enabled": False,
        "reasonCode": "INVALID_STATE_TRANSITION",
    }
    assert acts["activate"]["enabled"] is True
    again = call(admin, "POST", f"{path}/actions/deactivate", version=2)
    assert again.status_code == 409 and again.json()["code"] == "INVALID_STATE_TRANSITION"
    on = call(admin, "POST", f"{path}/actions/activate", version=2)
    assert on.status_code == 200 and on.json()["isActive"] is True
    # 비활성 코드는 폼 조회(lookups)에서 빠진다
    call(admin, "POST", f"{path}/actions/deactivate", version=3)
    lookup = admin.get("/api/v1/lookups/code-sets/LEAD_SOURCE/values").json()["items"]
    assert value["id"] not in {v["id"] for v in lookup}


# ---------------------------------------------------------------- 공통 코드: 삭제 규칙


def test_delete_unused_value(env: Env) -> None:
    admin = env.user("A", "admin")
    cs = _set(admin, "LEAD_SOURCE")
    value = _add(admin, cs["id"])
    path = f"{CODE_SETS}/{cs['id']}/values/{value['id']}"
    assert call(admin, "DELETE", path).status_code == 428
    assert call(admin, "DELETE", path, version=5).status_code == 412
    res = call(admin, "DELETE", path, version=1)
    assert res.status_code == 204 and res.content == b""
    assert admin.get(path).status_code == 404
    assert call(admin, "DELETE", path, version=1).status_code == 404
    assert value["id"] not in {v["id"] for v in _values(admin, cs["id"])}
    log = admin.get("/api/v1/audit-logs", entityId=value["id"], limit=200).json()["items"]
    assert [i["action"] for i in log] == ["code_value.create", "code_value.delete"]


def test_delete_system_code_is_rejected(env: Env) -> None:
    admin = env.user("A", "admin")
    loss = _set(admin, "LOSS_REASON")
    price = next(v for v in _values(admin, loss["id"]) if v["code"] == "PRICE")
    path = f"{CODE_SETS}/{loss['id']}/values/{price['id']}"
    detail = admin.get(path).json()
    acts = _actions(detail)
    assert acts["delete"] == {
        "action": "delete",
        "enabled": False,
        "reasonCode": "SYSTEM_CODE_PROTECTED",
    }
    res = call(admin, "DELETE", path, version=detail["version"])
    assert res.status_code == 409 and res.json()["code"] == "SYSTEM_CODE_PROTECTED"
    assert admin.get(path).status_code == 200


def test_delete_code_in_use_is_rejected_but_can_be_deactivated(env: Env) -> None:
    admin, rep = env.user("A", "admin"), env.user("A", "rep")
    cs = _set(admin, "ACCOUNT_CLASS")
    value = _add(admin, cs["id"])
    path = f"{CODE_SETS}/{cs['id']}/values/{value['id']}"
    create_account(rep, classificationCode=value["id"])
    detail = admin.get(path).json()
    assert _actions(detail)["delete"] == {
        "action": "delete",
        "enabled": False,
        "reasonCode": "CODE_IN_USE",
    }
    res = call(admin, "DELETE", path, version=detail["version"])
    assert res.status_code == 409 and res.json()["code"] == "CODE_IN_USE"
    assert admin.get(path).status_code == 200  # 지워지지 않았다
    off = call(admin, "POST", f"{path}/actions/deactivate", version=detail["version"])
    assert off.status_code == 200 and off.json()["isActive"] is False
