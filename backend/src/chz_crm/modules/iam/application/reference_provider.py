"""`COMPANY_REFERENCE_PROVIDER` 구현 중 통화 부분 + 통화 자릿수 원본 로딩 (F-08 인수 조건 6).

- `/auth/me`의 `currencyMinorUnit`은 `currency` 테이블 값이다(`CurrencyReference`). 단계 목록은 sales 구현이 더한다
  (`sales.public`) — 결과는 합쳐진다.
- `load_currency_minor_units`: 앱 시작 시 `currency` 테이블을 읽어 `shared.decimals.set_currency_minor_units()`에
  넘길 값을 만든다(F-07의 금액 직렬화가 같은 원본을 쓴다).
"""

from __future__ import annotations

from collections.abc import Sequence
from uuid import UUID

from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.infrastructure.reference_models import Currency
from chz_crm.modules.iam.public import StageSummary


class CurrencyReference:
    """통화 자릿수는 `currency.minor_unit`. 단계 목록은 모른다(sales가 구현)."""

    def currency_minor_unit(self, session: Session, *, currency_code: str) -> int | None:
        currency = session.get(Currency, currency_code)
        return currency.minor_unit if currency is not None else None

    def stages(self, session: Session, *, company_id: UUID) -> Sequence[StageSummary]:
        return ()


def load_currency_minor_units(engine: Engine) -> dict[str, int]:
    """`currency` 테이블 전체(통화 코드 → minor unit). 런타임 역할로 읽는다(RLS 제외 전역 테이블)."""
    with Session(engine) as session:
        return {c.code: c.minor_unit for c in session.scalars(select(Currency))}
