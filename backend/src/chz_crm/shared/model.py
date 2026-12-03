"""공통 모델 기반 (data-model §1.1, rules §1).

기업 테이블은 `CompanyScoped`를 상속한다:

```python
class Quotation(CompanyScoped, Versioned, Base):          # 집계 루트: Versioned 추가
    __tablename__ = "quotation"
    __company_table_args__ = (company_fk("opportunity_id", "opportunity"),)
    opportunity_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
```

- `id` UUIDv7(`uuid.uuid7()`, 앱 생성), `company_id NOT NULL`, `created_at`/`updated_at`(Clock 값),
  `created_by`/`updated_by`. 값은 Unit of Work 세션이 flush 직전에 채운다(`chz_crm.shared.tenancy`).
- `UNIQUE(company_id, id)`, `company_id → company(id)`, `created_by`·`updated_by` → `app_user(id)` FK는
  믹스인이 자동으로 붙인다.
  테이블별 추가 제약은 `__table_args__`가 아니라 `__company_table_args__`에 둔다
  (`__table_args__`를 직접 쓰면 자동 제약이 빠지고 규약 검사가 실패한다).
- 하위 FK는 `company_fk(...)`로 복합 FK `(company_id, parent_id) → parent(company_id, id)`를 만든다.
- 유일 제약은 예외 없이 `company_id`를 포함한다(rules §1).
- 규약 검사: `chz_crm.devtools.schema_conventions` (마이그레이션 검사에 포함).

- `created_by`/`updated_by` → `app_user(id)` FK도 믹스인이 자동으로 붙인다(F-04, F-03의 company FK와 같은 방식).
  규약 검사가 누락을 실패로 본다. 테스트 전용 metadata는 `company`처럼 `app_user` 자리표시 테이블을 둔다.
- RLS 정책은 마이그레이션에서 `migration_ops.enable_tenant_rls("<table>")` 한 줄로 붙인다
  (F-03, `chz_crm.shared.rls`). 빠뜨리면 `chz_crm.devtools.rls_check`가 실패한다.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import Any, ClassVar
from uuid import UUID, uuid7

from sqlalchemy import (
    DateTime,
    ForeignKeyConstraint,
    Integer,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, declared_attr, mapped_column

#: 기업 이전 단계 테이블 (rules §1 "RLS 제외"). 규약 검사(company_id·UNIQUE·복합 FK)에서 제외한다.
#: 바꾸려면 rules §1과 함께 Architect 검토를 받는다.
#: `login_throttle`(F-04): 로그인 실패 제한 상태 — 설계 이탈(Architect 확정 반영, 2026-12-01).
#: rules §1 표에는 아직 없다.
LOGIN_THROTTLE_TABLE = "login_throttle"
PRE_COMPANY_TABLES: frozenset[str] = frozenset(
    {
        "app_user",
        "user_session",
        "company_membership",
        "security_event",
        "currency",
        LOGIN_THROTTLE_TABLE,
    }
)
#: 기업 자체 테이블. 기업 컬럼 규약(company_id·UNIQUE(company_id, id))의 예외지만 RLS는 적용한다
#: (정책 식 `id = current_setting('app.company_id')::uuid`, F-03).
COMPANY_TABLE = "company"
#: 전역 사용자 테이블 (F-04). 기업 테이블의 `created_by`/`updated_by`가 가리킨다.
APP_USER_TABLE = "app_user"
#: 기업 테이블 공통 컬럼 중 `app_user(id)`를 가리키는 컬럼 (믹스인 FK, 규약 검사)
AUDIT_USER_COLUMNS: tuple[str, ...] = ("created_by", "updated_by")
#: 도구가 만드는 테이블. 규약 검사에서 제외한다.
INFRASTRUCTURE_TABLES: frozenset[str] = frozenset({"alembic_version"})

#: Worker가 기업 컨텍스트 없이 점유(교차 기업 SELECT/UPDATE)할 수 있는 큐 테이블 (rules §1).
CROSS_COMPANY_CLAIM_TABLES: frozenset[str] = frozenset({"integration_request", "outbox_event"})

#: 추가 전용 테이블 (ADR-010, F-06). 런타임 역할(crm_app·crm_worker)에 UPDATE·DELETE·TRUNCATE 권한이 없다
#: (마이그레이션 `migration_ops.make_append_only`, 검사 `rls_check`).
APPEND_ONLY_TABLES: frozenset[str] = frozenset({"audit_log", "security_event"})


def new_id() -> UUID:
    """UUIDv7 (ADR-014, 기술 사실 확인서 §3.1)."""
    return uuid7()


class CompanyScoped:
    """기업 테이블 공통 컬럼 믹스인."""

    #: 테이블별 추가 제약·인덱스. 믹스인의 `UNIQUE(company_id, id)` 뒤에 붙는다.
    __company_table_args__: ClassVar[tuple[Any, ...]] = ()
    #: True면 "거부 결과 + 커밋"(rules §5 방식 A)에서 커밋될 수 있는 사실 기록 테이블(예: 만료 이력).
    __commit_on_rejection__: ClassVar[bool] = False

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    company_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_by: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    updated_by: Mapped[UUID] = mapped_column(Uuid, nullable=False)

    @declared_attr.directive
    @classmethod
    def __table_args__(cls) -> tuple[Any, ...]:
        return (
            UniqueConstraint("company_id", "id"),
            ForeignKeyConstraint(["company_id"], [f"{COMPANY_TABLE}.id"]),
            *(ForeignKeyConstraint([c], [f"{APP_USER_TABLE}.id"]) for c in AUDIT_USER_COLUMNS),
            *cls.__company_table_args__,
        )


class ClaimQueued:
    """Worker 점유 큐 테이블(`CROSS_COMPANY_CLAIM_TABLES`)의 점유 기준 시각 (data-model §3.4, rules §9).

    `next_attempt_at`은 NOT NULL이다. 새 행에 값이 없으면 Unit of Work 세션이 flush 직전에 **업무 시각(Clock,
    `created_at`과 같은 값)**으로 채운다(`chz_crm.shared.tenancy`). DB 기본값(`now()`)은 두지 않는다(rules §6).
    재시도 예약처럼 값을 직접 넣은 경우는 그대로 둔다.
    """

    next_attempt_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Versioned:
    """집계 루트의 낙관적 잠금 버전 (ADR-009). UPDATE마다 1 증가, 충돌 시 `VersionConflict`."""

    version: Mapped[int] = mapped_column(Integer, nullable=False, server_default="1")

    @declared_attr.directive
    @classmethod
    def __mapper_args__(cls) -> dict[str, Any]:
        return {"version_id_col": cls.__table__.c.version}  # type: ignore[attr-defined]


def company_fk(
    columns: str | Sequence[str],
    parent_table: str,
    parent_columns: str | Sequence[str] = "id",
    *,
    ondelete: str | None = None,
) -> ForeignKeyConstraint:
    """복합 FK `(company_id, *columns) → parent_table(company_id, *parent_columns)`.

    예: `company_fk("quotation_id", "quotation")`,
    소유자 FK `company_fk("owner_user_id", "company_membership", "user_id")` (data-model §1.1).
    """
    local = [columns] if isinstance(columns, str) else list(columns)
    remote = [parent_columns] if isinstance(parent_columns, str) else list(parent_columns)
    if len(local) != len(remote):
        raise ValueError("company_fk: 로컬·참조 컬럼 수가 다르다")
    return ForeignKeyConstraint(
        ["company_id", *local],
        [f"{parent_table}.company_id", *(f"{parent_table}.{c}" for c in remote)],
        ondelete=ondelete,
    )
