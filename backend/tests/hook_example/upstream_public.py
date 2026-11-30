"""예시 상류 모듈의 `public.py` 역할: 훅 Protocol과 HookPoint를 선언한다.

실제 업무 훅(rules §4 표, 예: `customer.public.AccountArchiveGuard`)과 같은 모양이다.
이 파일은 하류를 import하지 않는다.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from sqlalchemy import text
from sqlalchemy.orm import Session

from chz_crm.shared.hooks import HookPoint, HookRegistry, HookRejection


@runtime_checkable
class ExampleArchiveGuard(Protocol):
    """보관하려는 항목을 하류가 아직 쓰고 있으면 거부 사유를 돌려준다."""

    def check(self, session: Session, item_id: int) -> HookRejection | None: ...


EXAMPLE_ARCHIVE_GUARD: HookPoint[ExampleArchiveGuard] = HookPoint(
    "example.ExampleArchiveGuard", ExampleArchiveGuard, required=True
)


def archive_item(session: Session, hooks: HookRegistry, item_id: int) -> list[HookRejection]:
    """상류 유스케이스. 호출한 쪽의 트랜잭션 안에서 상위 행을 잠그고 훅을 부른다.

    거부가 있으면 아무것도 바꾸지 않고 사유를 돌려준다. 트랜잭션을 끝내는 것은 호출한 쪽(UoW)이다.
    """
    session.execute(
        text("SELECT id FROM f09_example_item WHERE id = :id FOR UPDATE"), {"id": item_id}
    )
    rejections = hooks.run_guards(EXAMPLE_ARCHIVE_GUARD, lambda g: g.check(session, item_id))
    if rejections:
        return rejections
    session.execute(
        text("UPDATE f09_example_item SET status = 'ARCHIVED' WHERE id = :id"), {"id": item_id}
    )
    return []
