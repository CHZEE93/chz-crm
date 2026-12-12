"""목록 공통: 필터·정렬·페이지네이션 파서와 응답 봉투 (api-conventions §4, V-23).

리소스마다 `ListSpec`을 한 번 선언하면 파서(의존성)와 OpenAPI 파라미터가 같이 나온다.

```python
ACCOUNT_LIST = ListSpec(
    id_column=Account.id,
    filters={
        "status": FilterField(Account.status, FieldType.ENUM, choices=("ACTIVE", "ARCHIVED")),
        "createdAt": FilterField(Account.created_at, FieldType.DATETIME),
        "name": FilterField(Account.name, FieldType.STRING),
    },
    sorts={"name": SortField(Account.name, FieldType.STRING), "createdAt": SortField(...)},
    default_sort=("-createdAt",),
    search=lambda q: Account.name.ilike(f"%{q}%"),
)

@router.get("/accounts", response_model=Page[AccountItem], openapi_extra=ACCOUNT_LIST.openapi_extra())
def list_accounts(query: Annotated[ListQuery, Depends(ACCOUNT_LIST.parse_request)], uow: UnitOfWorkDep):
    rows, total = uow.run(lambda s: query.fetch_offset(s, select(Account)))
    return query.to_page([AccountItem.of(r) for r in rows], total)
```

방식 결정(api §1, F-07 판단): 필터 키 `field[op]`의 조합이 리소스마다 화이트리스트로 고정되지만, 조합 수가 많고
(필드 × 연산자) 같은 키 반복(= IN)도 받아야 해서 **쿼리 모델 대신 공통 파서**를 쓴다. 대신 OpenAPI 파라미터를
같은 선언(`ListSpec`)에서 자동으로 만들어 넣는다(`openapi_extra()`) — 수동 보강이지만 선언과 어긋나지 않는다.

규칙
- 필터 `field=value`(같은 키 반복 = IN), `field[op]=value`. 연산자: eq, ne, gt, gte, lt, lte, in, contains, isNull.
  `in`은 쉼표 구분 또는 반복. 화이트리스트 밖 필드·연산자, `cf.*`(P2)는 400 `INVALID_FILTER`.
- 정렬 `sort=-a,b`: 화이트리스트 밖은 400 `INVALID_SORT`. 마지막 기준은 항상 `id`(없으면 `id ASC`를 붙인다).
- offset: `page`(1부터)·`pageSize`(기본 50, 최대 200). 200 초과는 400 `PAGE_SIZE_EXCEEDED`(잘라내지 않음).
- cursor: `limit`(기본 50, 최대 200)·`cursor`(불투명). 정렬 키 + id 키셋이라 조회 중 행이 추가돼도 이미 본
  범위와 겹치거나 건너뛰지 않는다. cursor 목록의 정렬 필드는 NULL이 없어야 한다(선언 시 검사).
- 선언 밖 쿼리 파라미터는 400 `INVALID_FILTER`.
"""

from __future__ import annotations

import base64
import binascii
import enum
import json
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from fastapi import Request
from sqlalchemy import ColumnElement, Select, and_, func, or_, select
from sqlalchemy.orm import Session

from chz_crm.shared.api_model import ApiModel
from chz_crm.shared.decimals import (
    QUANTITY,
    DecimalFormatError,
    DecimalKind,
    format_decimal,
    parse_decimal_text,
)
from chz_crm.shared.errors import ApiError, FieldError

MAX_PAGE_SIZE = 200
DEFAULT_PAGE_SIZE = 50
MAX_IN_VALUES = 100


class FieldType(enum.StrEnum):
    STRING = "string"
    UUID = "uuid"
    ENUM = "enum"
    INTEGER = "integer"
    DECIMAL = "decimal"
    DATE = "date"
    DATETIME = "datetime"
    BOOLEAN = "boolean"


class Op(enum.StrEnum):
    EQ = "eq"
    NE = "ne"
    GT = "gt"
    GTE = "gte"
    LT = "lt"
    LTE = "lte"
    IN = "in"
    CONTAINS = "contains"
    IS_NULL = "isNull"


_ORDERED = frozenset({Op.EQ, Op.NE, Op.GT, Op.GTE, Op.LT, Op.LTE, Op.IN})
DEFAULT_OPS: Mapping[FieldType, frozenset[Op]] = {
    FieldType.STRING: frozenset({Op.EQ, Op.NE, Op.IN, Op.CONTAINS}),
    FieldType.UUID: frozenset({Op.EQ, Op.NE, Op.IN}),
    FieldType.ENUM: frozenset({Op.EQ, Op.NE, Op.IN}),
    FieldType.INTEGER: _ORDERED,
    FieldType.DECIMAL: _ORDERED,
    FieldType.DATE: _ORDERED,
    FieldType.DATETIME: _ORDERED,
    FieldType.BOOLEAN: frozenset({Op.EQ}),
}


class PageMode(enum.StrEnum):
    OFFSET = "offset"
    CURSOR = "cursor"


@dataclass(frozen=True)
class FilterField:
    """필터 허용 필드. `ops`를 주지 않으면 형별 기본 연산자. NULL 가능 컬럼은 `nullable=True`로 `isNull` 허용."""

    column: Any
    type: FieldType
    ops: frozenset[Op] | None = None
    choices: tuple[str, ...] = ()
    nullable: bool = False
    decimal: DecimalKind = QUANTITY

    @property
    def allowed_ops(self) -> frozenset[Op]:
        ops = self.ops if self.ops is not None else DEFAULT_OPS[self.type]
        return ops | {Op.IS_NULL} if self.nullable and self.ops is None else ops


@dataclass(frozen=True)
class SortField:
    column: Any
    type: FieldType
    nullable: bool = False
    decimal: DecimalKind = QUANTITY


@dataclass(frozen=True)
class SortKey:
    name: str
    field: SortField
    descending: bool


# ------------------------------------------------------------------ 응답 봉투


class Page[T](ApiModel):
    """offset 목록 봉투 (api §4). 항목에는 `version`을 넣는다(`VersionedModel`)."""

    items: list[T]
    page: int
    page_size: int
    total: int


class CursorPage[T](ApiModel):
    """cursor 목록 봉투 (api §4). 다음 페이지가 없으면 `nextCursor`는 null."""

    items: list[T]
    next_cursor: str | None


# ------------------------------------------------------------------ 값 해석


class _ValueError(Exception):
    pass


_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
_INT_RE = re.compile(r"^-?(0|[1-9][0-9]{0,17})$")


def _parse_value(
    ftype: FieldType, raw: str, *, choices: tuple[str, ...] = (), decimal: DecimalKind = QUANTITY
) -> Any:
    if ftype is FieldType.STRING:
        if raw == "":
            raise _ValueError("빈 값")
        return raw
    if ftype is FieldType.UUID:
        if not _UUID_RE.match(raw):
            raise _ValueError("UUID 형식이 아님")
        return UUID(raw)
    if ftype is FieldType.ENUM:
        if raw not in choices:
            raise _ValueError("허용 값 밖")
        return raw
    if ftype is FieldType.INTEGER:
        if not _INT_RE.match(raw):
            raise _ValueError("정수가 아님")
        return int(raw)
    if ftype is FieldType.DECIMAL:
        try:
            return parse_decimal_text(
                raw, scale=decimal.scale, integer_digits=decimal.integer_digits
            )
        except DecimalFormatError as exc:
            raise _ValueError(exc.message) from None
    if ftype is FieldType.DATE:
        try:
            if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", raw):
                raise ValueError(raw)
            return date.fromisoformat(raw)
        except ValueError:
            raise _ValueError("날짜 형식(YYYY-MM-DD)이 아님") from None
    if ftype is FieldType.DATETIME:
        try:
            value = datetime.fromisoformat(raw)
        except ValueError:
            raise _ValueError("ISO 8601 시각이 아님") from None
        if value.tzinfo is None:
            raise _ValueError("시각에 시간대(Z 또는 +00:00)가 필요")
        return value
    if ftype is FieldType.BOOLEAN:
        return _parse_bool(raw)
    raise _ValueError("지원하지 않는 형")  # pragma: no cover


def _parse_bool(raw: str) -> bool:
    if raw == "true":
        return True
    if raw == "false":
        return False
    raise _ValueError("true 또는 false")


def _encode_value(ftype: FieldType, value: Any, decimal: DecimalKind) -> Any:
    if value is None:
        raise ValueError("cursor 정렬 값이 NULL이다 — cursor 목록 정렬 필드는 NOT NULL이어야 한다")
    if ftype is FieldType.DATETIME:
        return value.isoformat()
    if ftype is FieldType.DATE:
        return value.isoformat()
    if ftype is FieldType.UUID:
        return str(value)
    if ftype is FieldType.DECIMAL:
        return format_decimal(value, decimal.scale)
    return value


def _decode_value(ftype: FieldType, raw: Any, decimal: DecimalKind) -> Any:
    if ftype is FieldType.INTEGER:
        if not isinstance(raw, int) or isinstance(raw, bool):
            raise _ValueError("정수가 아님")
        return raw
    if ftype is FieldType.BOOLEAN:
        if not isinstance(raw, bool):
            raise _ValueError("불리언이 아님")
        return raw
    if not isinstance(raw, str):
        raise _ValueError("문자열이 아님")
    if ftype in (FieldType.STRING, FieldType.ENUM):
        return raw
    if ftype is FieldType.DECIMAL:
        if not re.fullmatch(r"[0-9]+(\.[0-9]+)?", raw):
            raise _ValueError("형식 오류")
        return Decimal(raw)
    return _parse_value(ftype, raw, decimal=decimal)


# ------------------------------------------------------------------ 파싱 결과


@dataclass(frozen=True)
class FilterCondition:
    name: str
    field: FilterField
    op: Op
    values: tuple[Any, ...]

    def clause(self) -> ColumnElement[bool]:
        col = self.field.column
        op = self.op
        if op is Op.IN:
            return col.in_(self.values)  # type: ignore[no-any-return]
        if op is Op.IS_NULL:
            return col.is_(None) if self.values[0] else col.is_not(None)  # type: ignore[no-any-return]
        value = self.values[0]
        if op is Op.EQ:
            return col == value  # type: ignore[no-any-return]
        if op is Op.NE:
            return col.is_distinct_from(value)  # type: ignore[no-any-return]
        if op is Op.GT:
            return col > value  # type: ignore[no-any-return]
        if op is Op.GTE:
            return col >= value  # type: ignore[no-any-return]
        if op is Op.LT:
            return col < value  # type: ignore[no-any-return]
        if op is Op.LTE:
            return col <= value  # type: ignore[no-any-return]
        if op is Op.CONTAINS:
            escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            return col.ilike(f"%{escaped}%", escape="\\")  # type: ignore[no-any-return]
        raise AssertionError(op)  # pragma: no cover


@dataclass(frozen=True)
class ListQuery:
    spec: ListSpec
    filters: tuple[FilterCondition, ...]
    sort: tuple[SortKey, ...]
    page: int = 1
    page_size: int = DEFAULT_PAGE_SIZE
    limit: int = DEFAULT_PAGE_SIZE
    cursor: tuple[Any, ...] | None = None
    q: str | None = None
    extras: Mapping[str, str] = field(default_factory=dict)

    # ---- SQL

    def where(self, stmt: Select[Any]) -> Select[Any]:
        for cond in self.filters:
            stmt = stmt.where(cond.clause())
        if self.q is not None and self.spec.search is not None:
            stmt = stmt.where(self.spec.search(self.q))
        return stmt

    def order(self, stmt: Select[Any]) -> Select[Any]:
        return stmt.order_by(
            *(k.field.column.desc() if k.descending else k.field.column.asc() for k in self.sort)
        )

    def fetch_offset(self, session: Session, stmt: Select[Any]) -> tuple[list[Any], int]:
        """(현재 페이지 행, 전체 건수). 범위를 넘은 페이지는 빈 목록."""
        filtered = self.where(stmt)
        total = session.scalar(select(func.count()).select_from(filtered.order_by(None).subquery()))
        rows = session.scalars(
            self.order(filtered).limit(self.page_size).offset((self.page - 1) * self.page_size)
        ).all()
        return list(rows), int(total or 0)

    def fetch_cursor(self, session: Session, stmt: Select[Any]) -> tuple[list[Any], str | None]:
        """(현재 페이지 행, 다음 커서). 키셋(정렬 키 + id) 방식."""
        filtered = self.where(stmt)
        if self.cursor is not None:
            filtered = filtered.where(self._after(self.cursor))
        rows = list(session.scalars(self.order(filtered).limit(self.limit + 1)).all())
        has_more = len(rows) > self.limit
        rows = rows[: self.limit]
        next_cursor = self._encode_cursor(rows[-1]) if has_more and rows else None
        return rows, next_cursor

    def to_page[I](self, items: Sequence[I], total: int) -> Page[I]:
        return Page(items=list(items), page=self.page, page_size=self.page_size, total=total)

    def to_cursor_page[I](self, items: Sequence[I], next_cursor: str | None) -> CursorPage[I]:
        return CursorPage(items=list(items), next_cursor=next_cursor)

    # ---- 커서

    def _signature(self) -> str:
        return sort_signature(self.sort)

    def _after(self, values: tuple[Any, ...]) -> ColumnElement[bool]:
        clauses = []
        for i, key in enumerate(self.sort):
            eqs = [self.sort[j].field.column == values[j] for j in range(i)]
            col = key.field.column
            cmp = col < values[i] if key.descending else col > values[i]
            clauses.append(and_(*eqs, cmp))
        return or_(*clauses)

    def _encode_cursor(self, row: Any) -> str:
        values = [
            _encode_value(k.field.type, getattr(row, k.field.column.key), k.field.decimal)
            for k in self.sort
        ]
        raw = json.dumps({"v": 1, "s": self._signature(), "k": values}, separators=(",", ":"))
        return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def sort_signature(keys: Iterable[SortKey]) -> str:
    return ",".join(("-" if k.descending else "") + k.name for k in keys)


# ------------------------------------------------------------------ 선언·파서

_FILTER_KEY = re.compile(r"^([A-Za-z][A-Za-z0-9]*)(?:\[([A-Za-z]+)\])?$")
_POSITIVE_INT = re.compile(r"^[1-9][0-9]{0,8}$")


@dataclass(frozen=True)
class ListSpec:
    id_column: Any
    filters: Mapping[str, FilterField] = field(default_factory=dict)
    sorts: Mapping[str, SortField] = field(default_factory=dict)
    #: 기본 정렬(예: `("-occurredAt",)`). 마지막 `id`는 자동으로 붙는다.
    default_sort: tuple[str, ...] = ()
    mode: PageMode = PageMode.OFFSET
    #: `?q=` 검색 조건. None이면 `q`는 선언 밖 파라미터(400).
    search: Callable[[str], ColumnElement[bool]] | None = None
    #: 파서가 해석하지 않고 넘기는 파라미터(예: F-05 `scope`) → 설명
    extra_params: Mapping[str, str] = field(default_factory=dict)
    default_page_size: int = DEFAULT_PAGE_SIZE

    def __post_init__(self) -> None:
        reserved = self._reserved()
        for name in [*self.filters, *self.sorts, *self.extra_params]:
            if name in reserved:
                raise ValueError(f"ListSpec: 예약된 이름을 필드로 쓸 수 없다: {name}")
        if self.mode is PageMode.CURSOR:
            nullable = [n for n, f in self.sorts.items() if f.nullable]
            if nullable:
                raise ValueError(f"cursor 목록 정렬 필드는 NOT NULL이어야 한다: {nullable}")
        if not 1 <= self.default_page_size <= MAX_PAGE_SIZE:
            raise ValueError("default_page_size는 1~200")
        self._parse_sort(",".join(self.default_sort), [])  # 기본 정렬 선언 검사

    def _reserved(self) -> frozenset[str]:
        names = {"sort"}
        names |= {"page", "pageSize"} if self.mode is PageMode.OFFSET else {"cursor", "limit"}
        if self.search is not None:
            names.add("q")
        return frozenset(names)

    @property
    def id_sort(self) -> SortField:
        return SortField(self.id_column, FieldType.UUID)

    # ---- 파싱

    def parse_request(self, request: Request) -> ListQuery:
        """FastAPI 의존성: `Depends(SPEC.parse_request)`."""
        return self.parse(request.query_params.multi_items())

    def parse(self, items: Iterable[tuple[str, str]]) -> ListQuery:
        grouped: dict[str, list[str]] = {}
        for key, value in items:
            grouped.setdefault(key, []).append(value)

        filter_errors: list[FieldError] = []
        sort_errors: list[FieldError] = []
        page_errors: list[FieldError] = []
        conditions: list[FilterCondition] = []
        extras: dict[str, str] = {}
        values: dict[str, Any] = {}

        def single(key: str) -> str | None:
            vals = grouped.get(key)
            if vals is None:
                return None
            if len(vals) > 1:
                page_errors.append(_err(key, "DUPLICATE_PARAMETER", "한 번만 보낼 수 있습니다."))
            return vals[0]

        for key, vals in grouped.items():
            if key in self._reserved():
                continue
            if key in self.extra_params:
                if len(vals) > 1:
                    filter_errors.append(
                        _err(key, "DUPLICATE_PARAMETER", "한 번만 보낼 수 있습니다.")
                    )
                extras[key] = vals[0]
                continue
            cond = self._parse_filter(key, vals, filter_errors)
            if cond is not None:
                conditions.append(cond)

        sort_raw = single("sort")
        sort = self._parse_sort(
            sort_raw if sort_raw is not None else ",".join(self.default_sort), sort_errors
        )

        if self.mode is PageMode.OFFSET:
            values["page"] = self._parse_int(single("page"), "page", 1, None, page_errors)
            values["page_size"] = self._parse_int(
                single("pageSize"), "pageSize", self.default_page_size, MAX_PAGE_SIZE, page_errors
            )
        else:
            values["limit"] = self._parse_int(
                single("limit"), "limit", self.default_page_size, MAX_PAGE_SIZE, page_errors
            )
            cursor_raw = single("cursor")
            if cursor_raw is not None and not sort_errors:
                values["cursor"] = self._decode_cursor(cursor_raw, sort, page_errors)

        if self.search is not None:
            q = single("q")
            if q is not None and q != "":
                values["q"] = q

        errors = filter_errors + sort_errors + page_errors
        if errors:
            raise _list_error(errors, filter_errors, sort_errors)
        return ListQuery(
            spec=self, filters=tuple(conditions), sort=tuple(sort), extras=extras, **values
        )

    def _parse_filter(
        self, key: str, raw_values: list[str], errors: list[FieldError]
    ) -> FilterCondition | None:
        if key.startswith("cf.") or key.startswith("cf["):
            errors.append(
                _err(key, "FILTER_NOT_ALLOWED", "사용자 정의 필드 필터는 지원하지 않습니다(P2).")
            )
            return None
        m = _FILTER_KEY.match(key)
        spec = self.filters.get(m.group(1)) if m else None
        if m is None or spec is None:
            errors.append(_err(key, "FILTER_NOT_ALLOWED", "허용되지 않은 필터입니다."))
            return None
        name, op_raw = m.group(1), m.group(2)
        allowed = spec.allowed_ops
        if op_raw is None:
            op = Op.EQ if len(raw_values) == 1 else Op.IN  # 같은 키 반복 = IN
        else:
            try:
                op = Op(op_raw)
            except ValueError:
                errors.append(_err(key, "FILTER_NOT_ALLOWED", "허용되지 않은 연산자입니다."))
                return None
            if op is not Op.IN and len(raw_values) > 1:
                errors.append(_err(key, "DUPLICATE_PARAMETER", "한 번만 보낼 수 있습니다."))
                return None
        if op not in allowed:
            errors.append(_err(key, "FILTER_NOT_ALLOWED", "허용되지 않은 연산자입니다."))
            return None

        try:
            if op is Op.IS_NULL:
                parsed: tuple[Any, ...] = (_parse_bool(raw_values[0]),)
            elif op is Op.IN:
                parts = [p for raw in raw_values for p in raw.split(",")]
                if len(parts) > MAX_IN_VALUES:
                    raise _ValueError(f"값은 {MAX_IN_VALUES}개까지")
                parsed = tuple(
                    _parse_value(spec.type, p, choices=spec.choices, decimal=spec.decimal)
                    for p in parts
                )
            else:
                parsed = (
                    _parse_value(
                        spec.type, raw_values[0], choices=spec.choices, decimal=spec.decimal
                    ),
                )
        except _ValueError as exc:
            errors.append(_err(key, "INVALID_FILTER_VALUE", f"필터 값이 올바르지 않습니다: {exc}"))
            return None
        return FilterCondition(name=name, field=spec, op=op, values=parsed)

    def _parse_sort(self, raw: str, errors: list[FieldError]) -> list[SortKey]:
        keys: list[SortKey] = []
        seen: set[str] = set()
        terms = [t for t in raw.split(",")] if raw else []
        for term in terms:
            descending = term.startswith("-")
            name = term[1:] if descending else term
            fld = self.sorts.get(name)
            if fld is None and name == "id":
                fld = self.id_sort
            if fld is None or name in seen:
                errors.append(
                    _err("sort", "SORT_NOT_ALLOWED", f"정렬할 수 없는 필드입니다: {term}")
                )
                continue
            seen.add(name)
            keys.append(SortKey(name, fld, descending))
        if "id" not in seen:
            keys.append(SortKey("id", self.id_sort, False))  # 마지막 기준은 항상 id
        elif keys[-1].name != "id":
            errors.append(_err("sort", "SORT_NOT_ALLOWED", "id는 마지막 정렬 기준이어야 합니다."))
        return keys

    @staticmethod
    def _parse_int(
        raw: str | None, name: str, default: int, maximum: int | None, errors: list[FieldError]
    ) -> int:
        if raw is None:
            return default
        if not _POSITIVE_INT.match(raw):
            errors.append(_err(name, "INVALID_PAGINATION", "1 이상의 정수여야 합니다."))
            return default
        value = int(raw)
        if maximum is not None and value > maximum:
            errors.append(
                _err(name, "PAGE_SIZE_EXCEEDED", f"한 번에 {maximum}건까지 조회할 수 있습니다.")
            )
        return value

    def _decode_cursor(
        self, raw: str, sort: list[SortKey], errors: list[FieldError]
    ) -> tuple[Any, ...] | None:
        try:
            padded = raw + "=" * (-len(raw) % 4)
            data = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
            if not isinstance(data, dict) or data.get("v") != 1:
                raise _ValueError("버전")
            if data.get("s") != sort_signature(sort):
                raise _ValueError("정렬이 커서를 만들 때와 다름")
            vals = data.get("k")
            if not isinstance(vals, list) or len(vals) != len(sort):
                raise _ValueError("키 수")
            return tuple(
                _decode_value(k.field.type, v, k.field.decimal)
                for k, v in zip(sort, vals, strict=True)
            )
        except _ValueError, ValueError, binascii.Error, UnicodeError:
            errors.append(_err("cursor", "INVALID_CURSOR", "커서가 올바르지 않습니다."))
            return None

    # ---- OpenAPI

    def openapi_parameters(self) -> list[dict[str, Any]]:
        params: list[dict[str, Any]] = []
        if self.mode is PageMode.OFFSET:
            params.append(
                _param(
                    "page",
                    {"type": "integer", "minimum": 1, "default": 1},
                    "페이지 번호(1부터).",
                )
            )
            params.append(
                _param(
                    "pageSize",
                    {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": MAX_PAGE_SIZE,
                        "default": self.default_page_size,
                    },
                    f"페이지 크기(최대 {MAX_PAGE_SIZE}). 초과하면 400 PAGE_SIZE_EXCEEDED(잘라내지 않음).",
                )
            )
        else:
            params.append(
                _param(
                    "limit",
                    {
                        "type": "integer",
                        "minimum": 1,
                        "maximum": MAX_PAGE_SIZE,
                        "default": self.default_page_size,
                    },
                    f"가져올 건수(최대 {MAX_PAGE_SIZE}). 초과하면 400 PAGE_SIZE_EXCEEDED.",
                )
            )
            params.append(
                _param("cursor", {"type": "string"}, "이전 응답의 nextCursor(불투명 값).")
            )
        sortable = ", ".join(sorted(self.sorts))
        params.append(
            _param(
                "sort",
                {"type": "string", "default": ",".join(self.default_sort) or "id"},
                f"정렬 `-a,b`(앞의 `-`는 내림차순). 허용: {sortable or '(없음)'}. "
                "마지막 기준은 항상 id(없으면 id 오름차순을 붙인다). 허용 밖은 400 INVALID_SORT.",
            )
        )
        if self.search is not None:
            params.append(_param("q", {"type": "string"}, "검색어."))
        for name, desc in self.extra_params.items():
            params.append(_param(name, {"type": "string"}, desc))
        for name, spec in self.filters.items():
            schema = _schema_for(spec)
            for op in sorted(spec.allowed_ops, key=list(Op).index):
                if op is Op.EQ:
                    params.append(
                        {
                            **_param(
                                name,
                                {"type": "array", "items": schema},
                                f"{name} 일치. 같은 키를 반복하면 IN.",
                            ),
                            "style": "form",
                            "explode": True,
                        }
                    )
                elif op is Op.IN:
                    params.append(
                        _param(
                            f"{name}[in]",
                            {"type": "string"},
                            f"{name} IN — 쉼표 구분 값(반복 가능), 최대 {MAX_IN_VALUES}개.",
                        )
                    )
                elif op is Op.IS_NULL:
                    params.append(
                        _param(f"{name}[isNull]", {"type": "boolean"}, f"{name}이 null인지.")
                    )
                elif op is Op.CONTAINS:
                    params.append(
                        _param(f"{name}[contains]", schema, f"{name}에 포함(대소문자 무시).")
                    )
                else:
                    params.append(_param(f"{name}[{op.value}]", schema, f"{name} {op.value}."))
        return params

    def openapi_extra(self) -> dict[str, Any]:
        return {
            "parameters": self.openapi_parameters(),
            "x-list-mode": self.mode.value,
        }


def _param(name: str, schema: dict[str, Any], description: str) -> dict[str, Any]:
    return {
        "name": name,
        "in": "query",
        "required": False,
        "schema": schema,
        "description": description,
    }


def _schema_for(spec: FilterField) -> dict[str, Any]:
    t = spec.type
    if t is FieldType.UUID:
        return {"type": "string", "format": "uuid"}
    if t is FieldType.ENUM:
        return {"type": "string", "enum": list(spec.choices)}
    if t is FieldType.INTEGER:
        return {"type": "integer"}
    if t is FieldType.DECIMAL:
        return {
            "type": "string",
            "description": f"Decimal 문자열(소수 {spec.decimal.scale}자리 이하)",
        }
    if t is FieldType.DATE:
        return {"type": "string", "format": "date"}
    if t is FieldType.DATETIME:
        return {"type": "string", "format": "date-time"}
    if t is FieldType.BOOLEAN:
        return {"type": "boolean"}
    return {"type": "string"}


def _err(field_name: str, code: str, message: str) -> FieldError:
    return FieldError(field=field_name, code=code, message=message)


def _list_error(
    errors: list[FieldError], filter_errors: list[FieldError], sort_errors: list[FieldError]
) -> ApiError:
    if any(e.code == "PAGE_SIZE_EXCEEDED" for e in errors):
        code, detail = "PAGE_SIZE_EXCEEDED", f"한 번에 {MAX_PAGE_SIZE}건까지 조회할 수 있습니다."
    elif filter_errors:
        code, detail = "INVALID_FILTER", "허용되지 않거나 올바르지 않은 필터가 있습니다."
    elif sort_errors:
        code, detail = "INVALID_SORT", "허용되지 않은 정렬 기준이 있습니다."
    else:
        code, detail = "BAD_REQUEST", "목록 조회 파라미터가 올바르지 않습니다."
    return ApiError(400, code, "Bad Request", detail=detail, errors=errors)


def parse_sort_choice(raw: str | None, allowed: Sequence[str], default: str) -> str:
    """정렬 키 하나만 고르는 목록(`ListSpec`을 쓰지 않는 메모리 정렬 목록, 예: `/admin/users`)의 정렬 검증.

    허용 밖이면 `ListSpec`과 같은 400 `INVALID_SORT`(`errors[]` = `sort`·`SORT_NOT_ALLOWED`) — 목록마다 다른 오류(422)를
    내지 않게 한다(api §4·§6.3). 비어 있으면 기본값."""
    if raw is None or raw == "":
        return default
    if raw not in allowed:
        error = _err("sort", "SORT_NOT_ALLOWED", f"정렬할 수 없는 필드입니다: {raw}")
        raise _list_error([error], [], [error])
    return raw
