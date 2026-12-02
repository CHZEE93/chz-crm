"""기준 정보 규칙: 시스템 코드값 보호·사용 중 코드·기업 설정 검증 (F-08 인수 조건 4·5).

관리 API·화면은 이 Task 범위 밖이다. 이 서비스는 그 API가 부를 규칙 계층이다(호출하는 쪽 트랜잭션 안에서 실행).
위반은 `ReferenceDataError(code, message)`로 올린다 — Unit of Work가 전체 롤백한다.

- **시스템 코드값**(`code_set.is_system`): 삭제·`code`·`requires_note` 변경 거부. 표시명·정렬·활성은 변경 가능.
- **사용 중인 코드**: 삭제 거부(비활성화만). 사용 여부는 동기 훅 `CODE_USAGE_GUARD`로 하류가 알려 준다 — 코드를 쓰는
  업무 테이블(Lead·Opportunity 등)이 PHASE 3에 생기므로 지금은 검사 자리와 테스트용 대역이다.
- **기업 설정**: 시간대·로캘·`settings`는 스키마 검증. 기준 통화는 통화 테이블에 있어야 하고, **거래 데이터가 있으면**
  바꿀 수 없다(`BASE_CURRENCY_CHANGE_GUARD` 훅 — 견적·기회가 생기면 하류가 구현. 지금은 자리와 테스트용 대역).
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.iam.domain import reference_data as ref
from chz_crm.modules.iam.infrastructure.models import Company
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue, Currency
from chz_crm.modules.iam.public import BASE_CURRENCY_CHANGE_GUARD, CODE_USAGE_GUARD
from chz_crm.shared.hooks import HookRegistry
from chz_crm.shared.tenancy import require_tenant

_UNSET: Any = object()


def _load_code_value(session: Session, code_value_id: UUID) -> tuple[CodeValue, CodeSet]:
    value = session.get(CodeValue, code_value_id)
    code_set = session.get(CodeSet, value.code_set_id) if value is not None else None
    if value is None or code_set is None:
        raise ref.ReferenceDataError(ref.NOT_FOUND, "코드값이 없다")
    return value, code_set


def update_code_value(
    session: Session,
    *,
    code_value_id: UUID,
    label: str | None = None,
    code: str | None = None,
    requires_note: bool | None = None,
    sort_order: int | None = None,
    is_active: bool | None = None,
) -> CodeValue:
    """코드값 변경. 시스템 코드셋의 값은 `label`·`sort_order`·`is_active`만 바뀐다."""
    value, code_set = _load_code_value(session, code_value_id)
    if code_set.is_system:
        if code is not None and code != value.code:
            raise ref.ReferenceDataError(
                ref.SYSTEM_CODE_PROTECTED,
                f"시스템 코드값의 코드는 바꿀 수 없다: {code_set.code}.{value.code}",
            )
        if requires_note is not None and requires_note != value.requires_note:
            raise ref.ReferenceDataError(
                ref.SYSTEM_CODE_PROTECTED,
                f"시스템 코드값의 requires_note는 바꿀 수 없다: {code_set.code}.{value.code}",
            )
    if label is not None:
        value.label = label
    if code is not None:
        value.code = code
    if requires_note is not None:
        value.requires_note = requires_note
    if sort_order is not None:
        value.sort_order = sort_order
    if is_active is not None:
        value.is_active = is_active
    session.flush()
    return value


def delete_code_value(session: Session, hooks: HookRegistry, *, code_value_id: UUID) -> None:
    """코드값 삭제. 시스템 코드값·사용 중인 코드는 거부한다(사용 중이면 비활성화만)."""
    value, code_set = _load_code_value(session, code_value_id)
    if code_set.is_system:
        raise ref.ReferenceDataError(
            ref.SYSTEM_CODE_PROTECTED,
            f"시스템 코드값은 삭제할 수 없다: {code_set.code}.{value.code}",
        )
    rejections = hooks.run_guards(
        CODE_USAGE_GUARD,
        lambda guard: guard.check(session, code_set_code=code_set.code, code_value_id=value.id),
    )
    if rejections:
        raise ref.ReferenceDataError(
            ref.CODE_IN_USE, f"사용 중인 코드는 비활성화만 할 수 있다: {code_set.code}.{value.code}"
        )
    session.delete(value)
    session.flush()


def update_company_settings(
    session: Session,
    hooks: HookRegistry,
    *,
    company_id: UUID,
    name: str | None = None,
    base_currency: str | None = None,
    timezone: str | None = None,
    locale: str | None = None,
    settings: Any = _UNSET,
) -> Company:
    """기업 설정 변경(검증 포함). 기업 컨텍스트의 기업만 바꿀 수 있다.

    기업 설정 변경 API(PATCH, `If-Match`)는 별도 Task다 — `company`에 `version`을 추가하는 것도 그 Task다.
    """
    if require_tenant(session).company_id != company_id:
        raise ref.ReferenceDataError(ref.NOT_FOUND, "기업이 없다")
    company = session.get(Company, company_id)
    if company is None:
        raise ref.ReferenceDataError(ref.NOT_FOUND, "기업이 없다")

    # 모두 검증한 뒤 반영한다(일부만 바뀐 채 남지 않게)
    new_timezone = ref.validate_timezone(timezone) if timezone is not None else None
    new_locale = ref.validate_locale(locale) if locale is not None else None
    new_settings = ref.validate_settings(settings) if settings is not _UNSET else None
    if name is not None and not name.strip():
        raise ref.ReferenceDataError(ref.INVALID_COMPANY_SETTINGS, "기업 이름이 비어 있다")
    if base_currency is not None and base_currency != company.base_currency:
        if session.get(Currency, base_currency) is None:
            raise ref.ReferenceDataError(
                ref.CURRENCY_NOT_FOUND, f"등록되지 않은 통화: {base_currency}"
            )
        rejections = hooks.run_guards(
            BASE_CURRENCY_CHANGE_GUARD, lambda guard: guard.check(session, company_id=company_id)
        )
        if rejections:
            raise ref.ReferenceDataError(
                ref.BASE_CURRENCY_LOCKED, "거래 데이터가 있어 기준 통화를 바꿀 수 없다"
            )
        company.base_currency = base_currency

    if name is not None:
        company.name = name
    if new_timezone is not None:
        company.timezone = new_timezone
    if new_locale is not None:
        company.locale = new_locale
    if new_settings is not None:
        company.settings = new_settings
    session.flush()
    return company
