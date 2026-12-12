"""API 스키마 기반 — JSON은 camelCase (api-conventions §2), 모델 속성은 snake_case.

```python
class OpportunityOut(VersionedModel):        # 응답: camelCase로 직렬화, `version` 포함(§4·§7)
    expected_amount: Money | None            # → "expectedAmount"

class RenameIn(ApiRequest):                  # 요청: camelCase만 받는다, 선언 밖 필드는 422 UNKNOWN_FIELD
    display_name: str                        # ← "displayName"
```

- 요청 모델은 **alias(camelCase)로만** 검증한다(`validate_by_name=False`). 그래서 Pydantic 오류의
  `loc`이 camelCase이고, 오류 본문의 필드 경로도 camelCase + 배열 인덱스(`lines[2].unitPrice`)가 된다.
- 응답 모델은 alias로 직렬화한다(`serialize_by_alias=True`). 서버 코드에서는 속성 이름(snake_case)으로 만든다.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


def camel(name: str) -> str:
    """snake_case → camelCase (JSON 필드 이름 규칙)."""
    return to_camel(name)


class ApiModel(BaseModel):
    """응답·내부 공용 기반. 코드에서는 속성 이름으로 만들고 JSON은 camelCase."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        validate_by_alias=True,
        validate_by_name=True,
        serialize_by_alias=True,
        frozen=True,
    )

    def to_json(self) -> dict[str, Any]:
        """JSON 응답 본문(고정 자릿수 Decimal 문자열 포함)."""
        return self.model_dump(mode="json", by_alias=True)


class ApiRequest(BaseModel):
    """요청 본문 기반. camelCase만 받고, 선언 밖 필드는 422 `UNKNOWN_FIELD`."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        validate_by_alias=True,
        validate_by_name=False,
        serialize_by_alias=True,
        extra="forbid",
        frozen=True,
    )

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        """스키마 검증이 실패했을 때, **DB 없이 판정되는 서비스 검증**(공백뿐인 값·형식)도 같은 응답에 모은다.

        등록·수정이 모든 필드 오류를 한 번에 돌려주게 하는 공용 장치(V3-BE-b, 프로젝트 확인 항목 3).
        `data`는 요청 본문 그대로(camelCase, 타입 미검증)이고 반환은 `(필드 경로, 코드, 문구)` 목록.
        스키마가 이미 오류를 낸 필드는 건너뛴다(`errors._merge_semantic`). 기본은 없음.
        DB가 필요한 검증(코드값 선택·중복·통화 자릿수)은 스키마를 통과한 뒤 서비스가 같은 방식으로 모아 낸다.
        """
        return []


def raw_text(data: Mapping[str, Any], key: str) -> str | None:
    """본문 값이 문자열이면 그 값, 아니면 None(타입 오류는 스키마가 낸다)."""
    value = data.get(key)
    return value if isinstance(value, str) else None


class VersionedModel(ApiModel):
    """집계 루트 응답(단건·목록 항목 공용). `version`은 `If-Match`에 그대로 쓴다 (api §4·§7)."""

    version: int


class AvailableAction(ApiModel):
    """api §3.1. 권한이 없는 행위는 목록에 없다. 상태·규칙 때문에 못 하면 `enabled: false` + 사유 코드."""

    action: str
    enabled: bool
    reason_code: str | None


IntegrationRequestStatus = Literal[
    "PENDING", "PROCESSING", "SUCCEEDED", "RETRYABLE_FAILURE", "ACTION_REQUIRED"
]


class IntegrationSummary(ApiModel):
    """견적·기회 응답의 연동 요청 요약(api §5 `integration`, integration-contract §5.0 "사용자 화면").

    영업 역할은 연동 요청 리소스 권한이 없으므로 상태만 요약해 싣는다. 상세(시도·오류·매핑)는 연동 운영자 화면."""

    #: 수주 요청 id — 조치 필요 배너의 딥링크용. 요청 상세는 여전히 `integration.read`가 있어야 열린다
    request_id: UUID
    status: IntegrationRequestStatus
    #: ACTION_REQUIRED의 원인 코드(예: `UNMAPPED_ITEM`, `RETRY_EXHAUSTED`). 그 밖에는 null
    action_code: str | None
    #: ERP 주문 참조(SUCCEEDED 뒤)
    external_order_ref: str | None
    #: Mock ERP 결과면 true("모의 주문" 표시)
    is_mock: bool


class UserRef(ApiModel):
    id: UUID
    name: str | None


class CodeRef(ApiModel):
    id: UUID
    code: str
    label: str
