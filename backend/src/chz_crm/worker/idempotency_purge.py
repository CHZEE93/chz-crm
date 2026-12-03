"""멱등 기록 만료 정리 (rules §7 "보존 24시간, 일 1회 정리", 방식 (a) 확정 — F-07).

crm_worker가 기업 컨텍스트 없이 `idempotency_record`의 **만료된 행만** 지운다. 근거는 DB 정책
`worker_purge_select`·`worker_purge_delete` (`USING (expires_at < now())`, crm_worker 전용, 이 테이블에만).

**sentinel 컨텍스트 (설계 이탈 — Architect 검수 필요, 2026-12-01 잠정 승인)**: 기업 정책 `tenant_isolation`
(TO PUBLIC)은 Worker 정책과 OR로 합쳐져 행마다 `current_setting('app.company_id')::uuid`를 평가한다.
컨텍스트가 없으면 42704(첫 사용 세션)·22P02(풀 재사용 커넥션)로 실패한다(F-07 재현). 그래서 이 정리 트랜잭션에서만
`app.company_id`를 nil UUID로 설정한다 — 기업 정책은 오류 없이 거짓이 되고(`company.id`는 CHECK로 nil 불가),
Worker 정책이 허용한 만료 행만 보인다.

- sentinel 상수와 설정 코드는 **이 모듈에만** 있다. 일반 헬퍼(`set_db_company_context`)는 nil을 거부하고,
  정적 테스트가 다른 파일의 nil UUID 사용을 잡는다.
- 한 트랜잭션은 **삭제 한 번만** 하고 끝낸다(다른 업무 조회 없음). 배치 상한(`batch_size`)씩, 최대
  `max_batches`번 반복한다.
- 앱 Clock의 `now`도 조건에 넣는다(DB 정책 + 앱 시각 둘 다 만료여야 지운다).
"""

from __future__ import annotations

import logging
from datetime import datetime
from uuid import UUID

from sqlalchemy import Engine, text

logger = logging.getLogger("chz_crm.worker.idempotency_purge")

#: 정리 트랜잭션 전용 sentinel. 어떤 기업 id도 될 수 없다(company CHECK ck_company_id_not_nil).
_PURGE_SENTINEL_COMPANY = UUID(int=0)

_DELETE_BATCH = text(
    "DELETE FROM idempotency_record WHERE id IN ("
    "SELECT id FROM idempotency_record WHERE expires_at < :now "
    "ORDER BY expires_at, id LIMIT :limit)"
)


def purge_batch(engine: Engine, *, now: datetime, batch_size: int) -> int:
    """만료 기록을 최대 `batch_size`건 지운다(트랜잭션 1건). 지운 수를 돌려준다."""
    with engine.begin() as conn:
        conn.execute(
            text("SELECT set_config('app.company_id', :sentinel, true)"),
            {"sentinel": str(_PURGE_SENTINEL_COMPANY)},
        )
        result = conn.execute(_DELETE_BATCH, {"now": now, "limit": batch_size})
        return int(result.rowcount or 0)


def purge_expired_records(
    engine: Engine, *, now: datetime, batch_size: int, max_batches: int
) -> int:
    """배치를 반복해 만료 기록을 지운다. 배치가 덜 차면 멈춘다. 총 삭제 수를 돌려준다."""
    total = 0
    for _ in range(max_batches):
        deleted = purge_batch(engine, now=now, batch_size=batch_size)
        total += deleted
        if deleted < batch_size:
            break
    logger.info(
        "idempotency purge",
        extra={"fields": {"event": "worker.idempotency_purge", "deleted": total}},
    )
    return total
