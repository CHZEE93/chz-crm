"""직접 SQL 검사 (F-02 인수 조건 8)."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from chz_crm.devtools import raw_sql_check as rc

FLAGGED = [
    'session.execute(text("SELECT * FROM account"))',
    "import sqlalchemy as sa\nsa.text('DELETE FROM lead')",
    "conn.exec_driver_sql('SELECT 1')",
    'cur.execute("UPDATE quotation SET status = 1")',
    'cur.execute(f"SELECT * FROM {table}")',
    "select(literal_column('id'))",
    "session.execute(select(Account.__table__))",
    "select(Account.id).join(Contact.__table__.c.account_id == Account.id)",
]
ALLOWED = [
    "session.execute(select(Account).where(Account.id == x))",
    'tenant_sql(session, "SELECT 1 FROM account WHERE company_id = :company_id")',
    "session.execute(update(Account).values(name='x'))",
    "path.read_text(encoding='utf-8')",
    "table_name = model.__table__.name",
]


@pytest.mark.parametrize("source", FLAGGED)
def test_raw_sql_is_flagged(source: str) -> None:
    assert len(rc.check_python_source(source, Path("x.py"))) == 1


@pytest.mark.parametrize("source", ALLOWED)
def test_orm_and_helper_are_not_flagged(source: str) -> None:
    assert rc.check_python_source(source, Path("x.py")) == []


def test_application_source_has_no_unapproved_raw_sql() -> None:
    assert [str(v) for v in rc.check_paths()] == []


def test_allowlist_entries_exist() -> None:
    """예외 목록이 낡지 않았는지(없는 파일을 허용하고 있지 않은지)."""
    for rel in rc.ALLOWED_FILES:
        assert (rc.PACKAGE_ROOT / rel).is_file(), rel
    for rel in rc.ALLOWED_DIRS:
        assert (rc.PACKAGE_ROOT / rel).is_dir(), rel


def test_module_file_outside_allowlist_is_checked(tmp_path: Path) -> None:
    bad = tmp_path / "service.py"
    bad.write_text('def f(s):\n    return s.execute(text("SELECT 1 FROM account"))\n', "utf-8")
    violations = rc.check_paths([bad])
    assert len(violations) == 1 and violations[0].line == 2


def test_cli(tmp_path: Path) -> None:
    bad = tmp_path / "service.py"
    bad.write_text('x = text("SELECT 1")\n', "utf-8")
    run = [sys.executable, "-m", "chz_crm.devtools.raw_sql_check"]
    ok = subprocess.run(run, capture_output=True, text=True, check=False, env=os.environ.copy())
    assert ok.returncode == 0, ok.stdout + ok.stderr
    assert "0 violation(s)" in ok.stdout
    fail = subprocess.run([*run, str(bad)], capture_output=True, text=True, check=False)
    assert fail.returncode == 1 and "1 violation(s)" in fail.stdout
