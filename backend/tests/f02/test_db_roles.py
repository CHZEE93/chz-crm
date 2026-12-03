"""DB 역할 3종과 런타임 역할 픽스처 (rules §2, F-02 범위 4·5, M-1).

런타임 역할(crm_app, crm_worker)로 실제 로그인 접속해 current_user가 그 역할이고
소유자·슈퍼유저가 아님을 확인한다. 관리자 하네스 접속(슈퍼유저)과 구분된다.
"""

from __future__ import annotations

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import ProgrammingError

from chz_crm.shared.db_roles import ALL_ROLES, APP_ROLE, OWNER_ROLE, WORKER_ROLE

QUEUE_TABLES = ("integration_request", "outbox_event")


def test_roles_exist_with_restricted_attributes(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolcanlogin "
                "FROM pg_roles WHERE rolname = ANY(:n) ORDER BY rolname"
            ),
            {"n": list(ALL_ROLES)},
        ).all()
    assert [r.rolname for r in rows] == sorted(ALL_ROLES)
    for r in rows:
        assert (r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb) == (
            False,
            False,
            False,
            False,
        ), r
        assert r.rolcanlogin, r


@pytest.mark.parametrize(
    "engine_fixture,role", [("app_engine", APP_ROLE), ("worker_engine", WORKER_ROLE)]
)
def test_runtime_role_connection_is_that_role_not_owner_not_superuser(
    request: pytest.FixtureRequest, engine_fixture: str, role: str
) -> None:
    engine: Engine = request.getfixturevalue(engine_fixture)
    with engine.connect() as conn:
        row = conn.execute(
            text(
                "SELECT current_user AS cu, session_user AS su, "
                "current_setting('is_superuser') AS is_super, "
                "pg_has_role(current_user, :owner, 'MEMBER') AS owner_member, "
                "(SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypass"
            ),
            {"owner": OWNER_ROLE},
        ).one()
        owners = conn.execute(
            text("SELECT tablename, tableowner FROM pg_tables WHERE tablename = ANY(:t)"),
            {"t": list(QUEUE_TABLES)},
        ).all()
    assert row.cu == role and row.su == role
    assert row.is_super == "off"
    assert row.owner_member is False
    assert row.bypass is False
    assert {t: o for t, o in owners} == dict.fromkeys(QUEUE_TABLES, OWNER_ROLE)


@pytest.mark.parametrize("engine_fixture", ["app_engine", "worker_engine"])
def test_runtime_role_has_dml_but_not_ddl(
    request: pytest.FixtureRequest, engine_fixture: str
) -> None:
    engine: Engine = request.getfixturevalue(engine_fixture)
    with engine.connect() as conn:
        for t in QUEUE_TABLES:
            for priv in ("SELECT", "INSERT", "UPDATE", "DELETE"):
                if priv == "UPDATE" and engine_fixture == "worker_engine":
                    # F-03: crm_worker는 큐 테이블 UPDATE를 컬럼 권한으로만 받는다(id·company_id 제외).
                    assert conn.execute(
                        text("SELECT has_any_column_privilege(:t, 'UPDATE')"), {"t": t}
                    ).scalar_one(), t
                    assert not conn.execute(
                        text("SELECT has_column_privilege(:t, 'company_id', 'UPDATE')"),
                        {"t": t},
                    ).scalar_one(), t
                    continue
                assert conn.execute(
                    text("SELECT has_table_privilege(:t, :p)"), {"t": t, "p": priv}
                ).scalar_one(), (t, priv)
            assert not conn.execute(
                text("SELECT has_table_privilege(:t, 'TRUNCATE')"), {"t": t}
            ).scalar_one()
        with pytest.raises(ProgrammingError, match="permission denied"):
            conn.execute(text("CREATE TABLE f02_runtime_ddl_probe (id int)"))
        conn.rollback()
        with pytest.raises(ProgrammingError, match="must be owner"):
            conn.execute(text("ALTER TABLE outbox_event ADD COLUMN probe int"))


def test_owner_role_can_connect_and_owns_tables(owner_engine: Engine) -> None:
    with owner_engine.connect() as conn:
        assert conn.execute(text("SELECT current_user")).scalar_one() == OWNER_ROLE
        assert conn.execute(text("SELECT current_setting('is_superuser')")).scalar_one() == "off"
        version_owner = conn.execute(
            text("SELECT tableowner FROM pg_tables WHERE tablename = 'alembic_version'")
        ).scalar_one()
    assert version_owner == OWNER_ROLE


def test_admin_harness_connection_is_superuser_hence_not_for_isolation(
    admin_engine: Engine,
) -> None:
    """관리자 하네스 접속은 슈퍼유저다 — RLS를 우회하므로 격리 검증에 쓰지 않는다(PG-3)."""
    with admin_engine.connect() as conn:
        assert conn.execute(text("SELECT current_setting('is_superuser')")).scalar_one() == "on"
