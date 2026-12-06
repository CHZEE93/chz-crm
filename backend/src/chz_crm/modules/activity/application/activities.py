"""활동 서비스: 타임라인 목록·단건·기록·수정 (C-05, functional-requirements C1, dm §3.2 "Activity·Task").

- 목록은 cursor 키셋(`occurred_at DESC, id ASC`)이라 조회 중 활동이 추가돼도 이미 본 범위와 겹치거나 건너뛰지 않는다.
- 조회 범위는 `access.ACTIVITY_SCOPE` 한 곳(자기 활동 + 자기 소유 기회·Lead에 연결된 활동, 영업 관리자는 전체).
- 영업기회 타임라인(`?opportunityId=`)은 `opportunity_id = X OR lead_id = X.source_lead_id`(dm §3.2) — 조회자가 그
  기회를
  볼 수 있을 때만 원본 Lead까지 넓힌다.
- 연결은 만든 뒤 바꾸지 않는다. 기록·수정은 감사(`record_audit`)를 남긴다.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from chz_crm.modules.activity.application import errors as err
from chz_crm.modules.activity.application.access import ACTIVITY_SCOPE
from chz_crm.modules.activity.application.dto import ActivityCreateIn, ActivityPatchIn
from chz_crm.modules.activity.application.links import lock_links, plan_links
from chz_crm.modules.activity.infrastructure.models import ACTIVITY_TYPES, NOTE, Activity
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales import public as sales
from chz_crm.shared.audit import record_audit
from chz_crm.shared.errors import ApiError, FieldError
from chz_crm.shared.listing import (
    FieldType,
    FilterField,
    ListQuery,
    ListSpec,
    PageMode,
    SortField,
)

# ---------------------------------------------------------------- 목록


def _search(q: str) -> Any:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    return or_(
        Activity.subject.ilike(pattern, escape="\\"), Activity.body.ilike(pattern, escape="\\")
    )


#: 활동 타임라인 선언(cursor) — 기본 정렬 `-occurredAt`(동률 id ASC). 관련 패널 표준 필터(api §4):
#: `accountId`·`contactId`·`leadId`는 일치, `opportunityId`는 원본 Lead 활동을 포함해 따로 처리한다(`extras`).
ACTIVITY_LIST = ListSpec(
    id_column=Activity.id,
    filters={
        "accountId": FilterField(Activity.account_id, FieldType.UUID),
        "contactId": FilterField(Activity.contact_id, FieldType.UUID),
        "leadId": FilterField(Activity.lead_id, FieldType.UUID),
        "activityType": FilterField(Activity.activity_type, FieldType.ENUM, choices=ACTIVITY_TYPES),
        "ownerUserId": FilterField(Activity.owner_user_id, FieldType.UUID),
        "occurredAt": FilterField(Activity.occurred_at, FieldType.DATETIME),
    },
    sorts={"occurredAt": SortField(Activity.occurred_at, FieldType.DATETIME)},
    default_sort=("-occurredAt",),
    mode=PageMode.CURSOR,
    search=_search,
    extra_params={
        "opportunityId": "영업기회 id. 그 기회의 활동에 원본 Lead(`source_lead_id`)의 활동을 더한다(`fromLead`)."
    },
)


def _invalid_filter(field: str, message: str) -> ApiError:
    return ApiError(
        400,
        "INVALID_FILTER",
        "Bad Request",
        errors=[FieldError(field=field, code="INVALID_FILTER_VALUE", message=message)],
    )


def opportunity_condition(
    session: Session, authorization: iam.Authorization, opportunity_id: UUID
) -> ColumnElement[bool]:
    """기회 타임라인 조건. 조회자가 그 기회를 볼 수 있으면 원본 Lead의 활동까지 넓힌다(범위 함수가 최종 거른다)."""
    cond = Activity.opportunity_id == opportunity_id
    if sales.resolve_opportunity(session, authorization, opportunity_id) is not None:
        source = sales.source_lead_ids(session, [opportunity_id]).get(opportunity_id)
        if source is not None:
            return or_(cond, Activity.lead_id == source)
    return cond


def list_activities(
    session: Session, query: ListQuery, authorization: iam.Authorization
) -> tuple[list[Activity], str | None]:
    scope = ACTIVITY_SCOPE.resolve(authorization)
    stmt = select(Activity).where(scope.condition)
    raw = query.extras.get("opportunityId")
    if raw is not None:
        try:
            opportunity_id = UUID(raw)
        except ValueError:
            raise _invalid_filter("opportunityId", "UUID 형식이 아닙니다.") from None
        stmt = stmt.where(opportunity_condition(session, authorization, opportunity_id))
    return query.fetch_cursor(session, stmt)


def count_visible(
    session: Session,
    authorization: iam.Authorization,
    *,
    account_id: UUID | None = None,
    contact_id: UUID | None = None,
    lead_id: UUID | None = None,
    opportunity_id: UUID | None = None,
) -> int | None:
    """`/activities?<필터>`의 전체 건수와 같은 값(조회자 범위). 읽기 권한이 없으면 None."""
    if not authorization.has("activity.read"):
        return None
    scope = ACTIVITY_SCOPE.resolve(authorization)
    stmt = select(func.count()).select_from(Activity).where(scope.condition)
    if account_id is not None:
        stmt = stmt.where(Activity.account_id == account_id)
    if contact_id is not None:
        stmt = stmt.where(Activity.contact_id == contact_id)
    if lead_id is not None:
        stmt = stmt.where(Activity.lead_id == lead_id)
    if opportunity_id is not None:
        stmt = stmt.where(opportunity_condition(session, authorization, opportunity_id))
    return int(session.scalar(stmt) or 0)


def get_activity(session: Session, activity_id: UUID, authorization: iam.Authorization) -> Activity:
    activity, _ = ACTIVITY_SCOPE.get(session, activity_id, authorization)
    return activity  # type: ignore[no-any-return]


def find_activity(
    session: Session, activity_id: UUID, authorization: iam.Authorization, permission: str
) -> Activity:
    """행위 권한 범위 안의 활동(잠그지 않음). 범위 밖·없음 = 404."""
    activity, _ = ACTIVITY_SCOPE.get(session, activity_id, authorization, permission)
    return activity  # type: ignore[no-any-return]


def load_for_command(
    session: Session, authorization: iam.Authorization, activity_id: UUID, permission: str
) -> Activity:
    """행위 대상: 행위 권한 범위 확인(범위 밖 404) → `activity FOR UPDATE` → 잠근 뒤 범위 재확인."""
    find_activity(session, activity_id, authorization, permission)
    # 활동은 잠금 순서(rules §3.1)에 없는 말단 행이다 — 자기 행만 `FOR UPDATE`로 잠근다(기업 자동 필터 적용)
    stmt = (
        select(Activity)
        .where(Activity.id == activity_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if session.scalars(stmt).one_or_none() is None:
        raise iam.not_found()
    return find_activity(session, activity_id, authorization, permission)


# ---------------------------------------------------------------- 입력 검증


def clean(raw: str | None) -> str | None:
    """앞뒤 공백 정리. 비면 None."""
    if raw is None:
        return None
    value = raw.strip()
    return value or None


class _Errors(list[tuple[str, str, str]]):
    def raise_if_any(self) -> None:
        if self:
            raise err.validation_errors(self)


def _check_shape(
    errors: _Errors,
    *,
    activity_type: str,
    subject: str | None,
    body: str | None,
    duration_min: int | None,
) -> None:
    """유형별 필수·금지 규칙: 메모는 본문 필수·제목 선택·길이 없음, 그 밖은 제목 필수."""
    if activity_type != NOTE and subject is None:
        errors.append(("subject", "REQUIRED", "필수 항목입니다."))
    if activity_type == NOTE and body is None:
        errors.append(("body", "REQUIRED", "메모 내용을 입력해 주세요."))
    if activity_type == NOTE and duration_min is not None:
        errors.append(("durationMin", "INVALID_VALUE", "메모에는 길이를 쓸 수 없습니다."))


# ---------------------------------------------------------------- 기록·수정


def create_activity(
    session: Session, authorization: iam.Authorization, body: ActivityCreateIn, *, now: datetime
) -> Activity:
    errors = _Errors()
    subject = clean(body.subject)
    text = clean(body.body)
    _check_shape(
        errors,
        activity_type=body.activity_type,
        subject=subject,
        body=text,
        duration_min=body.duration_min,
    )
    links = plan_links(
        session,
        authorization,
        account_id=body.account_id,
        contact_id=body.contact_id,
        lead_id=body.lead_id,
        opportunity_id=body.opportunity_id,
        errors=errors,
        require_one=True,
    )
    errors.raise_if_any()
    lock_links(session, authorization, links)
    activity = Activity(
        activity_type=body.activity_type,
        subject=subject,
        body=text,
        occurred_at=body.occurred_at or now,
        duration_min=body.duration_min,
        account_id=links.account_id,
        contact_id=links.contact_id,
        lead_id=links.lead_id,
        opportunity_id=links.opportunity_id,
        owner_user_id=authorization.user_id,
    )
    session.add(activity)
    session.flush()
    record_audit(session, "activity.create", activity)
    return activity


def update_activity(session: Session, activity: Activity, body: ActivityPatchIn) -> Activity:
    """`activity FOR UPDATE`를 잡은 뒤 부른다. 제목·본문·발생 시각·길이만(연결·유형은 바꾸지 않는다)."""
    sent = body.model_fields_set
    errors = _Errors()
    subject = clean(body.subject) if "subject" in sent else activity.subject
    text = clean(body.body) if "body" in sent else activity.body
    duration = body.duration_min if "duration_min" in sent else activity.duration_min
    _check_shape(
        errors,
        activity_type=activity.activity_type,
        subject=subject,
        body=text,
        duration_min=duration,
    )
    if "occurred_at" in sent and body.occurred_at is None:
        errors.append(("occurredAt", "REQUIRED", "발생 시각은 지울 수 없습니다."))
    errors.raise_if_any()
    activity.subject = subject
    activity.body = text
    activity.duration_min = duration
    if "occurred_at" in sent and body.occurred_at is not None:
        activity.occurred_at = body.occurred_at
    session.flush()
    record_audit(session, "activity.update", activity)
    return activity
