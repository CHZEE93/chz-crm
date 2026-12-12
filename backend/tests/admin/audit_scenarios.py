"""V9 시스템 관리 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다."""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import Engine, select

from chz_crm.composition import build_hook_registry
from chz_crm.modules.iam import public as iam
from chz_crm.modules.iam.application import admin_codes, admin_company, admin_users
from chz_crm.modules.iam.domain.rbac import RoleCode
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet
from chz_crm.shared.model import new_id
from tests.conftest import T0

if TYPE_CHECKING:
    from tests.f06.audit_coverage import ScenarioContext


#: tests/f06/conftest.py의 autouse 픽스처가 넣는 소유자 엔진(역할 시드는 시드 경로 전용이라 런타임 역할이 못 한다)
OWNER_ENGINE: Engine | None = None


def _seed_roles(ctx: ScenarioContext) -> None:
    """감사 틀의 기업은 시드 없는 빈 기업이다 — 기본 역할만 시드 경로(소유자 연결)로 채운다(멱등)."""
    assert OWNER_ENGINE is not None
    with OWNER_ENGINE.begin() as conn:
        iam.seed_company_roles(
            conn, company_id=ctx.tenant.company_id, actor_user_id=ctx.tenant.user_id, now=T0
        )


def _ensure_set(s: Any) -> UUID:
    found = s.scalar(select(CodeSet.id).where(CodeSet.code == "LEAD_SOURCE"))
    if found is not None:
        return found  # type: ignore[no-any-return]
    obj = CodeSet(code="LEAD_SOURCE", name="리드 출처", is_system=False)
    s.add(obj)
    s.flush()
    return obj.id  # type: ignore[no-any-return]


def _new_user(s: Any, ctx: ScenarioContext) -> admin_users.UserRow:
    return admin_users.create_user(
        s,
        company_id=ctx.tenant.company_id,
        now=T0,
        email=f"audit-{new_id().hex[-12:]}@admin.test",
        display_name="감사 시나리오 사용자",
        password="audit-scenario-pw-1",
        roles=[RoleCode.SALES_REP],
    )


def _user_scenario(
    step: Callable[[Any, admin_users.UserRow, ScenarioContext], None],
) -> Callable[[ScenarioContext], UUID]:
    def run(ctx: ScenarioContext) -> UUID:
        _seed_roles(ctx)

        def fn(s: Any) -> UUID:
            row = _new_user(s, ctx)
            step(s, row, ctx)
            return row.membership.id

        result: UUID = ctx.uow().run(fn)
        return result

    return run


def _update(s: Any, row: admin_users.UserRow, ctx: ScenarioContext) -> None:
    admin_users.update_user(s, row, display_name="바뀐 표시명", now=T0)


def _assign(s: Any, row: admin_users.UserRow, ctx: ScenarioContext) -> None:
    admin_users.assign_roles(
        s, row, actor_user_id=ctx.tenant.user_id, roles=[RoleCode.SALES_MANAGER], now=T0
    )


def _deactivate(s: Any, row: admin_users.UserRow, ctx: ScenarioContext) -> None:
    admin_users.deactivate(s, row, actor_user_id=ctx.tenant.user_id, now=T0)


def _reactivate(s: Any, row: admin_users.UserRow, ctx: ScenarioContext) -> None:
    admin_users.deactivate(s, row, actor_user_id=ctx.tenant.user_id, now=T0)
    admin_users.reactivate(s, row, now=T0)


def _company_update(ctx: ScenarioContext) -> UUID:
    hooks = build_hook_registry()

    def fn(s: Any) -> UUID:
        company = admin_company.lock(s, company_id=ctx.tenant.company_id)
        admin_company.update(s, hooks, company, {"name": f"감사 기업 {new_id().hex[-6:]}"})
        return company.id

    result: UUID = ctx.uow().run(fn)
    return result


def _value_scenario(
    step: Callable[[Any, admin_codes.ValueView], None],
) -> Callable[[ScenarioContext], UUID]:
    def run(ctx: ScenarioContext) -> UUID:

        def fn(s: Any) -> UUID:
            set_id = _ensure_set(s)
            view = admin_codes.create_value(
                s,
                set_id,
                code=f"AUD_{new_id().hex[-10:].upper()}",
                label="감사",
                requires_note=False,
                sort_order=1,
            )
            step(s, view)
            return view.value.id

        result: UUID = ctx.uow().run(fn)
        return result

    return run


def _noop(s: Any, view: admin_codes.ValueView) -> None:
    return None


def _value_update(s: Any, view: admin_codes.ValueView) -> None:
    admin_codes.update_value(s, view, {"label": "바뀐 라벨"})


def _value_deactivate(s: Any, view: admin_codes.ValueView) -> None:
    admin_codes.set_active(s, view, active=False)


def _value_activate(s: Any, view: admin_codes.ValueView) -> None:
    admin_codes.set_active(s, view, active=False)
    admin_codes.set_active(s, view, active=True)


def _value_delete(s: Any, view: admin_codes.ValueView) -> None:
    admin_codes.delete_value(s, build_hook_registry(), view)


SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("membership.create", _user_scenario(lambda s, row, ctx: None)),
    ("membership.update", _user_scenario(_update)),
    ("membership.assign_roles", _user_scenario(_assign)),
    ("membership.deactivate", _user_scenario(_deactivate)),
    ("membership.reactivate", _user_scenario(_reactivate)),
    ("company.update", _company_update),
    ("code_value.create", _value_scenario(_noop)),
    ("code_value.update", _value_scenario(_value_update)),
    ("code_value.activate", _value_scenario(_value_activate)),
    ("code_value.deactivate", _value_scenario(_value_deactivate)),
    ("code_value.delete", _value_scenario(_value_delete)),
]
