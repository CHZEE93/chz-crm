"""예시 하류 모듈: 상류 `public`만 import해 훅을 구현한다. 넘겨받은 UoW 세션만 쓴다."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from chz_crm.shared.hooks import HookRejection
from tests.hook_example.models import HookChild, HookLog
from tests.hook_example.upstream_public import ExampleArchiveGuard


def current_txid(session: Session) -> int:
    """같은 트랜잭션 증명용 (테스트 전용 관찰 SQL)."""
    return int(session.execute(text("SELECT pg_current_xact_id()::text::bigint")).scalar_one())


class OpenChildGuard:
    """열린 하위 행이 있으면 거부한다. 호출마다 본 트랜잭션 ID를 기록하고, 같은 트랜잭션에 기록을 남긴다."""

    def __init__(self) -> None:
        self.seen_txids: list[int] = []

    def check(self, session: Session, item_id: UUID) -> HookRejection | None:
        self.seen_txids.append(current_txid(session))
        session.add(HookLog(item_id=item_id))  # 호출한 쪽이 롤백하면 함께 사라져야 한다
        open_children = session.scalar(
            select(func.count())
            .select_from(HookChild)
            .where(HookChild.item_id == item_id, HookChild.is_open.is_(True))
        )
        if open_children:
            return HookRejection(
                code="EXAMPLE_HAS_OPEN_CHILDREN",
                message=f"열린 하위 항목 {open_children}건이 있어 보관할 수 없다.",
                related=({"type": "example_child", "itemId": str(item_id)},),
            )
        return None


class SecondGuard:
    """두 번째 하류 구현: 사유를 모두 모으는지 확인용."""

    def check(self, session: Session, item_id: UUID) -> HookRejection | None:
        return HookRejection(code="EXAMPLE_SECOND", message="second")


class NotAGuard:
    """Protocol을 만족하지 않는 구현 (등록 거부 확인용)."""

    def verify(self, session: Session, item_id: UUID) -> None: ...


def _typecheck(guard: OpenChildGuard) -> ExampleArchiveGuard:
    return guard  # mypy: OpenChildGuard가 Protocol을 구조적으로 만족한다
