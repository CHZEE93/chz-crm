"""P3-0b: 로그인 429 코드 분리(ACCOUNT_LOCKED·RATE_LIMITED), 역할별 개발 시드 사용자, 관리자 비밀번호 재설정."""

from __future__ import annotations

import logging
import re
from os import environ
from typing import Any

import pytest
from sqlalchemy import Engine, text

from chz_crm import provisioning, reset_password
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.application import seed_dev_users as seed_module
from chz_crm.modules.iam.public import mask_email
from chz_crm.provisioning import prepare_company
from chz_crm.shared.error_codes import PROBLEM_CODES
from chz_crm.shared.model import new_id
from tests.conftest import T0, create_companies
from tests.f04.conftest import (
    LOGIN,
    ME,
    PASSWORD,
    Account,
    AuthApp,
    AuthAppFactory,
    create_account,
    login,
    sessions_of,
    throttle_row,
)

THROTTLE_KEY = "test-only-login-throttle-key-0123456789abcdef"

# ---------------------------------------------------------------- 1. 429 코드 분리


def test_account_lock_and_ip_limit_use_different_codes(
    make_auth_app: AuthAppFactory, account: Account
) -> None:
    app = make_auth_app()
    for i in range(20):
        assert login(app.client, account, f"bad-{i}").status_code == 401
    locked = login(app.client, account)  # 맞는 비밀번호도 잠금
    assert locked.status_code == 429 and locked.json()["code"] == "ACCOUNT_LOCKED"
    assert locked.headers["retry-after"] == "60" and locked.json()["nextAction"] == "RETRY_LATER"

    limited = make_auth_app(login_ip_max_attempts=1, auth_client_ip_header="X-Test-Client-Ip")
    ip = {"X-Test-Client-Ip": "203.0.113.9"}
    first = limited.client.post(LOGIN, json={"email": "x@f04.test", "password": "x"}, headers=ip)
    assert first.status_code == 401
    over = limited.client.post(
        LOGIN, json={"email": account.email, "password": PASSWORD}, headers=ip
    )
    assert over.status_code == 429 and over.json()["code"] == "RATE_LIMITED"
    assert int(over.headers["retry-after"]) >= 1 and over.json()["nextAction"] == "RETRY_LATER"
    assert over.json()["code"] != locked.json()["code"]


def test_account_locked_is_registered() -> None:
    assert {"ACCOUNT_LOCKED", "RATE_LIMITED"} <= PROBLEM_CODES


# ---------------------------------------------------------------- 환경 변수·헬퍼


def _env(monkeypatch: pytest.MonkeyPatch, test_db_url: Any, **extra: str) -> None:
    for key in list(environ):
        if key.startswith(("CRM_SEED_", "CRM_RESET_")):
            monkeypatch.delenv(key)
    monkeypatch.setenv("CRM_DB_HOST", str(test_db_url.host))
    monkeypatch.setenv("CRM_DB_PORT", str(test_db_url.port))
    monkeypatch.setenv("CRM_DB_NAME", str(test_db_url.database))
    monkeypatch.setenv("CRM_DB_USER", environ["CRM_TEST_DB_ADMIN_USER"])
    monkeypatch.setenv("CRM_DB_PASSWORD", environ["CRM_TEST_DB_ADMIN_PASSWORD"])
    monkeypatch.setenv("CRM_DB_MIGRATION_USER", environ["CRM_TEST_DB_ADMIN_USER"])
    monkeypatch.setenv("CRM_DB_MIGRATION_PASSWORD", environ["CRM_TEST_DB_ADMIN_PASSWORD"])
    monkeypatch.setenv("CRM_LOGIN_THROTTLE_KEY", THROTTLE_KEY)
    for k, v in extra.items():
        monkeypatch.setenv(k, v)


def _count_users(admin_engine: Engine, emails: list[str]) -> int:
    with admin_engine.connect() as conn:
        return int(
            conn.execute(
                text("SELECT count(*) FROM app_user WHERE email = ANY(:e)"), {"e": emails}
            ).scalar_one()
        )


def _seed_settings(company_id: Any, password: str, tag: str) -> seed_module.DevUserSettings:
    return seed_module.DevUserSettings(
        dev_password=password,  # type: ignore[arg-type]
        company_id=company_id,
        sales_rep_email=f"rep-{tag}@f04.test",
        sales_manager_email=f"mgr-{tag}@f04.test",
        integration_operator_email=f"ops-{tag}@f04.test",
    )


def _hashes(admin_engine: Engine, emails: list[str]) -> list[Any]:
    with admin_engine.connect() as conn:
        return list(
            conn.execute(
                text(
                    "SELECT email, password_hash FROM app_user WHERE email = ANY(:e) ORDER BY email"
                ),
                {"e": emails},
            ).all()
        )


# ---------------------------------------------------------------- 2. 역할별 시드 사용자


def test_dev_users_log_in_with_their_role_and_permissions(
    auth: AuthApp, admin_engine: Engine, owner_engine: Engine
) -> None:
    (company,) = create_companies(owner_engine, "P30b 시드 가상기업")
    password = new_id().hex
    seed = _seed_settings(company, password, new_id().hex[-10:])
    with admin_engine.begin() as conn:
        created = seed_module.seed_dev_users(
            conn, seed, env="dev", now=T0, prepare_company=prepare_company
        )
    assert len(created) == 3
    expected = {
        iam.RoleCode.SALES_REP: seed.sales_rep_email,
        iam.RoleCode.SALES_MANAGER: seed.sales_manager_email,
        iam.RoleCode.INTEGRATION_OPERATOR: seed.integration_operator_email,
    }
    for role, email in expected.items():
        client = auth.new_client()
        res = client.post(LOGIN, json={"email": email, "password": password})
        assert res.status_code == 200, (role, res.text)
        body = client.get(ME).json()
        assert body["roles"] == [role.value]
        assert body["company"]["id"] == str(company)
        assert {p["permission"] for p in body["permissions"]} == {
            g.permission for g in iam.ROLE_GRANTS[role]
        }


def test_dev_users_are_idempotent_and_keep_existing_password(
    admin_engine: Engine, owner_engine: Engine
) -> None:
    (company,) = create_companies(owner_engine, "P30b 재실행 가상기업")
    tag = new_id().hex[-10:]
    seed = _seed_settings(company, "first-password-123", tag)
    emails = [u.email for u in seed_module.dev_users(seed)]
    with admin_engine.begin() as conn:
        assert (
            len(
                seed_module.seed_dev_users(
                    conn, seed, env="dev", now=T0, prepare_company=prepare_company
                )
            )
            == 3
        )
    before = _hashes(admin_engine, emails)
    again = _seed_settings(company, "second-password-456", tag)
    with admin_engine.begin() as conn:
        assert (
            seed_module.seed_dev_users(
                conn, again, env="dev", now=T0, prepare_company=prepare_company
            )
            == []
        )
    assert _count_users(admin_engine, emails) == 3
    assert _hashes(admin_engine, emails) == before
    with admin_engine.connect() as conn:
        roles = conn.execute(
            text(
                "SELECT count(*) FROM membership_role mr JOIN company_membership cm "
                "ON cm.id = mr.membership_id JOIN app_user u ON u.id = cm.user_id "
                "WHERE u.email = ANY(:e)"
            ),
            {"e": emails},
        ).scalar_one()
    assert roles == 3


def test_dev_users_are_not_created_in_prod(
    admin_engine: Engine,
    owner_engine: Engine,
    test_db_url: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    (company,) = create_companies(owner_engine, "P30b 운영 가상기업")
    seed = _seed_settings(company, "prod-must-not-seed-1", new_id().hex[-10:])
    emails = [u.email for u in seed_module.dev_users(seed)]
    with pytest.raises(seed_module.DevSeedRefused), admin_engine.begin() as conn:
        seed_module.seed_dev_users(conn, seed, env="prod", now=T0, prepare_company=prepare_company)
    assert _count_users(admin_engine, emails) == 0

    # 명령 진입점도 CRM_ENV=prod면 거부하고 종료 코드 2
    _env(
        monkeypatch,
        test_db_url,
        CRM_ENV="prod",
        CRM_SEED_DEV_PASSWORD="prod-must-not-seed-1",
        CRM_SEED_COMPANY_ID=str(company),
        CRM_SEED_SALES_REP_EMAIL=emails[0],
        CRM_SEED_SALES_MANAGER_EMAIL=emails[1],
        CRM_SEED_INTEGRATION_OPERATOR_EMAIL=emails[2],
    )
    assert seed_module.main() == 2
    assert provisioning.main(["dev-users"]) == 2
    assert _count_users(admin_engine, emails) == 0


# ---------------------------------------------------------------- 3. 관리자 비밀번호 재설정


def test_reset_password_replaces_password_revokes_sessions_and_unlocks(
    auth: AuthApp,
    owner_engine: Engine,
    admin_engine: Engine,
    test_db_url: Any,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    capsys: pytest.CaptureFixture[str],
) -> None:
    account = create_account(owner_engine)
    old_client = auth.new_client()
    assert login(old_client, account).status_code == 200
    assert old_client.get(ME).status_code == 200
    for i in range(19):  # 20번째 실패에서 잠긴다 — 19번 실패 뒤 한 번 더
        login(auth.new_client(), account, f"bad-{i}")
    login(auth.new_client(), account, "bad-19")
    assert throttle_row(admin_engine, account.email)["locked_until"] is not None

    new_password = f"new-{new_id().hex}"
    _env(monkeypatch, test_db_url, CRM_RESET_PASSWORD=new_password)
    with caplog.at_level(logging.DEBUG):
        code = reset_password.main(["--email", account.email.upper()], auth.clock)
    assert code == 0

    out = capsys.readouterr()
    assert new_password not in caplog.text + out.out + out.err
    assert old_client.get(ME).status_code == 401  # 옛 세션 무효
    sessions = sessions_of(admin_engine, account.user_id)
    assert all(s["revoked_at"] is not None for s in sessions)
    assert {s["revoked_reason"] for s in sessions} == {"PASSWORD_RESET"}
    assert throttle_row(admin_engine, account.email)["failed_count"] == 0  # 잠금 해제
    assert login(auth.new_client(), account, PASSWORD).status_code == 401  # 옛 비밀번호 거부
    fresh = auth.new_client()
    ok = fresh.post(LOGIN, json={"email": account.email, "password": new_password})
    assert ok.status_code == 200 and fresh.get(ME).status_code == 200

    with admin_engine.connect() as conn:
        events = conn.execute(
            text(
                "SELECT outcome, reason, actor_user_id, trace_id, detail, detail::text AS detail_text "
                "FROM security_event WHERE user_id = :u AND event_type = 'PASSWORD_RESET'"
            ),
            {"u": account.user_id},
        ).all()
    assert len(events) == 1
    event = events[0]
    assert (event.outcome, event.reason) == ("SUCCEEDED", "MANUAL")
    assert event.actor_user_id is not None and event.actor_user_id != account.user_id
    assert new_password not in str(tuple(event))
    assert event.detail["actorType"] == "CLI"
    assert event.detail["osUser"] and event.detail["host"]
    assert re.fullmatch(r"[0-9a-f]{32}", event.trace_id)
    first_trace = event.trace_id

    # 실행마다 새 trace_id
    assert reset_password.main(["--email", account.email], auth.clock) == 0
    traces = {e.trace_id for e in _events(admin_engine, "PASSWORD_RESET", account.user_id)}
    assert len(traces) == 2 and first_trace in traces


def test_reset_password_unknown_user_changes_nothing(
    auth: AuthApp,
    owner_engine: Engine,
    admin_engine: Engine,
    test_db_url: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    account = create_account(owner_engine)
    _env(monkeypatch, test_db_url, CRM_RESET_PASSWORD="whatever-password-1")
    missing = f"nobody-{new_id()}@f04.test"
    assert reset_password.main(["--email", missing], auth.clock) == 1
    with admin_engine.connect() as conn:  # 실패 시도도 남는다(원문 이메일 없이 마스킹·HMAC)
        failed = conn.execute(
            text(
                "SELECT outcome, reason, user_id, email_masked, email_hmac, trace_id, detail "
                "FROM security_event WHERE event_type = 'PASSWORD_RESET_FAILED' AND email_masked = :m"
            ),
            {"m": mask_email(missing)},
        ).one()
    assert (failed.outcome, failed.reason, failed.user_id) == ("FAILED", "UNKNOWN_ACCOUNT", None)
    assert failed.email_hmac and missing not in str(tuple(failed))
    assert failed.detail["actorType"] == "CLI" and failed.trace_id
    assert login(auth.new_client(), account).status_code == 200  # 기존 계정 그대로


def test_reset_password_refuses_system_user_and_bad_password(
    auth: AuthApp,
    owner_engine: Engine,
    admin_engine: Engine,
    test_db_url: Any,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    system = create_account(owner_engine, is_system=True, password=None)
    _env(monkeypatch, test_db_url, CRM_RESET_PASSWORD="long-enough-password")
    assert reset_password.main(["--email", system.email], auth.clock) == 1
    (event,) = _events(admin_engine, "PASSWORD_RESET_FAILED", system.user_id)
    assert (event.outcome, event.reason) == ("FAILED", "SYSTEM_USER")
    assert event.detail["actorType"] == "CLI" and event.trace_id
    _env(monkeypatch, test_db_url, CRM_RESET_PASSWORD="short")
    assert reset_password.main(["--email", system.email], auth.clock) == 2
    monkeypatch.delenv("CRM_RESET_PASSWORD")
    assert reset_password.main(["--email", system.email], auth.clock) == 2


def _events(admin_engine: Engine, event_type: str, user_id: Any) -> list[Any]:
    with admin_engine.connect() as conn:
        return list(
            conn.execute(
                text(
                    "SELECT outcome, reason, trace_id, detail FROM security_event "
                    "WHERE user_id = :u AND event_type = :t ORDER BY occurred_at, id"
                ),
                {"u": user_id, "t": event_type},
            ).all()
        )


def _display_names(admin_engine: Engine, emails: list[str]) -> dict[str, str]:
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text("SELECT email, display_name FROM app_user WHERE email = ANY(:e)"), {"e": emails}
        ).all()
    return {r[0]: r[1] for r in rows}


def test_dev_user_display_names_distinguish_role_and_account(
    admin_engine: Engine, owner_engine: Engine
) -> None:
    """표시명 = `<역할>(개발용 · <이메일 로컬부>)` — 역할끼리, 같은 역할의 다른 계정끼리도 겹치지 않는다
    (대시보드 담당자별 실적). 이미 있는 사용자는 다시 시드해도 표시명을 바꾸지 않는다(기존 행 덮어쓰기 없음)."""
    (company,) = create_companies(owner_engine, "P30b 표시명 가상기업")
    first = _seed_settings(company, "first-password-123", new_id().hex[-10:])
    second = _seed_settings(company, "first-password-123", new_id().hex[-10:])
    for seed in (first, second):
        with admin_engine.begin() as conn:
            seed_module.seed_dev_users(
                conn, seed, env="dev", now=T0, prepare_company=prepare_company
            )
    emails = [u.email for s in (first, second) for u in seed_module.dev_users(s)]
    names = _display_names(admin_engine, emails)
    assert len(set(names.values())) == 6
    assert (
        names[first.sales_rep_email]
        == f"영업 담당자(개발용 · {first.sales_rep_email.split('@')[0]})"
    )
    assert names[first.sales_rep_email] != names[second.sales_rep_email]

    # 기존 행: 표시명이 이전 규칙 값이어도 다시 시드해 덮어쓰지 않는다(현재 동작 확인)
    with admin_engine.begin() as conn:
        conn.execute(
            text("UPDATE app_user SET display_name = '영업 담당자(개발용)' WHERE email = :e"),
            {"e": first.sales_rep_email},
        )
        assert (
            seed_module.seed_dev_users(
                conn, first, env="dev", now=T0, prepare_company=prepare_company
            )
            == []
        )
    assert _display_names(admin_engine, [first.sales_rep_email]) == {
        first.sales_rep_email: "영업 담당자(개발용)"
    }


def test_default_dev_user_display_names() -> None:
    seed = seed_module.DevUserSettings(dev_password="x" * 12)  # type: ignore[arg-type]
    assert [u.display_name for u in seed_module.dev_users(seed)] == [
        "영업 담당자(개발용 · sales-rep)",
        "영업 관리자(개발용 · sales-manager)",
        "연동 운영자(개발용 · integration-operator)",
    ]
