"""견적 API 요청·응답 모델 (api-conventions §3·§4·§5, data-model §1.4·§3.3, V6 C-08). JSON은 camelCase.

금액 표기 (api §3 calculate·§5): 금액 필드는 **Decimal 문자열**(통화 자릿수 고정, KRW `"1126"`, USD `"0.12"`)이고 통화는
응답의 `currency` 하나로 함께 준다 — 금액마다 `{amount, currency}`로 감싸지 않는다. 수량·단가는 소수 4자리, 율은 2자리.

행 입력(`QuotationLineIn`)은 저장(`PUT …/lines`)과 미리보기(`POST /quotations/calculate`)가
**같은 모델·같은 검증 함수**를 쓴다. 수량·단가·할인율은 스키마 단계에서 형식을 검사하지 않고
(문자열 스키마만 광고) 금액 모듈이 필드 오류로 돌려준다 — 그래서 calculate는 잘못된 행이 있어도
200 + `errors[]`로, 저장은 같은 `errors[]`로 422를 낸다(api §3).

- **행 세율은 읽기 전용**(오너 결정, dm §1.3): 서버가 품목 기본 세율(없으면 기업 기본 세율)로 채운다. 요청 행에
  `taxRate`가 있으면 그 행의 `lines[i].taxRate`에 422 `TAX_RATE_READ_ONLY`(calculate는 같은 오류를 200 `errors[]`로).
- 행 `id`(기존 행)가 있고 품목이 같으면 그 행의 스냅샷(코드·명칭·단위·세율)을 유지한다 — 개정 복사로 들어온 비활성
  품목도 그대로 저장할 수 있다(제출은 C-09가 막는다). `id`가 없거나 품목이 바뀐 행은 새 행: 활성·선택 가능 품목만
  (`INACTIVE_PRODUCT`), 스냅샷은 지금의 카탈로그 값.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from datetime import date, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import ConfigDict, Field, WithJsonSchema, model_validator

from chz_crm.modules.customer.public import AccountRefOut, ContactRef
from chz_crm.shared.api_model import (
    ApiModel,
    ApiRequest,
    AvailableAction,
    UserRef,
    VersionedModel,
    raw_text,
)
from chz_crm.shared.decimals import Quantity, Rate, UnitPrice
from chz_crm.shared.errors import FieldError

QuotationStatus = Literal[
    "DRAFT",
    "PENDING_APPROVAL",
    "APPROVED",
    "REJECTED",
    "SENT",
    "ACCEPTED",
    "DECLINED",
    "WITHDRAWN",
    "EXPIRED",
]
OpportunityStatus = Literal["OPEN", "WON", "LOST"]
ProductType = Literal["GOODS", "SERVICE"]

REASON_MAX = 1000
TERMS_MAX = 2000
DESCRIPTION_MAX = 1000

#: 구조 오류를 검증 함수에 넘기는 내부 키(모델 extra). 응답·스키마에 나가지 않는다
STRUCTURE_ERRORS = "_structureErrors"

AmountText = Annotated[
    str,
    WithJsonSchema(
        {
            "type": "string",
            "pattern": r"^(0|[1-9][0-9]*)(\.[0-9]+)?$",
            "examples": ["1126", "0.12"],
            "description": "금액 Decimal 문자열 — 응답 `currency`의 소수 자릿수 고정(KRW 0, USD 2).",
        }
    ),
]


def _decimal_schema(example: str, description: str) -> dict[str, Any]:
    """행 입력의 Decimal 칸: 스키마는 문자열, 검증은 금액 모듈(형식 오류도 필드 오류 — calculate 200)."""
    return {
        "type": "string",
        "pattern": r"^(0|[1-9][0-9]*)(\.[0-9]+)?$",
        "examples": [example],
        "description": description,
    }


QuantityInput = Annotated[
    Any,
    WithJsonSchema(
        _decimal_schema("1.25", "수량 Decimal 문자열(소수 4자리 이하, 0보다 큼, 999,999.9999 이하)")
    ),
]
UnitPriceInput = Annotated[
    Any,
    WithJsonSchema(
        _decimal_schema(
            "1001", "단가 Decimal 문자열(소수 4자리 이하, 0 이상, 999,999,999.9999 이하)"
        )
    ),
]
DiscountRateInput = Annotated[
    Any, WithJsonSchema(_decimal_schema("10", "할인율 %(소수 2자리 이하, 0~100). 생략하면 0"))
]
UuidInput = Annotated[Any, WithJsonSchema({"type": "string", "format": "uuid"})]
NullableUuidInput = Annotated[
    Any, WithJsonSchema({"anyOf": [{"type": "string", "format": "uuid"}, {"type": "null"}]})
]
NullableTextInput = Annotated[
    Any,
    WithJsonSchema({"anyOf": [{"type": "string", "maxLength": DESCRIPTION_MAX}, {"type": "null"}]}),
]

# ---------------------------------------------------------------- 행 입력 (저장·calculate 공용)


def _strict_schema(*required: str) -> Callable[[dict[str, Any]], None]:
    """런타임은 선언 밖 필드를 받아 검증 함수가 `UNKNOWN_FIELD`로 알리지만(calculate 200), 계약(스키마)은
    선언 밖 필드를 허용하지 않는다고 광고한다. `required`는 계약상 필수(빠지면 `REQUIRED` 필드 오류)."""

    def update(schema: dict[str, Any]) -> None:
        schema["additionalProperties"] = False
        if required:
            schema["required"] = sorted({*schema.get("required", []), *required})

    return update


class QuotationLineIn(ApiRequest):
    """견적 행 입력. 형식·범위·품목 검사는 서버 검증 함수가 모든 행에 대해 한 번에 한다(스키마는 느슨하다).

    선언 밖 필드는 `lines[i].<필드>` `UNKNOWN_FIELD`, `taxRate`는 `TAX_RATE_READ_ONLY`(행 세율 읽기 전용)."""

    model_config = ConfigDict(
        extra="allow",
        json_schema_extra=_strict_schema("productId", "quantity", "unitPrice"),
    )

    #: 기존 행 id(같은 개정의 행). 품목이 같으면 스냅샷(코드·명칭·단위·세율)을 유지한다. 새 행이면 생략
    id: NullableUuidInput = None
    #: 카탈로그 품목 id(필수). 새 행은 활성·선택 가능 품목만(422 `INACTIVE_PRODUCT`)
    product_id: UuidInput = None
    quantity: QuantityInput = None
    unit_price: UnitPriceInput = None
    discount_rate: DiscountRateInput = None
    #: 행 설명(선택, 1000자)
    description: NullableTextInput = None


class _LinesBody(ApiRequest):
    """`lines` 배열 본문의 구조 오류(배열이 아님·행이 객체가 아님·선언 밖 최상위 필드)는 스키마 단계에서 거부하지
    않고 검증 함수가 같은 `errors[]`로 돌려준다(calculate는 항상 200 — api §3)."""

    model_config = ConfigDict(extra="allow", json_schema_extra=_strict_schema())

    lines: list[QuotationLineIn] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _structure(cls, data: Any) -> Any:
        if not isinstance(data, Mapping):
            return data
        out = dict(data)
        out.pop(STRUCTURE_ERRORS, None)  # 클라이언트가 보낸 같은 이름은 버린다
        problems: list[list[str]] = []
        raw = out.get("lines")
        if "lines" in out and not isinstance(raw, list):
            problems.append(["lines", "INVALID_TYPE", "행 목록은 배열이어야 합니다."])
            out["lines"] = []
        elif isinstance(raw, list):
            fixed: list[Any] = []
            for index, item in enumerate(raw):
                if isinstance(item, Mapping):
                    fixed.append(item)
                else:
                    problems.append([f"lines[{index}]", "INVALID_TYPE", "행은 객체여야 합니다."])
                    fixed.append({"_invalid": True})
            out["lines"] = fixed
        out[STRUCTURE_ERRORS] = problems
        return out


class QuotationLinesIn(_LinesBody):
    """`PUT /quotations/{id}/revisions/{revNo}/lines` — 개정 단위 일괄 교체(목록 전체, 최대 200행). 빈 목록 허용."""


class QuotationCalculateIn(_LinesBody):
    """`POST /quotations/calculate` — 저장 없는 미리보기. 라인 0건·빈 칸도 받는다.

    편집 중인 개정의 행(`id`)을 함께 보내려면 `quotationId`·`revisionNo`를 같이 준다 — 그 개정에 있는 같은 품목의 행은
    저장과 똑같이 스냅샷 세율을 쓰고 비활성 품목도 허용한다. 조회 범위 밖·없는 견적은 `quotationId` `INVALID_VALUE`."""

    quotation_id: NullableUuidInput = None
    revision_no: Annotated[
        Any, WithJsonSchema({"anyOf": [{"type": "integer", "minimum": 1}, {"type": "null"}]})
    ] = None


# ---------------------------------------------------------------- 생성·수정·행위 입력


class QuotationCreateIn(_LinesBody):
    """`POST /quotations` — 영업기회에서 견적 계보와 첫 DRAFT 개정(개정 1)을 만든다. 고객은 기회의 고객.

    `lines`는 선택(같은 행 검증, 잘못되면 422 — 계보도 만들지 않는다)."""

    #: 진행 중(OPEN) 기회. 종결 409 `INVALID_STATE_TRANSITION`, 이미 계보가 있으면 409 `SECOND_QUOTATION_LINEAGE`
    opportunity_id: UUID
    #: 유효일(업무 날짜, 기업 시간대 기준 오늘 이후 — 아니면 422 `OUT_OF_RANGE`)
    valid_until: date
    #: 고객 담당자. 생략하면 기회의 고객 담당자. 그 고객의 활성 담당자만(409 `CONTACT_NOT_IN_ACCOUNT`)
    contact_id: UUID | None = None
    #: 거래 조건(2000자)
    terms: str | None = Field(default=None, max_length=TERMS_MAX)


class QuotationRevisionPatchIn(ApiRequest):
    """DRAFT 개정의 머리 정보 수정(보낸 필드만). `If-Match`는 개정 `version`, 성공하면 개정 `version` +1.

    `validUntil`을 바꾸면 `expiresAt`을 다시 계산한다(오늘 이후만 — 유효일이 지난 DRAFT를 다시 유효하게, dm §3.3).
    `contactId`는 계보의 고객 담당자(모든 개정 공통)를 바꾼다. `null`은 담당자 지우기, `terms` `null`은 지우기."""

    valid_until: date | None = None
    contact_id: UUID | None = None
    terms: str | None = Field(default=None, max_length=TERMS_MAX)

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        if "validUntil" in data and data.get("validUntil") is None:
            return [("validUntil", "REQUIRED", "유효일은 지울 수 없습니다.")]
        return []


class ReviseIn(ApiRequest):
    """`POST /quotations/{id}/actions/revise` — 최신 개정을 복사해 새 DRAFT를 만든다(`revisionNo` = 최신 + 1).

    원본은 최신 개정이고 저장 상태가 REJECTED·WITHDRAWN·DECLINED·EXPIRED여야 한다. 이번 단위(C-08)는 SENT 즉시
    개정(철회 + 새 DRAFT)과 만료 기록이 필요한 개정을 지원하지 않는다(409 `INVALID_STATE_TRANSITION`, C-09에서 추가)."""

    from_revision_no: int = Field(ge=1)
    reason: str = Field(min_length=1, max_length=REASON_MAX)

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        reason = raw_text(data, "reason")
        if reason is not None and reason and not reason.strip():
            return [("reason", "REASON_REQUIRED", "사유를 입력해 주세요.")]
        return []


# ---------------------------------------------------------------- 응답


class QuotationOpportunityRef(ApiModel):
    """영업기회 참조 요약."""

    id: UUID
    opportunity_number: str
    name: str
    status: OpportunityStatus


class ProductStateOut(ApiModel):
    """행 품목의 **지금** 카탈로그 상태(스냅샷 아님) — 화면의 종류 아이콘·`비활성 품목`·`단가 수정됨` 표시용."""

    id: UUID
    type: ProductType
    is_active: bool
    #: 새 견적 행에서 고를 수 있는가(영업 선택 여부)
    is_sellable: bool
    base_price: UnitPrice


class QuotationLineOut(ApiModel):
    """저장된 행. 코드·명칭·단위·단가·할인·세율은 스냅샷이라 카탈로그가 바뀌어도 그대로다(E2)."""

    id: UUID
    #: 1부터, 저장 순서
    line_no: int
    product_id: UUID
    product_code: str
    product_name: str
    description: str | None
    uom_code: str
    quantity: Quantity
    unit_price: UnitPrice
    discount_rate: Rate
    #: 읽기 전용(서버가 채운 값)
    tax_rate: Rate
    #: 행 공급가액 = 통화 반올림(수량 × 단가 × (1 − 할인율/100))
    line_net: AmountText
    #: 행 세액 = 통화 반올림(행 공급가액 × 세율/100)
    line_tax: AmountText
    #: 행 세포함액 = 공급가액 + 세액
    line_total: AmountText
    product: ProductStateOut


class StatusHistoryEntry(ApiModel):
    """개정 상태 이력 한 건(시각 오름차순). 개정을 만들면 `fromStatus: null → DRAFT` 한 건."""

    id: UUID
    from_status: QuotationStatus | None
    to_status: QuotationStatus
    reason: str | None
    actor: UserRef
    effective_at: datetime
    recorded_at: datetime


class QuotationRevisionSummary(ApiModel):
    """개정 목록 항목(개정 드롭다운·`개정·상태 이력` 탭). 개정 번호 내림차순."""

    id: UUID
    revision_no: int
    status: QuotationStatus
    #: 저장 상태가 PENDING_APPROVAL·APPROVED·SENT이고 `now >= expiresAt`이면 EXPIRED, 아니면 저장 상태(dm §3.3)
    effective_status: QuotationStatus
    is_latest: bool
    valid_until: date
    expires_at: datetime
    subtotal: AmountText
    grand_total: AmountText
    created_by: UserRef
    created_at: datetime
    version: int


class QuotationRevisionList(ApiModel):
    currency: str
    items: list[QuotationRevisionSummary]


class QuotationRevisionDetail(VersionedModel):
    """개정 단건(`GET …/revisions/{revNo}`, 내용 수정·라인 저장의 응답). 응답 헤더 `ETag` = 개정 `version`.

    합계·행 금액은 저장할 때 서버가 다시 계산한 정본이다. 다음 단위(C-09·C-10) 필드는 지금은 항상 `null`."""

    id: UUID
    quotation_id: UUID
    quote_number: str
    revision_no: int
    #: 복사 원본 개정 번호(개정 1은 null)
    copied_from_revision_no: int | None
    status: QuotationStatus
    effective_status: QuotationStatus
    is_latest: bool
    currency: str
    valid_until: date
    expires_at: datetime
    terms: str | None
    subtotal: AmountText
    tax_total: AmountText
    grand_total: AmountText
    #: 정책 값(개정에 복사 저장): `HALF_UP` · `LINE`
    rounding_mode: Literal["HALF_UP"]
    tax_calc_mode: Literal["LINE"]
    lines: list[QuotationLineOut]
    created_by: UserRef
    created_at: datetime
    updated_by: UserRef
    updated_at: datetime
    submitted_by: UserRef | None
    submitted_at: datetime | None
    decided_by: UserRef | None
    decided_at: datetime | None
    decision_reason: str | None
    sent_at: datetime | None
    close_reason: str | None
    status_history: list[StatusHistoryEntry]
    #: 이 개정에 대한 행위(api §3.1): `update`(머리 정보)·`save-lines`(라인 일괄 저장)·`revise`(새 개정)
    available_actions: list[AvailableAction]


class QuotationItem(VersionedModel):
    """목록 항목(견적 계보 = 최신 개정 기준). `version`은 계보 `version`(새 개정 `If-Match`)."""

    id: UUID
    quote_number: str
    latest_revision_no: int
    #: 최신 개정의 저장 상태
    status: QuotationStatus
    #: 최신 개정의 유효 상태(api §4 "견적 목록 항목은 effectiveStatus도 포함")
    effective_status: QuotationStatus
    #: 최신 개정의 유효일·만료 시각
    valid_until: date
    expires_at: datetime
    currency: str
    latest_subtotal: AmountText
    latest_grand_total: AmountText
    account: AccountRefOut
    opportunity: QuotationOpportunityRef
    owner: UserRef
    created_by: UserRef
    created_at: datetime
    updated_at: datetime


class QuotationDetail(QuotationItem):
    """계보 단건: 문서형 견적 화면을 한 번에 그린다 — 머리 정보·고객/담당자/기회 참조·최신 개정(행·합계)·개정 목록.

    응답 헤더 `ETag` = 계보 `version`. `availableActions`는 최신 개정에 대한 행위
    (`latestRevision.availableActions`와 같다)."""

    contact: ContactRef | None
    accepted_revision_id: UUID | None
    latest_revision: QuotationRevisionDetail
    #: 개정 번호 내림차순
    revisions: list[QuotationRevisionSummary]
    available_actions: list[AvailableAction]


class CalculatedLine(ApiModel):
    """미리보기 행(요청 순서). 입력 칸은 검증을 통과한 값(정규화된 고정 자릿수), 아니면 `null`.

    금액은 그 행 전체가 유효할 때만 있고, 잘못된 행은 `lineNet`·`lineTax`·`lineTotal`이 `null`."""

    product_id: UUID | None
    quantity: Quantity | None
    unit_price: UnitPrice | None
    discount_rate: Rate | None
    #: 서버가 채운 세율(품목 기본 세율, 없으면 기업 기본). 품목을 모르면 null
    tax_rate: Rate | None
    line_net: AmountText | None
    line_tax: AmountText | None
    line_total: AmountText | None


class QuotationCalculateOut(ApiModel):
    """`POST /quotations/calculate` 응답(항상 200). 필드 이름은 저장된 개정·행과 같다.

    잘못된 행이 하나라도 있거나 문서 한도(합계 금액·200행)를 넘으면 `subtotal`·`taxTotal`·`grandTotal`은 `null`.
    `errors[]`는 저장 API 422의 `errors[]`와 같은 스키마(`FieldError`)·경로·코드
    (`lines[2].quantity`, `totals`, `lines`)."""

    currency: str
    rounding_mode: Literal["HALF_UP"]
    tax_calc_mode: Literal["LINE"]
    lines: list[CalculatedLine]
    subtotal: AmountText | None
    tax_total: AmountText | None
    grand_total: AmountText | None
    errors: list[FieldError]
