"""연동 요청 조회·수동 재개·매핑 정정 (integration-contract §5.0·§5.3, api-conventions §3·§4, V7 C-11·C-12).

- 목록은 cursor(`limit`·`cursor` → `nextCursor`, 기본 정렬 `-createdAt`).
- 수동 재개 `retry`: ACTION_REQUIRED·RETRYABLE_FAILURE → PENDING, 자동 재시도 횟수 0, `next_attempt_at = now`.
  키·`event_id`·상업 스냅샷은 그대로이고 매핑은 다음 점유 때 새로 읽는다. 그 밖의 상태는 409
  `INTEGRATION_NOT_RETRYABLE`. 다음 시도는 `lookup`부터 한다(Worker — 이전 시도가 있으면).
- 매핑 정정 `update_mappings`: 스냅샷의 고객·라인 품목에 대한 `external_ref`를 등록·정정한다. 스냅샷·해시는 바꾸지
  않는다. 요청 행은 `version`만 올린다(If-Match 대상, 다른 운영자의 동시 정정을 412로). PROCESSING(Worker가 처리 중 —
  점유 토큰이 `version`)·SUCCEEDED(종결)는 409 `INTEGRATION_NOT_RETRYABLE`.

잠금: 대상 `integration_request FOR UPDATE`(rules §3.1 순서상 업무 행 중 마지막) — 매핑 행은 그 뒤에 쓴다.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration.application import mappings
from chz_crm.modules.integration.application.access import (
    REQUEST_SCOPE,
    allowed,
)
from chz_crm.modules.integration.application.dto import (
    ActionDetailOut,
    ActionItemOut,
    AttemptOut,
    CustomerMappingOut,
    CustomerRefOut,
    IntegrationMappingsIn,
    IntegrationRequestDetail,
    IntegrationRequestItem,
    IntegrationRequestSummaryOut,
    IntegrationRetryIn,
    LineMappingOut,
    QuotationRefOut,
    RequestLineOut,
    ResolvedMappingOut,
    StatusCountOut,
    TotalsOut,
)
from chz_crm.modules.integration.domain.requests import (
    CLAIMABLE,
    ActionCode,
    RequestStatus,
    RetryPolicy,
    action_text,
    block_reason_mapping,
    block_reason_retry,
)
from chz_crm.modules.integration.infrastructure.models import (
    INTEGRATION_REQUEST_STATUSES,
    IntegrationAttempt,
    IntegrationRequest,
)
from chz_crm.shared.api_model import AvailableAction
from chz_crm.shared.audit import AuditContext, record_audit
from chz_crm.shared.errors import ApiError, FieldError
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, PageMode, SortField

RETRY = "retry"
UPDATE_MAPPINGS = "update-mappings"
#: 422 필드 코드: ERP ID가 같은 대상 ERP의 다른 고객·품목에 이미 연결됨(api §6.2, PM 승인 2026-12-12)
EXTERNAL_ID_ALREADY_LINKED = "EXTERNAL_ID_ALREADY_LINKED"


def _search(q: str) -> Any:
    like = f"%{q.strip()}%"
    snap = IntegrationRequest.commercial_snapshot
    return or_(
        snap["quotation"]["quoteNumber"].astext.ilike(like),
        snap["customer"]["name"].astext.ilike(like),
        snap["customer"]["accountNumber"].astext.ilike(like),
        IntegrationRequest.external_order_ref.ilike(like),
    )


REQUEST_LIST = ListSpec(
    id_column=IntegrationRequest.id,
    filters={
        "status": FilterField(
            IntegrationRequest.status, FieldType.ENUM, choices=INTEGRATION_REQUEST_STATUSES
        ),
        "actionCode": FilterField(
            IntegrationRequest.action_code,
            FieldType.ENUM,
            choices=tuple(c.value for c in ActionCode),
        ),
        "sourceRevisionId": FilterField(IntegrationRequest.source_revision_id, FieldType.UUID),
        "isMock": FilterField(IntegrationRequest.is_mock, FieldType.BOOLEAN),
        "createdAt": FilterField(IntegrationRequest.created_at, FieldType.DATETIME),
    },
    sorts={
        "createdAt": SortField(IntegrationRequest.created_at, FieldType.DATETIME),
        "updatedAt": SortField(IntegrationRequest.updated_at, FieldType.DATETIME),
        "nextAttemptAt": SortField(IntegrationRequest.next_attempt_at, FieldType.DATETIME),
    },
    default_sort=("-createdAt",),
    mode=PageMode.CURSOR,
    search=_search,
)


#: 상태별 건수(탭) — 목록과 같은 필터에서 `status`만 뺀다(탭이 곧 상태 필터)
REQUEST_SUMMARY = ListSpec(
    id_column=IntegrationRequest.id,
    filters={k: v for k, v in REQUEST_LIST.filters.items() if k != "status"},
    sorts=REQUEST_LIST.sorts,
    default_sort=REQUEST_LIST.default_sort,
    mode=PageMode.CURSOR,
    search=_search,
)
#: 건수 응답 OpenAPI에 광고하지 않는 목록 전용 파라미터
SUMMARY_HIDDEN_PARAMS = frozenset({"sort", "limit", "cursor"})

# ---------------------------------------------------------------- 오류


def not_retryable(status: str) -> ApiError:
    return ApiError(
        409,
        "INTEGRATION_NOT_RETRYABLE",
        "Conflict",
        detail=f"현재 상태({status})에서는 할 수 없습니다. 새로고침해 최신 상태를 확인해 주세요.",
        next_action="RELOAD",
    )


def validation_errors(items: list[tuple[str, str, str]]) -> ApiError:
    errors = [FieldError(field=f, code=c, message=m) for f, c, m in items]
    return ApiError(
        422,
        "VALIDATION_ERROR",
        "Validation failed",
        detail=f"{len(errors)}개 항목을 확인해 주세요.",
        errors=errors,
        next_action="FIX_FIELDS",
    )


# ---------------------------------------------------------------- 조회


def list_requests(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[IntegrationRequest], str | None]:
    stmt: Select[Any] = REQUEST_SCOPE.resolve(authorization).apply(select(IntegrationRequest))
    rows, next_cursor = query.fetch_cursor(session, stmt)
    return list(rows), next_cursor


def get_request(
    session: Session, request_id: UUID, authorization: iam.Authorization
) -> IntegrationRequest:
    row, _ = REQUEST_SCOPE.get(session, request_id, authorization)
    request: IntegrationRequest = row
    return request


def load_for_command(
    session: Session, authorization: iam.Authorization, request_id: UUID, permission: str
) -> IntegrationRequest:
    """행위 대상: 행위 권한의 범위로 찾고 `FOR UPDATE`(없음·다른 기업 = 404)."""
    row, _ = REQUEST_SCOPE.get(session, request_id, authorization, permission, for_update=True)
    request: IntegrationRequest = row
    return request


def status_counts(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> IntegrationRequestSummaryOut:
    """같은 스코프·필터로 `GROUP BY status`. 없는 상태는 0."""
    scope = REQUEST_SCOPE.resolve(authorization)
    base: Any = select(IntegrationRequest.status, func.count()).select_from(IntegrationRequest)
    stmt = query.where(scope.apply(base)).group_by(IntegrationRequest.status)
    counts = {status: int(n) for status, n in session.execute(stmt).all()}
    items = [StatusCountOut(status=s, count=counts.get(s, 0)) for s in INTEGRATION_REQUEST_STATUSES]
    return IntegrationRequestSummaryOut(total=sum(i.count for i in items), by_status=items)


# ---------------------------------------------------------------- 수동 재개


def retry(
    session: Session, request: IntegrationRequest, body: IntegrationRetryIn, *, now: datetime
) -> IntegrationRequest:
    reason = body.reason.strip()
    if not reason:
        raise validation_errors([("reason", "REASON_REQUIRED", "재시도 사유를 입력해 주세요.")])
    if block_reason_retry(request.status) is not None:
        raise not_retryable(request.status)
    previous = request.status
    request.status = RequestStatus.PENDING.value
    request.auto_attempts = 0
    request.next_attempt_at = now
    request.claimed_at = None
    request.claim_expires_at = None
    session.flush()
    record_audit(
        session,
        "integration.retry",
        request,
        context=AuditContext(
            reason=reason,
            extra={"previousStatus": previous, "actionCode": request.action_code},
        ),
    )
    return request


# ---------------------------------------------------------------- 매핑 정정


def update_mappings(
    session: Session,
    request: IntegrationRequest,
    body: IntegrationMappingsIn,
    *,
    now: datetime,
    actor: UUID,
) -> IntegrationRequest:
    if block_reason_mapping(request.status) is not None:
        raise not_retryable(request.status)
    snapshot = request.commercial_snapshot
    errors: list[tuple[str, str, str]] = []
    if body.customer is None and not body.lines:
        errors.append(("lines", "REQUIRED", "고객 또는 라인 매핑을 하나 이상 입력해 주세요."))

    changes: list[mappings.MappingChange] = []
    if body.customer is not None:
        changes.append(
            mappings.MappingChange(
                mappings.CUSTOMER,
                mappings.snapshot_customer_id(snapshot),
                body.customer.erp_customer_id.strip(),
                None,
                "customer.erpCustomerId",
            )
        )

    by_no = {int(line["lineNo"]): line for line in mappings.snapshot_lines(snapshot)}
    seen_lines: set[int] = set()
    by_product: dict[UUID, tuple[str, str | None]] = {}
    for i, line in enumerate(body.lines):
        snap = by_no.get(line.line_no)
        if snap is None:
            errors.append(
                (f"lines[{i}].lineNo", "INVALID_VALUE", "이 요청에 없는 라인 번호입니다.")
            )
            continue
        if line.line_no in seen_lines:
            errors.append(
                (f"lines[{i}].lineNo", "INVALID_VALUE", "같은 라인 번호가 두 번 있습니다.")
            )
            continue
        seen_lines.add(line.line_no)
        product_id = UUID(str(snap["productCrmId"]))
        value = (line.erp_item_id.strip(), line.erp_uom.strip() if line.erp_uom else None)
        if product_id in by_product:
            if by_product[product_id] != value:
                errors.append(
                    (
                        f"lines[{i}].erpItemId",
                        "INVALID_VALUE",
                        "같은 품목의 다른 라인과 매핑이 다릅니다. 품목 매핑은 품목당 하나입니다.",
                    )
                )
            continue
        by_product[product_id] = value
        changes.append(
            mappings.MappingChange(
                mappings.PRODUCT, product_id, value[0], value[1], f"lines[{i}].erpItemId"
            )
        )

    # 같은 ERP ID가 다른 CRM 엔터티에 이미 연결됐거나 이번 본문 안에서 겹치면 거부(UNIQUE external_id)
    for entity_type in (mappings.CUSTOMER, mappings.PRODUCT):
        typed = [c for c in changes if c.entity_type == entity_type]
        owners = mappings.owners_of_external_ids(
            session, entity_type, [c.external_id for c in typed]
        )
        claimed: dict[str, UUID] = {}
        for change in typed:
            owner = owners.get(change.external_id)
            other = claimed.setdefault(change.external_id, change.entity_id)
            if (owner is not None and owner != change.entity_id) or other != change.entity_id:
                errors.append(
                    (
                        change.field,
                        EXTERNAL_ID_ALREADY_LINKED,
                        "이 ERP ID는 다른 "
                        + ("고객" if entity_type == mappings.CUSTOMER else "품목")
                        + "에 이미 연결되어 있습니다.",
                    )
                )
    if errors:
        raise validation_errors(errors)

    before = mappings.existing(session, changes)
    for change in changes:
        row_id = mappings.upsert(session, change, now=now, actor=actor)
        old = before.get((change.entity_type, change.entity_id))
        diff: dict[str, tuple[Any, Any]] = {}
        if old is None or old[0] != change.external_id:
            diff["external_id"] = (old[0] if old else None, change.external_id)
        if change.entity_type == mappings.PRODUCT and (
            old is None or old[1] != change.external_uom
        ):
            diff["external_uom"] = (old[1] if old else None, change.external_uom)
        if diff:
            record_audit(
                session,
                "integration.mapping.update",
                entity_id=row_id,
                changes=diff,
                context=AuditContext(
                    request_ref=f"integration_request:{request.id}",
                    extra={
                        "entityType": change.entity_type,
                        "entityId": str(change.entity_id),
                    },
                ),
            )
    # 요청 행은 바뀐 값이 없어도 version을 올린다(If-Match 대상 — 매핑 상태 표현이 바뀌었다)
    flag_modified(request, "updated_at")
    session.flush()
    return request


# ---------------------------------------------------------------- 표현


def _quotation(snapshot: Mapping[str, Any]) -> QuotationRefOut:
    q = snapshot["quotation"]
    return QuotationRefOut(
        id=UUID(str(q["crmId"])),
        quote_number=q["quoteNumber"],
        revision_id=UUID(str(q["revisionId"])),
        revision_no=int(q["revisionNo"]),
    )


def _customer(snapshot: Mapping[str, Any]) -> CustomerRefOut:
    c = snapshot["customer"]
    return CustomerRefOut(
        id=UUID(str(c["crmId"])), account_number=c["accountNumber"], name=c["name"]
    )


def _item_fields(row: IntegrationRequest) -> dict[str, Any]:
    snap = row.commercial_snapshot
    waiting = row.status in CLAIMABLE
    return {
        "id": row.id,
        "version": row.version,
        "request_type": row.request_type,
        "target_system": row.target_system,
        "target_id": row.target_id,
        "status": row.status,
        "action_code": row.action_code,
        "auto_attempts": row.auto_attempts,
        "next_attempt_at": row.next_attempt_at if waiting else None,
        "external_order_ref": row.external_order_ref,
        "is_mock": row.is_mock,
        "quotation": _quotation(snap),
        "customer": _customer(snap),
        "currency": snap["currency"],
        "grand_total": snap["totals"]["grandTotal"],
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


def request_item(row: IntegrationRequest) -> IntegrationRequestItem:
    return IntegrationRequestItem(**_item_fields(row))


def _resolved(value: Mapping[str, Any] | None) -> ResolvedMappingOut | None:
    if not value:
        return None
    return ResolvedMappingOut(
        resolved_at=datetime.fromisoformat(value["resolvedAt"]),
        customer=CustomerMappingOut(
            erp_customer_id=(value.get("customer") or {}).get("erpCustomerId")
        ),
        lines=[
            LineMappingOut(
                line_no=int(line["lineNo"]),
                erp_item_id=line.get("erpItemId"),
                erp_uom=line.get("erpUom"),
            )
            for line in value.get("lines") or []
        ],
    )


def _action_detail(row: IntegrationRequest) -> ActionDetailOut | None:
    if row.status != RequestStatus.ACTION_REQUIRED.value or row.action_detail is None:
        return None
    detail = row.action_detail
    items = []
    for item in detail.get("items") or []:
        code = item.get("code") or row.action_code
        if code not in {c.value for c in ActionCode}:
            continue
        items.append(
            ActionItemOut(
                target=item.get("target", "LINE"),
                line_no=item.get("lineNo"),
                code=code,
                message=item.get("message"),
            )
        )
    return ActionDetailOut(message=detail.get("message"), items=items)


def available_actions(
    authorization: iam.Authorization, row: IntegrationRequest
) -> list[AvailableAction]:
    actions: list[AvailableAction] = []
    if allowed(authorization, "integration.retry"):
        reason = block_reason_retry(row.status)
        actions.append(AvailableAction(action=RETRY, enabled=reason is None, reason_code=reason))
    if allowed(authorization, "integration.mapping.manage"):
        reason = block_reason_mapping(row.status)
        actions.append(
            AvailableAction(action=UPDATE_MAPPINGS, enabled=reason is None, reason_code=reason)
        )
    return actions


def request_detail(
    session: Session,
    authorization: iam.Authorization,
    row: IntegrationRequest,
    policy: RetryPolicy | None = None,
) -> IntegrationRequestDetail:
    snap = row.commercial_snapshot
    policy = policy or RetryPolicy()
    found = mappings.current(session, snap)
    attempts = session.scalars(
        select(IntegrationAttempt)
        .where(IntegrationAttempt.request_id == row.id)
        .order_by(IntegrationAttempt.attempt_no)
    ).all()
    last_resolved = next(
        (a.resolved_mapping for a in reversed(attempts) if a.resolved_mapping), None
    )
    text = action_text(row.action_code) if row.status == "ACTION_REQUIRED" else None
    lines = []
    for line in mappings.snapshot_lines(snap):
        product_id = UUID(str(line["productCrmId"]))
        item = found.products.get(product_id)
        lines.append(
            RequestLineOut(
                line_no=int(line["lineNo"]),
                product_id=product_id,
                product_code=line["productCode"],
                product_name=line["productName"],
                uom_code=line["uomCode"],
                quantity=line["quantity"],
                unit_price=line["unitPrice"],
                discount_rate=line["discountRate"],
                line_net=line["lineNet"],
                tax_rate=line["taxRate"],
                line_tax=line["lineTax"],
                mapping=LineMappingOut(
                    line_no=int(line["lineNo"]),
                    erp_item_id=item.erp_item_id if item else None,
                    erp_uom=item.erp_uom if item else None,
                ),
            )
        )
    totals = snap["totals"]
    return IntegrationRequestDetail(
        **_item_fields(row),
        action_message=text.message if text else None,
        action_guidance=text.guidance if text else None,
        action_detail=_action_detail(row),
        max_auto_retries=policy.max_auto_retries,
        idempotency_key=row.idempotency_key,
        event_id=row.event_id,
        commercial_hash=f"sha256:{row.commercial_snapshot_hash}",
        claim_expires_at=row.claim_expires_at if row.status == "PROCESSING" else None,
        totals=TotalsOut(
            subtotal=totals["subtotal"],
            tax_total=totals["taxTotal"],
            grand_total=totals["grandTotal"],
        ),
        customer_mapping=CustomerMappingOut(erp_customer_id=found.customer),
        lines=lines,
        last_resolved_mapping=_resolved(last_resolved),
        attempts=[
            AttemptOut(
                attempt_no=a.attempt_no,
                trigger=a.trigger,
                started_at=a.started_at,
                finished_at=a.finished_at,
                result=a.result,
                action_code=a.action_code,
                error=a.error,
                resolved_mapping=_resolved(a.resolved_mapping),
            )
            for a in attempts
        ],
        available_actions=available_actions(authorization, row),
    )
