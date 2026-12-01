"""인수 조건 2·3·4: 전송 멱등 (rules §7 T-3, api §8).

2. 같은 키·같은 요청 → 저장된 응답 재생, 새 기록 없음. 같은 키·다른 본문 → 422.
3. 같은 키 요청 2건이 **독립 커넥션 2개로 실제 경쟁**해도 업무 변경은 한 번.
   대기 상한 초과 → 409 `IDEMPOTENCY_IN_PROGRESS`. `lock_timeout`은 멱등 구간 밖 잠금 대기에 적용되지 않음(M-3).
4. 롤백된 요청의 키는 다시 쓸 수 있다. 재생할 때 권한을 다시 검사한다.
+ 거부 + 커밋(rules §5 방식 A)은 키에 묶지 않는다, 만료 기록은 재생하지 않는다, 정리 함수.
"""

from __future__ import annotations

import threading
import time
from datetime import timedelta
from typing import Any

import httpx
from sqlalchemy import Engine, text

from chz_crm.shared import idempotency
from chz_crm.shared.idempotency import IdempotencyRecord
from chz_crm.shared.lock_timeout import current_lock_timeout, lock_timeout_window
from chz_crm.shared.tenancy import set_db_company_context
from tests.f07.conftest import APP_NAME, AppFactory, F07App, Tenants, count_rows, item_body

ITEMS = "/api/v1/f07/items"


def _post(client: Any, tenants: Tenants, key: str | None, body: dict[str, Any]) -> httpx.Response:
    headers = dict(tenants.a.headers)
    if key is not None:
        headers["Idempotency-Key"] = key
    return client.post(ITEMS, json=body, headers=headers)  # type: ignore[no-any-return]


def _records(admin: Engine, tenants: Tenants, key: str) -> list[dict[str, Any]]:
    with admin.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT status, response_status, request_hash FROM idempotency_record "
                "WHERE company_id = :c AND idem_key = :k"
            ),
            {"c": tenants.a.ctx.company_id, "k": key},
        ).mappings()
        return [dict(r) for r in rows]


# ------------------------------------------------------------------ 인수 조건 2


def test_same_key_same_request_replays_without_new_record(
    f07: F07App, tenants: Tenants, admin_engine: Engine
) -> None:
    first = _post(f07.client, tenants, "key-1", item_body())
    assert first.status_code == 201
    second = _post(f07.client, tenants, "key-1", item_body())

    assert second.status_code == 201
    assert second.json() == first.json()
    assert second.headers["ETag"] == first.headers["ETag"]
    assert second.headers["Location"] == first.headers["Location"]
    assert f07.hooks.executed == 1
    assert count_rows(admin_engine, "f07_sample_item", tenants.a.ctx.company_id) == 1
    records = _records(admin_engine, tenants, "key-1")
    assert len(records) == 1 and records[0]["status"] == "COMPLETED"
    assert records[0]["response_status"] == 201


def test_same_key_different_body_is_422(
    f07: F07App, tenants: Tenants, admin_engine: Engine
) -> None:
    assert _post(f07.client, tenants, "key-2", item_body()).status_code == 201
    res = _post(f07.client, tenants, "key-2", item_body(name="다른 이름"))
    assert res.status_code == 422
    assert res.json()["code"] == "IDEMPOTENCY_KEY_REUSED"
    assert f07.hooks.executed == 1
    assert count_rows(admin_engine, "f07_sample_item", tenants.a.ctx.company_id) == 1


def test_key_is_scoped_by_company_and_user(f07: F07App, tenants: Tenants) -> None:
    """(company_id, user_id, key): 다른 기업의 같은 키는 별개다."""
    assert _post(f07.client, tenants, "shared-key", item_body()).status_code == 201
    res = f07.client.post(
        ITEMS, json=item_body(), headers={**tenants.b.headers, "Idempotency-Key": "shared-key"}
    )
    assert res.status_code == 201
    assert f07.hooks.executed == 2


def test_key_format_and_required(f07: F07App, tenants: Tenants) -> None:
    bad = _post(f07.client, tenants, "has space", item_body())
    assert bad.status_code == 400 and bad.json()["code"] == "BAD_REQUEST"
    too_long = _post(f07.client, tenants, "k" * 201, item_body())
    assert too_long.status_code == 400

    item_id = _post(f07.client, tenants, None, item_body()).json()["id"]
    url = f"{ITEMS}/{item_id}/actions/needs-key"
    missing = f07.client.post(url, headers=tenants.a.headers)
    assert missing.status_code == 400
    assert missing.json()["code"] == "IDEMPOTENCY_KEY_REQUIRED"
    ok = f07.client.post(url, headers={**tenants.a.headers, "Idempotency-Key": "nk-1"})
    assert ok.status_code == 200


# ------------------------------------------------------------------ 인수 조건 4


def test_rolled_back_request_frees_the_key(
    f07: F07App, tenants: Tenants, admin_engine: Engine
) -> None:
    failed = _post(f07.client, tenants, "key-4", item_body(fail=True))
    assert failed.status_code == 409 and failed.json()["code"] == "SAMPLE_REJECTED"
    assert _records(admin_engine, tenants, "key-4") == []  # 롤백으로 IN_PROGRESS 행도 사라짐

    # 입력을 고쳐 같은 키로 다시 → 처음 요청처럼 처리(422 아님)
    fixed = _post(f07.client, tenants, "key-4", item_body())
    assert fixed.status_code == 201
    assert f07.hooks.executed == 1


def test_validation_error_does_not_bind_key(f07: F07App, tenants: Tenants) -> None:
    bad = _post(f07.client, tenants, "key-4b", item_body(quantity=1.25))
    assert bad.status_code == 422 and bad.json()["code"] == "VALIDATION_ERROR"
    assert _post(f07.client, tenants, "key-4b", item_body()).status_code == 201


def test_replay_rechecks_permission(f07: F07App, tenants: Tenants) -> None:
    assert _post(f07.client, tenants, "key-perm", item_body()).status_code == 201
    f07.hooks.log.clear()
    f07.hooks.deny_users.add(tenants.a.ctx.user_id)

    res = _post(f07.client, tenants, "key-perm", item_body())
    assert res.status_code == 403
    assert f07.hooks.log == ["authorize:replay"]  # 재생 경로에서 권한을 다시 부름, 실행 없음


# ------------------------------------------------------------------ 거부 + 커밋 (rules §5 방식 A, T-3)


def test_rejected_commit_deletes_in_progress_row(
    f07: F07App, tenants: Tenants, admin_engine: Engine
) -> None:
    created = _post(f07.client, tenants, None, item_body()).json()
    f07.hooks.log.clear()
    url = f"{ITEMS}/{created['id']}/actions/expire"
    headers = {**tenants.a.headers, "Idempotency-Key": "key-exp"}

    first = f07.client.post(url, headers=headers)
    assert first.status_code == 409 and first.json()["code"] == "SAMPLE_EXPIRED"
    assert (
        count_rows(admin_engine, "f07_sample_fact", tenants.a.ctx.company_id) == 1
    )  # 사실 기록 커밋
    assert _records(admin_engine, tenants, "key-exp") == []  # 키에 묶지 않음

    again = f07.client.post(url, headers=headers)  # 같은 키 → 처음 요청처럼 다시 처리
    assert again.status_code == 409 and again.json()["code"] == "SAMPLE_EXPIRED"
    assert f07.hooks.log.count("execute") == 2
    assert count_rows(admin_engine, "f07_sample_fact", tenants.a.ctx.company_id) == 1


# ------------------------------------------------------------------ 만료·정리


def test_expired_record_is_not_replayed(
    f07: F07App, tenants: Tenants, clock: Any, admin_engine: Engine
) -> None:
    assert _post(f07.client, tenants, "key-old", item_body()).status_code == 201
    clock.advance(timedelta(hours=24, seconds=1))
    res = _post(f07.client, tenants, "key-old", item_body())
    assert res.status_code == 201
    assert f07.hooks.executed == 2  # 보존(24시간)이 지나면 새 요청으로 처리
    assert len(_records(admin_engine, tenants, "key-old")) == 1


# ------------------------------------------------------------------ 인수 조건 3: 실제 경쟁


def _wait_for_lock_waiter(admin: Engine, timeout: float = 10.0) -> None:
    """같은 앱의 다른 백엔드가 잠금(유일 인덱스)에서 기다리기 시작할 때까지."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        with admin.connect() as conn:
            waiting = conn.execute(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE application_name = :n "
                    "AND datname = current_database() AND wait_event_type = 'Lock'"
                ),
                {"n": APP_NAME},
            ).scalar_one()
        if waiting:
            return
        time.sleep(0.05)
    raise AssertionError("두 번째 요청이 잠금 대기에 들어가지 않았다")


def _in_thread(fn: Any) -> tuple[threading.Thread, dict[str, Any]]:
    box: dict[str, Any] = {}

    def run() -> None:
        t0 = time.monotonic()
        box["res"] = fn()
        box["elapsed"] = time.monotonic() - t0

    th = threading.Thread(target=run, daemon=True)
    th.start()
    return th, box


def test_concurrent_same_key_changes_business_once(
    f07: F07App, tenants: Tenants, admin_engine: Engine
) -> None:
    f07.hooks.execute_gate = threading.Event()
    client_a, client_b = f07.new_client(), f07.new_client()

    th_a, box_a = _in_thread(lambda: _post(client_a, tenants, "race-1", item_body()))
    assert f07.hooks.execute_started.wait(10), "첫 요청이 실행 단계에 들어가지 않았다"
    # 첫 요청은 IN_PROGRESS를 넣고(미커밋) 실행 단계에서 멈춰 있다.
    th_b, box_b = _in_thread(lambda: _post(client_b, tenants, "race-1", item_body()))
    _wait_for_lock_waiter(admin_engine)  # 두 번째 요청: 유일 인덱스에서 대기 중(독립 커넥션)

    f07.hooks.execute_gate.set()  # 첫 요청 커밋 → 두 번째는 23505 → 새 트랜잭션에서 재생
    th_a.join(15)
    th_b.join(15)

    res_a, res_b = box_a["res"], box_b["res"]
    assert res_a.status_code == 201, res_a.text
    assert res_b.status_code == 201, res_b.text
    assert res_b.json() == res_a.json()
    assert f07.hooks.executed == 1  # 업무 변경은 한 번
    assert count_rows(admin_engine, "f07_sample_item", tenants.a.ctx.company_id) == 1
    assert len(_records(admin_engine, tenants, "race-1")) == 1


def test_concurrent_same_key_after_rollback_proceeds(
    f07: F07App, tenants: Tenants, admin_engine: Engine
) -> None:
    """앞 요청이 롤백되면 기다리던 요청은 삽입에 성공해 처음부터 진행한다."""
    f07.hooks.execute_gate = threading.Event()
    client_a, client_b = f07.new_client(), f07.new_client()

    th_a, box_a = _in_thread(lambda: _post(client_a, tenants, "race-2", item_body(fail=True)))
    assert f07.hooks.execute_started.wait(10)
    th_b, box_b = _in_thread(lambda: _post(client_b, tenants, "race-2", item_body()))
    _wait_for_lock_waiter(admin_engine)
    f07.hooks.execute_gate.set()
    th_a.join(15)
    th_b.join(15)

    assert box_a["res"].status_code == 409
    assert box_b["res"].status_code == 201
    assert f07.hooks.executed == 1
    assert count_rows(admin_engine, "f07_sample_item", tenants.a.ctx.company_id) == 1


def test_wait_limit_exceeded_is_409_in_progress(
    make_f07_app: AppFactory, tenants: Tenants, admin_engine: Engine
) -> None:
    f07 = make_f07_app(lock_timeout_ms=300)
    f07.hooks.execute_gate = threading.Event()
    client_a, client_b = f07.new_client(), f07.new_client()

    th_a, box_a = _in_thread(lambda: _post(client_a, tenants, "slow-1", item_body()))
    assert f07.hooks.execute_started.wait(10)
    res_b = _post(client_b, tenants, "slow-1", item_body())  # 300ms 대기 후 55P03 → 409

    assert res_b.status_code == 409, res_b.text
    assert res_b.json()["code"] == "IDEMPOTENCY_IN_PROGRESS"
    assert res_b.json()["nextAction"] == "RETRY_LATER"

    f07.hooks.execute_gate.set()
    th_a.join(15)
    assert box_a["res"].status_code == 201
    # 잠시 뒤 같은 키 재시도 → 첫 응답 재생
    res_c = _post(f07.client, tenants, "slow-1", item_body())
    assert res_c.status_code == 201 and res_c.json() == box_a["res"].json()
    assert f07.hooks.executed == 1


def test_lock_timeout_not_applied_outside_idempotency_window(
    make_f07_app: AppFactory, tenants: Tenants, app_engine: Engine
) -> None:
    """멱등 구간 상한(300ms)이 뒤 단계의 업무 행 잠금 대기(1.2초)를 끊지 않는다 (M-3)."""
    f07 = make_f07_app(lock_timeout_ms=300)
    item = _post(f07.client, tenants, None, item_body()).json()

    holder = app_engine.connect()  # crm_app 역할의 다른 트랜잭션이 대상 행을 잠그고 있다
    tx = holder.begin()
    set_db_company_context(holder, tenants.a.ctx.company_id)  # RLS: 같은 기업 컨텍스트
    holder.execute(
        text("SELECT 1 FROM f07_sample_item WHERE id = :id FOR UPDATE"), {"id": item["id"]}
    )
    th, box = _in_thread(
        lambda: f07.new_client().post(
            f"{ITEMS}/{item['id']}/actions/rename",
            json={"name": "잠금 뒤"},
            headers={**tenants.a.headers, "If-Match": '"1"', "Idempotency-Key": "lt-1"},
        )
    )
    time.sleep(1.2)
    tx.commit()
    holder.close()
    th.join(15)

    res = box["res"]
    assert res.status_code == 200, res.text  # 409/55P03이 아니다
    assert box["elapsed"] >= 1.0
    assert f07.hooks.lock_timeout_seen == ["0"]  # 실행 단계의 lock_timeout은 기본값(0)으로 복원됨


def test_lock_timeout_window_is_scoped(f07: F07App, tenants: Tenants, clock: Any) -> None:
    def fn(session: Any) -> list[str]:
        seen = [current_lock_timeout(session)]
        with lock_timeout_window(session, 300):
            seen.append(current_lock_timeout(session))
        seen.append(current_lock_timeout(session))
        return seen

    seen = f07.database.unit_of_work(now=clock.now(), tenant=tenants.a.ctx).run(fn)
    assert seen == ["0", "300ms", "0"]


def test_record_model_constraints(f07: F07App, tenants: Tenants, clock: Any) -> None:
    """COMPLETED 행은 응답 상태가 있어야 한다(CHECK)."""
    from sqlalchemy.exc import IntegrityError

    def fn(session: Any) -> None:
        session.add(
            IdempotencyRecord(
                user_id=tenants.a.ctx.user_id,
                idem_key="ck",
                request_hash="0" * 64,
                status="COMPLETED",
                expires_at=clock.now(),
            )
        )
        session.flush()

    try:
        f07.database.unit_of_work(now=clock.now(), tenant=tenants.a.ctx).run(fn)
    except IntegrityError as exc:
        assert "ck_idempotency_record_completed_response" in str(exc)
    else:
        raise AssertionError("CHECK 제약이 동작하지 않았다")


def test_only_allowlisted_response_headers_are_stored(
    f07: F07App, tenants: Tenants, clock: Any
) -> None:
    """response_headers에는 허용 목록(ETag, Location)만 저장한다."""

    def fn(session: Any) -> dict[str, str] | None:
        record = idempotency.begin(
            session,
            user_id=tenants.a.ctx.user_id,
            key="hdr-1",
            request_hash="0" * 64,
            now=clock.now(),
            retention=timedelta(hours=24),
            lock_timeout_ms=1000,
        )
        idempotency.complete(
            session,
            record,
            status=201,
            body={"ok": True},
            headers={
                "ETag": '"1"',
                "Location": "/x/1",
                "Set-Cookie": "session=secret",
                "X-Trace-Id": "abc",
                "Content-Type": "application/json",
            },
            resource_ref=None,
        )
        return record.response_headers

    stored = f07.database.unit_of_work(now=clock.now(), tenant=tenants.a.ctx).run(fn)
    assert stored == {"ETag": '"1"', "Location": "/x/1"}
    assert idempotency.STORED_RESPONSE_HEADERS == frozenset({"ETag", "Location"})
