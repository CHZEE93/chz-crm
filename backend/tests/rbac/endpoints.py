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

from tests.rbac import sample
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

    @property
    def key(self) -> tuple[str, str]:
        return (self.method, self.path)

    @property
    def targets_record(self) -> bool:
        return "{" in self.path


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
