"""업무 번호 채번 (rules §8, ADR-014, owner-decisions B-5).

| 유형 | 결번 | 방식 |
|---|---|---|
| 견적 `Q-2026-000123` | **없음** | 업무 트랜잭션 안에서 `number_sequence FOR UPDATE`. 롤백하면 번호도 롤백 |
| 고객 `C-000123`·기회 `O-2026-000045` | 허용 | 보조 풀 짧은 트랜잭션으로 사전 할당. 실패해도 번호는 안 돌아온다 |

- 연도 없는 유형은 `year = 0`. 연도별 행은 첫 채번 때 `INSERT … ON CONFLICT DO NOTHING` 후 `SELECT … FOR UPDATE`
  — 연도 첫 채번이 동시에 와도 모두 성공한다(충돌한 쪽은 먼저 넣은 트랜잭션의 커밋을 기다린 뒤 그 행을 잠근다).
- **잠금 순서 (rules §3.1)**: `number_sequence`는 항상 마지막. 여러 번호는 고객 → 기회 → 견적.
  `lock_rows`가 순서를 검사한다(위반은 `LockOrderViolation`).
- 보조 풀 트랜잭션에도 기업 컨텍스트가 필요하다(`TenantContext`가 `UnitOfWork`에 있어야 한다).
- 연도는 기업 시간대 기준 달력 연도다(`business_year`). 시각은 Unit of Work의 업무 시각(Clock)이다.
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.iam.domain.reference_data import (
    DOC_TYPES,
    NUMBERING_MISUSE,
    DocType,
    ReferenceDataError,
    business_year,
    format_number,
)
from chz_crm.modules.iam.infrastructure.models import Company
from chz_crm.modules.iam.infrastructure.reference_models import NumberSequence
from chz_crm.shared.db import Database
from chz_crm.shared.locking import LockMode, lock_row
from chz_crm.shared.model import new_id
from chz_crm.shared.sql import tenant_sql
from chz_crm.shared.tenancy import TenantContext, require_tenant, scope_of

_ENSURE_ROW_SQL = (
    "INSERT INTO number_sequence "
    "(id, company_id, created_at, updated_at, created_by, updated_by, doc_type, prefix, year, next_value) "
    "VALUES (:id, :company_id, :now, :now, :actor, :actor, :doc_type, :prefix, :year, 1) "
    "ON CONFLICT (company_id, doc_type, year) DO NOTHING"
)


def _allocate(session: Session, doc_type: DocType) -> str:
    tenant = require_tenant(session)
    scope = scope_of(session)
    if scope is None:
        raise RuntimeError("채번은 Unit of Work 세션에서만 한다")
    spec = DOC_TYPES[doc_type]
    year = 0
    if spec.yearly:
        company = session.get(Company, tenant.company_id)
        if company is None:
            raise RuntimeError("기업 컨텍스트의 기업 행이 없다")
        year = business_year(scope.now, company.timezone)

    # 연도 첫 채번: 충돌 무시 삽입 → 잠금. 다른 트랜잭션이 같은 행을 막 넣었으면 그 커밋(또는 롤백)을 기다린다.
    tenant_sql(
        session,
        _ENSURE_ROW_SQL,
        {
            "id": new_id(),
            "now": scope.now,
            "actor": tenant.user_id,
            "doc_type": doc_type.value,
            "prefix": spec.prefix,
            "year": year,
        },
    )
    sequence_id = session.scalars(
        select(NumberSequence.id).where(
            NumberSequence.doc_type == doc_type.value, NumberSequence.year == year
        )
    ).one()
    sequence = lock_row(session, NumberSequence, sequence_id, LockMode.UPDATE)
    if sequence is None:
        raise RuntimeError("채번 행을 잠그지 못했다")
    value = sequence.next_value
    sequence.next_value = value + 1
    session.flush()
    return format_number(sequence.prefix, year, value)


def allocate_gapless_number(session: Session, doc_type: DocType) -> str:
    """결번 없는 번호(견적). **호출한 업무 트랜잭션 안에서** 발급한다 — 롤백하면 번호도 롤백된다.

    채번은 잠금 순서의 마지막이므로 이 호출은 그 트랜잭션의 다른 행 잠금 뒤에 둔다.
    """
    if not DOC_TYPES[doc_type].gapless:
        raise ReferenceDataError(
            NUMBERING_MISUSE, f"{doc_type}은 결번 허용 유형이다 — preallocate_number를 쓴다"
        )
    return _allocate(session, doc_type)


def preallocate_number(
    database: Database, *, tenant: TenantContext, doc_type: DocType, now: datetime
) -> str:
    """결번 허용 번호(고객·기회)를 보조 풀의 짧은 독립 트랜잭션으로 미리 받는다.

    호출한 업무 트랜잭션과 별개로 커밋된다. 업무 트랜잭션이 실패하면 이 번호는 쓰이지 않은 채 남는다(결번 허용).
    """
    if DOC_TYPES[doc_type].gapless:
        raise ReferenceDataError(
            NUMBERING_MISUSE,
            f"{doc_type}은 결번 없는 유형이다 — 업무 트랜잭션 안에서 allocate_gapless_number를 쓴다",
        )
    uow = database.unit_of_work(now=now, tenant=tenant, aux=True)
    return uow.run(lambda session: _allocate(session, doc_type))
