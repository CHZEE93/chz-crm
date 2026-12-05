"""모듈 간 동기 훅 (rules §4, architecture §4.3 규칙 2).

상류 모듈이 같은 트랜잭션 안에서 하류의 상태를 확인·거부해야 할 때 쓴다. 상류는 하류를 import하지 않는다.

1. **선언 (상류 `public.py`)**: 훅 Protocol과 `HookPoint`를 둔다.

       @runtime_checkable
       class AccountArchiveGuard(Protocol):
           def check(self, session: Session, account_id: UUID) -> HookRejection | None: ...

       ACCOUNT_ARCHIVE_GUARD: HookPoint[AccountArchiveGuard] = HookPoint(
           "customer.AccountArchiveGuard", AccountArchiveGuard, required=True
       )

2. **구현 (하류)**: Protocol을 만족하는 클래스를 만든다. 하류는 상류 `public`만 import한다.
3. **등록 (composition root, `chz_crm.composition`)**: 선언 목록에 넣고 구현을 등록한다.
   필수(`required=True`) 훅에 구현이 하나도 없으면 `HookRegistry.validate()`가 `MissingHookError`를 내고
   앱이 시작되지 않는다(`chz_crm.main.create_app`). `required_providers`(필수 구현 모듈 목록)가 있으면 목록의
   모듈이 모두 등록해야 한다(rules §4 "필수 판정" 확장, V3).
4. **호출 (상류 application)**: 자기 트랜잭션의 세션을 그대로 넘긴다. 훅은 새 트랜잭션·커넥션을 열지 않는다.
   `run_guards`가 거부 사유를 모아 돌려주고, 거부가 있으면 상류가 요청을 거부한다(트랜잭션은 상류가 끝낸다).

훅 안에서 잠금이 필요하면 rules §3.1 전역 잠금 순서를 따른다. 훅이 `FOR SHARE`로 잠근 행은 같은 트랜잭션에서
갱신하지 않는다(T-1).
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any, Generic, TypeVar

#: 훅 Protocol 타입. 불변(invariant)이어야 `register`가 Protocol에 맞지 않는 구현을 타입 검사에서 잡는다.
#: (PEP 695 `class HookPoint[H]`는 공변으로 추론되어 아무 구현이나 통과시킨다.)
H = TypeVar("H")


@dataclass(frozen=True, slots=True)
class HookRejection:
    """훅이 돌려주는 거부 사유. 상류가 오류 응답(api §6의 `code`·`related[]`)으로 옮긴다."""

    code: str
    message: str
    #: 거부 근거가 된 하류 레코드 등 (예: `{"type": "opportunity", "id": "..."}`).
    related: tuple[Mapping[str, str], ...] = ()


@dataclass(frozen=True, slots=True, eq=False)
class HookPoint(Generic[H]):  # noqa: UP046 - 불변 타입 매개변수가 필요하다
    """상류 `public.py`가 선언하는 훅 자리. 동일성(`is`)으로 구분한다."""

    #: `<상류 모듈>.<Protocol 이름>` (예: `customer.AccountArchiveGuard`). 오류 메시지·로그용.
    name: str
    #: 구현이 만족해야 하는 Protocol. `@runtime_checkable`이어야 한다(등록 시 메서드 존재를 검사).
    protocol: type[Any]
    #: True면 구현이 하나 이상 등록되어야 앱이 시작된다.
    required: bool = False
    #: 필수 구현 모듈 목록(rules §4 "필수 판정" 확장, V3). 비어 있지 않으면 목록의 모듈이 **모두** 구현을 등록해야
    #: 앱이 시작된다(`required=True`와 함께 쓴다). 구현 모듈이 생길 때마다 그 Task가 목록에 더한다
    #: (예: `AccountArchiveGuard` = V3 `sales`, V6가 `quotation`을 더한다).
    required_providers: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if self.required_providers and not self.required:
            raise ValueError(f"{self.name}: required_providers는 required=True와 함께 쓴다")

    def __repr__(self) -> str:
        return f"HookPoint({self.name!r}, required={self.required})"


class HookRegistrationError(Exception):
    """선언되지 않은 훅 자리, Protocol 불일치, 중복 등록."""


class MissingHookError(Exception):
    """필수 훅에 등록된 구현이 없다. 앱 시작을 막는다."""

    def __init__(
        self,
        missing: Iterable[HookPoint[Any]],
        missing_providers: Mapping[str, tuple[str, ...]] | None = None,
    ) -> None:
        self.missing = tuple(missing)
        #: 훅 이름 → 등록하지 않은 필수 구현 모듈
        self.missing_providers = dict(missing_providers or {})
        names = ", ".join(
            f"{p.name}({', '.join(self.missing_providers[p.name])})"
            if p.name in self.missing_providers
            else p.name
            for p in self.missing
        )
        super().__init__(f"필수 동기 훅이 등록되지 않았다: {names} (rules §4, chz_crm.composition)")


@dataclass(frozen=True, slots=True)
class _Registration:
    provider: str
    implementation: object


@dataclass
class HookRegistry:
    """프로세스당 1개. composition root가 만들고 `app.state.hooks`에 둔다."""

    points: tuple[HookPoint[Any], ...]
    _registrations: dict[int, list[_Registration]] = field(default_factory=dict, init=False)

    def __post_init__(self) -> None:
        names = [p.name for p in self.points]
        duplicated = sorted({n for n in names if names.count(n) > 1})
        if duplicated:
            raise HookRegistrationError(f"같은 이름의 훅 자리가 두 번 선언되었다: {duplicated}")
        not_checkable = [p.name for p in self.points if not _is_runtime_checkable(p.protocol)]
        if not_checkable:
            raise HookRegistrationError(
                f"훅 Protocol은 @runtime_checkable이어야 한다(등록 시 검사): {not_checkable}"
            )
        self._registrations = {id(p): [] for p in self.points}

    def register[H](self, point: HookPoint[H], implementation: H, *, provider: str) -> None:
        """하류 구현을 등록한다. `provider`는 구현을 제공한 하류 모듈 이름(예: `sales`)."""
        if id(point) not in self._registrations:
            raise HookRegistrationError(
                f"선언되지 않은 훅 자리: {point.name}. chz_crm.composition 의 HOOK_POINTS에 추가한다."
            )
        if not isinstance(implementation, point.protocol):
            raise HookRegistrationError(
                f"{provider}의 구현 {type(implementation).__name__}이(가) "
                f"{point.name} Protocol을 만족하지 않는다."
            )
        registrations = self._registrations[id(point)]
        if any(r.provider == provider for r in registrations):
            raise HookRegistrationError(f"{point.name}에 {provider} 구현이 이미 등록되었다.")
        registrations.append(_Registration(provider, implementation))

    def implementations[H](self, point: HookPoint[H]) -> tuple[H, ...]:
        """등록 순서대로 구현을 돌려준다."""
        try:
            registrations = self._registrations[id(point)]
        except KeyError:
            raise HookRegistrationError(f"선언되지 않은 훅 자리: {point.name}") from None
        return tuple(r.implementation for r in registrations)  # type: ignore[misc]

    def providers(self, point: HookPoint[Any]) -> tuple[str, ...]:
        return tuple(r.provider for r in self._registrations.get(id(point), ()))

    def missing_providers(self, point: HookPoint[Any]) -> tuple[str, ...]:
        """필수 구현 모듈 목록 중 아직 등록하지 않은 모듈."""
        registered = set(self.providers(point))
        return tuple(p for p in point.required_providers if p not in registered)

    def missing_required(self) -> tuple[HookPoint[Any], ...]:
        """구현이 하나도 없거나 필수 구현 모듈 중 하나라도 빠진 필수 훅."""
        return tuple(
            p
            for p in self.points
            if p.required and (not self._registrations[id(p)] or self.missing_providers(p))
        )

    def validate(self) -> None:
        """필수 훅이 모두 등록되었는지 확인한다. 앱 시작 시 composition root가 부른다."""
        missing = self.missing_required()
        if missing:
            raise MissingHookError(
                missing,
                {p.name: self.missing_providers(p) for p in missing if self.missing_providers(p)},
            )

    def run_guards[H](
        self, point: HookPoint[H], call: Callable[[H], HookRejection | None]
    ) -> list[HookRejection]:
        """등록된 구현을 모두 호출해 거부 사유를 모은다. 첫 거부에서 멈추지 않는다(사유를 모두 보여 준다).

        `call`은 호출한 쪽의 세션(같은 트랜잭션)을 구현에 넘겨야 한다:
        `hooks.run_guards(ACCOUNT_ARCHIVE_GUARD, lambda g: g.check(session, account_id))`
        """
        rejections: list[HookRejection] = []
        for implementation in self.implementations(point):
            result = call(implementation)
            if result is not None:
                rejections.append(result)
        return rejections


def _is_runtime_checkable(protocol: type[Any]) -> bool:
    return bool(getattr(protocol, "_is_runtime_protocol", False))
