"""F-03 테스트 전용 샘플 테이블. 업무 엔터티가 아니다 (기업 데이터가 있는 업무 테이블이 아직 없어서 쓴다).

앱 `Base.metadata`와 분리된 metadata라 마이그레이션·스키마 일치 검사에 섞이지 않는다.
테스트 DB에 `crm_owner` 소유로 만들고 마이그레이션과 같은 헬퍼(`enable_tenant_rls`)로 RLS를 붙인다.
"""

from __future__ import annotations

from sqlalchemy import Column, MetaData, String, Table, Uuid
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from chz_crm.shared.db import NAMING_CONVENTION
from chz_crm.shared.model import CompanyScoped


class F03Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


#: company FK 해석용 자리표시 (실제 테이블은 마이그레이션의 company)
COMPANY_STUB = Table("company", F03Base.metadata, Column("id", Uuid, primary_key=True))
#: `created_by`·`updated_by` → app_user(id) FK(믹스인, F-04) 해석용 자리표시. 실제 테이블은 마이그레이션의 app_user.
APP_USER_STUB = Table("app_user", F03Base.metadata, Column("id", Uuid, primary_key=True))


class RlsNote(CompanyScoped, F03Base):
    """일반 기업 테이블(큐 밖) 역할."""

    __tablename__ = "f03_rls_note"

    body: Mapped[str] = mapped_column(String(200), nullable=False)


F03_TABLES = [RlsNote.__table__]
