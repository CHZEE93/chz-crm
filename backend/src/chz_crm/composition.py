"""Composition root: 모듈 간 동기 훅의 선언 목록과 하류 구현 등록 (rules §4).

모듈 내부(`application` 등)를 import해도 되는 몇 안 되는 곳이다(.importlinter의 allowed_importers).
`chz_crm.main.create_app`이 앱 시작 시 `build_hook_registry()`를 부르고 `validate()`로 필수 훅을 확인한다.

새 훅을 추가하는 순서 (PHASE 3, 예: rules §4 표의 `customer.public.AccountArchiveGuard`):
1. 상류 `public.py`에 Protocol(`@runtime_checkable`)과 `HookPoint(..., required=True)`를 선언한다.
2. `HOOK_POINTS`에 그 `HookPoint`를 추가한다.
3. 하류 모듈에 구현을 만들고 `register_hook_implementations`에서 `registry.register(..., provider="<하류>")`.

F-04 iam 자리(`chz_crm.modules.iam.public`): 보안 이벤트 기록기(F-06), 역할·권한 제공자(F-05),
기업 기준 정보 제공자(F-08: iam 통화 + sales 단계). 보안 이벤트·권한은 기본 구현만 등록한다. 뒤 Task는 자기 구현을
**추가로** 등록한다 — 결과가 합쳐지므로 기본 구현은 그대로 둬도 된다.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy import MetaData

from chz_crm import models as orm_models
from chz_crm.modules.activity import public as activity
from chz_crm.modules.audit.application.security_events import SecurityEventWriter
from chz_crm.modules.customer import public as customer
from chz_crm.modules.iam import public as iam
from chz_crm.modules.integration import public as integration
from chz_crm.modules.quotation import public as quotation
from chz_crm.modules.sales import public as sales
from chz_crm.shared.config import Settings
from chz_crm.shared.hooks import HookPoint, HookRegistry

#: 앱에 선언된 훅 자리. 각 항목은 상류 모듈 `public.py`의 `HookPoint`다.
HOOK_POINTS: tuple[HookPoint[Any], ...] = (
    iam.SECURITY_EVENT_RECORDER,
    iam.AUTHORIZATION_PROVIDER,
    iam.COMPANY_REFERENCE_PROVIDER,
    iam.CODE_USAGE_GUARD,
    iam.BASE_CURRENCY_CHANGE_GUARD,
    customer.ACCOUNT_ARCHIVE_GUARD,
    customer.ACCOUNT_RELATED_COUNTER,
    customer.CONTACT_RELATED_COUNTER,
    customer.RELATED_ACTION_PROVIDER,
    customer.CUSTOMER_CHANGED_HANDLER,
    sales.LEAD_RELATED_COUNTER,
    sales.OPPORTUNITY_RELATED_COUNTER,
    sales.RELATED_ACTION_PROVIDER,
    sales.OPPORTUNITY_LOSE_HOOK,
    sales.OPPORTUNITY_OWNER_CHANGED_HOOK,
    sales.OPPORTUNITY_INTEGRATION_SUMMARY,
    quotation.QUOTATION_ACCEPTED_HANDLER,
    quotation.INTEGRATION_SUMMARY_PROVIDER,
)


def register_hook_implementations(registry: HookRegistry, settings: Settings | None = None) -> None:
    """하류 모듈의 훅 구현을 등록한다. `settings`가 없으면(도구·테스트) 구현의 기본 설정값을 쓴다."""
    # F-04 기본 구현(보안 이벤트 Noop). F-06(audit)·F-05(iam RBAC)·F-08(기준 정보)이 실제 구현을 등록한다.
    registry.register(iam.SECURITY_EVENT_RECORDER, iam.NoopSecurityEventRecorder(), provider="iam")
    # F-05: /auth/me 역할·권한·범위 (role·role_permission·membership_role, 요청마다 조회)
    registry.register(iam.AUTHORIZATION_PROVIDER, iam.rbac_authorization_provider(), provider="iam")
    # F-08: /auth/me 기준 정보 — 통화 자릿수는 iam(currency 테이블), 단계 목록은 sales(기본 파이프라인). 합쳐진다.
    registry.register(
        iam.COMPANY_REFERENCE_PROVIDER, iam.company_reference_provider(), provider="iam"
    )
    registry.register(
        iam.COMPANY_REFERENCE_PROVIDER, sales.stage_reference_provider(), provider="sales"
    )
    # F-06: security_event 기록기 (audit가 iam 훅을 구현). iam은 audit를 import하지 않는다.
    alert_after = settings.security_event_alert_after_failures if settings is not None else None
    writer = (
        SecurityEventWriter(alert_after_failures=alert_after)
        if alert_after is not None
        else SecurityEventWriter()
    )
    registry.register(iam.SECURITY_EVENT_RECORDER, writer, provider="audit")
    # V1: 고객 분류(ACCOUNT_CLASS)가 Account에 쓰이면 코드값 삭제 거부(F-08 선택 훅)
    registry.register(iam.CODE_USAGE_GUARD, customer.code_usage_guard(), provider="customer")
    # V3: 열린 기회가 있으면 고객 보관 거부(필수 훅 — 필수 구현 모듈 `sales`·`quotation`)
    registry.register(
        customer.ACCOUNT_ARCHIVE_GUARD, sales.opportunity_archive_guard(), provider="sales"
    )
    # V3: 고객 단건 탭 건수(열린 기회). V2·V3: 코드값 사용 여부 — Lead 유입 경로·부적격 사유 + 손실 사유
    # (훅 자리 하나에 모듈당 구현 하나 → sales.code_usage_guard 묶음). 금액이 있는 기회가 있으면
    # 기준 통화 변경 거부
    registry.register(
        customer.ACCOUNT_RELATED_COUNTER, sales.account_related_counter(), provider="sales"
    )
    registry.register(iam.CODE_USAGE_GUARD, sales.code_usage_guard(), provider="sales")
    # V4: 고객·담당자·Lead·영업기회 단건 탭 건수(활동·열린 Task). 활동은 고객·영업에 의존한다(반대 방향 금지)
    registry.register(
        customer.ACCOUNT_RELATED_COUNTER, activity.account_related_counter(), provider="activity"
    )
    registry.register(
        customer.CONTACT_RELATED_COUNTER, activity.contact_related_counter(), provider="activity"
    )
    registry.register(
        sales.LEAD_RELATED_COUNTER, activity.lead_related_counter(), provider="activity"
    )
    registry.register(
        sales.OPPORTUNITY_RELATED_COUNTER,
        activity.opportunity_related_counter(),
        provider="activity",
    )
    # V4-BE-b: 단건 availableActions의 `log-activity`·`add-task`(구현이 없으면 두 행위는 나타나지 않는다)
    registry.register(
        customer.RELATED_ACTION_PROVIDER, activity.customer_related_actions(), provider="activity"
    )
    registry.register(
        sales.RELATED_ACTION_PROVIDER, activity.sales_related_actions(), provider="activity"
    )
    registry.register(
        iam.BASE_CURRENCY_CHANGE_GUARD, sales.base_currency_change_guard(), provider="sales"
    )
    # V6 C-08: 고객·영업기회 단건 탭 건수(견적), 영업기회 `create-quotation`, 견적이 있으면 기준 통화 변경 거부.
    # 견적은 고객·영업에 의존한다(반대 방향 금지).
    registry.register(
        customer.ACCOUNT_RELATED_COUNTER, quotation.account_related_counter(), provider="quotation"
    )
    registry.register(
        sales.OPPORTUNITY_RELATED_COUNTER,
        quotation.opportunity_related_counter(),
        provider="quotation",
    )
    registry.register(
        sales.RELATED_ACTION_PROVIDER, quotation.sales_related_actions(), provider="quotation"
    )
    registry.register(
        iam.BASE_CURRENCY_CHANGE_GUARD, quotation.base_currency_change_guard(), provider="quotation"
    )
    # V6 C-09: 보관 가드(필수 구현 모듈 quotation)·Lost 훅·이관 훅(필수)
    registry.register(
        customer.ACCOUNT_ARCHIVE_GUARD, quotation.account_archive_guard(), provider="quotation"
    )
    registry.register(
        sales.OPPORTUNITY_LOSE_HOOK, quotation.opportunity_lose_hook(), provider="quotation"
    )
    registry.register(
        sales.OPPORTUNITY_OWNER_CHANGED_HOOK,
        quotation.opportunity_owner_changed_hook(),
        provider="quotation",
    )
    # V6 C-10: 수락 → 수주 요청·Outbox(필수, 연동이 구현), 견적·기회 단건 연동 요약
    registry.register(
        quotation.QUOTATION_ACCEPTED_HANDLER,
        integration.quotation_accepted_handler(),
        provider="integration",
    )
    registry.register(
        quotation.INTEGRATION_SUMMARY_PROVIDER,
        integration.sales_order_summary(),
        provider="integration",
    )
    registry.register(
        sales.OPPORTUNITY_INTEGRATION_SUMMARY,
        integration.sales_order_summary(),
        provider="integration",
    )
    # V7 C-12: 고객 생성·연동 대상 변경·보관·재활성화 → Outbox `crm.customer.*`(필수, 연동이 구현)
    registry.register(
        customer.CUSTOMER_CHANGED_HANDLER,
        integration.customer_changed_handler(),
        provider="integration",
    )


def registered_metadata() -> MetaData:
    """모든 모듈의 ORM 모델이 올라간 metadata(`chz_crm.models`). 이 모듈을 import하면 등록된다.

    모델 사이에는 테이블 이름으로만 가리키는 FK가 있다(예: `integration_request` → `quotation_revision`, 모듈 경계상
    import 없음). 프로세스에 한쪽 모델만 올라가 있으면 flush 때 `NoReferencedTableError`가 나므로, 진입점(API·Worker)은
    모두 이 조립 지점을 거친다."""
    return orm_models.target_metadata


def assemble(settings: Settings | None = None) -> HookRegistry:
    """진입점 공통 조립: ORM 모델 전체 등록 + 훅 등록 + 필수 훅 검사(빠지면 `MissingHookError` — 시작하지 않는다).

    API(`chz_crm.main.create_app`)와 Worker(`python -m chz_crm.worker`)가 같은 함수를 부른다."""
    registered_metadata()
    registry = build_hook_registry(settings)
    registry.validate()
    return registry


def build_hook_registry(settings: Settings | None = None) -> HookRegistry:
    registry = HookRegistry(HOOK_POINTS)
    if settings is None:
        register_hook_implementations(registry)
    else:
        register_hook_implementations(registry, settings)
    return registry
