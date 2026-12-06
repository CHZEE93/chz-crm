"""명령(생성·행위 POST, PATCH) 실행기 — 검사 순서를 구조로 강제한다 (rules §7, api-conventions §8).

```
인증 → CSRF → 전송 멱등 재생 → 권한 → 데이터 범위 → 업무 멱등 → If-Match → 상태·규칙(실행)
```

엔드포인트는 단계를 **함수로 선언만** 하고 순서는 실행기가 정한다. 그래서 응답이 유실된 뒤 옛 `If-Match`를
들고 같은 키로 재시도하면 버전 검사(412)보다 먼저 첫 응답이 재생된다.

```python
@router.post("/opportunities/{opp_id}/actions/lose", responses=problem_responses(409, 412, 428))
def lose(opp_id: UUID, body: LoseIn, runner: VersionedCommandRunnerDep) -> Response:
    return runner.run(Command(
        authorize=require_permission("opportunity.lose"),         # F-05. 재생할 때도 다시 부른다
        scope=lambda ctx: ctx.load_target(Opportunity, opp_id),   # 데이터 범위(없음·범위 밖 = 404)
        current_version=lambda ctx: ctx.target.version,           # If-Match 대상
        execute=lambda ctx: service.lose(ctx, body),              # CommandResult | Rejected
    ))
```

- 인증·CSRF는 요청 단위 가드(`RequestGuards`, `app.state.request_guards`)다. 앱(`create_app`)에는 F-04의 세션 쿠키
  인증·`X-CSRF-Token` 가드가 설치된다(`chz_crm.modules.iam.api.guards`). 이 모듈의 기본 가드
  (`request.state.tenant`가 없으면 401, CSRF 검사 없음)는 가드를 갈아 끼우는 테스트용 대역이다.
- 명령 실행기를 쓰지 않는 라우트는 의존성 `AuthenticatedTenant`(조회) 또는 `AuthenticatedMutation`
  (상태 변경: 인증 → CSRF)으로 같은 가드를 부른다.
- 전송 멱등부터 실행까지는 **한 트랜잭션**(Unit of Work)이다. 멱등 `IN_PROGRESS` 행은 업무 변경과 같이
  커밋·롤백된다. 거부 + 커밋(`Rejected`, rules §5 방식 A)이면 커밋 전에 그 행을 지운다.
- 같은 키 경합: 뒤 요청은 삽입에서 대기 → 앞 요청 커밋 시 **새 트랜잭션에서** 다시 읽어 재생,
  대기 상한(`idempotency_lock_timeout_ms`) 초과는 409 `IDEMPOTENCY_IN_PROGRESS`.
- 재생 전에 권한 단계(`authorize_replay`, 기본 `authorize`)를 다시 부른다.
"""

from __future__ import annotations

import enum
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Annotated, Any, TypeVar
from uuid import UUID

from fastapi import Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from chz_crm.shared import idempotency
from chz_crm.shared.api_model import ApiModel
from chz_crm.shared.concurrency import ETAG_HEADER, IfMatchHeader, check_if_match, etag
from chz_crm.shared.config import Settings
from chz_crm.shared.errors import ApiError
from chz_crm.shared.hashing import request_hash
from chz_crm.shared.tenancy import TenantContext
from chz_crm.shared.uow import Rejected

E = TypeVar("E")


class Stage(enum.StrEnum):
    AUTHENTICATE = "authenticate"
    CSRF = "csrf"
    IDEMPOTENCY_REPLAY = "idempotency_replay"
    AUTHORIZE = "authorize"
    SCOPE = "scope"
    BUSINESS_IDEMPOTENCY = "business_idempotency"
    IF_MATCH = "if_match"
    EXECUTE = "execute"


#: rules §7 검사 순서. 실행기는 이 순서로만 단계를 부른다.
STAGE_ORDER: tuple[Stage, ...] = tuple(Stage)


class IdempotencyMode(enum.StrEnum):
    NONE = "none"  # 키를 받지 않는다(헤더가 와도 무시하지 않고 400 — 아래 참조)
    OPTIONAL = "optional"  # 모든 생성·행위 POST 기본값 (api §8)
    REQUIRED = "required"  # Lead convert·견적 accept·연동 retry (api §8)


# ------------------------------------------------------------------ 요청·결과


@dataclass(frozen=True)
class RequestInfo:
    method: str
    path: str
    query: tuple[tuple[str, str], ...]
    body: bytes
    idempotency_key: str | None
    if_match: str | None

    @property
    def request_hash(self) -> str:
        return request_hash(self.method, self.path, self.query, self.body)


@dataclass(frozen=True)
class CommandResult:
    """성공 응답. `version`이 있으면 `ETag`, `location`이 있으면 `Location` 헤더를 붙인다."""

    body: ApiModel | Mapping[str, Any] | None
    status: int = 200
    version: int | None = None
    location: str | None = None
    #: 멱등 기록에 남길 결과 참조(예: "opportunity:<uuid>")
    resource_ref: str | None = None


@dataclass(frozen=True)
class StoredResponse:
    status: int
    body: Any
    headers: dict[str, str]

    def to_response(self) -> Response:
        if self.body is None:
            return Response(status_code=self.status, headers=self.headers)
        return JSONResponse(self.body, status_code=self.status, headers=self.headers)

    @classmethod
    def of(cls, result: CommandResult) -> StoredResponse:
        if not 200 <= result.status < 300:
            raise ValueError("CommandResult는 성공(2xx) 응답만 담는다. 거부는 ApiError·Rejected로")
        body = result.body.to_json() if isinstance(result.body, ApiModel) else result.body
        headers: dict[str, str] = {}
        if result.version is not None:
            headers[ETAG_HEADER] = etag(result.version)
        if result.location is not None:
            headers["Location"] = result.location
        return cls(result.status, body, headers)


@dataclass
class CommandContext:
    """단계 함수가 받는 컨텍스트. 단계 사이 값은 `target`·`data`로 넘긴다."""

    session: Session
    tenant: TenantContext
    now: datetime
    request: RequestInfo
    #: 재생 경로인지(권한 재검사 단계에서 구분용)
    replay: bool = False
    #: 앱의 동기 훅 레지스트리(`app.state.hooks`). 응답을 만들 때 하류 건수(`relatedCounts`)를 합치는 데 쓴다(V4)
    hooks: Any = None
    #: 데이터 범위 단계가 조회·잠근 대상
    target: Any = None
    data: dict[str, Any] = field(default_factory=dict)
    #: 이 시도(트랜잭션)에서 지난 단계
    trail: list[Stage] = field(default_factory=list)
    #: 요청 전체의 단계 기록(실행기 소유, `request.state.command_trail`)
    sink: list[Stage] = field(default_factory=list)

    def enter(self, stage: Stage) -> None:
        if self.trail and STAGE_ORDER.index(stage) < STAGE_ORDER.index(self.trail[-1]):
            raise RuntimeError(f"검사 순서 위반: {self.trail[-1]} 뒤에 {stage}")
        self.trail.append(stage)
        self.sink.append(stage)

    def load_target(self, entity: type[E], entity_id: UUID, *, for_update: bool = True) -> E:
        """대상 조회(자동 기업 필터). 없음·다른 기업은 같은 404 (api §6). 기본은 `FOR UPDATE`."""
        stmt = select(entity).where(entity.id == entity_id)  # type: ignore[attr-defined]
        if for_update:
            stmt = stmt.with_for_update()
        obj = self.session.scalars(stmt).one_or_none()
        if obj is None:
            raise ApiError(404, "NOT_FOUND", "Not Found")
        self.target = obj
        return obj


StageFn = Callable[[CommandContext], None]


@dataclass(frozen=True)
class Command:
    """한 요청의 단계 선언. 순서는 실행기가 정한다."""

    #: 권한(행위). F-05가 채운다. 선언을 빠뜨릴 수 없게 필수다.
    authorize: StageFn
    #: 상태·업무 규칙 + 변경. 성공은 `CommandResult`, 거부 + 커밋은 `Rejected`, 일반 거부는 예외.
    execute: Callable[[CommandContext], CommandResult | Rejected]
    #: 데이터 범위: 대상 조회·잠금(`ctx.load_target`).
    scope: StageFn | None = None
    #: 업무 멱등(PHASE 3: 전환·수락). 이미 처리된 같은 입력이면 첫 결과(`CommandResult`)를 돌려준다.
    business_idempotency: Callable[[CommandContext], CommandResult | None] | None = None
    #: If-Match 대상의 현재 버전. None이면 If-Match를 검사하지 않는다(생성 등).
    current_version: Callable[[CommandContext], int] | None = None
    idempotency: IdempotencyMode = IdempotencyMode.OPTIONAL
    #: 재생 전 권한 재검사. None이면 `authorize`를 다시 부른다.
    authorize_replay: StageFn | None = None


# ------------------------------------------------------------------ 요청 가드 (인증·CSRF)


def _default_authenticate(request: Request) -> TenantContext:
    tenant = getattr(request.state, "tenant", None)
    if not isinstance(tenant, TenantContext):
        raise ApiError(401, "UNAUTHENTICATED", "Unauthenticated", next_action="LOGIN")
    return tenant


def _default_csrf(request: Request) -> None:
    """테스트 대역용 자리표시자. 앱의 실제 CSRF 가드는 F-04(`iam.api.guards`)가 설치한다."""


@dataclass(frozen=True)
class RequestGuards:
    authenticate: Callable[[Request], TenantContext] = _default_authenticate
    csrf: Callable[[Request], None] = _default_csrf


def install_request_guards(app: FastAPI, guards: RequestGuards | None = None) -> None:
    app.state.request_guards = guards or RequestGuards()


def request_guards(request: Request) -> RequestGuards:
    guards: RequestGuards = getattr(request.app.state, "request_guards", RequestGuards())
    return guards


def require_authenticated(request: Request) -> TenantContext:
    """조회 라우트의 인증(검사 순서 첫 단계). 기업 컨텍스트를 돌려주고 `request.state.tenant`에도 둔다."""
    return request_guards(request).authenticate(request)


def require_authenticated_mutation(request: Request) -> TenantContext:
    """명령 실행기를 쓰지 않는 상태 변경 라우트(예: 로그아웃): 인증 → CSRF (rules §7 검사 순서)."""
    guards = request_guards(request)
    tenant = guards.authenticate(request)
    guards.csrf(request)
    return tenant


AuthenticatedTenant = Annotated[TenantContext, Depends(require_authenticated)]
AuthenticatedMutation = Annotated[TenantContext, Depends(require_authenticated_mutation)]


# ------------------------------------------------------------------ 실행기

_MAX_ATTEMPTS = 3


class CommandRunner:
    def __init__(self, request: Request, info: RequestInfo) -> None:
        self._request = request
        self.info = info
        self.trail: list[Stage] = []

    @property
    def _settings(self) -> Settings:
        settings: Settings = self._request.app.state.settings
        return settings

    def run(self, command: Command) -> Response:
        request = self._request
        guards = request_guards(request)
        self.trail = []
        request.state.command_trail = self.trail

        self._enter(Stage.AUTHENTICATE)
        tenant = guards.authenticate(request)
        self._enter(Stage.CSRF)
        guards.csrf(request)

        key = idempotency.validate_key(self.info.idempotency_key)
        if command.idempotency is IdempotencyMode.REQUIRED and key is None:
            raise idempotency.key_required()
        if command.idempotency is IdempotencyMode.NONE and key is not None:
            raise ApiError(
                400,
                "BAD_REQUEST",
                "Bad Request",
                detail="이 요청은 Idempotency-Key를 받지 않습니다.",
            )

        for _ in range(_MAX_ATTEMPTS):
            try:
                return self._attempt(command, tenant, key).to_response()
            except idempotency.IdempotencyKeyCommitted as exc:
                stored = self._replay_committed(command, tenant, str(exc.args[0]))
                if stored is not None:
                    return stored.to_response()
                # 앞 요청 기록이 그사이 사라졌다(만료 정리 등) — 처음부터 다시
        raise idempotency.in_progress()

    # -------------------------------------------------------------- 내부

    def _enter(self, stage: Stage) -> None:
        self.trail.append(stage)

    def _context(self, session: Session, tenant: TenantContext, now: datetime) -> CommandContext:
        return CommandContext(
            session=session,
            tenant=tenant,
            now=now,
            request=self.info,
            sink=self.trail,
            hooks=getattr(self._request.app.state, "hooks", None),
        )

    def _uow_now(self) -> datetime:
        now: datetime = self._request.state.business_now
        return now

    def _attempt(self, command: Command, tenant: TenantContext, key: str | None) -> StoredResponse:
        database = self._request.app.state.database
        now = self._uow_now()
        uow = database.unit_of_work(now=now, tenant=tenant)
        pending: list[idempotency.IdempotencyRecord] = []

        def drop_in_progress(session: Session, _: Rejected) -> None:
            for record in pending:
                idempotency.discard(session, record)

        uow.on_rejected_commit(drop_in_progress)
        settings = self._settings

        def fn(session: Session) -> StoredResponse | Rejected:
            ctx = self._context(session, tenant, now)
            if key is not None:
                ctx.enter(Stage.IDEMPOTENCY_REPLAY)
                existing = idempotency.find(session, user_id=tenant.user_id, key=key)
                if existing is not None and not idempotency.is_expired(existing, now):
                    return self._replay(command, ctx, existing)
                pending.append(
                    idempotency.begin(
                        session,
                        user_id=tenant.user_id,
                        key=key,
                        request_hash=self.info.request_hash,
                        now=now,
                        retention=timedelta(hours=settings.idempotency_retention_hours),
                        lock_timeout_ms=settings.idempotency_lock_timeout_ms,
                        expired=existing,
                    )
                )

            ctx.enter(Stage.AUTHORIZE)
            command.authorize(ctx)
            if command.scope is not None:
                ctx.enter(Stage.SCOPE)
                command.scope(ctx)
            result: CommandResult | Rejected | None = None
            if command.business_idempotency is not None:
                ctx.enter(Stage.BUSINESS_IDEMPOTENCY)
                result = command.business_idempotency(ctx)
            if result is None:
                if command.current_version is not None:
                    ctx.enter(Stage.IF_MATCH)
                    check_if_match(self.info.if_match, command.current_version(ctx))
                ctx.enter(Stage.EXECUTE)
                result = command.execute(ctx)
            if isinstance(result, Rejected):
                return result
            stored = StoredResponse.of(result)
            for record in pending:
                idempotency.complete(
                    session,
                    record,
                    status=stored.status,
                    body=stored.body,
                    headers=stored.headers,
                    resource_ref=result.resource_ref,
                )
            return stored

        outcome: StoredResponse | Rejected = uow.run(fn)
        if isinstance(outcome, Rejected):
            raise outcome.to_api_error()  # 커밋 뒤 409 (rules §5 방식 A)
        return outcome

    def _replay(
        self, command: Command, ctx: CommandContext, record: idempotency.IdempotencyRecord
    ) -> StoredResponse:
        if record.request_hash != self.info.request_hash:
            raise idempotency.key_reused()
        if record.status != idempotency.COMPLETED or record.response_status is None:
            raise idempotency.in_progress()  # 방어: 커밋된 IN_PROGRESS는 생기지 않는다
        ctx.replay = True
        ctx.enter(Stage.AUTHORIZE)
        (command.authorize_replay or command.authorize)(ctx)
        return StoredResponse(
            status=record.response_status,
            body=record.response_body,
            headers=dict(record.response_headers or {}),
        )

    def _replay_committed(
        self, command: Command, tenant: TenantContext, key: str
    ) -> StoredResponse | None:
        """앞 요청이 커밋된 뒤(23505) **새 트랜잭션**에서 다시 읽어 재생한다."""
        database = self._request.app.state.database
        now = self._uow_now()

        def fn(session: Session) -> StoredResponse | None:
            ctx = self._context(session, tenant, now)
            ctx.enter(Stage.IDEMPOTENCY_REPLAY)
            record = idempotency.find(session, user_id=tenant.user_id, key=key)
            if record is None or idempotency.is_expired(record, now):
                return None
            return self._replay(command, ctx, record)

        result: StoredResponse | None = database.unit_of_work(now=now, tenant=tenant).run(fn)
        return result


IdempotencyKeyHeader = Annotated[
    str | None,
    Header(
        alias=idempotency.IDEMPOTENCY_KEY_HEADER,
        description=idempotency.IDEMPOTENCY_KEY_DESCRIPTION,
    ),
]


async def _request_info(
    request: Request, idempotency_key: str | None, if_match: str | None
) -> RequestInfo:
    body = await request.body()
    return RequestInfo(
        method=request.method,
        path=request.url.path,
        query=tuple(request.query_params.multi_items()),
        body=body,
        idempotency_key=idempotency_key,
        if_match=if_match,
    )


async def get_command_runner(
    request: Request, idempotency_key: IdempotencyKeyHeader = None
) -> CommandRunner:
    """생성 등 If-Match가 없는 명령. OpenAPI에 `Idempotency-Key` 헤더가 나온다."""
    return CommandRunner(request, await _request_info(request, idempotency_key, None))


async def get_versioned_command_runner(
    request: Request,
    idempotency_key: IdempotencyKeyHeader = None,
    if_match: IfMatchHeader = None,
) -> CommandRunner:
    """PATCH·행위 명령. OpenAPI에 `Idempotency-Key`·`If-Match` 헤더가 나온다."""
    return CommandRunner(request, await _request_info(request, idempotency_key, if_match))


CommandRunnerDep = Annotated[CommandRunner, Depends(get_command_runner)]
VersionedCommandRunnerDep = Annotated[CommandRunner, Depends(get_versioned_command_runner)]
