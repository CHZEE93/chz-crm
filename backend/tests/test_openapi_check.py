"""F-09 인수 조건 3 일부: OpenAPI 변경 검출."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from chz_crm.devtools import openapi_check as oc

pytestmark = pytest.mark.registry_baseline


def test_committed_snapshot_matches_current_app(capsys: pytest.CaptureFixture[str]) -> None:
    assert oc.main([]) == 0, capsys.readouterr().out


def test_detects_change_and_shows_diff(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    snapshot = tmp_path / "openapi.json"
    assert oc.main(["--update", "--snapshot", str(snapshot)]) == 0
    assert oc.main(["--snapshot", str(snapshot)]) == 0

    schema = json.loads(snapshot.read_text(encoding="utf-8"))
    del schema["paths"]["/api/v1/health"]
    snapshot.write_text(oc.render(schema), encoding="utf-8")
    capsys.readouterr()

    assert oc.main(["--snapshot", str(snapshot)]) == 1
    out = capsys.readouterr().out
    assert '+    "/api/v1/health": {' in out
    assert "--update" in out


def test_print_matches_committed_snapshot(capsys: pytest.CaptureFixture[str]) -> None:
    assert oc.main(["--print"]) == 0
    assert capsys.readouterr().out == oc.DEFAULT_SNAPSHOT.read_text(encoding="utf-8")


def test_missing_snapshot_fails(tmp_path: Path) -> None:
    assert oc.main(["--snapshot", str(tmp_path / "none.json")]) == 1


def test_render_is_deterministic() -> None:
    assert oc.render(oc.current_schema()) == oc.render(oc.current_schema())
