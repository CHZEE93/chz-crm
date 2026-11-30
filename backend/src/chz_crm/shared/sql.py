"""직접 SQL용 테넌트 헬퍼 (data-model §2 "Raw SQL은 테넌트 헬퍼만").

ORM 자동 필터는 `text()` 문장에 걸리지 않는다. 직접 SQL이 꼭 필요하면(집계 쿼리 등) 이 헬퍼만 쓴다.

- Unit of Work 세션에 기업 컨텍스트가 있어야 한다(없으면 `TenantContextMissing`).
- SQL 본문에 `:company_id` 바인드 파라미터가 있어야 하고, 값은 컨텍스트에서 넣는다(호출자가 줄 수 없다).
- 업무 시각은 `:now` 같은 바인드 파라미터로 넘긴다(SQL 현재 시각 함수 금지, rules §6).

헬퍼를 거치지 않은 직접 SQL은 `chz_crm.devtools.raw_sql_check`가 잡는다.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from sqlalchemy import Result, text
from sqlalchemy.orm import Session

from chz_crm.shared.tenancy import require_tenant

_COMPANY_PARAM = re.compile(r":company_id\b")


def tenant_sql(session: Session, sql: str, params: Mapping[str, Any] | None = None) -> Result[Any]:
    tenant = require_tenant(session)
    if not _COMPANY_PARAM.search(sql):
        raise ValueError("tenant_sql: SQL에 :company_id 조건이 없다")
    values = dict(params or {})
    if "company_id" in values:
        raise ValueError("tenant_sql: company_id는 컨텍스트에서만 넣는다")
    values["company_id"] = tenant.company_id
    return session.execute(text(sql), values)
