"""중복 고객 판정 (dm §3.2 "중복 고객", functional-requirements A2·A3, QA 인수 기준 A, C-02).

- **확정 키** `(관할, 유형, 정규화 번호)`: 보관 고객 포함, 권한과 관계없이 생성을 막는다.
  - 조회자가 볼 수 있는 고객(FULL·SUMMARY)과 충돌 → 409 `DUPLICATE_ACCOUNT` + `candidates`(보관이면 `active: false`)
  - 볼 수 없는 고객(다른 담당자의 보관 고객 등)과 충돌 → 409 `DUPLICATE_REQUIRES_ADMIN`(행·건수·식별 정보 없음)
- **약한 후보**(정규화 이름·웹 도메인(공용 제외)·E.164 전화): 접근 가능하면 사유(`duplicateOverrideReason`) 입력 후
  생성, 접근 제한 후보가 있으면 운영 관리자 확인 전에는 생성하지 않는다(409 `DUPLICATE_REQUIRES_ADMIN`).
- 판정은 조회자 범위(`ACCOUNT_SCOPE`, account.read)로 접근 가능 여부만 가른다. 후보 검색 자체는 기업 전체
  (RLS·자동 기업 필터)다 — 범위 밖 행의 존재는 응답에 `restrictedMatch` 하나로만 나간다.
- 동시 등록은 유일 제약 위반(`uq_account_registration_key`)으로 잡고 세이브포인트로 되돌린 뒤 충돌 상대를 다시
  읽어 같은 규칙으로 응답한다(제약 이름 → 오류 코드: `CONSTRAINT_CODES`).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from chz_crm.modules.customer.application import errors as err
from chz_crm.modules.customer.application.access import ACCOUNT_SCOPE
from chz_crm.modules.customer.application.dto import (
    AccountDuplicateCheckOut,
    DuplicateCandidate,
)
from chz_crm.modules.customer.application.inputs import Registration
from chz_crm.modules.customer.domain.normalization import domain_signal
from chz_crm.modules.customer.infrastructure.models import (
    ACTIVE,
    REGISTRATION_KEY_INDEX,
    Account,
)
from chz_crm.modules.iam import public as iam

#: 제약 이름 → 오류 코드 (V-08). 등록되지 않은 제약 위반은 그대로 올린다(500).
CONSTRAINT_CODES: dict[str, str] = {REGISTRATION_KEY_INDEX: "DUPLICATE_ACCOUNT"}
#: 후보 검색 상한(화면 표시용)
MAX_CANDIDATES = 20

REGISTRATION_NO = "REGISTRATION_NO"
NAME = "NAME"
WEBSITE_DOMAIN = "WEBSITE_DOMAIN"
PHONE = "PHONE"


@dataclass(frozen=True)
class Signals:
    registration: Registration | None = None
    name_normalized: str | None = None
    website_domain: str | None = None
    phone_e164: str | None = None


@dataclass
class Assessment:
    firm: list[tuple[Account, list[str]]] = field(default_factory=list)
    firm_restricted: bool = False
    weak: list[tuple[Account, list[str]]] = field(default_factory=list)
    weak_restricted: bool = False

    @property
    def restricted(self) -> bool:
        return self.firm_restricted or self.weak_restricted


def _conditions(signals: Signals) -> list[Any]:
    conds: list[Any] = []
    reg = signals.registration
    if reg is not None:
        conds.append(
            and_(
                Account.jurisdiction == reg.jurisdiction,
                Account.registration_type == reg.type,
                Account.registration_no_normalized == reg.normalized,
            )
        )
    if signals.name_normalized:
        conds.append(Account.name_normalized == signals.name_normalized)
    domain = domain_signal(signals.website_domain)
    if domain is not None:
        conds.append(Account.website_domain == domain)
    if signals.phone_e164 is not None:
        conds.append(Account.phone_e164 == signals.phone_e164)
    return conds


def _signals_of(account: Account, signals: Signals) -> list[str]:
    out: list[str] = []
    reg = signals.registration
    if (
        reg is not None
        and account.jurisdiction == reg.jurisdiction
        and account.registration_type == reg.type
        and account.registration_no_normalized == reg.normalized
    ):
        out.append(REGISTRATION_NO)
    if signals.name_normalized and account.name_normalized == signals.name_normalized:
        out.append(NAME)
    domain = domain_signal(signals.website_domain)
    if domain is not None and account.website_domain == domain:
        out.append(WEBSITE_DOMAIN)
    if signals.phone_e164 is not None and account.phone_e164 == signals.phone_e164:
        out.append(PHONE)
    return out


def visible_levels(
    session: Session, authorization: iam.Authorization, ids: list[UUID]
) -> dict[UUID, iam.AccessLevel]:
    """조회자 범위(account.read)에서의 접근 수준. 범위 밖 id는 빠진다(= NONE)."""
    if not ids:
        return {}
    scope = ACCOUNT_SCOPE.resolve(authorization)
    rows = session.execute(
        select(Account.id, scope.level).where(scope.condition, Account.id.in_(ids))
    ).all()
    return {
        rid: iam.AccessLevel(level) for rid, level in rows if level != iam.AccessLevel.NONE.value
    }


def assess(
    session: Session,
    authorization: iam.Authorization,
    signals: Signals,
    *,
    exclude_id: UUID | None = None,
    weak: bool = True,
) -> Assessment:
    if not weak:
        signals = Signals(registration=signals.registration)
    conds = _conditions(signals)
    result = Assessment()
    if not conds:
        return result
    stmt = select(Account).where(or_(*conds)).order_by(Account.id).limit(MAX_CANDIDATES * 5)
    if exclude_id is not None:
        stmt = stmt.where(Account.id != exclude_id)
    matches = [(a, _signals_of(a, signals)) for a in session.scalars(stmt).all()]
    levels = visible_levels(session, authorization, [a.id for a, _ in matches])
    for account, sigs in matches:
        if not sigs:
            continue
        visible = account.id in levels
        if REGISTRATION_NO in sigs:
            if visible:
                result.firm.append((account, sigs))
            else:
                result.firm_restricted = True
        elif visible:
            result.weak.append((account, sigs))
        else:
            result.weak_restricted = True
    result.weak = sorted(result.weak, key=lambda m: (m[0].name, m[0].id))[:MAX_CANDIDATES]
    return result


def candidate(account: Account, sigs: list[str]) -> DuplicateCandidate:
    return DuplicateCandidate(
        id=account.id,
        account_number=account.account_number,
        name=account.name,
        active=account.status == ACTIVE,
        signals=sigs,
    )


def to_check_out(
    assessment: Assessment, registration: Registration | None
) -> AccountDuplicateCheckOut:
    candidates = [candidate(a, s) for a, s in [*assessment.firm, *assessment.weak]]
    return AccountDuplicateCheckOut(
        registration_no_normalized=registration.normalized if registration else None,
        firm_key_conflict=bool(assessment.firm),
        override_reason_required=bool(assessment.weak) and not assessment.firm,
        candidates=candidates,
        restricted_match=assessment.restricted,
        restricted_message=err.RESTRICTED_MESSAGE if assessment.restricted else None,
    )


def reject_firm_key(assessment: Assessment) -> None:
    """확정 키 충돌이면 거부한다(권한과 관계없이)."""
    if assessment.firm_restricted:
        raise err.duplicate_requires_admin()
    if assessment.firm:
        raise err.duplicate_account([candidate(a, s).to_json() for a, s in assessment.firm])


def check_for_create(assessment: Assessment, override_reason: str | None) -> list[Account]:
    """생성 전 판정. 진행 가능하면 사유로 넘긴 약한 후보 목록(감사용)을 돌려준다."""
    reject_firm_key(assessment)
    if assessment.weak_restricted:
        raise err.duplicate_requires_admin()
    if assessment.weak and override_reason is None:
        raise err.validation_error(
            "duplicateOverrideReason",
            "REASON_REQUIRED",
            "비슷한 고객이 있습니다. 신규로 등록하는 사유를 입력해 주세요.",
        )
    return [a for a, _ in assessment.weak]


def constraint_name(exc: IntegrityError) -> str | None:
    diag = getattr(exc.orig, "diag", None)
    name = getattr(diag, "constraint_name", None)
    return str(name) if name else None


def on_unique_violation(
    session: Session,
    authorization: iam.Authorization,
    exc: IntegrityError,
    registration: Registration | None,
    *,
    exclude_id: UUID | None = None,
) -> None:
    """세이브포인트를 되돌린 뒤 부른다. 확정 키 위반이면 충돌 상대를 다시 읽어 409로 바꾸고, 아니면 그대로 올린다."""
    if constraint_name(exc) not in CONSTRAINT_CODES or registration is None:
        raise exc
    again = assess(
        session,
        authorization,
        Signals(registration=registration),
        exclude_id=exclude_id,
        weak=False,
    )
    reject_firm_key(again)
    raise exc  # 방어: 충돌 상대를 다시 찾지 못했다(같은 트랜잭션 밖에서 지워질 수 없다)
