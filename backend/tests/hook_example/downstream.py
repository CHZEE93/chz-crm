"""예시 하류 모듈: 상류 `public`만 import해 훅을 구현한다."""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.orm import Session

from chz_crm.shared.hooks import HookRejection
from tests.hook_example.upstream_public import ExampleArchiveGuard


class OpenChildGuard:
    """열린 하위 행이 있으면 거부한다. 호출마다 자기가 본 트랜잭션 ID를 기록한다(같은 트랜잭션 증명용)."""

    def __init__(self) -> None:
        self.seen_txids: list[int] = []

    def check(self, session: Session, item_id: int) -> HookRejection | None:
        self.seen_txids.append(
            int(session.execute(text("SELECT pg_current_xact_id()::text::bigint")).scalar_one())
        )
        # 훅이 같은 트랜잭션에서 쓴 기록: 호출한 쪽이 롤백하면 함께 사라져야 한다.
        session.execute(
            text("INSERT INTO f09_example_hook_log (item_id) VALUES (:id)"), {"id": item_id}
        )
        open_children = session.execute(
            text("SELECT count(*) FROM f09_example_child WHERE item_id = :id AND is_open"),
            {"id": item_id},
        ).scalar_one()
        if open_children:
            return HookRejection(
                code="EXAMPLE_HAS_OPEN_CHILDREN",
                message=f"열린 하위 항목 {open_children}건이 있어 보관할 수 없다.",
                related=({"type": "example_child", "itemId": str(item_id)},),
            )
        return None


class SecondGuard:
    """두 번째 하류 구현: 사유를 모두 모으는지 확인용."""

    def check(self, session: Session, item_id: int) -> HookRejection | None:
        return HookRejection(code="EXAMPLE_SECOND", message="second")


class NotAGuard:
    """Protocol을 만족하지 않는 구현 (등록 거부 확인용)."""

    def verify(self, session: Session, item_id: int) -> None: ...


def _typecheck(guard: OpenChildGuard) -> ExampleArchiveGuard:
    return guard  # mypy: OpenChildGuard가 Protocol을 구조적으로 만족한다
