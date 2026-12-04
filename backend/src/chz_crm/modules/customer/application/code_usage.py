"""iam `CODE_USAGE_GUARD` 구현: 고객 분류(`ACCOUNT_CLASS`)가 Account에 쓰이면 삭제 거부(비활성화만, F-08)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.modules.customer.infrastructure.models import ACCOUNT_CLASS_CODE_SET, Account
from chz_crm.modules.iam import public as iam
from chz_crm.shared.hooks import HookRejection


class AccountCodeUsageGuard:
    """Account가 참조하는 코드셋: `ACCOUNT_CLASS`(account.classification_code). 보관 고객도 사용 중으로 본다."""

    def check(
        self, session: Session, *, code_set_code: str, code_value_id: UUID
    ) -> HookRejection | None:
        if code_set_code != ACCOUNT_CLASS_CODE_SET:
            return None
        used = session.scalar(
            select(Account.id).where(Account.classification_code == code_value_id).limit(1)
        )
        if used is None:
            return None
        return HookRejection(
            code=iam.CODE_IN_USE, message="고객 분류로 사용 중인 코드는 비활성화만 할 수 있습니다."
        )
