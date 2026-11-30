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
- `UNIQUE(company_id, id)`와 `company_id → company(id)` FK는 믹스인이 자동으로 붙인다.
  테이블별 추가 제약은 `__table_args__`가 아니라 `__company_table_args__`에 둔다
  (`__table_args__`를 직접 쓰면 자동 제약이 빠지고 규약 검사가 실패한다).
- 하위 FK는 `company_fk(...)`로 복합 FK `(company_id, parent_id) → parent(company_id, id)`를 만든다.
- 유일 제약은 예외 없이 `company_id`를 포함한다(rules §1).
- 규약 검사: `chz_crm.devtools.schema_conventions` (마이그레이션 검사에 포함).

- `created_by`/`updated_by` → `app_user` FK는 `app_user`가 생기는 Task(F-04)에서 붙인다.
- RLS 정책은 마이그레이션에서 `migration_ops.enable_tenant_rls("<table>")` 한 줄로 붙인다
  (F-03, `chz_crm.shared.rls`). 빠뜨리면 `chz_crm.devtools.rls_check`가 실패한다.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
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
PRE_COMPANY_TABLES: frozenset[str] = frozenset(
    {"app_user", "user_session", "company_membership", "security_event", "currency"}
)
#: 기업 자체 테이블. 기업 컬럼 규약(company_id·UNIQUE(company_id, id))의 예외지만 RLS는 적용한다
#: (정책 식 `id = current_setting('app.company_id')::uuid`, F-03).
COMPANY_TABLE = "company"
#: 도구가 만드는 테이블. 규약 검사에서 제외한다.
INFRASTRUCTURE_TABLES: frozenset[str] = frozenset({"alembic_version"})

#: Worker가 기업 컨텍스트 없이 점유(교차 기업 SELECT/UPDATE)할 수 있는 큐 테이블 (rules §1).
CROSS_COMPANY_CLAIM_TABLES: frozenset[str] = frozenset({"integration_request", "outbox_event"})


@dataclass(frozen=True)
class PendingForeignKey:
    """대상 테이블이 아직 없어 보류한 FK. 대상 테이블을 만드는 Task가 FK를 붙인다.

    메타 테스트(`tests/f07/test_pending_fks.py`)가 대상 테이블이 생겼는데 FK가 없으면 실패시킨다.
    """

    table: str
    columns: tuple[str, ...]
    referred_table: str
    referred_columns: tuple[str, ...]
    owner_task: str
    note: str


#: 보류 FK 목록. FK를 붙이면 여기서 지운다.
PENDING_FOREIGN_KEYS: tuple[PendingForeignKey, ...] = (
    PendingForeignKey(
        table="idempotency_record",
        columns=("user_id",),
        referred_table="app_user",
        referred_columns=("id",),
        owner_task="F-04",
        note="멱등 키 소유 사용자 (rules §7 저장소). app_user는 F-04가 만든다.",
    ),
)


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
            *cls.__company_table_args__,
        )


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
