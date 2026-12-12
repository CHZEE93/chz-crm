"""감사 기록 조회 (V9): 읽기 전용, 필터(기간·행위자·대상 유형·대상·행위) + cursor 페이지네이션.

- 기본 정렬 `-occurredAt`(동률 `id` 오름차순): 같은 시각의 행도 순서가 흔들리지 않는다. cursor는 (시각, id) 키셋이라
  조회 중 기록이 추가돼도 이미 본 범위와 겹치거나 건너뛰지 않는다(`ListSpec` CURSOR).
- **마스킹**: 기록할 때 민감 필드(비밀번호·토큰 등, `is_sensitive`)와 엔터티별 제외 필드는 이미 저장되지 않는다.
  조회에서도 한 번 더, 변경 요약의 민감·연락처(`email`·`phone`·`mobile`) 필드 값을 `***`로 가리고,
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
_CONTACT_PARTS = ("email", "phone", "mobile")


def _hidden(name: str) -> bool:
    lowered = name.lower()
    return is_sensitive(name) or any(p in lowered for p in _CONTACT_PARTS)


def mask_changes(changes: dict[str, Any]) -> dict[str, Any]:
    """`{field: [old, new]}`에서 민감·연락처 필드의 값을 가린다(값이 없는 쪽은 null 유지)."""
    out: dict[str, Any] = {}
    for name, pair in changes.items():
        if _hidden(name) and isinstance(pair, list):
            out[name] = [None if v is None else MASK for v in pair]
        elif _hidden(name):
            out[name] = MASK
        else:
            out[name] = pair
    return out


def public_context(context: dict[str, Any]) -> tuple[str | None, str | None]:
    """(사유, 요청 참조). 그 밖의 맥락(IP·extra)은 조회로 내보내지 않는다."""
    reason = context.get("reason")
    request_ref = context.get("request_ref")
    return (
        reason if isinstance(reason, str) else None,
        request_ref if isinstance(request_ref, str) else None,
    )
