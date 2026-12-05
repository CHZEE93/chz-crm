"""상품 API (V5, api-conventions §2·§3): `/products`.

- 조회 `catalog.read`(전 역할), 생성·수정·활성·비활성 `catalog.manage`(운영 관리자).
- 상태(`isActive`)는 PATCH로 바꾸지 않는다 — `actions/activate`·`actions/deactivate` 행위 엔드포인트.
- 생성·행위는 `Idempotency-Key`(선택), PATCH·행위는 `If-Match`(필수) — 실행기가 OpenAPI에 선언한다.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import Field
from sqlalchemy.orm import Session

from chz_crm.modules.catalog.application import product_service as svc
from chz_crm.modules.catalog.application.product_service import PRODUCT_LIST
from chz_crm.modules.catalog.domain.product import ProductType
from chz_crm.modules.iam import public as iam
from chz_crm.shared.api_model import ApiRequest, AvailableAction, VersionedModel
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.decimals import Rate, UnitPrice
from chz_crm.shared.errors import ApiError
from chz_crm.shared.listing import (
    ListQuery,
    Page,
)
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

PREFIX = "/products"

CATALOG_READ = iam.Permission("catalog.read")
CATALOG_MANAGE = iam.Permission("catalog.manage")

_TRIMMED = r"^\S(.*\S)?$"


class ProductItem(VersionedModel):
    """목록 항목. `availableActions`는 없다 — 행 메뉴는 단건 조회로 연다."""

    id: UUID
    code: str
    name: str
    type: Literal["GOODS", "SERVICE"]
    uom_id: UUID
    uom_code: str
    uom_name: str
    base_price: UnitPrice
    default_tax_rate_id: UUID | None
    default_tax_rate_code: str | None
    default_tax_rate: Rate | None
    is_active: bool
    is_sellable: bool
    master_source: Literal["CRM", "ERP"]


class ProductOut(ProductItem):
    """단건·생성·수정·활성/비활성 응답. 현재 사용자가 지금 할 수 있는 행위(`availableActions`, api §3.1)."""

    available_actions: list[AvailableAction]


class ProductCreateIn(ApiRequest):
    code: str = Field(min_length=1, max_length=50, pattern=_TRIMMED)
    name: str = Field(min_length=1, max_length=200, pattern=_TRIMMED)
    type: ProductType
    uom_id: UUID
    base_price: UnitPrice
    default_tax_rate_id: UUID | None = None
    is_sellable: bool = True


class ProductPatchIn(ApiRequest):
    """보낸 필드만 바꾼다. `isActive`는 받지 않는다(선언 밖 필드 422) — 행위 엔드포인트를 쓴다."""

    code: str | None = Field(default=None, min_length=1, max_length=50, pattern=_TRIMMED)
    name: str | None = Field(default=None, min_length=1, max_length=200, pattern=_TRIMMED)
    type: ProductType | None = None
    uom_id: UUID | None = None
    base_price: UnitPrice | None = None
    default_tax_rate_id: UUID | None = None
    is_sellable: bool | None = None


#: PATCH에서 null을 허용하지 않는 필드(NOT NULL 컬럼)
_NOT_NULL = ("code", "name", "type", "uom_id", "base_price", "is_sellable")


def present_items(session: Session, products: Sequence[Any]) -> list[ProductItem]:
    uoms = iam.unit_of_measure_refs(session, {p.uom_id for p in products})
    rates = iam.tax_rate_refs(
        session, {p.default_tax_rate_id for p in products if p.default_tax_rate_id}
    )
    out: list[ProductItem] = []
    for p in products:
        uom = uoms[p.uom_id]
        rate = rates.get(p.default_tax_rate_id) if p.default_tax_rate_id else None
        out.append(
            ProductItem(
                id=p.id,
                code=p.code,
                name=p.name,
                type=p.type,
                uom_id=p.uom_id,
                uom_code=uom.code,
                uom_name=uom.name,
                base_price=p.base_price,
                default_tax_rate_id=p.default_tax_rate_id,
                default_tax_rate_code=rate.code if rate else None,
                default_tax_rate=rate.rate if rate else None,
                is_active=p.is_active,
                is_sellable=p.is_sellable,
                master_source=p.master_source,
                version=p.version,
            )
        )
    return out


def _may_manage(authorization: iam.Authorization) -> bool:
    return any(
        g.access_level is iam.AccessLevel.FULL for g in authorization.grants_for("catalog.manage")
    )


def product_actions(authorization: iam.Authorization, product: Any) -> list[AvailableAction]:
    """api §3.1: `catalog.manage`가 없으면 행위가 없다. 이미 그 상태면 `INVALID_STATE_TRANSITION`으로 비활성."""
    if not _may_manage(authorization):
        return []
    active = bool(product.is_active)
    return [
        AvailableAction(action="update", enabled=True, reason_code=None),
        AvailableAction(
            action="activate",
            enabled=not active,
            reason_code="INVALID_STATE_TRANSITION" if active else None,
        ),
        AvailableAction(
            action="deactivate",
            enabled=active,
            reason_code=None if active else "INVALID_STATE_TRANSITION",
        ),
    ]


def present_detail(session: Session, authorization: iam.Authorization, product: Any) -> ProductOut:
    item = present_items(session, [product])[0]
    return ProductOut(
        **{name: getattr(item, name) for name in ProductItem.model_fields},
        available_actions=product_actions(authorization, product),
    )


def _auth(ctx: CommandContext) -> iam.Authorization:
    authorization: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
    return authorization


def build_router() -> APIRouter:
    router = APIRouter(prefix=PREFIX, tags=["catalog"])

    @router.get(
        "",
        response_model=Page[ProductItem],
        openapi_extra=PRODUCT_LIST.openapi_extra(),
        responses=problem_responses(400, 403),
    )
    def list_products(
        _auth: Annotated[iam.Authorization, Depends(CATALOG_READ)],
        query: Annotated[ListQuery, Depends(PRODUCT_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> Page[ProductItem]:
        def fn(s: Session) -> tuple[list[ProductItem], int]:
            rows, total = svc.list_products(s, query)
            return present_items(s, rows), total

        items, total = uow.run(fn)
        return query.to_page(items, total)

    @router.get("/{product_id}", response_model=ProductOut, responses=problem_responses(403, 404))
    def get_product(
        product_id: UUID,
        auth: Annotated[iam.Authorization, Depends(CATALOG_READ)],
        uow: UnitOfWorkDep,
    ) -> Response:
        def fn(s: Session) -> ProductOut:
            product = svc.get_product(s, product_id)
            if product is None:
                raise ApiError(404, "NOT_FOUND", "Not Found")
            return present_detail(s, auth, product)

        body = uow.run(fn)
        return versioned_response(body, body.version)

    @router.post(
        "",
        status_code=201,
        response_model=ProductOut,
        dependencies=[Depends(CATALOG_MANAGE.declared)],
        responses=problem_responses(403, 422),
    )
    def create_product(body: ProductCreateIn, runner: CommandRunnerDep) -> Response:
        def execute(ctx: CommandContext) -> CommandResult:
            product = svc.create_product(
                ctx.session,
                svc.ProductInput(
                    code=body.code,
                    name=body.name,
                    type=body.type.value,
                    uom_id=body.uom_id,
                    base_price=body.base_price,
                    default_tax_rate_id=body.default_tax_rate_id,
                    is_sellable=body.is_sellable,
                ),
            )
            return CommandResult(
                present_detail(ctx.session, _auth(ctx), product),
                status=201,
                version=product.version,
                location=f"/api/v1/products/{product.id}",
                resource_ref=f"product:{product.id}",
            )

        return runner.run(Command(authorize=CATALOG_MANAGE.authorize, execute=execute))

    @router.patch(
        "/{product_id}",
        response_model=ProductOut,
        dependencies=[Depends(CATALOG_MANAGE.declared)],
        responses=problem_responses(403, 404, 412, 422, 428),
    )
    def update_product(
        product_id: UUID, body: ProductPatchIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        sent = body.model_fields_set
        nulls = [f for f in _NOT_NULL if f in sent and getattr(body, f) is None]
        if nulls:
            raise svc.invalid(svc.JSON_NAME[nulls[0]], "비울 수 없는 필드입니다.")
        if not sent:
            raise svc.invalid("", "바꿀 필드를 하나 이상 보내 주세요.")
        changes = {f: getattr(body, f) for f in sent}
        if body.type is not None:
            changes["type"] = body.type.value

        def execute(ctx: CommandContext) -> CommandResult:
            product = svc.update_product(ctx.session, ctx.target, changes)
            return CommandResult(
                present_detail(ctx.session, _auth(ctx), product), version=product.version
            )

        return runner.run(
            Command(
                authorize=CATALOG_MANAGE.authorize,
                scope=lambda ctx: svc.load_target(ctx, product_id),
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    def _action(product_id: UUID, runner: VersionedCommandRunnerDep, *, active: bool) -> Response:
        def execute(ctx: CommandContext) -> CommandResult:
            product = svc.set_active(ctx.session, ctx.target, active=active)
            return CommandResult(
                present_detail(ctx.session, _auth(ctx), product), version=product.version
            )

        return runner.run(
            Command(
                authorize=CATALOG_MANAGE.authorize,
                scope=lambda ctx: svc.load_target(ctx, product_id),
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        "/{product_id}/actions/activate",
        response_model=ProductOut,
        dependencies=[Depends(CATALOG_MANAGE.declared)],
        responses=problem_responses(403, 404, 412, 428),
    )
    def activate_product(product_id: UUID, runner: VersionedCommandRunnerDep) -> Response:
        return _action(product_id, runner, active=True)

    @router.post(
        "/{product_id}/actions/deactivate",
        response_model=ProductOut,
        dependencies=[Depends(CATALOG_MANAGE.declared)],
        responses=problem_responses(403, 404, 412, 428),
    )
    def deactivate_product(product_id: UUID, runner: VersionedCommandRunnerDep) -> Response:
        return _action(product_id, runner, active=False)

    return router
