"""F-06 감사 로그 (backend-risk-review §10.3 F-06 인수 조건 1·2·3, 추가: RLS·방식 A).

판정 쿼리는 런타임 역할(crm_app·crm_worker)로 실행한다. 관리자 접속은 "실제로 남은 행 수" 확인에만 쓴다.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy import Engine, select, text
from sqlalchemy.exc import DBAPIError

from chz_crm.shared.audit import (
    AUDIT_CATALOG,
    ActorType,
    AuditContext,
    AuditError,
    AuditLog,
    AuditLogImmutable,
    UnknownAuditAction,
    record_audit,
)
from chz_crm.shared.clock import FrozenClock
from chz_crm.shared.context import trace_id_var
from chz_crm.shared.db import Database
from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContextMissing, set_db_company_context
from chz_crm.shared.uow import Rejected, RejectionScopeViolation
from tests.f06.conftest import Companies, UowFactory, admin_audit_count, audit_rows
from tests.f06.sample_models import (
    ARCHIVE,
    CREATE,
    EXPIRE,
    SAMPLE_CATALOG,
    UPDATE,
    SampleAccount,
    SampleExpiry,
)

INSUFFICIENT_PRIVILEGE = "42501"


def create_account(make: UowFactory, companies: Companies, **values: object) -> UUID:
    def fn(s):  # type: ignore[no-untyped-def]
        acc = SampleAccount(name="가상 고객", **values)
        s.add(acc)
        record_audit(s, CREATE, acc, catalog=SAMPLE_CATALOG)
        return acc.id

    result: UUID = make(companies.a).run(fn)
    return result


# ------------------------------------------------------------------ 인수 조건 1: 변경 필드만, 민감 필드 제외


def test_update_records_only_changed_fields_as_old_new(
    uow: UowFactory, companies: Companies
) -> None:
    acc_id = create_account(uow, companies, status="ACTIVE", credit_limit=Decimal("100.0000"))

    def update(s):  # type: ignore[no-untyped-def]
        acc = s.get(SampleAccount, acc_id)
        acc.name = "가상 고객(수정)"
        acc.credit_limit = Decimal("250.5000")
        acc.status = "ACTIVE"  # 같은 값으로 다시 넣음 → 변경 아님
        record_audit(s, UPDATE, acc, catalog=SAMPLE_CATALOG)

    uow(companies.a).run(update)
    rows = audit_rows(uow, companies.a, acc_id)
    assert [r.action for r in rows] == [CREATE.name, UPDATE.name]
    assert rows[1].changes == {
        "name": ["가상 고객", "가상 고객(수정)"],
        "credit_limit": ["100.0000", "250.5000"],  # Decimal은 문자열(ADR-008)
    }
    assert rows[1].entity_type == "f06_sample_account" and rows[1].entity_id == acc_id


def test_sensitive_and_entity_excluded_fields_are_never_recorded(
    uow: UowFactory, companies: Companies
) -> None:
    acc_id = create_account(
        uow, companies, password_hash="argon2$x", api_token="tok-1", internal_note="메모"
    )

    def update(s):  # type: ignore[no-untyped-def]
        acc = s.get(SampleAccount, acc_id)
        acc.password_hash = "argon2$y"
        acc.api_token = "tok-2"
        acc.internal_note = "메모2"
        acc.status = "ARCHIVED"
        record_audit(
            s,
            ARCHIVE,
            acc,
            context=AuditContext(reason="중복", extra={"csrf_token": "x", "source": "screen"}),
            catalog=SAMPLE_CATALOG,
        )

    uow(companies.a).run(update)
    create_row, archive_row = audit_rows(uow, companies.a, acc_id)
    for row in (create_row, archive_row):
        for key in ("password_hash", "api_token", "internal_note", "id", "company_id", "version"):
            assert key not in row.changes, (row.action, key)
    assert create_row.changes["name"] == [None, "가상 고객"]
    assert archive_row.changes == {"status": ["ACTIVE", "ARCHIVED"]}
    assert archive_row.context == {"reason": "중복", "source": "screen"}  # 민감 키 csrf_token 제외


def test_changes_survive_intermediate_flush(uow: UowFactory, companies: Companies) -> None:
    """변경 뒤 기록 전에 (자동)flush가 일어나도 이전 값을 잃지 않는다. 여러 번 바꾸면 처음 → 마지막."""
    acc_id = create_account(uow, companies)

    def update(s):  # type: ignore[no-untyped-def]
        acc = s.get(SampleAccount, acc_id)
        acc.name = "중간 값"
        s.flush()
        s.execute(select(SampleAccount.id))  # 조회(자동 flush 경로)
        acc.name = "최종 값"
        s.flush()
        record_audit(s, UPDATE, acc, catalog=SAMPLE_CATALOG)

    uow(companies.a).run(update)
    assert audit_rows(uow, companies.a, acc_id)[-1].changes == {"name": ["가상 고객", "최종 값"]}


def test_explicit_changes_for_non_orm_target_apply_same_exclusions(
    uow: UowFactory, companies: Companies
) -> None:
    target = new_id()
    uow(companies.a).run(
        lambda s: record_audit(
            s,
            UPDATE,
            entity_id=target,
            changes={"status": ("A", "B"), "session_token": ("t1", "t2"), "same": (1, 1)},
            catalog=SAMPLE_CATALOG,
        )
    )
    (row,) = audit_rows(uow, companies.a, target)
    assert row.changes == {"status": ["A", "B"]}


def test_actor_trace_context_and_clock_time(
    uow: UowFactory, companies: Companies, clock: FrozenClock
) -> None:
    token = trace_id_var.set("a" * 32)
    try:
        acc_id = create_account(uow, companies)
    finally:
        trace_id_var.reset(token)

    def system_update(s):  # type: ignore[no-untyped-def]
        acc = s.get(SampleAccount, acc_id)
        acc.status = "INACTIVE"
        record_audit(
            s,
            UPDATE,
            acc,
            actor_type=ActorType.SYSTEM,
            context=AuditContext(request_ref="REQ-1", ip="203.0.113.7"),
            trace_id="b" * 32,
            catalog=SAMPLE_CATALOG,
        )

    uow(companies.a).run(system_update)
    created, updated = audit_rows(uow, companies.a, acc_id)
    assert created.actor_type == "USER" and created.trace_id == "a" * 32
    assert updated.actor_type == "SYSTEM" and updated.trace_id == "b" * 32
    assert updated.actor_user_id == companies.a.user_id
    assert updated.context == {"request_ref": "REQ-1", "ip": "203.0.113.7"}
    assert created.occurred_at == updated.occurred_at == clock.now()


# ------------------------------------------------------------------ 인수 조건 2: 롤백이면 감사도 없다


def test_business_rollback_leaves_no_audit(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    class Boom(Exception):
        pass

    def fn(s):  # type: ignore[no-untyped-def]
        acc = SampleAccount(name="롤백될 고객")
        s.add(acc)
        record_audit(s, CREATE, acc, catalog=SAMPLE_CATALOG)
        s.flush()  # 감사 행이 DB까지 내려간 뒤에도
        raise Boom

    with pytest.raises(Boom):
        uow(companies.a).run(fn)
    assert admin_audit_count(admin_engine, companies.a.company_id) == 0
    assert audit_rows(uow, companies.a) == []


# ------------------------------------------------------------------ 인수 조건 3: 추가 전용 (런타임 역할 접속)


@pytest.mark.parametrize("which", ["app", "worker"])
@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE audit_log SET action = 'x.y'",
        "DELETE FROM audit_log",
        "TRUNCATE audit_log",
    ],
)
def test_runtime_roles_cannot_update_or_delete_audit_log(
    which: str,
    statement: str,
    app_database: Database,
    worker_database: Database,
    uow: UowFactory,
    companies: Companies,
    admin_engine: Engine,
) -> None:
    create_account(uow, companies)
    engine = (app_database if which == "app" else worker_database).engine
    with engine.connect() as conn:
        assert conn.execute(text("SELECT current_user")).scalar_one() == f"crm_{which}"
        conn.rollback()
        with conn.begin():
            set_db_company_context(conn, companies.a.company_id)
            with pytest.raises(DBAPIError) as exc:
                conn.execute(text(statement))
    assert exc.value.orig.sqlstate == INSUFFICIENT_PRIVILEGE  # type: ignore[union-attr]
    assert admin_audit_count(admin_engine, companies.a.company_id) == 1


@pytest.mark.parametrize("which", ["app", "worker"])
def test_runtime_roles_can_insert_and_read_audit_log(
    which: str,
    app_database: Database,
    worker_database: Database,
    companies: Companies,
    clock: FrozenClock,
) -> None:
    db = app_database if which == "app" else worker_database
    target = new_id()
    db.unit_of_work(now=clock.now(), tenant=companies.a).run(
        lambda s: record_audit(
            s, UPDATE, entity_id=target, changes={"x": (1, 2)}, catalog=SAMPLE_CATALOG
        )
    )
    rows = db.unit_of_work(now=clock.now(), tenant=companies.a).run(
        lambda s: list(s.scalars(select(AuditLog).where(AuditLog.entity_id == target)))
    )
    assert len(rows) == 1


def test_orm_guards_direct_insert_update_and_delete(uow: UowFactory, companies: Companies) -> None:
    acc_id = create_account(uow, companies)

    def direct_insert(s):  # type: ignore[no-untyped-def]
        s.add(
            AuditLog(
                occurred_at=uow(None).now,
                actor_user_id=companies.a.user_id,
                actor_type="USER",
                action=UPDATE.name,
                entity_type="f06_sample_account",
                entity_id=acc_id,
                changes={},
                context={},
            )
        )
        s.flush()

    with pytest.raises(AuditError, match="record_audit"):
        uow(companies.a).run(direct_insert)

    def modify(s):  # type: ignore[no-untyped-def]
        row = s.scalars(select(AuditLog).where(AuditLog.entity_id == acc_id)).one()
        row.action = "x.y"
        s.flush()

    with pytest.raises(AuditLogImmutable):
        uow(companies.a).run(modify)

    def delete(s):  # type: ignore[no-untyped-def]
        s.delete(s.scalars(select(AuditLog).where(AuditLog.entity_id == acc_id)).one())
        s.flush()

    with pytest.raises(AuditLogImmutable):
        uow(companies.a).run(delete)
    assert len(audit_rows(uow, companies.a, acc_id)) == 1


# ------------------------------------------------------------------ 행위 목록 위반


def test_unregistered_action_name_fails(uow: UowFactory, companies: Companies) -> None:
    def fn(s):  # type: ignore[no-untyped-def]
        acc = SampleAccount(name="x")
        s.add(acc)
        record_audit(s, "f06_sample_account.delete_everything", acc, catalog=SAMPLE_CATALOG)

    with pytest.raises(UnknownAuditAction):
        uow(companies.a).run(fn)
    # 업무 목록(AUDIT_CATALOG)에는 샘플 행위가 없다 → 기본 목록으로 기록하면 실패
    assert CREATE.name not in AUDIT_CATALOG

    def default_catalog(s):  # type: ignore[no-untyped-def]
        acc = SampleAccount(name="x")
        s.add(acc)
        record_audit(s, CREATE, acc)

    with pytest.raises(UnknownAuditAction):
        uow(companies.a).run(default_catalog)


def test_entity_must_match_declared_entity_type(uow: UowFactory, companies: Companies) -> None:
    acc_id = create_account(uow, companies)

    def fn(s):  # type: ignore[no-untyped-def]
        exp = SampleExpiry(account_id=acc_id)
        s.add(exp)
        record_audit(s, UPDATE, exp, catalog=SAMPLE_CATALOG)

    with pytest.raises(AuditError, match="선언"):
        uow(companies.a).run(fn)


def test_audit_requires_company_context(uow: UowFactory) -> None:
    with pytest.raises(TenantContextMissing):
        uow(None).run(
            lambda s: record_audit(
                s, UPDATE, entity_id=new_id(), changes={}, catalog=SAMPLE_CATALOG
            )
        )


# ------------------------------------------------------------------ 추가: RLS


def test_other_company_cannot_see_or_write_audit_log(
    uow: UowFactory, companies: Companies, app_database: Database
) -> None:
    acc_id = create_account(uow, companies)
    assert len(audit_rows(uow, companies.a, acc_id)) == 1
    assert audit_rows(uow, companies.b, acc_id) == []  # ORM 자동 필터 + RLS
    # 직접 SQL(자동 필터 없음)로도 B 컨텍스트에서는 A의 행이 보이지 않는다 = RLS
    with app_database.engine.connect() as conn, conn.begin():
        set_db_company_context(conn, companies.b.company_id)
        seen = conn.execute(
            text("SELECT count(*) FROM audit_log WHERE entity_id = :e"), {"e": acc_id}
        ).scalar_one()
        assert seen == 0
        with pytest.raises(DBAPIError) as exc:  # A 기업 값으로 삽입 → WITH CHECK 위반
            conn.execute(
                text(
                    "INSERT INTO audit_log (id, company_id, created_at, updated_at, created_by, "
                    "updated_by, occurred_at, actor_user_id, actor_type, action, entity_type, "
                    "entity_id, changes, context) VALUES (:id, :c, :t, :t, :u, :u, :t, :u, 'USER', "
                    "'x.y', 'x', :e, '{}', '{}')"
                ),
                {
                    "id": new_id(),
                    "c": companies.a.company_id,
                    "t": uow(None).now,
                    "u": companies.b.user_id,
                    "e": acc_id,
                },
            )
    assert exc.value.orig.sqlstate == INSUFFICIENT_PRIVILEGE  # type: ignore[union-attr]


# ------------------------------------------------------------------ 추가: 거부 + 커밋 (rules §5 방식 A)


def test_rejected_commit_keeps_fact_record_and_its_audit(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    acc_id = create_account(uow, companies)

    def submit_expired(s):  # type: ignore[no-untyped-def]
        acc = s.get(SampleAccount, acc_id)
        s.add(SampleExpiry(account_id=acc.id))  # 만료 이력(사실 기록)
        record_audit(s, EXPIRE, entity_id=acc.id, changes={}, catalog=SAMPLE_CATALOG)
        return Rejected("SAMPLE_EXPIRED")

    result = uow(companies.a).run(submit_expired)
    assert isinstance(result, Rejected)
    assert [r.action for r in audit_rows(uow, companies.a, acc_id)] == [CREATE.name, EXPIRE.name]
    assert admin_audit_count(admin_engine, companies.a.company_id) == 2


def test_rejected_commit_rejects_audit_of_non_fact_action(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    """거부 + 커밋에서 남을 수 있는 감사는 commit_on_rejection 행위뿐("만료 이력과 그 Audit뿐")."""
    acc_id = create_account(uow, companies)

    def fn(s):  # type: ignore[no-untyped-def]
        s.add(SampleExpiry(account_id=acc_id))
        record_audit(s, UPDATE, entity_id=acc_id, changes={"a": (1, 2)}, catalog=SAMPLE_CATALOG)
        return Rejected("SAMPLE_EXPIRED")

    with pytest.raises(RejectionScopeViolation, match="AuditLog"):
        uow(companies.a).run(fn)
    assert admin_audit_count(admin_engine, companies.a.company_id) == 1  # 생성 감사만


def test_rejected_without_effects_rolls_back_audit(
    uow: UowFactory, companies: Companies, admin_engine: Engine
) -> None:
    acc_id = create_account(uow, companies)

    def fn(s):  # type: ignore[no-untyped-def]
        record_audit(s, EXPIRE, entity_id=acc_id, changes={}, catalog=SAMPLE_CATALOG)
        return Rejected("NOPE", effects_committed=False)

    uow(companies.a).run(fn)
    assert admin_audit_count(admin_engine, companies.a.company_id) == 1
