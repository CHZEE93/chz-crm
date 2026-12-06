"""견적 수락 트랜잭션 (V6 C-10). 계약 커밋 자리 — 구현 전에는 호출하면 `NotImplementedError`(500)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.iam import public as iam
from chz_crm.modules.quotation.application.dto import QuotationAcceptIn
from chz_crm.modules.quotation.application.quotations import RevisionTarget
from chz_crm.shared.uow import Rejected

_PENDING = "견적 수락(C-10)은 아직 구현되지 않았다 — 계약 커밋"


def load_for_accept(
    session: Session, authorization: iam.Authorization, quotation_id: UUID, revision_no: int
) -> RevisionTarget:
    raise NotImplementedError(_PENDING)


def replay(
    session: Session,
    authorization: iam.Authorization,
    target: RevisionTarget,
    body: QuotationAcceptIn,
) -> RevisionTarget | None:
    raise NotImplementedError(_PENDING)


def accept(
    session: Session,
    authorization: iam.Authorization,
    target: RevisionTarget,
    body: QuotationAcceptIn,
    *,
    hooks: Any,
) -> RevisionTarget | Rejected:
    raise NotImplementedError(_PENDING)
