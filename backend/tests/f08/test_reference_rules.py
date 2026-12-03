"""F-08 기준 정보 규칙: 시스템 코드값 보호, 사용 중인 코드, 기업 설정 스키마 검증, 기준 통화 변경 제한."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import select

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam.infrastructure.models import Company
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.iam.public import (
    BASE_CURRENCY_CHANGE_GUARD,
    CODE_USAGE_GUARD,
    ReferenceDataError,
    delete_code_value,
    update_code_value,
    update_company_settings,
)
from chz_crm.shared.db import Database
from chz_crm.shared.hooks import HookRegistry, HookRejection
from tests.conftest import T0
from tests.f08.conftest import Seeded


class InUseGuard:
    """코드 사용 여부 대역: 지정한 (코드셋, 코드값 id)를 '사용 중'으로 답한다. 실제 업무 테이블은 PHASE 3."""

    def __init__(self, in_use: set[tuple[str, UUID]]) -> None:
        self.in_use = in_use

    def check(
        self, session: Any, *, code_set_code: str, code_value_id: UUID
    ) -> HookRejection | None:
        if (code_set_code, code_value_id) in self.in_use:
            return HookRejection("CODE_IN_USE", "사용 중")
        return None


class TransactionsExist:
    """거래 데이터 존재 대역(견적·기회 테이블은 PHASE 3)."""

    def __init__(self, exists: bool) -> None:
        self.exists = exists

    def check(self, session: Any, *, company_id: UUID) -> HookRejection | None:
        return HookRejection("HAS_TRANSACTIONS", "거래 데이터 있음") if self.exists else None


def value_id(
    database: Database, seeded: Seeded, company_id: UUID, set_code: str, code: str
) -> UUID:
    def find(s: Any) -> UUID:
        return s.scalars(
            select(CodeValue.id)
            .join(
                CodeSet,
                (CodeSet.company_id == CodeValue.company_id)
                & (CodeSet.id == CodeValue.code_set_id),
            )
            .where(CodeSet.code == set_code, CodeValue.code == code)
        ).one()

    return database.unit_of_work(now=T0, tenant=seeded.tenant(company_id)).run(find)


def code_value(database: Database, seeded: Seeded, company_id: UUID, vid: UUID) -> CodeValue | None:
    return database.unit_of_work(now=T0, tenant=seeded.tenant(company_id)).run(
        lambda s: s.get(CodeValue, vid)
    )


@pytest.fixture
def company(new_company: Callable[..., UUID]) -> UUID:
    return new_company("F08 규칙 가상기업")


# ---------------------------------------------------------------- 시스템 코드값 보호


def test_system_code_value_cannot_be_deleted_or_recoded_but_label_can_change(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    hooks = build_hook_registry()
    tenant = seeded.tenant(company)
    vid = value_id(app_database, seeded, company, "LOSS_REASON", "OTHER")
    uow = lambda: app_database.unit_of_work(now=T0, tenant=tenant)  # noqa: E731

    for kwargs in ({"code": "ELSE"}, {"requires_note": False}):
        with pytest.raises(ReferenceDataError) as exc:
            uow().run(lambda s, kw=kwargs: update_code_value(s, code_value_id=vid, **kw))
        assert exc.value.code == "SYSTEM_CODE_PROTECTED"
    with pytest.raises(ReferenceDataError) as exc:
        uow().run(lambda s: delete_code_value(s, hooks, code_value_id=vid))
    assert exc.value.code == "SYSTEM_CODE_PROTECTED"
    unchanged = code_value(app_database, seeded, company, vid)
    assert unchanged is not None and unchanged.code == "OTHER" and unchanged.requires_note is True

    # 표시명·정렬·활성은 바뀐다. 코드·requires_note를 같은 값으로 보내는 것은 변경이 아니다.
    uow().run(
        lambda s: update_code_value(
            s,
            code_value_id=vid,
            label="그 밖의 사유",
            code="OTHER",
            requires_note=True,
            sort_order=99,
            is_active=False,
        )
    )
    changed = code_value(app_database, seeded, company, vid)
    assert changed is not None
    assert (
        changed.label,
        changed.code,
        changed.requires_note,
        changed.sort_order,
        changed.is_active,
    ) == (
        "그 밖의 사유",
        "OTHER",
        True,
        99,
        False,
    )


def test_in_use_code_can_only_be_deactivated(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    hooks: HookRegistry = build_hook_registry()
    tenant = seeded.tenant(company)
    used = value_id(app_database, seeded, company, "LEAD_SOURCE", "WEB")
    unused = value_id(app_database, seeded, company, "LEAD_SOURCE", "EVENT")
    hooks.register(CODE_USAGE_GUARD, InUseGuard({("LEAD_SOURCE", used)}), provider="test")
    uow = lambda: app_database.unit_of_work(now=T0, tenant=tenant)  # noqa: E731

    with pytest.raises(ReferenceDataError) as exc:
        uow().run(lambda s: delete_code_value(s, hooks, code_value_id=used))
    assert exc.value.code == "CODE_IN_USE"
    assert code_value(app_database, seeded, company, used) is not None

    uow().run(lambda s: update_code_value(s, code_value_id=used, is_active=False))
    deactivated = code_value(app_database, seeded, company, used)
    assert deactivated is not None and deactivated.is_active is False

    # 사용 중이 아닌 비시스템 코드는 삭제된다
    uow().run(lambda s: delete_code_value(s, hooks, code_value_id=unused))
    assert code_value(app_database, seeded, company, unused) is None


def test_other_company_code_value_is_not_found(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    """다른 기업의 코드값 id로는 접근할 수 없다(없는 것과 같다)."""
    foreign = value_id(app_database, seeded, seeded.company_a, "LEAD_SOURCE", "WEB")
    with pytest.raises(ReferenceDataError) as exc:
        app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
            lambda s: update_code_value(s, code_value_id=foreign, label="탈취")
        )
    assert exc.value.code == "NOT_FOUND"
    still = code_value(app_database, seeded, seeded.company_a, foreign)
    assert still is not None and still.label != "탈취"


# ---------------------------------------------------------------- 기업 설정 스키마


def read_company(database: Database, seeded: Seeded, company_id: UUID) -> Company:
    company = database.unit_of_work(now=T0, tenant=seeded.tenant(company_id)).run(
        lambda s: s.get(Company, company_id)
    )
    assert company is not None
    return company


@pytest.mark.parametrize(
    "kwargs",
    [
        {"timezone": "Mars/Olympus"},
        {"timezone": "Asia/Seoul "},
        {"locale": "한국어"},
        {"locale": "x"},
        {"settings": {"quotation_validity_days": 0}},
        {"settings": {"quotation_validity_days": 366}},
        {"settings": {"quotation_validity_days": "thirty"}},
        {"settings": {"unknown_key": 1}},
        {"name": "  "},
    ],
)
def test_invalid_company_settings_are_rejected_and_nothing_changes(
    app_database: Database, seeded: Seeded, company: UUID, kwargs: dict[str, Any]
) -> None:
    hooks = build_hook_registry()
    before = read_company(app_database, seeded, company)
    with pytest.raises(ReferenceDataError) as exc:
        app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
            lambda s: update_company_settings(s, hooks, company_id=company, **kwargs)
        )
    assert exc.value.code == "INVALID_COMPANY_SETTINGS"
    after = read_company(app_database, seeded, company)
    assert (after.name, after.timezone, after.locale, after.settings) == (
        before.name,
        before.timezone,
        before.locale,
        before.settings,
    )


def test_valid_company_settings_update(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    hooks = build_hook_registry()
    app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
        lambda s: update_company_settings(
            s,
            hooks,
            company_id=company,
            timezone="Asia/Tokyo",
            locale="ja-JP",
            settings={"quotation_validity_days": 45},
        )
    )
    after = read_company(app_database, seeded, company)
    assert (after.timezone, after.locale, after.settings) == (
        "Asia/Tokyo",
        "ja-JP",
        {"quotation_validity_days": 45},
    )


def test_cannot_update_another_company(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    hooks = build_hook_registry()
    with pytest.raises(ReferenceDataError) as exc:
        app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
            lambda s: update_company_settings(s, hooks, company_id=seeded.company_a, name="탈취")
        )
    assert exc.value.code == "NOT_FOUND"


# ---------------------------------------------------------------- 기준 통화


def test_base_currency_changes_when_no_transactions(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    hooks = build_hook_registry()
    hooks.register(BASE_CURRENCY_CHANGE_GUARD, TransactionsExist(False), provider="test")
    app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
        lambda s: update_company_settings(s, hooks, company_id=company, base_currency="USD")
    )
    assert read_company(app_database, seeded, company).base_currency == "USD"


def test_base_currency_locked_when_transactions_exist(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    hooks = build_hook_registry()
    hooks.register(BASE_CURRENCY_CHANGE_GUARD, TransactionsExist(True), provider="test")
    with pytest.raises(ReferenceDataError) as exc:
        app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
            lambda s: update_company_settings(s, hooks, company_id=company, base_currency="USD")
        )
    assert exc.value.code == "BASE_CURRENCY_LOCKED"
    assert read_company(app_database, seeded, company).base_currency == "KRW"

    # 같은 통화로의 '변경'은 변경이 아니다 — 거래 데이터가 있어도 다른 설정은 바뀐다
    app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
        lambda s: update_company_settings(
            s, hooks, company_id=company, base_currency="KRW", locale="en-US"
        )
    )
    after = read_company(app_database, seeded, company)
    assert after.base_currency == "KRW" and after.locale == "en-US"


def test_unknown_base_currency_is_rejected(
    app_database: Database, seeded: Seeded, company: UUID
) -> None:
    hooks = build_hook_registry()
    with pytest.raises(ReferenceDataError) as exc:
        app_database.unit_of_work(now=T0, tenant=seeded.tenant(company)).run(
            lambda s: update_company_settings(s, hooks, company_id=company, base_currency="XXX")
        )
    assert exc.value.code == "CURRENCY_NOT_FOUND"
