"""V1 고객·담당자 감사 시나리오 (tests/f06/audit_coverage.py가 등록한다). 실제 application 서비스 경로로 실행한다.

행위자는 시나리오 기업의 구성원(ADMIN + SALES_MANAGER 권한 — 이관 권한 포함)이고, 이관의 새 소유자는
`ScenarioContext.peer_user_id`다.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any
from uuid import UUID

from chz_crm.composition import build_hook_registry
from chz_crm.modules.customer.application import accounts, contacts
from chz_crm.modules.customer.application.dto import (
    AccountCreateIn,
    AccountPatchIn,
    ContactCreateIn,
    ContactPatchIn,
)
from chz_crm.modules.iam import public as iam
from chz_crm.shared.model import new_id

if TYPE_CHECKING:
    from tests.f06.audit_coverage import ScenarioContext

ROLES = (iam.RoleCode.ADMIN, iam.RoleCode.SALES_MANAGER)


def authorization(ctx: ScenarioContext) -> iam.Authorization:
    return iam.Authorization(
        company_id=ctx.tenant.company_id,
        user_id=ctx.tenant.user_id,
        roles=frozenset(r.value for r in ROLES),
        grants=iam.grants_of_roles(ROLES),
    )


def _number() -> str:
    return f"T-{new_id().hex[-12:]}"


def create_account(ctx: ScenarioContext, **fields: Any) -> UUID:
    body = AccountCreateIn.model_validate({"name": f"감사 시나리오 고객 {new_id().hex}", **fields})
    auth = authorization(ctx)
    result: UUID = ctx.uow().run(
        lambda s: (
            accounts.create_account(
                s, auth, body, allocate_number=_number, hooks=build_hook_registry()
            ).id
        )
    )
    return result


def _update_account(ctx: ScenarioContext) -> UUID:
    account_id = create_account(ctx)
    auth = authorization(ctx)

    def fn(s: Any) -> None:
        account = accounts.load_for_command(s, auth, account_id, "account.update")
        accounts.update_account(
            s,
            auth,
            account,
            AccountPatchIn.model_validate({"name": "바뀐 이름"}),
            hooks=build_hook_registry(),
        )

    ctx.uow().run(fn)
    return account_id


def archive(ctx: ScenarioContext, account_id: UUID) -> None:
    auth = authorization(ctx)
    hooks = build_hook_registry()

    def fn(s: Any) -> None:
        account = accounts.load_for_command(s, auth, account_id, "account.archive")
        accounts.archive_account(s, hooks, auth, account, ctx.uow().now)

    ctx.uow().run(fn)


def reactivate(ctx: ScenarioContext, account_id: UUID) -> None:
    auth = authorization(ctx)

    def fn(s: Any) -> None:
        account = accounts.load_for_command(s, auth, account_id, "account.reactivate")
        accounts.reactivate_account(s, account, hooks=build_hook_registry())

    ctx.uow().run(fn)


def _archive(ctx: ScenarioContext) -> UUID:
    account_id = create_account(ctx)
    archive(ctx, account_id)
    return account_id


def _reactivate(ctx: ScenarioContext) -> UUID:
    account_id = _archive(ctx)
    reactivate(ctx, account_id)
    return account_id


def _transfer_account(ctx: ScenarioContext) -> UUID:
    assert ctx.peer_user_id is not None
    peer = ctx.peer_user_id
    account_id = create_account(ctx)
    auth = authorization(ctx)

    def fn(s: Any) -> None:
        account = accounts.load_for_transfer(s, auth, account_id, peer)
        accounts.transfer_account(s, account, peer)

    ctx.uow().run(fn)
    return account_id


def _duplicate_override(ctx: ScenarioContext) -> UUID:
    name = f"중복 사유 시나리오 {new_id().hex}"
    create_account(ctx, name=name)
    return create_account(ctx, name=name, duplicateOverrideReason="계열사 별도 법인")


def create_contact(ctx: ScenarioContext) -> UUID:
    account_id = create_account(ctx)
    auth = authorization(ctx)
    body = ContactCreateIn.model_validate({"accountId": str(account_id), "name": "감사 담당자"})
    result: UUID = ctx.uow().run(lambda s: contacts.create_contact(s, auth, body).id)
    return result


def _update_contact(ctx: ScenarioContext) -> UUID:
    contact_id = create_contact(ctx)
    auth = authorization(ctx)

    def fn(s: Any) -> None:
        contact = contacts.load_for_command(s, auth, contact_id, "contact.update")
        contacts.update_contact(s, contact, ContactPatchIn.model_validate({"jobTitle": "팀장"}))

    ctx.uow().run(fn)
    return contact_id


def _deactivate_contact(ctx: ScenarioContext) -> UUID:
    contact_id = create_contact(ctx)
    auth = authorization(ctx)

    def fn(s: Any) -> None:
        contact = contacts.load_for_deactivate(s, auth, contact_id)
        contacts.deactivate_contact(s, contact, "이직")

    ctx.uow().run(fn)
    return contact_id


def _reactivate_contact(ctx: ScenarioContext) -> UUID:
    contact_id = _deactivate_contact(ctx)
    auth = authorization(ctx)

    def fn(s: Any) -> None:
        contact = contacts.load_for_command(s, auth, contact_id, "contact.reactivate")
        contacts.reactivate_contact(s, contact, "복직")

    ctx.uow().run(fn)
    return contact_id


def _transfer_contact(ctx: ScenarioContext) -> UUID:
    assert ctx.peer_user_id is not None
    peer = ctx.peer_user_id
    contact_id = create_contact(ctx)
    auth = authorization(ctx)

    def fn(s: Any) -> None:
        contact = contacts.load_for_command(s, auth, contact_id, "contact.transfer", new_owner=peer)
        contacts.transfer_contact(s, contact, peer)

    ctx.uow().run(fn)
    return contact_id


#: (행위, 시나리오)
SCENARIOS: list[tuple[str, Callable[[ScenarioContext], UUID]]] = [
    ("account.create", create_account),
    ("account.update", _update_account),
    ("account.archive", _archive),
    ("account.reactivate", _reactivate),
    ("account.transfer", _transfer_account),
    ("account.duplicate_override", _duplicate_override),
    ("contact.create", create_contact),
    ("contact.update", _update_contact),
    ("contact.transfer", _transfer_contact),
    ("contact.deactivate", _deactivate_contact),
    ("contact.reactivate", _reactivate_contact),
]

#: 상태 전이 명령: (행위, 준비, 명령, (이전, 이후))
TRANSITIONS: list[
    tuple[
        str,
        Callable[[ScenarioContext], UUID],
        Callable[[ScenarioContext, UUID], object],
        tuple[str, str],
    ]
] = [
    ("account.archive", create_account, archive, ("ACTIVE", "ARCHIVED")),
    ("account.reactivate", _archive, reactivate, ("ARCHIVED", "ACTIVE")),
]
