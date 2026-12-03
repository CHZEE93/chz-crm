"""RLS 메타 테스트 (F-03 범위 5): 정책 누락·정책 식 형태·FORCE·제외 목록.

- 실제 마이그레이션 결과(+ 테스트 샘플 테이블)는 검사를 통과한다.
- 정책이 없거나 식을 감싼 테이블을 만들면 검사가 실제로 잡는다.
- RLS 제외 테이블은 rules §1의 명시 목록뿐이다.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, text

from chz_crm.devtools.rls_check import NAMED_WORKER_POLICIES, check_rls
from chz_crm.shared import rls
from chz_crm.shared.model import CROSS_COMPANY_CLAIM_TABLES, PRE_COMPANY_TABLES

BAD = "f03_bad"
COLS = "id uuid PRIMARY KEY, company_id uuid NOT NULL"
SET = "current_setting('app.company_id')"


def test_migrated_schema_and_samples_pass_rls_check(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        assert check_rls(conn) == []


def test_every_policy_expression_is_the_exact_form(admin_engine: Engine) -> None:
    """pg_policies 전수: 기업 정책은 확정 형태, 그 밖은 큐 테이블 Worker 점유 정책뿐."""
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT tablename, policyname, roles::text[] AS roles, cmd, qual, with_check "
                "FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname"
            )
        ).all()
    tables = {r.tablename for r in rows}
    assert {"company", "integration_request", "outbox_event"} <= tables
    for r in rows:
        if r.policyname == rls.TENANT_POLICY:
            expected = (
                rls.COMPANY_EXPR_DEPARSED if r.tablename == "company" else rls.TENANT_EXPR_DEPARSED
            )
            assert (r.cmd, r.roles, r.qual, r.with_check) == (
                "ALL",
                ["public"],
                expected,
                expected,
            ), r
            assert "true)" not in r.qual and "NULLIF" not in r.qual and "COALESCE" not in r.qual
        elif (r.tablename, r.policyname) in NAMED_WORKER_POLICIES:
            # 허용된 예외(F-07): idempotency_record 만료 정리, crm_worker 전용, 식 expires_at < now()
            cmd, qual, _ = NAMED_WORKER_POLICIES[(r.tablename, r.policyname)]
            assert (r.cmd, r.roles, r.qual) == (cmd, ["crm_worker"], qual), r
        else:
            assert r.tablename in CROSS_COMPANY_CLAIM_TABLES, r
            assert r.policyname in {rls.CLAIM_SELECT_POLICY, rls.CLAIM_UPDATE_POLICY}, r
            assert r.roles == ["crm_worker"] and r.qual == "true", r


def test_canonical_expression_text_matches_postgres_deparse(admin_engine: Engine) -> None:
    """rls.py의 deparse 상수가 실제 PostgreSQL 18 출력과 같다(상수가 틀리면 검사가 무의미)."""
    with admin_engine.connect() as conn:
        qual = conn.execute(
            text(
                "SELECT qual FROM pg_policies WHERE tablename = 'outbox_event' AND policyname = :p"
            ),
            {"p": rls.TENANT_POLICY},
        ).scalar_one()
    assert (
        qual
        == rls.TENANT_EXPR_DEPARSED
        == "(company_id = (current_setting('app.company_id'::text))::uuid)"
    )


def test_rls_exempt_tables_are_the_documented_list() -> None:
    assert PRE_COMPANY_TABLES == {
        "app_user",
        "user_session",
        "company_membership",
        "security_event",
        "currency",
        "login_throttle",  # F-04 설계 이탈(Architect 확정)
    }
    assert CROSS_COMPANY_CLAIM_TABLES == {"integration_request", "outbox_event"}


BAD_TABLES: dict[str, list[str]] = {
    # 정상 (헬퍼와 같은 문장)
    "good": rls.tenant_rls_statements("good"),
    # 1. RLS 없음
    "no_rls": [],
    # 2. ENABLE만, FORCE 없음
    "no_force": [
        "ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        f"CREATE POLICY tenant_isolation ON {{t}} USING (company_id = {SET}::uuid) "
        f"WITH CHECK (company_id = {SET}::uuid)",
    ],
    # 3. 정책 없음 (RLS만 켬 → 모두 0행)
    "no_policy": [
        "ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
    ],
    # 4~7. 감싼 식
    "missing_ok": [
        "ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
        "CREATE POLICY tenant_isolation ON {t} USING (company_id = current_setting('app.company_id', true)::uuid) "
        "WITH CHECK (company_id = current_setting('app.company_id', true)::uuid)",
    ],
    "nullif": [
        "ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
        f"CREATE POLICY tenant_isolation ON {{t}} USING (company_id = NULLIF({SET}, '')::uuid) "
        f"WITH CHECK (company_id = NULLIF({SET}, '')::uuid)",
    ],
    "coalesce": [
        "ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
        f"CREATE POLICY tenant_isolation ON {{t}} USING (company_id = COALESCE({SET}, '')::uuid) "
        f"WITH CHECK (company_id = COALESCE({SET}, '')::uuid)",
    ],
    "text_compare": [
        "ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
        f"CREATE POLICY tenant_isolation ON {{t}} USING (company_id::text = {SET}) "
        f"WITH CHECK (company_id::text = {SET})",
    ],
    # 8. USING만 맞고 WITH CHECK 없음 (FOR ALL이면 USING이 WITH CHECK로 쓰이지만 pg_policies에는 NULL)
    "no_with_check": [
        "ALTER TABLE {t} ENABLE ROW LEVEL SECURITY",
        "ALTER TABLE {t} FORCE ROW LEVEL SECURITY",
        f"CREATE POLICY tenant_isolation ON {{t}} USING (company_id = {SET}::uuid)",
    ],
    # 9. 정상 정책 + 허용 목록 밖 허용 정책 (OR로 격리를 연다)
    "extra_policy": [
        *rls.tenant_rls_statements("extra_policy"),
        "CREATE POLICY open_read ON {t} FOR SELECT USING (true)",
    ],
    # 10. 큐 테이블 이름이지만 Worker 점유 UPDATE가 테이블 수준 권한 (컬럼 권한 아님)
    "outbox_event": [
        *rls.tenant_rls_statements("outbox_event"),
        *rls.worker_claim_statements("outbox_event"),
        "GRANT UPDATE ON {t} TO crm_worker",
    ],
    # 11. 큐가 아닌 테이블에 점유 정책
    "claim_elsewhere": [
        *rls.tenant_rls_statements("claim_elsewhere"),
        "CREATE POLICY worker_claim_select ON {t} FOR SELECT TO crm_worker USING (true)",
    ],
}


@pytest.fixture
def bad_schema(admin_engine: Engine) -> Iterator[str]:
    with admin_engine.connect() as conn:
        conn.execute(text(f"CREATE SCHEMA {BAD}"))
        conn.execute(text(f"SET search_path = {BAD}"))
        for table, statements in BAD_TABLES.items():
            conn.execute(text(f"CREATE TABLE {BAD}.{table} ({COLS})"))
            for stmt in statements:
                conn.execute(text(stmt.replace("{t}", table)))  # search_path = 나쁜 스키마
        # RLS 제외 목록 테이블은 정책이 없어도 된다
        conn.execute(text(f"CREATE TABLE {BAD}.app_user (id uuid PRIMARY KEY)"))
        conn.execute(text(f"CREATE TABLE {BAD}.company_membership ({COLS})"))
    yield BAD
    with admin_engine.connect() as conn:
        conn.execute(text(f"DROP SCHEMA {BAD} CASCADE"))


def test_violations_are_detected(admin_engine: Engine, bad_schema: str) -> None:
    with admin_engine.connect() as conn:
        problems = check_rls(conn, schema=bad_schema)
    joined = "\n".join(problems)

    def has(table: str, fragment: str) -> bool:
        return any(p.startswith(f"{table}:") and fragment in p for p in problems)

    assert not any(p.startswith(("good:", "app_user:", "company_membership:")) for p in problems), (
        joined
    )
    assert has("no_rls", "ROW LEVEL SECURITY가 꺼져"), joined
    assert has("no_rls", "기업 정책 tenant_isolation이 없다"), joined
    assert has("no_force", "FORCE"), joined
    assert has("no_policy", "기업 정책 tenant_isolation이 없다"), joined
    for wrapped in ("missing_ok", "nullif", "coalesce", "text_compare"):
        assert has(wrapped, "USING 식이 확정 형태가 아니다"), (wrapped, joined)
        assert has(wrapped, "WITH CHECK 식이 확정 형태가 아니다"), (wrapped, joined)
    assert has("no_with_check", "WITH CHECK 식이 확정 형태가 아니다"), joined
    assert not has("no_with_check", "USING 식"), joined
    assert has("extra_policy", "허용 목록 밖 정책 open_read"), joined
    assert has("outbox_event", "테이블 수준 UPDATE"), joined
    assert has("outbox_event", "company_id UPDATE"), joined
    assert has("claim_elsewhere", "허용 목록 밖 정책 worker_claim_select"), joined
