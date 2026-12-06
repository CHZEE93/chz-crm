"""필수 훅 판정 확장(rules §4 "필수 구현 모듈 목록", V3)과 보관 가드 필수화."""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

import pytest

from chz_crm.composition import HOOK_POINTS, build_hook_registry
from chz_crm.modules.customer import public as customer
from chz_crm.modules.sales import public as sales
from chz_crm.shared.hooks import HookPoint, HookRegistry, MissingHookError


@runtime_checkable
class _Guard(Protocol):
    def check(self, value: int) -> Any: ...


class _Impl:
    def check(self, value: int) -> Any:
        return None


def test_required_providers_must_all_register() -> None:
    point: HookPoint[_Guard] = HookPoint(
        "test.Guard", _Guard, required=True, required_providers=("sales", "quotation")
    )
    registry = HookRegistry((point,))
    with pytest.raises(MissingHookError) as info:
        registry.validate()
    assert info.value.missing == (point,)
    registry.register(point, _Impl(), provider="sales")
    with pytest.raises(MissingHookError, match=r"test\.Guard\(quotation\)") as info:
        registry.validate()
    assert info.value.missing_providers == {"test.Guard": ("quotation",)}
    registry.register(point, _Impl(), provider="quotation")
    registry.validate()


def test_required_providers_need_required_flag() -> None:
    with pytest.raises(ValueError, match="required=True"):
        HookPoint("test.Guard", _Guard, required_providers=("sales",))


def test_account_archive_guard_is_required_with_sales_provider() -> None:
    point = customer.ACCOUNT_ARCHIVE_GUARD
    # V6 C-09: 견적이 필수 구현 모듈에 더해졌다
    assert point.required and point.required_providers == ("sales", "quotation")
    assert point in HOOK_POINTS
    assert build_hook_registry().providers(point) == ("sales", "quotation")
    # sales 구현이 빠지면 앱이 시작하지 않는다
    bare = HookRegistry(HOOK_POINTS)
    with pytest.raises(MissingHookError, match=r"customer\.AccountArchiveGuard"):
        bare.validate()


def test_quotation_hooks_on_sales_are_required() -> None:
    """V6 C-09: Lost·이관 훅은 상류 sales가 선언하고 견적이 구현한다(필수 — 미등록이면 시작 실패)."""
    full = build_hook_registry()
    for point in (sales.OPPORTUNITY_LOSE_HOOK, sales.OPPORTUNITY_OWNER_CHANGED_HOOK):
        assert point.required and point.required_providers == ("quotation",)
        assert point in HOOK_POINTS
        assert full.providers(point) == ("quotation",)
    full.validate()
    partial = HookRegistry(HOOK_POINTS)
    with pytest.raises(MissingHookError) as info:
        partial.validate()
    names = {p.name for p in info.value.missing}
    assert {"sales.OpportunityLoseHook", "sales.OpportunityOwnerChangedHook"} <= names
