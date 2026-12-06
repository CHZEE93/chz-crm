"""활동·Task API 요청·응답 모델 (api-conventions §2·§3·§4·§5, dm §3.2 "Activity·Task"). JSON은 camelCase.

- 활동: 연결(`accountId`·`contactId`·`leadId`·`opportunityId`) 중 하나 이상 필수, 연결은 만든 뒤 바꾸지 않는다(PATCH
  없음).
  영업기회에 연결하면 고객이 자동으로 채워진다. 담당자만 보내도 그 담당자의 고객이 채워진다.
- Task: 기한은 `dueDate`(날짜만) **또는** `dueAt`(시각)을 정확히 하나. 지연은 저장하지 않고 응답에서 계산한다
  (`isOverdue`, `dueBucket`). 상태는 행위 엔드포인트로만 바꾼다(`complete`·`cancel`·`change-due`·`reassign`).
- 참조 요약 모델(`UserRef`·`AccountRefOut`·`ContactRef`·`AvailableAction`)은 고객 API와 같은 스키마를 쓴다.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime
from typing import Any, Literal, get_args
from uuid import UUID

from pydantic import AwareDatetime, Field

from chz_crm.modules.activity.application import inputs
from chz_crm.modules.activity.infrastructure.models import ACTIVITY_TYPES, TASK_STATUSES
from chz_crm.modules.customer import public as customer
from chz_crm.shared.api_model import ApiModel, ApiRequest, AvailableAction, UserRef, VersionedModel

ActivityTypeValue = Literal["CALL", "EMAIL", "VISIT", "MEETING", "NOTE"]
TaskStatusValue = Literal["OPEN", "DONE", "CANCELLED"]
DueBucketValue = Literal["OVERDUE", "TODAY", "THIS_WEEK", "LATER"]
assert set(get_args(ActivityTypeValue)) == set(ACTIVITY_TYPES)  # noqa: S101 - 선언 일치
assert set(get_args(TaskStatusValue)) == set(TASK_STATUSES)  # noqa: S101 - 선언 일치

# ---------------------------------------------------------------- 참조 요약


class LinkedLeadRef(ApiModel):
    """Lead 참조 요약 `{ id, companyName }`."""

    id: UUID
    company_name: str


class LinkedOpportunityRef(ApiModel):
    """영업기회 참조 요약 `{ id, name, opportunityNumber }` (api §5)."""

    id: UUID
    name: str
    opportunity_number: str


# ---------------------------------------------------------------- 활동


class ActivityCreateIn(ApiRequest):
    """활동 기록. 연결 대상 중 하나 이상 필수(없으면 422 `REQUIRED`)."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.activity_create(data)

    activity_type: ActivityTypeValue
    #: 통화·이메일·방문·미팅은 필수, 메모(NOTE)는 선택
    subject: str | None = Field(default=None, min_length=1, max_length=200)
    #: 메모(NOTE)는 필수
    body: str | None = Field(default=None, min_length=1, max_length=10000)
    #: 업무 발생 시각(UTC 순간, 시간대 포함 ISO 8601). 없으면 서버 현재 시각
    occurred_at: AwareDatetime | None = None
    #: 통화·미팅·방문의 분 단위 길이(0~1440). 메모에는 쓸 수 없다
    duration_min: int | None = Field(default=None, ge=0, le=1440)
    account_id: UUID | None = None
    #: 연결 고객 소속의 활성 담당자만(아니면 409 `CONTACT_NOT_IN_ACCOUNT`). 고객 없이 보내면 담당자의 고객이 채워진다
    contact_id: UUID | None = None
    lead_id: UUID | None = None
    #: 영업기회에 연결하면 그 기회의 고객이 채워진다
    opportunity_id: UUID | None = None


class ActivityPatchIn(ApiRequest):
    """보낸 필드만 바꾼다(`null`은 값 지우기 — `subject`는 메모만, `body`는 메모가 아니면 지울 수 있다).
    연결 대상·유형은 바꾸지 않는다. 작성자(소유자) 또는 영업 관리자만."""

    subject: str | None = Field(default=None, min_length=1, max_length=200)
    body: str | None = Field(default=None, min_length=1, max_length=10000)
    occurred_at: AwareDatetime | None = None
    duration_min: int | None = Field(default=None, ge=0, le=1440)


class ActivityItem(VersionedModel):
    """타임라인 항목(목록·단건 공용)."""

    id: UUID
    activity_type: ActivityTypeValue
    subject: str | None
    body: str | None
    occurred_at: datetime
    duration_min: int | None
    #: 작성자
    author: UserRef
    account: customer.AccountRefOut | None
    contact: customer.ContactRef | None
    lead: LinkedLeadRef | None
    opportunity: LinkedOpportunityRef | None
    #: 영업기회 타임라인(`?opportunityId=`)에서 **원본 Lead의 활동**이면 true(화면의 `Lead에서` 칩)
    from_lead: bool
    created_at: datetime
    updated_at: datetime


class ActivityDetail(ActivityItem):
    """단건. 응답 헤더 `ETag`."""

    available_actions: list[AvailableAction]


# ---------------------------------------------------------------- Task


class TaskCreateIn(ApiRequest):
    """Task 생성. 기한은 `dueDate`(기업 시간대의 그날 전체가 유효 — 다음 날 00:00부터 지연) 또는
    `dueAt`(그 시각부터 지연) 중 정확히 하나. 영업 담당자는 본인 배정만, 영업 관리자는 같은 기업의 활성 사용자."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.task_create(data)

    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, min_length=1, max_length=10000)
    due_date: date | None = None
    due_at: AwareDatetime | None = None
    #: 없으면 본인
    owner_user_id: UUID | None = None
    account_id: UUID | None = None
    lead_id: UUID | None = None
    #: 영업기회에 연결하면 그 기회의 고객이 채워진다
    opportunity_id: UUID | None = None
    #: 다시 해야 하는 종결(완료·취소) Task가 있으면 그 id — 새 Task에 원본 참조가 남는다
    reopened_from_task_id: UUID | None = None


class TaskPatchIn(ApiRequest):
    """제목·설명만(일반 PATCH). 열린 Task만(종결은 409 `TASK_CLOSED`). `description`의 `null`은 값 지우기."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.task_title(data, required=False)

    title: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = Field(default=None, min_length=1, max_length=10000)


class TaskCancelIn(ApiRequest):
    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.task_cancel(data)

    #: 취소 사유(필수, 감사에 남는다) — 비어 있으면 422 `REASON_REQUIRED`
    reason: str = Field(min_length=1, max_length=500)


class TaskChangeDueIn(ApiRequest):
    """기한 변경. `dueDate` 또는 `dueAt` 중 정확히 하나."""

    @classmethod
    def semantic_errors(cls, data: Mapping[str, Any]) -> list[tuple[str, str, str]]:
        return inputs.task_due(data)

    due_date: date | None = None
    due_at: AwareDatetime | None = None


class TaskReassignIn(ApiRequest):
    owner_user_id: UUID


class TaskItem(VersionedModel):
    """Task 목록 항목·단건 공용."""

    id: UUID
    title: str
    description: str | None
    #: 지연 시작 시각(UTC). 날짜만 입력했으면 선택일의 기업 시간대 다음 날 00:00
    due_at: datetime
    due_date_only: bool
    #: `dueDateOnly`일 때 입력한 날짜(기업 시간대), 아니면 null
    due_date: date | None
    status: TaskStatusValue
    #: 서버가 계산: 열린 Task이고 서버 현재 시각이 `dueAt` 이상. 완료·취소는 false
    is_overdue: bool
    #: 열린 Task의 기한 구간(기업 시간대 기준). 완료·취소는 null
    due_bucket: DueBucketValue | None
    completed_at: datetime | None
    cancel_reason: str | None
    #: 담당자
    owner: UserRef
    account: customer.AccountRefOut | None
    lead: LinkedLeadRef | None
    opportunity: LinkedOpportunityRef | None
    reopened_from_task_id: UUID | None
    created_at: datetime
    updated_at: datetime


class TaskDetail(TaskItem):
    """단건. 응답 헤더 `ETag`."""

    available_actions: list[AvailableAction]
