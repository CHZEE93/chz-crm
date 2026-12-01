"""IAM 모델. F-03 시점에는 `company`만 있다 (data-model §3.1 최소 컬럼).

- `company`는 기업 컬럼 규약의 예외(자기 자신이 기업)지만 RLS는 적용한다: 정책 식
  `id = current_setting('app.company_id')::uuid` (rules §2, `chz_crm.shared.rls`).
- 런타임 역할(`crm_app`·`crm_worker`)은 `company`에 INSERT·DELETE 권한이 없고, UPDATE는 자기 기업 행만.
  기업 생성은 마이그레이션·시드 경로(`migration_ops.create_company`, `crm_owner` + 기업 컨텍스트)에서만 한다.
- `base_currency` → `currency` FK는 `currency`가 생기는 Task(F-08)에서 붙인다(보류 FK, 규약 검사 경고).
- 사용자·membership 테이블은 F-04.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import CheckConstraint, String, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import COMPANY_TABLE, new_id

COMPANY_STATUSES = ("ACTIVE", "INACTIVE")


class Company(Base):
    __tablename__ = COMPANY_TABLE
    __table_args__ = (
        CheckConstraint("status IN ('ACTIVE', 'INACTIVE')", name="status"),
        # nil UUID는 기업 id가 될 수 없다: Worker 멱등 정리의 sentinel 컨텍스트(F-07 0005)와 겹치지 않게
        CheckConstraint("id <> '00000000-0000-0000-0000-000000000000'::uuid", name="id_not_nil"),
    )

    id: Mapped[UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    #: ISO 4217 코드 (FK → currency는 F-08)
    base_currency: Mapped[str] = mapped_column(String(3), nullable=False)
    #: IANA 시간대 (예: Asia/Seoul)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False)
    #: BCP 47 (예: ko-KR)
    locale: Mapped[str] = mapped_column(String(35), nullable=False)
    settings: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="ACTIVE", server_default="ACTIVE"
    )
