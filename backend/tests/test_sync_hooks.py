"""F-09 인수 조건 2: 동기 훅 (rules §4).

- 등록된 구현이 호출한 쪽의 Unit of Work(F-02)와 같은 세션·트랜잭션에서 실행되고 거부 사유를 돌려준다.
- 훅은 거부 사유만 돌려주고, 결과 타입(롤백 거부 / 거부+커밋 `Rejected`)은 호출한 서비스가 정한다.
- 필수 훅이 등록되지 않으면 앱이 시작되지 않는다.

예시 훅은 tests/hook_example 에만 있다(제품 코드에 흔적 없음). 테이블은 RLS가 붙은 샘플 기업 테이블이고,
UoW는 crm_app 역할(`app_database`)·실제 company 행으로 돈다(rls-spike-report §7 픽스처 규칙).
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

from chz_crm import composition
from chz_crm.devtools.migrations_check import admin_url
from chz_crm.main import create_app
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.config import Settings
from chz_crm.shared.db import Database
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.hooks import (
    HookPoint,
    HookRegistrationError,
    HookRegistry,
    HookRejection,
    MissingHookError,
)
from chz_crm.shared.migration_ops import enable_tenant_rls
from chz_crm.shared.tenancy import TenantContext
from chz_crm.shared.uow import Rejected, UnitOfWork
from tests.conftest import create_companies, create_users
from tests.hook_example import upstream_public as upstream
from tests.hook_example.downstream import NotAGuard, OpenChildGuard, SecondGuard, current_txid
from tests.hook_example.models import HOOK_LOCK_ORDER, HOOK_TABLES, HookBase, HookChild, HookItem


def example_registry(*guards: tuple[str, Any]) -> HookRegistry:
    """테스트용 composition root: 예시 훅 자리를 선언하고 하류 구현을 등록한다."""
    registry = HookRegistry((upstream.EXAMPLE_ARCHIVE_GUARD,))
    for provider, guard in guards:
        registry.register(upstream.EXAMPLE_ARCHIVE_GUARD, guard, provider=provider)
    return registry


@pytest.fixture(scope="module")
def hook_tables(test_db_url: URL) -> Iterator[None]:
    """샘플 기업 테이블: crm_owner 소유로 만들고 RLS를 붙인다(tests/f02/conftest.py와 같은 방식)."""
    engine = create_engine(admin_url(test_db_url.database), poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        HookBase.metadata.create_all(conn, tables=HOOK_TABLES)
        for table in HOOK_TABLES:
            enable_tenant_rls(table.name, conn)
    yield
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        HookBase.metadata.drop_all(conn, tables=HOOK_TABLES)
    engine.dispose()


@pytest.fixture
def tenant(owner_engine: Engine) -> TenantContext:
    (company_id,) = create_companies(owner_engine, "훅 예시 기업")
    (user_id,) = create_users(owner_engine, 1)
    return TenantContext(company_id=company_id, user_id=user_id)


UowFactory = Callable[[], UnitOfWork]


@pytest.fixture
def make_uow(
    hook_tables: None, app_database: Database, clock: FrozenClock, tenant: TenantContext
) -> UowFactory:
    """crm_app 역할 Unit of Work (기업 컨텍스트 = tenant)."""

    def make() -> UnitOfWork:
        return app_database.unit_of_work(now=clock.now(), tenant=tenant, lock_order=HOOK_LOCK_ORDER)

    return make


@pytest.fixture
def item_id(make_uow: UowFactory) -> UUID:
    def seed(s: Session) -> UUID:
        item = HookItem()
        s.add(item)
        s.flush()
        return item.id

    return make_uow().run(seed)


def _count(admin_engine: Engine, table: str, tenant: TenantContext) -> int:
    with admin_engine.connect() as conn:
        value: int = conn.execute(
            text(f"SELECT count(*) FROM {table} WHERE company_id = :c"), {"c": tenant.company_id}
        ).scalar_one()
        return value


def _status(admin_engine: Engine, item_id: UUID) -> str:
    with admin_engine.connect() as conn:
        value: str = conn.execute(
            text("SELECT status FROM f09_hook_item WHERE id = :i"), {"i": item_id}
        ).scalar_one()
        return value


# ------------------------------------------------------------------ 같은 트랜잭션·거부 사유


def test_hook_runs_in_uow_transaction_and_returns_rejection(
    make_uow: UowFactory, item_id: UUID, tenant: TenantContext, admin_engine: Engine
) -> None:
    guard = OpenChildGuard()
    hooks = example_registry(("downstream", guard))
    seen: dict[str, Any] = {}

    def fn(s: Session) -> Rejected | None:
        seen["caller_txid"] = current_txid(s)
        # 호출한 쪽이 아직 커밋하지 않은 행 — 다른 트랜잭션에서는 보이지 않는다
        s.add(HookChild(item_id=item_id, is_open=True))
        s.flush()
        seen["visible_outside"] = _count(admin_engine, "f09_hook_child", tenant)
        seen["rejections"] = upstream.archive_item(s, hooks, item_id)
        # 서비스가 결과 타입을 정한다: 여기서는 롤백 거부
        return Rejected("EXAMPLE_HAS_OPEN_CHILDREN", effects_committed=False)

    result = make_uow().run(fn)

    assert isinstance(result, Rejected)
    assert seen["visible_outside"] == 0
    # 훅이 커밋 전 행을 보고 거부했다 = 같은 세션·트랜잭션
    assert guard.seen_txids == [seen["caller_txid"]]
    assert seen["rejections"] == [
        HookRejection(
            code="EXAMPLE_HAS_OPEN_CHILDREN",
            message="열린 하위 항목 1건이 있어 보관할 수 없다.",
            related=({"type": "example_child", "itemId": str(item_id)},),
        )
    ]
    # 롤백 거부: 상태 그대로, 호출한 쪽의 행과 훅이 쓴 기록도 함께 사라진다
    assert _status(admin_engine, item_id) == "ACTIVE"
    assert _count(admin_engine, "f09_hook_child", tenant) == 0
    assert _count(admin_engine, "f09_hook_log", tenant) == 0


def _add_open_child(make_uow: UowFactory, item_id: UUID) -> None:
    make_uow().run(lambda s: s.add(HookChild(item_id=item_id, is_open=True)))


def test_service_maps_rejection_to_rollback(
    make_uow: UowFactory, item_id: UUID, tenant: TenantContext, admin_engine: Engine
) -> None:
    _add_open_child(make_uow, item_id)
    result = upstream.archive_service(
        make_uow(), example_registry(("d", OpenChildGuard())), item_id
    )
    assert isinstance(result, Rejected) and result.code == "EXAMPLE_HAS_OPEN_CHILDREN"
    assert result.effects_committed is False
    assert result.to_api_error().status == 409
    assert _status(admin_engine, item_id) == "ACTIVE"
    assert _count(admin_engine, "f09_hook_log", tenant) == 0


def test_service_maps_rejection_to_reject_and_commit(
    make_uow: UowFactory, item_id: UUID, tenant: TenantContext, admin_engine: Engine
) -> None:
    """같은 훅 거부를 서비스가 거부+커밋으로 끝내면 훅의 사실 기록만 남는다(F-02 결과 타입 그대로)."""
    _add_open_child(make_uow, item_id)
    result = upstream.archive_service(
        make_uow(), example_registry(("d", OpenChildGuard())), item_id, keep_hook_records=True
    )
    assert isinstance(result, Rejected) and result.effects_committed is True
    assert _status(admin_engine, item_id) == "ACTIVE"
    assert _count(admin_engine, "f09_hook_log", tenant) == 1


def test_hook_allows_and_commits_with_caller(
    make_uow: UowFactory, item_id: UUID, tenant: TenantContext, admin_engine: Engine
) -> None:
    guard = OpenChildGuard()
    result = upstream.archive_service(make_uow(), example_registry(("d", guard)), item_id)
    assert result is None
    assert len(guard.seen_txids) == 1
    # UoW의 커밋 한 번으로 업무 변경과 훅 기록이 함께 남는다
    assert _status(admin_engine, item_id) == "ARCHIVED"
    assert _count(admin_engine, "f09_hook_log", tenant) == 1


def test_hook_exception_rolls_back_whole_uow(
    make_uow: UowFactory, item_id: UUID, tenant: TenantContext, admin_engine: Engine
) -> None:
    """훅이 예외를 내면 호출한 트랜잭션 전체가 롤백된다(rules §4 등록·실행 규칙)."""

    class Boom(OpenChildGuard):
        def check(self, session: Session, item_id: UUID) -> HookRejection | None:
            super().check(session, item_id)
            raise RuntimeError("hook failed")

    with pytest.raises(RuntimeError, match="hook failed"):
        upstream.archive_service(make_uow(), example_registry(("d", Boom())), item_id)
    assert _status(admin_engine, item_id) == "ACTIVE"
    assert _count(admin_engine, "f09_hook_log", tenant) == 0


def test_all_rejection_reasons_are_collected(make_uow: UowFactory, item_id: UUID) -> None:
    _add_open_child(make_uow, item_id)
    hooks = example_registry(("downstream", OpenChildGuard()), ("other", SecondGuard()))
    rejections = make_uow().run(lambda s: upstream.archive_item(s, hooks, item_id))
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
    original_register = composition.register_hook_implementations
    monkeypatch.setattr(
        composition, "HOOK_POINTS", (*composition.HOOK_POINTS, upstream.EXAMPLE_ARCHIVE_GUARD)
    )
    with pytest.raises(MissingHookError):
        create_app(settings, clock=clock, database=database, configure_logs=False)

    def register(registry: HookRegistry, settings: Settings | None = None) -> None:
        original_register(registry, settings)  # 제품 훅(F-04 iam 기본 구현)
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
    """제품 composition에 예시 훅은 없다(예시는 테스트 전용). 모든 선언은 모듈 public에서 온다(F-04: iam 자리 3개)."""
    assert upstream.EXAMPLE_ARCHIVE_GUARD not in composition.HOOK_POINTS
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
