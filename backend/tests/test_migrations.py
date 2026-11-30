"""인수 조건 6: 빈 DB에 마이그레이션 전체 적용 + 모델과 스키마 일치 검사."""

from __future__ import annotations

import os
import subprocess
import sys

from sqlalchemy import create_engine, text
from sqlalchemy.pool import NullPool

from chz_crm.devtools import migrations_check as mc


def test_full_check_passes_on_fresh_database() -> None:
    assert mc.run_check() == []


def test_forward_only_and_single_head() -> None:
    assert mc.forward_only_problems() == []


def test_schema_diff_detects_drift() -> None:
    """검사가 실제로 차이를 잡는지: 모델에 없는 테이블을 만들면 diff가 생긴다."""
    with mc.temporary_database(prefix="crm_drift") as url:
        mc.upgrade_head(url)
        assert mc.schema_diff(url) == []
        engine = create_engine(url, poolclass=NullPool)
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE drift_probe (id int PRIMARY KEY)"))
        engine.dispose()
        diff = mc.schema_diff(url)
    assert any(d[0] == "remove_table" and d[1].name == "drift_probe" for d in diff), diff


def test_cli_entrypoint() -> None:
    res = subprocess.run(
        [sys.executable, "-m", "chz_crm.devtools.migrations_check"],
        capture_output=True,
        text=True,
        check=False,
        env=os.environ.copy(),
        timeout=120,
    )
    assert res.returncode == 0, res.stdout + res.stderr
    assert "0 problem(s)" in res.stdout
