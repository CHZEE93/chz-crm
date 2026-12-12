# CHZ CRM backend

Python 3.14 · FastAPI · SQLAlchemy 2.1(동기) · Alembic · Pydantic v2 · PostgreSQL 18. 모듈형 모놀리스: API와 Worker는 같은 이미지, 다른 진입점.
버전 고정과 근거: [docs/backend/tech-facts-verification.md](../docs/backend/tech-facts-verification.md) §2.

패키지 관리 도구는 **uv**: 해시가 들어간 단일 잠금 파일(`uv.lock`)로 로컬·이미지·CI 설치를 같게 하고 의존성 그룹·빌드를 한 도구로 처리한다.

## 구조

```
src/chz_crm/
  main.py              API 진입점·composition root (uvicorn chz_crm.main:create_app --factory)
  worker/              Worker 진입점(python -m chz_crm.worker), 리더 잠금(T-4), 폴링 루프 자리
  shared/              공유 커널: config(환경 변수), clock(업무 시각), db(주 풀·보조 풀), errors(RFC 9457),
                       request_context(traceId·요청당 업무 시각), logging(JSON)
                       F-02 공통 데이터 기반:
                       model(CompanyScoped·Versioned·company_fk·제외 목록), tenancy(기업 컨텍스트·자동 필터·
                       SET LOCAL·공통 컬럼), uow(UnitOfWork·Rejected·VersionConflict), locking(상위 행 잠금·
                       순서·T-1), sql(tenant_sql 직접 SQL 헬퍼), db_roles·migration_ops(DB 역할 3종·RLS 헬퍼·기업 생성),
                       rls(RLS 정책 정의, F-03)
                       F-07 API 공통:
                       command(검사 순서 강제 실행기), idempotency(전송 멱등 저장소), concurrency(ETag·If-Match),
                       listing(필터·정렬·페이지), decimals(고정 자릿수), api_model(camelCase), hashing(정규 해시),
                       error_codes(422 업무 코드), lock_timeout(구간 한정 lock_timeout), openapi(오류 스키마)
                       F-06 감사: audit(audit_log 모델·감사 헬퍼 record_audit·행위 목록 AUDIT_ACTIONS)
  ops/health.py        GET /api/v1/health (DB 연결 확인)
  modules/<module>/    iam, customer, sales, activity, catalog, quotation, integration, audit, reporting
    api/ application/ domain/ infrastructure/ public.py   (architecture §4.2)
  composition.py       동기 훅 선언 목록·하류 구현 등록(rules §4). create_app이 시작 시 필수 훅을 검사
  models.py            ORM metadata 등록 지점(Alembic·스키마 일치 검사)
  devtools/            business_time_check(SQL now() 검사), migrations_check(빈 DB 적용 + 스키마 일치 + 규약),
                       schema_conventions(기업 테이블 규약), rls_check(RLS 정책 메타 검사),
                       raw_sql_check(헬퍼 밖 직접 SQL), float_check(float 금지),
                       openapi_check(OpenAPI 기준 스냅샷 비교)
migrations/            Alembic (forward-only: downgrade는 NotImplementedError)
openapi/openapi.json   OpenAPI 기준 스냅샷 (openapi_check가 비교)
scripts/check-all.sh   백엔드 전체 검증 (CI 단계 목록)
.importlinter          모듈 경계 계약 (lint-imports)
tests/                 실제 PostgreSQL 하네스, tech_facts/(기술 사실 확인), f02/(공통 모델·격리·트랜잭션), f04/(인증·세션),
                       hook_example/(테스트 전용 예시 훅), rbac/(교차 권한 스위트·F-05, 등록부 endpoints.py)
```

모듈 경계·동기 훅·CI 설명: [docs/backend/f09-boundaries-ci.md](../docs/backend/f09-boundaries-ci.md),
리뷰 체크리스트: [docs/backend/review-checklist.md](../docs/backend/review-checklist.md).

## 공통 데이터 기반 사용법 (F-02)

```python
class Quotation(CompanyScoped, Versioned, Base):           # 기업 테이블 + 집계 루트(version)
    __tablename__ = "quotation"
    __company_table_args__ = (company_fk("opportunity_id", "opportunity"),)  # 복합 FK

def submit(uow: UnitOfWorkDep, ...):                         # 요청 1건 = 트랜잭션 1건
    result = uow.run(lambda s: service.submit(s, ...))       # 예외 → 전체 롤백
    if isinstance(result, Rejected):                         # 거부 + 커밋(사실 기록만)
        raise result.to_api_error()

lock_row(s, Opportunity, opp_id, LockMode.SHARE)             # 전역 잠금 순서·T-1 검사
tenant_sql(s, "SELECT … WHERE company_id = :company_id", {...})  # 직접 SQL은 이것만
```

- 기업 컨텍스트(`TenantContext(company_id, user_id)`)는 인증(F-04)이 `request.state.tenant`에 넣는다.
  없으면 기업 테이블 접근은 오류다(빈 결과 아님).
- DB 역할: 마이그레이션은 부트스트랩 관리자로 접속하고(0002가 역할 생성), 테이블 DDL은
  `run_as_owner()`(= `SET LOCAL ROLE crm_owner`)로 실행한다. api = `crm_app`, worker = `crm_worker`.
- 새 마이그레이션에서 테이블을 만들면 `upgrade()` 첫 줄에 `run_as_owner()`를 부른다(소유자 검사).

## API 공통 사용법 (F-07)

```python
# 생성·행위 POST/PATCH: 검사 순서(인증→CSRF→전송 멱등 재생→권한→범위→업무 멱등→If-Match→실행)는 실행기가 강제
@router.post(
    "/x/{id}/actions/close", response_model=XOut, responses=problem_responses(409, 412, 428)
)
def close(id: UUID, runner: VersionedCommandRunnerDep) -> Response:  # If-Match·Idempotency-Key 헤더
    return runner.run(
        Command(
            authorize=require(...),  # F-05. 재생할 때도 다시 부른다
            scope=lambda ctx: ctx.load_target(X, id),  # 없음·다른 기업 = 404, FOR UPDATE
            current_version=lambda ctx: ctx.target.version,  # 있으면 If-Match 검사(428/412/400)
            execute=lambda ctx: CommandResult(
                XOut.of(ctx.target), version=ctx.target.version
            ),  # 또는 Rejected
            idempotency=IdempotencyMode.OPTIONAL,  # 전환·수락·재시도는 REQUIRED
        )
    )


# 단건 GET: 본문 version + 강한 ETag
return versioned_response(XOut.of(x), x.version)

# 목록: 선언 한 번 → 파서(의존성) + OpenAPI 파라미터
X_LIST = ListSpec(
    id_column=X.id,
    filters={"status": FilterField(X.status, FieldType.ENUM, choices=...)},
    sorts={"name": SortField(X.name, FieldType.STRING)},
    default_sort=("name",),
)


@router.get("/x", response_model=Page[XItem], openapi_extra=X_LIST.openapi_extra())
def list_x(query: Annotated[ListQuery, Depends(X_LIST.parse_request)], uow: UnitOfWorkDep):
    ...
    # rows, total = uow.run(lambda s: query.fetch_offset(s, select(X))); return query.to_page(items, total)
```

- 스키마: 응답 `ApiModel`/`VersionedModel`, 요청 `ApiRequest`(camelCase만, 선언 밖 필드 422).
  Decimal은 `Quantity`·`UnitPrice`·`Rate`·`Money`(`shared.decimals`) — 문자열만, 고정 자릿수.
- 업무 멱등 입력 해시: `shared.hashing.input_hash(...)`. 422 코드 매핑: `shared.error_codes`.
- `lock_timeout`은 `shared.lock_timeout.lock_timeout_window`로 구간에만 건다(멱등 삽입 전용).
- 멱등 기록 만료 정리: Worker 리더가 `worker/idempotency_purge.py`로 일 1회 배치 삭제(crm_worker 전용 정책
  `worker_purge_*` + 정리 트랜잭션 한정 sentinel 컨텍스트. 설계 이탈, Architect 검수 대상).

## 인증·세션 사용법 (F-04)

- `POST /api/v1/auth/login` `{email, password}` → 200 `/auth/me`와 같은 본문 + 세션 쿠키
  (`crm_session`, `HttpOnly; Secure; SameSite=Lax; Path=/`, 절대 12시간). 실패는 이유와 관계없이 같은 401
  `UNAUTHENTICATED`. 같은 계정 연속 20회 실패 → 1분 잠금(맞는 비밀번호도 429 `ACCOUNT_LOCKED` + `Retry-After`),
  같은 IP 분당 20회 초과 → 429 `RATE_LIMITED`. 수치는 모두 설정(`.env.example`).
- 문서 경로(`/docs`·`/redoc`·`/openapi.json`)는 `CRM_DOCS_ENABLED`(true/false)로 켜고 끈다. 비우면 `CRM_ENV=prod`에서만 꺼진다(404·공개 목록에서 제외). OpenAPI 스냅샷 검사(`openapi_check`)와 `ci.sh`는 이 값과 무관하다.
- 실패 횟수·잠금은 **정규화 이메일의 HMAC 키**(`login_throttle`, 비밀 키 `CRM_LOGIN_THROTTLE_KEY` 필수 — 없으면 API가
  시작하지 않는다)로 센다. 없는 계정도 똑같이 잠기고 같은 응답을 받는다. 성공하면 그 행을 지우고, 끝난 잠금 행은
  로그인 시도 때 최대 100건씩 함께 지운다.
- **IP 시도 제한은 API 프로세스 메모리에 있다.** 재시작하면 초기화되고, API 인스턴스가 여럿이면 인스턴스마다 따로
  센다 — 여러 인스턴스로 늘릴 때는 공유 저장소(DB 등)로 옮겨야 한다.
- 로그인 POST는 `Origin`(없으면 `Referer`)의 출처가 허용 출처(`CRM_AUTH_ALLOWED_ORIGINS`, 비우면 요청 자신의 출처)
  여야 한다. 둘 다 없거나 다르면 403 `CSRF_FAILED`.
- `GET /api/v1/auth/me` → 사용자, 현재 기업, `roles`·`permissions`(F-05 제공자), `companySettings`
  `{baseCurrency, currencyMinorUnit(F-08 제공자), timezone, locale}`, `stages`(F-08 제공자), `csrfToken`.
- `POST /api/v1/auth/logout` (인증 → `X-CSRF-Token`) → 204, 세션 즉시 무효.
- 세션: DB(`user_session`)에 토큰·CSRF 토큰 해시만. 유휴 30분·절대 12시간 중 먼저 닿는 쪽(401 `SESSION_EXPIRED`).
  요청마다 사용자·membership 활성을 다시 확인한다.
- 라우트에서: 명령(POST·PATCH)은 명령 실행기가 인증 → CSRF를 먼저 부른다. 그 밖의 라우트는
  `AuthenticatedTenant`(조회)·`AuthenticatedMutation`(상태 변경) 의존성(`shared.command`). 기업 컨텍스트는
  `request.state.tenant`, 주체는 `request.state.principal`.
- 다른 Task가 붙일 자리(`modules/iam/public.py`): 보안 이벤트 기록기(F-06), 역할·권한 제공자(F-05),
  통화 자릿수·단계 제공자(F-08), 세션 무효화 `revoke_membership_sessions`(역할 변경)·`deactivate_membership`.
- `app_user`·`company_membership`·`user_session`은 RLS 제외 — `iam/infrastructure/identity_repository.py`만
  접근하고, 키 조건(`id`·`user_id`·`company_id`·`token_hash`·`email`)이 없는 ORM 문장은 오류(`identity_guard`).

### 시드 절차 (최초 관리자·개발 사용자) — 명령은 `python -m chz_crm.provisioning` 하나

빈 DB에서 migrate 뒤 **이 순서 그대로**(ci.sh live 단계도 같은 명령을 같은 순서로 쓴다). 비밀번호는 환경 변수로만 넘긴다
(코드·저장소·`.env`에 두지 않는다). 부트스트랩 자격 증명이 있는 `migrate` 서비스로 실행:

```sh
read -rs CRM_SEED_ADMIN_PASSWORD && export CRM_SEED_ADMIN_PASSWORD   # 12자 이상
docker compose run --rm -e CRM_SEED_ADMIN_EMAIL=admin@example.invalid -e CRM_SEED_ADMIN_PASSWORD \
  migrate python -m chz_crm.provisioning admin        # 기업 + 기준 정보 + 역할 4종·권한표 + 최초 관리자(ADMIN)
read -rs CRM_SEED_DEV_PASSWORD && export CRM_SEED_DEV_PASSWORD       # 개발·CI 전용(운영이면 거부)
docker compose run --rm -e CRM_SEED_ADMIN_EMAIL=admin@example.invalid -e CRM_SEED_DEV_PASSWORD \
  migrate python -m chz_crm.provisioning dev-users    # 영업 담당자·영업 관리자·연동 운영자
```

- **기업이 생기거나 사용자가 붙는 모든 명령이 같은 기업 준비(`provisioning.prepare_company`)를 거친다**: 새 기업이면
  `provision_company`(기업 + 기준 정보 + 역할), 이미 있는 기업이면 `seed_company`(빠진 것만, 멱등). 그래서 `admin`만 돌려도,
  `dev-users`를 다시 돌려도, 순서를 바꿔도 "기업은 있는데 기준 정보·역할이 없는" 상태가 생기지 않는다.
  iam의 `seed_admin`·`seed_dev_users`는 이 함수를 인자로 받는다(iam은 provisioning을 import하지 않는다 — architecture §4.3).
- 명령마다 끝에 기업별 요약(`code_sets`·`code_values`·`tax_rates`·`units_of_measure`·`roles`·`role_permissions`·
  `pipeline_stages`)을 출력하고, 0인 항목이 있으면 오류 문구와 종료 코드 1.
- `admin`: 기업이 없으면 `CRM_SEED_COMPANY_NAME`(기본 "기본 기업")으로 새로 만들고, `CRM_SEED_COMPANY_ID`를 주면 그 기업에
  붙인다. 같은 이메일이 있으면 사용자는 바꾸지 않고(비밀번호 덮어쓰기 없음) 그 기본 기업만 채운다.
- `dev-users`(P3-0b, 가상 이메일 `*@example.invalid`, 3명 공통 `CRM_SEED_DEV_PASSWORD` 12자 이상): `CRM_SEED_ADMIN_EMAIL`
  또는 `CRM_SEED_COMPANY_ID`로 기업 지정. `CRM_ENV=prod`면 거부(종료 코드 2)하고 아무것도 만들지 않으며, 재실행해도 중복되지 않는다.
- 옛 명령 `python -m chz_crm.modules.iam.application.seed_admin`·`…seed_dev_users`는 아무것도 바꾸지 않고 새 명령을 알린 뒤
  종료 코드 2.
- **수정 전 명령으로 만든 DB**(기업·사용자는 있는데 코드셋·파이프라인이 없음): `docker compose run --rm migrate python -m
  chz_crm.provisioning` 한 번(멱등)으로 채워진다.

### 관리자 비밀번호 재설정 (P3-0b)

- **관리자 비밀번호 재설정**: `read -rs CRM_RESET_PASSWORD && export CRM_RESET_PASSWORD` 뒤 `docker compose run --rm -e CRM_RESET_PASSWORD migrate python -m chz_crm.reset_password --email user@example.invalid`. 새 비밀번호는 환경 변수로만 받는다(12자 이상, 인자·로그·출력에 없음). 그 사용자의 기존 세션을 모두 무효화하고 로그인 잠금을 풀며 보안 이벤트 `PASSWORD_RESET`을 남긴다. 대상이 없으면 변경 없이 종료 코드 1. `CRM_LOGIN_THROTTLE_KEY`(32자 이상)도 환경에 있어야 한다.

## 감사·보안 이벤트 (F-06)

```python
# 업무 변경과 같은 트랜잭션. 변경한 뒤에 부른다. 행위는 shared/audit.py의 AUDIT_ACTIONS에 먼저 선언한다
# (AuditAction(name, entity_type, description, owner_module="<소유 모듈>")).
record_audit(s, "account.update", account, context=AuditContext(reason=..., request_ref=...))
record_audit(s, "x.y", entity_id=..., changes={"field": (old, new)})  # ORM 엔터티가 아닌 대상

# 보안 이벤트: iam 훅 SECURITY_EVENT_RECORDER를 audit의 SecurityEventWriter가 구현(composition 등록).
# 로그인·로그아웃은 iam이 연 보조 풀 세션에 기록된다. 세션 없는 호출자만:
record_security_event(
    database, writer, occurred_at=now, event_type="PERMISSION_DENIED", outcome="DENIED"
)
```

- `audit_log`: 기업 테이블(RLS), 변경 필드만 `{field: [old, new]}`, 민감 필드(password·token·secret 등)와
  모델의 `__audit_exclude__`는 기록하지 않는다. 추가 전용(런타임 역할 UPDATE·DELETE 권한 회수, `rls_check`).
  모듈은 audit 모듈을 import하지 않고 이 shared 헬퍼만 쓴다.
- 거부 + 커밋(rules §5 방식 A)에서는 `commit_on_rejection=True` 행위의 감사만 사실 기록과 함께 커밋된다.
- 행위를 추가하면 `tests/f06/audit_coverage.py`의 `BUSINESS_SCENARIOS`에 시나리오를 함께 등록한다(없으면 테스트 실패).
- **상태 전이 명령**(제출·승인·수락·보관 등)은 같은 파일의 `TRANSITION_CASES`에 `TransitionCase(행위, prepare, command,
  expected=(이전, 이후))`를 등록한다 — 공통 테스트가 명령을 실행해 그 행위의 감사와 `status` [이전, 이후]를 확인한다.
- `security_event`: RLS 제외·`company_id` NULL 허용·추가 전용, 전용 리포지토리
  (`modules/audit/infrastructure/security_event_repository.py`)만 접근한다.
  상태(잠금 등)는 담지 않는다(iam `login_throttle`). 기록 실패는 요청을 막지 않고(iam SAVEPOINT), 기록기가
  오류 로그(`traceId`·이벤트 유형)와 연속 실패 횟수를 남기며 `CRM_SECURITY_EVENT_ALERT_AFTER_FAILURES`(기본 3) 이상이면
  `CRITICAL` `security_event.write_failing`(`alert=true`) 로그를 낸다.

## 기준 정보·채번·시드 (F-08)

- **테이블**: `currency`(전역, 읽기 전용 — 마이그레이션이 ISO 4217 값을 넣는다), 기업 테이블(RLS) `code_set`·`code_value`·
  `tax_rate`·`unit_of_measure`·`number_sequence`(iam), `pipeline`·`pipeline_stage`(sales). `company.base_currency → currency` FK.
- **기업 생성 시드 함수 하나**: `chz_crm.provisioning.provision_company(conn, name=…, now=…)` — `crm_owner` + 기업 컨텍스트에서
  기업 행, 시스템 사용자(`system@system.crm.invalid`, 로그인 불가), 코드셋(`requires_note`)·세율 10%·단위·채번 행·
  파이프라인 단계 5개를 넣는다. 멱등(`seed_company`는 기존 값을 덮어쓰지 않고 없는 행만 채운다). 테스트 fixture도 같은 함수
  (`tests/f08/conftest.py`). 역할 4종·권한표는 F-05가 `provisioning.ROLE_SEEDERS`에 등록했다(`iam.role_seeder`).
- **이미 있는 기업에 시드**(수정 전 `seed_admin`이 만든 기업 포함): `docker compose run --rm migrate python -m chz_crm.provisioning`
  (부트스트랩 자격 증명은 `migrate` 서비스에만).
  **기존 개발 DB는 `python -m chz_crm.provisioning`을 다시 실행**한다(V3: 손실 사유가 요구사항 B4의 6종으로 바뀌었다 —
  새 값을 넣고, 옛 값 `NO_BUDGET`·`TIMING`은 지우지 않고 비활성화한다. 몇 번 돌려도 같다).
  V3-BE-b: 파이프라인 단계 표시명도 문서 용어(자격 확인·성공·실패)로 바뀐다 — 첫 판 값(검증·수주·실주) 그대로인 단계만 바꾸고 관리자가 고친 표시명은 유지한다.
- **채번** (`iam.public`): 견적 `allocate_gapless_number(session, DocType.QUOTATION)` — 업무 트랜잭션 안(`number_sequence FOR UPDATE`,
  잠금 순서 마지막). 고객·기회 `preallocate_number(database, tenant=…, doc_type=…, now=…)` — 보조 풀 독립 트랜잭션(결번 허용).
- **규칙 계층** (관리 API는 범위 밖): `update_code_value`·`delete_code_value`(시스템 코드값은 삭제·코드 변경 거부, 사용 중인 코드는
  삭제 거부 — 훅 `CODE_USAGE_GUARD`), `update_company_settings`(스키마 검증, 거래 데이터가 있으면 기준 통화 변경 거부 — 훅
  `BASE_CURRENCY_CHANGE_GUARD`). 두 훅은 업무 테이블이 생기는 PHASE 3 모듈이 구현한다(지금은 테스트 대역).
- `/auth/me` 제공자: 통화 자릿수는 iam(`currency` 테이블), 단계 목록은 sales. 앱 시작 시 `currency` 테이블을
  `shared.decimals.set_currency_minor_units()`로 연결한다.

## RBAC·데이터 범위 (F-05)

권한표(api-conventions §3.2)는 **`iam/domain/rbac.py`의 `_TABLE` 한 곳**에 있다. 기업 생성 시드가 기업마다 `role`·
`role_permission`·(배정은) `membership_role`로 복사한다(RLS, 런타임 역할은 `role`·`role_permission` 읽기만). 범위는 OWN·COMPANY,
TEAM은 거부(P1, 코드와 DB CHECK). `role_permission.access_level`(FULL·SUMMARY)이 표의 `S`·`O + S` 칸이다. 권한은 **요청마다 DB에서**
읽고 세션에 두지 않는다. 역할 변경(`iam.assign_roles`)은 그 membership 세션을 즉시 무효화한다(`ROLES_CHANGED`).
최초 관리자 시드(`provisioning admin`)는 기업을 준비(역할 4종 포함)한 뒤 ADMIN 역할을 붙인다. 이미 있는 기업은
`python -m chz_crm.provisioning`(멱등)으로 역할이 채워진다.

PHASE 3 모듈이 쓰는 진입점(모두 `chz_crm.modules.iam.public`):

```python
ACCOUNT_READ = iam.Permission("account.read")          # 권한 선언(없는 권한 문자열은 import 때 실패)
ACCOUNT_UPDATE = iam.Permission("account.update")

def account_scope(auth: iam.Authorization, permission: str) -> iam.RowScope:   # 리소스당 스코프 함수 하나
    return iam.owner_scope(auth, permission, owner_column=Account.owner_user_id,
                           summary_when=Account.status == "ACTIVE")       # 요약은 활성 레코드만
ACCOUNT_SCOPE = iam.register_resource_scope("account", entity=Account,
                                            read_permission="account.read", fn=account_scope)

.get("/accounts")                                 # 조회: 의존성 = 인증 → 권한(없으면 403)
def list_accounts(auth: Annotated[iam.Authorization, Depends(ACCOUNT_READ)],
                  query: Annotated[ListQuery, Depends(ACCOUNT_LIST.parse_request)], uow: UnitOfWorkDep):
    rows, total = uow.run(lambda s: ACCOUNT_SCOPE.list_page(s, query, auth))   # [(행, AccessLevel)], 건수
# 단건: ACCOUNT_SCOPE.get(s, id, auth) → (행, 수준), 범위 밖·다른 기업·없음 = 같은 404
# 집계: ACCOUNT_SCOPE.count_by_level(s, auth). 응답은 수준별 모델(SUMMARY = 허용 필드만 담은 별도 모델)

.patch("/accounts/{id}", dependencies=[Depends(ACCOUNT_UPDATE.declared)])   # 명령: 선언만 + 실행기에서 검사
def update(id: UUID, body: AccountPatch, runner: VersionedCommandRunnerDep):
    def scope(ctx):  # 행위 권한의 범위로 대상 행(FOR UPDATE)
        ctx.target, _ = ACCOUNT_SCOPE.get(ctx.session, id, ctx.data[iam.AUTHORIZATION_CONTEXT_KEY],
                                          "account.update", for_update=True)
    return runner.run(Command(authorize=ACCOUNT_UPDATE.authorize, scope=scope, ...))

iam.lock_assignable_member(session, company_id=…, user_id=new_owner)   # 소유자·담당자 지정: 활성 membership만,
                                                                       # FOR SHARE(rules §3.2), 아니면 409 INACTIVE_ASSIGNEE
```

- **선언 검사**: 모든 라우트는 권한 선언(`Permission` 의존성·`.declared`) 또는 `chz_crm.main`의 명시 목록 `PUBLIC_ROUTES`·
  `AUTHENTICATED_ROUTES` 중 정확히 하나가 있어야 한다. 없으면 `create_app`이 `RouteAccessUndeclared`로 시작하지 않는다.
  선언은 라우트 자신의 의존성에 단다(라우터 단위 `dependencies`로 선언하지 않는다).
- **교차 권한 스위트**: `tests/rbac/endpoints.py`의 `ENDPOINTS`에 엔드포인트를 등록한다(리소스면 `Resource`·레코드 생성기
  `World.makers`도). 2개 기업 × 역할별 사용자로 401·403·같은 404 본문·범위 안 성공·보이는 행과 접근 수준·SUMMARY 본문 필드를
  확인한다. 앱 라우트가 등록부에 없으면 `test_every_route_is_declared_and_registered_in_the_suite`가 실패한다. 테스트 전용
  샘플 리소스(`tests/rbac/sample.py`)가 틀의 사용 예다.
- **시드 명령 경로**: 교차 스위트는 `provision_company` + `assign_roles`로 역할을 만든다. README 시드 절차
  (`provisioning admin` → `provisioning dev-users`)는 `tests/rbac/test_seed_path_lists.py`가 명령 진입점 그대로 실행해 역할마다
  `/auth/me` 권한 = 권한표, 메뉴 목록 200·그 밖 403, 조회(/lookups 4종·/pipeline-stages·코드셋 4종) 200·비어 있지 않음을
  확인한다. 새 목록 화면·코드셋을 만들면 그 파일의 `LISTS`·`MENU_LISTS`·`CODE_SETS`에 더한다.
- **실서버 대조**(ci.sh `live`, 필수 단계): 빈 볼륨 db + migrate + README 시드 절차(`provisioning admin` → `dev-users`) + api를 별도 Compose 프로젝트로
  띄우고 프론트 `tests/live-backend.test.ts`를 돌린다. PHASE 3 수직 단위는 이 단계 통과가 병합 조건이다.

## 고객·담당자 (V1, C-01·C-02)

- API: `/api/v1/accounts`(목록·`duplicate-candidates`·단건·생성·PATCH·`archive`·`reactivate`·`transfer`),
  `/api/v1/contacts`(목록·`duplicate-candidates`·단건·생성·PATCH·`transfer`). 응답은 접근 수준별(FULL/SUMMARY).
  주소는 `PATCH /accounts/{id}`의 `addresses`(목록 전체 교체, Account `version` 증가).
- 중복: 확정 키 `uq_account_registration_key`(보관 포함), 유형별 정규화 레지스트리
  `customer/domain/normalization.py`(`REGISTRATION_TYPES`, MVP KR/BRN). 접근 가능한 충돌 409 `DUPLICATE_ACCOUNT`
  (+`candidates`), 접근 제한 409 `DUPLICATE_REQUIRES_ADMIN`(식별 정보 없음), 약한 후보는 `duplicateOverrideReason`.
- 다른 모듈이 쓰는 진입점(`chz_crm.modules.customer.public`):

```python
# 새 연결(기회·활동·Lead 전환): account FOR SHARE, 보관 409 ACCOUNT_ARCHIVED, 없음 404
customer.lock_linkable_account(session, account_id)
# 보관 차단 훅(Sales·Quotation이 구현해 composition에 등록)
customer.ACCOUNT_ARCHIVE_GUARD
```

- `ACCOUNT_ARCHIVE_GUARD`는 지금 **선택 훅**이다(구현 모듈이 아직 없음). 기회·견적 Task가 구현을 등록하면서
  rules §4대로 필수(+ 필수 구현 모듈 목록)로 바꾼다. 고객 분류 코드 사용 여부는 iam `CODE_USAGE_GUARD`에 customer가 등록했다.

## 활동·Task (V4, C-05)

- API: `/api/v1/activities`(타임라인 cursor·단건·생성·PATCH), `/api/v1/tasks`(목록·단건·생성·PATCH·
  `actions/complete|cancel|change-due|reassign`). 활동 유형은 고정 열거 `CALL|EMAIL|VISIT|MEETING|NOTE`(코드셋 아님).
- 활동 연결은 고객·담당자·Lead·영업기회 중 하나 이상(DB CHECK `num_nonnulls >= 1`). 기회에 연결하면 고객이, 담당자만
  보내면 담당자의 고객이 채워진다. 연결은 `plan_links`(입력 검증·404)로 확인한 뒤 `lock_links`가 `lead → account →
  opportunity` 순서로 `FOR SHARE` 잠근다(보관 고객 409 `ACCOUNT_ARCHIVED`). 종결 대상 규칙은 `link_state_rejection` 한 곳:
  **활동은 허용, 새 Task는 전환 완료·부적격 Lead와 성공·실패 기회에 409 `TASK_TARGET_CLOSED`**(연결 대상 중 하나라도 종결이면 거부).
- 조회 범위(`activity/application/access.py`, 목록·단건·`relatedCounts`가 같은 스코프 함수): 영업 담당자는 자기 활동 +
  자기 소유 기회·Lead(와 그 기회의 원본 Lead)에 연결된 활동. 공유 고객은 근거가 아니다. Task는 담당자 기준.
- Task 기한은 `dueDate`(기업 시간대 다음 날 00:00 = 지연 시작) 또는 `dueAt`. 지연은 저장하지 않고 `now >= due_at`으로 계산한다
  (`isOverdue`·`dueBucket`, `?dueBucket=` 필터가 같은 UTC 경계). 시계를 옮기는 테스트는 `tests/activity/conftest.py`의 `Rig`.
- 상류 탭 건수는 선택 훅 `customer.ACCOUNT_RELATED_COUNTER`·`CONTACT_RELATED_COUNTER`, `sales.LEAD_RELATED_COUNTER`·
  `OPPORTUNITY_RELATED_COUNTER`에 activity가 구현을 등록한다(`CommandContext.hooks`로 응답을 만들 때 합친다).

## 견적 계보·개정·라인 (V6, C-07·C-08)

- API: `/api/v1/quotations`(목록·단건·생성), `/quotations/calculate`(저장 없는 미리보기, 항상 200 + `errors[]`),
  `/quotations/{id}/revisions`(목록)·`/{revNo}`(단건·PATCH 머리 정보)·`/{revNo}/lines`(PUT 일괄 교체),
  `/quotations/{id}/actions/revise`. `If-Match`: 머리 정보·라인 = 개정 `version`, revise = 계보 `version`.
- 금액은 `quotation.domain.pricing`(C-07)이 정본이다. 행 검증은 `application/lines.check_lines` 한 곳 — 저장(422)과
  calculate(200)가 같은 `errors[]`를 낸다. 행 세율은 읽기 전용(품목 기본 세율 → 기업 기본 세율 → 10%), 요청에
  `taxRate`가 있으면 `TAX_RATE_READ_ONLY`. 새 행은 활성·선택 가능 품목만(`INACTIVE_PRODUCT`), 기존 행(`id` + 같은
  품목)은 스냅샷 유지.
- 잠금: 생성 `account FOR SHARE → opportunity FOR SHARE → 채번(number_sequence, 마지막)`, 편집 `opportunity FOR SHARE →
  quotation FOR UPDATE → quotation_revision FOR UPDATE`. 견적 번호는 결번 없음(롤백이면 번호도 돌아간다).
- 상태는 이번 단위에서 DRAFT만 만든다(전이·수락·만료 기록은 C-09·C-10, 컬럼·상태 이력 테이블은 0017에 있다).
  상류 훅: 고객·기회 `relatedCounts.quotations`, 기회 `create-quotation`, 기준 통화 가드(`provider="quotation"`).
- 0017이 보류 FK `integration_request.source_revision_id → quotation_revision`을 걸었다 — 큐 행 테스트는
  `tests/revision_rows.insert_revision`으로 실제 개정을 만든다.

## ERP 연동 (V7, C-11·C-12)

- API(연동 운영자만 — `integration.read`·`integration.retry`·`integration.mapping.manage`, COMPANY):
  `GET /api/v1/integration/requests`(cursor)·`/{id}`(시도 이력·조치 사유 코드·문구·매핑·`availableActions`),
  `PUT /{id}/mappings`(If-Match, ERP 고객·품목·단위 매핑 등록·정정 — 상업 스냅샷·해시 불변),
  `POST /{id}/actions/retry`(If-Match + `Idempotency-Key` 필수, `{reason}`). 상태 불가는 409 `INTEGRATION_NOT_RETRYABLE`,
  다른 고객·품목에 이미 연결된 ERP ID는 422 `EXTERNAL_ID_ALREADY_LINKED`.
- **Worker 전달**(`integration.application.delivery`·`outbox`, 리더만): 후보 키를 교차 기업 SELECT로 고른 뒤 키마다
  ① 점유(그 기업 컨텍스트, `FOR UPDATE SKIP LOCKED`, PROCESSING + 시도 행 + 이번 매핑) ② 트랜잭션 밖 전달(이전 시도가
  있으면 `lookup` 먼저) ③ 조건부 결과 기록(`status = PROCESSING AND version = 점유 토큰`). 예상 못 한 예외는 결과 미상으로
  기록하지 않고 점유 만료(기본 300초) 회수에 맡긴다. 자동 재시도는 최초 실패 후 3회(오너 결정, 설정 아님),
  지연 `CRM_INTEGRATION_RETRY_BACKOFF_SECONDS`(기본 60·300·900) + 지터. 연동 실패가 견적 ACCEPTED·기회 WON을 되돌리는
  경로는 없다.
- **고객 이벤트**: customer의 필수 훅 `CUSTOMER_CHANGED_HANDLER`를 integration이 구현해 생성·연동 대상 필드 변경·보관·
  재활성화마다 Outbox `crm.customer.created/updated/deactivated`(키 `account:{id}:v{version}`)를 같은 트랜잭션에 쓴다.
  같은 aggregate는 `aggregate_version` 순으로만 나간다(앞 이벤트가 SENT가 아니면 보류).
- **Mock ERP 재현 방법**(integration-contract §6 "설정으로 시나리오 전환, 테스트에서 주입"을 따른다): 어댑터는
  `CRM_ERP_ADAPTER=mock|http`(http는 미구현 — Worker가 시작하지 않는다), 시나리오는 `CRM_ERP_MOCK_SCENARIO` 하나로 고른다 —
  `ACCEPT`(기본)·`ACCEPT_THEN_LOSE_RESPONSE`·`FAIL_N_TIMES:<n>`·`UNMAPPED_ITEM`·`UOM_MISMATCH`·`AMOUNT_MISMATCH`·`REJECT`·
  `CRASH_DURING_PROCESSING`(형식이 틀리면 Worker 시작 실패). 기본 `ACCEPT`에서도 매핑 값으로 사유가 재현된다: Mock의
  **가상 ERP 마스터는 ID 형식 규칙**이다 — 고객 `ERP-C-<숫자 4~8자리>`, 품목 `ERP-I-<판매 단위>-<숫자 4~8자리>`(예:
  `ERP-I-EA-0001`은 EA 품목). 매핑이 없거나 형식 밖이면 `UNMAPPED_CUSTOMER`/`UNMAPPED_ITEM`, 보낼 단위(`erpUom`, 없으면
  계약 단위)가 품목 ID의 단위와 다르면 `UOM_MISMATCH`. `RETRY_EXHAUSTED` = `FAIL_N_TIMES:4`, `REJECTED` = `REJECT`.
  **이 ID 형식 규칙은 Mock 전용이며 운영(실 ERP) 어댑터의 계약이 아니다** — 실 ERP의 고객·품목 ID 형식과 존재 판정은 ERP
  설계 때 정한다(Architect 판정 2026-12-12). CRM은 ID 형식을 검사하지 않는다(매핑 API는 1~100자 문자열만 받는다).
  테스트는 `MockErpAdapter(..., MockScenario.parse("…"))`를 직접 넣는다(운영 코드에 테스트 분기 없음).
  Mock 주문은 `mock_erp_order`(키당 1건, `SO-MOCK-000001`…)에 저장된다.

## 실행 (저장소 루트에서)

```sh
cp .env.example .env                       # 값은 로컬용 자리표시자
docker compose up -d --build               # db → migrate(일회성) → api, worker
curl http://127.0.0.1:8000/api/v1/health   # {"status":"ok","database":"ok"}
docker compose up -d --scale worker=2      # 리더 잠금: 1개만 폴링, 나머지 대기
```

## 검사·테스트

**한 명령 전체 검증 (CI)** — 저장소 루트에서. 실패가 하나라도 있으면 종료 코드 1.

```sh
bash scripts/ci.sh                  # 백엔드 9단계 + 프론트엔드(lint·typecheck·test·check:api·build) + 실서버 대조(live)
bash scripts/ci.sh mypy pytest      # 백엔드 일부 단계만 / bash scripts/ci.sh frontend / bash scripts/ci.sh live
bash scripts/compose-smoke.sh       # 빈 볼륨 기동 → 마이그레이션 → 헬스 200 → Worker 리더 1개 → 정리
```

격리: 둘 다 Compose 프로젝트 이름(`CRM_CI_PROJECT`, `CRM_SMOKE_PROJECT`)과 이미지 이름을 따로 쓰고, 끝나면 자기 프로젝트만 지운다.
Docker 접속(`DOCKER_HOST`)은 환경에서 받는다. 변수 목록은 각 스크립트 머리말.

OpenAPI를 일부러 바꿨으면 기준 스냅샷을 갱신해 같은 커밋에 넣는다(bash, 저장소 루트. test 이미지를 다시 빌드한 뒤):

```sh
docker compose --profile test run --rm -T test python -m chz_crm.devtools.openapi_check --print > backend/openapi/openapi.json
# 의존성을 직접 설치한 환경이면: cd backend && python -m chz_crm.devtools.openapi_check --update
```

스냅샷을 바꾸면 같은 브랜치에서 프론트 생성 타입도 갱신해 함께 커밋한다(`cd frontend && npm run gen:api` →
`frontend/src/api/generated/`만 바뀌어야 한다. 그 밖의 frontend 수정은 Frontend 소관). 안 하면 ci.sh의 `frontend:check:api`가 실패한다.

개별 단계:

```sh
docker compose --profile test build test
docker compose --profile test run --rm test ruff check .
docker compose --profile test run --rm test ruff format --check .
docker compose --profile test run --rm test mypy
docker compose --profile test run --rm test pytest
docker compose --profile test run --rm test python -m chz_crm.devtools.business_time_check
docker compose --profile test run --rm test python -m chz_crm.devtools.migrations_check
docker compose --profile test run --rm test python -m chz_crm.devtools.raw_sql_check
docker compose --profile test run --rm test lint-imports
docker compose --profile test run --rm test python -m chz_crm.devtools.float_check
docker compose --profile test run --rm test python -m chz_crm.devtools.openapi_check
```

테스트는 실행마다 빈 데이터베이스(`crm_test_*`)를 만들어 마이그레이션을 적용하고 끝나면 지운다.
**기본 접속은 런타임 역할이다(F-03, 기준 8)**: 기본 `settings`/`database`와 `app_database`/`app_engine`은
`crm_app`, `worker_database`/`worker_engine`은 `crm_worker`. 이 엔진들은 커넥션마다 접속 역할을 검사해
슈퍼유저·BYPASSRLS·소유자면 실패한다. 관리자 접속(슈퍼유저, RLS 우회)은 DB 생성·스키마 준비·관찰에만 쓴다.
기업 행은 시드 경로(`tests.conftest.create_companies` → `migration_ops.create_company`)로 만든다.

## RLS (F-03)

기업 테이블은 모두 `ENABLE` + `FORCE ROW LEVEL SECURITY`와 정책
`company_id = current_setting('app.company_id')::uuid`(USING·WITH CHECK)를 갖는다. 새 기업 테이블은
마이그레이션에서 한 줄로 붙인다:

```python
op.create_table("quotation", ...)
enable_tenant_rls("quotation")  # chz_crm.shared.migration_ops
```

빠뜨리거나 식을 감싸면(`missing_ok`·`NULLIF`·`COALESCE`·text 비교) `rls_check`(마이그레이션 검사·메타 테스트)가
실패한다. RLS 제외는 rules §1 목록(`PRE_COMPANY_TABLES`)뿐. 큐 테이블 2개만 `crm_worker` 교차 기업 점유
(SELECT/UPDATE) 정책을 더 갖는다. 기준 5 성능 측정은 `tools/rls_spike/` (일반 테스트에 포함되지 않음).
판정 보고서: [docs/backend/rls-spike-report.md](../docs/backend/rls-spike-report.md).
