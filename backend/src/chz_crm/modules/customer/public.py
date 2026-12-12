"""customer 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

| 자리 | 구현 | 용도 |
|---|---|---|
| `ACCOUNT_ARCHIVE_GUARD` (rules §4) | Sales(열린 기회)·Quotation(미결 견적), 각 Task가 등록 | 보관 차단 → 409 |

- **보관 가드는 필수 훅이다**(V3에서 전환, PM 결정): 필수 판정은 "필수 구현 모듈 목록의 모듈이 모두 등록"
  (`HookPoint.required_providers`, rules §4). 목록은 `sales`·`quotation`(V6 C-09).
- 호출 규칙: 보관 트랜잭션이 `account FOR UPDATE`를 잡은 뒤 같은 세션으로 부른다(rules §3.2). 구현은 그 세션만 쓰고,
  자기 행을 잠가야 하면 전역 잠금 순서(account 다음)를 따른다.
- 고객 이벤트(`crm.customer.*`): 필수 훅 `CUSTOMER_CHANGED_HANDLER`(V7 C-12, 구현 = integration). 생성·연동 대상
  필드 변경·보관(비활성화)·재활성화 트랜잭션이 Account `version` 확정(flush) 뒤 같은 세션으로 부른다.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Literal, Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.customer.application.dto import AccountRefOut, ContactRef
from chz_crm.modules.iam import public as iam
from chz_crm.shared.api_model import AvailableAction
from chz_crm.shared.hooks import HookPoint, HookRegistry, HookRejection


@runtime_checkable
class AccountArchiveGuard(Protocol):
    """고객 보관을 막는 하류 상태(열린 기회·유효 미결 견적)가 있으면 `HookRejection`.

    `related`에는 정리할 거래를 `{"type", "id", "label"}`로 넣는다(조회자 권한 범위 밖은 넣지 않는다 — 호출 시
    `authorization`으로 거른다). 코드는 `ACCOUNT_HAS_OPEN_WORK`.
    """

    def check(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> HookRejection | None: ...


CustomerChangeKind = Literal["CREATED", "UPDATED", "DEACTIVATED"]


@dataclass(frozen=True)
class CustomerChanged:
    """고객(Account) 생성·연동 대상 변경·비활성화(보관) 사실 (integration-contract §3 `crm.customer.*`, V7 C-12).

    `account_version`은 이 변경이 커밋될 때의 Account `version`(이벤트 멱등 키 `account:{id}:v{version}`).
    `changed_fields`는 UPDATED에서만 — 연동 대상 필드의 계약 이름(`name`·`jurisdiction`·`registrationType`·
    `registrationNo`·`phone`·`website`·`addresses`·`status`). 분류·대표 담당자·소유자 변경은 대상이 아니다."""

    kind: CustomerChangeKind
    account_id: UUID
    account_version: int
    changed_fields: tuple[str, ...] = ()


@runtime_checkable
class CustomerChangedHandler(Protocol):
    """고객 변경을 같은 트랜잭션에서 받는다(rules §4 표 — Integration이 Outbox `crm.customer.*`를 기록).
    예외는 그대로 올려 고객 변경 트랜잭션 전체를 롤백한다."""

    def handle(self, session: Session, event: CustomerChanged) -> None: ...


#: 필수 훅(rules §4, v1.0.5): 미등록이면 앱이 시작되지 않는다 — 고객 이벤트 기록이 조용히 빠지지 않게.
CUSTOMER_CHANGED_HANDLER: HookPoint[CustomerChangedHandler] = HookPoint(
    "customer.CustomerChangedHandler",
    CustomerChangedHandler,
    required=True,
    required_providers=("integration",),
)


def account_event_snapshot(session: Session, account_id: UUID) -> dict[str, Any]:
    """`crm.customer.*` 페이로드의 `customer` 부분(integration-contract §3.2) — ERP 고객 ID(매핑) 제외.

    고객 식별·연락 대표값·주소만(담당자 개인정보·영업 메모·사용자 정의 필드 제외). 범위 검사 없음(변경 트랜잭션 안)."""
    from chz_crm.modules.customer.application.events import account_event_snapshot as snap

    return snap(session, account_id)


#: 필수 훅(V3, PM 결정): 필수 구현 모듈 목록의 모듈이 모두 등록해야 앱이 시작된다. V3 = `sales`(열린 기회),
#: V6 C-09 = `quotation`(유효 미결 견적).
ACCOUNT_ARCHIVE_GUARD: HookPoint[AccountArchiveGuard] = HookPoint(
    "customer.AccountArchiveGuard",
    AccountArchiveGuard,
    required=True,
    required_providers=("sales", "quotation"),
)


@runtime_checkable
class AccountRelatedCounter(Protocol):
    """고객 단건 `relatedCounts`의 하류 리소스 건수(api §5). 조회자 범위를 적용한 건수 — 같은 조회자가 관련 패널
    표준 필터로 목록을 불렀을 때의 `total`과 같다. 읽기 권한이 없으면 그 키는 `None`.

    키는 `AccountRelatedCounts`의 속성 이름(`open_opportunities`·`quotations`·`activities`·`open_tasks`).
    """

    def counts(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]: ...


#: 선택 훅(V3): 기회(V3)·견적(V6)·활동·Task(V4)가 자기 건수를 등록한다. 등록이 없는 키는 `null`.
ACCOUNT_RELATED_COUNTER: HookPoint[AccountRelatedCounter] = HookPoint(
    "customer.AccountRelatedCounter", AccountRelatedCounter
)


@runtime_checkable
class ContactRelatedCounter(Protocol):
    """담당자 단건 `relatedCounts`의 하류 리소스 건수(api §5, V4). 키는 `activities`. 조회자 범위를 적용한 건수 —
    `/activities?contactId={id}`와 같다. 읽기 권한이 없으면 `None`."""

    def counts(
        self, session: Session, *, contact_id: UUID, authorization: iam.Authorization
    ) -> Mapping[str, int | None]: ...


#: 선택 훅(V4): 활동 모듈이 담당자 활동 건수를 등록한다. 등록이 없으면 `null`.
CONTACT_RELATED_COUNTER: HookPoint[ContactRelatedCounter] = HookPoint(
    "customer.ContactRelatedCounter", ContactRelatedCounter
)


@runtime_checkable
class RelatedActionProvider(Protocol):
    """고객·담당자 단건 `availableActions`에 하류(활동·Task) 행위를 보탠다(api §3.1, V4-BE-b).

    상류가 이미 읽은 사실(상태)을 넘기므로 구현은 추가 조회가 필요 없다. 권한이 없는 행위는 목록에서 빼고, 규칙으로
    막힌 행위는 `enabled=False`와 사유 코드를 낸다.
    """

    def account_actions(
        self,
        session: Session,
        *,
        account_id: UUID,
        account_status: str,
        authorization: iam.Authorization,
    ) -> Sequence[AvailableAction]: ...

    def contact_actions(
        self,
        session: Session,
        *,
        contact_id: UUID,
        contact_status: str,
        account_status: str,
        authorization: iam.Authorization,
    ) -> Sequence[AvailableAction]: ...


#: 선택 훅(V4-BE-b): 활동 모듈이 `log-activity`·`add-task`를 등록한다. 등록이 없으면 두 행위는 나타나지 않는다.
RELATED_ACTION_PROVIDER: HookPoint[RelatedActionProvider] = HookPoint(
    "customer.RelatedActionProvider", RelatedActionProvider
)


@dataclass(frozen=True)
class AccountRef:
    """참조 요약 `account: { id, name, accountNumber }` (api §5)."""

    id: UUID
    name: str
    account_number: str
    status: str


def lock_linkable_account(session: Session, account_id: UUID) -> AccountRef:
    """새 연결(기회·활동·담당자·Lead 전환)의 대상 고객을 `account FOR SHARE`로 잠그고 활성인지 확인한다.

    없음·다른 기업 → 404, 보관 → 409 `ACCOUNT_ARCHIVED`(rules §3.2 "보관 고객에는 새 연결 금지").
    T-1: 이 트랜잭션에서 그 account 행을 갱신하지 않는다. 조회 범위(공유 고객)는 호출하는 쪽이 따로 확인한다.
    """
    from chz_crm.modules.customer.application import linking

    return linking.lock_linkable_account(session, account_id)


# ---------------------------------------------------------------- Lead 전환(sales)용 (V2 C-03)
# 생성은 고객·담당자 등록과 같은 서비스를 거친다(중복 규칙·소유자 지정 권한·감사·채번 그대로).

#: 관할·식별자 유형 열거값 (고객 등록 API와 같은 값)
Jurisdiction = Literal["KR"]
RegistrationTypeCode = Literal["BRN"]


@dataclass(frozen=True)
class LinkedContact:
    id: UUID
    account_id: UUID
    name: str
    status: str


@dataclass(frozen=True)
class NewAccount:
    """새 고객 입력(고객 등록 API `POST /accounts`의 필드와 같은 규칙). 소유자가 없으면 호출자 본인."""

    name: str
    owner_user_id: UUID | None = None
    classification_code: UUID | None = None
    jurisdiction: str | None = None
    registration_type: str | None = None
    registration_no: str | None = None
    website_domain: str | None = None
    phone: str | None = None
    duplicate_override_reason: str | None = None


@dataclass(frozen=True)
class NewContact:
    """새 담당자 입력(`POST /contacts`와 같은 규칙). 소유자가 없으면 호출자 본인."""

    name: str
    business_email: str | None = None
    business_phone: str | None = None
    job_title: str | None = None
    owner_user_id: UUID | None = None


def readable_account(
    session: Session, authorization: iam.Authorization, account_id: UUID
) -> AccountRef | None:
    """호출자의 고객 조회 범위(요약 포함) 안이면 참조, 아니면 None(없음·다른 기업·범위 밖을 구분하지 않는다)."""
    from chz_crm.modules.customer.application import conversion

    return conversion.readable_account(session, authorization, account_id)


def readable_contact(
    session: Session, authorization: iam.Authorization, contact_id: UUID
) -> LinkedContact | None:
    """호출자의 담당자 조회 범위(요약 포함) 안이면 참조, 아니면 None."""
    from chz_crm.modules.customer.application import conversion

    return conversion.readable_contact(session, authorization, contact_id)


def create_account(
    session: Session,
    authorization: iam.Authorization,
    new: NewAccount,
    *,
    allocate_number: Callable[[], str],
    hooks: HookRegistry | None,
) -> AccountRef:
    """고객 생성(등록 API와 같은 서비스). `hooks`: 고객 이벤트 필수 훅(`CUSTOMER_CHANGED_HANDLER`) 레지스트리.
    확정 키 중복 409 `DUPLICATE_ACCOUNT`·`DUPLICATE_REQUIRES_ADMIN`,
    약한 후보는 사유 필수(422 `REASON_REQUIRED`), 남의 소유 지정은 403, 비활성 소유자 409 `INACTIVE_ASSIGNEE`.
    소유자 `company_membership FOR SHARE`를 잡는다 — 잠금 순서상 호출자가 그 행을 먼저 잡아 두어야 한다."""
    from chz_crm.modules.customer.application import conversion

    return conversion.create_account(
        session, authorization, new, allocate_number=allocate_number, hooks=hooks
    )


def create_contact(
    session: Session, authorization: iam.Authorization, *, account_id: UUID, new: NewContact
) -> LinkedContact:
    """담당자 생성(등록 API와 같은 서비스). 고객은 조회 범위 안의 활성 고객(`account FOR SHARE`)."""
    from chz_crm.modules.customer.application import conversion

    return conversion.create_contact(session, authorization, account_id=account_id, new=new)


def check_linkable_contact(session: Session, *, account_id: UUID, contact_id: UUID) -> None:
    """새 연결(기회 대표 담당자 등)의 담당자가 그 고객 소속 활성(ACTIVE) 담당자인지 확인한다.

    아니면(없음·다른 기업·다른 고객·비활성) 409 `CONTACT_NOT_IN_ACCOUNT`(dm §3.2, A5). 담당자 비활성화는
    `account FOR UPDATE`를 잡으므로, 호출하는 쪽이 먼저 `lock_linkable_account`(`account FOR SHARE`)를 잡으면
    경합해도 비활성 담당자가 연결되지 않는다. 같은 트랜잭션에서 막 만든 담당자도 확인할 수 있다.
    """
    from chz_crm.modules.customer.application import linking

    linking.check_linkable_contact(session, account_id=account_id, contact_id=contact_id)


def is_active_contact_of(session: Session, *, account_id: UUID, contact_id: UUID) -> bool:
    """`check_linkable_contact`와 같은 판정(그 고객 소속 ACTIVE 담당자)이지만 거부 대신 bool — 입력 검증 오류를 다른
    필드 오류와 한 번에 모으는 쪽(견적 수락 증빙 422, V6 C-10)이 쓴다."""
    from sqlalchemy import select

    from chz_crm.modules.customer.infrastructure.models import Contact

    status = session.scalar(
        select(Contact.status).where(Contact.id == contact_id, Contact.account_id == account_id)
    )
    return status == "ACTIVE"


def account_commercial_snapshot(session: Session, account_id: UUID) -> dict[str, Any]:
    """ERP 수주 요청 상업 스냅샷의 `customer` 부분(integration-contract §3.2 `crm.sales_order.requested`).

    고객 식별 정보와 기본 청구·배송 주소만(담당자 연락처 등 개인정보는 넣지 않는다). 매핑(ERP 고객 ID)은 넣지 않는다 —
    전달 시점에 조회한다(V-17). 값은 JSON 그대로 해시 대상이다. 범위 검사 없음(수락 트랜잭션이 확인했다)."""
    from sqlalchemy import select

    from chz_crm.modules.customer.infrastructure.models import Account, AccountAddress

    account = session.get(Account, account_id)
    if account is None:  # pragma: no cover - 수락 트랜잭션 안에서 기회의 고객
        raise LookupError(account_id)
    addresses = session.scalars(
        select(AccountAddress)
        .where(AccountAddress.account_id == account_id)
        .order_by(AccountAddress.is_default.desc(), AccountAddress.id)
    ).all()

    def address(kind: str) -> dict[str, Any] | None:
        row = next((a for a in addresses if a.type == kind), None)
        if row is None:
            return None
        return {
            "line1": row.line1,
            "line2": row.line2,
            "city": row.city,
            "postalCode": row.postal_code,
            "country": row.country,
        }

    return {
        "crmId": str(account.id),
        "accountNumber": account.account_number,
        "name": account.name,
        "jurisdiction": account.jurisdiction,
        "registrationType": account.registration_type,
        "registrationNo": account.registration_no,
        "billingAddress": address("BILLING"),
        "shippingAddress": address("SHIPPING"),
    }


def account_refs(session: Session, ids: Sequence[UUID]) -> dict[UUID, AccountRefOut]:
    """고객 참조 요약 `{ id, name, accountNumber }`(api §5, 다른 리소스 응답 안의 참조). 범위 검사는 하지 않는다 —
    참조를 담는 리소스(예: 기회)의 범위가 이미 확인됐다. 없는 id·다른 기업 id는 빠진다."""
    from chz_crm.modules.customer.application import linking

    return linking.account_refs(session, ids)


def contact_refs(session: Session, ids: Sequence[UUID]) -> dict[UUID, ContactRef]:
    """담당자 참조 요약 `{ id, name }`. `account_refs`와 같은 규칙."""
    from chz_crm.modules.customer.application import linking

    return linking.contact_refs(session, ids)


def code_usage_guard() -> iam.CodeUsageGuard:
    """iam `CODE_USAGE_GUARD` 구현(고객 분류 `ACCOUNT_CLASS`). composition이 `customer`로 등록한다."""
    from chz_crm.modules.customer.application.code_usage import AccountCodeUsageGuard

    return AccountCodeUsageGuard()


__all__ = [
    "ACCOUNT_ARCHIVE_GUARD",
    "ACCOUNT_RELATED_COUNTER",
    "CONTACT_RELATED_COUNTER",
    "CUSTOMER_CHANGED_HANDLER",
    "RELATED_ACTION_PROVIDER",
    "AccountArchiveGuard",
    "AccountRef",
    "AccountRefOut",
    "AccountRelatedCounter",
    "ContactRef",
    "ContactRelatedCounter",
    "CustomerChangeKind",
    "CustomerChanged",
    "CustomerChangedHandler",
    "Jurisdiction",
    "LinkedContact",
    "NewAccount",
    "NewContact",
    "RegistrationTypeCode",
    "RelatedActionProvider",
    "account_commercial_snapshot",
    "account_event_snapshot",
    "account_refs",
    "check_linkable_contact",
    "code_usage_guard",
    "contact_refs",
    "create_account",
    "create_contact",
    "is_active_contact_of",
    "lock_linkable_account",
    "readable_account",
    "readable_contact",
]
