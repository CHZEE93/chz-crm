"""문서 경로(/docs·/redoc·/openapi.json) 설정 토글 — 운영 기본 꺼짐, 개발·테스트 켜짐."""

from __future__ import annotations

import os
import subprocess
import sys

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.engine import URL

from chz_crm.composition import build_hook_registry
from chz_crm.devtools import openapi_check
from chz_crm.main import AUTHENTICATED_ROUTES, DOC_ROUTES, create_app, public_routes
from chz_crm.modules.iam import public as iam
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from tests.conftest import T0, make_settings, role_credentials
from tests.rbac import endpoints
from tests.rbac.conftest import make_app

DOC_PATHS = ("/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect")


def _app(test_db_url: URL, **overrides: object) -> FastAPI:
    from chz_crm.shared.db import Database
    from chz_crm.shared.db_roles import APP_ROLE

    settings = make_settings(test_db_url, role_credentials(APP_ROLE), **overrides)
    return create_app(
        settings,
        clock=FrozenClock(T0),
        database=Database(settings),
        configure_logs=False,
        hooks=build_hook_registry(),
    )


def test_default_follows_env() -> None:
    base = {"db_host": "h", "db_name": "n", "db_user": "u", "db_password": "p"}
    assert Settings(env="dev", **base).docs_on() is True  # type: ignore[arg-type]
    assert Settings(env="test", **base).docs_on() is True  # type: ignore[arg-type]
    assert Settings(env="prod", **base).docs_on() is False  # type: ignore[arg-type]
    assert Settings(env="prod", docs_enabled=True, **base).docs_on() is True  # type: ignore[arg-type]
    assert Settings(env="dev", docs_enabled=False, **base).docs_on() is False  # type: ignore[arg-type]


def test_prod_hides_docs_and_dev_serves_them(test_db_url: URL) -> None:
    prod = _app(test_db_url, env="prod")
    dev = _app(test_db_url, env="dev")
    try:
        with TestClient(prod, base_url="https://testserver") as c:
            for path in DOC_PATHS:
                assert c.get(path).status_code == 404, path
        with TestClient(dev, base_url="https://testserver") as c:
            for path in ("/docs", "/redoc", "/openapi.json"):
                assert c.get(path).status_code == 200, path
        declared = iam.route_access(
            prod, public=public_routes(False), authenticated=AUTHENTICATED_ROUTES
        )
        prod_paths = {(d.method, d.path) for d in declared}
        assert not prod_paths & set(DOC_ROUTES)
        assert not any(getattr(r, "path", None) in DOC_PATHS for r in prod.routes)  # type: ignore[attr-defined]
    finally:
        prod.state.database.dispose()
        dev.state.database.dispose()


def test_explicit_setting_overrides_env(test_db_url: URL) -> None:
    app = _app(test_db_url, env="prod", docs_enabled=True)
    try:
        with TestClient(app, base_url="https://testserver") as c:
            assert c.get("/openapi.json").status_code == 200
    finally:
        app.state.database.dispose()


def test_openapi_snapshot_is_independent_of_docs_setting(
    test_db_url: URL, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 별도 프로세스(다른 테스트가 등록한 오류 코드의 영향 없음): 문서 꺼짐·prod 설정에서도 스냅샷 검사 통과
    env = {**os.environ, "CRM_DOCS_ENABLED": "false", "CRM_ENV": "prod"}
    done = subprocess.run(
        [sys.executable, "-m", "chz_crm.devtools.openapi_check"],
        env=env,
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stdout + done.stderr
    prod = _app(test_db_url, env="prod")
    try:
        assert (
            prod.openapi() == openapi_check.current_schema()
        )  # 문서 경로가 꺼져도 스키마는 만들어진다
    finally:
        prod.state.database.dispose()


@pytest.mark.parametrize("docs_on", [True, False])
def test_every_route_declared_and_registered_in_both_settings(
    test_db_url: URL, docs_on: bool
) -> None:
    app, database = make_app(test_db_url, FrozenClock(T0), env="dev", docs_enabled=docs_on)
    try:
        declared = iam.route_access(
            app, public=public_routes(docs_on), authenticated=AUTHENTICATED_ROUTES
        )
        got = {(d.method, d.path) for d in declared}
        registered = {e.key for e in endpoints.ENDPOINTS}
        doc_keys = set(DOC_ROUTES)
        assert got == (registered if docs_on else registered - doc_keys)
    finally:
        database.dispose()
