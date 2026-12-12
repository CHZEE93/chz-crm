"""업무 감사 로그 `audit_log`와 감사 헬퍼 (ADR-010, data-model §3.4, rules §5, F-06).

**쓰기는 모든 모듈이 이 헬퍼(`record_audit`)로 한다.** 어떤 모듈도 audit 모듈을 import하지 않는다
(architecture §4.3 v1.0.5). audit 모듈은 조회(P1) 쪽이다.

```python
def update_account(s: Session, account: Account, data: ...) -> Account:
    account.name = data.name                                  # 1) 업무 변경
    record_audit(s, "account.update", account,                # 2) 같은 세션 = 같은 트랜잭션
                 context=AuditContext(reason=data.reason))
    return account
```

- **같은 트랜잭션**: 행은 Unit of Work 세션에 추가될 뿐이고 업무 변경과 함께 커밋·롤백된다.
- **변경된 필드만** `{field: [old, new]}`. ORM 변경 감지로 만든다 — 트랜잭션 중간에 flush(자동 flush 포함)가
  일어나도 잃지 않도록 flush 직전마다 변경 이력을 모아 두고(`before_flush`), `record_audit`이 그 엔터티 몫을
  꺼내 쓴다. 따라서 **변경한 뒤에 호출한다**. 새로 만든 엔터티는 모든 값이 `[None, value]`, 삭제는 `[value, None]`.
  ORM 엔터티가 아닌 대상은 `changes=`로 직접 넘긴다(같은 제외 규칙 적용).
  한계: ORM 일괄 UPDATE·직접 SQL로 바꾼 값은 잡지 못한다(감사 대상 행위는 엔터티로 바꾼다).
- **민감 필드 제외**: 이름에 `SENSITIVE_FIELD_PARTS`(password·token·secret 등)가 들어간 필드는 언제나 뺀다.
  엔터티별 추가 제외는 모델에 `__audit_exclude__ = frozenset({...})`. 공통 관리 컬럼(`id`·`company_id`·
  `created_*`·`updated_*`·`version`)은 변경 요약이 아니므로 뺀다.
- **행위 목록**: 감사 대상 행위는 아래 `AUDIT_ACTIONS` 한 곳에 선언한다. 목록에 없는 이름으로 기록하면
  `UnknownAuditAction`. 목록의 행위마다 기록 여부를 검증하는 테스트 틀: `tests/f06/audit_coverage.py`.
- **행위자**: `actor_type` USER(기본)·SYSTEM·INTEGRATION, `actor_user_id`는 기업 컨텍스트의 사용자
  (시스템 작업은 시드된 시스템 사용자, data-model §1.1). `trace_id`는 현재 요청·작업의 추적 ID.
  `context`는 사유·요청 참조·IP 등(`AuditContext`). 시각(`occurred_at`)은 Unit of Work의 업무 시각(Clock).
- **거부 + 커밋**(rules §5 방식 A): `AuditLog`는 사실 기록 테이블이지만, 커밋될 수 있는 것은
  `commit_on_rejection=True`로 선언한 행위(예: 만료 기록)의 감사뿐이다. 그 밖의 행위 감사가 거부 결과와 함께
  남아 있으면 Unit of Work가 `RejectionScopeViolation`으로 전체 롤백한다("만료 이력과 그 Audit뿐").
- **추가 전용**: DB에서 런타임 역할의 UPDATE·DELETE 권한을 회수한다(마이그레이션 0008). ORM에서도 기존 행
  변경·삭제와 헬퍼를 거치지 않은 삽입을 flush 전에 막는다.
- 보안 이벤트(로그인 실패 등)는 여기가 아니라 `security_event`(audit 모듈, 보조 풀 독립 트랜잭션, rules §5 방식 B).
"""

from __future__ import annotations

import enum
import re
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKeyConstraint,
    Index,
    String,
    Uuid,
    event,
    inspect,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, Session, mapped_column
from sqlalchemy.orm.unitofwork import UOWTransaction

from chz_crm.shared.context import current_trace_id
from chz_crm.shared.db import Base
from chz_crm.shared.model import APP_USER_TABLE, CompanyScoped, new_id
from chz_crm.shared.tenancy import CrmSession, SessionScope, TenantContextMissing, scope_of

AUDIT_LOG_TABLE = "audit_log"


class ActorType(enum.StrEnum):
    USER = "USER"
    SYSTEM = "SYSTEM"
    INTEGRATION = "INTEGRATION"


# ------------------------------------------------------------------ 행위 선언


_ACTION_NAME = re.compile(r"^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$")
#: 감사 행위를 소유할 수 있는 모듈 (architecture §4.1의 쓰기 모듈. reporting은 읽기 전용이라 제외)
AUDIT_OWNER_MODULES: frozenset[str] = frozenset(
    {"iam", "customer", "sales", "activity", "catalog", "quotation", "integration", "audit"}
)


@dataclass(frozen=True)
class AuditAction:
    """감사 대상 행위 하나 (ADR-010 "대상 액션 목록을 코드에 명시")."""

    #: `<entity>.<verb>` 형식, 예: `quotation.submit`, `opportunity.change_stage`
    name: str
    #: 대상 엔터티의 테이블 이름(예: `quotation`). 엔터티를 넘기면 그 테이블과 같아야 한다.
    entity_type: str
    description: str
    #: 이 행위를 실행하고 감사를 남기는 소유 모듈(`AUDIT_OWNER_MODULES`, Architect 공백 B). 예: `quotation`
    owner_module: str
    #: True면 거부 + 커밋(rules §5 방식 A)에서 사실 기록과 함께 커밋될 수 있다(예: 만료 기록의 감사).
    commit_on_rejection: bool = False

    def __post_init__(self) -> None:
        if not _ACTION_NAME.match(self.name):
            raise ValueError(f"감사 행위 이름은 '<entity>.<verb>' 소문자 형식이다: {self.name!r}")
        if not self.entity_type:
            raise ValueError(f"{self.name}: entity_type이 비어 있다")
        if self.owner_module not in AUDIT_OWNER_MODULES:
            raise ValueError(
                f"{self.name}: 소유 모듈 {self.owner_module!r}이 목록에 없다 ({sorted(AUDIT_OWNER_MODULES)})"
            )


class UnknownAuditAction(LookupError):
    """감사 행위 목록에 없는 이름으로 기록하려 했다."""


class AuditCatalog:
    """감사 대상 행위 목록. 이름 중복은 오류."""

    def __init__(self, actions: Iterable[AuditAction]) -> None:
        self._actions: dict[str, AuditAction] = {}
        for a in actions:
            if a.name in self._actions:
                raise ValueError(f"감사 행위 이름 중복: {a.name}")
            self._actions[a.name] = a

    def get(self, name: str) -> AuditAction:
        try:
            return self._actions[name]
        except KeyError:
            raise UnknownAuditAction(
                f"감사 행위 목록(shared.audit.AUDIT_ACTIONS)에 없는 행위: {name!r}"
            ) from None

    def resolve(self, action: str | AuditAction) -> AuditAction:
        if isinstance(action, AuditAction):
            registered = self.get(action.name)
            if registered != action:
                raise UnknownAuditAction(f"목록의 선언과 다른 행위 객체: {action.name!r}")
            return registered
        return self.get(action)

    def __iter__(self) -> Iterator[AuditAction]:
        return iter(self._actions.values())

    def __len__(self) -> int:
        return len(self._actions)

    def __contains__(self, name: object) -> bool:
        return name in self._actions

    @property
    def names(self) -> frozenset[str]:
        return frozenset(self._actions)


#: **감사 대상 행위 목록 (코드 한 곳).** 실제 업무 행위는 PHASE 3 Task가 여기에 추가하고, 추가한 행위마다
#: `tests/f06/audit_coverage.py`의 틀로 "기록된다" 시나리오를 등록한다(등록이 없으면 테스트 실패).
#: ADR-010 범위: 주요 수정·전이·승인·수락·권한 변경·연동 재시도. 보안 이벤트는 `security_event`.
#: 항목마다 소유 모듈을 적는다. 예:
#:   AuditAction("quotation.submit", "quotation", "견적 제출", owner_module="quotation"),
AUDIT_ACTIONS: tuple[AuditAction, ...] = (
    # V1 고객·담당자 (C-01·C-02)
    AuditAction("account.create", "account", "고객 생성", owner_module="customer"),
    AuditAction(
        "account.update", "account", "고객 수정(주소·주요 담당자 포함)", owner_module="customer"
    ),
    AuditAction("account.archive", "account", "고객 보관", owner_module="customer"),
    AuditAction("account.reactivate", "account", "보관 고객 재활성화", owner_module="customer"),
    AuditAction("account.transfer", "account", "고객 소유자 이관", owner_module="customer"),
    AuditAction(
        "account.duplicate_override",
        "account",
        "중복 후보가 있는데 사유를 입력하고 신규 생성",
        owner_module="customer",
    ),
    AuditAction("contact.create", "contact", "담당자 생성", owner_module="customer"),
    AuditAction("contact.update", "contact", "담당자 수정", owner_module="customer"),
    AuditAction("contact.transfer", "contact", "담당자 소유자 이관", owner_module="customer"),
    # V2 Lead (C-03). 상태 전이는 changes의 status [이전, 이후] + 사유(context.reason)로 남는다
    AuditAction("lead.create", "lead", "Lead 생성", owner_module="sales"),
    AuditAction("lead.update", "lead", "Lead 수정", owner_module="sales"),
    AuditAction(
        "lead.start_contact", "lead", "Lead 접촉 시작(NEW → CONTACTING)", owner_module="sales"
    ),
    AuditAction("lead.qualify", "lead", "Lead 적격(CONTACTING → QUALIFIED)", owner_module="sales"),
    AuditAction("lead.disqualify", "lead", "Lead 부적격 종료(사유·메모)", owner_module="sales"),
    AuditAction(
        "lead.reopen",
        "lead",
        "부적격 Lead 재개(DISQUALIFIED → CONTACTING, 사유)",
        owner_module="sales",
    ),
    AuditAction(
        "lead.convert",
        "lead",
        "Lead 전환(고객·담당자·영업기회 결과와 확정한 기본값)",
        owner_module="sales",
    ),
    AuditAction("lead.transfer", "lead", "Lead 소유자 이관", owner_module="sales"),
    AuditAction(
        "contact.deactivate",
        "contact",
        "담당자 비활성화(사유, 대표 담당자 해제 포함)",
        owner_module="customer",
    ),
    AuditAction("contact.reactivate", "contact", "담당자 재활성(사유)", owner_module="customer"),
    # V3 영업기회 (C-04). Won은 견적 수락 트랜잭션이 `sales.public.mark_won`으로 남긴다
    AuditAction("opportunity.create", "opportunity", "영업기회 생성", owner_module="sales"),
    AuditAction("opportunity.update", "opportunity", "영업기회 수정", owner_module="sales"),
    AuditAction(
        "opportunity.change_stage",
        "opportunity",
        "영업기회 진행 단계 이동(역행 사유 포함)",
        owner_module="sales",
    ),
    AuditAction(
        "opportunity.lose", "opportunity", "영업기회 실패(Lost) 처리", owner_module="sales"
    ),
    AuditAction("opportunity.reopen", "opportunity", "실패 영업기회 재개", owner_module="sales"),
    AuditAction(
        "opportunity.transfer", "opportunity", "영업기회 소유자 이관", owner_module="sales"
    ),
    AuditAction(
        "opportunity.win", "opportunity", "영업기회 성공(Won, 견적 수락)", owner_module="sales"
    ),
    # V5 카탈로그 (E1)
    AuditAction("product.create", "product", "상품 생성", owner_module="catalog"),
    AuditAction("product.update", "product", "상품 수정", owner_module="catalog"),
    AuditAction("product.activate", "product", "상품 활성", owner_module="catalog"),
    AuditAction("product.deactivate", "product", "상품 비활성", owner_module="catalog"),
    # V4 활동·Task (C-05). Task 상태 전이는 changes의 status [이전, 이후]·기한 변경은 due_at [이전, 이후]로 남는다
    AuditAction("activity.create", "activity", "활동 기록", owner_module="activity"),
    AuditAction("activity.update", "activity", "활동 수정", owner_module="activity"),
    AuditAction("task.create", "task", "Task 생성", owner_module="activity"),
    AuditAction("task.update", "task", "Task 제목·설명 수정", owner_module="activity"),
    AuditAction("task.complete", "task", "Task 완료(OPEN → DONE)", owner_module="activity"),
    AuditAction(
        "task.cancel", "task", "Task 취소(OPEN → CANCELLED, 사유)", owner_module="activity"
    ),
    AuditAction("task.change_due", "task", "Task 기한 변경(이전·새 기한)", owner_module="activity"),
    AuditAction("task.reassign", "task", "Task 재배정(담당자 변경)", owner_module="activity"),
    # V6 견적 (C-08)
    AuditAction(
        "quotation.create", "quotation", "견적 생성(계보 + 개정 1 DRAFT)", owner_module="quotation"
    ),
    AuditAction(
        "quotation.revision_update",
        "quotation_revision",
        "DRAFT 개정 내용 수정(머리 정보·라인 일괄 저장)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.revise", "quotation", "새 개정 생성(원본 복사, 사유)", owner_module="quotation"
    ),
    # V6 견적 상태 전이 (C-09) — 대상은 개정
    AuditAction(
        "quotation.submit",
        "quotation_revision",
        "승인 요청(DRAFT → PENDING_APPROVAL)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.approve",
        "quotation_revision",
        "승인(PENDING_APPROVAL → APPROVED)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.reject",
        "quotation_revision",
        "반려(PENDING_APPROVAL → REJECTED, 사유)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.send",
        "quotation_revision",
        "발송 기록(APPROVED → SENT)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.accept",
        "quotation_revision",
        "고객 수락 기록(SENT → ACCEPTED, 기회 Won·수주 요청과 한 트랜잭션)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.decline",
        "quotation_revision",
        "고객 거절 기록(SENT → DECLINED, 사유)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.withdraw",
        "quotation_revision",
        "철회(→ WITHDRAWN, 사유. 기회 Lost 자동 철회·즉시 개정 포함)",
        owner_module="quotation",
    ),
    AuditAction(
        "quotation.expire",
        "quotation_revision",
        "만료 기록(첫 변경 명령, 효력 = 유효일 다음 날 00:00)",
        owner_module="quotation",
        commit_on_rejection=True,
    ),
    AuditAction(
        "quotation.owner_sync",
        "quotation",
        "견적 소유자 동기화(영업기회 이관)",
        owner_module="quotation",
    ),
    # V7 ERP 연동 (C-11·C-12)
    AuditAction(
        "integration.retry",
        "integration_request",
        "수주 요청 수동 재개(ACTION_REQUIRED·RETRYABLE_FAILURE → PENDING, 사유, 자동 재시도 0)",
        owner_module="integration",
    ),
    AuditAction(
        "integration.mapping.update",
        "external_ref",
        "ERP 매핑 등록·정정(고객·품목·단위, 변경 전후, 요청 참조)",
        owner_module="integration",
    ),
    # V9 시스템 관리 (사용자·역할·기업 설정·공통 코드). 비밀번호는 어떤 기록에도 없다.
    AuditAction("membership.create", "company_membership", "사용자 생성", owner_module="iam"),
    AuditAction(
        "membership.update", "company_membership", "사용자 표시명 수정", owner_module="iam"
    ),
    AuditAction(
        "membership.assign_roles",
        "company_membership",
        "역할 배정(전체 교체, changes.roles [이전, 이후])",
        owner_module="iam",
    ),
    AuditAction(
        "membership.deactivate",
        "company_membership",
        "사용자 비활성화(세션 폐기)",
        owner_module="iam",
    ),
    AuditAction(
        "membership.reactivate", "company_membership", "사용자 재활성화", owner_module="iam"
    ),
    AuditAction(
        "company.update", "company", "기업 설정 수정(기업명·시간대·기준 통화)", owner_module="iam"
    ),
    AuditAction("code_value.create", "code_value", "공통 코드값 추가", owner_module="iam"),
    AuditAction("code_value.update", "code_value", "공통 코드값 수정", owner_module="iam"),
    AuditAction("code_value.activate", "code_value", "공통 코드값 사용 전환", owner_module="iam"),
    AuditAction(
        "code_value.deactivate", "code_value", "공통 코드값 비활성 전환", owner_module="iam"
    ),
    AuditAction("code_value.delete", "code_value", "공통 코드값 삭제", owner_module="iam"),
)

AUDIT_CATALOG = AuditCatalog(AUDIT_ACTIONS)


# ------------------------------------------------------------------ 제외 규칙

#: 이름에 이 조각이 들어간 필드는 어떤 엔터티에서도 기록하지 않는다(비밀번호 해시, 세션·CSRF 토큰 등).
SENSITIVE_FIELD_PARTS: tuple[str, ...] = ("password", "token", "secret", "api_key", "credential")
#: 변경 요약이 아닌 공통 관리 컬럼(행위자·시각은 감사 행 자체에 있다)
BOOKKEEPING_FIELDS: frozenset[str] = frozenset(
    {"id", "company_id", "created_at", "updated_at", "created_by", "updated_by", "version"}
)


def is_sensitive(name: str) -> bool:
    lowered = name.lower()
    return any(part in lowered for part in SENSITIVE_FIELD_PARTS)


def excluded_fields(entity_cls: type | None) -> frozenset[str]:
    extra: frozenset[str] = getattr(entity_cls, "__audit_exclude__", frozenset())
    return BOOKKEEPING_FIELDS | frozenset(extra)


def _keep(name: str, excluded: frozenset[str]) -> bool:
    return name not in excluded and not is_sensitive(name)


# ------------------------------------------------------------------ 테이블


class AuditLog(CompanyScoped, Base):
    """업무 감사 로그 (추가 전용). 직접 만들지 않고 `record_audit`으로만 쓴다."""

    __tablename__ = AUDIT_LOG_TABLE
    #: 사실 기록 테이블. 단 거부 + 커밋에서 남을 수 있는 것은 `commit_on_rejection` 행위뿐(`rejection_offenders`)
    __commit_on_rejection__ = True
    __company_table_args__ = (
        ForeignKeyConstraint(["actor_user_id"], [f"{APP_USER_TABLE}.id"]),
        CheckConstraint("actor_type IN ('USER', 'SYSTEM', 'INTEGRATION')", name="actor_type"),
        Index(
            "ix_audit_log_company_id_entity",
            "company_id",
            "entity_type",
            "entity_id",
            "occurred_at",
        ),
        Index("ix_audit_log_company_id_occurred_at", "company_id", "occurred_at"),
    )

    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    #: FK → app_user (create_table에서 함께, 마이그레이션 0008)
    actor_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    actor_type: Mapped[str] = mapped_column(String(16), nullable=False)
    action: Mapped[str] = mapped_column(String(100), nullable=False)
    entity_type: Mapped[str] = mapped_column(String(63), nullable=False)
    entity_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 변경 필드만 `{field: [old, new]}`
    changes: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    #: 사유·요청 참조·IP 등
    context: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    trace_id: Mapped[str | None] = mapped_column(String(64))

    #: (매핑 아님) 헬퍼가 만든 행 표시와 거부+커밋 허용 여부
    _via_helper = False
    _commit_on_rejection = False

    @classmethod
    def __rejection_offenders__(cls, session: Session, scope: SessionScope) -> list[str]:
        """거부 + 커밋에서 남으면 안 되는 감사 행(`commit_on_rejection`이 아닌 행위)을 돌려준다."""
        remaining = {pk for klass, pk in scope.inserted - scope.deleted if klass is cls}
        rows = {_row_pk(r): r for r in session.info.get(_ROWS_KEY, [])}
        offenders: list[str] = []
        for pk in sorted(remaining, key=str):
            row = rows.get(pk)
            if row is None or not row._commit_on_rejection:
                offenders.append(f"AuditLog({row.action if row is not None else pk})")
        return offenders


# ------------------------------------------------------------------ 기록


@dataclass(frozen=True)
class AuditContext:
    """감사 맥락 (ADR-010: 사유·요청 참조·IP 등). `extra`는 민감 키 제외 후 그대로 저장."""

    reason: str | None = None
    request_ref: str | None = None
    ip: str | None = None
    extra: Mapping[str, Any] = field(default_factory=dict)

    def to_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            k: v
            for k, v in (
                ("reason", self.reason),
                ("request_ref", self.request_ref),
                ("ip", self.ip),
            )
            if v is not None
        }
        for k, v in self.extra.items():
            if not is_sensitive(k):
                out[k] = to_jsonable(v)
        return out


class AuditError(RuntimeError):
    """감사 헬퍼 사용 규칙 위반."""


class AuditLogImmutable(AuditError):
    """audit_log 행을 바꾸거나 지우려 했다(추가 전용)."""


def record_audit(
    session: Session,
    action: str | AuditAction,
    entity: object | None = None,
    *,
    entity_id: UUID | None = None,
    changes: Mapping[str, Iterable[Any]] | None = None,
    actor_type: ActorType = ActorType.USER,
    context: AuditContext | None = None,
    trace_id: str | None = None,
    catalog: AuditCatalog | None = None,
) -> AuditLog:
    """감사 행을 업무 변경과 같은 트랜잭션(세션)에 추가한다.

    - `entity`(ORM 엔터티)를 주면 대상 ID와 변경 필드를 엔터티에서 얻는다. **변경한 뒤에** 부른다.
    - ORM 엔터티가 아니면 `entity_id`와 `changes={field: (old, new)}`를 직접 준다.
    - `catalog`는 테스트용(샘플 행위 목록). 업무 코드는 기본 목록(`AUDIT_CATALOG`)을 쓴다.
    """
    act = (catalog or AUDIT_CATALOG).resolve(action)
    scope = scope_of(session)
    if scope is None or scope.tenant is None:
        raise TenantContextMissing(f"기업 컨텍스트 없이 감사 기록: {act.name}")

    if entity is not None:
        if changes is not None or entity_id is not None:
            raise AuditError(
                "entity를 주면 entity_id·changes는 엔터티에서 얻는다(함께 주지 않는다)"
            )
        table = getattr(getattr(type(entity), "__table__", None), "name", None)
        if table != act.entity_type:
            raise AuditError(
                f"{act.name}: 대상 엔터티 {table!r}가 선언({act.entity_type!r})과 다르다"
            )
        if getattr(entity, "id", None) is None:
            entity.id = new_id()  # type: ignore[attr-defined]
        target_id: UUID = entity.id  # type: ignore[attr-defined]
        diff = entity_changes(session, entity)
    else:
        if entity_id is None:
            raise AuditError(f"{act.name}: entity 또는 entity_id가 필요하다")
        target_id = entity_id
        diff = explicit_changes(changes or {}, excluded_fields(None))

    row = AuditLog(
        occurred_at=scope.now,
        actor_user_id=scope.tenant.user_id,
        actor_type=ActorType(actor_type).value,
        action=act.name,
        entity_type=act.entity_type,
        entity_id=target_id,
        changes=diff,
        context=(context or AuditContext()).to_json(),
        trace_id=trace_id if trace_id is not None else current_trace_id(),
    )
    row._via_helper = True
    row._commit_on_rejection = act.commit_on_rejection
    session.add(row)
    # 세션 identity map은 약한 참조라 거부+커밋 검사까지 행을 붙잡아 둔다
    session.info.setdefault(_ROWS_KEY, []).append(row)
    return row


def explicit_changes(
    changes: Mapping[str, Iterable[Any]], excluded: frozenset[str]
) -> dict[str, list[Any]]:
    out: dict[str, list[Any]] = {}
    for name, pair in changes.items():
        old, new = pair
        if _keep(name, excluded) and old != new:
            out[name] = [to_jsonable(old), to_jsonable(new)]
    return out


# ------------------------------------------------------------------ ORM 변경 감지

_TRACK_KEY = "crm.audit.tracked"
_ROWS_KEY = "crm.audit.rows"


def _row_pk(row: object) -> tuple[Any, ...]:
    return tuple(inspect(type(row)).primary_key_from_instance(row))


@dataclass
class _Tracked:
    obj: object
    created: bool = False
    #: field → [old, new] (flush마다 old는 처음 값 유지, new는 마지막 값)
    fields: dict[str, list[Any]] = field(default_factory=dict)


def _tracked(session: Session) -> dict[int, _Tracked]:
    found = session.info.get(_TRACK_KEY)
    if found is None:
        found = session.info[_TRACK_KEY] = {}
    return found


def _column_keys(obj: object) -> list[str]:
    return [a.key for a in inspect(type(obj)).column_attrs]


def _pending_history(obj: object) -> dict[str, list[Any]]:
    """아직 flush되지 않은 컬럼 변경 [old, new]. 이전 값이 로드되지 않았으면 old는 None."""
    state = inspect(obj)
    out: dict[str, list[Any]] = {}
    for key in _column_keys(obj):
        hist = state.attrs[key].history
        if not hist.has_changes():
            continue
        old = hist.deleted[0] if hist.deleted else None
        new = hist.added[0] if hist.added else None
        out[key] = [old, new]
    return out


def _merge(into: dict[str, list[Any]], more: Mapping[str, list[Any]]) -> None:
    for key, (old, new) in more.items():
        if key in into:
            into[key][1] = new
        else:
            into[key] = [old, new]


def entity_changes(session: Session, obj: object) -> dict[str, list[Any]]:
    """엔터티의 이 트랜잭션 변경(이전 flush 몫 + 아직 flush 안 된 몫)을 꺼낸다. 꺼낸 몫은 비운다."""
    excluded = excluded_fields(type(obj))
    state = inspect(obj)
    tracked = _tracked(session).pop(id(obj), None)

    if state.deleted or state.was_deleted or obj in session.deleted:
        values = {k: state.dict.get(k) for k in _column_keys(obj)}
        return {k: [to_jsonable(v), None] for k, v in values.items() if _keep(k, excluded)}

    if obj in session.new or (tracked is not None and tracked.created):
        values = {k: state.dict.get(k) for k in _column_keys(obj)}
        return {
            k: [None, to_jsonable(v)]
            for k, v in values.items()
            if v is not None and _keep(k, excluded)
        }

    merged: dict[str, list[Any]] = {}
    if tracked is not None:
        _merge(merged, tracked.fields)
    _merge(merged, _pending_history(obj))
    return {
        k: [to_jsonable(old), to_jsonable(new)]
        for k, (old, new) in merged.items()
        if _keep(k, excluded) and old != new
    }


@event.listens_for(CrmSession, "before_flush")
def _audit_before_flush(session: Session, flush_context: UOWTransaction, instances: object) -> None:
    # 1) 추가 전용: 기존 감사 행 변경·삭제, 헬퍼를 거치지 않은 삽입을 막는다
    for obj in session.new:
        if isinstance(obj, AuditLog) and not obj._via_helper:
            raise AuditError("audit_log는 record_audit()으로만 기록한다")
    for obj in session.dirty:
        if isinstance(obj, AuditLog) and session.is_modified(obj):
            raise AuditLogImmutable("audit_log 행은 바꿀 수 없다 (추가 전용)")
    for obj in session.deleted:
        if isinstance(obj, AuditLog):
            raise AuditLogImmutable("audit_log 행은 지울 수 없다 (추가 전용)")

    # 2) flush로 사라질 변경 이력을 모아 둔다(뒤의 record_audit이 쓴다)
    if scope_of(session) is None:
        return
    tracked = _tracked(session)
    for obj in session.new:
        if isinstance(obj, CompanyScoped) and not isinstance(obj, AuditLog):
            tracked.setdefault(id(obj), _Tracked(obj)).created = True
    for obj in session.dirty:
        if (
            isinstance(obj, CompanyScoped)
            and not isinstance(obj, AuditLog)
            and session.is_modified(obj)
        ):
            entry = tracked.setdefault(id(obj), _Tracked(obj))
            if not entry.created:
                _merge(entry.fields, _pending_history(obj))


# ------------------------------------------------------------------ JSON 값


def to_jsonable(value: Any) -> Any:
    """감사 JSON 값. UUID·시각·Decimal은 문자열(Decimal은 float로 바꾸지 않는다, ADR-008)."""
    if value is None or isinstance(value, bool | int | str):
        return value
    if isinstance(value, enum.Enum):
        return to_jsonable(value.value)
    if isinstance(value, UUID | Decimal):
        return str(value)
    if isinstance(value, datetime | date):
        return value.isoformat()
    if isinstance(value, Mapping):
        return {str(k): to_jsonable(v) for k, v in value.items() if not is_sensitive(str(k))}
    if isinstance(value, list | tuple | set | frozenset):
        return [to_jsonable(v) for v in value]
    if isinstance(value, float):
        raise AuditError("float 값은 감사 기록에 쓰지 않는다 (ADR-008)")
    return str(value)
