"""Composition root: 모듈 간 동기 훅의 선언 목록과 하류 구현 등록 (rules §4).

모듈 내부(`application` 등)를 import해도 되는 몇 안 되는 곳이다(.importlinter의 allowed_importers).
`chz_crm.main.create_app`이 앱 시작 시 `build_hook_registry()`를 부르고 `validate()`로 필수 훅을 확인한다.

새 훅을 추가하는 순서 (PHASE 3, 예: rules §4 표의 `customer.public.AccountArchiveGuard`):
1. 상류 `public.py`에 Protocol(`@runtime_checkable`)과 `HookPoint(..., required=True)`를 선언한다.
2. `HOOK_POINTS`에 그 `HookPoint`를 추가한다.
3. 하류 모듈에 구현을 만들고 `register_hook_implementations`에서 `registry.register(..., provider="<하류>")`.
"""

from __future__ import annotations

from typing import Any

from chz_crm.shared.hooks import HookPoint, HookRegistry

#: 앱에 선언된 훅 자리. 각 항목은 상류 모듈 `public.py`의 `HookPoint`다. (PHASE 2: 없음)
HOOK_POINTS: tuple[HookPoint[Any], ...] = ()


def register_hook_implementations(registry: HookRegistry) -> None:
    """하류 모듈의 훅 구현을 등록한다. (PHASE 2: 없음)"""


def build_hook_registry() -> HookRegistry:
    registry = HookRegistry(HOOK_POINTS)
    register_hook_implementations(registry)
    return registry
