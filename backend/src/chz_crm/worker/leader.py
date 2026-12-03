"""Worker 리더 잠금 (rules §9 T-4).

- 세션 수준 advisory lock(`pg_try_advisory_lock`, 비차단)을 **풀 밖 전용 커넥션**으로 잡는다.
  풀 커넥션으로 잡으면 커넥션이 풀로 돌아간 뒤에도 잠금이 남아(세션 수준) 다른 요청 코드가
  잠금 쥔 세션을 쓰게 된다. 확인 결과: docs/backend/tech-facts-verification.md (advisory lock).
- 커넥션은 AUTOCOMMIT으로 열어 트랜잭션을 열어 두지 않는다(idle in transaction 방지).
- 잠금은 세션이 끝날 때(커넥션 끊김·프로세스 종료·`pg_terminate_backend`) 풀린다. 그러면 대기 중인
  다른 인스턴스가 이어받는다.
- `is_held()`는 같은 커넥션에서 `pg_locks`로 자기 세션이 잠금을 쥐고 있는지 확인한다. 커넥션이
  끊겼으면 False.
"""

from __future__ import annotations

import logging

from sqlalchemy import Connection, Engine, create_engine, text
from sqlalchemy.exc import DBAPIError, SQLAlchemyError
from sqlalchemy.pool import NullPool

from chz_crm.shared.config import Settings

logger = logging.getLogger(__name__)

# 64비트 키는 pg_locks에서 classid = 상위 32비트, objid = 하위 32비트, objsubid = 1로 보인다.
_HELD_SQL = text(
    """
    SELECT EXISTS (
        SELECT 1 FROM pg_locks
        WHERE locktype = 'advisory'
          AND pid = pg_backend_pid()
          AND granted
          AND objsubid = 1
          AND classid = CAST(:hi AS oid)
          AND objid = CAST(:lo AS oid)
    )
    """
)


def _split_key(key: int) -> tuple[int, int]:
    unsigned = key & 0xFFFFFFFFFFFFFFFF
    return unsigned >> 32, unsigned & 0xFFFFFFFF


class LeaderLock:
    def __init__(self, settings: Settings, *, application_name: str | None = None) -> None:
        self.key = settings.worker_leader_lock_key
        self._hi, self._lo = _split_key(self.key)
        self._engine: Engine = create_engine(
            settings.database_url(),
            poolclass=NullPool,  # 풀 밖: connect()마다 새 DBAPI 커넥션, close()하면 실제로 끊는다
            isolation_level="AUTOCOMMIT",
            connect_args={
                "application_name": application_name or f"{settings.app_name}-leader",
                "connect_timeout": settings.db_connect_timeout_seconds,
                # 네트워크 단절을 빨리 감지 (libpq keepalive)
                "keepalives": 1,
                "keepalives_idle": 10,
                "keepalives_interval": 5,
                "keepalives_count": 3,
            },
        )
        self._conn: Connection | None = None

    @property
    def backend_pid(self) -> int | None:
        if self._conn is None:
            return None
        try:
            pid: int = self._conn.execute(text("SELECT pg_backend_pid()")).scalar_one()
        except SQLAlchemyError:
            return None
        return pid

    def try_acquire(self) -> bool:
        """비차단으로 잠금을 시도한다. 실패하면 전용 커넥션을 닫는다."""
        if self._conn is None:
            self._conn = self._engine.connect()
        try:
            got = bool(
                self._conn.execute(
                    text("SELECT pg_try_advisory_lock(:k)"), {"k": self.key}
                ).scalar_one()
            )
        except SQLAlchemyError:
            self._discard()
            raise
        if not got:
            self._discard()
        return got

    def is_held(self) -> bool:
        if self._conn is None:
            return False
        try:
            held = bool(
                self._conn.execute(_HELD_SQL, {"hi": self._hi, "lo": self._lo}).scalar_one()
            )
        except DBAPIError, SQLAlchemyError:
            self._discard()
            return False
        if not held:
            self._discard()
        return held

    def release(self) -> None:
        if self._conn is None:
            return
        try:
            self._conn.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": self.key})
        except SQLAlchemyError:
            pass
        self._discard()

    def dispose(self) -> None:
        self.release()
        self._engine.dispose()

    def _discard(self) -> None:
        conn, self._conn = self._conn, None
        if conn is not None:
            try:
                conn.invalidate()
                conn.close()
            except Exception:  # 이미 끊긴 커넥션
                logger.debug("leader connection close failed", exc_info=True)
