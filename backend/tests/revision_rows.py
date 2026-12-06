"""테스트용 최소 견적 개정 행 (가상 데이터).

`integration_request.source_revision_id → quotation_revision` FK(0017, V6 C-08) 뒤로 큐 테이블 테스트는 실제 개정 행이
필요하다. 시드 경로와 같이 crm_owner + 그 기업 컨텍스트로 구성원·파이프라인·고객·기회·견적·개정을 한 번에 넣는다
(업무 규칙과 무관한 저장 구조만 — 업무 경로는 tests/quotation).
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import Engine, text

from chz_crm.shared.model import new_id
from chz_crm.shared.tenancy import TenantContext, set_db_company_context
from tests.conftest import T0


def insert_revision(owner_engine: Engine, tenant: TenantContext) -> UUID:
    """그 기업에 DRAFT 개정 하나(와 필요한 상위 행)를 만들고 개정 id를 돌려준다."""
    ids = {k: new_id() for k in ("membership", "pipeline", "stage", "account", "opp", "q", "rev")}
    params = {
        **ids,
        "c": tenant.company_id,
        "u": tenant.user_id,
        "t": T0,
        "tag": ids["q"].hex[-10:],
    }
    statements = [
        "INSERT INTO company_membership (id, company_id, user_id, status, is_default, created_at, "
        "updated_at) VALUES (:membership, :c, :u, 'ACTIVE', false, :t, :t) "
        "ON CONFLICT (company_id, user_id) DO NOTHING",
        "INSERT INTO pipeline (id, company_id, created_at, updated_at, created_by, updated_by, name, "
        "is_default, is_active) VALUES (:pipeline, :c, :t, :t, :u, :u, 'RV-' || :tag, false, true)",
        "INSERT INTO pipeline_stage (id, company_id, created_at, updated_at, created_by, updated_by, "
        "pipeline_id, stage_key, label, sort_order, category, allows_quote_send, is_active) VALUES "
        "(:stage, :c, :t, :t, :u, :u, :pipeline, 'QUALIFICATION', '자격 확인', 1, 'OPEN', false, true)",
        "INSERT INTO account (id, company_id, created_at, updated_at, created_by, updated_by, "
        "account_number, name, name_normalized, status, owner_user_id) VALUES "
        "(:account, :c, :t, :t, :u, :u, 'RV-A-' || :tag, '가상 고객', '가상 고객', 'ACTIVE', :u)",
        "INSERT INTO opportunity (id, company_id, created_at, updated_at, created_by, updated_by, "
        "opportunity_number, name, account_id, pipeline_id, stage_id, status, owner_user_id) VALUES "
        "(:opp, :c, :t, :t, :u, :u, 'RV-O-' || :tag, '가상 기회', :account, :pipeline, :stage, "
        "'OPEN', :u)",
        "INSERT INTO quotation (id, company_id, created_at, updated_at, created_by, updated_by, "
        "quote_number, opportunity_id, account_id, latest_revision_no, latest_status, "
        "latest_expires_at, latest_subtotal, latest_grand_total, owner_user_id) VALUES "
        "(:q, :c, :t, :t, :u, :u, 'RV-Q-' || :tag, :opp, :account, 1, 'DRAFT', :t, 0, 0, :u)",
        "INSERT INTO quotation_revision (id, company_id, created_at, updated_at, created_by, "
        "updated_by, quotation_id, revision_no, status, currency, valid_until, expires_at, subtotal, "
        "tax_total, grand_total, rounding_mode, tax_calc_mode) VALUES (:rev, :c, :t, :t, :u, :u, :q, "
        "1, 'DRAFT', 'KRW', DATE '2026-12-31', :t, 0, 0, 0, 'HALF_UP', 'LINE')",
    ]
    with owner_engine.begin() as conn:
        set_db_company_context(conn, tenant.company_id)
        for sql in statements:
            conn.execute(text(sql), params)
    return ids["rev"]
