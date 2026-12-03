"""RLS 정책 정의 (rules §1·§2, F-03).

정책 식은 **정확히** `company_id = current_setting('app.company_id')::uuid` 형태만 쓴다.
`missing_ok`·`NULLIF`·`COALESCE`·text 비교로 감싸지 않는다 — 감싸면 컨텍스트 미설정이 오류가 아니라
0행으로 조용히 통과한다(기술 사실 확인서 D-1). 이 모듈은 그 한 가지 식만 만든다.

- 기업 테이블(`company_id` 보유, RLS 제외 목록 밖): `tenant_isolation` FOR ALL TO PUBLIC, `USING`·`WITH CHECK`
  `company_id = current_setting('app.company_id')::uuid`
- `company`(기업 컬럼 규약 예외): `tenant_isolation` FOR ALL TO PUBLIC, `USING`·`WITH CHECK`
  `id = current_setting('app.company_id')::uuid`
- 큐 테이블 2개(추가): `worker_claim_select` FOR SELECT TO crm_worker USING (true),
  `worker_claim_update` FOR UPDATE TO crm_worker USING (true) WITH CHECK (true) — 교차 기업 점유

모든 대상 테이블에 `ENABLE` + `FORCE ROW LEVEL SECURITY`(소유자 `crm_owner`도 정책을 받는다).
허용(permissive) 정책은 OR로 합쳐지므로, 큐 테이블에서 `crm_worker`의 SELECT/UPDATE는 기업 컨텍스트 없이도
통과하고(점유), INSERT/DELETE는 기업 정책만 받는다. Worker가 점유 UPDATE로 행의 기업을 바꾸지 못하도록
큐 테이블의 `id`·`company_id` 컬럼에는 `crm_worker` UPDATE 권한을 주지 않는다(컬럼 권한).

새 기업 테이블은 마이그레이션에서 `migration_ops.enable_tenant_rls("<table>")` 한 줄로 정책을 붙인다.
정책이 없거나 식이 이 형태가 아니면 `chz_crm.devtools.rls_check`(메타 테스트·마이그레이션 검사)가 실패한다.
"""

from __future__ import annotations

import re

from chz_crm.shared.db_roles import WORKER_ROLE
from chz_crm.shared.model import COMPANY_TABLE, CROSS_COMPANY_CLAIM_TABLES

#: DB 기업 컨텍스트 GUC (tenancy.DB_COMPANY_SETTING과 같은 값)
SETTING = "app.company_id"

TENANT_POLICY = "tenant_isolation"
CLAIM_SELECT_POLICY = "worker_claim_select"
CLAIM_UPDATE_POLICY = "worker_claim_update"

#: 기업 정책 식 (CREATE POLICY에 쓰는 원문)
TENANT_EXPR = f"company_id = current_setting('{SETTING}')::uuid"
COMPANY_EXPR = f"id = current_setting('{SETTING}')::uuid"

#: `pg_policies.qual`·`with_check`가 돌려주는 정규화(deparse) 형태. 메타 검사가 정확히 이 문자열과 비교한다.
TENANT_EXPR_DEPARSED = f"(company_id = (current_setting('{SETTING}'::text))::uuid)"
COMPANY_EXPR_DEPARSED = f"(id = (current_setting('{SETTING}'::text))::uuid)"
CLAIM_EXPR_DEPARSED = "true"

#: 큐 테이블에서 crm_worker에게 UPDATE를 주지 않는 컬럼 (기업 변경·식별자 변경 차단)
CLAIM_IMMUTABLE_COLUMNS: tuple[str, ...] = ("id", "company_id")

_IDENT = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


def _ident(name: str) -> str:
    """마이그레이션 상수로만 들어오는 식별자. 따옴표 없이 쓸 수 있는 형태만 허용한다."""
    if not _IDENT.match(name):
        raise ValueError(f"허용하지 않는 식별자: {name!r}")
    return name


def _enable(table: str) -> list[str]:
    t = _ident(table)
    return [
        f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
    ]


def tenant_rls_statements(table: str) -> list[str]:
    """기업 테이블: ENABLE + FORCE + 기업 정책(USING·WITH CHECK)."""
    if table == COMPANY_TABLE:
        raise ValueError("company는 company_rls_statements()를 쓴다")
    t = _ident(table)
    return [
        *_enable(t),
        f"CREATE POLICY {TENANT_POLICY} ON {t} AS PERMISSIVE FOR ALL TO PUBLIC "
        f"USING ({TENANT_EXPR}) WITH CHECK ({TENANT_EXPR})",
    ]


def company_rls_statements() -> list[str]:
    """`company`: 자기 기업 행만 (정책 식 `id = …`)."""
    t = COMPANY_TABLE
    return [
        *_enable(t),
        f"CREATE POLICY {TENANT_POLICY} ON {t} AS PERMISSIVE FOR ALL TO PUBLIC "
        f"USING ({COMPANY_EXPR}) WITH CHECK ({COMPANY_EXPR})",
    ]


def worker_claim_reset_statements(table: str) -> list[str]:
    """점유 정책을 지운다(없으면 무시). `enable_worker_claim()`을 다시 부를 때 정책을 한 벌로 맞추는 데 쓴다."""
    t = _ident(table)
    return [f"DROP POLICY IF EXISTS {p} ON {t}" for p in (CLAIM_SELECT_POLICY, CLAIM_UPDATE_POLICY)]


def worker_claim_statements(table: str) -> list[str]:
    """큐 테이블에 crm_worker 점유 정책(교차 기업 SELECT/UPDATE)을 더한다. 기업 정책 뒤에 부른다."""
    if table not in CROSS_COMPANY_CLAIM_TABLES:
        raise ValueError(
            f"{table}은 큐 테이블이 아니다 (점유 정책은 {sorted(CROSS_COMPANY_CLAIM_TABLES)}만)"
        )
    t = _ident(table)
    w = WORKER_ROLE
    return [
        f"CREATE POLICY {CLAIM_SELECT_POLICY} ON {t} AS PERMISSIVE FOR SELECT TO {w} USING (true)",
        f"CREATE POLICY {CLAIM_UPDATE_POLICY} ON {t} AS PERMISSIVE FOR UPDATE TO {w} "
        "USING (true) WITH CHECK (true)",
    ]


# ---------------------------------------------------------------- 멱등 기록 만료 정리 (F-07, rules §7 방식 (a))

#: crm_worker가 기업 컨텍스트 없이 만료 기록을 지울 수 있는 유일한 큐 밖 테이블
IDEMPOTENCY_PURGE_TABLE = "idempotency_record"
IDEMPOTENCY_PURGE_SELECT_POLICY = "worker_purge_select"
IDEMPOTENCY_PURGE_DELETE_POLICY = "worker_purge_delete"
#: 허용된 예외: 정책 식의 DB `now()`. 정리는 "보존 기간이 지났는가"만 보고 업무 판정이 아니며, 정책 식에는
#: 앱 Clock 값을 바인드할 수 없다(Architect 확정, rules §7 방식 (a)). 이 테이블·이 두 정책 이름에만 쓴다.
IDEMPOTENCY_PURGE_EXPR = "expires_at < now()"  # business-time: allow — 멱등 정리 정책 식 (위 근거)
IDEMPOTENCY_PURGE_EXPR_DEPARSED = (
    "(expires_at < now())"  # business-time: allow — 같은 식의 deparse 형태
)


def idempotency_purge_statements() -> list[str]:
    """`idempotency_record`에 crm_worker 만료 정리 정책(SELECT·DELETE)을 더한다. 기업 정책 뒤에 부른다."""
    t = _ident(IDEMPOTENCY_PURGE_TABLE)
    w = WORKER_ROLE
    return [
        f"CREATE POLICY {IDEMPOTENCY_PURGE_SELECT_POLICY} ON {t} AS PERMISSIVE FOR SELECT TO {w} "
        f"USING ({IDEMPOTENCY_PURGE_EXPR})",
        f"CREATE POLICY {IDEMPOTENCY_PURGE_DELETE_POLICY} ON {t} AS PERMISSIVE FOR DELETE TO {w} "
        f"USING ({IDEMPOTENCY_PURGE_EXPR})",
    ]
