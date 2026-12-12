"""고객 변경 사실 → 필수 훅 `CUSTOMER_CHANGED_HANDLER` (integration-contract §3·§5.1, rules §4, V7 C-12).

customer는 integration을 import하지 않는다. 변경 서비스가 Account `version`을 확정(flush)한 뒤 `notify`를 부르면,
composition이 등록한 구현(integration)이 같은 트랜잭션에서 Outbox `crm.customer.*`를 기록한다. 예외는 그대로 올라가
고객 변경 전체가 롤백된다.

연동 대상 필드(`CustomerUpdated` 발행 조건, §3 표·§8 [가정]): 이름, 관할·등록 유형·등록번호, 대표 전화, 웹사이트,
주소, 상태. 분류 코드·대표 담당자·소유자·메모 변경은 대상이 아니다.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.customer.infrastructure.models import Account, AccountAddress
from chz_crm.shared.hooks import HookRegistry

#: 모델 속성 → 계약 필드 이름(§3.2 `customer`). 이 목록 밖 필드만 바뀌면 `crm.customer.updated`를 내지 않는다.
SYNCED_FIELDS: dict[str, str] = {
    "name": "name",
    "jurisdiction": "jurisdiction",
    "registration_type": "registrationType",
    "registration_no": "registrationNo",
    "phone": "phone",
    "website_domain": "website",
    "status": "status",
}
ADDRESSES = "addresses"


def changed_contract_fields(changed_attrs: Iterable[str], *, addresses: bool) -> tuple[str, ...]:
    names = [SYNCED_FIELDS[a] for a in SYNCED_FIELDS if a in set(changed_attrs)]
    if addresses:
        names.append(ADDRESSES)
    return tuple(names)


def account_event_snapshot(session: Session, account_id: UUID) -> dict[str, Any]:
    account = session.get(Account, account_id)
    if account is None:  # pragma: no cover - 변경 트랜잭션 안의 고객
        raise LookupError(account_id)
    addresses = session.scalars(
        select(AccountAddress)
        .where(AccountAddress.account_id == account_id)
        .order_by(AccountAddress.is_default.desc(), AccountAddress.id)
    ).all()
    return {
        "crmId": str(account.id),
        "accountNumber": account.account_number,
        "name": account.name,
        "jurisdiction": account.jurisdiction,
        "registrationType": account.registration_type,
        "registrationNo": account.registration_no,
        "status": account.status,
        "phone": account.phone,
        "website": account.website_domain,
        "addresses": [
            {
                "type": a.type,
                "line1": a.line1,
                "line2": a.line2,
                "city": a.city,
                "postalCode": a.postal_code,
                "country": a.country,
                "isDefault": a.is_default,
            }
            for a in addresses
        ],
    }


def notify(
    session: Session,
    hooks: HookRegistry | None,
    kind: str,
    account: Account,
    changed_fields: tuple[str, ...] = (),
) -> None:
    """`account.version`이 확정된 뒤(flush 후) 부른다. UPDATED인데 연동 대상 변경이 없으면 아무것도 하지 않는다."""
    from chz_crm.modules.customer.public import CUSTOMER_CHANGED_HANDLER, CustomerChanged

    if kind == "UPDATED" and not changed_fields:
        return
    if hooks is None:
        raise RuntimeError("훅 레지스트리 없이 고객을 바꿀 수 없다(CUSTOMER_CHANGED_HANDLER 필수)")
    event = CustomerChanged(
        kind=kind,  # type: ignore[arg-type]
        account_id=account.id,
        account_version=account.version,
        changed_fields=changed_fields,
    )
    for handler in hooks.implementations(CUSTOMER_CHANGED_HANDLER):
        handler.handle(session, event)
