"""F-09 인수 조건 2: 동기 훅 (rules §4).

- 등록된 구현이 호출한 쪽과 같은 트랜잭션에서 실행되고 거부 사유를 돌려준다.
- 필수 훅이 등록되지 않으면 앱이 시작되지 않는다.

예시 훅은 tests/hook_example 에만 있다(제품 코드에 흔적 없음). "같은 트랜잭션"은 F-01의 Database 세션으로
증명한다. F-02의 Unit of Work가 병합되면 세션 대신 UoW로 같은 시나리오를 다시 맞춘다(보고서 참조).
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from chz_crm import composition
from chz_crm.main import create_app
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.hooks import (
    HookPoint,
    HookRegistrationError,
    HookRegistry,
    HookRejection,
    MissingHookError,
)
from tests.hook_example import upstream_public as upstream
from tests.hook_example.downstream import NotAGuard, OpenChildGuard, SecondGuard


def example_registry(*guards: tuple[str, Any]) -> HookRegistry:
    """테스트용 composition root: 예시 훅 자리를 선언하고 하류 구현을 등록한다."""
    registry = HookRegistry((upstream.EXAMPLE_ARCHIVE_GUARD,))
    for provider, guard in guards:
        registry.register(upstream.EXAMPLE_ARCHIVE_GUARD, guard, provider=provider)
    return registry


@pytest.fixture
def example_tables(
    admin_engine: Engine, runtime_credentials: tuple[str, str]
) -> Iterator[None]:
    """예시 테이블은 관리자 역할로 만들고, 런타임 역할(F-02 이후 crm_app)에 권한을 준다."""
    runtime_user = admin_engine.dialect.identifier_preparer.quote(runtime_credentials[0])
    with admin_engine.connect() as conn:
        conn.execute(
            text(
                "CREATE TABLE f09_example_item (id int PRIMARY KEY, status text NOT NULL);"
                "CREATE TABLE f09_example_child (id serial PRIMARY KEY, item_id int NOT NULL,"
                " is_open boolean NOT NULL);"
                "CREATE TABLE f09_example_hook_log (id serial PRIMARY KEY, item_id int NOT NULL);"
                "INSERT INTO f09_example_item VALUES (1, 'ACTIVE');"
                "GRANT SELECT, INSERT, UPDATE ON f09_example_item, f09_example_child,"
                f" f09_example_hook_log TO {runtime_user};"
                "GRANT USAGE ON SEQUENCE f09_example_child_id_seq, f09_example_hook_log_id_seq"
                f" TO {runtime_user};"
            )
        )
    yield
    with admin_engine.connect() as conn:
        conn.execute(text("DROP TABLE f09_example_item, f09_example_child, f09_example_hook_log"))


def _scalar(engine: Engine, sql: str) -> Any:
    with engine.connect() as conn:
        return conn.execute(text(sql)).scalar_one()


# ------------------------------------------------------------------ 같은 트랜잭션·거부 사유


@pytest.mark.usefixtures("example_tables")
def test_hook_runs_in_callers_transaction_and_rejects(
    database: Database, admin_engine: Engine
) -> None:
    guard = OpenChildGuard()
    hooks = example_registry(("downstream", guard))

    with database.session_factory() as session, session.begin():
        caller_txid = int(
            session.execute(text("SELECT pg_current_xact_id()::text::bigint")).scalar_one()
        )
        # 호출한 쪽이 아직 커밋하지 않은 행 — 다른 트랜잭션에서는 보이지 않는다
        session.execute(text("INSERT INTO f09_example_child (item_id, is_open) VALUES (1, true)"))
        assert _scalar(admin_engine, "SELECT count(*) FROM f09_example_child") == 0

        rejections = upstream.archive_item(session, hooks, item_id=1)

        # 훅이 커밋 전 행을 보고 거부했다 = 같은 트랜잭션
        assert guard.seen_txids == [caller_txid]
        assert rejections == [
            HookRejection(
                code="EXAMPLE_HAS_OPEN_CHILDREN",
                message="열린 하위 항목 1건이 있어 보관할 수 없다.",
                related=({"type": "example_child", "itemId": "1"},),
            )
        ]
        session.rollback()  # 거부 → 호출한 쪽이 끝낸다

    # 거부: 상태 그대로, 훅이 같은 트랜잭션에서 쓴 기록도 함께 롤백
    assert _scalar(admin_engine, "SELECT status FROM f09_example_item WHERE id = 1") == "ACTIVE"
    assert _scalar(admin_engine, "SELECT count(*) FROM f09_example_hook_log") == 0
    assert _scalar(admin_engine, "SELECT count(*) FROM f09_example_child") == 0


@pytest.mark.usefixtures("example_tables")
def test_hook_allows_and_commits_with_caller(database: Database, admin_engine: Engine) -> None:
    guard = OpenChildGuard()
    hooks = example_registry(("downstream", guard))

    with database.session_factory() as session, session.begin():
        caller_txid = int(
            session.execute(text("SELECT pg_current_xact_id()::text::bigint")).scalar_one()
        )
        assert upstream.archive_item(session, hooks, item_id=1) == []
        assert guard.seen_txids == [caller_txid]
        # 커밋 전에는 다른 트랜잭션에서 훅 기록이 보이지 않는다
        assert _scalar(admin_engine, "SELECT count(*) FROM f09_example_hook_log") == 0

    # 호출한 쪽의 커밋 한 번으로 업무 변경과 훅 기록이 함께 남는다
    assert _scalar(admin_engine, "SELECT status FROM f09_example_item WHERE id = 1") == "ARCHIVED"
    assert _scalar(admin_engine, "SELECT count(*) FROM f09_example_hook_log") == 1


@pytest.mark.usefixtures("example_tables")
def test_all_rejection_reasons_are_collected(database: Database) -> None:
    hooks = example_registry(("downstream", OpenChildGuard()), ("other", SecondGuard()))
    with database.session_factory() as session, session.begin():
        session.execute(text("INSERT INTO f09_example_child (item_id, is_open) VALUES (1, true)"))
        rejections = upstream.archive_item(session, hooks, item_id=1)
        session.rollback()
    assert [r.code for r in rejections] == ["EXAMPLE_HAS_OPEN_CHILDREN", "EXAMPLE_SECOND"]
    assert hooks.providers(upstream.EXAMPLE_ARCHIVE_GUARD) == ("downstream", "other")


# ------------------------------------------------------------------ 시작 시 필수 훅 검사


def test_app_does_not_start_without_required_hook(
    settings: Settings, clock: FrozenClock, database: Database
) -> None:
    with pytest.raises(MissingHookError, match=r"example\.ExampleArchiveGuard"):
        create_app(
            settings, clock=clock, database=database, configure_logs=False, hooks=example_registry()
        )


def test_default_composition_root_validates_required_hooks(
    settings: Settings, clock: FrozenClock, database: Database, monkeypatch: pytest.MonkeyPatch
) -> None:
    """create_app의 기본 경로(hooks 미지정)가 composition의 선언 목록으로 필수 훅을 검사한다."""
    monkeypatch.setattr(composition, "HOOK_POINTS", (upstream.EXAMPLE_ARCHIVE_GUARD,))
    with pytest.raises(MissingHookError):
        create_app(settings, clock=clock, database=database, configure_logs=False)

    def register(registry: HookRegistry) -> None:
        registry.register(upstream.EXAMPLE_ARCHIVE_GUARD, OpenChildGuard(), provider="downstream")

    monkeypatch.setattr(composition, "register_hook_implementations", register)
    app = create_app(settings, clock=clock, database=database, configure_logs=False)
    assert app.state.hooks.providers(upstream.EXAMPLE_ARCHIVE_GUARD) == ("downstream",)


def test_app_starts_with_required_hook_registered(
    settings: Settings, clock: FrozenClock, database: Database
) -> None:
    hooks = example_registry(("downstream", OpenChildGuard()))
    app = create_app(settings, clock=clock, database=database, configure_logs=False, hooks=hooks)
    assert app.state.hooks is hooks
    with TestClient(app) as c:
        assert c.get("/api/v1/health").status_code == 200


def test_product_composition_has_no_example_hooks() -> None:
    """PHASE 2 제품 코드에는 훅 선언·구현이 없다(예시는 테스트 전용). 모든 선언은 모듈 public에서 온다."""
    registry = composition.build_hook_registry()
    registry.validate()
    for point in composition.HOOK_POINTS:
        assert point.protocol.__module__.startswith("chz_crm.modules.")
        assert point.protocol.__module__.endswith(".public")


# ------------------------------------------------------------------ 등록 오류


def test_register_rejects_undeclared_point() -> None:
    other: HookPoint[upstream.ExampleArchiveGuard] = HookPoint(
        "example.Other", upstream.ExampleArchiveGuard
    )
    with pytest.raises(HookRegistrationError, match="선언되지 않은"):
        example_registry().register(other, OpenChildGuard(), provider="downstream")


def test_register_rejects_implementation_not_matching_protocol() -> None:
    with pytest.raises(HookRegistrationError, match="Protocol"):
        # mypy도 이 호출을 거부한다(H 추론 실패). 실행 시 검사를 보이려고 무시한다.
        example_registry().register(  # type: ignore[misc]
            upstream.EXAMPLE_ARCHIVE_GUARD,
            NotAGuard(),
            provider="downstream",
        )


def test_register_rejects_duplicate_provider() -> None:
    registry = example_registry(("downstream", OpenChildGuard()))
    with pytest.raises(HookRegistrationError, match="이미 등록"):
        registry.register(upstream.EXAMPLE_ARCHIVE_GUARD, OpenChildGuard(), provider="downstream")


def test_points_must_be_runtime_checkable_and_unique() -> None:
    from typing import Protocol

    class Plain(Protocol):
        def check(self) -> None: ...

    with pytest.raises(HookRegistrationError, match="runtime_checkable"):
        HookRegistry((HookPoint("example.Plain", Plain),))
    with pytest.raises(HookRegistrationError, match="두 번"):
        HookRegistry(
            (
                upstream.EXAMPLE_ARCHIVE_GUARD,
                HookPoint("example.ExampleArchiveGuard", upstream.ExampleArchiveGuard),
            )
        )
