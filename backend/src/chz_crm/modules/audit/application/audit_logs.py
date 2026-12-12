"""감사 기록 조회 (V9): 읽기 전용, 필터(기간·행위자·대상 유형·대상·행위) + cursor 페이지네이션.

- 기본 정렬 `-occurredAt`(동률 `id` 오름차순): 같은 시각의 행도 순서가 흔들리지 않는다. cursor는 (시각, id) 키셋이라
  조회 중 기록이 추가돼도 이미 본 범위와 겹치거나 건너뛰지 않는다(`ListSpec` CURSOR).
- **마스킹**: 기록할 때 민감 필드(비밀번호·토큰 등, `is_sensitive`)와 엔터티별 제외 필드는 이미 저장되지 않는다.
  조회에서도 한 번 더, 변경 요약의 민감·연락처·증빙·해시 필드 값(`MASKED_FIELDS`·`MASKED_NAME_PARTS`)을 `***`로 가리고,
  맥락은 사유·요청 참조만 내보낸다(IP·`extra` 제외, screen-spec §9.6 "민감 증빙 본문·연락처는 표시하지 않는다").
"""

from __future__ import annotations

from typing import Any

from chz_crm.shared.audit import AuditLog, is_sensitive
from chz_crm.shared.listing import FieldType, FilterField, ListSpec, PageMode, SortField

AUDIT_LOG_LIST = ListSpec(
    id_column=AuditLog.id,
    filters={
        "occurredAt": FilterField(AuditLog.occurred_at, FieldType.DATETIME),
        "actorUserId": FilterField(AuditLog.actor_user_id, FieldType.UUID),
        "entityType": FilterField(AuditLog.entity_type, FieldType.STRING),
        "entityId": FilterField(AuditLog.entity_id, FieldType.UUID),
        "action": FilterField(AuditLog.action, FieldType.STRING),
    },
    sorts={"occurredAt": SortField(AuditLog.occurred_at, FieldType.DATETIME)},
    default_sort=("-occurredAt",),
    mode=PageMode.CURSOR,
)

MASK = "***"

#: **조회 응답 가림 목록 (이 파일 한 곳).** 감사 조회는 `quotation.evidence.read` 보유와 무관하게 누구에게나 가린다 —
#: 증빙은 견적 화면의 전용 경로로만 본다. 값만 `***`로 바뀌고(키는 남음) DB의 감사 원문은 건드리지 않는다.
#: 1) 정확한 필드 이름(대소문자·`_` 무시: `acceptance_evidence_ref` = `acceptanceEvidenceRef`)
MASKED_FIELDS: frozenset[str] = frozenset(
    {
        "acceptance_evidence_ref",  # 견적 수락 증빙 참조(문서 번호·URL) — quotation.evidence.read 전용
        "acceptance_input_hash",  # 견적 수락 입력 해시 — 증빙 입력의 지문
        # V7 ERP 연동(integration_request — 감사 행위 integration.retry): 멱등 키·상업 스냅샷(고객 식별·주소·금액)
        "idempotency_key",
        "commercial_snapshot",
    }
)
#: 2) 이름에 들어 있으면 가리는 조각: 연락처 + 증빙·해시. (비밀번호·토큰 등은 `shared.audit.SENSITIVE_FIELD_PARTS`가
#:    기록 시점에 이미 빼고, 조회에서도 한 번 더 가린다.)
MASKED_NAME_PARTS: tuple[str, ...] = ("email", "phone", "mobile", "evidence", "hash")


def _flat(name: str) -> str:
    return name.lower().replace("_", "")


_MASKED_FLAT = frozenset(_flat(n) for n in MASKED_FIELDS)


def is_masked(name: str) -> bool:
    """이 변경 요약 키의 값을 감사 응답에서 가려야 하는가."""
    lowered = name.lower()
    return (
        is_sensitive(name)
        or _flat(name) in _MASKED_FLAT
        or any(p in lowered for p in MASKED_NAME_PARTS)
    )


def _mask_leaf(value: Any) -> Any:
    """가릴 키의 값: null은 null 유지, 그 밖(중첩 dict·list 포함)은 통째로 `***`."""
    return None if value is None else MASK


def _mask_value(value: Any) -> Any:
    """값 안의 중첩 dict(list 안의 dict 포함)도 같은 목록·이름 패턴으로 가린다."""
    if isinstance(value, dict):
        return {k: _mask_leaf(v) if is_masked(str(k)) else _mask_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_mask_value(v) for v in value]
    return value


def mask_changes(changes: dict[str, Any]) -> dict[str, Any]:
    """`{field: [old, new]}`에서 민감·연락처·증빙·해시 필드의 값을 가린다(값이 없는 쪽은 null 유지).

    중첩 dict·list 안의 키도 같은 규칙으로 재귀 판정한다.
    """
    out: dict[str, Any] = {}
    for name, pair in changes.items():
        if is_masked(name):
            out[name] = [_mask_leaf(v) for v in pair] if isinstance(pair, list) else MASK
        else:
            out[name] = _mask_value(pair)
    return out


def public_context(context: dict[str, Any]) -> tuple[str | None, str | None]:
    """(사유, 요청 참조). 그 밖의 맥락(IP·extra)은 조회로 내보내지 않는다."""
    reason = context.get("reason")
    request_ref = context.get("request_ref")
    return (
        reason if isinstance(reason, str) else None,
        request_ref if isinstance(request_ref, str) else None,
    )
