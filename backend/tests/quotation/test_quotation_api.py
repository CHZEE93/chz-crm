"""V6 견적 C-08: 계보·개정·라인·calculate (phase3 V6 C-08, dm §3.3, api §3, rules §3·§6·§8). 가상 데이터."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import select

from chz_crm.modules.quotation.infrastructure.models import QuotationLine
from tests.conftest import T0
from tests.quotation.conftest import (
    OPPS,
    QUOTES,
    VALID_UNTIL,
    Env,
    create_account,
    create_opportunity,
    create_product,
    create_quotation,
    deactivate_product,
    if_match,
    line,
    put,
    quote_sequence,
    raw,
    revision_path,
    save_lines,
    set_revision_status,
)

# ---------------------------------------------------------------- 생성·조회


def test_create_returns_document_with_header_refs_lines_totals_and_revisions(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    opp = create_opportunity(rep)
    res = rep.post(
        QUOTES,
        json={
            "opportunityId": opp["id"],
            "validUntil": VALID_UNTIL,
            "terms": "  납품 후 30일  ",
            "lines": [line(product, "1.25", "1001", discountRate="10", description="첫 행")],
        },
    )
    assert res.status_code == 201, res.text
    body = res.json()
    assert res.headers["ETag"] == f'"{body["version"]}"'
    assert res.headers["Location"] == f"{QUOTES}/{body['id']}"
    assert body["quoteNumber"].startswith("Q-2026-")
    assert body["latestRevisionNo"] == 1 and body["status"] == "DRAFT"
    assert body["effectiveStatus"] == "DRAFT"
    assert body["account"]["id"] == opp["account"]["id"]
    assert body["opportunity"] == {
        "id": opp["id"],
        "opportunityNumber": opp["opportunityNumber"],
        "name": opp["name"],
        "status": "OPEN",
    }
    assert body["owner"]["id"] == str(rep.user_id)
    assert body["currency"] == "KRW"
    # 고정 금액 케이스 (DE D5): 1.25 × 1001, 할인 10%, 세율 10% → 1126 / 113 / 1239
    assert (body["latestSubtotal"], body["latestGrandTotal"]) == ("1126", "1239")
    latest = body["latestRevision"]
    assert (latest["subtotal"], latest["taxTotal"], latest["grandTotal"]) == ("1126", "113", "1239")
    assert latest["terms"] == "납품 후 30일"
    assert (latest["roundingMode"], latest["taxCalcMode"]) == ("HALF_UP", "LINE")
    assert latest["validUntil"] == VALID_UNTIL
    # expires_at = (유효일 + 1일) 00:00 Asia/Seoul → UTC
    assert latest["expiresAt"] == "2026-12-31T15:00:00Z"
    assert body["expiresAt"] == latest["expiresAt"] and body["validUntil"] == VALID_UNTIL
    (row,) = latest["lines"]
    assert row["lineNo"] == 1 and row["description"] == "첫 행"
    assert (row["productCode"], row["productName"]) == (product["code"], product["name"])
    assert (row["quantity"], row["unitPrice"], row["discountRate"], row["taxRate"]) == (
        "1.2500",
        "1001.0000",
        "10.00",
        "10.00",
    )
    assert (row["lineNet"], row["lineTax"], row["lineTotal"]) == ("1126", "113", "1239")
    assert row["product"]["isActive"] is True and row["product"]["type"] == "GOODS"
    assert [r["revisionNo"] for r in body["revisions"]] == [1]
    assert latest["statusHistory"][0]["fromStatus"] is None
    assert latest["statusHistory"][0]["toStatus"] == "DRAFT"
    actions = {a["action"]: a for a in body["availableActions"]}
    assert actions["update"]["enabled"] and actions["save-lines"]["enabled"]
    assert actions["revise"] == {
        "action": "revise",
        "enabled": False,
        "reasonCode": "INVALID_STATE_TRANSITION",
    }

    got = rep.get(f"{QUOTES}/{body['id']}")
    assert got.status_code == 200 and got.json() == body
    rev = rep.get(revision_path(body))
    assert rev.status_code == 200 and rev.json() == latest
    assert rev.headers["ETag"] == f'"{latest["version"]}"'
    listed = rep.get(QUOTES, opportunityId=opp["id"]).json()
    assert listed["total"] == 1
    item = listed["items"][0]
    assert item["latestGrandTotal"] == "1239" and item["version"] == body["version"]
    assert "availableActions" not in item and "latestRevision" not in item


def test_calculate_returns_same_values_as_saved_document(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    res = rep.post(f"{QUOTES}/calculate", json={"lines": [line(product, discountRate="10")]})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["errors"] == []
    assert (body["subtotal"], body["taxTotal"], body["grandTotal"]) == ("1126", "113", "1239")
    (row,) = body["lines"]
    assert (row["lineNet"], row["lineTax"], row["lineTotal"], row["taxRate"]) == (
        "1126",
        "113",
        "1239",
        "10.00",
    )
    empty = rep.post(f"{QUOTES}/calculate", json={"lines": []}).json()
    assert (empty["subtotal"], empty["grandTotal"], empty["lines"]) == ("0", "0", [])


def test_calculate_reports_row_errors_with_200_and_keeps_valid_rows(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    lines = [
        line(product, "1.25", "1001", discountRate="10"),
        {"productId": product["id"], "quantity": "", "unitPrice": "1.23456"},
        line(product, taxRate="5"),
        "not-an-object",
    ]
    res = rep.post(f"{QUOTES}/calculate", json={"lines": lines, "subtotal": "1"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["lines"][0]["lineNet"] == "1126"
    assert body["lines"][1]["lineNet"] is None and body["lines"][2]["lineNet"] is None
    assert (body["subtotal"], body["taxTotal"], body["grandTotal"]) == (None, None, None)
    codes = {(e["field"], e["code"]) for e in body["errors"]}
    assert codes == {
        ("subtotal", "UNKNOWN_FIELD"),
        ("lines[3]", "INVALID_TYPE"),
        ("lines[1].quantity", "REQUIRED"),
        ("lines[1].unitPrice", "DECIMAL_SCALE_EXCEEDED"),
        ("lines[2].taxRate", "TAX_RATE_READ_ONLY"),
    }
    # 같은 본문을 저장하면 같은 errors[]로 422 (같은 검증 함수)
    quote = create_quotation(rep, create_opportunity(rep))
    saved = save_lines(rep, quote, lines, quote["latestRevision"]["version"])
    assert saved.status_code == 422, saved.text
    assert {(e["field"], e["code"]) for e in saved.json()["errors"]} == codes - {
        ("subtotal", "UNKNOWN_FIELD")
    }


def test_limits_and_scales_report_every_row_error_at_once(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep))
    lines = [
        line(product, "1000000.0000", "1"),  # 수량 한도 초과
        line(product, "1", "1000000000.0000"),  # 단가 한도 초과
        line(product, "1.00001", "1"),  # 수량 소수 5자리
        line(product, "1", "1", discountRate="100.5"),  # 할인율 범위
        line(product, "0", "1"),  # 수량 0
        line(product, 1, "1"),  # JSON number
    ]
    res = save_lines(rep, quote, lines, quote["latestRevision"]["version"])
    assert res.status_code == 422, res.text
    got = [(e["field"], e["code"]) for e in res.json()["errors"]]
    assert got == [
        ("lines[0].quantity", "QUANTITY_LIMIT_EXCEEDED"),
        ("lines[1].unitPrice", "PRICE_LIMIT_EXCEEDED"),
        ("lines[2].quantity", "DECIMAL_SCALE_EXCEEDED"),
        ("lines[3].discountRate", "OUT_OF_RANGE"),
        ("lines[4].quantity", "OUT_OF_RANGE"),
        ("lines[5].quantity", "DECIMAL_STRING_REQUIRED"),
    ]
    # 201행 → lines LINE_COUNT_EXCEEDED, 문서 합계 초과(각 행은 유효) → totals AMOUNT_LIMIT_EXCEEDED
    many = save_lines(
        rep, quote, [line(product, "1", "1")] * 201, quote["latestRevision"]["version"]
    )
    assert ("lines", "LINE_COUNT_EXCEEDED") in [
        (e["field"], e["code"]) for e in many.json()["errors"]
    ]
    big = [
        line(product, "999999", "999999.9999")
    ] * 2  # 행 ≈ 999,999,899,999 + 세액 → 행 세포함액 초과
    over = save_lines(rep, quote, big, quote["latestRevision"]["version"])
    assert over.status_code == 422
    assert "AMOUNT_LIMIT_EXCEEDED" in {e["code"] for e in over.json()["errors"]}
    # 저장된 값은 그대로(전부 거부)
    assert rep.get(revision_path(quote)).json()["lines"] == []


def test_document_total_limit_rejects_even_when_each_row_is_valid(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep))
    # 행 공급가 500,000,000,000·세액 50,000,000,000(각각 한도 안) × 2 → 공급가 합 1,000,000,000,000 > 한도
    rows = [line(product, "500000", "1000000")] * 2
    res = save_lines(rep, quote, rows, quote["latestRevision"]["version"])
    assert res.status_code == 422, res.text
    assert [(e["field"], e["code"]) for e in res.json()["errors"]][-1] == (
        "totals",
        "AMOUNT_LIMIT_EXCEEDED",
    )
    calc = rep.post(f"{QUOTES}/calculate", json={"lines": rows}).json()
    assert calc["lines"][0]["lineNet"] == "500000000000" and calc["grandTotal"] is None


def test_client_amounts_are_not_accepted_server_recalculates(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep))
    version = quote["latestRevision"]["version"]
    forged = save_lines(rep, quote, [line(product, lineNet="1", lineTax="0")], version)
    assert forged.status_code == 422
    assert {e["code"] for e in forged.json()["errors"]} == {"UNKNOWN_FIELD"}
    forged_total = put(
        rep,
        f"{revision_path(quote)}/lines",
        {"lines": [line(product)], "grandTotal": "1"},
        if_match(version),
    )
    assert forged_total.status_code == 422
    ok = save_lines(rep, quote, [line(product, discountRate="10")], version)
    assert ok.status_code == 200, ok.text
    saved = ok.json()
    assert (saved["subtotal"], saved["taxTotal"], saved["grandTotal"]) == ("1126", "113", "1239")
    assert saved["version"] == version + 1 and ok.headers["ETag"] == f'"{version + 1}"'
    detail = rep.get(f"{QUOTES}/{quote['id']}").json()
    assert (detail["latestSubtotal"], detail["latestGrandTotal"]) == ("1126", "1239")


def test_usd_line_tax_rounding_from_acceptance_criteria(env: Env) -> None:
    """USD 0.05 두 행·세율 10% → 행별 세액 0.01, 합 0.02, 총 0.12 (금액 모듈 정본, 통화만 USD)."""
    from chz_crm.modules.quotation.public import LineInput, calculate_quotation

    priced = calculate_quotation(
        "USD", [LineInput(quantity="1", unit_price="0.05", tax_rate="10")] * 2
    )
    assert priced.to_payload()["taxTotal"] == "0.02"
    assert priced.to_payload()["grandTotal"] == "0.12"


# ---------------------------------------------------------------- 행 세율·스냅샷·품목


def test_tax_rate_is_read_only_and_filled_from_product_or_company_default(env: Env) -> None:
    rep, admin = env.user("A", "rep"), env.user("A", "admin")
    rates = admin.get("/api/v1/lookups/tax-rates").json()["items"]
    plain = create_product(env, "A")
    with_rate = create_product(env, "A", defaultTaxRateId=rates[0]["id"])
    quote = create_quotation(rep, create_opportunity(rep))
    res = save_lines(
        rep,
        quote,
        [line(plain), line(with_rate), line(plain, taxRate="0")],
        quote["latestRevision"]["version"],
    )
    assert res.status_code == 422
    assert [(e["field"], e["code"]) for e in res.json()["errors"]] == [
        ("lines[2].taxRate", "TAX_RATE_READ_ONLY")
    ]
    res = save_lines(rep, quote, [line(plain), line(with_rate)], quote["latestRevision"]["version"])
    assert res.status_code == 200, res.text
    assert [r["taxRate"] for r in res.json()["lines"]] == ["10.00", f"{rates[0]['rate']}"]


def test_line_snapshot_does_not_change_when_catalog_changes(env: Env) -> None:
    rep, admin = env.user("A", "rep"), env.user("A", "admin")
    product = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep), lines=[line(product)])
    before = rep.get(revision_path(quote)).json()["lines"][0]
    current = admin.get(f"/api/v1/products/{product['id']}").json()
    res = admin.patch(
        f"/api/v1/products/{product['id']}",
        json={"name": "바뀐 상품명", "code": f"{product['code']}-X", "basePrice": "9999"},
        headers=if_match(current["version"]),
    )
    assert res.status_code == 200, res.text
    deactivate_product(env, "A", product)
    after = rep.get(revision_path(quote)).json()["lines"][0]
    snapshot = ("productCode", "productName", "uomCode", "unitPrice", "taxRate", "lineNet")
    assert {k: after[k] for k in snapshot} == {k: before[k] for k in snapshot}
    assert after["product"]["isActive"] is False and after["product"]["basePrice"] == "9999.0000"


def test_inactive_or_unsellable_product_is_rejected_for_new_lines_but_kept_lines_stay(
    env: Env,
) -> None:
    rep = env.user("A", "rep")
    kept = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep), lines=[line(kept)])
    rev = rep.get(revision_path(quote)).json()
    deactivate_product(env, "A", kept)
    unsellable = create_product(env, "A", isSellable=False)
    gone = create_product(env, "A")
    deactivate_product(env, "A", gone)
    bad = save_lines(rep, quote, [line(unsellable), line(gone)], rev["version"])
    assert bad.status_code == 422
    assert [(e["field"], e["code"]) for e in bad.json()["errors"]] == [
        ("lines[0].productId", "INACTIVE_PRODUCT"),
        ("lines[1].productId", "INACTIVE_PRODUCT"),
    ]
    # 기존 행(id + 같은 품목)은 비활성 품목이라도 유지할 수 있다 — 스냅샷·id 그대로
    old = rev["lines"][0]
    res = save_lines(rep, quote, [{**line(kept, "2"), "id": old["id"]}], rev["version"])
    assert res.status_code == 200, res.text
    (row,) = res.json()["lines"]
    assert row["id"] == old["id"] and row["quantity"] == "2.0000"
    assert row["productName"] == old["productName"]
    # id 없이 같은 품목을 넣으면 새 행 → 거부
    again = save_lines(rep, quote, [line(kept)], res.json()["version"])
    assert again.status_code == 422
    assert again.json()["errors"][0]["code"] == "INACTIVE_PRODUCT"
    unknown = rep.post(
        f"{QUOTES}/calculate",
        json={
            "lines": [
                {
                    "productId": "00000000-0000-0000-0000-000000000001",
                    "quantity": "1",
                    "unitPrice": "1",
                }
            ]
        },
    ).json()
    assert unknown["errors"][0] == {
        "field": "lines[0].productId",
        "code": "INVALID_VALUE",
        "message": "없는 품목입니다.",
    }


def test_calculate_with_revision_context_matches_save_for_kept_lines(env: Env) -> None:
    rep = env.user("A", "rep")
    kept = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep), lines=[line(kept)])
    old = rep.get(revision_path(quote)).json()["lines"][0]
    deactivate_product(env, "A", kept)
    body = {"lines": [{**line(kept), "id": old["id"]}]}
    no_ctx = rep.post(f"{QUOTES}/calculate", json=body).json()
    assert no_ctx["errors"][0]["code"] == "INACTIVE_PRODUCT"
    ctx = rep.post(
        f"{QUOTES}/calculate", json={**body, "quotationId": quote["id"], "revisionNo": 1}
    ).json()
    assert ctx["errors"] == [] and ctx["grandTotal"] == "1376"  # 1251 + 125
    other = env.user("A", "rep2")
    hidden = other.post(
        f"{QUOTES}/calculate", json={**body, "quotationId": quote["id"], "revisionNo": 1}
    ).json()
    assert hidden["errors"][0]["field"] == "quotationId"


# ---------------------------------------------------------------- 머리 정보·버전·DRAFT 규칙


def test_header_patch_recomputes_expires_at_and_rejects_past_dates(env: Env) -> None:
    rep = env.user("A", "rep")
    account = create_account(rep)
    contact = rep.post(
        "/api/v1/contacts", json={"accountId": account["id"], "name": "가상 담당자"}
    ).json()
    opp = create_opportunity(rep, account["id"], primaryContactId=contact["id"])
    quote = create_quotation(rep, opp)
    assert quote["contact"] == {"id": contact["id"], "name": "가상 담당자"}
    rev = quote["latestRevision"]
    bad = rep.patch(
        revision_path(quote), json={"validUntil": "2026-11-29"}, headers=if_match(rev["version"])
    )
    assert bad.status_code == 422
    assert bad.json()["errors"][0] == {
        "field": "validUntil",
        "code": "OUT_OF_RANGE",
        "message": "유효일은 오늘(기업 시간대) 이후여야 합니다.",
    }
    ok = rep.patch(
        revision_path(quote),
        json={"validUntil": "2026-11-30", "terms": "", "contactId": None},
        headers=if_match(rev["version"]),
    )
    assert ok.status_code == 200, ok.text
    body = ok.json()
    assert body["validUntil"] == "2026-11-30" and body["expiresAt"] == "2026-11-30T15:00:00Z"
    assert body["terms"] is None and body["version"] == rev["version"] + 1
    detail = rep.get(f"{QUOTES}/{quote['id']}").json()
    assert detail["contact"] is None and detail["expiresAt"] == "2026-11-30T15:00:00Z"
    null_date = rep.patch(
        revision_path(quote), json={"validUntil": None}, headers=if_match(body["version"])
    )
    assert null_date.status_code == 422 and null_date.json()["errors"][0]["code"] == "REQUIRED"
    other_contact = rep.post(
        "/api/v1/contacts", json={"accountId": create_account(rep)["id"], "name": "남의 담당자"}
    ).json()
    wrong = rep.patch(
        revision_path(quote),
        json={"contactId": other_contact["id"]},
        headers=if_match(body["version"]),
    )
    assert wrong.status_code == 409 and wrong.json()["code"] == "CONTACT_NOT_IN_ACCOUNT"


def test_line_save_if_match_conflict_and_missing_precondition(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep))
    v = quote["latestRevision"]["version"]
    assert save_lines(rep, quote, [line(product)], v).status_code == 200
    stale = save_lines(rep, quote, [line(product, "3")], v)
    assert stale.status_code == 412, stale.text
    assert stale.json()["code"] == "VERSION_CONFLICT" and stale.json()["currentVersion"] == v + 1
    missing = put(rep, f"{revision_path(quote)}/lines", {"lines": []})
    assert missing.status_code == 428
    # 같은 내용 재저장도 개정 version은 1 오른다(명시적 증가)
    same = save_lines(rep, quote, [line(product)], v + 1)
    assert same.status_code == 200 and same.json()["version"] == v + 2


def test_non_draft_or_old_revision_cannot_be_edited(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(rep, create_opportunity(rep), lines=[line(product)])
    set_revision_status(env, rep, quote["id"], 1, "PENDING_APPROVAL")
    rev = rep.get(revision_path(quote)).json()
    res = save_lines(rep, quote, [], rev["version"])
    assert res.status_code == 409 and res.json()["code"] == "QUOTATION_NOT_EDITABLE"
    assert res.json()["nextAction"] == "REVISE"
    patch = rep.patch(revision_path(quote), json={"terms": "x"}, headers=if_match(rev["version"]))
    assert patch.status_code == 409 and patch.json()["code"] == "QUOTATION_NOT_EDITABLE"
    actions = {a["action"]: a for a in rev["availableActions"]}
    assert actions["update"]["reasonCode"] == "QUOTATION_NOT_EDITABLE"
    # 반려 후 새 개정 → 개정 1은 이전 개정(NOT_LATEST_REVISION)
    set_revision_status(env, rep, quote["id"], 1, "REJECTED")
    detail = rep.get(f"{QUOTES}/{quote['id']}").json()
    revised = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 1, "reason": "가격 조정"},
        headers=if_match(detail["version"]),
    )
    assert revised.status_code == 200, revised.text
    old = rep.get(revision_path(quote)).json()
    stale = save_lines(rep, quote, [], old["version"])
    assert stale.status_code == 409 and stale.json()["code"] == "NOT_LATEST_REVISION"
    assert stale.json()["related"][0]["label"].endswith(" v2")
    assert {a["action"]: a["reasonCode"] for a in old["availableActions"]} == {
        "update": "NOT_LATEST_REVISION",
        "save-lines": "NOT_LATEST_REVISION",
        "revise": "NOT_LATEST_REVISION",
        # C-09 전이 행위(영업 담당자 권한: submit·send·accept·decline·withdraw — approve·reject는 권한 없음)
        "submit": "NOT_LATEST_REVISION",
        "send": "NOT_LATEST_REVISION",
        "accept": "NOT_LATEST_REVISION",
        "decline": "NOT_LATEST_REVISION",
        "withdraw": "NOT_LATEST_REVISION",
    }


def test_revise_copies_lines_and_numbers_revisions(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(
        rep, create_opportunity(rep), lines=[line(product, discountRate="10")], terms="조건"
    )
    detail = rep.get(f"{QUOTES}/{quote['id']}").json()
    draft = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 1, "reason": "x"},
        headers=if_match(detail["version"]),
    )
    assert draft.status_code == 409 and draft.json()["code"] == "INVALID_STATE_TRANSITION"
    blank = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 1, "reason": "   "},
        headers=if_match(detail["version"]),
    )
    assert blank.status_code == 422 and blank.json()["errors"][0]["code"] == "REASON_REQUIRED"
    set_revision_status(env, rep, quote["id"], 1, "WITHDRAWN")
    detail = rep.get(f"{QUOTES}/{quote['id']}").json()
    assert {a["action"]: a["enabled"] for a in detail["availableActions"]}["revise"] is True
    res = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 1, "reason": "고객 요청으로 재작성"},
        headers=if_match(detail["version"]),
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["latestRevisionNo"] == 2 and body["status"] == "DRAFT"
    assert body["quoteNumber"] == quote["quoteNumber"]
    new = body["latestRevision"]
    assert new["revisionNo"] == 2 and new["copiedFromRevisionNo"] == 1
    assert new["terms"] == "조건" and new["grandTotal"] == "1239"
    assert [r["productCode"] for r in new["lines"]] == [product["code"]]
    assert new["lines"][0]["id"] != quote["latestRevision"]["lines"][0]["id"]
    assert new["statusHistory"][0]["reason"] == "고객 요청으로 재작성"
    assert [(r["revisionNo"], r["status"], r["isLatest"]) for r in body["revisions"]] == [
        (2, "DRAFT", True),
        (1, "WITHDRAWN", False),
    ]
    revisions = rep.get(f"{QUOTES}/{quote['id']}/revisions").json()
    assert [r["revisionNo"] for r in revisions["items"]] == [2, 1]
    stale = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 1, "reason": "x"},
        headers=if_match(body["version"]),
    )
    assert stale.status_code == 409 and stale.json()["code"] == "NOT_LATEST_REVISION"
    old_if_match = rep.post(
        f"{QUOTES}/{quote['id']}/actions/revise",
        json={"fromRevisionNo": 2, "reason": "x"},
        headers=if_match(detail["version"]),
    )
    assert old_if_match.status_code == 412


# ---------------------------------------------------------------- 생성 거부 (계보·기회·고객)


def test_second_lineage_closed_opportunity_and_archived_account_are_rejected(env: Env) -> None:
    rep = env.user("A", "rep")
    opp = create_opportunity(rep)
    quote = create_quotation(rep, opp)
    again = rep.post(QUOTES, json={"opportunityId": opp["id"], "validUntil": VALID_UNTIL})
    assert again.status_code == 409 and again.json()["code"] == "SECOND_QUOTATION_LINEAGE"
    assert again.json()["related"] == [
        {"type": "quotation", "id": quote["id"], "label": quote["quoteNumber"]}
    ]
    opp_detail = rep.get(f"{OPPS}/{opp['id']}").json()
    assert opp_detail["relatedCounts"]["quotations"] == 1
    assert {a["action"]: a for a in opp_detail["availableActions"]}["create-quotation"] == {
        "action": "create-quotation",
        "enabled": False,
        "reasonCode": "SECOND_QUOTATION_LINEAGE",
    }

    lost = create_opportunity(rep)
    reason = raw(
        env,
        rep,
        "SELECT v.id FROM code_value v JOIN code_set s ON s.id = v.code_set_id "
        "WHERE s.code = 'LOSS_REASON' AND v.code = 'PRICE'",
    )[0][0]
    res = rep.post(
        f"{OPPS}/{lost['id']}/actions/lose",
        json={"lossReasonCode": str(reason)},
        headers=if_match(lost["version"]),
    )
    assert res.status_code == 200, res.text
    closed = rep.post(QUOTES, json={"opportunityId": lost["id"], "validUntil": VALID_UNTIL})
    assert closed.status_code == 409 and closed.json()["code"] == "INVALID_STATE_TRANSITION"
    lost_actions = {
        a["action"]: a for a in rep.get(f"{OPPS}/{lost['id']}").json()["availableActions"]
    }
    assert lost_actions["create-quotation"]["reasonCode"] == "INVALID_STATE_TRANSITION"

    archived = create_opportunity(rep)
    raw(
        env,
        rep,
        "UPDATE account SET status = 'ARCHIVED', archived_at = :t WHERE id = :id",
        {"t": T0, "id": UUID(archived["account"]["id"])},
    )
    res = rep.post(QUOTES, json={"opportunityId": archived["id"], "validUntil": VALID_UNTIL})
    assert res.status_code == 409 and res.json()["code"] == "ACCOUNT_ARCHIVED"
    fresh = create_opportunity(rep)
    assert {a["action"]: a for a in rep.get(f"{OPPS}/{fresh['id']}").json()["availableActions"]}[
        "create-quotation"
    ]["enabled"] is True


def test_create_validation_errors_come_back_together(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    opp = create_opportunity(rep)
    before = quote_sequence(env, rep)
    res = rep.post(
        QUOTES,
        json={
            "opportunityId": opp["id"],
            "validUntil": "2026-11-29",
            "lines": [line(product, "0"), line(product, taxRate="1")],
        },
    )
    assert res.status_code == 422, res.text
    assert [(e["field"], e["code"]) for e in res.json()["errors"]] == [
        ("validUntil", "OUT_OF_RANGE"),
        ("lines[0].quantity", "OUT_OF_RANGE"),
        ("lines[1].taxRate", "TAX_RATE_READ_ONLY"),
    ]
    assert quote_sequence(env, rep) == before  # 거부된 요청은 번호를 쓰지 않는다
    assert rep.get(QUOTES, opportunityId=opp["id"]).json()["total"] == 0


def test_quote_numbers_are_gapless_after_rejected_requests(env: Env) -> None:
    rep = env.user("B", "rep")
    first = create_quotation(rep, create_opportunity(rep))
    closed = rep.post(
        QUOTES, json={"opportunityId": first["opportunity"]["id"], "validUntil": VALID_UNTIL}
    )
    assert closed.status_code == 409
    second = create_quotation(rep, create_opportunity(rep))
    n1, n2 = (int(q["quoteNumber"].rsplit("-", 1)[1]) for q in (first, second))
    assert n2 == n1 + 1


# ---------------------------------------------------------------- 권한 범위·격리


def test_scope_other_rep_admin_and_other_company_cannot_see(env: Env) -> None:
    rep, rep2 = env.user("A", "rep"), env.user("A", "rep2")
    manager, admin = env.user("A", "manager"), env.user("A", "admin")
    other = env.user("B", "manager")
    opp = create_opportunity(rep)
    quote = create_quotation(rep, opp)
    path = f"{QUOTES}/{quote['id']}"
    hidden = rep2.get(path)
    assert hidden.status_code == 404
    assert other.get(path).json() | {"traceId": None} == hidden.json() | {"traceId": None}
    assert quote["id"] not in {i["id"] for i in rep2.get(QUOTES, pageSize="200").json()["items"]}
    assert quote["id"] not in {i["id"] for i in other.get(QUOTES, pageSize="200").json()["items"]}
    assert admin.get(path).status_code == 403  # 운영 관리자는 견적 권한이 없다
    assert admin.get(QUOTES).status_code == 403
    assert manager.get(path).status_code == 200
    # 영업 관리자는 남의 기회에도 견적을 만들 수 있고, 소유자는 기회 소유자다
    opp2 = create_opportunity(rep)
    made = create_quotation(manager, opp2)
    assert made["owner"]["id"] == str(rep.user_id)
    # 다른 담당자의 기회에는 만들 수 없다(범위 밖 404)
    opp3 = create_opportunity(rep)
    assert (
        rep2.post(QUOTES, json={"opportunityId": opp3["id"], "validUntil": VALID_UNTIL}).status_code
        == 404
    )
    # 고객 단건 relatedCounts.quotations — 조회자 범위, 운영 관리자는 null
    account_path = f"/api/v1/accounts/{opp['account']['id']}"
    assert rep.get(account_path).json()["relatedCounts"]["quotations"] == 1
    assert admin.get(account_path).json()["relatedCounts"]["quotations"] is None


def test_base_currency_change_guard_reports_quotations(env: Env) -> None:
    from chz_crm.modules.quotation.public import base_currency_change_guard

    rep = env.user("A", "rep")
    create_quotation(rep, create_opportunity(rep))
    rejection = env.run_as(
        rep.tenant, lambda s: base_currency_change_guard().check(s, company_id=rep.company_id)
    )
    assert rejection is not None and rejection.code == "BASE_CURRENCY_LOCKED"


def test_lines_are_physically_replaced_only_in_draft(env: Env) -> None:
    rep = env.user("A", "rep")
    product = create_product(env, "A")
    quote = create_quotation(
        rep, create_opportunity(rep), lines=[line(product), line(product, "2")]
    )
    rev = rep.get(revision_path(quote)).json()
    res = save_lines(rep, quote, [line(product, "3")], rev["version"])
    assert res.status_code == 200

    def count(s: Any) -> int:
        return len(
            s.scalars(
                select(QuotationLine.id).where(QuotationLine.revision_id == UUID(res.json()["id"]))
            ).all()
        )

    assert env.run_as(rep.tenant, count) == 1
