"""감사 조회 가림 목록 고정: (a) 목록의 키는 실제 응답에서 가려진다, (b) 새 민감 후보 컬럼이 목록에서 빠지면 실패한다.

가림은 조회 응답 시점이다(`audit_logs.mask_changes`). 목록은 `audit_logs.MASKED_FIELDS`·`MASKED_NAME_PARTS` 한 곳.
"""

from __future__ import annotations

import re
from typing import Any
from uuid import UUID

import chz_crm.composition  # noqa: F401  (모든 모듈의 ORM 모델 등록)
from chz_crm.modules.audit.application import audit_logs
from chz_crm.shared.audit import AUDIT_ACTIONS, excluded_fields, is_sensitive, record_audit
from chz_crm.shared.db import Base
from tests.admin.test_audit_logs import _all, _fresh_company_with_logs
from tests.customer.conftest import Env

#: 이름이 이 패턴에 걸리면 "가림 목록에 있거나, 가리지 않는 사유가 있어야" 한다(b).
SENSITIVE_PATTERN = re.compile(
    r"evidence|hash|token|password|secret|credential|api_key|(^|_)key($|_)|"
    r"email|phone|mobile|session|snapshot|response|address|registration"
)

#: 가리지 않는 민감 후보: (테이블, 컬럼) → 사유. 판단이 필요한 항목이라 가리지 않고 보고 대상으로 남긴다.
NOT_MASKED: dict[tuple[str, str], str] = {
    (
        "account",
        "registration_no",
    ): "사업자등록번호 — 가릴지 오너 판단 필요(고객 화면에는 그대로 표시된다)",
    ("account", "registration_type"): "식별자 유형 코드(값 아님)",
}


def test_every_masked_field_is_masked_in_the_real_response(env: Env) -> None:
    admin, created = _fresh_company_with_logs(env, "maskreg", 1)
    target = UUID(created[0]["id"])
    probes = [
        *sorted(audit_logs.MASKED_FIELDS),
        "acceptanceEvidenceRef",  # camelCase 표기도 같은 키
        "work_email",
        "mobile_no",
        "business_phone",
        "some_hash",
        "evidence_body",
    ]
    changes = {
        name: (None if i % 2 else "원문-" + name, "새 원문-" + name)
        for i, name in enumerate(probes)
    }

    def write(s: Any) -> None:
        record_audit(s, "membership.update", entity_id=target, changes=changes)

    env.run_as(admin.tenant, write)
    rows = _all(admin, entityId=str(target), action="membership.update")
    assert len(rows) == 1
    got = rows[0]["changes"]
    assert set(got) == set(probes)
    for name, (old, _new) in changes.items():
        assert got[name] == [None if old is None else "***", "***"], name
    assert "원문-" not in str(rows[0]) and "새 원문-" not in str(rows[0])
    # 가리지 않는 필드는 그대로
    assert audit_logs.is_masked("displayName") is False


def test_sensitive_named_audited_columns_are_masked_or_explicitly_allowed() -> None:
    audited = {a.entity_type for a in AUDIT_ACTIONS}
    seen: set[str] = set()
    offenders: list[str] = []
    stale = set(NOT_MASKED)
    for mapper in Base.registry.mappers:
        table = getattr(mapper.local_table, "name", None)
        if table not in audited:
            continue
        seen.add(table)
        skip = excluded_fields(mapper.class_)  # 기록 시점에 저장되지 않는 컬럼
        for col in (a.key for a in mapper.column_attrs):
            if col in skip or is_sensitive(col) or not SENSITIVE_PATTERN.search(col.lower()):
                continue
            if audit_logs.is_masked(col):
                continue
            if (table, col) in NOT_MASKED:
                stale.discard((table, col))
                continue
            offenders.append(f"{table}.{col}")
    # 비어 있는 검사가 되지 않게: 감사 대상 테이블을 모두 훑었다
    assert seen == audited, f"모델을 찾지 못한 감사 대상: {sorted(audited - seen)}"
    assert not offenders, (
        "민감 이름 컬럼이 가림 목록(audit_logs.MASKED_FIELDS·MASKED_NAME_PARTS)에도 "
        f"NOT_MASKED(사유)에도 없다: {offenders}"
    )
    assert not stale, f"NOT_MASKED에 있지만 해당 컬럼이 없다(목록 정리): {sorted(stale)}"


def test_nested_dict_and_list_values_are_masked_recursively() -> None:
    changes = {
        "snapshot": [
            {"contact": {"work_email": "a@x.test", "name": "홍길동"}, "tags": ["가", "나"]},
            {
                "items": [{"acceptance_evidence_ref": "PO-1", "qty": 2, "phone": None}],
                "meta": {"fileHash": {"v": 1}},
            },
        ],
        "displayName": ["옛", "새"],
    }
    assert audit_logs.mask_changes(changes) == {
        "snapshot": [
            {"contact": {"work_email": "***", "name": "홍길동"}, "tags": ["가", "나"]},
            {
                "items": [{"acceptance_evidence_ref": "***", "qty": 2, "phone": None}],
                "meta": {"fileHash": "***"},
            },
        ],
        "displayName": ["옛", "새"],
    }
