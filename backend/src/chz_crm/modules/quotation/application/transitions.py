"""견적 개정 상태 전이 (V6 C-09). 계약 커밋 자리 — 구현은 다음 커밋."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application.quotations import RevisionTarget
from chz_crm.shared.uow import Rejected

SUBMIT = "submit"
APPROVE = "approve"
REJECT = "reject"
SEND = "send"
DECLINE = "decline"
WITHDRAW = "withdraw"


def load_for_transition(
    session: Session,
    authorization: iam.Authorization,
    quotation_id: UUID,
    revision_no: int,
    permission: str,
) -> RevisionTarget:
    raise NotImplementedError


def apply(
    session: Session,
    authorization: iam.Authorization,
    target: RevisionTarget,
    action: str,
    body: Any,
) -> RevisionTarget | Rejected:
    raise NotImplementedError
