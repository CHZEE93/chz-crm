"""F-09 인수 조건 3: 전체 검증 스크립트(scripts/check-all.sh)는 한 단계라도 실패하면 0이 아닌 코드로 끝난다.

DB가 필요 없는 정적 단계만 골라, backend 복사본에 위반을 넣어 실행한다(저장소에는 위반을 남기지 않는다).
전체 단계 실행 기록은 docs/backend/f09-boundaries-ci.md.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
STATIC_STEPS = ("import-linter", "business-time", "raw-sql", "float", "openapi")


def _copy_backend(tmp_path: Path) -> Path:
    root = tmp_path / "backend"
    ignore = shutil.ignore_patterns("__pycache__", ".venv", ".*_cache")
    for name in ("src", "migrations", "scripts", "openapi"):
        shutil.copytree(BACKEND / name, root / name, ignore=ignore)
    for name in ("pyproject.toml", ".importlinter", "alembic.ini"):
        shutil.copy(BACKEND / name, root / name)
    return root


def _run(root: Path, *steps: str) -> subprocess.CompletedProcess[str]:
    if shutil.which("bash") is None:
        pytest.skip("bash 없음")
    env = {**os.environ, "PYTHONPATH": str(root / "src")}
    return subprocess.run(
        ["bash", "scripts/check-all.sh", *steps],
        cwd=root,
        env=env,
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )


def test_all_static_steps_pass_on_clean_copy(tmp_path: Path) -> None:
    result = _run(_copy_backend(tmp_path), *STATIC_STEPS)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "결과: 통과" in result.stdout


def test_one_failing_step_fails_the_run_and_others_still_run(tmp_path: Path) -> None:
    root = _copy_backend(tmp_path)
    bad = root / "src/chz_crm/modules/sales/domain/bad.py"
    bad.write_text("import chz_crm.modules.customer.domain\n", encoding="utf-8")

    result = _run(root, *STATIC_STEPS)

    assert result.returncode == 1, result.stdout + result.stderr
    summary = result.stdout.split("요약", 1)[1]
    assert "FAIL  import-linter" in summary
    for step in ("business-time", "raw-sql", "float", "openapi"):
        assert f"PASS  {step}" in summary, summary
    assert "결과: 실패" in summary


def test_multiple_failures_are_all_reported(tmp_path: Path) -> None:
    root = _copy_backend(tmp_path)
    bad = root / "src/chz_crm/modules/quotation/domain/bad.py"
    bad.write_text(
        'from sqlalchemy import text\nPRICE = 9.99\nQ = text("UPDATE q SET at = now()")\n',
        encoding="utf-8",
    )
    result = _run(root, *STATIC_STEPS)
    assert result.returncode == 1
    summary = result.stdout.split("요약", 1)[1]
    assert "FAIL  float" in summary
    assert "FAIL  business-time" in summary
    assert "PASS  import-linter" in summary


def test_unknown_step_is_usage_error(tmp_path: Path) -> None:
    result = _run(_copy_backend(tmp_path), "nope")
    assert result.returncode == 2
    assert "알 수 없는 단계" in result.stderr
