"""F-04 인수 조건 1~9 (backend-risk-review §10.3). 실제 PostgreSQL, API는 crm_app 런타임 역할.

시각 경계(유휴 30분·절대 12시간·잠금 1분)는 FrozenClock 이동으로 검증한다.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

import pytest
from sqlalchemy import Engine, text

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam.public import (
    AUTHORIZATION_PROVIDER,
    COMPANY_REFERENCE_PROVIDER,
    AuthorizationSummary,
    PermissionGrant,
    RevokeReason,
    SecurityEventReason,
    SecurityEventType,
    StageSummary,
    deactivate_membership,
    revoke_membership_sessions,
    unlock_account,
)
from tests.f04.conftest import (
    LOGIN,
    LOGOUT,
    ME,
    PASSWORD,
    Account,
    AuthApp,
    AuthAppFactory,
    create_account,
    login,
    sessions_of,
    throttle_row,
    user_row,
)

E = SecurityEventType


def _problem(res: Any) -> dict[str, Any]:
    body = dict(res.json())
    body.pop("traceId")
    return body


def _cookie_header(res: Any) -> str:
    headers = [v for k, v in res.headers.multi_items() if k.lower() == "set-cookie"]
    assert len(headers) == 1, headers
    return str(headers[0])


# ---------------------------------------------------------------- 1. 쿠키 속성, Argon2id, 비밀값 비노출


def test_c1_cookie_attributes_and_argon2id(
    auth: AuthApp, account: Account, admin_engine: Engine, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    res = login(auth.client, account)
    assert res.status_code == 200, res.text
    cookie = _cookie_header(res)
    parts = [p.strip().lower() for p in cookie.split(";")]
    assert parts[0].startswith("crm_session=") and len(parts[0]) > len("crm_session=") + 30
    assert {"httponly", "secure", "samesite=lax", "path=/"} <= set(parts)
    assert f"max-age={12 * 3600}" in parts

    body = res.json()
    assert body["user"]["email"] == account.email and body["csrfToken"]
    row = user_row(admin_engine, account.user_id)
    assert str(row["password_hash"]).startswith("$argon2id$")
    # 비밀번호·해시·세션 토큰은 응답·로그에 나오지 않는다
    token = parts[0].split("=", 1)[1]
    login(auth.client, account, "wrong-password-xyz")
    for secret in (PASSWORD, "wrong-password-xyz", str(row["password_hash"]), token):
        assert secret not in res.text
        assert secret not in caplog.text
    # DB에는 토큰·CSRF 해시만
    (stored,) = sessions_of(admin_engine, account.user_id)
    assert stored["token_hash"] != token and len(stored["token_hash"]) == 64
    assert stored["csrf_token_hash"] != body["csrfToken"]


def test_c1_password_is_not_in_openapi_examples(auth: AuthApp) -> None:
    schema = auth.client.get("/openapi.json").json()
    login_in = schema["components"]["schemas"]["LoginIn"]
    assert login_in["properties"]["password"]["format"] == "password"
    assert login_in["additionalProperties"] is False


# ---------------------------------------------------------------- 2·7. 유휴 30분, 절대 12시간


def test_c2_idle_timeout_30_minutes(auth: AuthApp, account: Account) -> None:
    assert login(auth.client, account).status_code == 200
    auth.clock.advance(timedelta(minutes=29, seconds=59))
    assert auth.client.get(ME).status_code == 200  # 활동 → 유휴 만료가 지금 + 30분으로
    auth.clock.advance(timedelta(minutes=29, seconds=59))
    assert auth.client.get(ME).status_code == 200
    auth.clock.advance(timedelta(minutes=30))  # 마지막 활동 + 30분 = 만료(경계 포함)
    res = auth.client.get(ME)
    assert res.status_code == 401 and res.json()["code"] == "SESSION_EXPIRED"
    assert res.json()["nextAction"] == "LOGIN"
    assert "crm_session=;" in res.headers["set-cookie"]  # 쿠키 삭제


def test_c7_absolute_timeout_12_hours_regardless_of_activity(
    auth: AuthApp, account: Account
) -> None:
    assert login(auth.client, account).status_code == 200
    for _ in range(35):  # 20분마다 활동: 11시간 40분
        auth.clock.advance(timedelta(minutes=20))
        assert auth.client.get(ME).status_code == 200
    auth.clock.advance(timedelta(minutes=19, seconds=59))  # 11:59:59
    assert auth.client.get(ME).status_code == 200
    auth.clock.advance(timedelta(seconds=1))  # 발급 + 12시간 (유휴는 아직)
    res = auth.client.get(ME)
    assert res.status_code == 401 and res.json()["code"] == "SESSION_EXPIRED"


def test_timeouts_are_settings(make_auth_app: AuthAppFactory, account: Account) -> None:
    app = make_auth_app(session_idle_timeout_minutes=5, session_absolute_timeout_hours=1)
    assert login(app.client, account).status_code == 200
    app.clock.advance(timedelta(minutes=5))
    assert app.client.get(ME).json()["code"] == "SESSION_EXPIRED"


# ---------------------------------------------------------------- 3. 로그아웃·membership 비활성화·역할 변경


def test_c3_logout_rejects_existing_session(auth: AuthApp, account: Account) -> None:
    res = login(auth.client, account)
    old_cookie = auth.client.cookies.get("crm_session")
    out = auth.client.post(LOGOUT, headers={"X-CSRF-Token": res.json()["csrfToken"]})
    assert out.status_code == 204
    assert "crm_session=;" in out.headers["set-cookie"]
    other = auth.new_client()
    other.cookies.set("crm_session", str(old_cookie))
    res = other.get(ME)
    assert res.status_code == 401 and res.json()["code"] == "UNAUTHENTICATED"
    assert E.LOGOUT in auth.recorder.types()


def test_c3_membership_deactivation_revokes_immediately(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    assert login(auth.client, account).status_code == 200
    now = auth.clock.now()
    changed = auth.database.unit_of_work(now=now, tenant=None).run(
        lambda s: deactivate_membership(
            s, company_id=account.company_id, user_id=account.user_id, now=now
        )
    )
    assert changed is True
    (row,) = sessions_of(admin_engine, account.user_id)
    assert row["revoked_reason"] == "MEMBERSHIP_DEACTIVATED"
    res = auth.client.get(ME)
    assert res.status_code == 401 and res.json()["code"] == "UNAUTHENTICATED"
    # 다시 로그인도 못 한다 (인수 조건 5)
    assert login(auth.client, account).status_code == 401


def test_c3_membership_inactive_without_revocation_is_still_rejected(
    auth: AuthApp, account: Account, owner_engine: Engine, admin_engine: Engine
) -> None:
    """세션 무효화 함수를 거치지 않고 membership·사용자가 비활성이 돼도 요청마다 다시 확인해 거부한다."""
    assert login(auth.client, account).status_code == 200
    with owner_engine.begin() as conn:
        conn.execute(
            text("UPDATE app_user SET status = 'INACTIVE' WHERE id = :u"), {"u": account.user_id}
        )
    assert auth.client.get(ME).status_code == 401
    (row,) = sessions_of(admin_engine, account.user_id)
    assert row["revoked_reason"] == "USER_DEACTIVATED"


def test_c3_role_change_hook_revokes_sessions(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    """역할 변경(F-05)이 부를 함수: 그 membership의 모든 세션을 즉시 무효화."""
    first = auth.new_client()
    assert login(auth.client, account).status_code == 200
    assert login(first, account).status_code == 200
    now = auth.clock.now()
    revoked = auth.database.unit_of_work(now=now, tenant=None).run(
        lambda s: revoke_membership_sessions(
            s,
            company_id=account.company_id,
            user_id=account.user_id,
            now=now,
            reason=RevokeReason.ROLES_CHANGED,
        )
    )
    assert revoked == 2
    assert auth.client.get(ME).status_code == 401
    assert first.get(ME).status_code == 401
    assert {r["revoked_reason"] for r in sessions_of(admin_engine, account.user_id)} == {
        "ROLES_CHANGED"
    }
    assert login(auth.client, account).status_code == 200  # membership은 그대로 → 새 로그인 가능


# ---------------------------------------------------------------- 4. CSRF


def test_c4_state_change_requires_csrf_token(auth: AuthApp, account: Account) -> None:
    csrf = login(auth.client, account).json()["csrfToken"]
    missing = auth.client.post(LOGOUT)
    assert missing.status_code == 403 and missing.json()["code"] == "CSRF_FAILED"
    bad = csrf[:-1] + ("1" if csrf[-1] == "0" else "0")  # 항상 원래 토큰과 다르다
    wrong = auth.client.post(LOGOUT, headers={"X-CSRF-Token": bad})
    assert wrong.status_code == 403 and wrong.json()["code"] == "CSRF_FAILED"
    assert auth.client.get(ME).status_code == 200  # 거부된 요청은 아무것도 바꾸지 않았다
    # 다른 세션의 CSRF 토큰도 거부
    other_csrf = login(auth.new_client(), account).json()["csrfToken"]
    cross = auth.client.post(LOGOUT, headers={"X-CSRF-Token": other_csrf})
    assert cross.status_code == 403
    # /auth/me가 주는 토큰 = 로그인 응답 토큰
    assert auth.client.get(ME).json()["csrfToken"] == csrf
    assert auth.client.post(LOGOUT, headers={"X-CSRF-Token": csrf}).status_code == 204


def test_c4_unauthenticated_mutation_is_401_before_csrf(auth: AuthApp) -> None:
    res = auth.client.post(LOGOUT)
    assert res.status_code == 401 and res.json()["code"] == "UNAUTHENTICATED"


# ---------------------------------------------------------------- 5. 같은 응답, 비활성 로그인 불가


def test_c5_unknown_account_and_wrong_password_look_the_same(
    auth: AuthApp, account: Account, owner_engine: Engine
) -> None:
    (company,) = [account.company_id]
    unknown = auth.client.post(LOGIN, json={"email": "nobody@f04.test", "password": PASSWORD})
    wrong = login(auth.client, account, "not-the-password")
    inactive_user = login(
        auth.client, create_account(owner_engine, company_id=company, user_status="INACTIVE")
    )
    inactive_membership = login(
        auth.client,
        create_account(owner_engine, company_id=company, membership_status="INACTIVE"),
    )
    system_user = login(
        auth.client, create_account(owner_engine, company_id=company, is_system=True)
    )
    no_default = login(auth.client, create_account(owner_engine, is_default=False))
    responses = [unknown, wrong, inactive_user, inactive_membership, system_user, no_default]
    assert {r.status_code for r in responses} == {401}
    bodies = [_problem(r) for r in responses]
    assert all(b == bodies[0] for b in bodies), bodies
    assert bodies[0]["code"] == "UNAUTHENTICATED"
    assert all("set-cookie" not in r.headers for r in responses)
    reasons = [e.reason for e in auth.recorder.events if e.event_type is E.LOGIN_FAILED]
    assert reasons == [
        SecurityEventReason.UNKNOWN_ACCOUNT,
        SecurityEventReason.WRONG_PASSWORD,
        SecurityEventReason.USER_INACTIVE,
        SecurityEventReason.NO_ACTIVE_MEMBERSHIP,
        SecurityEventReason.SYSTEM_USER,
        SecurityEventReason.NO_ACTIVE_MEMBERSHIP,
    ]


def test_c5_inactive_company_cannot_log_in(
    auth: AuthApp, account: Account, owner_engine: Engine
) -> None:
    with owner_engine.begin() as conn:
        conn.execute(
            text("SELECT set_config('app.company_id', :c, true)"), {"c": str(account.company_id)}
        )
        conn.execute(
            text("UPDATE company SET status = 'INACTIVE' WHERE id = :c"), {"c": account.company_id}
        )
    res = login(auth.client, account)
    assert res.status_code == 401 and res.json()["code"] == "UNAUTHENTICATED"


def test_c5_email_is_normalized(auth: AuthApp, account: Account) -> None:
    res = auth.client.post(
        LOGIN, json={"email": f"  {account.email.upper()} ", "password": PASSWORD}
    )
    assert res.status_code == 200


def test_login_uses_default_membership_company(
    auth: AuthApp, account: Account, owner_engine: Engine
) -> None:
    """기본 membership의 기업이 세션의 현재 기업. 다른(기본 아닌) 기업 소속은 영향이 없다."""
    from tests.conftest import create_companies

    (other,) = create_companies(owner_engine, "F04 두 번째 기업")
    with owner_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO company_membership (id, company_id, user_id, status, is_default, "
                "created_at, updated_at) VALUES (gen_random_uuid(), :c, :u, 'ACTIVE', false, "
                "'2026-11-30T00:00Z', '2026-11-30T00:00Z')"
            ),
            {"c": other, "u": account.user_id},
        )
    body = login(auth.client, account).json()
    assert body["company"]["id"] == str(account.company_id)
    assert auth.client.get(ME).json()["company"]["id"] == str(account.company_id)


# ---------------------------------------------------------------- 6. 잠금 20회·1분, 성공 시 초기화, IP 429


def test_c6_twenty_failures_lock_for_one_minute(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    for i in range(19):
        assert login(auth.client, account, f"bad-{i}").status_code == 401
    assert throttle_row(admin_engine, account.email)["failed_count"] == 19
    last = login(auth.client, account, "bad-19")  # 20번째 실패 → 잠금
    assert last.status_code == 401
    assert throttle_row(admin_engine, account.email)["locked_until"] is not None
    assert E.ACCOUNT_LOCKED in auth.recorder.types()

    locked = login(auth.client, account)  # 맞는 비밀번호도 거부
    assert locked.status_code == 429 and locked.json()["code"] == "ACCOUNT_LOCKED"
    assert locked.headers["retry-after"] == "60"
    assert "set-cookie" not in locked.headers
    auth.clock.advance(timedelta(seconds=59))
    assert login(auth.client, account).status_code == 429
    assert throttle_row(admin_engine, account.email)["failed_count"] == 20  # 잠금 중엔 늘지 않음

    auth.clock.advance(timedelta(seconds=1))  # 1분 경과 → 해제
    ok = login(auth.client, account)
    assert ok.status_code == 200
    row = throttle_row(admin_engine, account.email)
    assert row["failed_count"] == 0 and row["locked_until"] is None
    types = auth.recorder.types()
    assert types.index(E.ACCOUNT_UNLOCKED) < types.index(E.LOGIN_SUCCEEDED)
    unlocked = next(e for e in auth.recorder.events if e.event_type is E.ACCOUNT_UNLOCKED)
    assert unlocked.reason is SecurityEventReason.LOCK_EXPIRED


def test_c6_lock_expiry_without_success_restarts_count(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    for i in range(20):
        login(auth.client, account, f"bad-{i}")
    auth.clock.advance(timedelta(minutes=1))
    assert login(auth.client, account, "bad-again").status_code == 401  # 해제 뒤 첫 실패 = 1회
    row = throttle_row(admin_engine, account.email)
    assert row["failed_count"] == 1 and row["locked_until"] is None


def test_c6_success_resets_failure_count(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    for i in range(19):
        login(auth.client, account, f"bad-{i}")
    assert login(auth.client, account).status_code == 200
    assert throttle_row(admin_engine, account.email)["failed_count"] == 0
    for i in range(19):
        assert login(auth.client, account, f"bad2-{i}").status_code == 401
    assert login(auth.client, account).status_code == 200  # 연속 19회라 잠기지 않았다


def test_c6_lockout_numbers_are_settings(make_auth_app: AuthAppFactory, account: Account) -> None:
    app = make_auth_app(login_max_failures=3, login_lock_seconds=10)
    for i in range(3):
        login(app.client, account, f"bad-{i}")
    res = login(app.client, account)
    assert res.status_code == 429 and res.headers["retry-after"] == "10"
    app.clock.advance(timedelta(seconds=10))
    assert login(app.client, account).status_code == 200


def test_c6_failure_records_survive_failed_requests(
    auth: AuthApp, account: Account, admin_engine: Engine
) -> None:
    """실패 요청(401)이어도 실패 횟수와 보안 이벤트는 보조 풀 독립 트랜잭션으로 커밋된다."""
    res = login(auth.client, account, "bad")
    assert res.status_code == 401
    assert throttle_row(admin_engine, account.email)["failed_count"] == 1
    assert auth.recorder.types() == [E.LOGIN_FAILED]
    # 기록기가 받은 세션은 보조 풀(T-2) 커넥션이다
    assert all(engine is auth.database.aux_engine for engine in auth.recorder.engines)


def test_c6_security_event_failure_does_not_fail_login(
    auth: AuthApp, account: Account, admin_engine: Engine, caplog: pytest.LogCaptureFixture
) -> None:
    """Architect 결정: 보안 이벤트 기록 실패는 요청을 실패시키지 않는다(오류 로그: traceId·이벤트 유형).
    실패 횟수·잠금 상태 기록은 그대로 남는다."""
    auth.recorder.fail = True
    caplog.set_level(logging.ERROR, logger="chz_crm.iam.security_event")
    bad = login(auth.client, account, "bad")
    assert bad.status_code == 401
    assert throttle_row(admin_engine, account.email)["failed_count"] == 1
    ok = login(auth.client, account)
    assert ok.status_code == 200
    assert throttle_row(admin_engine, account.email)["failed_count"] == 0
    failures = [r for r in caplog.records if r.name == "chz_crm.iam.security_event"]
    assert [r.fields["securityEventType"] for r in failures] == [  # type: ignore[attr-defined]
        "LOGIN_FAILED",
        "LOGIN_SUCCEEDED",
    ]
    assert failures[0].fields["traceId"] == bad.headers["x-trace-id"]  # type: ignore[attr-defined]
    assert failures[1].fields["traceId"] == ok.headers["x-trace-id"]  # type: ignore[attr-defined]


def test_c6_ip_rate_limit_20_per_minute(
    make_auth_app: AuthAppFactory, account: Account, owner_engine: Engine
) -> None:
    app = make_auth_app(login_ip_max_attempts=20, auth_client_ip_header="X-Test-Client-Ip")
    ip = {"X-Test-Client-Ip": "203.0.113.7"}
    for i in range(20):
        res = app.client.post(LOGIN, json={"email": f"n{i}@f04.test", "password": "x"}, headers=ip)
        assert res.status_code == 401
    over = app.client.post(LOGIN, json={"email": account.email, "password": PASSWORD}, headers=ip)
    assert over.status_code == 429 and over.json()["code"] == "RATE_LIMITED"
    assert 1 <= int(over.headers["retry-after"]) <= 60
    other_ip = app.client.post(
        LOGIN,
        json={"email": account.email, "password": PASSWORD},
        headers={"X-Test-Client-Ip": "198.51.100.9"},
    )
    assert other_ip.status_code == 200
    app.clock.advance(timedelta(minutes=1))
    again = app.client.post(LOGIN, json={"email": account.email, "password": PASSWORD}, headers=ip)
    assert again.status_code == 200


def test_manual_unlock(auth: AuthApp, account: Account, admin_engine: Engine) -> None:
    for i in range(20):
        login(auth.client, account, f"bad-{i}")
    assert login(auth.client, account).status_code == 429
    now = auth.clock.now()
    hooks = auth.app.state.hooks
    assert auth.database.unit_of_work(now=now, tenant=None).run(
        lambda s: unlock_account(
            s,
            hooks,
            user_id=account.user_id,
            now=now,
            actor_user_id=account.user_id,
            settings=auth.app.state.settings,
        )
    )
    assert login(auth.client, account).status_code == 200
    manual = [e for e in auth.recorder.events if e.reason is SecurityEventReason.MANUAL]
    assert len(manual) == 1 and manual[0].event_type is E.ACCOUNT_UNLOCKED


# ---------------------------------------------------------------- 8. /auth/me


def test_c8_me_shape_with_default_providers(auth: AuthApp, account: Account) -> None:
    login(auth.client, account)
    res = auth.client.get(ME)
    assert res.status_code == 200
    body = res.json()
    assert set(body) == {
        "user",
        "company",
        "roles",
        "permissions",
        "companySettings",
        "stages",
        "csrfToken",
    }
    assert body["user"] == {
        "id": str(account.user_id),
        "email": account.email,
        "displayName": "가상 사용자",
    }
    assert body["company"] == {"id": str(account.company_id), "name": "F04 가상기업"}
    assert body["companySettings"] == {
        "baseCurrency": "KRW",
        "currencyMinorUnit": 0,  # F-08: currency 테이블(KRW 0자리)
        "timezone": "Asia/Seoul",
        "locale": "ko-KR",
    }
    assert body["roles"] == [] and body["permissions"] == [] and body["stages"] == []


class _FakeRbac:
    def authorization_for(self, session: Any, *, company_id: Any, user_id: Any) -> Any:
        return AuthorizationSummary(
            roles=("SALES_REP",),
            permissions=(
                PermissionGrant("lead.read", "OWN"),
                PermissionGrant("account.read", "COMPANY"),
            ),
        )


class _FakeReference:
    def currency_minor_unit(self, session: Any, *, currency_code: str) -> int | None:
        return {"KRW": 0}.get(currency_code)

    def stages(self, session: Any, *, company_id: Any) -> Any:
        return (
            StageSummary("PROPOSAL", "제안", "OPEN", True, 20),
            StageSummary("QUALIFY", "검증", "OPEN", False, 10),
        )


def test_c8_me_returns_roles_permissions_scope_minor_unit_timezone_from_providers(
    make_auth_app: AuthAppFactory, account: Account
) -> None:
    """F-05·F-08이 제공자를 등록하면 /auth/me에 그대로 나온다(기본 구현과 함께 등록해도 합쳐진다)."""
    hooks = build_hook_registry()
    hooks.register(AUTHORIZATION_PROVIDER, _FakeRbac(), provider="test-rbac")
    hooks.register(COMPANY_REFERENCE_PROVIDER, _FakeReference(), provider="test-reference")
    app = make_auth_app(hooks=hooks)
    login(app.client, account)
    body = app.client.get(ME).json()
    assert body["roles"] == ["SALES_REP"]
    assert body["permissions"] == [
        {"permission": "lead.read", "scope": "OWN", "accessLevel": "FULL"},
        {"permission": "account.read", "scope": "COMPANY", "accessLevel": "FULL"},
    ]
    assert body["companySettings"]["currencyMinorUnit"] == 0
    assert body["companySettings"]["timezone"] == "Asia/Seoul"
    assert [s["stageKey"] for s in body["stages"]] == ["QUALIFY", "PROPOSAL"]
    assert body["stages"][1] == {
        "stageKey": "PROPOSAL",
        "label": "제안",
        "category": "OPEN",
        "allowsQuoteSend": True,
        "sortOrder": 20,
    }


def test_me_requires_session(auth: AuthApp) -> None:
    res = auth.client.get(ME)
    assert res.status_code == 401 and res.json()["code"] == "UNAUTHENTICATED"
    auth.client.cookies.set("crm_session", "forged-token")
    assert auth.client.get(ME).json()["code"] == "UNAUTHENTICATED"
