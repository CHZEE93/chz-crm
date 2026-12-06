"""고객·담당자 API 요청·응답 모델 (api-conventions §2·§3·§5, dm §3.2). JSON은 camelCase.

- 응답은 접근 수준별로 모델이 다르다(D-11 A-1안): `*Item`/`*Detail`(FULL)과 `*Summary`(SUMMARY, 허용 필드만).
  SUMMARY에는 `version`·소유자·연락처 외 필드가 없다(본문 검사 대상).
- PATCH는 보낸 필드만 바꾸고 `null`은 값 지우기(api §5). 상태·소유자는 PATCH로 바꾸지 않는다(행위 엔드포인트).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field

from chz_crm.modules.customer.application import inputs
from chz_crm.shared.api_model import (
    ApiModel,
    ApiRequest,
    AvailableAction,
    CodeRef,
    UserRef,
    VersionedModel,
)

#: 관할·식별자 유형 열거값 — `domain.normalization.REGISTRATION_TYPES`와 같아야 한다(테스트로 확인)
Jurisdiction = Literal["KR"]
RegistrationTypeCode = Literal["BRN"]
AccountStatus = Literal["ACTIVE", "ARCHIVED"]
ContactStatus = Literal["ACTIVE", "INACTIVE"]
AddressType = Literal["BILLING", "SHIPPING", "OTHER"]
DuplicateSignal = Literal["REGISTRATION_NO", "NAME", "WEBSITE_DOMAIN", "PHONE"]

MAX_ADDRESSES = 20

# ---------------------------------------------------------------- 공통 참조 요약


class ContactRef(ApiModel):
    id: UUID
    name: str


class AccountRefOut(ApiModel):
    """참조 요약 `account: { id, name, accountNumber }` (api §5)."""

    id: UUID
    name: str
    account_number: str


# ---------------------------------------------------------------- 주소


class AddressIn(ApiRequest):
    type: AddressType
    line1: str = Field(min_length=1, max_length=200)
    line2: str | None = Field(default=None, max_length=200)
    city: str | None = Field(default=None, max_length=100)
    postal_code: str | None = Field(default=None, max_length=20)
    #: ISO 3166-1 alpha-2 (대문자)
    country: str = Field(pattern=r"^[A-Z]{2}$")
    #: 유형별 기본 주소는 하나
    is_default: bool = False


class AddressOut(ApiModel):
    id: UUID
    type: AddressType
    line1: str
    line2: str | None
    city: str | None
    postal_code: str | None
    country: str
    is_default: bool


# ---------------------------------------------------------------- Account


class AccountCreateIn(ApiRequest):
    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.semantic_errors(
            data,
            require_name=True,
            registration_fields=True,
            domain_field=True,
            phone_key="phone",
        )

    name: str = Field(min_length=1, max_length=200)
    #: 없으면 본인. 영업 담당자(OWN 범위)는 본인만 지정할 수 있다(403)
    owner_user_id: UUID | None = None
    #: 고객 분류 코드값 id(코드셋 `ACCOUNT_CLASS`, 활성 값만)
    classification_code: UUID | None = None
    #: 등록번호 3칸은 함께 보내거나 함께 비운다
    jurisdiction: Jurisdiction | None = None
    registration_type: RegistrationTypeCode | None = None
    registration_no: str | None = Field(default=None, min_length=1, max_length=50)
    #: 웹 주소 또는 도메인(서버가 도메인으로 정규화)
    website_domain: str | None = Field(default=None, min_length=1, max_length=2048)
    phone: str | None = Field(default=None, min_length=1, max_length=50)
    addresses: list[AddressIn] = Field(default_factory=list, max_length=MAX_ADDRESSES)
    #: 접근 가능한 약한 중복 후보가 있을 때 필수(없으면 422 `REASON_REQUIRED`). 감사에 남는다
    duplicate_override_reason: str | None = Field(default=None, min_length=1, max_length=500)


class AccountPatchIn(ApiRequest):
    """보낸 필드만 바꾼다. `null`은 값 지우기(`name`은 지울 수 없다). `addresses`는 목록 전체 교체."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.semantic_errors(
            data,
            require_name=False,
            domain_field=True,
            phone_key="phone",
        )

    name: str | None = Field(default=None, min_length=1, max_length=200)
    classification_code: UUID | None = None
    jurisdiction: Jurisdiction | None = None
    registration_type: RegistrationTypeCode | None = None
    registration_no: str | None = Field(default=None, min_length=1, max_length=50)
    website_domain: str | None = Field(default=None, min_length=1, max_length=2048)
    phone: str | None = Field(default=None, min_length=1, max_length=50)
    #: 같은 고객 소속의 활성 담당자만(아니면 409 `CONTACT_NOT_IN_ACCOUNT`). `null`이면 해제
    primary_contact_id: UUID | None = None
    addresses: list[AddressIn] | None = Field(default=None, max_length=MAX_ADDRESSES)


class TransferIn(ApiRequest):
    owner_user_id: UUID


class ReasonIn(ApiRequest):
    """사유가 필수인 행위(담당자 비활성화·재활성). 비어 있거나 공백뿐이면 422 `REASON_REQUIRED`."""

    reason: str = Field(max_length=500)


class AccountSummary(ApiModel):
    """다른 담당자의 활성 고객 요약(고객 코드·표시명·활성). 편집·이력·거래는 없다."""

    access_level: Literal["SUMMARY"]
    id: UUID
    account_number: str
    name: str
    status: AccountStatus


class AccountItem(VersionedModel):
    """목록 항목(FULL)."""

    access_level: Literal["FULL"]
    id: UUID
    account_number: str
    name: str
    status: AccountStatus
    classification: CodeRef | None
    owner: UserRef
    website_domain: str | None
    phone: str | None
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


class AccountRelatedCounts(ApiModel):
    """탭 건수(조회자 범위 적용, api §5). 그 리소스 읽기 권한이 없거나 아직 없는 모듈이면 `null`."""

    contacts: int | None
    open_opportunities: int | None
    quotations: int | None
    activities: int | None
    open_tasks: int | None


class AccountDetail(AccountItem):
    """단건(FULL). 응답 헤더 `ETag`."""

    jurisdiction: Jurisdiction | None
    registration_type: RegistrationTypeCode | None
    registration_no: str | None
    registration_no_normalized: str | None
    primary_contact: ContactRef | None
    addresses: list[AddressOut]
    related_counts: AccountRelatedCounts
    available_actions: list[AvailableAction]


# ---------------------------------------------------------------- 중복 후보


class DuplicateCandidate(ApiModel):
    """접근 가능한 후보: 표시명·고객 코드·활성 여부·일치 신호 유형(+ 열기용 id)만 (dm §3.2, PM 조정 1)."""

    id: UUID
    account_number: str
    name: str
    active: bool
    signals: list[DuplicateSignal]


class AccountDuplicateCheckOut(ApiModel):
    """`GET /accounts/duplicate-candidates`. 접근 제한 후보는 행·건수·식별 정보 없이 `restrictedMatch`와 안내 문구만."""

    #: 등록번호를 보냈으면 정규화 결과
    registration_no_normalized: str | None
    #: 접근 가능한 고객과 확정 키가 같다(생성 불가, 409 `DUPLICATE_ACCOUNT`)
    firm_key_conflict: bool
    #: 접근 가능한 약한 후보가 있어 생성하려면 `duplicateOverrideReason`이 필요하다
    override_reason_required: bool
    candidates: list[DuplicateCandidate]
    #: 접근 제한 후보가 있다(운영 관리자 확인 필요). 건수·신호는 알려 주지 않는다
    restricted_match: bool
    restricted_message: str | None


# ---------------------------------------------------------------- Contact


class ContactCreateIn(ApiRequest):
    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.semantic_errors(
            data,
            require_name=True,
            phone_key="businessPhone",
            email_key="businessEmail",
        )

    #: 소속 고객(생성 후 변경 불가). 활성 고객만(보관이면 409 `ACCOUNT_ARCHIVED`)
    account_id: UUID
    name: str = Field(min_length=1, max_length=100)
    business_email: str | None = Field(default=None, min_length=3, max_length=254)
    business_phone: str | None = Field(default=None, min_length=1, max_length=50)
    job_title: str | None = Field(default=None, min_length=1, max_length=100)
    #: 없으면 본인. 영업 담당자(OWN 범위)는 본인만
    owner_user_id: UUID | None = None


class ContactPatchIn(ApiRequest):
    """보낸 필드만 바꾼다(`name`은 지울 수 없다). 소속 고객(`accountId`)은 바꿀 수 없다(V-20)."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.semantic_errors(
            data,
            require_name=False,
            phone_key="businessPhone",
            email_key="businessEmail",
        )

    name: str | None = Field(default=None, min_length=1, max_length=100)
    business_email: str | None = Field(default=None, min_length=3, max_length=254)
    business_phone: str | None = Field(default=None, min_length=1, max_length=50)
    job_title: str | None = Field(default=None, min_length=1, max_length=100)


class ContactSummary(ApiModel):
    """다른 담당자의 활성 담당자 요약(이름·업무 이메일·업무 전화)."""

    access_level: Literal["SUMMARY"]
    id: UUID
    name: str
    business_email: str | None
    business_phone: str | None


class ContactItem(VersionedModel):
    access_level: Literal["FULL"]
    id: UUID
    account: AccountRefOut
    name: str
    business_email: str | None
    business_phone: str | None
    job_title: str | None
    status: ContactStatus
    owner: UserRef
    created_at: datetime
    updated_at: datetime


class ContactRelatedCounts(ApiModel):
    """Contact 탭 건수(api §5). 활동 모듈 전에는 `null`."""

    activities: int | None


class ContactDetail(ContactItem):
    related_counts: ContactRelatedCounts
    available_actions: list[AvailableAction]


class ContactDuplicateCandidate(ApiModel):
    """같은 고객 안의 같은 업무 이메일(등록은 허용, A3). 요약 필드만."""

    id: UUID
    name: str
    business_email: str | None


class ContactDuplicateCheckOut(ApiModel):
    candidates: list[ContactDuplicateCandidate]
