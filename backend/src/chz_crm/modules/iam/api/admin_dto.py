"""시스템 관리 API 스키마 (V9, api-conventions §3·§3.1): 사용자·역할, 기업 설정, 공통 코드.

- 사용자 `id`는 `app_user.id`(= membership의 `user_id`)다. 응답 `version`은 membership 버전이고 사용자 수정·역할 배정·
  비활성/재활성이 모두 이 버전을 올린다(`If-Match`).
- 목록 항목에는 `availableActions`가 없다(단건에만).
- 응답에 비밀번호·해시는 없다. 요청의 `password`는 저장 전 Argon2id로 해시하고 어디에도 남기지 않는다.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import Field, SecretStr

from chz_crm.modules.iam.domain.rbac import RoleCode
from chz_crm.shared.api_model import (
    ApiModel,
    ApiRequest,
    AvailableAction,
    VersionedModel,
    raw_text,
)

_TRIMMED = r"^\S(.*\S)?$"
#: 단순 형식 검사(로컬@도메인.최상위). 정규화(공백 제거·소문자)는 서버가 한다.
_EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
MemberStatus = Literal["ACTIVE", "INACTIVE"]

# ------------------------------------------------------------------ 사용자·역할


class AdminRoleOut(ApiModel):
    code: RoleCode
    name: str


class AdminRoleList(ApiModel):
    """사용자 등록·역할 배정 폼의 역할 선택지(MVP 고정 세트 4종, 값 수가 작아 페이지 없음)."""

    items: list[AdminRoleOut]


class AdminUserItem(VersionedModel):
    id: UUID
    email: str
    display_name: str
    status: MemberStatus
    roles: list[RoleCode]
    last_login_at: datetime | None
    created_at: datetime
    deactivated_at: datetime | None


class AdminUserOut(AdminUserItem):
    """단건·생성·수정·역할 배정·상태 전환 응답. `availableActions`: update·assign-roles·deactivate·reactivate."""

    available_actions: list[AvailableAction]


class UserCreateIn(ApiRequest):
    email: str = Field(min_length=3, max_length=320, pattern=_EMAIL)
    display_name: str = Field(min_length=1, max_length=200, pattern=_TRIMMED)
    #: 초기 비밀번호(관리자가 정해 전달). 최소 12자. 응답·감사·로그에 남지 않는다.
    password: SecretStr = Field(min_length=12, max_length=1024)
    roles: list[RoleCode] = Field(min_length=1, max_length=4)


class UserPatchIn(ApiRequest):
    """보낸 필드만 바꾼다. 상태는 PATCH로 바꾸지 않는다(`actions/deactivate`·`actions/reactivate`)."""

    display_name: str | None = Field(default=None, min_length=1, max_length=200, pattern=_TRIMMED)


class UserRolesIn(ApiRequest):
    """역할을 이 목록으로 **바꾼다**(전체 교체). 중복은 한 번으로 본다."""

    roles: list[RoleCode] = Field(min_length=1, max_length=4)


class AdminUserPage(ApiModel):
    items: list[AdminUserItem]
    page: int
    page_size: int
    total: int


# ------------------------------------------------------------------ 기업 설정


class AdminCompanyOut(VersionedModel):
    id: UUID
    name: str
    #: ISO 4217. 금액 데이터(견적·영업기회)가 생기면 바꿀 수 없다(`BASE_CURRENCY_LOCKED`).
    base_currency: str
    #: 기준 통화의 표시 소수 자릿수(통화 테이블)
    base_currency_minor_unit: int
    timezone: str
    locale: str
    settings: dict[str, Any]
    available_actions: list[AvailableAction]


class CompanyPatchIn(ApiRequest):
    name: str | None = Field(default=None, min_length=1, max_length=200, pattern=_TRIMMED)
    base_currency: str | None = Field(
        default=None, min_length=3, max_length=3, pattern=r"^[A-Z]{3}$"
    )
    timezone: str | None = Field(default=None, min_length=1, max_length=64)

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        """스키마가 실패했을 때 DB 없이 판정되는 시간대 검사도 같은 422에 모은다."""
        tz = raw_text(data, "timezone")
        if tz is not None:
            try:
                ZoneInfo(tz)
            except ZoneInfoNotFoundError, ValueError, OSError:
                return [
                    (
                        "timezone",
                        "INVALID_CHOICE",
                        "알 수 없는 시간대입니다. IANA 이름(예: Asia/Seoul)을 입력해 주세요.",
                    )
                ]
        return []


# ------------------------------------------------------------------ 공통 코드


class AdminCodeSetOut(ApiModel):
    id: UUID
    code: str
    name: str
    #: 시스템 코드셋은 값의 `code`·`requiresNote` 변경·삭제가 안 된다(표시명·순서·사용 여부만)
    is_system: bool
    value_count: int


class AdminCodeSetList(ApiModel):
    items: list[AdminCodeSetOut]


class AdminCodeValueItem(VersionedModel):
    id: UUID
    code_set_id: UUID
    code: str
    label: str
    requires_note: bool
    sort_order: int
    is_active: bool
    is_system: bool


class AdminCodeValueOut(AdminCodeValueItem):
    """단건·생성·수정·활성/비활성 응답. `availableActions`: `update`·`activate`·`deactivate`·`delete`
    (`delete` 불가 사유: `SYSTEM_CODE_PROTECTED`·`CODE_IN_USE`)."""

    available_actions: list[AvailableAction]


class AdminCodeValueList(ApiModel):
    items: list[AdminCodeValueItem]


SortOrder = Annotated[int, Field(ge=0, le=100000)]


class CodeValueCreateIn(ApiRequest):
    code: str = Field(min_length=1, max_length=50, pattern=r"^[A-Z0-9_]+$")
    label: str = Field(min_length=1, max_length=100, pattern=_TRIMMED)
    requires_note: bool = False
    sort_order: SortOrder = 0


class CodeValuePatchIn(ApiRequest):
    code: str | None = Field(default=None, min_length=1, max_length=50, pattern=r"^[A-Z0-9_]+$")
    label: str | None = Field(default=None, min_length=1, max_length=100, pattern=_TRIMMED)
    requires_note: bool | None = None
    sort_order: SortOrder | None = None
