"""공통 코드값 관리 서비스 (V9): 목록·추가·수정·활성/비활성·삭제.

규칙은 기존 `reference_admin`이 맡는다: 시스템 코드셋의 값은 `code`·`requires_note` 변경·삭제 불가,
사용 중인 코드(`CODE_USAGE_GUARD` 훅)는 삭제 불가(비활성화만). 이 모듈은 규칙 위반을 API 오류로 옮기고 감사를 남긴다.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from chz_crm.modules.iam.application import reference_admin
from chz_crm.modules.iam.application.admin_users import invalid
from chz_crm.modules.iam.domain import reference_data as ref
from chz_crm.modules.iam.infrastructure.reference_models import CodeSet, CodeValue
from chz_crm.modules.iam.public import CODE_USAGE_GUARD
from chz_crm.shared.audit import record_audit
from chz_crm.shared.errors import ApiError
from chz_crm.shared.hooks import HookRegistry

_FIELD = {
    "code": "code",
    "label": "label",
    "requires_note": "requiresNote",
    "sort_order": "sortOrder",
}


@dataclass(frozen=True)
class ValueView:
    value: CodeValue
    code_set: CodeSet


def _not_found() -> ApiError:
    return ApiError(404, "NOT_FOUND", "Not Found")


def _conflict(code: str, detail: str) -> ApiError:
    return ApiError(409, code, "Conflict", detail=detail)


def _translate(exc: ref.ReferenceDataError) -> ApiError:
    if exc.code == ref.SYSTEM_CODE_PROTECTED:
        return _conflict(
            "SYSTEM_CODE_PROTECTED",
            "시스템 코드값은 코드·메모 필수 여부를 바꾸거나 삭제할 수 없습니다.",
        )
    if exc.code == ref.CODE_IN_USE:
        return _conflict("CODE_IN_USE", "사용 중인 코드는 삭제할 수 없습니다. 비활성화해 주세요.")
    if exc.code == ref.NOT_FOUND:
        return _not_found()
    return invalid("", exc.message)


# ------------------------------------------------------------------ 조회


def list_sets(session: Session) -> list[tuple[CodeSet, int]]:
    counts = dict(
        session.execute(
            select(CodeValue.code_set_id, func.count(CodeValue.id)).group_by(CodeValue.code_set_id)
        ).all()
    )
    sets = session.scalars(select(CodeSet).order_by(CodeSet.code, CodeSet.id)).all()
    return [(cs, int(counts.get(cs.id, 0))) for cs in sets]


def list_values(session: Session, code_set_id: UUID) -> list[ValueView] | None:
    code_set = session.get(CodeSet, code_set_id)
    if code_set is None:
        return None
    values = session.scalars(
        select(CodeValue)
        .where(CodeValue.code_set_id == code_set_id)
        .order_by(CodeValue.sort_order, CodeValue.code, CodeValue.id)
    )
    return [ValueView(v, code_set) for v in values]


def get_view(session: Session, code_set_id: UUID, value_id: UUID) -> ValueView | None:
    value = session.get(CodeValue, value_id)
    code_set = session.get(CodeSet, code_set_id)
    if value is None or code_set is None or value.code_set_id != code_set_id:
        return None
    return ValueView(value, code_set)


def lock_view(session: Session, code_set_id: UUID, value_id: UUID) -> ValueView:
    value = session.scalars(
        select(CodeValue)
        .where(CodeValue.id == value_id, CodeValue.code_set_id == code_set_id)
        .with_for_update()
    ).one_or_none()
    code_set = session.get(CodeSet, code_set_id)
    if value is None or code_set is None:
        raise _not_found()
    return ValueView(value, code_set)


def delete_block_reason(session: Session, hooks: HookRegistry, view: ValueView) -> str | None:
    """`availableActions.delete`의 불가 사유(등록 코드). 삭제할 수 있으면 None."""
    if view.code_set.is_system:
        return "SYSTEM_CODE_PROTECTED"
    rejections = hooks.run_guards(
        CODE_USAGE_GUARD,
        lambda guard: guard.check(
            session, code_set_code=view.code_set.code, code_value_id=view.value.id
        ),
    )
    return "CODE_IN_USE" if rejections else None


# ------------------------------------------------------------------ 변경


def _duplicate(
    session: Session, code_set_id: UUID, code: str, *, except_id: UUID | None = None
) -> bool:
    stmt = select(CodeValue.id).where(CodeValue.code_set_id == code_set_id, CodeValue.code == code)
    if except_id is not None:
        stmt = stmt.where(CodeValue.id != except_id)
    return session.scalar(stmt) is not None


def create_value(
    session: Session,
    code_set_id: UUID,
    *,
    code: str,
    label: str,
    requires_note: bool,
    sort_order: int,
) -> ValueView:
    code_set = session.get(CodeSet, code_set_id)
    if code_set is None:
        raise _not_found()
    if _duplicate(session, code_set_id, code):
        raise invalid("code", "같은 그룹에 이미 있는 코드입니다.")
    value = CodeValue(
        code_set_id=code_set_id,
        code=code,
        label=label,
        requires_note=requires_note,
        sort_order=sort_order,
        is_active=True,
    )
    try:
        with session.begin_nested():
            session.add(value)
            session.flush()
    except IntegrityError:  # 같은 코드의 동시 추가
        raise invalid("code", "같은 그룹에 이미 있는 코드입니다.") from None
    record_audit(session, "code_value.create", value)
    return ValueView(value, code_set)


def update_value(session: Session, view: ValueView, changes: dict[str, Any]) -> ValueView:
    value = view.value
    new_code = changes.get("code")
    if new_code is not None and new_code != value.code:
        if view.code_set.is_system:
            raise _translate(ref.ReferenceDataError(ref.SYSTEM_CODE_PROTECTED, "system"))
        if _duplicate(session, value.code_set_id, new_code, except_id=value.id):
            raise invalid("code", "같은 그룹에 이미 있는 코드입니다.")
    if (
        "requires_note" in changes
        and changes["requires_note"] != value.requires_note
        and view.code_set.is_system
    ):
        raise _translate(ref.ReferenceDataError(ref.SYSTEM_CODE_PROTECTED, "system"))
    before = (value.code, value.label, value.requires_note, value.sort_order)
    try:
        reference_admin.update_code_value(
            session,
            code_value_id=value.id,
            code=new_code,
            label=changes.get("label"),
            requires_note=changes.get("requires_note"),
            sort_order=changes.get("sort_order"),
        )
    except ref.ReferenceDataError as exc:
        raise _translate(exc) from None
    if (value.code, value.label, value.requires_note, value.sort_order) != before:
        record_audit(session, "code_value.update", value)
    return view


def set_active(session: Session, view: ValueView, *, active: bool) -> ValueView:
    if view.value.is_active == active:
        raise _conflict("INVALID_STATE_TRANSITION", "이미 그 상태입니다.")
    try:
        reference_admin.update_code_value(session, code_value_id=view.value.id, is_active=active)
    except ref.ReferenceDataError as exc:
        raise _translate(exc) from None
    record_audit(session, "code_value.activate" if active else "code_value.deactivate", view.value)
    return view


def delete_value(session: Session, hooks: HookRegistry, view: ValueView) -> None:
    value = view.value
    snapshot = {"code": (value.code, None), "label": (value.label, None)}
    value_id = value.id
    try:
        with session.begin_nested():
            reference_admin.delete_code_value(session, hooks, code_value_id=value_id)
    except ref.ReferenceDataError as exc:
        raise _translate(exc) from None
    except IntegrityError:  # 훅이 모르는 참조(FK)가 있다 — 사용 중으로 본다
        raise _conflict(
            "CODE_IN_USE", "사용 중인 코드는 삭제할 수 없습니다. 비활성화해 주세요."
        ) from None
    record_audit(session, "code_value.delete", entity_id=value_id, changes=snapshot)
