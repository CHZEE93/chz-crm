"""영업기회 생성 테스트 대역 (V3 영업기회 계약 병합 전까지).

`lead_conversion.create_opportunity`는 V3가 병합되기 전에는 자리만 있다(호출하면 실패). 테스트는 이 대역을
설치해 전환의 고객·담당자·멱등·롤백을 확인한다. V3 병합 뒤 실제 함수로 바꾸고 이 파일을 지운다.

- 만든 기회는 `CREATED`에 남는다(커밋 여부와 무관 — 롤백 확인은 고객·담당자 행으로 한다).
- `fail_next`: 다음 호출을 실패시킨다(고객·담당자를 만든 뒤 기회 단계에서 실패 → 전체 롤백 확인).
- `hold`: 설정하면 기회 생성 중에 그 이벤트를 기다린다(동시 전환 경합 확인).
"""

from __future__ import annotations

import threading
from typing import Any

from chz_crm.modules.sales.application import lead_conversion
from chz_crm.shared.model import new_id

CREATED: list[lead_conversion.OpportunityDraft] = []


class _State:
    fail_next: bool = False
    entered: threading.Event | None = None
    hold: threading.Event | None = None


STATE = _State()


class OpportunityStepFailed(RuntimeError):
    pass


def fake_create_opportunity(
    session: Any, authorization: Any, draft: lead_conversion.OpportunityDraft
) -> lead_conversion.CreatedOpportunity:
    if STATE.entered is not None:
        STATE.entered.set()
    if STATE.hold is not None:
        assert STATE.hold.wait(timeout=30)
    if STATE.fail_next:
        STATE.fail_next = False
        raise lead_conversion.err.validation_error(
            "opportunity.name", "INVALID_VALUE", "테스트 대역: 기회 단계 실패"
        )
    CREATED.append(draft)
    oid = new_id()
    return lead_conversion.CreatedOpportunity(
        id=oid, name=draft.name, opportunity_number=f"O-T-{oid.hex[-8:]}"
    )


def install() -> None:
    lead_conversion.create_opportunity = fake_create_opportunity
