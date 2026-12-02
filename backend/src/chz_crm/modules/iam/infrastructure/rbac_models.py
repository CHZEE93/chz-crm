"""역할·권한 모델 (F-05, data-model §3.1 `role`·`role_permission`·`membership_role`).

세 테이블 모두 기업 테이블(`CompanyScoped`, RLS). 기업 생성 시드가 기본 역할 4종과 권한표를 복사한다
(`application.rbac_admin.seed_company_roles`, 원천은 `domain.rbac`).

- `role_permission.scope`: OWN·COMPANY만(CHECK). TEAM은 P1 — P1에서 CHECK를 넓힌다(forward-only).
- `role_permission.access_level`: FULL·SUMMARY (설계 이탈 — data-model ERD에 없는 컬럼. api-conventions §3.2의
  `S`(COMPANY 요약)·`O + S` 칸을 표현한다).
- `membership_role (company_id, membership_id)` → `company_membership(company_id, id)` 복합 FK: 다른 기업
  membership에 역할을 붙일 수 없다. 이를 위해 `company_membership`에 `UNIQUE(company_id, id)`를 더했다(0011).
- 런타임 역할은 `role`·`role_permission`을 읽기만 한다(MVP 역할 고정 세트, 0011이 쓰기 권한 회수).
  `membership_role`은 역할 배정(`rbac_admin.assign_roles`)이 쓴다.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from chz_crm.shared.db import Base
from chz_crm.shared.model import CompanyScoped, company_fk


class Role(CompanyScoped, Base):
    __tablename__ = "role"
    __company_table_args__ = (UniqueConstraint("company_id", "code"),)

    #: `ADMIN`·`SALES_MANAGER`·`SALES_REP`·`INTEGRATION_OPERATOR` (domain.rbac.RoleCode)
    code: Mapped[str] = mapped_column(String(50), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    #: 기본 역할(시드). MVP는 고정 세트(사용자 정의 역할은 P2)
    is_system: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class RolePermission(CompanyScoped, Base):
    __tablename__ = "role_permission"
    __company_table_args__ = (
        company_fk("role_id", "role"),
        UniqueConstraint("company_id", "role_id", "permission", "scope"),
        CheckConstraint("scope IN ('OWN', 'COMPANY')", name="scope"),
        CheckConstraint("access_level IN ('FULL', 'SUMMARY')", name="access_level"),
    )

    role_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: `<resource>.<action>` (domain.rbac.PERMISSIONS)
    permission: Mapped[str] = mapped_column(String(100), nullable=False)
    scope: Mapped[str] = mapped_column(String(10), nullable=False)
    access_level: Mapped[str] = mapped_column(String(10), nullable=False, default="FULL")


class MembershipRole(CompanyScoped, Base):
    __tablename__ = "membership_role"
    __company_table_args__ = (
        company_fk("membership_id", "company_membership"),
        company_fk("role_id", "role"),
        UniqueConstraint("company_id", "membership_id", "role_id"),
    )

    membership_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    role_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
