"""Lead API 요청·응답 모델 (api-conventions §2·§3·§5, dm §3.2 "Lead"). JSON은 camelCase.

- 상태·소유자는 PATCH로 바꾸지 않는다(행위 엔드포인트). Lead에는 요약(SUMMARY) 응답이 없다.
- 참조 요약 모델(`UserRef`·`CodeRef`·`AccountRefOut`·`ContactRef`·`AvailableAction`)은 고객 API와 같은
  스키마를 쓴다(`customer.public` 재노출) — OpenAPI 컴포넌트가 하나로 유지된다.
- 전환 입력의 영업기회 부분은 V3 기회 등록(`OpportunityCreateIn`)과 같은 필드·규칙(금액 `Money`, 기준 통화만).
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime
from typing import Annotated, Any, Literal, get_args
from uuid import UUID

from pydantic import Field

from chz_crm.modules.customer import public as customer
from chz_crm.modules.sales.application import lead_checks
from chz_crm.modules.sales.domain.lead_states import LeadStatus
from chz_crm.shared.api_model import (
    ApiModel,
    ApiRequest,
    AvailableAction,
    CodeRef,
    UserRef,
    VersionedModel,
)
from chz_crm.shared.decimals import Money

LeadStatusValue = Literal["NEW", "CONTACTING", "QUALIFIED", "CONVERTED", "DISQUALIFIED"]
assert set(get_args(LeadStatusValue)) == {s.value for s in LeadStatus}  # noqa: S101 - 선언 일치

# ---------------------------------------------------------------- 등록·수정


class LeadCreateIn(ApiRequest):
    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return lead_checks.semantic_errors(data, require_name=True)

    company_name: str = Field(min_length=1, max_length=200)
    contact_name: str | None = Field(default=None, min_length=1, max_length=100)
    email: str | None = Field(default=None, min_length=3, max_length=254)
    phone: str | None = Field(default=None, min_length=1, max_length=50)
    #: 유입 경로 코드값 id(코드셋 `LEAD_SOURCE`, 활성 값만). 조회: `GET /lookups/code-sets/LEAD_SOURCE/values`
    source_code: UUID | None = None
    #: 없으면 본인. 영업 담당자(OWN 범위)는 본인만 지정할 수 있다(403)
    owner_user_id: UUID | None = None


class LeadPatchIn(ApiRequest):
    """보낸 필드만 바꾼다. `null`은 값 지우기(`companyName`은 지울 수 없다). 열린 Lead만(아니면 409)."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return lead_checks.semantic_errors(data, require_name=False)

    company_name: str | None = Field(default=None, min_length=1, max_length=200)
    contact_name: str | None = Field(default=None, min_length=1, max_length=100)
    email: str | None = Field(default=None, min_length=3, max_length=254)
    phone: str | None = Field(default=None, min_length=1, max_length=50)
    source_code: UUID | None = None


class LeadDisqualifyIn(ApiRequest):
    #: 부적격 사유 코드값 id(코드셋 `DISQUALIFY_REASON`, 활성 값만)
    reason_code: UUID
    #: 사유 코드가 메모를 요구하면(`requiresNote`) 필수 — 없으면 422 `NOTE_REQUIRED`
    note: str | None = Field(default=None, min_length=1, max_length=1000)


class LeadReopenIn(ApiRequest):
    #: 재개 사유(필수, 감사에 남는다)
    reason: str = Field(min_length=1, max_length=500)


class LeadTransferIn(ApiRequest):
    owner_user_id: UUID


# ---------------------------------------------------------------- 전환 입력


class ConvertExistingAccount(ApiRequest):
    """기존 고객 재사용. 조회 범위(요약 포함) 안의 활성 고객만. 기존 값은 바꾸지 않는다."""

    mode: Literal["EXISTING"]
    account_id: UUID


class ConvertNewAccount(ApiRequest):
    """새 고객 생성. 고객 등록(`POST /accounts`)과 같은 규칙(중복 확인·사유·소유자 지정 권한)."""

    mode: Literal["NEW"]
    name: str = Field(min_length=1, max_length=200)
    #: 없으면 영업기회 소유자
    owner_user_id: UUID | None = None
    classification_code: UUID | None = None
    jurisdiction: customer.Jurisdiction | None = None
    registration_type: customer.RegistrationTypeCode | None = None
    registration_no: str | None = Field(default=None, min_length=1, max_length=50)
    website_domain: str | None = Field(default=None, min_length=1, max_length=2048)
    phone: str | None = Field(default=None, min_length=1, max_length=50)
    duplicate_override_reason: str | None = Field(default=None, min_length=1, max_length=500)


class ConvertExistingContact(ApiRequest):
    """기존 담당자 재사용. 전환 고객 소속의 **활성** 담당자만(아니면 409 `CONTACT_NOT_IN_ACCOUNT`)."""

    mode: Literal["EXISTING"]
    contact_id: UUID


class ConvertNewContact(ApiRequest):
    """새 담당자 생성(전환 고객 아래). `POST /contacts`와 같은 규칙."""

    mode: Literal["NEW"]
    name: str = Field(min_length=1, max_length=100)
    business_email: str | None = Field(default=None, min_length=3, max_length=254)
    business_phone: str | None = Field(default=None, min_length=1, max_length=50)
    job_title: str | None = Field(default=None, min_length=1, max_length=100)
    #: 없으면 영업기회 소유자
    owner_user_id: UUID | None = None


class ConvertOpportunity(ApiRequest):
    """새 영업기회. 시작 단계는 기본 파이프라인의 첫 진행 단계, 대표 담당자는 전환 담당자, 원본 Lead가 연결된다."""

    name: str = Field(min_length=1, max_length=200)
    #: 없으면 Lead 소유자(첫 요청에서 확정·저장). 영업 담당자는 본인만
    owner_user_id: UUID | None = None
    expected_amount: Money | None = None
    expected_close_date: date | None = None


ConvertAccount = Annotated[ConvertExistingAccount | ConvertNewAccount, Field(discriminator="mode")]
ConvertContact = Annotated[ConvertExistingContact | ConvertNewContact, Field(discriminator="mode")]


class LeadConvertIn(ApiRequest):
    """적격(QUALIFIED) Lead 전환. 고객·담당자는 재사용(`EXISTING`) 또는 생성(`NEW`), 영업기회는 항상 생성.

    같은 정규화 입력의 재요청은 첫 결과(200), 다른 입력은 409 `ALREADY_CONVERTED`(새 기록 없음)."""

    account: ConvertAccount
    contact: ConvertContact
    opportunity: ConvertOpportunity


# ---------------------------------------------------------------- 응답


class OpportunityRefOut(ApiModel):
    """영업기회 참조 요약 `{ id, name, opportunityNumber }` (api §5)."""

    id: UUID
    name: str
    opportunity_number: str


class LeadConversionOut(ApiModel):
    """전환 결과. 조회자 권한 범위 밖의 결과는 `null`(존재 노출 방지)."""

    converted_at: datetime
    account: customer.AccountRefOut | None
    contact: customer.ContactRef | None
    opportunity: OpportunityRefOut | None


class LeadItem(VersionedModel):
    """목록 항목."""

    id: UUID
    company_name: str
    contact_name: str | None
    email: str | None
    phone: str | None
    source: CodeRef | None
    status: LeadStatusValue
    owner: UserRef
    created_at: datetime
    updated_at: datetime


class LeadRelatedCounts(ApiModel):
    """탭 건수(api §5). 활동·Task 모듈(V4) 전에는 셀 수 없다 → `null`."""

    activities: int | None
    open_tasks: int | None


class LeadDetail(LeadItem):
    """단건. 응답 헤더 `ETag`."""

    disqualify_reason: CodeRef | None
    disqualify_note: str | None
    conversion: LeadConversionOut | None
    related_counts: LeadRelatedCounts
    available_actions: list[AvailableAction]
