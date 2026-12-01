"""리뷰 체크리스트 "float 금지"의 자동 검사 (ADR-008)."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from chz_crm.devtools import float_check as fc

BACKEND = Path(__file__).resolve().parents[1]


def test_repository_business_code_is_clean() -> None:
    violations = fc.check_paths()
    assert violations == [], "\n".join(map(str, violations))


@pytest.mark.parametrize(
    "source",
    [
        "def total(x: float) -> None: ...",
        "amount = float(text)",
        "x = isinstance(v, str) and float(v)",
        "rate = 0.1",
        "big = 1e3",
        "import sqlalchemy as sa\ncol = sa.Column(sa.Float())",
        "from sqlalchemy import Double",
        "from sqlalchemy.dialects.postgresql import DOUBLE_PRECISION",
        "from sqlalchemy.orm import mapped_column\nx = mapped_column(REAL)",
        'q = "ALTER TABLE t ADD COLUMN amount double precision"',
        'q = "SELECT amount::float FROM t"',
        'q = "CREATE TABLE t (r float8)"',
    ],
)
def test_detects_float(source: str, tmp_path: Path) -> None:
    f = tmp_path / "bad.py"
    f.write_text(source + "\n", encoding="utf-8")
    assert fc.check_paths([f]), source


@pytest.mark.parametrize(
    "source",
    [
        "from decimal import Decimal\nrate = Decimal('0.1')",
        "import sqlalchemy as sa\ncol = sa.Column(sa.Numeric(18, 4))",
        'def f():\n    """float는 금지, double precision도 금지 (문서 문자열은 검사하지 않는다)."""',
        "timeout = 0.5  # float: allow  (운영 설정, 업무 값 아님)",
        "n = 10",
        "ok = isinstance(v, float)",
        "rej = isinstance(v, int | float) or issubclass(t, (bool, float))",
        'q = "SELECT realname FROM t"',
    ],
)
def test_allows_decimal_and_pragma(source: str, tmp_path: Path) -> None:
    f = tmp_path / "ok.py"
    f.write_text(source + "\n", encoding="utf-8")
    assert fc.check_paths([f]) == [], source


def test_detects_float_in_sql_file(tmp_path: Path) -> None:
    f = tmp_path / "x.sql"
    f.write_text("-- double precision 주석은 무시\nCREATE TABLE t (a real, b float4);\n")
    violations = fc.check_paths([f])
    assert [v.snippet for v in violations] == ["float4"]


def test_settings_are_excluded() -> None:
    """운영 설정의 초 단위 시간 제한(float)은 업무 값이 아니라 제외한다."""
    assert (BACKEND / "src/chz_crm/shared/config.py").resolve() in fc.EXCLUDED


def test_cli_exit_code(tmp_path: Path) -> None:
    bad = tmp_path / "bad.py"
    bad.write_text("price = 9.99\n", encoding="utf-8")
    args = [sys.executable, "-m", "chz_crm.devtools.float_check", str(bad)]
    result = subprocess.run(args, capture_output=True, text=True, check=False)
    assert result.returncode == 1
    assert "1 violation" in result.stdout
