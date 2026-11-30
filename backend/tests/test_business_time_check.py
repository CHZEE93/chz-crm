"""인수 조건 5(뒤): 업무 코드의 SQL now() 사용을 자동 검사가 잡는다."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from chz_crm.devtools import business_time_check as btc

BACKEND = Path(__file__).resolve().parents[1]


def test_repository_business_code_is_clean() -> None:
    violations = btc.check_paths()
    assert violations == [], "\n".join(map(str, violations))


@pytest.mark.parametrize(
    "source",
    [
        'q = text("UPDATE quotation SET expired_at = now() WHERE id = :id")',
        'q = text("SELECT * FROM task WHERE due_at <= CURRENT_TIMESTAMP")',
        'q = "select current_date"',
        'q = text("""\nSELECT 1\nWHERE x < clock_timestamp()\n""")',
        "stmt = update(t).values(updated_at=func.now())",
        "stmt = sa.func.current_timestamp()",
        'col = sa.Column("created_at", server_default=sa.text("now()"))',
        "x = sqlalchemy.sql.functions.now()",
        'q = "SELECT LOCALTIMESTAMP"',
        'q = f"SELECT transaction_timestamp() + {interval}"',
    ],
)
def test_detects_sql_time_functions(source: str, tmp_path: Path) -> None:
    f = tmp_path / "bad.py"
    f.write_text(source + "\n", encoding="utf-8")
    assert btc.check_paths([f]), source


@pytest.mark.parametrize(
    "source",
    [
        "now = clock.now()",
        "value = self.clock.now()",
        'def f():\n    """SQL now()는 쓰지 않는다."""\n    return 1',
        'q = text("SELECT CAST(:now AS timestamptz)")',
        'q = text("UPDATE t SET x = now()")  # business-time: allow',
        'label = "known"',
    ],
)
def test_ignores_legitimate_code(source: str, tmp_path: Path) -> None:
    f = tmp_path / "ok.py"
    f.write_text(source + "\n", encoding="utf-8")
    assert btc.check_paths([f]) == [], source


def test_detects_in_sql_files(tmp_path: Path) -> None:
    f = tmp_path / "v.sql"
    f.write_text("-- now() in comment is fine\nSELECT * FROM t WHERE a < NOW ();\n")
    violations = btc.check_paths([f])
    assert [v.line for v in violations] == [2]


def test_cli_exit_code(tmp_path: Path) -> None:
    bad = tmp_path / "bad.py"
    bad.write_text('q = "select now()"\n')
    res = subprocess.run(
        [sys.executable, "-m", "chz_crm.devtools.business_time_check", str(bad)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 1 and "bad.py:1" in res.stdout


def test_ruff_bans_python_wall_clock(tmp_path: Path) -> None:
    """Python 쪽 datetime.now()/utcnow()/date.today()/time.time()은 ruff TID251이 잡는다."""
    bad = tmp_path / "wall.py"
    bad.write_text(
        "import datetime\nimport time\n"
        "a = datetime.datetime.now(datetime.UTC)\n"
        "b = datetime.date.today()\n"
        "c = time.time()\n"
    )
    res = subprocess.run(
        [
            "ruff",
            "check",
            "--no-cache",
            "--config",
            str(BACKEND / "pyproject.toml"),
            "--select",
            "TID251",
            "--output-format",
            "concise",
            str(bad),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 1, res.stdout + res.stderr
    assert res.stdout.count("TID251") == 3, res.stdout
