"""예시 상류 모듈의 `public.py` 역할: 훅 Protocol과 HookPoint를 선언하고, 상류 서비스가 훅을 부른다.

실제 업무 훅(rules §4 표, 예: `customer.public.AccountArchiveGuard`)과 같은 모양이다.
이 파일은 하류를 import하지 않는다.

결과 타입 규칙(F-09 검수): 훅은 **거부 사유만** 돌려준다. 거부를 어떤 결과로 끝낼지(롤백 거부 /
거부+커밋, F-02 `Rejected.effects_committed`)는 **호출한 서비스가** 정한다.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.shared.hooks import HookPoint, HookRegistry, HookRejection
from chz_crm.shared.locking import LockMode, lock_row
from chz_crm.shared.uow import Rejected, UnitOfWork
from tests.hook_example.models import HookItem


@runtime_checkable
class ExampleArchiveGuard(Protocol):
    """보관하려는 항목을 하류가 아직 쓰고 있으면 거부 사유를 돌려준다.

    `session`은 호출한 Unit of Work의 세션이다. 구현은 커밋·롤백하지 않고 새 트랜잭션을 열지 않는다.
    """

    def check(self, session: Session, item_id: UUID) -> HookRejection | None: ...


EXAMPLE_ARCHIVE_GUARD: HookPoint[ExampleArchiveGuard] = HookPoint(
    "example.ExampleArchiveGuard", ExampleArchiveGuard, required=True
)


def archive_item(session: Session, hooks: HookRegistry, item_id: UUID) -> list[HookRejection]:
    """상류 유스케이스 본문(UoW 안). 상위 행을 `FOR UPDATE`로 잠그고 훅을 부른다.

    거부가 있으면 업무 전이 없이 사유를 돌려준다.
    """
    item = lock_row(session, HookItem, item_id, LockMode.UPDATE)
    if item is None:
        raise LookupError(item_id)
    rejections = hooks.run_guards(EXAMPLE_ARCHIVE_GUARD, lambda g: g.check(session, item_id))
    if not rejections:
        item.status = "ARCHIVED"
    return rejections


def archive_service(
    uow: UnitOfWork, hooks: HookRegistry, item_id: UUID, *, keep_hook_records: bool = False
) -> Rejected | None:
    """상류 application 서비스: 트랜잭션 1건(UoW). 훅 거부를 결과 타입으로 바꾸는 것은 서비스 몫이다.

    `keep_hook_records=False`: 거부 → 아무것도 남기지 않음(`effects_committed=False`).
    `keep_hook_records=True`: 거부 → 훅이 남긴 사실 기록만 커밋(거부+커밋, rules §5 방식 A).
    """

    def fn(session: Session) -> Rejected | None:
        rejections = archive_item(session, hooks, item_id)
        if not rejections:
            return None
        first = rejections[0]
        return Rejected(
            first.code,
            detail="; ".join(r.message for r in rejections),
            effects_committed=keep_hook_records,
        )

    return uow.run(fn)
