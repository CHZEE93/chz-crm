"""F-06 메타 검사: 추가 전용 권한 검사, RLS 정책, app_user FK, 모듈 경계."""

from __future__ import annotations

from pathlib import Path

from sqlalchemy import Engine, text

from chz_crm.devtools.rls_check import check_rls
from chz_crm.devtools.schema_conventions import DEFERRED_FOREIGN_KEYS
from chz_crm.shared import rls
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.model import APPEND_ONLY_TABLES, PRE_COMPANY_TABLES

SRC = Path(__file__).resolve().parents[2] / "src" / "chz_crm"


def test_append_only_tables() -> None:
    assert APPEND_ONLY_TABLES == {"audit_log", "security_event"}
    assert "audit_log" not in PRE_COMPANY_TABLES  # 일반 기업 테이블(RLS)


def test_audit_log_has_exact_tenant_policy(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT policyname, qual, with_check FROM pg_policies WHERE tablename = 'audit_log'"
            )
        ).all()
        force = conn.execute(
            text("SELECT relforcerowsecurity FROM pg_class WHERE relname = 'audit_log'")
        ).scalar_one()
    assert [(r.policyname, r.qual, r.with_check) for r in rows] == [
        (rls.TENANT_POLICY, rls.TENANT_EXPR_DEPARSED, rls.TENANT_EXPR_DEPARSED)
    ]
    assert force is True


def test_rls_check_catches_regranted_update_on_append_only_table(admin_engine: Engine) -> None:
    """누가 UPDATE를 다시 주면 rls_check(마이그레이션 검사)가 실패한다."""
    with admin_engine.connect() as conn:
        assert check_rls(conn) == []
        conn.execute(text(f"SET ROLE {OWNER_ROLE}"))
        conn.execute(text("GRANT UPDATE ON audit_log TO crm_app"))
        conn.execute(text("GRANT DELETE ON security_event TO crm_worker"))
        try:
            problems = check_rls(conn)
        finally:
            conn.execute(text("REVOKE UPDATE ON audit_log FROM crm_app"))
            conn.execute(text("REVOKE DELETE ON security_event FROM crm_worker"))
            conn.execute(text("RESET ROLE"))
        assert "audit_log: 추가 전용인데 crm_app에 UPDATE 권한이 있다" in problems
        assert "security_event: 추가 전용인데 crm_worker에 DELETE 권한이 있다" in problems
        assert check_rls(conn) == []


def test_app_user_foreign_keys_exist_and_nullable_on_security_event(admin_engine: Engine) -> None:
    """→ app_user FK는 create_table에서 함께 만들었다(보류 목록에 없음). security_event FK 컬럼은 NULL 허용."""
    for table in ("audit_log", "security_event"):
        assert not [k for k in DEFERRED_FOREIGN_KEYS if k[0] == table]
    with admin_engine.connect() as conn:
        fks = {
            (r.tbl, r.col, r.ref)
            for r in conn.execute(
                text(
                    "SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, "
                    "c.confrelid::regclass::text AS ref FROM pg_constraint c "
                    "JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey) "
                    "WHERE c.contype = 'f' AND c.conrelid::regclass::text IN ('audit_log', 'security_event')"
                )
            )
        }
        nullable = dict(
            conn.execute(
                text(
                    "SELECT column_name, is_nullable FROM information_schema.columns "
                    "WHERE table_name = 'security_event'"
                )
            ).all()
        )
    assert {
        ("audit_log", "company_id", "company"),
        ("audit_log", "created_by", "app_user"),
        ("audit_log", "updated_by", "app_user"),
        ("audit_log", "actor_user_id", "app_user"),
        ("security_event", "company_id", "company"),
        ("security_event", "user_id", "app_user"),
        ("security_event", "actor_user_id", "app_user"),
    } <= fks
    for col in ("company_id", "user_id", "actor_user_id"):
        assert nullable[col] == "YES", col


def test_no_module_imports_audit_for_writing() -> None:
    """감사 쓰기는 shared 헬퍼로만: 어떤 모듈(audit 자신 제외)도 audit 모듈을 import하지 않는다.

    import-linter 계약(graph-*)이 같은 것을 강제한다. 여기서는 shared 헬퍼가 audit 모듈에 기대지 않음을 본다.
    """
    text_ = (SRC / "shared" / "audit.py").read_text(encoding="utf-8")
    assert "chz_crm.modules" not in text_
