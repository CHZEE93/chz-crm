"""customer 모듈의 공개 진입점(facade·DTO·이벤트 타입·훅 Protocol).

다른 모듈은 이 파일만 import한다 (architecture §4.3 규칙 1).

| 자리 | 구현 | 용도 |
|---|---|---|
| `ACCOUNT_ARCHIVE_GUARD` (rules §4) | Sales(열린 기회)·Quotation(미결 견적), 각 Task가 등록 | 보관 차단 → 409 |

- **보관 가드는 지금 선택 훅이다**(설계 이탈, V1-BE): rules §4는 "필수 + 필수 구현 모듈 목록(Sales·Quotation)"이지만
  두 모듈이 아직 없어 필수로 두면 앱이 시작하지 않는다. 기회·견적 Task가 구현을 등록하면서 필수화한다.
- 호출 규칙: 보관 트랜잭션이 `account FOR UPDATE`를 잡은 뒤 같은 세션으로 부른다(rules §3.2). 구현은 그 세션만 쓰고,
  자기 행을 잠가야 하면 전역 잠금 순서(account 다음)를 따른다.
- 고객 이벤트(`crm.customer.*`, `CustomerChangedHandler`)는 V7(C-12)에서 선언한다(PM 결정) — 여기에 자리를 두지 않는다.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.shared.hooks import HookPoint, HookRejection


@runtime_checkable
class AccountArchiveGuard(Protocol):
    """고객 보관을 막는 하류 상태(열린 기회·유효 미결 견적)가 있으면 `HookRejection`.

    `related`에는 정리할 거래를 `{"type", "id", "label"}`로 넣는다(조회자 권한 범위 밖은 넣지 않는다 — 호출 시
    `authorization`으로 거른다). 코드는 `ACCOUNT_HAS_OPEN_WORK`.
    """

    def check(
        self, session: Session, *, account_id: UUID, authorization: iam.Authorization
    ) -> HookRejection | None: ...


ACCOUNT_ARCHIVE_GUARD: HookPoint[AccountArchiveGuard] = HookPoint(
    "customer.AccountArchiveGuard", AccountArchiveGuard
)


@dataclass(frozen=True)
class AccountRef:
    """참조 요약 `account: { id, name, accountNumber }` (api §5)."""

    id: UUID
    name: str
    account_number: str
    status: str


def lock_linkable_account(session: Session, account_id: UUID) -> AccountRef:
    """새 연결(기회·활동·담당자·Lead 전환)의 대상 고객을 `account FOR SHARE`로 잠그고 활성인지 확인한다.

    없음·다른 기업 → 404, 보관 → 409 `ACCOUNT_ARCHIVED`(rules §3.2 "보관 고객에는 새 연결 금지").
    T-1: 이 트랜잭션에서 그 account 행을 갱신하지 않는다. 조회 범위(공유 고객)는 호출하는 쪽이 따로 확인한다.
    """
    from chz_crm.modules.customer.application import linking

    return linking.lock_linkable_account(session, account_id)


def code_usage_guard() -> iam.CodeUsageGuard:
    """iam `CODE_USAGE_GUARD` 구현(고객 분류 `ACCOUNT_CLASS`). composition이 `customer`로 등록한다."""
    from chz_crm.modules.customer.application.code_usage import AccountCodeUsageGuard

    return AccountCodeUsageGuard()


__all__ = [
    "ACCOUNT_ARCHIVE_GUARD",
    "AccountArchiveGuard",
    "AccountRef",
    "code_usage_guard",
    "lock_linkable_account",
]
