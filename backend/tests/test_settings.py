"""인수 조건 7: 설정은 환경 변수로만 받고 저장소에는 예시 파일만 있다."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from pydantic import ValidationError

from chz_crm.shared.config import Settings

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND = REPO_ROOT / "backend"

ENV = {
    "CRM_DB_HOST": "db.example.invalid",
    "CRM_DB_NAME": "crm",
    "CRM_DB_USER": "crm_app",
    "CRM_DB_PASSWORD": "placeholder",
}


@pytest.fixture
def clean_env(monkeypatch: pytest.MonkeyPatch) -> pytest.MonkeyPatch:
    import os

    for key in list(os.environ):
        if key.startswith("CRM_") and not key.startswith("CRM_TEST_"):
            monkeypatch.delenv(key)
    return monkeypatch


def test_reads_from_environment(clean_env: pytest.MonkeyPatch) -> None:
    for k, v in ENV.items():
        clean_env.setenv(k, v)
    clean_env.setenv("CRM_DB_AUX_POOL_SIZE", "4")
    s = Settings()  # type: ignore[call-arg]
    assert s.db_host == "db.example.invalid" and s.db_user == "crm_app"
    assert s.db_aux_pool_size == 4
    assert s.database_url().username == "crm_app"
    assert s.migration_database_url().username == "crm_app"  # 미지정 시 런타임 역할
    assert "placeholder" not in repr(s)  # 비밀값은 repr에 안 나온다


def test_missing_required_env_fails(clean_env: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValidationError):
        Settings()  # type: ignore[call-arg]


def test_dotenv_file_is_not_read(clean_env: pytest.MonkeyPatch, tmp_path: Path) -> None:
    (tmp_path / ".env").write_text("".join(f"{k}={v}\n" for k, v in ENV.items()))
    clean_env.chdir(tmp_path)
    with pytest.raises(ValidationError):
        Settings()  # type: ignore[call-arg]


def test_aux_pool_is_small(clean_env: pytest.MonkeyPatch) -> None:
    for k, v in ENV.items():
        clean_env.setenv(k, v)
    clean_env.setenv("CRM_DB_AUX_POOL_SIZE", "20")
    with pytest.raises(ValidationError):
        Settings()  # type: ignore[call-arg]


def test_repository_has_only_example_env() -> None:
    if not (REPO_ROOT / "compose.yaml").exists():
        if os.environ.get("CRM_REQUIRE_REPO_FILES") == "1":
            pytest.fail(f"CI 에서는 저장소 루트 파일이 있어야 한다(건너뛰지 않는다): {REPO_ROOT}")
        pytest.skip("저장소 루트가 없는 로컬 단독 실행")
    assert (REPO_ROOT / ".env.example").is_file()
    gitignore = (REPO_ROOT / ".gitignore").read_text()
    assert ".env" in gitignore.splitlines()


def test_no_hardcoded_db_password_in_source() -> None:
    import re

    literal = re.compile(r"""password\s*[:=]\s*(?:SecretStr\()?["'][^"']+["']""", re.IGNORECASE)
    for path in [*(BACKEND / "src").rglob("*.py"), *(BACKEND / "migrations").rglob("*.py")]:
        text = path.read_text(encoding="utf-8")
        assert "change-me" not in text, path
        assert not literal.search(text), path
