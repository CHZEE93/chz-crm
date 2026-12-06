"""활동·Task의 연결 대상 확인과 잠금 (rules §3.1·§3.2, dm §3.2).

두 단계로 나눈다 — 입력 검증(`plan_links`, 잠그지 않음)이 모든 필드 오류를 모아 한 번에 422로 낸 뒤에야
잠근다(`lock_links`).

1. `plan_links` — 조회 범위 확인: 범위 밖·없음·다른 기업은 같은 404(존재 노출 방지). 고객은 **요약(SUMMARY)
   수준도 연결할 수 있다**(다른 담당자의 활성 고객을 찾아 연결 — 요구사항 A-1). Lead·영업기회는 조회자의 읽기
   범위 안이어야 한다. 일관성: 영업기회에 연결하면 그 기회의 고객이 채워지고 따로 보낸 고객이 다르면 입력 오류,
   담당자만 보내면 담당자의 고객이 채워진다. 입력 오류는 `errors`에 모은다.
2. `lock_links` — 전역 잠금 순서 `lead → account → opportunity`(rules §3.1)로 모두 `FOR SHARE`.
   보관 고객은 409 `ACCOUNT_ARCHIVED`(rules §3.2 "보관 고객에는 새 연결 금지": 보관이 `account FOR UPDATE`,
   연결이 `account FOR SHARE`), 고객과 담당자가 어긋나거나 비활성·없는 담당자면 409 `CONTACT_NOT_IN_ACCOUNT`
   (담당자 비활성화도 `account FOR UPDATE`라 같은 잠금으로 직렬화된다). T-1: 공유 잠금한 행은 이 트랜잭션에서
   갱신하지 않는다. **호출자는 담당자(membership) 잠금을 먼저** 잡는다(`company_membership → lead → …`).

연결 대상의 종결 상태 규칙(활동은 허용, 새 Task는 전환 완료·부적격 Lead와 성공·실패 기회에 거부)은
`link_state_rejection` 한 곳에 있다.
"""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.orm import Session

from chz_crm.modules.activity.application import errors as err
from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.sales import public as sales
from chz_crm.shared.errors import RelatedRef

#: 새 Task를 만들 수 없는 Lead 상태(전환 완료·부적격)와 영업기회의 진행 상태
LEAD_CLOSED = frozenset({"CONVERTED", "DISQUALIFIED"})
OPPORTUNITY_OPEN = "OPEN"


@dataclass(frozen=True)
class Links:
    """채워진 연결(기회·담당자의 고객 포함)."""

    account_id: UUID | None
    contact_id: UUID | None
    lead_id: UUID | None
    opportunity_id: UUID | None


def lead_closed(status: str) -> bool:
    """새 Task를 받을 수 없는 Lead 상태인가(`link_state_rejection`과 `availableActions`가 같이 쓴다)."""
    return status in LEAD_CLOSED


def opportunity_closed(status: str) -> bool:
    """새 Task를 받을 수 없는 영업기회 상태인가(진행 중이 아니면 성공·실패)."""
    return status != OPPORTUNITY_OPEN


def link_state_rejection(
    session: Session,
    authorization: iam.Authorization,
    *,
    lead: sales.LeadLink | None,
    opportunity: sales.OpportunityLink | None,
    new_task: bool,
) -> None:
    """연결 대상의 종결 상태에 따른 거부(Domain Expert 판정·PM 결정).

    - **활동**: 종결된 대상에도 실제로 발생한 활동을 사후 기록할 수 있다(거부 없음, 대상 상태는 그대로).
    - **새 Task**: 전환 완료(CONVERTED)·부적격(DISQUALIFIED) Lead, 성공(WON)·실패(LOST) 영업기회에는 만들 수 없다 —
      409 `TASK_TARGET_CLOSED`. **연결 대상이 여럿이면 그중 하나라도 종결이면 거부**한다(고객은 종결 상태가 없고 보관
      고객은 `lock_linkable_account`가 거부). 이미 있는 Task의 완료·취소·기한 변경·재배정에는 적용하지 않는다.
    """
    if not new_task:
        return
    if lead is not None and lead_closed(lead.status):
        related: list[RelatedRef] = []
        if lead.status == "CONVERTED" and lead.converted_opportunity_id is not None:
            opp = sales.resolve_opportunity(session, authorization, lead.converted_opportunity_id)
            if opp is not None and opp.status == OPPORTUNITY_OPEN:
                related.append(
                    RelatedRef(
                        type="opportunity",
                        id=str(opp.id),
                        label=f"{opp.opportunity_number} {opp.name}",
                    )
                )
        raise err.task_target_closed(
            "전환되었거나 부적격으로 종료된 Lead에는 새 작업을 만들 수 없습니다. 진행 중인 영업기회에 등록해 주세요.",
            related,
        )
    if opportunity is not None and opportunity_closed(opportunity.status):
        raise err.task_target_closed(
            "성공 또는 실패로 종료된 영업기회에는 새 작업을 만들 수 없습니다. 진행 중인 대상에 등록해 주세요."
        )


def plan_links(
    session: Session,
    authorization: iam.Authorization,
    *,
    account_id: UUID | None,
    contact_id: UUID | None,
    lead_id: UUID | None,
    opportunity_id: UUID | None,
    errors: list[tuple[str, str, str]],
    require_one: bool,
) -> Links:
    """연결 대상 확인(잠그지 않음). 범위 밖은 404, 입력 오류는 `errors`에 모은다."""
    if require_one and not any((account_id, contact_id, lead_id, opportunity_id)):
        errors.append(
            ("accountId", "REQUIRED", "연결할 고객·담당자·Lead·영업기회를 하나 이상 선택해 주세요.")
        )
        return Links(None, None, None, None)

    opportunity = contact = None
    if lead_id is not None and sales.resolve_lead(session, authorization, lead_id) is None:
        raise iam.not_found()
    if opportunity_id is not None:
        opportunity = sales.resolve_opportunity(session, authorization, opportunity_id)
        if opportunity is None:
            raise iam.not_found()
    if contact_id is not None:
        contact = customer.readable_contact(session, authorization, contact_id)
        if contact is None:
            raise iam.not_found()

    # 고객 결정: 기회가 있으면 기회의 고객, 없으면 직접 지정, 그것도 없으면 담당자의 고객
    account = account_id
    if opportunity is not None:
        if account is not None and account != opportunity.account_id:
            errors.append(("accountId", "INVALID_CHOICE", "연결한 영업기회의 고객과 다릅니다."))
        account = opportunity.account_id
    elif contact is not None and account is None:
        account = contact.account_id
    if account is not None and customer.readable_account(session, authorization, account) is None:
        raise iam.not_found()
    return Links(account, contact_id, lead_id, opportunity_id)


def lock_links(
    session: Session,
    authorization: iam.Authorization,
    links: Links,
    *,
    new_task: bool = False,
) -> None:
    """`plan_links`가 확인한 연결 대상을 `lead → account → opportunity` 순서로 `FOR SHARE` 잠그고 상태를 확인한다."""
    lead = sales.lock_lead_shared(session, links.lead_id) if links.lead_id is not None else None
    if links.account_id is not None:
        customer.lock_linkable_account(session, links.account_id)  # 보관 → 409 ACCOUNT_ARCHIVED
    opportunity = (
        sales.lock_opportunity_shared(session, links.opportunity_id)
        if links.opportunity_id is not None
        else None
    )
    if links.contact_id is not None and links.account_id is not None:
        # 다른 고객 소속·비활성·없음 모두 409 CONTACT_NOT_IN_ACCOUNT (고객 잠금 뒤에 확인)
        customer.check_linkable_contact(
            session, account_id=links.account_id, contact_id=links.contact_id
        )
    link_state_rejection(
        session, authorization, lead=lead, opportunity=opportunity, new_task=new_task
    )
