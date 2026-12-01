"""F-07 테스트 전용 샘플 리소스(테이블·라우터). 업무 엔터티가 아니다.

앱 metadata와 분리된 metadata를 써서 마이그레이션·스키마 일치 검사에 섞이지 않는다.
라우터는 테스트 안에서만 앱에 등록한다. 단계 함수는 `Hooks`로 순서 기록·차단·거부를 흉내 낸다.
"""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from pydantic import Field
from sqlalchemy import (
    Column,
    DateTime,
    MetaData,
    Numeric,
    String,
    Table,
    Uuid,
    func,
    select,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from chz_crm.shared.api_model import ApiModel, ApiRequest, VersionedModel
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    IdempotencyMode,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.db import NAMING_CONVENTION
from chz_crm.shared.decimals import RATE, Money, Quantity, Rate, UnitPrice
from chz_crm.shared.errors import ApiError
from chz_crm.shared.listing import (
    CursorPage,
    FieldType,
    FilterField,
    ListQuery,
    ListSpec,
    Page,
    PageMode,
    SortField,
)
from chz_crm.shared.lock_timeout import current_lock_timeout
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.tenancy import TenantContext
from chz_crm.shared.uow import Rejected, UnitOfWorkDep, ensure_version


class F07Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


#: `company_id → company(id)` FK(믹스인) 해석용 자리표시. 실제 테이블은 마이그레이션이 만든 `company`다.
COMPANY_STUB = Table("company", F07Base.metadata, Column("id", Uuid, primary_key=True))
#: `created_by`·`updated_by` → app_user(id) FK(믹스인, F-04) 해석용 자리표시. 실제 테이블은 마이그레이션의 app_user.
APP_USER_STUB = Table("app_user", F07Base.metadata, Column("id", Uuid, primary_key=True))


class Item(CompanyScoped, Versioned, F07Base):
    __tablename__ = "f07_sample_item"

    name: Mapped[str] = mapped_column(String(100), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="OPEN")
    quantity: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    unit_price: Mapped[Decimal | None] = mapped_column(Numeric(19, 4))
    discount_rate: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(19, 4), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Fact(CompanyScoped, F07Base):
    """거부 + 커밋에서 남는 사실 기록 (예: 만료 이력)."""

    __tablename__ = "f07_sample_fact"
    __company_table_args__ = (company_fk("item_id", "f07_sample_item"),)
    __commit_on_rejection__ = True

    item_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    event: Mapped[str] = mapped_column(String(50), nullable=False)


# ------------------------------------------------------------------ 스키마


class LineIn(ApiRequest):
    unit_price: UnitPrice
    quantity: Quantity


class ItemIn(ApiRequest):
    name: str = Field(min_length=1, max_length=50)
    quantity: Quantity
    unit_price: UnitPrice | None = None
    discount_rate: Rate | None = None
    total: Money
    occurred_at: datetime
    lines: list[LineIn] = Field(default_factory=list)
    #: 테스트 제어: execute에서 일반 업무 거부(409, 롤백)
    fail: bool = False


class RenameIn(ApiRequest):
    name: str = Field(min_length=1, max_length=50)


class ItemOut(VersionedModel):
    id: UUID
    name: str
    status: str
    quantity: Quantity
    unit_price: UnitPrice | None
    discount_rate: Rate | None
    total: Money
    occurred_at: datetime

    @classmethod
    def of(cls, item: Item) -> ItemOut:
        return cls(
            id=item.id,
            version=item.version,
            name=item.name,
            status=item.status,
            quantity=item.quantity,
            unit_price=item.unit_price,
            discount_rate=item.discount_rate,
            total=Money(currency=item.currency, amount=item.total_amount),
            occurred_at=item.occurred_at,
        )


class FeedItem(ApiModel):
    id: UUID
    name: str
    occurred_at: datetime
    version: int


# ------------------------------------------------------------------ 훅(테스트 제어)


@dataclass
class Hooks:
    log: list[str] = field(default_factory=list)
    trails: list[list[str]] = field(default_factory=list)
    deny_users: set[UUID] = field(default_factory=set)
    execute_started: threading.Event = field(default_factory=threading.Event)
    execute_gate: threading.Event | None = None
    executed: int = 0
    lock_timeout_seen: list[str] = field(default_factory=list)
    business_result: CommandResult | None = None
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def record(self, name: str) -> None:
        with self._lock:
            self.log.append(name)


def hooks_of(request: Request) -> Hooks:
    hooks: Hooks = request.app.state.f07_hooks
    return hooks


def tenant_from_headers(request: Request) -> None:
    """인증(F-04) 대역: 테스트 헤더로 기업 컨텍스트를 넣는다."""
    company = request.headers.get("X-Test-Company")
    user = request.headers.get("X-Test-User")
    if company and user:
        request.state.tenant = TenantContext(company_id=UUID(company), user_id=UUID(user))


def _authorize(hooks: Hooks) -> Any:
    def authorize(ctx: CommandContext) -> None:
        hooks.record("authorize:replay" if ctx.replay else "authorize")
        if ctx.tenant.user_id in hooks.deny_users:
            raise ApiError(403, "FORBIDDEN", "Forbidden")

    return authorize


def _create_execute(hooks: Hooks, body: ItemIn) -> Any:
    def execute(ctx: CommandContext) -> CommandResult:
        hooks.record("execute")
        hooks.trails.append([str(s) for s in ctx.sink])
        hooks.execute_started.set()
        if hooks.execute_gate is not None and not hooks.execute_gate.wait(timeout=15):
            raise RuntimeError("execute_gate 대기 시간 초과")
        if body.fail:
            raise ApiError(409, "SAMPLE_REJECTED", "Conflict", next_action="RELOAD")
        item = Item(
            name=body.name,
            quantity=body.quantity,
            unit_price=body.unit_price,
            discount_rate=body.discount_rate,
            currency=body.total.currency,
            total_amount=body.total.amount,
            occurred_at=body.occurred_at,
        )
        ctx.session.add(item)
        ctx.session.flush()
        with hooks._lock:
            hooks.executed += 1
        return CommandResult(
            ItemOut.of(item),
            status=201,
            version=item.version,
            location=f"/api/v1/f07/items/{item.id}",
            resource_ref=f"f07_item:{item.id}",
        )

    return execute


# ------------------------------------------------------------------ 목록 선언

ITEM_LIST = ListSpec(
    id_column=Item.id,
    filters={
        "name": FilterField(Item.name, FieldType.STRING),
        "status": FilterField(Item.status, FieldType.ENUM, choices=("OPEN", "CLOSED")),
        "quantity": FilterField(Item.quantity, FieldType.DECIMAL),
        "unitPrice": FilterField(Item.unit_price, FieldType.DECIMAL, nullable=True),
        "discountRate": FilterField(Item.discount_rate, FieldType.DECIMAL, decimal=RATE),
        "occurredAt": FilterField(Item.occurred_at, FieldType.DATETIME),
        "id": FilterField(Item.id, FieldType.UUID),
    },
    sorts={
        "name": SortField(Item.name, FieldType.STRING),
        "occurredAt": SortField(Item.occurred_at, FieldType.DATETIME),
        "quantity": SortField(Item.quantity, FieldType.DECIMAL),
    },
    default_sort=("name",),
    search=lambda q: Item.name.ilike(f"%{q}%"),
    extra_params={"scope": "범위 mine|all (F-05)"},
)

FEED = ListSpec(
    id_column=Item.id,
    filters={"status": FilterField(Item.status, FieldType.ENUM, choices=("OPEN", "CLOSED"))},
    sorts={"occurredAt": SortField(Item.occurred_at, FieldType.DATETIME)},
    default_sort=("-occurredAt",),
    mode=PageMode.CURSOR,
)


# ------------------------------------------------------------------ 라우터


def build_router() -> APIRouter:
    router = APIRouter(prefix="/api/v1/f07", dependencies=[Depends(tenant_from_headers)])

    @router.post(
        "/items",
        status_code=201,
        response_model=ItemOut,
        responses=problem_responses(400, 409, 422),
    )
    def create_item(body: ItemIn, runner: CommandRunnerDep, request: Request) -> Response:
        hooks = hooks_of(request)
        return runner.run(
            Command(authorize=_authorize(hooks), execute=_create_execute(hooks, body))
        )

    @router.get("/items/{item_id}", response_model=ItemOut, responses=problem_responses(404))
    def get_item(item_id: UUID, uow: UnitOfWorkDep) -> Response:
        def fn(s: Any) -> Response:
            item = s.scalars(select(Item).where(Item.id == item_id)).one_or_none()
            if item is None:
                raise ApiError(404, "NOT_FOUND", "Not Found")
            return versioned_response(ItemOut.of(item), item.version)

        result: Response = uow.run(fn)
        return result

    @router.post(
        "/items/{item_id}/actions/rename",
        response_model=ItemOut,
        responses=problem_responses(400, 404, 409, 412, 422, 428),
    )
    def rename(
        item_id: UUID, body: RenameIn, runner: VersionedCommandRunnerDep, request: Request
    ) -> Response:
        hooks = hooks_of(request)

        def scope(ctx: CommandContext) -> None:
            hooks.record("scope")
            ctx.load_target(Item, item_id)

        def current_version(ctx: CommandContext) -> int:
            hooks.record("if_match")
            version: int = ctx.target.version
            return version

        def business(ctx: CommandContext) -> CommandResult | None:
            hooks.record("business_idempotency")
            return hooks.business_result

        def execute(ctx: CommandContext) -> CommandResult:
            hooks.record("execute")
            hooks.trails.append([str(s) for s in ctx.sink])
            hooks.lock_timeout_seen.append(current_lock_timeout(ctx.session))
            item: Item = ctx.target
            item.name = body.name
            ctx.session.flush()
            with hooks._lock:
                hooks.executed += 1
            return CommandResult(ItemOut.of(item), version=item.version)

        return runner.run(
            Command(
                authorize=_authorize(hooks),
                scope=scope,
                business_idempotency=business,
                current_version=current_version,
                execute=execute,
            )
        )

    @router.post(
        "/items/{item_id}/actions/expire",
        response_model=ItemOut,
        responses=problem_responses(409, 412, 428),
    )
    def expire(item_id: UUID, runner: VersionedCommandRunnerDep, request: Request) -> Response:
        """거부 + 커밋(rules §5 방식 A): 만료 사실만 남기고 409."""
        hooks = hooks_of(request)

        def execute(ctx: CommandContext) -> Rejected:
            hooks.record("execute")
            already = ctx.session.scalar(
                select(func.count()).select_from(Fact).where(Fact.item_id == item_id)
            )
            if not already:
                ctx.session.add(Fact(item_id=item_id, event="EXPIRED"))
            return Rejected("SAMPLE_EXPIRED", detail="만료되었습니다.")

        return runner.run(
            Command(
                authorize=_authorize(hooks),
                scope=lambda ctx: ctx.load_target(Item, item_id) and None,
                execute=execute,
            )
        )

    @router.post("/items/{item_id}/actions/stale", responses=problem_responses(412))
    def stale(item_id: UUID, runner: CommandRunnerDep, request: Request) -> Response:
        """ensure_version 충돌 → VersionConflict → 412 변환 확인용."""
        hooks = hooks_of(request)

        def execute(ctx: CommandContext) -> CommandResult:
            ensure_version(ctx.target, ctx.target.version + 1)
            raise AssertionError("unreachable")

        return runner.run(
            Command(
                authorize=_authorize(hooks),
                scope=lambda ctx: ctx.load_target(Item, item_id) and None,
                execute=execute,
            )
        )

    @router.post("/items/{item_id}/actions/needs-key", responses=problem_responses(400))
    def needs_key(item_id: UUID, runner: CommandRunnerDep, request: Request) -> Response:
        hooks = hooks_of(request)
        return runner.run(
            Command(
                authorize=_authorize(hooks),
                execute=lambda ctx: CommandResult({"ok": True}),
                idempotency=IdempotencyMode.REQUIRED,
            )
        )

    @router.get(
        "/items",
        response_model=Page[ItemOut],
        openapi_extra=ITEM_LIST.openapi_extra(),
        responses=problem_responses(400),
    )
    def list_items(
        query: Annotated[ListQuery, Depends(ITEM_LIST.parse_request)], uow: UnitOfWorkDep
    ) -> Page[ItemOut]:
        rows, total = uow.run(lambda s: query.fetch_offset(s, select(Item)))
        return query.to_page([ItemOut.of(r) for r in rows], total)

    @router.get(
        "/feed",
        response_model=CursorPage[FeedItem],
        openapi_extra=FEED.openapi_extra(),
        responses=problem_responses(400),
    )
    def feed(
        query: Annotated[ListQuery, Depends(FEED.parse_request)], uow: UnitOfWorkDep
    ) -> CursorPage[FeedItem]:
        rows, next_cursor = uow.run(lambda s: query.fetch_cursor(s, select(Item)))
        return query.to_cursor_page(
            [
                FeedItem(id=r.id, name=r.name, occurred_at=r.occurred_at, version=r.version)
                for r in rows
            ],
            next_cursor,
        )

    return router


#: 테스트 DB에 만들 샘플 테이블 (company 자리표시 제외)
F07_TABLES = [Item.__table__, Fact.__table__]
