"""F-08 시드: 기업 생성 시드 함수·시스템 사용자·기업 격리·멱등·`/auth/me` 제공자·통화 자릿수 연결."""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import Engine, select, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from chz_crm.modules.iam.infrastructure.models import Company
from chz_crm.modules.iam.infrastructure.reference_models import (
    CodeSet,
    CodeValue,
    NumberSequence,
    TaxRate,
    UnitOfMeasure,
)
from chz_crm.modules.iam.public import ReferenceDataError, ensure_system_user
from chz_crm.modules.sales.infrastructure.models import Pipeline, PipelineStage
from chz_crm.provisioning import provision_company, seed_company
from chz_crm.shared import decimals
from chz_crm.shared.db import Database
from chz_crm.shared.tenancy import set_db_company_context
from tests.conftest import T0
from tests.f04.conftest import ME
from tests.f08.conftest import Seeded, create_account, login

SYSTEM_EMAIL = "system@system.crm.invalid"
TABLES = (
    "code_set",
    "code_value",
    "tax_rate",
    "unit_of_measure",
    "number_sequence",
    "pipeline",
    "pipeline_stage",
)
PASSWORD = "correct horse battery staple"  # 테스트용 가상 비밀번호


def snapshot(owner_engine: Engine, company_id: UUID) -> dict[str, list[tuple[Any, ...]]]:
    """한 기업의 기준 정보 전 행(ID·시각 포함). 시드 재실행이 같은 결과인지 비교한다."""
    with owner_engine.begin() as conn:
        set_db_company_context(conn, company_id)
        result = {
            t: [tuple(r) for r in conn.execute(text(f"SELECT * FROM {t} ORDER BY id"))]
            for t in TABLES
        }
        result["company"] = [tuple(r) for r in conn.execute(text("SELECT * FROM company"))]
        return result


def rows_of(database: Database, seeded: Seeded, company_id: UUID, model: type) -> list[Any]:
    return database.unit_of_work(now=T0, tenant=seeded.tenant(company_id)).run(
        lambda s: list(s.scalars(select(model)))
    )


# ---------------------------------------------------------------- 1. 시드 내용


def test_provision_seeds_reference_data(
    app_database: Database, seeded: Seeded, new_company: Callable[..., UUID]
) -> None:
    company_id = new_company("F08 시드 내용 가상기업")  # 채번 테스트가 바꾼 기업이 아니라 새 기업

    def read(s: Any) -> dict[str, Any]:
        return {
            "sets": {c.code: c for c in s.scalars(select(CodeSet))},
            "values": list(s.scalars(select(CodeValue))),
            "tax": list(s.scalars(select(TaxRate))),
            "units": list(s.scalars(select(UnitOfMeasure))),
            "stages": list(s.scalars(select(PipelineStage).order_by(PipelineStage.sort_order))),
            "pipelines": list(s.scalars(select(Pipeline))),
            "sequences": list(s.scalars(select(NumberSequence))),
            "company": s.get(Company, company_id),
        }

    data = app_database.unit_of_work(now=T0, tenant=seeded.tenant(company_id)).run(read)
    sets = data["sets"]
    assert set(sets) == {"LOSS_REASON", "DISQUALIFY_REASON", "LEAD_SOURCE", "ACCOUNT_CLASS"}
    assert sets["LOSS_REASON"].is_system and not sets["LEAD_SOURCE"].is_system
    set_codes = {s.id: s.code for s in sets.values()}
    note_required = {(set_codes[v.code_set_id], v.code) for v in data["values"] if v.requires_note}
    # 메모 필수 코드: 손실 사유·부적격 사유의 "기타"
    assert note_required == {("LOSS_REASON", "OTHER"), ("DISQUALIFY_REASON", "OTHER")}

    assert [(s.stage_key, s.category, s.allows_quote_send) for s in data["stages"]] == [
        ("QUALIFICATION", "OPEN", False),
        ("PROPOSAL", "OPEN", True),
        ("NEGOTIATION", "OPEN", True),
        ("WON", "WON", False),
        ("LOST", "LOST", False),
    ]
    assert len(data["pipelines"]) == 1 and data["pipelines"][0].is_default

    (tax,) = data["tax"]
    assert tax.rate == Decimal("10.00") and tax.is_default and tax.is_active
    assert {u.code for u in data["units"]} == {"EA", "SET", "BOX", "HOUR", "KG"}
    assert [(n.doc_type, n.year, n.next_value) for n in data["sequences"]] == [("CUSTOMER", 0, 1)]
    company = data["company"]
    assert company.base_currency == "KRW"
    assert company.settings == {"quotation_validity_days": 30}


def test_currency_table_krw_has_zero_minor_units(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        rows = dict(conn.execute(text("SELECT code, minor_unit FROM currency")).all())  # type: ignore[arg-type]
    assert rows["KRW"] == 0 and rows["USD"] == 2 and rows["JPY"] == 0


def test_seed_data_is_fictional(admin_engine: Engine, seeded: Seeded) -> None:
    """시드 값에 실제 도메인이 없다: 시스템 사용자 이메일은 예약 TLD `.invalid`, 기업 이름은 '가상기업'."""
    with admin_engine.connect() as conn:
        emails = [
            r[0]
            for r in conn.execute(
                text("SELECT email FROM app_user WHERE is_system AND email LIKE 'system@%'")
            )
        ]
        names = [
            r[0] for r in conn.execute(text("SELECT name FROM company WHERE name LIKE 'F08 %'"))
        ]
    assert emails == [SYSTEM_EMAIL]
    assert names and all("가상기업" in n for n in names)


# ---------------------------------------------------------------- 2. 기업 격리 (런타임 역할)


def test_each_company_sees_only_its_own_reference_data(
    app_database: Database, seeded: Seeded
) -> None:
    models = (CodeSet, CodeValue, TaxRate, UnitOfMeasure, NumberSequence, Pipeline, PipelineStage)
    for company_id in (seeded.company_a, seeded.company_b):
        for model in models:
            rows = rows_of(app_database, seeded, company_id, model)
            assert rows, model
            assert {r.company_id for r in rows} == {company_id}
        companies = app_database.unit_of_work(now=T0, tenant=seeded.tenant(company_id)).run(
            lambda s: list(s.scalars(select(Company)))
        )
        assert [c.id for c in companies] == [company_id]
    # 두 기업의 행은 서로 다른 행이다(같은 코드라도 ID가 다르다)
    ids_a = {r.id for r in rows_of(app_database, seeded, seeded.company_a, TaxRate)}
    ids_b = {r.id for r in rows_of(app_database, seeded, seeded.company_b, TaxRate)}
    assert ids_a.isdisjoint(ids_b)


def test_runtime_role_without_company_context_cannot_read_reference_tables(
    app_engine: Engine,
) -> None:
    for table in TABLES:
        with app_engine.connect() as conn, pytest.raises(DBAPIError) as exc:
            conn.execute(text(f"SELECT count(*) FROM {table}"))
        assert exc.value.orig.sqlstate == "42704"  # type: ignore[union-attr]


def test_runtime_role_cannot_modify_currency(app_engine: Engine) -> None:
    for stmt in (
        "UPDATE currency SET minor_unit = 3 WHERE code = 'KRW'",
        "INSERT INTO currency (code, minor_unit, name) VALUES ('ZZZ', 2, 'x')",
        "DELETE FROM currency WHERE code = 'KRW'",
    ):
        with app_engine.connect() as conn, pytest.raises(DBAPIError) as exc:
            conn.execute(text(stmt))
        assert exc.value.orig.sqlstate == "42501"  # type: ignore[union-attr]


# ---------------------------------------------------------------- 3. 멱등


def test_seed_rerun_is_idempotent_and_keeps_edits(
    owner_engine: Engine, new_company: Callable[..., UUID]
) -> None:
    company_id = new_company("F08 멱등 가상기업")
    before = snapshot(owner_engine, company_id)
    for _ in range(2):
        with owner_engine.begin() as conn:
            seed_company(conn, company_id=company_id, now=T0)
    assert snapshot(owner_engine, company_id) == before

    # 관리자가 바꾼 표시명은 재시드가 덮어쓰지 않는다. 지워진 시드 행만 다시 채운다.
    with owner_engine.begin() as conn:
        set_db_company_context(conn, company_id)
        conn.execute(
            text("UPDATE pipeline_stage SET label = '초기 접촉' WHERE stage_key = 'QUALIFICATION'")
        )
        conn.execute(text("DELETE FROM unit_of_measure WHERE code = 'KG'"))
    with owner_engine.begin() as conn:
        seed_company(conn, company_id=company_id, now=T0)
    after = snapshot(owner_engine, company_id)
    assert any("초기 접촉" in row for row in after["pipeline_stage"])
    assert len(after["pipeline_stage"]) == 5
    assert len(after["unit_of_measure"]) == len(before["unit_of_measure"])


def _loss_reasons(owner_engine: Engine, company_id: UUID) -> dict[str, tuple[str, int, bool, bool]]:
    """손실 사유 코드 → (표시명, 정렬, 활성, 메모 필수)."""
    with owner_engine.begin() as conn:
        set_db_company_context(conn, company_id)
        rows = conn.execute(
            text(
                "SELECT v.code, v.label, v.sort_order, v.is_active, v.requires_note "
                "FROM code_value v JOIN code_set s ON s.id = v.code_set_id "
                "WHERE s.code = 'LOSS_REASON'"
            )
        ).all()
    return {r[0]: (r[1], r[2], r[3], r[4]) for r in rows}


#: 요구사항 B4·QA 인수 기준 B의 6종 (V3 PM 결정)
LOSS_REASONS_V3 = {
    "PRICE": ("예산/가격", 10, True, False),
    "COMPETITOR": ("경쟁사", 20, True, False),
    "HOLD": ("프로젝트 보류·취소", 30, True, False),
    "MISMATCH": ("요구 불일치", 40, True, False),
    "NO_RESPONSE": ("무응답", 50, True, False),
    "OTHER": ("기타", 60, True, True),
}


def test_new_company_gets_six_loss_reasons(
    owner_engine: Engine, new_company: Callable[..., UUID]
) -> None:
    assert _loss_reasons(owner_engine, new_company("손실 사유 6종 가상기업")) == LOSS_REASONS_V3


def test_reseed_upgrades_first_loss_reason_set_and_deactivates_retired(
    owner_engine: Engine, new_company: Callable[..., UUID]
) -> None:
    """F-08 첫 판(가격·경쟁사 선정·예산 없음·시기 불일치·기타)으로 시드된 기업: 재시드하면 새 6종이 들어가고
    옛 코드(NO_BUDGET·TIMING)는 지우지 않고 비활성화한다. 관리자가 바꾼 표시명은 그대로, 다시 돌려도 같다."""
    company_id = new_company("손실 사유 첫 판 가상기업")
    with owner_engine.begin() as conn:  # 첫 판 상태로 되돌린다
        set_db_company_context(conn, company_id)
        set_id = conn.execute(
            text("SELECT id FROM code_set WHERE code = 'LOSS_REASON'")
        ).scalar_one()
        conn.execute(
            text(
                "DELETE FROM code_value WHERE code_set_id = :s AND code IN "
                "('HOLD', 'MISMATCH', 'NO_RESPONSE')"
            ),
            {"s": set_id},
        )
        conn.execute(
            text("UPDATE code_value SET label = '가격' WHERE code = 'PRICE' AND code_set_id = :s"),
            {"s": set_id},
        )
        # 관리자가 고친 표시명(첫 판 값이 아님)은 재시드가 덮어쓰지 않는다
        conn.execute(
            text(
                "UPDATE code_value SET label = '경쟁 업체' WHERE code = 'COMPETITOR' AND code_set_id = :s"
            ),
            {"s": set_id},
        )
        conn.execute(
            text("UPDATE code_value SET sort_order = 50 WHERE code = 'OTHER' AND code_set_id = :s"),
            {"s": set_id},
        )
        for order, (code, label) in enumerate(
            (("NO_BUDGET", "예산 없음"), ("TIMING", "시기 불일치")), 3
        ):
            conn.execute(
                text(
                    "INSERT INTO code_value (id, company_id, code_set_id, code, label, requires_note, "
                    "sort_order, is_active, created_at, updated_at, created_by, updated_by) "
                    "SELECT gen_random_uuid(), company_id, id, :code, :label, false, :ord, true, "
                    "created_at, updated_at, created_by, updated_by FROM code_set WHERE id = :s"
                ),
                {"code": code, "label": label, "ord": order * 10, "s": set_id},
            )
    first = _loss_reasons(owner_engine, company_id)
    assert first["TIMING"][2] and "HOLD" not in first

    with owner_engine.begin() as conn:
        seed_company(conn, company_id=company_id, now=T0)
    after = _loss_reasons(owner_engine, company_id)
    expected = {**LOSS_REASONS_V3, "COMPETITOR": ("경쟁 업체", 20, True, False)}
    assert {k: v for k, v in after.items() if k in expected} == expected
    # 옛 코드는 남아 있고 비활성(과거 기회의 표시 보존, 새 선택 불가)
    assert after["NO_BUDGET"] == ("예산 없음", 30, False, False)
    assert after["TIMING"] == ("시기 불일치", 40, False, False)

    before_rerun = snapshot(owner_engine, company_id)
    for _ in range(2):
        with owner_engine.begin() as conn:
            seed_company(conn, company_id=company_id, now=T0)
    assert snapshot(owner_engine, company_id) == before_rerun


def test_system_user_is_created_once(owner_engine: Engine, actor: UUID) -> None:
    with owner_engine.begin() as conn:
        again = ensure_system_user(conn, now=T0)
        count = conn.execute(
            text("SELECT count(*) FROM app_user WHERE email = :e"), {"e": SYSTEM_EMAIL}
        ).scalar_one()
    assert again == actor and count == 1


# ---------------------------------------------------------------- 4. 시스템 사용자는 로그인할 수 없다


def test_system_user_cannot_log_in(
    make_auth_app: Any, seeded: Seeded, owner_engine: Engine
) -> None:
    app = make_auth_app()
    # 시스템 사용자에게 기본 membership이 붙는 최악의 경우에도 로그인되지 않는다(비밀번호 없음·is_system)
    with owner_engine.begin() as conn:
        user_id = conn.execute(
            text("SELECT id FROM app_user WHERE email = :e"), {"e": SYSTEM_EMAIL}
        ).scalar_one()
        conn.execute(
            text(
                "INSERT INTO company_membership (id, company_id, user_id, status, is_default, "
                "created_at, updated_at) VALUES (gen_random_uuid(), :c, :u, 'ACTIVE', true, :t, :t) "
                "ON CONFLICT DO NOTHING"
            ),
            {"c": seeded.company_a, "u": user_id, "t": T0},
        )
    try:
        for password in ("correct horse battery staple", "system-system-system", "x" * 40):
            res = app.client.post(
                "/api/v1/auth/login", json={"email": SYSTEM_EMAIL, "password": password}
            )
            assert res.status_code == 401, res.text
            assert res.json()["code"] == "UNAUTHENTICATED"
    finally:
        with owner_engine.begin() as conn:
            conn.execute(text("DELETE FROM company_membership WHERE user_id = :u"), {"u": user_id})


def test_system_user_row(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        row = conn.execute(
            text("SELECT is_system, password_hash, status FROM app_user WHERE email = :e"),
            {"e": SYSTEM_EMAIL},
        ).one()
    assert tuple(row) == (True, None, "ACTIVE")


# ---------------------------------------------------------------- 5. 기준 통화 FK·입력 검증


def test_base_currency_fk(owner_engine: Engine) -> None:
    with pytest.raises(IntegrityError) as exc, owner_engine.begin() as conn:
        provision_company(conn, name="F08 잘못된 통화 가상기업", now=T0, base_currency="XXX")
    assert "fk_company_base_currency_currency" in str(exc.value)


def test_provision_rejects_invalid_timezone_and_locale(owner_engine: Engine) -> None:
    for kwargs in ({"timezone": "Mars/Olympus"}, {"locale": "한국어"}):
        with pytest.raises(ReferenceDataError) as exc, owner_engine.begin() as conn:
            provision_company(conn, name="F08 잘못된 설정 가상기업", now=T0, **kwargs)  # type: ignore[arg-type]
        assert exc.value.code == "INVALID_COMPANY_SETTINGS"


def test_provision_company_uses_given_timezone_and_locale(
    app_database: Database, seeded: Seeded
) -> None:
    company = app_database.unit_of_work(now=T0, tenant=seeded.tenant(seeded.company_b)).run(
        lambda s: s.get(Company, seeded.company_b)
    )
    assert company is not None and company.timezone == "Asia/Tokyo" and company.locale == "ja-JP"


# ---------------------------------------------------------------- 6. /auth/me 제공자·통화 자릿수 연결


def test_auth_me_returns_stages_and_minor_unit_from_reference_data(
    make_auth_app: Any, seeded: Seeded, owner_engine: Engine
) -> None:
    account = create_account(owner_engine, company_id=seeded.company_a)
    app = make_auth_app()
    assert login(app.client, account).status_code == 200
    body = app.client.get(ME).json()
    assert body["companySettings"] == {
        "baseCurrency": "KRW",
        "currencyMinorUnit": 0,
        "timezone": "Asia/Seoul",
        "locale": "ko-KR",
    }
    assert [(s["stageKey"], s["allowsQuoteSend"], s["category"]) for s in body["stages"]] == [
        ("QUALIFICATION", False, "OPEN"),
        ("PROPOSAL", True, "OPEN"),
        ("NEGOTIATION", True, "OPEN"),
        ("WON", False, "WON"),
        ("LOST", False, "LOST"),
    ]
    assert [s["sortOrder"] for s in body["stages"]] == [10, 20, 30, 40, 50]


def test_startup_links_currency_minor_units_to_currency_table(make_auth_app: Any) -> None:
    decimals.set_currency_minor_units({})  # 원본을 비운다
    try:
        with pytest.raises(Exception, match=r"지원하지 않는"):
            decimals.currency_minor_unit("KRW")
        app = make_auth_app()
        with app.client:  # lifespan 시작: currency 테이블 → set_currency_minor_units
            assert decimals.currency_minor_unit("KRW") == 0
            assert decimals.currency_minor_unit("USD") == 2
    finally:
        decimals.set_currency_minor_units({"KRW": 0, "USD": 2, "JPY": 0, "EUR": 2, "CNY": 2})


def _stage_labels(owner_engine: Engine, company_id: UUID) -> dict[str, str]:
    """단계 키 → 표시명."""
    with owner_engine.begin() as conn:
        set_db_company_context(conn, company_id)
        rows = conn.execute(text("SELECT stage_key, label FROM pipeline_stage")).all()
    return {r[0]: r[1] for r in rows}


#: 문서 용어(V3-BE-b): 고정 키 → 표시명
STAGE_LABELS_V3 = {
    "QUALIFICATION": "자격 확인",
    "PROPOSAL": "제안",
    "NEGOTIATION": "협상",
    "WON": "성공",
    "LOST": "실패",
}


def test_new_company_gets_document_stage_labels(
    owner_engine: Engine, new_company: Callable[..., UUID]
) -> None:
    assert _stage_labels(owner_engine, new_company("단계 표시명 가상기업")) == STAGE_LABELS_V3


def test_reseed_renames_first_edition_stage_labels_but_keeps_admin_edits(
    owner_engine: Engine, new_company: Callable[..., UUID]
) -> None:
    """첫 판(검증·수주·실주)으로 시드된 기업: 재시드하면 문서 용어로 바뀌고, 관리자가 고친 표시명은 그대로.
    다시 돌려도 같다."""
    company_id = new_company("단계 표시명 첫 판 가상기업")
    with owner_engine.begin() as conn:  # 첫 판 상태 + 관리자가 고친 표시명 1건
        set_db_company_context(conn, company_id)
        for key, label in (
            ("QUALIFICATION", "검증"),
            ("WON", "수주"),
            ("LOST", "실주"),
            ("NEGOTIATION", "조건 협의"),  # 관리자가 고친 값
        ):
            conn.execute(
                text("UPDATE pipeline_stage SET label = :l WHERE stage_key = :k"),
                {"l": label, "k": key},
            )
    assert _stage_labels(owner_engine, company_id)["WON"] == "수주"

    with owner_engine.begin() as conn:
        seed_company(conn, company_id=company_id, now=T0)
    expected = {**STAGE_LABELS_V3, "NEGOTIATION": "조건 협의"}
    assert _stage_labels(owner_engine, company_id) == expected

    before_rerun = snapshot(owner_engine, company_id)
    for _ in range(2):
        with owner_engine.begin() as conn:
            seed_company(conn, company_id=company_id, now=T0)
    assert snapshot(owner_engine, company_id) == before_rerun
    assert _stage_labels(owner_engine, company_id) == expected
