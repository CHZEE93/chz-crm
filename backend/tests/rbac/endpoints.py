"""교차 권한 스위트 등록부 — **앱의 모든 라우트가 여기에 있어야 한다**(없으면 `test_cross_suite`가 실패).

PHASE 3 수직 단위는 자기 엔드포인트를 `ENDPOINTS`에 더한다(리소스면 `Resource`도). 등록 항목마다 스위트가
2개 기업 × 역할별 사용자로 호출해 확인한다:

- 공개(`PUBLIC`): 로그인 없이도 401·403이 아니다.
- 인증만(`AUTHENTICATED`): 로그인 없으면 401, 모든 역할이 `ok`.
- 권한(`"<resource>.<action>"`): 로그인 없으면 401, 권한 없는 역할은 403 `FORBIDDEN`.
  - `{id}` 경로(DETAIL·COMMAND): 없는 id·다른 기업 레코드·범위 밖 레코드가 **같은 404 본문**. 범위 안이면 `ok`.
  - LIST·SEARCH·AGGREGATE·DETAIL: 보이는 레코드와 접근 수준이 권한표 기대값과 같고, SUMMARY 항목에는
    `Resource.summary_fields` 밖의 필드가 없다.
"""

from __future__ import annotations

import enum
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from chz_crm.shared.model import new_id
from tests.rbac import (
    activity_records,
    customer_records,
    integration_records,
    lead_records,
    opportunity_records,
    quotation_records,
    sample,
)
from tests.rbac.world import Member, Record, World

PUBLIC = "PUBLIC"
AUTHENTICATED = "AUTHENTICATED"


class Kind(enum.StrEnum):
    LIST = "LIST"
    SEARCH = "SEARCH"
    AGGREGATE = "AGGREGATE"
    DETAIL = "DETAIL"
    CREATE = "CREATE"
    COMMAND = "COMMAND"
    OTHER = "OTHER"


@dataclass(frozen=True)
class Call:
    params: dict[str, str] | None = None
    json: Any = None
    headers: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class Resource:
    name: str
    read_permission: str
    #: 전체 목록 경로(집계와 대조)
    list_path: str
    #: SUMMARY 응답에 허용된 필드(본문 검사)
    summary_fields: frozenset[str]
    #: 다른 담당자에게 요약으로 보일 수 있는 레코드인가(예: 활성)
    summary_eligible: Callable[[Record], bool]
    #: 목록 응답 → 항목들 / 집계 응답 → (FULL 건수, SUMMARY 건수)
    items: Callable[[Any], list[dict[str, Any]]] = lambda body: body["items"]
    counts: Callable[[Any], tuple[int, int]] = lambda body: (
        body["fullCount"],
        body["summaryCount"],
    )
    #: 항목 → 접근 수준 문자열
    level_of: Callable[[dict[str, Any]], str] = lambda item: item["accessLevel"]


Builder = Callable[[World, Member, Record | None], Call]


def _no_call(world: World, member: Member, record: Record | None) -> Call:
    return Call()


@dataclass(frozen=True)
class Endpoint:
    method: str
    path: str
    #: `PUBLIC` · `AUTHENTICATED` · 권한 문자열
    access: str
    kind: Kind
    resource: Resource | None = None
    build: Builder = _no_call
    ok: int = 200
    #: 호출하면 세션이 끝난다(로그아웃) — 스위트가 일회용 로그인으로 부른다
    ends_session: bool = False
    #: 범위 안 성공 확인(`test_in_scope_commands_succeed`)에 쓰는 새 레코드의 상태(예: 재활성화는 보관 레코드)
    record_status: str = "ACTIVE"
    #: 경로 자리표시자가 레코드가 아니라 고정 값(예: 코드셋 코드)이면 그 값. 레코드 대상 검사에서 빠진다
    path_fill: str | None = None
    #: 레코드 id 뒤에 남는 경로 자리표시자의 고정 값(예: 견적 개정 번호 `{"revision_no": "1"}`)
    fills: dict[str, str] = field(default_factory=dict)
    #: 경로에 레코드 id 외에 다른 id가 필요하면(코드값: 그룹 id + 값 id) 레코드 id → 실제 경로
    path_for: Callable[[UUID], str] | None = None

    @property
    def key(self) -> tuple[str, str]:
        return (self.method, self.path)

    @property
    def targets_record(self) -> bool:
        return "{" in self.path and self.path_fill is None


# ---------------------------------------------------------------- 공통 (F-01·F-04)

CORE: list[Endpoint] = [
    Endpoint("GET", "/api/v1/health", PUBLIC, Kind.OTHER),
    Endpoint(
        "POST",
        "/api/v1/auth/login",
        PUBLIC,
        Kind.OTHER,
        build=lambda w, m, r: Call(json={"email": "nobody@rbac.test", "password": "x" * 12}),
        ok=401,  # 공개 라우트: 인증 없이 처리된다(틀린 자격 증명 → 401 UNAUTHENTICATED)
    ),
    Endpoint("GET", "/openapi.json", PUBLIC, Kind.OTHER),
    Endpoint("GET", "/docs", PUBLIC, Kind.OTHER),
    Endpoint("GET", "/docs/oauth2-redirect", PUBLIC, Kind.OTHER),
    Endpoint("GET", "/redoc", PUBLIC, Kind.OTHER),
    Endpoint("GET", "/api/v1/auth/me", AUTHENTICATED, Kind.OTHER),
    Endpoint("POST", "/api/v1/auth/logout", AUTHENTICATED, Kind.OTHER, ok=204, ends_session=True),
]

# ---------------------------------------------------------------- F-05 샘플 리소스 (테스트 전용)

SAMPLE = Resource(
    name="f05_sample_account",
    read_permission="account.read",
    list_path=sample.PREFIX,
    summary_fields=sample.SUMMARY_FIELDS,
    summary_eligible=lambda r: r.status == "ACTIVE",
)


def _if_match(record: Record | None) -> dict[str, str]:
    return {"If-Match": '"1"'} if record is not None else {}


SAMPLE_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", sample.PREFIX, "account.read", Kind.LIST, SAMPLE),
    Endpoint(
        "GET",
        sample.PREFIX,
        "account.read",
        Kind.SEARCH,
        SAMPLE,
        build=lambda w, m, r: Call(params={"q": "S-", "pageSize": "200"}),
    ),
    Endpoint("GET", f"{sample.PREFIX}/aggregate", "account.read", Kind.AGGREGATE, SAMPLE),
    Endpoint("GET", f"{sample.PREFIX}/{{sample_id}}", "account.read", Kind.DETAIL, SAMPLE),
    Endpoint(
        "POST",
        sample.PREFIX,
        "account.create",
        Kind.CREATE,
        SAMPLE,
        build=lambda w, m, r: Call(json={"code": "S-NEW", "name": "새 가상 고객"}),
        ok=201,
    ),
    Endpoint(
        "PATCH",
        f"{sample.PREFIX}/{{sample_id}}",
        "account.update",
        Kind.COMMAND,
        SAMPLE,
        build=lambda w, m, r: Call(json={"name": "바꾼 이름"}, headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{sample.PREFIX}/{{sample_id}}/actions/transfer",
        "account.transfer",
        Kind.COMMAND,
        SAMPLE,
        # 같은 기업의 활성 영업 담당자에게 이관
        build=lambda w, m, r: Call(
            json={"ownerUserId": str(w.member(m.company_key, "rep2").user_id)},
            headers=_if_match(r),
        ),
    ),
]

#: 스위트 등록부. PHASE 3 모듈은 여기에 자기 엔드포인트를 더한다.
ENDPOINTS: list[Endpoint] = [*CORE, *SAMPLE_ENDPOINTS]

# ---------------------------------------------------------------- V1 고객·담당자 (C-01·C-02)

ACCOUNTS = "/api/v1/accounts"
CONTACTS = "/api/v1/contacts"

ACCOUNT = Resource(
    name=customer_records.ACCOUNT,
    read_permission="account.read",
    list_path=ACCOUNTS,
    # D-11 A-1: 고객 코드·표시명·활성
    summary_fields=frozenset({"id", "accountNumber", "name", "status", "accessLevel"}),
    summary_eligible=lambda r: r.status == "ACTIVE",
)
CONTACT = Resource(
    name=customer_records.CONTACT,
    read_permission="contact.read",
    list_path=CONTACTS,
    # D-11 A-1: 이름·업무 이메일·업무 전화
    summary_fields=frozenset({"id", "name", "businessEmail", "businessPhone", "accessLevel"}),
    summary_eligible=lambda r: r.status == "ACTIVE",
)


def _rep2(world: World, member: Member) -> str:
    return str(world.member(member.company_key, "rep2").user_id)


def _active_account_for(world: World, member: Member) -> str:
    """담당자를 만들 활성 고객: 자기 소유가 있으면 그것, 아니면 같은 기업의 아무 활성 고객(COMPANY 범위)."""
    active = [
        r
        for r in world.records_of(customer_records.ACCOUNT)
        if r.company_id == member.company_id and r.status == "ACTIVE"
    ]
    own = [r for r in active if r.owner_user_id == member.user_id]
    return str((own or active)[0].id)


def _new_account(world: World, member: Member, record: Record | None) -> Call:
    return Call(json={"name": f"RBAC 신규 고객 {new_id().hex}"})


def _new_contact(world: World, member: Member, record: Record | None) -> Call:
    return Call(json={"accountId": _active_account_for(world, member), "name": "RBAC 신규 담당자"})


CUSTOMER_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", ACCOUNTS, "account.read", Kind.LIST, ACCOUNT),
    Endpoint(
        "GET",
        ACCOUNTS,
        "account.read",
        Kind.SEARCH,
        ACCOUNT,
        build=lambda w, m, r: Call(
            params={"q": customer_records.ACCOUNT_SEARCH, "pageSize": "200"}
        ),
    ),
    Endpoint(
        "GET",
        f"{ACCOUNTS}/duplicate-candidates",
        "account.read",
        Kind.OTHER,
        ACCOUNT,
        build=lambda w, m, r: Call(params={"name": "중복 확인 가상 고객"}),
    ),
    Endpoint("GET", f"{ACCOUNTS}/{{account_id}}", "account.read", Kind.DETAIL, ACCOUNT),
    Endpoint("POST", ACCOUNTS, "account.create", Kind.CREATE, ACCOUNT, build=_new_account, ok=201),
    Endpoint(
        "PATCH",
        f"{ACCOUNTS}/{{account_id}}",
        "account.update",
        Kind.COMMAND,
        ACCOUNT,
        build=lambda w, m, r: Call(json={"name": "바꾼 고객 이름"}, headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{ACCOUNTS}/{{account_id}}/actions/archive",
        "account.archive",
        Kind.COMMAND,
        ACCOUNT,
        build=lambda w, m, r: Call(headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{ACCOUNTS}/{{account_id}}/actions/reactivate",
        "account.reactivate",
        Kind.COMMAND,
        ACCOUNT,
        build=lambda w, m, r: Call(headers=_if_match(r)),
        record_status="ARCHIVED",
    ),
    Endpoint(
        "POST",
        f"{ACCOUNTS}/{{account_id}}/actions/transfer",
        "account.transfer",
        Kind.COMMAND,
        ACCOUNT,
        build=lambda w, m, r: Call(json={"ownerUserId": _rep2(w, m)}, headers=_if_match(r)),
    ),
    Endpoint("GET", CONTACTS, "contact.read", Kind.LIST, CONTACT),
    Endpoint(
        "GET",
        CONTACTS,
        "contact.read",
        Kind.SEARCH,
        CONTACT,
        build=lambda w, m, r: Call(
            params={"q": customer_records.CONTACT_SEARCH, "pageSize": "200"}
        ),
    ),
    Endpoint(
        "GET",
        f"{CONTACTS}/duplicate-candidates",
        "contact.read",
        Kind.OTHER,
        CONTACT,
        build=lambda w, m, r: Call(
            params={"accountId": _active_account_for(w, m), "businessEmail": "dup@rbac.test"}
        ),
    ),
    Endpoint("GET", f"{CONTACTS}/{{contact_id}}", "contact.read", Kind.DETAIL, CONTACT),
    Endpoint("POST", CONTACTS, "contact.create", Kind.CREATE, CONTACT, build=_new_contact, ok=201),
    Endpoint(
        "PATCH",
        f"{CONTACTS}/{{contact_id}}",
        "contact.update",
        Kind.COMMAND,
        CONTACT,
        build=lambda w, m, r: Call(json={"jobTitle": "바꾼 직책"}, headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{CONTACTS}/{{contact_id}}/actions/transfer",
        "contact.transfer",
        Kind.COMMAND,
        CONTACT,
        build=lambda w, m, r: Call(json={"ownerUserId": _rep2(w, m)}, headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{CONTACTS}/{{contact_id}}/actions/deactivate",
        "contact.deactivate",
        Kind.COMMAND,
        CONTACT,
        build=lambda w, m, r: Call(json={"reason": "이직으로 거래 종료"}, headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{CONTACTS}/{{contact_id}}/actions/reactivate",
        "contact.reactivate",
        Kind.COMMAND,
        CONTACT,
        build=lambda w, m, r: Call(json={"reason": "복직"}, headers=_if_match(r)),
        record_status="INACTIVE",
    ),
]

ENDPOINTS.extend(CUSTOMER_ENDPOINTS)

# --- V5 카탈로그 (상품은 기업 공용: 전 역할 조회, 운영 관리자 관리)

PRODUCTS = "/api/v1/products"

PRODUCT = Resource(
    name="catalog_product",
    read_permission="catalog.read",
    list_path=PRODUCTS,
    summary_fields=frozenset(),  # 요약 수준 없음: 읽을 수 있으면 전체
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)


def _new_product_body(world: World, member: Member, record: Record | None) -> Call:
    from sqlalchemy import select

    from chz_crm.modules.iam.infrastructure.reference_models import UnitOfMeasure
    from chz_crm.shared.model import new_id

    uom_id = world.run_as(
        member.tenant, lambda s: next(iter(s.scalars(select(UnitOfMeasure).limit(1)))).id
    )
    return Call(
        json={
            "code": f"N-{new_id().hex[-12:]}",
            "name": "새 가상 상품",
            "type": "SERVICE",
            "uomId": str(uom_id),
            "basePrice": "1500",
        }
    )


CATALOG_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", PRODUCTS, "catalog.read", Kind.LIST, PRODUCT),
    Endpoint(
        "GET",
        PRODUCTS,
        "catalog.read",
        Kind.SEARCH,
        PRODUCT,
        build=lambda w, m, r: Call(params={"q": "가상", "pageSize": "200"}),
    ),
    Endpoint("GET", f"{PRODUCTS}/{{product_id}}", "catalog.read", Kind.DETAIL, PRODUCT),
    Endpoint(
        "POST", PRODUCTS, "catalog.manage", Kind.CREATE, PRODUCT, build=_new_product_body, ok=201
    ),
    Endpoint(
        "PATCH",
        f"{PRODUCTS}/{{product_id}}",
        "catalog.manage",
        Kind.COMMAND,
        PRODUCT,
        build=lambda w, m, r: Call(json={"name": "바꾼 상품명"}, headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{PRODUCTS}/{{product_id}}/actions/deactivate",
        "catalog.manage",
        Kind.COMMAND,
        PRODUCT,
        build=lambda w, m, r: Call(headers=_if_match(r)),
    ),
    Endpoint(
        "POST",
        f"{PRODUCTS}/{{product_id}}/actions/activate",
        "catalog.manage",
        Kind.COMMAND,
        PRODUCT,
        build=lambda w, m, r: Call(headers=_if_match(r)),
    ),
]

ENDPOINTS.extend(CATALOG_ENDPOINTS)

# ---------------------------------------------------------------- V3 영업기회 (C-04)

OPPORTUNITIES = "/api/v1/opportunities"

OPPORTUNITY = Resource(
    name=opportunity_records.OPPORTUNITY,
    read_permission="opportunity.read",
    list_path=OPPORTUNITIES,
    summary_fields=frozenset(),  # 요약 수준 없음: 볼 수 있으면 전체(api §3.2 O/C)
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
    # 단계 요약 = 같은 스코프 함수: 건수 합이 같은 순간의 전체 목록 건수와 같다
    counts=lambda body: (body["total"], 0),
)


def _opp_if_match(record: Record | None) -> dict[str, str]:
    return {"If-Match": '"1"'} if record is not None else {}


def _new_opportunity(world: World, member: Member, record: Record | None) -> Call:
    return Call(json={"accountId": _active_account_for(world, member), "name": "RBAC 신규 기회"})


def _stage(world: World, member: Member, key: str) -> str:
    return str(opportunity_records.stage_id(world, member.company_id, member.user_id, key))


def _lose_body(world: World, member: Member, record: Record | None) -> Call:
    reason = opportunity_records.loss_reason_id(world, member.company_id, member.user_id)
    return Call(json={"lossReasonCode": str(reason)}, headers=_opp_if_match(record))


OPPORTUNITY_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", "/api/v1/pipeline-stages", AUTHENTICATED, Kind.OTHER),
    # 견적 전이·수락 성공 확인(V6)이 레코드마다 기회를 새로 만들어 기본 페이지(50)를 넘는다 — 한 페이지(200)로 본다
    Endpoint(
        "GET",
        OPPORTUNITIES,
        "opportunity.read",
        Kind.LIST,
        OPPORTUNITY,
        build=lambda w, m, r: Call(params={"pageSize": "200"}),
    ),
    Endpoint(
        "GET",
        OPPORTUNITIES,
        "opportunity.read",
        Kind.SEARCH,
        OPPORTUNITY,
        build=lambda w, m, r: Call(
            params={"q": opportunity_records.OPPORTUNITY_SEARCH, "pageSize": "200"}
        ),
    ),
    Endpoint(
        "GET", f"{OPPORTUNITIES}/stage-summary", "opportunity.read", Kind.AGGREGATE, OPPORTUNITY
    ),
    Endpoint(
        "GET", f"{OPPORTUNITIES}/{{opportunity_id}}", "opportunity.read", Kind.DETAIL, OPPORTUNITY
    ),
    Endpoint(
        "GET",
        f"{OPPORTUNITIES}/{{opportunity_id}}/stage-history",
        "opportunity.read",
        Kind.OTHER,
        OPPORTUNITY,
    ),
    Endpoint(
        "POST",
        OPPORTUNITIES,
        "opportunity.create",
        Kind.CREATE,
        OPPORTUNITY,
        build=_new_opportunity,
        ok=201,
    ),
    Endpoint(
        "PATCH",
        f"{OPPORTUNITIES}/{{opportunity_id}}",
        "opportunity.update",
        Kind.COMMAND,
        OPPORTUNITY,
        build=lambda w, m, r: Call(json={"name": "바꾼 기회명"}, headers=_opp_if_match(r)),
        record_status="OPEN",
    ),
    Endpoint(
        "POST",
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/change-stage",
        "opportunity.change_stage",
        Kind.COMMAND,
        OPPORTUNITY,
        build=lambda w, m, r: Call(
            json={"stageId": _stage(w, m, "PROPOSAL")}, headers=_opp_if_match(r)
        ),
        record_status="OPEN",
    ),
    Endpoint(
        "POST",
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/lose",
        "opportunity.lose",
        Kind.COMMAND,
        OPPORTUNITY,
        build=_lose_body,
        record_status="OPEN",
    ),
    Endpoint(
        "POST",
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/reopen",
        "opportunity.reopen",
        Kind.COMMAND,
        OPPORTUNITY,
        build=lambda w, m, r: Call(json={"reason": "RBAC 재개"}, headers=_opp_if_match(r)),
        record_status="LOST",
    ),
    Endpoint(
        "POST",
        f"{OPPORTUNITIES}/{{opportunity_id}}/actions/transfer",
        "opportunity.transfer",
        Kind.COMMAND,
        OPPORTUNITY,
        build=lambda w, m, r: Call(json={"ownerUserId": _rep2(w, m)}, headers=_opp_if_match(r)),
        record_status="OPEN",
    ),
]

ENDPOINTS.extend(OPPORTUNITY_ENDPOINTS)
# --- V1-BE-b 입력 폼 조회 (인증만: 전 역할 읽기, 기업 공용 참조 값)

LOOKUPS = "/api/v1/lookups"

LOOKUP_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", f"{LOOKUPS}/assignable-members", AUTHENTICATED, Kind.OTHER),
    Endpoint(
        "GET",
        f"{LOOKUPS}/code-sets/{{code_set}}/values",
        AUTHENTICATED,
        Kind.OTHER,
        path_fill="ACCOUNT_CLASS",
    ),
    Endpoint("GET", f"{LOOKUPS}/units-of-measure", AUTHENTICATED, Kind.OTHER),
    Endpoint("GET", f"{LOOKUPS}/tax-rates", AUTHENTICATED, Kind.OTHER),
]

ENDPOINTS.extend(LOOKUP_ENDPOINTS)

# ---------------------------------------------------------------- V2 Lead (C-03)

LEADS = "/api/v1/leads"

LEAD = Resource(
    name=lead_records.LEAD,
    read_permission="lead.read",
    list_path=LEADS,
    summary_fields=frozenset(),  # 요약 수준 없음: 다른 담당자의 Lead는 404
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)


def _lead_command(json: Any = None) -> Builder:
    def build(world: World, member: Member, record: Record | None) -> Call:
        return Call(json=json, headers=_if_match(record))

    return build


def _disqualify(world: World, member: Member, record: Record | None) -> Call:
    from sqlalchemy import select

    from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue

    code_id = world.run_as(
        member.tenant,
        lambda s: s.scalar(
            select(CodeValue.id)
            .join(CodeSet, CodeSet.id == CodeValue.code_set_id)
            .where(CodeSet.code == "DISQUALIFY_REASON", CodeValue.code == "NO_NEED")
        ),
    )
    return Call(json={"reasonCode": str(code_id)}, headers=_if_match(record))


def _convert(world: World, member: Member, record: Record | None) -> Call:
    return Call(
        json={
            "account": {"mode": "NEW", "name": f"RBAC 전환 고객 {new_id().hex}"},
            "contact": {"mode": "NEW", "name": "RBAC 전환 담당자"},
            "opportunity": {"name": "RBAC 전환 기회"},
        },
        headers={**_if_match(record), "Idempotency-Key": str(new_id())},
    )


LEAD_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", LEADS, "lead.read", Kind.LIST, LEAD),
    Endpoint(
        "GET",
        LEADS,
        "lead.read",
        Kind.SEARCH,
        LEAD,
        build=lambda w, m, r: Call(params={"q": lead_records.LEAD_SEARCH, "pageSize": "200"}),
    ),
    Endpoint("GET", f"{LEADS}/{{lead_id}}", "lead.read", Kind.DETAIL, LEAD),
    Endpoint(
        "POST",
        LEADS,
        "lead.create",
        Kind.CREATE,
        LEAD,
        build=lambda w, m, r: Call(json={"companyName": "RBAC 신규 가상 리드사"}),
        ok=201,
    ),
    Endpoint(
        "PATCH",
        f"{LEADS}/{{lead_id}}",
        "lead.update",
        Kind.COMMAND,
        LEAD,
        build=_lead_command({"contactName": "바꾼 담당자"}),
        record_status="NEW",
    ),
    Endpoint(
        "POST",
        f"{LEADS}/{{lead_id}}/actions/start-contact",
        "lead.transition",
        Kind.COMMAND,
        LEAD,
        build=_lead_command(),
        record_status="NEW",
    ),
    Endpoint(
        "POST",
        f"{LEADS}/{{lead_id}}/actions/qualify",
        "lead.transition",
        Kind.COMMAND,
        LEAD,
        build=_lead_command(),
        record_status="CONTACTING",
    ),
    Endpoint(
        "POST",
        f"{LEADS}/{{lead_id}}/actions/disqualify",
        "lead.transition",
        Kind.COMMAND,
        LEAD,
        build=_disqualify,
        record_status="NEW",
    ),
    Endpoint(
        "POST",
        f"{LEADS}/{{lead_id}}/actions/reopen",
        "lead.reopen",
        Kind.COMMAND,
        LEAD,
        build=_lead_command({"reason": "재검토 요청"}),
        record_status="DISQUALIFIED",
    ),
    Endpoint(
        "POST",
        f"{LEADS}/{{lead_id}}/actions/transfer",
        "lead.transfer",
        Kind.COMMAND,
        LEAD,
        build=lambda w, m, r: Call(json={"ownerUserId": _rep2(w, m)}, headers=_if_match(r)),
        record_status="NEW",
    ),
    Endpoint(
        "POST",
        f"{LEADS}/{{lead_id}}/actions/convert",
        "lead.convert",
        Kind.COMMAND,
        LEAD,
        build=_convert,
        record_status="QUALIFIED",
    ),
]

ENDPOINTS.extend(LEAD_ENDPOINTS)

# ---------------------------------------------------------------- V4 활동·Task (C-05)

ACTIVITIES = "/api/v1/activities"
TASKS = "/api/v1/tasks"

ACTIVITY = Resource(
    name=activity_records.ACTIVITY,
    read_permission="activity.read",
    list_path=ACTIVITIES,
    summary_fields=frozenset(),  # 요약 수준 없음: 볼 수 없는 활동은 404
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)
TASK = Resource(
    name=activity_records.TASK,
    read_permission="task.read",
    list_path=TASKS,
    summary_fields=frozenset(),  # 요약 수준 없음: 담당자가 아니면 404
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)


def _activity_create(world: World, member: Member, record: Record | None) -> Call:
    """자기 소유 Lead에 연결한다. 소유 Lead가 없는 역할(권한 없는 역할·익명)은 같은 기업의 아무 Lead —
    어차피 권한 단계에서 막힌다."""
    leads = [r for r in world.records_of(lead_records.LEAD) if r.company_id == member.company_id]
    own = [r for r in leads if r.owner_user_id == member.user_id]
    target = (own or leads)[0].id
    return Call(json={"activityType": "CALL", "subject": "RBAC 신규 활동", "leadId": str(target)})


def _command(json: Any = None) -> Builder:
    def build(world: World, member: Member, record: Record | None) -> Call:
        return Call(json=json, headers=_if_match(record))

    return build


ACTIVITY_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", ACTIVITIES, "activity.read", Kind.LIST, ACTIVITY),
    Endpoint(
        "GET",
        ACTIVITIES,
        "activity.read",
        Kind.SEARCH,
        ACTIVITY,
        build=lambda w, m, r: Call(params={"q": activity_records.ACTIVITY_SEARCH}),
    ),
    Endpoint("GET", f"{ACTIVITIES}/{{activity_id}}", "activity.read", Kind.DETAIL, ACTIVITY),
    Endpoint(
        "POST",
        ACTIVITIES,
        "activity.create",
        Kind.CREATE,
        ACTIVITY,
        build=_activity_create,
        ok=201,
    ),
    Endpoint(
        "PATCH",
        f"{ACTIVITIES}/{{activity_id}}",
        "activity.update",
        Kind.COMMAND,
        ACTIVITY,
        build=_command({"body": "RBAC 수정 본문"}),
    ),
]

TASK_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", TASKS, "task.read", Kind.LIST, TASK),
    Endpoint(
        "GET",
        TASKS,
        "task.read",
        Kind.SEARCH,
        TASK,
        build=lambda w, m, r: Call(params={"q": activity_records.TASK_SEARCH, "pageSize": "200"}),
    ),
    Endpoint("GET", f"{TASKS}/{{task_id}}", "task.read", Kind.DETAIL, TASK),
    Endpoint(
        "POST",
        TASKS,
        "task.create",
        Kind.CREATE,
        TASK,
        build=lambda w, m, r: Call(json={"title": "RBAC 신규 작업", "dueDate": "2026-12-20"}),
        ok=201,
    ),
    Endpoint(
        "PATCH",
        f"{TASKS}/{{task_id}}",
        "task.update",
        Kind.COMMAND,
        TASK,
        build=_command({"title": "RBAC 수정 제목"}),
        record_status="OPEN",
    ),
    Endpoint(
        "POST",
        f"{TASKS}/{{task_id}}/actions/complete",
        "task.complete",
        Kind.COMMAND,
        TASK,
        build=_command(),
        record_status="OPEN",
    ),
    Endpoint(
        "POST",
        f"{TASKS}/{{task_id}}/actions/cancel",
        "task.cancel",
        Kind.COMMAND,
        TASK,
        build=_command({"reason": "RBAC 취소 사유"}),
        record_status="OPEN",
    ),
    Endpoint(
        "POST",
        f"{TASKS}/{{task_id}}/actions/change-due",
        "task.change_due",
        Kind.COMMAND,
        TASK,
        build=_command({"dueDate": "2026-12-25"}),
        record_status="OPEN",
    ),
    Endpoint(
        "POST",
        f"{TASKS}/{{task_id}}/actions/reassign",
        "task.reassign",
        Kind.COMMAND,
        TASK,
        build=lambda w, m, r: Call(json={"ownerUserId": _rep2(w, m)}, headers=_if_match(r)),
        record_status="OPEN",
    ),
]

ENDPOINTS.extend(ACTIVITY_ENDPOINTS)
ENDPOINTS.extend(TASK_ENDPOINTS)

# ---------------------------------------------------------------- V6 견적 (C-08)

QUOTATIONS = "/api/v1/quotations"
QUOTATION_REVISION = f"{QUOTATIONS}/{{quotation_id}}/revisions/{{revision_no}}"
REV1 = {"revision_no": "1"}

QUOTATION = Resource(
    name=quotation_records.QUOTATION,
    read_permission="quotation.read",
    list_path=QUOTATIONS,
    summary_fields=frozenset(),  # 요약 수준 없음: 볼 수 있으면 전체(api §3.2 O/C)
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)


def _new_quotation(world: World, member: Member, record: Record | None) -> Call:
    """계보가 없는 자기 소유 새 기회에 견적 생성(권한 없는 역할에도 같은 본문 — 403이 먼저다)."""
    opportunity_id = quotation_records.new_open_opportunity(
        world, member.company_id, member.user_id
    )
    return Call(
        json={
            "opportunityId": str(opportunity_id),
            "validUntil": quotation_records.VALID_UNTIL.isoformat(),
        }
    )


QUOTATION_ENDPOINTS: list[Endpoint] = [
    Endpoint(
        "GET",
        QUOTATIONS,
        "quotation.read",
        Kind.LIST,
        QUOTATION,
        build=lambda w, m, r: Call(params={"pageSize": "200"}),
    ),
    Endpoint(
        "GET",
        QUOTATIONS,
        "quotation.read",
        Kind.SEARCH,
        QUOTATION,
        build=lambda w, m, r: Call(
            params={"q": quotation_records.QUOTATION_SEARCH, "pageSize": "200"}
        ),
    ),
    Endpoint("GET", f"{QUOTATIONS}/{{quotation_id}}", "quotation.read", Kind.DETAIL, QUOTATION),
    Endpoint(
        "GET", f"{QUOTATIONS}/{{quotation_id}}/revisions", "quotation.read", Kind.OTHER, QUOTATION
    ),
    Endpoint("GET", QUOTATION_REVISION, "quotation.read", Kind.OTHER, QUOTATION, fills=REV1),
    Endpoint(
        "POST",
        f"{QUOTATIONS}/calculate",
        "quotation.create",
        Kind.OTHER,
        build=lambda w, m, r: Call(json={"lines": []}),
    ),
    Endpoint(
        "POST",
        QUOTATIONS,
        "quotation.create",
        Kind.CREATE,
        QUOTATION,
        build=_new_quotation,
        ok=201,
    ),
    Endpoint(
        "PATCH",
        QUOTATION_REVISION,
        "quotation.create",
        Kind.COMMAND,
        QUOTATION,
        build=lambda w, m, r: Call(json={"terms": "RBAC 거래 조건"}, headers=_if_match(r)),
        record_status="DRAFT",
        fills=REV1,
    ),
    Endpoint(
        "PUT",
        f"{QUOTATION_REVISION}/lines",
        "quotation.create",
        Kind.COMMAND,
        QUOTATION,
        build=lambda w, m, r: Call(json={"lines": []}, headers=_if_match(r)),
        record_status="DRAFT",
        fills=REV1,
    ),
    Endpoint(
        "POST",
        f"{QUOTATIONS}/{{quotation_id}}/actions/revise",
        "quotation.create",
        Kind.COMMAND,
        QUOTATION,
        build=lambda w, m, r: Call(
            json={"fromRevisionNo": 1, "reason": "RBAC 재개정"}, headers=_if_match(r)
        ),
        record_status="WITHDRAWN",
    ),
]


def _transition(
    action: str, permission: str, record_status: str, body: dict[str, Any] | None
) -> Endpoint:
    """C-09 전이: 범위 안 성공은 그 행위의 출발 상태 새 레코드로.

    quotation_records가 제출 검증·자기 결정·발송 단계를 맞춘다."""
    return Endpoint(
        "POST",
        f"{QUOTATION_REVISION}/actions/{action}",
        permission,
        Kind.COMMAND,
        QUOTATION,
        build=lambda w, m, r: Call(json=body, headers=_if_match(r)),
        record_status=record_status,
        fills=REV1,
    )


def _accept_call(world: World, member: Member, record: Record | None) -> Call:
    """C-10 수락: 그 견적 고객의 활성 담당자(quotation_records가 SENT에 만든다), 매번 새 Idempotency-Key(필수)."""
    contact_id = quotation_records.acceptance_contact(world, member, record)
    return Call(
        json={
            "contactId": str(contact_id),
            "channel": "PURCHASE_ORDER",
            "customerAcceptedAt": quotation_records.ACCEPTED_AT,
            "evidenceRef": "PO-RBAC-0001",
        },
        headers={**_if_match(record), "Idempotency-Key": f"rbac-accept-{new_id().hex}"},
    )


QUOTATION_ENDPOINTS.append(
    Endpoint(
        "POST",
        f"{QUOTATION_REVISION}/actions/accept",
        "quotation.accept",
        Kind.COMMAND,
        QUOTATION,
        build=_accept_call,
        record_status="SENT",
        fills=REV1,
    )
)

QUOTATION_ENDPOINTS.extend(
    [
        _transition("submit", "quotation.submit", "DRAFT", None),
        _transition("approve", "quotation.approve", "PENDING_APPROVAL", None),
        _transition("reject", "quotation.approve", "PENDING_APPROVAL", {"reason": "RBAC 반려"}),
        _transition("send", "quotation.send", "APPROVED", {}),
        _transition("decline", "quotation.accept", "SENT", {"reason": "RBAC 거절"}),
        _transition("withdraw", "quotation.withdraw", "DRAFT", {"reason": "RBAC 철회"}),
    ]
)

ENDPOINTS.extend(QUOTATION_ENDPOINTS)

# ---------------------------------------------------------------- V8 대시보드 집계 (C-13)
# 읽기 전용 집계: 권한 report.read(O/C). 행 범위는 기회·견적 목록과 같은 스코프 함수이고 값 검증은 tests/reporting.

REPORT_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", f"/api/v1/reports/{name}", "report.read", Kind.OTHER)
    for name in ("pipeline-summary", "close-performance", "owner-performance", "quotation-summary")
]

ENDPOINTS.extend(REPORT_ENDPOINTS)

# ---------------------------------------------------------------- V9 시스템 관리·감사 조회
# 공용 레코드의 소유자는 관리 권한 없는 사용자 — 관리자 호출이 공용 레코드를 바꾸지 않는다(admin_records.py).
# 값·규칙 검증은 tests/admin.

ADMIN = "/api/v1/admin"

ADMIN_USER = Resource(
    name="admin_user",
    read_permission="admin.user.manage",
    list_path=f"{ADMIN}/users",
    summary_fields=frozenset(),
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)
ADMIN_CODE_SET = Resource(
    name="admin_code_set",
    read_permission="admin.code.manage",
    list_path=f"{ADMIN}/code-sets",
    summary_fields=frozenset(),
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)
ADMIN_CODE_VALUE = Resource(
    name="admin_code_value",
    read_permission="admin.code.manage",
    list_path=f"{ADMIN}/code-sets",
    summary_fields=frozenset(),
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)


def _value_path(suffix: str = "") -> Callable[[UUID], str]:
    from tests.rbac.admin_records import VALUE_SET

    def path(value_id: UUID) -> str:
        return f"{ADMIN}/code-sets/{VALUE_SET.get(value_id, new_id())}/values/{value_id}{suffix}"

    return path


def _new_user_body(world: World, member: Member, record: Record | None) -> Call:
    return Call(
        json={
            "email": f"created-{new_id().hex[-12:]}@rbac.test",
            "displayName": "새 가상 사용자",
            "password": "rbac-initial-pw-000",
            "roles": ["SALES_REP"],
        }
    )


def _new_value_body(world: World, member: Member, record: Record | None) -> Call:
    return Call(json={"code": f"N_{new_id().hex[-12:].upper()}", "label": "새 코드"})


def _json_if_match(body: dict[str, Any] | None = None) -> Builder:
    return lambda w, m, r: Call(json=body, headers=_if_match(r))


#: 회사 설정 호출은 항상 낡은 버전으로 보낸다 — 관리자가 403 검사에서 부를 때도 공용 기업 설정이 바뀌지 않는다(412)
_STALE = {"If-Match": '"999999"'}

ADMIN_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", f"{ADMIN}/roles", "admin.user.manage", Kind.OTHER),
    Endpoint("GET", f"{ADMIN}/users", "admin.user.manage", Kind.LIST, ADMIN_USER),
    Endpoint("GET", f"{ADMIN}/users/{{user_id}}", "admin.user.manage", Kind.DETAIL, ADMIN_USER),
    Endpoint(
        "POST",
        f"{ADMIN}/users",
        "admin.user.manage",
        Kind.CREATE,
        ADMIN_USER,
        build=_new_user_body,
        ok=201,
    ),
    Endpoint(
        "PATCH",
        f"{ADMIN}/users/{{user_id}}",
        "admin.user.manage",
        Kind.COMMAND,
        ADMIN_USER,
        build=_json_if_match({"displayName": "바꾼 이름"}),
    ),
    Endpoint(
        "PUT",
        f"{ADMIN}/users/{{user_id}}/roles",
        "admin.role.manage",
        Kind.COMMAND,
        ADMIN_USER,
        build=_json_if_match({"roles": ["SALES_MANAGER"]}),
    ),
    Endpoint(
        "POST",
        f"{ADMIN}/users/{{user_id}}/actions/deactivate",
        "admin.user.manage",
        Kind.COMMAND,
        ADMIN_USER,
        build=_json_if_match(),
    ),
    Endpoint(
        "POST",
        f"{ADMIN}/users/{{user_id}}/actions/reactivate",
        "admin.user.manage",
        Kind.COMMAND,
        ADMIN_USER,
        build=_json_if_match(),
        record_status="INACTIVE",
    ),
    Endpoint("GET", f"{ADMIN}/company", "admin.company.manage", Kind.OTHER),
    Endpoint(
        "PATCH",
        f"{ADMIN}/company",
        "admin.company.manage",
        Kind.OTHER,
        build=lambda w, m, r: Call(json={"name": "바꾼 기업명"}, headers=_STALE),
    ),
    Endpoint("GET", f"{ADMIN}/code-sets", "admin.code.manage", Kind.OTHER),
    Endpoint(
        "GET",
        f"{ADMIN}/code-sets/{{code_set_id}}/values",
        "admin.code.manage",
        Kind.OTHER,
        ADMIN_CODE_SET,
    ),
    Endpoint(
        "POST",
        f"{ADMIN}/code-sets/{{code_set_id}}/values",
        "admin.code.manage",
        Kind.CREATE,
        ADMIN_CODE_SET,
        build=_new_value_body,
        ok=201,
    ),
    Endpoint(
        "GET",
        f"{ADMIN}/code-sets/{{code_set_id}}/values/{{value_id}}",
        "admin.code.manage",
        Kind.DETAIL,
        ADMIN_CODE_VALUE,
        path_for=_value_path(),
    ),
    Endpoint(
        "PATCH",
        f"{ADMIN}/code-sets/{{code_set_id}}/values/{{value_id}}",
        "admin.code.manage",
        Kind.COMMAND,
        ADMIN_CODE_VALUE,
        build=_json_if_match({"label": "바꾼 코드명"}),
        path_for=_value_path(),
    ),
    Endpoint(
        "POST",
        f"{ADMIN}/code-sets/{{code_set_id}}/values/{{value_id}}/actions/activate",
        "admin.code.manage",
        Kind.COMMAND,
        ADMIN_CODE_VALUE,
        build=_json_if_match(),
        record_status="INACTIVE",
        path_for=_value_path("/actions/activate"),
    ),
    Endpoint(
        "POST",
        f"{ADMIN}/code-sets/{{code_set_id}}/values/{{value_id}}/actions/deactivate",
        "admin.code.manage",
        Kind.COMMAND,
        ADMIN_CODE_VALUE,
        build=_json_if_match(),
        path_for=_value_path("/actions/deactivate"),
    ),
    Endpoint(
        "DELETE",
        f"{ADMIN}/code-sets/{{code_set_id}}/values/{{value_id}}",
        "admin.code.manage",
        Kind.COMMAND,
        ADMIN_CODE_VALUE,
        build=_json_if_match(),
        ok=204,
        path_for=_value_path(),
    ),
    Endpoint(
        "GET",
        "/api/v1/audit-logs",
        "audit.read",
        Kind.OTHER,
    ),
]

ENDPOINTS.extend(ADMIN_ENDPOINTS)


def _user_json_if_match(body: dict[str, Any] | None = None) -> Builder:
    """사용자(membership) 버전은 비활성 레코드가 2라서 실제 값을 읽어 보낸다."""

    def build(world: World, member: Member, record: Record | None) -> Call:
        if record is None:
            return Call(json=body)
        from chz_crm.modules.iam.application import admin_users

        def version(s: Any) -> int:
            row = admin_users.get_row(s, company_id=member.company_id, user_id=record.id)
            return row.membership.version if row is not None else 1

        v = world.run_as(member.tenant, version)
        return Call(json=body, headers={"If-Match": f'"{v}"'})

    return build


for _i, _e in enumerate(ENDPOINTS):
    if _e.resource is ADMIN_USER and _e.kind is Kind.COMMAND:
        _build = {
            "PATCH": {"displayName": "바꾼 이름"},
            "PUT": {"roles": ["SALES_MANAGER"]},
            "POST": None,
        }[_e.method]
        ENDPOINTS[_i] = Endpoint(
            _e.method,
            _e.path,
            _e.access,
            _e.kind,
            _e.resource,
            build=_user_json_if_match(_build),
            ok=_e.ok,
            record_status=_e.record_status,
        )

# ---------------------------------------------------------------- V7 ERP 연동 (C-11·C-12)
# 권한표 C(연동 운영자만). 소유자 없는 리소스 — 같은 기업 전체. 범위 안 성공은 ACTION_REQUIRED 새 레코드로.

INTEGRATION_REQUESTS = "/api/v1/integration/requests"

INTEGRATION_REQUEST = Resource(
    name=integration_records.INTEGRATION_REQUEST,
    read_permission="integration.read",
    list_path=INTEGRATION_REQUESTS,
    summary_fields=frozenset(),  # 요약 수준 없음
    summary_eligible=lambda r: False,
    level_of=lambda item: "FULL",
)

INTEGRATION_ENDPOINTS: list[Endpoint] = [
    Endpoint("GET", f"{INTEGRATION_REQUESTS}/summary", "integration.read", Kind.OTHER),
    Endpoint(
        "GET",
        INTEGRATION_REQUESTS,
        "integration.read",
        Kind.LIST,
        INTEGRATION_REQUEST,
        build=lambda w, m, r: Call(params={"limit": "200"}),
    ),
    Endpoint(
        "GET",
        f"{INTEGRATION_REQUESTS}/{{request_id}}",
        "integration.read",
        Kind.DETAIL,
        INTEGRATION_REQUEST,
    ),
    Endpoint(
        "PUT",
        f"{INTEGRATION_REQUESTS}/{{request_id}}/mappings",
        "integration.mapping.manage",
        Kind.COMMAND,
        INTEGRATION_REQUEST,
        build=lambda w, m, r: Call(
            json={"customer": {"erpCustomerId": f"ERP-RB-{new_id().hex[-10:]}"}},
            headers=_if_match(r),
        ),
        record_status="ACTION_REQUIRED",
    ),
    Endpoint(
        "POST",
        f"{INTEGRATION_REQUESTS}/{{request_id}}/actions/retry",
        "integration.retry",
        Kind.COMMAND,
        INTEGRATION_REQUEST,
        build=lambda w, m, r: Call(
            json={"reason": "RBAC 재시도"},
            headers={**_if_match(r), "Idempotency-Key": f"rbac-retry-{new_id().hex}"},
        ),
        record_status="ACTION_REQUIRED",
    ),
]

ENDPOINTS.extend(INTEGRATION_ENDPOINTS)
