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

from typing import Any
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


class VersionedModel(ApiModel):
    """집계 루트 응답(단건·목록 항목 공용). `version`은 `If-Match`에 그대로 쓴다 (api §4·§7)."""

    version: int


class AvailableAction(ApiModel):
    """api §3.1. 권한이 없는 행위는 목록에 없다. 상태·규칙 때문에 못 하면 `enabled: false` + 사유 코드."""

    action: str
    enabled: bool
    reason_code: str | None


class UserRef(ApiModel):
    id: UUID
    name: str | None


class CodeRef(ApiModel):
    id: UUID
    code: str
    label: str
