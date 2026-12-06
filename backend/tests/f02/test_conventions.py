"""규약 메타 테스트 (F-02 인수 조건 7, 범위 10·12).

- 실제 마이그레이션 결과(+ 테스트 샘플 테이블)는 규약을 지킨다.
- 규약을 어긴 테이블을 만들면 검사가 실패한다(검사가 실제로 잡는지 확인).
- 기업 이전 단계 테이블은 명시 목록으로만 예외.
"""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, text

from chz_crm.devtools.schema_conventions import check_schema_conventions
from chz_crm.models import target_metadata
from chz_crm.modules.integration.infrastructure.models import IntegrationRequest, OutboxEvent
from chz_crm.shared.db_roles import OWNER_ROLE
from chz_crm.shared.model import PRE_COMPANY_TABLES, CompanyScoped, Versioned

BAD_SCHEMA = "f02_bad"

COMMON = (
    "id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES public.company(id), created_at timestamptz NOT NULL, "
    "updated_at timestamptz NOT NULL, created_by uuid NOT NULL REFERENCES public.app_user(id), "
    "updated_by uuid NOT NULL REFERENCES public.app_user(id)"
)
#: `created_by`·`updated_by` → app_user FK 없는 공통 컬럼(보류 FK 동작 확인용)
COMMON_WITHOUT_USER_FK = (
    "id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES public.company(id), created_at timestamptz NOT NULL, "
    "updated_at timestamptz NOT NULL, created_by uuid NOT NULL, updated_by uuid NOT NULL"
)


def test_migrated_schema_and_samples_follow_conventions(admin_engine: Engine) -> None:
    with admin_engine.connect() as conn:
        assert check_schema_conventions(conn) == []


def test_queue_tables_are_registered_company_tables() -> None:
    assert set(target_metadata.tables) >= {"integration_request", "outbox_event"}
    assert issubclass(IntegrationRequest, CompanyScoped) and issubclass(
        IntegrationRequest, Versioned
    )
    assert issubclass(OutboxEvent, CompanyScoped) and not issubclass(OutboxEvent, Versioned)


def test_pre_company_exemptions_are_the_documented_list() -> None:
    assert PRE_COMPANY_TABLES == {
        "app_user",
        "user_session",
        "company_membership",
        "security_event",
        "currency",
        "login_throttle",  # F-04 설계 이탈(Architect 확정)
    }


@pytest.fixture
def bad_schema(admin_engine: Engine) -> Iterator[str]:
    ddl = [
        f"CREATE SCHEMA {BAD_SCHEMA}",
        f"CREATE TABLE {BAD_SCHEMA}.good_parent ({COMMON}, UNIQUE (company_id, id))",
        # 1. company_id 없음
        f"CREATE TABLE {BAD_SCHEMA}.no_company (id uuid PRIMARY KEY)",
        # 2. company_id NULL 허용
        f"CREATE TABLE {BAD_SCHEMA}.nullable_company (id uuid PRIMARY KEY, "
        "company_id uuid REFERENCES public.company(id), UNIQUE (company_id, id))",
        # 3. UNIQUE(company_id, id) 없음
        f"CREATE TABLE {BAD_SCHEMA}.no_company_unique ({COMMON})",
        # 4. company_id 없는 유일 제약
        f"CREATE TABLE {BAD_SCHEMA}.global_unique ({COMMON}, code text, UNIQUE (company_id, id), "
        "UNIQUE (code))",
        # 5. 단일 컬럼 FK (복합 FK 아님)
        f"CREATE TABLE {BAD_SCHEMA}.single_fk ({COMMON}, parent_id uuid "
        f"REFERENCES {BAD_SCHEMA}.good_parent(id), UNIQUE (company_id, id))",
        # 6. 정상 자식 (복합 FK)
        f"CREATE TABLE {BAD_SCHEMA}.good_child ({COMMON}, parent_id uuid NOT NULL, "
        "UNIQUE (company_id, id), FOREIGN KEY (company_id, parent_id) "
        f"REFERENCES {BAD_SCHEMA}.good_parent(company_id, id))",
        # 7. 기업 이전 단계 테이블: company_id 없어도 예외 (명시 목록)
        f"CREATE TABLE {BAD_SCHEMA}.app_user (id uuid PRIMARY KEY, email text UNIQUE)",
        # 8. 전역 테이블 참조 FK는 단일 컬럼이어도 된다
        f"CREATE TABLE {BAD_SCHEMA}.refs_global ({COMMON}, user_id uuid "
        f"REFERENCES {BAD_SCHEMA}.app_user(id), UNIQUE (company_id, id))",
        # 9. company_id → company FK 없음 (F-03)
        f"CREATE TABLE {BAD_SCHEMA}.no_company_fk (id uuid PRIMARY KEY, company_id uuid NOT NULL, "
        "UNIQUE (company_id, id))",
        # 10. created_by·updated_by → app_user FK 없음 (F-04)
        f"CREATE TABLE {BAD_SCHEMA}.no_user_fk (id uuid PRIMARY KEY, company_id uuid NOT NULL "
        "REFERENCES public.company(id), created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL, "
        "created_by uuid NOT NULL, updated_by uuid NOT NULL, UNIQUE (company_id, id))",
    ]
    with admin_engine.connect() as conn:
        for stmt in ddl:
            conn.execute(text(stmt))
    yield BAD_SCHEMA
    with admin_engine.connect() as conn:
        conn.execute(text(f"DROP SCHEMA {BAD_SCHEMA} CASCADE"))


def test_violations_are_detected(admin_engine: Engine, bad_schema: str) -> None:
    with admin_engine.connect() as conn:
        problems = check_schema_conventions(conn, schema=bad_schema, expected_owner=None)
    joined = "\n".join(problems)
    assert "no_company: company_id 컬럼 없음" in problems
    assert "nullable_company: company_id가 NULL 허용" in problems
    assert "no_company_unique: UNIQUE(company_id, id) 없음" in problems
    assert "global_unique: 유일 제약 ('code',)에 company_id 없음" in problems
    assert any(p.startswith("single_fk: FK ['parent_id']") for p in problems), joined
    assert "no_company_fk: FK company_id → company(id) 없음" in problems
    assert "no_user_fk: FK created_by → app_user(id) 없음" in problems, joined
    assert "no_user_fk: FK updated_by → app_user(id) 없음" in problems, joined
    # UNIQUE (code)는 company_id 선두 규칙도 어긴다 (F-02b)
    assert any(
        p.startswith("global_unique: 인덱스 ") and p.endswith("의 선두가 company_id가 아님")
        for p in problems
    ), joined
    for ok in ("good_parent", "good_child", "app_user", "refs_global"):
        assert not any(p.startswith(f"{ok}:") for p in problems), joined
    assert len(problems) == 9, joined


def test_owner_check_detects_tables_not_owned_by_crm_owner(
    admin_engine: Engine, bad_schema: str
) -> None:
    """관리자(슈퍼유저)가 만든 테이블 → 소유자 위반 (run_as_owner를 빠뜨린 마이그레이션)."""
    with admin_engine.connect() as conn:
        problems = check_schema_conventions(conn, schema=bad_schema)
    assert any(p.startswith("good_parent: 소유자가") and OWNER_ROLE in p for p in problems)


def test_migrated_schema_warns_only_for_deferred_foreign_keys(admin_engine: Engine) -> None:
    warnings: list[str] = []
    with admin_engine.connect() as conn:
        assert check_schema_conventions(conn, warnings=warnings) == []
    joined = "\n".join(warnings)
    assert not any("app_user" in w for w in warnings), joined  # F-04가 걸었다(0007)
    # V6 C-08(0017)이 integration_request.source_revision_id → quotation_revision을 걸어 보류 목록이 비었다
    assert not any("source_revision_id" in w for w in warnings), joined


# ---------------------------------------------------------------- F-02b: 인덱스 선두·보류 FK

IX_SCHEMA = "f02b_ix"
SAMPLE_EXEMPT = {
    "ix_q_claim": ("q", ("status", "next_attempt_at")),
    "ix_q_fake_claim": ("q", ("status", "next_attempt_at")),
}


@pytest.fixture
def index_schema(admin_engine: Engine) -> Iterator[str]:
    s = IX_SCHEMA
    ddl = [
        f"CREATE SCHEMA {s}",
        f"CREATE TABLE {s}.q ({COMMON_WITHOUT_USER_FK}, status text NOT NULL, code text, "
        "next_attempt_at timestamptz NOT NULL, UNIQUE (company_id, id), UNIQUE (code, company_id))",
        # 선두 company_id: 통과
        f"CREATE INDEX ix_q_company_status ON {s}.q (company_id, status)",
        # 선두가 company_id 아님: 실패
        f"CREATE INDEX ix_q_status ON {s}.q (status)",
        f"CREATE INDEX ix_q_lower_code ON {s}.q (lower(code))",
        # 허용 목록의 점유 부분 인덱스: 통과
        f"CREATE INDEX ix_q_claim ON {s}.q (status, next_attempt_at) WHERE status IN ('P', 'F')",
        # 허용 목록 이름이지만 부분 인덱스가 아님: 실패
        f"CREATE INDEX ix_q_fake_claim ON {s}.q (status, next_attempt_at)",
        # 보류 목록 개별 항목 (참조 테이블은 아직 없음)
        f"CREATE TABLE {s}.r ({COMMON_WITHOUT_USER_FK}, rev_id uuid NOT NULL, UNIQUE (company_id, id))",
    ]
    with admin_engine.connect() as conn:
        for stmt in ddl:
            conn.execute(text(stmt))
    yield s
    with admin_engine.connect() as conn:
        conn.execute(text(f"DROP SCHEMA {s} CASCADE"))


def test_index_leading_company_id_rule(admin_engine: Engine, index_schema: str) -> None:
    with admin_engine.connect() as conn:
        problems = check_schema_conventions(
            conn, schema=index_schema, expected_owner=None, exempt_indexes=SAMPLE_EXEMPT
        )
    joined = "\n".join(problems)
    assert "q: 인덱스 ix_q_status('status',)의 선두가 company_id가 아님" in problems, joined
    assert "q: 인덱스 ix_q_lower_code(None,)의 선두가 company_id가 아님" in problems, joined
    assert (
        "q: 인덱스 q_code_company_id_key('code', 'company_id')의 선두가 company_id가 아님"
        in problems
    ), joined
    assert any(
        p.startswith("q: 허용 목록 인덱스 ix_q_fake_claim의 형태가 다름") for p in problems
    ), joined
    # PK (id), UNIQUE(company_id, id), company_id 선두 인덱스, 허용 목록 점유 인덱스는 통과
    for ok in ("_pkey", "ix_q_company_status", "ix_q_claim("):
        assert not any(ok in p for p in problems), joined
    # 샘플 q·r은 app_user FK가 없다(보류 FK 동작 확인용) — F-04 뒤 그 누락은 실패로 따로 나온다
    assert len([p for p in problems if "인덱스" in p]) == 4, joined
    assert sorted(p for p in problems if "인덱스" not in p) == [
        "q: FK created_by → app_user(id) 없음",
        "q: FK updated_by → app_user(id) 없음",
        "r: FK created_by → app_user(id) 없음",
        "r: FK updated_by → app_user(id) 없음",
    ], joined


def test_index_outside_allowlist_fails_even_if_claim_shaped(
    admin_engine: Engine, index_schema: str
) -> None:
    """허용 목록은 이름 단위다: 같은 모양이어도 목록에 없는 이름이면 실패."""
    with admin_engine.connect() as conn:
        problems = check_schema_conventions(conn, schema=index_schema, expected_owner=None)
    assert (
        "q: 인덱스 ix_q_claim('status', 'next_attempt_at')의 선두가 company_id가 아님" in problems
    )


def test_deferred_foreign_keys_warn_and_others_fail(
    admin_engine: Engine, index_schema: str
) -> None:
    deferred = {
        ("*", "created_by"): ("app_user", "F-04"),
        ("r", "rev_id"): ("rev", "PHASE 3"),
    }
    warnings: list[str] = []
    with admin_engine.connect() as conn:
        problems = check_schema_conventions(
            conn,
            schema=index_schema,
            expected_owner=None,
            exempt_indexes=SAMPLE_EXEMPT,
            deferred_foreign_keys=deferred,
            warnings=warnings,
        )
    joined = "\n".join(problems + warnings)
    # 목록 안: 경고
    assert "q: 보류 FK created_by → app_user(id) 아직 없음 (F-04)" in warnings, joined
    assert "r: 보류 FK rev_id → rev 아직 없음 (PHASE 3)" in warnings, joined
    # 목록 밖(updated_by는 목록에서 뺐다): 실패
    assert "q: FK updated_by → app_user(id) 없음" in problems, joined
    assert "r: FK updated_by → app_user(id) 없음" in problems, joined
    assert not any("created_by" in p for p in problems), joined
