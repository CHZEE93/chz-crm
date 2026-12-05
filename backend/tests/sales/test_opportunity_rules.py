"""영업기회 전이표 전수 (DE 인수 기준 B 표, dm §3.2) — 순수 규칙(`domain.opportunity_rules`)."""

from __future__ import annotations

from uuid import uuid4

import pytest

from chz_crm.modules.sales.domain import opportunity_rules as rules
from chz_crm.modules.sales.domain.opportunity_rules import RuleViolation, StageInfo


def _stage(key: str, order: int, category: str = "OPEN", active: bool = True) -> StageInfo:
    return StageInfo(
        id=uuid4(), stage_key=key, category=category, sort_order=order, is_active=active
    )


QUAL = _stage("QUALIFICATION", 10)
PROP = _stage("PROPOSAL", 20)
NEGO = _stage("NEGOTIATION", 30)
WON_STAGE = _stage("WON", 40, "WON")
LOST_STAGE = _stage("LOST", 50, "LOST")
INACTIVE_OPEN = _stage("PROPOSAL", 20, active=False)
STATUSES = ("OPEN", "WON", "LOST")


def _violation(fn, *args, **kwargs) -> RuleViolation:  # type: ignore[no-untyped-def]
    with pytest.raises(RuleViolation) as info:
        fn(*args, **kwargs)
    return info.value


# ---------------------------------------------------------------- 진행 → 다른 활성 진행 단계


@pytest.mark.parametrize(
    ("current", "target", "expected"),
    [
        (QUAL, PROP, "ADVANCE"),
        (QUAL, NEGO, "ADVANCE"),
        (PROP, NEGO, "ADVANCE"),
        (NEGO, PROP, "REGRESS"),
        (NEGO, QUAL, "REGRESS"),
        (PROP, QUAL, "REGRESS"),
    ],
)
def test_open_stage_moves(current: StageInfo, target: StageInfo, expected: str) -> None:
    reason = "사유" if expected == "REGRESS" else None
    assert rules.plan_stage_change("OPEN", current, target, reason) == expected


@pytest.mark.parametrize("reason", [None, "", "   "])
def test_regress_requires_reason(reason: str | None) -> None:
    v = _violation(rules.plan_stage_change, "OPEN", NEGO, QUAL, reason)
    assert (v.field, v.code) == ("reason", "REASON_REQUIRED")


def test_advance_ignores_missing_reason() -> None:
    assert rules.plan_stage_change("OPEN", QUAL, PROP, None) == "ADVANCE"


@pytest.mark.parametrize("target", [WON_STAGE, LOST_STAGE])
def test_open_to_closed_stage_is_not_a_stage_move(target: StageInfo) -> None:
    """→ WON은 견적 수락만, → LOST는 실패 처리만."""
    v = _violation(rules.plan_stage_change, "OPEN", PROP, target, "사유")
    assert (v.field, v.code) == ("stageId", "INVALID_CHOICE")


def test_inactive_target_rejected() -> None:
    v = _violation(rules.plan_stage_change, "OPEN", QUAL, INACTIVE_OPEN, None)
    assert (v.field, v.code) == ("stageId", "INVALID_CHOICE")


def test_same_stage_is_conflict() -> None:
    v = _violation(rules.plan_stage_change, "OPEN", PROP, PROP, None)
    assert (v.field, v.code) == (None, "INVALID_STATE_TRANSITION")


@pytest.mark.parametrize("status", ["WON", "LOST"])
@pytest.mark.parametrize("target", [QUAL, PROP, NEGO])
def test_closed_cannot_move_stage(status: str, target: StageInfo) -> None:
    v = _violation(rules.plan_stage_change, status, LOST_STAGE, target, "사유")
    assert (v.field, v.code) == (None, "INVALID_STATE_TRANSITION")


# ---------------------------------------------------------------- 진행 → LOST


@pytest.mark.parametrize(
    ("requires_note", "note", "ok"),
    [
        (False, None, True),
        (False, "메모", True),
        (True, "메모", True),
        (True, None, False),
        (True, "  ", False),
    ],
)
def test_lose_from_open(requires_note: bool, note: str | None, ok: bool) -> None:
    if ok:
        rules.check_lose("OPEN", requires_note=requires_note, note=note)
    else:
        v = _violation(rules.check_lose, "OPEN", requires_note=requires_note, note=note)
        assert (v.field, v.code) == ("note", "NOTE_REQUIRED")


@pytest.mark.parametrize("status", ["WON", "LOST"])
def test_lose_from_closed_rejected(status: str) -> None:
    v = _violation(rules.check_lose, status, requires_note=False, note=None)
    assert v.code == "INVALID_STATE_TRANSITION"


# ---------------------------------------------------------------- 진행 → WON (견적 수락만)


def test_win_only_from_open() -> None:
    rules.check_win("OPEN")
    for status in ("WON", "LOST"):
        assert _violation(rules.check_win, status).code == "INVALID_STATE_TRANSITION"


# ---------------------------------------------------------------- LOST → 직전 진행 단계


def test_reopen_returns_to_last_open_stage() -> None:
    assert rules.plan_reopen("LOST", last_open=PROP, target=None, reason="재검토") == PROP
    assert rules.plan_reopen("LOST", last_open=PROP, target=PROP, reason="재검토") == PROP


def test_reopen_to_other_stage_while_last_is_active_rejected() -> None:
    v = _violation(rules.plan_reopen, "LOST", last_open=PROP, target=NEGO, reason="x")
    assert (v.field, v.code) == ("targetStageId", "INVALID_CHOICE")


@pytest.mark.parametrize("last", [INACTIVE_OPEN, None])
def test_reopen_needs_target_when_last_unusable(last: StageInfo | None) -> None:
    v = _violation(rules.plan_reopen, "LOST", last_open=last, target=None, reason="x")
    assert (v.field, v.code) == ("targetStageId", "REQUIRED")
    assert rules.plan_reopen("LOST", last_open=last, target=NEGO, reason="x") == NEGO
    for bad in (WON_STAGE, LOST_STAGE, INACTIVE_OPEN):
        v = _violation(rules.plan_reopen, "LOST", last_open=last, target=bad, reason="x")
        assert (v.field, v.code) == ("targetStageId", "INVALID_CHOICE")


@pytest.mark.parametrize("reason", [None, "", "  "])
def test_reopen_requires_reason(reason: str | None) -> None:
    v = _violation(rules.plan_reopen, "LOST", last_open=PROP, target=None, reason=reason)
    assert (v.field, v.code) == ("reason", "REASON_REQUIRED")


@pytest.mark.parametrize("status", ["OPEN", "WON"])
def test_reopen_only_from_lost(status: str) -> None:
    v = _violation(rules.plan_reopen, status, last_open=PROP, target=None, reason="x")
    assert (v.field, v.code) == (None, "INVALID_STATE_TRANSITION")


# ---------------------------------------------------------------- availableActions 사유 (같은 표)


@pytest.mark.parametrize("status", STATUSES)
def test_blocked_reason_table(status: str) -> None:
    expected = {
        "update": status == "OPEN",
        "change-stage": status == "OPEN",
        "lose": status == "OPEN",
        "reopen": status == "LOST",
        "transfer": True,
    }
    for action, _ in rules.ACTION_PERMISSIONS:
        blocked = rules.blocked_reason(action, status)
        assert (blocked is None) is expected[action], (status, action)
        if blocked is not None:
            assert blocked == "INVALID_STATE_TRANSITION"
    assert "win" not in {a for a, _ in rules.ACTION_PERMISSIONS}
