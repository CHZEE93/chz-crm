"""기업 생성 시 기준 정보 시드 (F-08, rules §2 "시드 경로").

- 열린 트랜잭션의 `Connection`에서 `crm_owner`(BYPASSRLS 없음)로 전환하고 **기업 컨텍스트를 설정한 뒤** INSERT한다
  (`migration_ops.create_company`와 같은 경로). 런타임 역할은 이 경로를 쓸 수 없다.
- **멱등**: 이미 있는 행은 건드리지 않는다(코드·키로 찾고 없는 것만 넣는다). 재실행해도 같은 결과이고, 관리자가
  바꾼 표시명 같은 값을 덮어쓰지 않는다.
- 이 파일은 iam 소관 기준 정보(코드셋·세율·단위·채번 행·기업 설정 기본값)만 넣는다. 파이프라인 단계는 sales,
  역할 4종은 F-05 소관이다 — 전체를 묶는 함수는 `chz_crm.provisioning`(composition root).
- 모든 데이터는 가상이다.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import Connection, Engine, select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.domain import reference_data as ref
from chz_crm.modules.iam.infrastructure.models import ACTIVE, AppUser, Company
from chz_crm.modules.iam.infrastructure.reference_models import (
    CodeSet,
    CodeValue,
    NumberSequence,
    TaxRate,
    UnitOfMeasure,
)
from chz_crm.shared.migration_ops import assume_owner_role
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import set_db_company_context

#: SYSTEM 행위자용 사용자(Worker·시스템 작업의 `created_by`/감사 행위자). 도메인 `.invalid`는 실제 주소가 아니다.
SYSTEM_USER_EMAIL = "system@system.crm.invalid"
SYSTEM_USER_NAME = "시스템"


def ensure_system_user(conn: Connection, *, now: datetime) -> UUID:
    """SYSTEM 행위자용 `app_user`를 만들거나(없으면) 기존 id를 돌려준다. 로그인할 수 없다.

    `is_system=True` + `password_hash=NULL`: F-04 `auth_service`가 `is_system` 계정의 로그인을 막고(비밀번호가
    있어도), 이 함수는 해시 없이 만든다. membership은 만들지 않는다 — 소유자·담당자가 될 수 없고 기업 컨텍스트
    행위자로만 쓴다.
    """
    assume_owner_role(conn)
    session = Session(bind=conn)
    user = session.scalars(select(AppUser).where(AppUser.email == SYSTEM_USER_EMAIL)).one_or_none()
    if user is None:
        user = AppUser(
            id=new_id(),
            email=SYSTEM_USER_EMAIL,
            password_hash=None,
            display_name=SYSTEM_USER_NAME,
            status=ACTIVE,
            is_system=True,
            created_at=now,
            updated_at=now,
        )
        session.add(user)
        session.flush()
    elif not user.is_system or user.password_hash is not None:
        raise RuntimeError("시스템 사용자 이메일이 시스템 사용자가 아닌 계정과 겹친다")
    return user.id


def seed_company_reference(
    conn: Connection, *, company_id: UUID, actor_user_id: UUID, now: datetime
) -> None:
    """한 기업의 iam 기준 정보를 시드한다(멱등). 호출 전에 기업 행이 있어야 한다."""
    assume_owner_role(conn)
    set_db_company_context(conn, company_id)
    session = Session(bind=conn)

    def audit_fields() -> dict[str, object]:
        return {
            "company_id": company_id,
            "created_at": now,
            "updated_at": now,
            "created_by": actor_user_id,
            "updated_by": actor_user_id,
        }

    company = session.scalars(select(Company).where(Company.id == company_id)).one_or_none()
    if company is None:
        raise RuntimeError(f"기업이 없다: {company_id}")
    # 설정 기본값 채움(스키마 검증, 기존 값 유지). 잘못된 기존 값이면 여기서 거부한다.
    company.settings = ref.validate_settings(dict(company.settings or {}))

    # 코드셋·코드값
    sets = {
        s.code: s for s in session.scalars(select(CodeSet).where(CodeSet.company_id == company_id))
    }
    for set_seed in ref.CODE_SETS:
        code_set = sets.get(set_seed.code)
        if code_set is None:
            code_set = CodeSet(
                code=set_seed.code,
                name=set_seed.name,
                is_system=set_seed.is_system,
                **audit_fields(),
            )
            session.add(code_set)
            session.flush()
        existing = {
            v.code: v
            for v in session.scalars(
                select(CodeValue).where(
                    CodeValue.company_id == company_id, CodeValue.code_set_id == code_set.id
                )
            )
        }

        def touch(row: CodeValue) -> None:
            row.updated_at = now
            row.updated_by = actor_user_id

        for order, value in enumerate(set_seed.values, start=1):
            current = existing.get(value.code)
            if current is not None:
                # 앞 시드 판 값 그대로인 것만 새 판으로(관리자가 바꾼 표시명·순서는 그대로). code·requires_note는
                # 바꾸지 않는다(시스템 코드값 보호, reference_admin).
                if value.previous_label is not None and current.label == value.previous_label:
                    current.label = value.label
                    touch(current)
                if (
                    value.previous_sort_order is not None
                    and current.sort_order == value.previous_sort_order
                ):
                    current.sort_order = order * 10
                    touch(current)
                continue
            session.add(
                CodeValue(
                    code_set_id=code_set.id,
                    code=value.code,
                    label=value.label,
                    requires_note=value.requires_note,
                    sort_order=order * 10,
                    is_active=True,
                    **audit_fields(),
                )
            )
        # 앞 판에서 빠진 코드는 비활성화만 한다(삭제 금지 — 사용 중·과거 표시 보존). 이미 비활성이면 그대로(멱등).
        for code in set_seed.retired:
            old = existing.get(code)
            if old is not None and old.is_active:
                old.is_active = False
                touch(old)

    # 기본 세율 10%
    rates = list(session.scalars(select(TaxRate).where(TaxRate.company_id == company_id)))
    if not any(r.code == ref.DEFAULT_TAX_RATE_CODE for r in rates):
        session.add(
            TaxRate(
                code=ref.DEFAULT_TAX_RATE_CODE,
                rate=ref.DEFAULT_TAX_RATE,
                is_default=not any(r.is_default for r in rates),
                is_active=True,
                **audit_fields(),
            )
        )

    # 단위
    units = {
        u.code
        for u in session.scalars(
            select(UnitOfMeasure).where(UnitOfMeasure.company_id == company_id)
        )
    }
    for unit in ref.UNITS:
        if unit.code not in units:
            session.add(
                UnitOfMeasure(
                    code=unit.code,
                    name=unit.name,
                    decimal_places=unit.decimal_places,
                    **audit_fields(),
                )
            )

    # 연도 없는 채번 행(연도별 행은 첫 채번 때 만든다 — rules §8)
    sequences = {
        (n.doc_type, n.year)
        for n in session.scalars(
            select(NumberSequence).where(NumberSequence.company_id == company_id)
        )
    }
    for doc_type, spec in ref.DOC_TYPES.items():
        if not spec.yearly and (doc_type.value, 0) not in sequences:
            session.add(
                NumberSequence(
                    doc_type=doc_type.value,
                    prefix=spec.prefix,
                    year=0,
                    next_value=1,
                    **audit_fields(),
                )
            )

    session.flush()
    session.close()


def list_company_ids(engine: Engine) -> list[UUID]:
    """모든 기업 id(시드 서비스 전용). RLS 때문에 부트스트랩 관리자(슈퍼유저) 접속의 엔진이어야 전체가 보인다."""
    with Session(engine) as session:
        return list(session.scalars(select(Company.id).order_by(Company.id)))


def company_seed_summary(conn: Connection, *, company_id: UUID) -> dict[str, int]:
    """시드 명령이 끝날 때 출력할 요약: 그 기업의 iam 기준 정보·역할 행 수(시드 경로, crm_owner + 기업 컨텍스트)."""
    from sqlalchemy import func

    from chz_crm.modules.iam.infrastructure.rbac_models import Role, RolePermission

    assume_owner_role(conn)
    set_db_company_context(conn, company_id)
    session = Session(bind=conn)
    try:
        counts = {
            name: int(
                session.scalar(
                    select(func.count()).select_from(model).where(model.company_id == company_id)
                )
                or 0
            )
            for name, model in (
                ("code_sets", CodeSet),
                ("code_values", CodeValue),
                ("tax_rates", TaxRate),
                ("units_of_measure", UnitOfMeasure),
                ("roles", Role),
                ("role_permissions", RolePermission),
            )
        }
    finally:
        session.close()
    return counts
