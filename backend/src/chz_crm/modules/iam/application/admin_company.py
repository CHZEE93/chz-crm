"""기업 설정 관리 서비스 (V9): 조회·수정. 수정 가능 항목은 기업명·시간대·기준 통화뿐이다(screen-spec §9.6).

규칙은 기존 `reference_admin.update_company_settings`가 맡고(검증 → 기준 통화 가드 훅 `BASE_CURRENCY_CHANGE_GUARD`),
이 모듈은 필드 오류를 **한 번에 모아** 422로 돌려주고 규칙 위반을 API 오류로 옮긴다.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.application import reference_admin
from chz_crm.modules.iam.application.admin_users import invalid_many
from chz_crm.modules.iam.domain import reference_data as ref
from chz_crm.modules.iam.infrastructure.models import Company
from chz_crm.modules.iam.infrastructure.reference_models import Currency
from chz_crm.shared.audit import record_audit
from chz_crm.shared.errors import ApiError
from chz_crm.shared.hooks import HookRegistry

_FIELD = {"name": "name", "base_currency": "baseCurrency", "timezone": "timezone"}


@dataclass(frozen=True)
class CompanyView:
    company: Company
    minor_unit: int


def _not_found() -> ApiError:
    return ApiError(404, "NOT_FOUND", "Not Found")


def _view(session: Session, company: Company) -> CompanyView:
    currency = session.get(Currency, company.base_currency)
    return CompanyView(company, currency.minor_unit if currency is not None else 0)


def get_view(session: Session, *, company_id: UUID) -> CompanyView:
    company = session.get(Company, company_id)
    if company is None:
        raise _not_found()
    return _view(session, company)


def lock(session: Session, *, company_id: UUID) -> Company:
    company = session.scalars(
        select(Company).where(Company.id == company_id).with_for_update()
    ).one_or_none()
    if company is None:
        raise _not_found()
    return company


def update(
    session: Session, hooks: HookRegistry, company: Company, changes: dict[str, Any]
) -> CompanyView:
    errors: list[tuple[str, str, str]] = []
    for name in changes:
        if name not in _FIELD:
            errors.append((name, "UNKNOWN_FIELD", "수정할 수 없는 항목입니다."))
    if not changes:
        errors.append(("", "REQUIRED", "바꿀 항목을 하나 이상 보내 주세요."))
    for name, value in changes.items():
        if name in _FIELD and value is None:
            errors.append((_FIELD[name], "REQUIRED", "비울 수 없는 항목입니다."))
    if errors:
        raise invalid_many(errors)

    tz = changes.get("timezone")
    if tz is not None:
        try:
            ref.validate_timezone(tz)
        except ref.ReferenceDataError:
            errors.append(
                (
                    "timezone",
                    "INVALID_CHOICE",
                    "알 수 없는 시간대입니다. IANA 이름(예: Asia/Seoul)을 입력해 주세요.",
                )
            )
    currency = changes.get("base_currency")
    if currency is not None and currency != company.base_currency:
        if session.get(Currency, currency) is None:
            errors.append(("baseCurrency", "INVALID_CHOICE", "등록되지 않은 통화입니다."))
    if errors:
        raise invalid_many(errors)

    before = (company.name, company.base_currency, company.timezone)
    try:
        reference_admin.update_company_settings(
            session,
            hooks,
            company_id=company.id,
            name=changes.get("name"),
            base_currency=currency,
            timezone=tz,
        )
    except ref.ReferenceDataError as exc:
        if exc.code == ref.BASE_CURRENCY_LOCKED:
            raise ApiError(
                409,
                "BASE_CURRENCY_LOCKED",
                "Conflict",
                detail="견적·영업기회 등 금액 데이터가 있어 기준 통화를 바꿀 수 없습니다.",
            ) from None
        raise invalid_many([("", "INVALID_VALUE", exc.message)]) from None
    after = (company.name, company.base_currency, company.timezone)
    if after != before:
        record_audit(
            session,
            "company.update",
            entity_id=company.id,
            changes={
                name: (old, new)
                for name, old, new in zip(
                    ("name", "base_currency", "timezone"), before, after, strict=True
                )
            },
        )
    return _view(session, company)
