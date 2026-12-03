"""정규 직렬화와 해시 (rules §7 업무 멱등·전송 멱등, data-model §1.4).

- `canonical_json(value)`: 키 정렬·공백 없는 UTF-8 JSON. float·Decimal 원값은 받지 않는다 — Decimal은
  먼저 고정 자릿수 문자열로 바꿔야 한다(API 모델이면 `model_dump(mode="json")`이 그렇게 한다).
- `input_hash(values)`: **업무 멱등**(Lead 전환·견적 수락, PHASE 3)의 정규화된 입력 해시.
  빈 문자열과 null은 같은 "빈 값"으로 본다(rules §7 "빈 값 = 빈 값"). 그 밖의 정규화(공백 제거 등)는 하지 않는다.
- `request_hash(...)`: **전송 멱등** 키의 요청 해시. 메서드·경로·쿼리·본문(JSON이면 구조 기준, 숫자는 원문)을 묶는다.
"""

from __future__ import annotations

import base64
import hashlib
import json
from collections.abc import Iterable, Mapping
from datetime import date, datetime, time
from decimal import Decimal
from enum import Enum
from typing import Any
from uuid import UUID

from pydantic import BaseModel


class _RawNumber(str):
    """JSON 본문의 숫자 원문 (해시에서 float로 바꾸지 않는다)."""

    __slots__ = ()


def _normalize(value: Any, *, empty_as_null: bool) -> Any:
    if isinstance(value, BaseModel):
        value = value.model_dump(mode="json", by_alias=True)
    if value is None:
        return None
    if isinstance(value, _RawNumber):
        return {"$number": str(value)}
    if isinstance(value, str):
        return None if (empty_as_null and value == "") else value
    if isinstance(value, bool):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float | Decimal):
        raise TypeError(
            f"해시 대상에 {type(value).__name__} 원값이 있다: 고정 자릿수 문자열로 먼저 직렬화한다"
        )
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, datetime):
        if value.tzinfo is None:
            raise TypeError("해시 대상 시각은 tz-aware여야 한다")
        return value.isoformat()
    if isinstance(value, date | time):
        return value.isoformat()
    if isinstance(value, Enum):
        return _normalize(value.value, empty_as_null=empty_as_null)
    if isinstance(value, Mapping):
        out: dict[str, Any] = {}
        for k, v in value.items():
            if not isinstance(k, str):
                raise TypeError("해시 대상 객체의 키는 문자열이어야 한다")
            out[k] = _normalize(v, empty_as_null=empty_as_null)
        return out
    if isinstance(value, list | tuple):
        return [_normalize(v, empty_as_null=empty_as_null) for v in value]
    raise TypeError(f"해시할 수 없는 값: {type(value).__name__}")


def canonical_json(value: Any, *, empty_as_null: bool = False) -> bytes:
    normalized = _normalize(value, empty_as_null=empty_as_null)
    return json.dumps(
        normalized, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode("utf-8")


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def input_hash(values: Mapping[str, Any] | BaseModel) -> str:
    """업무 멱등 입력 해시 (rules §7). 비교 필드만 담은 매핑(또는 API 모델)을 넘긴다."""
    return sha256_hex(canonical_json(values, empty_as_null=True))


def _reject_constant(name: str) -> Any:
    raise ValueError(f"JSON 상수 {name}는 허용하지 않는다")


def request_hash(method: str, path: str, query: Iterable[tuple[str, str]], body: bytes) -> str:
    """전송 멱등 요청 해시. 같은 키·같은 해시면 재생, 다른 해시면 422 `IDEMPOTENCY_KEY_REUSED`."""
    body_repr: Any
    if not body:
        body_repr = None
    else:
        try:
            body_repr = {
                "json": json.loads(
                    body,
                    parse_float=_RawNumber,
                    parse_int=_RawNumber,
                    parse_constant=_reject_constant,
                )
            }
        except ValueError:
            body_repr = {"raw": base64.b64encode(body).decode("ascii")}
    envelope = {
        "method": method.upper(),
        "path": path,
        "query": sorted([k, v] for k, v in query),
        "body": body_repr,
    }
    return sha256_hex(canonical_json(envelope))
