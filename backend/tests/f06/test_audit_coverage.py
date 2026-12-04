"""F-06 인수 조건 5: 감사 대상 행위 목록이 코드에 있고, 목록의 행위마다 기록 여부를 검증하는 틀이 있다.

- 업무 목록(`AUDIT_ACTIONS`): 시나리오 누락·고아 시나리오 0건, 행위마다 기록 확인(PHASE 2는 목록이 비어 있음).
- 틀이 동작함을 테스트 전용 샘플 엔터티·샘플 목록으로 보인다(통과, 시나리오 누락 검출, 감사 누락 검출).
"""

from __future__ import annotations

from uuid import UUID

import pytest

from chz_crm.shared.audit import (
    AUDIT_ACTIONS,
    AUDIT_CATALOG,
    AUDIT_OWNER_MODULES,
    AuditAction,
    AuditCatalog,
    record_audit,
)
from chz_crm.shared.uow import Rejected
from tests.f06.audit_coverage import (
    BUSINESS_SCENARIOS,
    TRANSITION_CASES,
    AuditScenario,
    ScenarioContext,
    TransitionCase,
    missing_scenarios,
    orphan_scenarios,
    run_all,
    scenarios,
    transitions,
    verify_recorded,
    verify_transition,
)
from tests.f06.conftest import Companies, UowFactory
from tests.f06.sample_models import (
    ACCOUNT,
    ARCHIVE,
    CREATE,
    EXPIRE,
    SAMPLE_CATALOG,
    UPDATE,
    SampleAccount,
    SampleExpiry,
)

# ------------------------------------------------------------------ 업무 목록


def test_action_list_is_declared_in_one_place() -> None:
    assert AUDIT_CATALOG.names == {a.name for a in AUDIT_ACTIONS}
    assert all(isinstance(a, AuditAction) for a in AUDIT_ACTIONS)


def test_every_declared_action_has_a_scenario() -> None:
    assert missing_scenarios(AUDIT_CATALOG, BUSINESS_SCENARIOS) == []
    assert orphan_scenarios(AUDIT_CATALOG, BUSINESS_SCENARIOS) == []


@pytest.mark.parametrize("action", sorted(AUDIT_CATALOG.names))
def test_declared_action_is_recorded(action: str, uow: UowFactory, companies: Companies) -> None:
    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    verify_recorded(BUSINESS_SCENARIOS[action], ctx, AUDIT_CATALOG)


# ------------------------------------------------------------------ 샘플 엔터티로 틀 검증


def _create(ctx: ScenarioContext) -> UUID:
    def fn(s):  # type: ignore[no-untyped-def]
        acc = SampleAccount(name="시나리오 고객")
        s.add(acc)
        record_audit(s, CREATE, acc, catalog=SAMPLE_CATALOG)
        return acc.id

    result: UUID = ctx.uow().run(fn)
    return result


def _plain(ctx: ScenarioContext) -> UUID:
    def fn(s):  # type: ignore[no-untyped-def]
        acc = SampleAccount(name="감사 없는 준비 데이터")
        s.add(acc)
        s.flush()
        return acc.id

    result: UUID = ctx.uow().run(fn)
    return result


def _update(ctx: ScenarioContext) -> UUID:
    acc_id = _plain(ctx)

    def fn(s):  # type: ignore[no-untyped-def]
        acc = s.get(SampleAccount, acc_id)
        acc.name = "변경"
        record_audit(s, UPDATE, acc, catalog=SAMPLE_CATALOG)

    ctx.uow().run(fn)
    return acc_id


def _archive(ctx: ScenarioContext) -> UUID:
    acc_id = _plain(ctx)

    def fn(s):  # type: ignore[no-untyped-def]
        acc = s.get(SampleAccount, acc_id)
        acc.status = "ARCHIVED"
        record_audit(s, ARCHIVE, acc, catalog=SAMPLE_CATALOG)

    ctx.uow().run(fn)
    return acc_id


def _expire(ctx: ScenarioContext) -> UUID:
    """거부 + 커밋 경로: 만료 이력과 그 감사가 커밋된다."""
    acc_id = _plain(ctx)

    def fn(s):  # type: ignore[no-untyped-def]
        s.add(SampleExpiry(account_id=acc_id))
        record_audit(s, EXPIRE, entity_id=acc_id, changes={}, catalog=SAMPLE_CATALOG)
        return Rejected("SAMPLE_EXPIRED")

    assert isinstance(ctx.uow().run(fn), Rejected)
    return acc_id


SAMPLE_SCENARIOS = scenarios(
    AuditScenario(CREATE.name, _create),
    AuditScenario(UPDATE.name, _update),
    AuditScenario(ARCHIVE.name, _archive),
    AuditScenario(EXPIRE.name, _expire),
)


def test_framework_passes_when_every_sample_action_is_recorded(
    uow: UowFactory, companies: Companies
) -> None:
    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    assert run_all(SAMPLE_CATALOG, SAMPLE_SCENARIOS, ctx) == sorted(SAMPLE_CATALOG.names)


def test_framework_detects_action_without_scenario(uow: UowFactory, companies: Companies) -> None:
    extended = AuditCatalog(
        [
            *SAMPLE_CATALOG,
            AuditAction(f"{ACCOUNT}.transfer", ACCOUNT, "샘플 이관", owner_module="sales"),
        ]
    )
    assert missing_scenarios(extended, SAMPLE_SCENARIOS) == [f"{ACCOUNT}.transfer"]
    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    with pytest.raises(AssertionError, match="시나리오가 없는"):
        run_all(extended, SAMPLE_SCENARIOS, ctx)


def test_framework_detects_business_path_that_skips_audit(
    uow: UowFactory, companies: Companies
) -> None:
    def forgot_audit(ctx: ScenarioContext) -> UUID:
        acc_id = _plain(ctx)

        def fn(s):  # type: ignore[no-untyped-def]
            s.get(SampleAccount, acc_id).name = "감사 빠뜨림"

        ctx.uow().run(fn)
        return acc_id

    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    with pytest.raises(AssertionError, match="감사 누락"):
        verify_recorded(AuditScenario(UPDATE.name, forgot_audit), ctx, SAMPLE_CATALOG)


def test_framework_detects_orphan_scenario() -> None:
    orphan = scenarios(
        *SAMPLE_SCENARIOS.values(), AuditScenario("f06_sample_account.typo", _create)
    )
    assert orphan_scenarios(SAMPLE_CATALOG, orphan) == ["f06_sample_account.typo"]


# ------------------------------------------------------------------ 소유 모듈 (공백 B)


def test_every_declared_action_names_its_owner_module() -> None:
    for action in AUDIT_ACTIONS:
        assert action.owner_module in AUDIT_OWNER_MODULES, action
    assert all(a.owner_module == "customer" for a in SAMPLE_CATALOG)


def test_unknown_owner_module_is_rejected() -> None:
    with pytest.raises(ValueError, match="소유 모듈"):
        AuditAction(f"{ACCOUNT}.x", ACCOUNT, "샘플", owner_module="reporting")


# ------------------------------------------------------------------ 상태 전이 명령 틀 (권고 9)


def test_every_transition_case_is_a_declared_action() -> None:
    assert sorted(set(TRANSITION_CASES) - AUDIT_CATALOG.names) == []


@pytest.mark.parametrize("action", sorted(TRANSITION_CASES))
def test_transition_command_records_registered_action(
    action: str, uow: UowFactory, companies: Companies
) -> None:
    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    verify_transition(TRANSITION_CASES[action], ctx, AUDIT_CATALOG)


def _archive_command(action: AuditAction, *, change: bool = True):  # type: ignore[no-untyped-def]
    """샘플 상태 전이 명령: ACTIVE → ARCHIVED, `action`으로 감사."""

    def command(ctx: ScenarioContext, acc_id: UUID) -> None:
        def fn(s):  # type: ignore[no-untyped-def]
            acc = s.get(SampleAccount, acc_id)
            if change:
                acc.status = "ARCHIVED"
            record_audit(s, action, acc, catalog=SAMPLE_CATALOG)

        ctx.uow().run(fn)

    return command


SAMPLE_TRANSITIONS = transitions(
    TransitionCase(
        ARCHIVE.name,
        prepare=_plain,
        command=_archive_command(ARCHIVE),
        expected=("ACTIVE", "ARCHIVED"),
    ),
)


def test_transition_framework_passes_for_sample_command(
    uow: UowFactory, companies: Companies
) -> None:
    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    for case in SAMPLE_TRANSITIONS.values():
        verify_transition(case, ctx, SAMPLE_CATALOG)


def test_transition_framework_detects_wrong_action(uow: UowFactory, companies: Companies) -> None:
    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    case = TransitionCase(
        ARCHIVE.name,
        prepare=_plain,
        command=_archive_command(UPDATE),
        expected=("ACTIVE", "ARCHIVED"),
    )
    with pytest.raises(AssertionError, match="감사 누락"):
        verify_transition(case, ctx, SAMPLE_CATALOG)


def test_transition_framework_detects_missing_state_change(
    uow: UowFactory, companies: Companies
) -> None:
    ctx = ScenarioContext(tenant=companies.a, make_uow=uow, peer_user_id=companies.a_peer)
    case = TransitionCase(
        ARCHIVE.name,
        prepare=_plain,
        command=_archive_command(ARCHIVE, change=False),
        expected=("ACTIVE", "ARCHIVED"),
    )
    with pytest.raises(AssertionError, match="status"):
        verify_transition(case, ctx, SAMPLE_CATALOG)
