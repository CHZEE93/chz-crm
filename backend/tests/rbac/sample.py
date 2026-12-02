"""F-05 테스트 전용 샘플 리소스: 고객(Account)처럼 동작하는 소유자 기반 레코드. 업무 엔터티가 아니다.

업무 리소스는 PHASE 3에 생기므로 이 샘플로 RBAC 틀을 증명한다 — 실제 권한표의 `account.*` 권한을 쓴다
(영업 담당자 O+S, 영업 관리자·운영 관리자 C, 연동 운영자 S, 이관은 영업 관리자만).

- 리소스 스코프 함수 하나(`sample_scope`)를 `iam.register_resource_scope`로 등록하고 목록·검색·단건·집계·
  행위 대상 조회가 모두 그 객체(`SAMPLE_SCOPE`)를 거친다. 호출 기록(`SCOPE_CALLS`)으로 확인한다.
- 다른 담당자의 **활성** 레코드는 요약(SUMMARY: id·코드·이름·상태). 보관 레코드는 소유자·COMPANY 권한자만.
- 앱 metadata와 분리된 metadata라 마이그레이션·스키마 일치 검사에 섞이지 않는다.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse, Response
from pydantic import Field
from sqlalchemy import CheckConstraint, Column, MetaData, String, Table, Uuid
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from chz_crm.modules.iam import public as iam
from chz_crm.shared.api_model import ApiModel, ApiRequest
from chz_crm.shared.command import (
    Command,
    CommandContext,
    CommandResult,
    CommandRunnerDep,
    VersionedCommandRunnerDep,
)
from chz_crm.shared.concurrency import versioned_response
from chz_crm.shared.db import NAMING_CONVENTION
from chz_crm.shared.listing import FieldType, FilterField, ListQuery, ListSpec, SortField
from chz_crm.shared.model import CompanyScoped, Versioned, company_fk
from chz_crm.shared.openapi import problem_responses
from chz_crm.shared.uow import UnitOfWorkDep

PREFIX = "/api/v1/f05-samples"
STATUSES = ("ACTIVE", "ARCHIVED")


class F05Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


# FK 해석용 자리표시(실제 테이블은 마이그레이션이 만든다)
Table("company", F05Base.metadata, Column("id", Uuid, primary_key=True))
Table("app_user", F05Base.metadata, Column("id", Uuid, primary_key=True))
Table(
    "company_membership",
    F05Base.metadata,
    Column("id", Uuid, primary_key=True),
    Column("company_id", Uuid),
    Column("user_id", Uuid),
)


class SampleAccount(CompanyScoped, Versioned, F05Base):
    __tablename__ = "f05_sample_account"
    __company_table_args__ = (
        # 소유자 FK (data-model §1.1, V-26): 다른 기업 사용자를 DB가 막는다
        company_fk("owner_user_id", "company_membership", "user_id"),
        CheckConstraint("status IN ('ACTIVE', 'ARCHIVED')", name="status"),
    )

    code: Mapped[str] = mapped_column(String(30), nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    owner_user_id: Mapped[UUID] = mapped_column(Uuid, nullable=False)
    #: 요약에 나가면 안 되는 필드(본문 검사 대상)
    note: Mapped[str] = mapped_column(String(200), nullable=False, default="")


SAMPLE_TABLES = [SampleAccount.__table__]

# ---------------------------------------------------------------- 권한 선언 (모듈 수준 상수)

ACCOUNT_READ = iam.Permission("account.read")
ACCOUNT_CREATE = iam.Permission("account.create")
ACCOUNT_UPDATE = iam.Permission("account.update")
ACCOUNT_TRANSFER = iam.Permission("account.transfer")

# ---------------------------------------------------------------- 리소스 스코프 함수 (리소스당 하나)

#: 스코프 함수가 불린 기록(권한 문자열). 목록·단건·집계가 같은 함수를 쓰는지 확인용.
SCOPE_CALLS: list[str] = []


def sample_scope(authorization: iam.Authorization, permission: str) -> iam.RowScope:
    SCOPE_CALLS.append(permission)
    return iam.owner_scope(
        authorization,
        permission,
        owner_column=SampleAccount.owner_user_id,
        summary_when=SampleAccount.status == "ACTIVE",  # 보관 레코드는 요약으로도 보이지 않는다
    )


SAMPLE_SCOPE = iam.register_resource_scope(
    "f05_sample_account", entity=SampleAccount, read_permission="account.read", fn=sample_scope
)

# ---------------------------------------------------------------- 스키마

#: 요약 응답의 허용 필드 (D-11 A-1: 코드·표시명·활성)
SUMMARY_FIELDS = frozenset({"id", "code", "name", "status", "accessLevel"})


class SampleFull(ApiModel):
    id: UUID
    code: str
    name: str
    status: str
    owner_user_id: UUID
    note: str
    version: int
    access_level: Literal["FULL"] = "FULL"


class SampleSummary(ApiModel):
    id: UUID
    code: str
    name: str
    status: str
    access_level: Literal["SUMMARY"] = "SUMMARY"


def present(obj: SampleAccount, level: iam.AccessLevel) -> SampleFull | SampleSummary:
    """접근 수준대로 응답 형태를 고른다. SUMMARY는 허용 필드만 담는 별도 모델이다."""
    if level is iam.AccessLevel.FULL:
        return SampleFull(
            id=obj.id,
            code=obj.code,
            name=obj.name,
            status=obj.status,
            owner_user_id=obj.owner_user_id,
            note=obj.note,
            version=obj.version,
        )
    if level is iam.AccessLevel.SUMMARY:
        return SampleSummary(id=obj.id, code=obj.code, name=obj.name, status=obj.status)
    raise iam.not_found()


class CreateIn(ApiRequest):
    code: str = Field(min_length=1, max_length=30)
    name: str = Field(min_length=1, max_length=100)
    note: str = Field(default="", max_length=200)


class UpdateIn(ApiRequest):
    name: str = Field(min_length=1, max_length=100)


class TransferIn(ApiRequest):
    owner_user_id: UUID


SAMPLE_LIST = ListSpec(
    id_column=SampleAccount.id,
    filters={"status": FilterField(SampleAccount.status, FieldType.ENUM, choices=STATUSES)},
    sorts={"code": SortField(SampleAccount.code, FieldType.STRING)},
    default_sort=("code",),
    search=lambda q: SampleAccount.name.ilike(f"%{q}%") | SampleAccount.code.ilike(f"%{q}%"),
)

# ---------------------------------------------------------------- 라우터


def build_router() -> APIRouter:
    router = APIRouter(prefix=PREFIX, tags=["f05-sample"])

    @router.get("", openapi_extra=SAMPLE_LIST.openapi_extra())
    def list_samples(
        auth: Annotated[iam.Authorization, Depends(ACCOUNT_READ)],
        query: Annotated[ListQuery, Depends(SAMPLE_LIST.parse_request)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        rows, total = uow.run(lambda s: SAMPLE_SCOPE.list_page(s, query, auth))
        page = query.to_page([present(o, lv).to_json() for o, lv in rows], total)
        return JSONResponse(page.to_json())

    @router.get("/aggregate")
    def aggregate(
        auth: Annotated[iam.Authorization, Depends(ACCOUNT_READ)], uow: UnitOfWorkDep
    ) -> dict[str, int]:
        counts = uow.run(lambda s: SAMPLE_SCOPE.count_by_level(s, auth))
        return {
            "fullCount": counts[iam.AccessLevel.FULL],
            "summaryCount": counts[iam.AccessLevel.SUMMARY],
        }

    @router.get("/{sample_id}", responses=problem_responses(404))
    def get_sample(
        sample_id: UUID,
        auth: Annotated[iam.Authorization, Depends(ACCOUNT_READ)],
        uow: UnitOfWorkDep,
    ) -> JSONResponse:
        obj, level = uow.run(lambda s: SAMPLE_SCOPE.get(s, sample_id, auth))
        body = present(obj, level)
        if isinstance(body, SampleFull):
            return versioned_response(body, body.version)
        return JSONResponse(body.to_json())

    @router.post(
        "",
        status_code=201,
        dependencies=[Depends(ACCOUNT_CREATE.declared)],
        responses=problem_responses(403, 422),
    )
    def create_sample(body: CreateIn, runner: CommandRunnerDep) -> Response:
        def execute(ctx: CommandContext) -> CommandResult:
            me = ctx.tenant.user_id
            iam.lock_assignable_member(ctx.session, company_id=ctx.tenant.company_id, user_id=me)
            obj = SampleAccount(
                code=body.code, name=body.name, status="ACTIVE", owner_user_id=me, note=body.note
            )
            ctx.session.add(obj)
            ctx.session.flush()
            return CommandResult(
                present(obj, iam.AccessLevel.FULL), status=201, version=obj.version
            )

        return runner.run(Command(authorize=ACCOUNT_CREATE.authorize, execute=execute))

    @router.patch(
        "/{sample_id}",
        dependencies=[Depends(ACCOUNT_UPDATE.declared)],
        responses=problem_responses(403, 404, 412, 428),
    )
    def update_sample(
        sample_id: UUID, body: UpdateIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        def scope(ctx: CommandContext) -> None:
            auth: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
            ctx.target, _ = SAMPLE_SCOPE.get(
                ctx.session, sample_id, auth, "account.update", for_update=True
            )

        def execute(ctx: CommandContext) -> CommandResult:
            ctx.target.name = body.name
            ctx.session.flush()
            return CommandResult(
                present(ctx.target, iam.AccessLevel.FULL), version=ctx.target.version
            )

        return runner.run(
            Command(
                authorize=ACCOUNT_UPDATE.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    @router.post(
        "/{sample_id}/actions/transfer",
        dependencies=[Depends(ACCOUNT_TRANSFER.declared)],
        responses=problem_responses(403, 404, 409, 412, 428),
    )
    def transfer_sample(
        sample_id: UUID, body: TransferIn, runner: VersionedCommandRunnerDep
    ) -> Response:
        def scope(ctx: CommandContext) -> None:
            auth: iam.Authorization = ctx.data[iam.AUTHORIZATION_CONTEXT_KEY]
            # 범위 밖·없음은 먼저 404 (잠그지 않고 확인)
            SAMPLE_SCOPE.get(ctx.session, sample_id, auth, "account.transfer")
            # 잠금 순서(rules §3.1): company_membership(FOR SHARE) → 대상 행(FOR UPDATE)
            iam.lock_assignable_member(
                ctx.session, company_id=ctx.tenant.company_id, user_id=body.owner_user_id
            )
            ctx.target, _ = SAMPLE_SCOPE.get(
                ctx.session, sample_id, auth, "account.transfer", for_update=True
            )

        def execute(ctx: CommandContext) -> CommandResult:
            ctx.target.owner_user_id = body.owner_user_id
            ctx.session.flush()
            return CommandResult(
                present(ctx.target, iam.AccessLevel.FULL), version=ctx.target.version
            )

        return runner.run(
            Command(
                authorize=ACCOUNT_TRANSFER.authorize,
                scope=scope,
                current_version=lambda ctx: ctx.target.version,
                execute=execute,
            )
        )

    return router


def sample_row(**values: Any) -> SampleAccount:
    return SampleAccount(**values)
