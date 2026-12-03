# F-09 모듈 경계·동기 훅·CI — 구현 기록

- 2026-11-30 · Backend · 브랜치 `task/F-09-boundaries-ci` (develop 9005ea3 기준. 8e25433에서 시작해 문서만 바뀐 develop으로 rebase)
- 근거: [phase2-foundation-tasks.md](../architecture/phase2-foundation-tasks.md) §2 F-09, [backend-risk-review.md](backend-risk-review.md) §10.3 F-09·§10.5 (3), [architecture.md](../architecture/architecture.md) §4.2~§4.3·§7, [transaction-and-consistency-rules.md](../architecture/transaction-and-consistency-rules.md) §4
- 리뷰 체크리스트: [review-checklist.md](review-checklist.md)

## 1. 쓰는 법

```sh
bash scripts/ci.sh              # 전체 검증(백엔드 10단계 + 프론트엔드 4단계). 실패가 하나라도 있으면 종료 코드 1
bash scripts/ci.sh mypy pytest  # 백엔드 일부 단계 / bash scripts/ci.sh frontend
bash scripts/compose-smoke.sh   # Compose 기동 스모크
```

- 백엔드 단계(`backend/scripts/check-all.sh`): ruff → ruff format --check → mypy → import-linter → 업무 시각 검사 → 직접 SQL 검사(raw_sql_check, F-02) → float 검사 → OpenAPI 변경 검출 → 마이그레이션 검사(F-02 기업 테이블 규약·F-03 RLS 메타 검사 rls_check 포함) → pytest(실제 PostgreSQL). 실패해도 끝까지 돌고 요약을 낸다.
- 프론트엔드 단계: `node:24.12.0-slim`에서 `npm ci` 후 lint · typecheck · test · build.
- 격리: Compose 프로젝트 이름(`CRM_CI_PROJECT` 기본 `chz-crm-ci`, `CRM_SMOKE_PROJECT` 기본 `chz-crm-smoke`)과 이미지 이름(`<프로젝트>-backend:dev/test`)을 실행마다 따로 쓴다. `compose.yaml`의 이미지 이름이 고정(`chz-crm-backend:*`)이라 같은 엔진의 다른 작업과 덮어쓰지 않도록 덮어쓰기 파일을 만든다. 호스트 포트도 변수(`CRM_CI_DB_HOST_PORT` 55439, `CRM_SMOKE_API_PORT` 18080, `CRM_SMOKE_DB_PORT` 55438). `chz-crm`, `chz-crm-f02`는 이름으로 거부한다.
- Docker 접속은 환경(`DOCKER_HOST`)에서 받는다. 이 PC에서는 WSL에서 `export DOCKER_HOST=unix:///mnt/wsl/docker-desktop/shared-sockets/guest-services/docker.sock` 후 저장소 경로(`/mnt/c/...`)에서 실행했다.
- 호스팅 CI 설정 파일(워크플로)은 만들지 않았다. 실행 계획이 요구하지 않고 원격 저장소가 없다. 원격이 생기면 `bash scripts/ci.sh`를 부르는 작업 하나로 충분하다.

## 2. import-linter 계약 (`backend/.importlinter`, 25개)

| 계약 | 종류 | 규칙 | 근거 |
|---|---|---|---|
| `internals-<module>` ×9 | protected | `<module>.api/application/domain/infrastructure`는 같은 모듈과 composition root(`main`, `composition`, `models`, `worker`)만 직접 import | §4.3 규칙 1 |
| `graph-<module>` ×9 | forbidden (간접 포함) | 그래프 상류의 추이 폐포만 허용, 나머지 모듈 금지 | §4.3 규칙 2 |
| `modules-acyclic` | acyclic_siblings | 모듈 사이 순환 금지 | §4.3 규칙 2 |
| `shared-kernel` | forbidden | shared → modules·main·composition·models·worker·ops·devtools 금지 | §4.1 |
| `modules-no-entrypoints` | forbidden | modules → 진입점·composition root·devtools 금지 | — |
| `runtime-no-devtools` | forbidden | 런타임 코드 → devtools 금지 | — |
| `layers` | layers (모듈마다) | api → application → infrastructure → domain (아래가 위를 import하면 실패, 간접 포함) | §4.2 |
| `api-not-infrastructure` | forbidden (직접) | api → infrastructure 직접 금지 | §4.2 "api → application" |
| `domain-no-http` | forbidden (직접, 외부 패키지) | domain → fastapi·starlette 금지 | §4.2 "domain은 FastAPI·HTTP를 모른다" |

모듈별 허용(괄호는 그래프에 직접 화살표는 없지만 상류의 상류):

| 모듈 | import 허용 |
|---|---|
| iam | 없음 |
| customer | iam |
| catalog | iam |
| sales | customer, iam |
| activity | customer, sales, (iam) |
| quotation | sales, customer, catalog, (iam) |
| reporting | customer, sales, activity, quotation, (iam, catalog) |
| integration | customer, quotation, catalog, (sales, iam) — 상류 public의 동기 훅(수락·고객 변경)을 구현해 composition.py에 등록. quotation·customer → integration 금지 |
| audit | iam — 조회 권한 확인(architecture §4.3 v1.0.5). 쓰기는 모든 모듈이 shared 감사 헬퍼로, audit를 import하는 모듈은 없다 |

`tests/test_import_contracts.py`가 이 표(`ALLOWED_DEPENDENCIES`)와 `.importlinter`가 같은지, 표가 §4.3 직접 화살표의 추이 폐포인지, 모든 모듈·레이어가 보호되는지 확인한다.

### 계약으로 표현하지 못한(또는 하지 않은) 규칙

| 규칙 | 이유 · 대신 |
|---|---|
| 동적 import(`importlib.import_module("...")`), 패키지 속성 접근(`import chz_crm.modules.customer as c; c.domain.X`) | 정적 분석(grimp)은 import 문만 본다. 리뷰 체크리스트 §5 |
| 훅은 "같은 트랜잭션"에서 실행 | 실행 시 성질. Protocol 시그니처가 세션을 받게 하고 테스트·리뷰로 |
| DB FK 방향(§4.3 규칙 3: 상류→하류는 FK 없는 ID 참조) | import와 무관. 리뷰. 메타 테스트는 업무 테이블이 생기는 Task에서 |
| 쓰기 모듈은 연동 사실을 도메인 이벤트로 발행, ERP를 모른다(§4.3 규칙 4) | import로는 "이벤트로만"을 구분할 수 없다. integration → 다른 모듈 방향만 강제 |
| Reporting은 읽기 전용 | import로 쓰기 여부를 구분할 수 없다. 리뷰 |
| domain의 "프레임워크 의존 최소" | FastAPI·Starlette만 금지. SQLAlchemy는 ORM 모델이 곧 엔터티(§4.2)라 허용 |
| composition root의 남용 | composition root는 모든 모듈 내부를 import할 수 있다. 등록 코드만 두는지 리뷰 |
| `public.py`가 자기 모듈의 api를 import | 금지 근거가 설계에 없어 제한하지 않았다 |

## 3. 동기 훅 (rules §4)

- `chz_crm.shared.hooks`: `HookPoint`(상류 `public.py`가 선언, `required` 표시), `HookRegistry`(등록·필수 검사·`run_guards`), `HookRejection`(거부 사유: `code`·`message`·`related`), `MissingHookError`.
- `chz_crm.composition`: 선언 목록 `HOOK_POINTS`와 `register_hook_implementations` — PHASE 2는 비어 있다.
- `chz_crm.main.create_app`: 시작 시 `build_hook_registry().validate()`. 필수 훅에 구현이 없으면 `MissingHookError`로 앱 생성이 실패한다(uvicorn `--factory`가 시작하지 못함). `app.state.hooks`에 둔다.
- 등록 시 검사: 선언되지 않은 훅 자리, Protocol(`@runtime_checkable`) 불일치, 같은 하류의 중복 등록. 타입 검사(mypy)도 Protocol에 맞지 않는 구현 등록을 잡는다(`HookPoint`의 타입 매개변수를 불변으로 둠).
- 예시 훅은 `backend/tests/hook_example/`에만 있다(상류 `upstream_public.py`, 하류 `downstream.py`). 제품 코드에는 흔적이 없다.
- "같은 트랜잭션" 증명(`tests/test_sync_hooks.py`, F-02 Unit of Work·crm_app·실제 company 행·RLS가 붙은 샘플 기업 테이블 `tests/hook_example/models.py`): 훅 안의 `pg_current_xact_id()`가 UoW와 같다, UoW가 커밋하지 않은 행을 훅이 보고 거부한다, 훅 예외는 UoW 전체 롤백, 허용 시 UoW 커밋 한 번으로 업무 변경과 훅 기록이 함께 남는다.
- 결과 타입(검수 판단): 훅은 거부 사유(`HookRejection`)만 돌려주고, 호출한 서비스가 F-02 `Rejected`로 끝낼지(`effects_committed=False` 롤백 거부 / `True` 거부+커밋 — 훅의 사실 기록만 남음) 정한다(`tests/hook_example/upstream_public.py` `archive_service`).

## 4. float 검사 (`chz_crm.devtools.float_check`)

ruff 0.17.6의 banned-api(TID251)는 `sqlalchemy.Float` 같은 import 경로는 막지만 내장 `float`는 막지 못한다(확인: `"builtins.float"`을 금지해도 `x: float`, `float("1")`이 통과). 그래서 AST 검사로 만들었다. 대상: `modules/`, `shared/`(설정 `config.py` 제외), `migrations/`. 잡는 것: 이름 `float`(단 `isinstance`·`issubclass`의 형 인자는 float 입력 거부 검사라 허용 — F-07 `decimals`·`hashing`), 부동소수점 리터럴, SQLAlchemy `Float/Double/REAL/DOUBLE/DOUBLE_PRECISION/FLOAT`, SQL 문자열의 `double precision`·`float4/8`·`::float`·`::real`. 예외 줄은 `# float: allow`.

## 5. 실행 기록

모두 이 브랜치에서 실제로 실행했다(Docker Desktop 엔진 23.0.5, Compose v2.17.3, WSL에서 접속).

| 무엇 | 명령 | 결과 |
|---|---|---|
| 전체 검증(rebase 후, 통과) | `CRM_CI_PROJECT=chz-crm-f09 CRM_IMAGE_PREFIX=chz-crm-f09 bash scripts/ci.sh` (44e6f33, develop 21bd3a4 기준) | 종료 코드 0. 백엔드 10단계 PASS(pytest 409 passed, 1 skipped), 프론트엔드 lint·typecheck·test(128 passed)·build PASS |
| 전체 검증(통과) | `CRM_CI_PROJECT=chz-crm-f09 bash scripts/ci.sh` (rebase 전 b46e656, rebase 후 9a48df7 두 번) | 두 번 모두 종료 코드 0. 백엔드 9단계 PASS(pytest 143 passed, 1 skipped — 기존 `test_settings` 저장소 루트 미마운트 skip), 프론트엔드 lint·typecheck·test(72 passed)·build PASS |
| 전체 검증(위반 → 실패) | 작업 트리에 임시 파일 `modules/sales/domain/zz_ci_violation_tmp.py`(`import chz_crm.modules.customer.domain`, `PRICE = 9.99`)를 두고 `bash scripts/ci.sh`(백엔드), 실행 후 파일 삭제 | 종료 코드 1. 요약 `FAIL ruff`(F401), `FAIL import-linter`(internals-customer BROKEN), `FAIL float`(9.99), `FAIL pytest`(5 failed) / 나머지 PASS — 실패 후에도 끝까지 돌았다 |
| 스모크(통과) | `CRM_SMOKE_PROJECT=chz-crm-f09 bash scripts/compose-smoke.sh` (b46e656 전후 3회, 마지막 9a48df7) | 매번 종료 코드 0. 빈 볼륨 확인 → migrate 종료 코드 0·`alembic_version=0001` → api 컨테이너 안 헬스 `200 {"database":"ok","status":"ok"}`, 호스트 `127.0.0.1:18080`도 200 → worker 2개, DB 리더 잠금 보유 세션 1, 로그 리더 1·대기 1 → 정리 |
| 스모크(실패 경로) | 마이그레이션 비밀번호만 틀린 env 파일로 `CRM_ENV_FILE=... bash scripts/compose-smoke.sh` | 종료 코드 1. `[smoke] 실패: migrate 종료 코드 1` + 서비스 상태·로그(`password authentication failed`) 출력 후 정리 |
| 위반 예시 자동 테스트 | `pytest tests/test_import_contracts.py` | 21 passed: 실제 트리 25개 계약 KEPT, 위반 예시 16건이 각각 해당 계약을 BROKEN으로 만든다(임시 복사본) |
| 검증 스크립트 종료 코드 테스트 | `pytest tests/test_check_all.py` | 4 passed: 깨끗한 복사본 0, 위반 1건 → 1(다른 단계는 PASS로 계속), 여러 위반 모두 보고, 모르는 단계 → 2 |
| 동기 훅 | `pytest tests/test_sync_hooks.py` | 11 passed |

## 6. F-02·F-03·F-07 병합 후 반영 (2026-12-01, develop 21bd3a4로 rebase)

- 동기 훅 예시를 F-02 Unit of Work로 전환(§3). Protocol은 UoW의 `Session`을 받는다. 결과 타입은 서비스가 정한다(새 설계 없음).
- `check-all.sh`에 `raw-sql` 단계(`python -m chz_crm.devtools.raw_sql_check`) 추가. F-03 RLS 메타 검사(`rls_check`)는 `migrations_check` 안에서 돈다 — 따로 도는 검사 없음.
- 계약: Architect 결정 반영 — audit → iam.public 허용, 어떤 모듈도 audit를 import하지 않음, quotation·customer → integration 금지 유지(위반 예시 테스트 추가). F-02·F-03·F-07 코드에서 25개 계약 모두 KEPT(느슨하게 한 계약 없음).
- float 검사: `isinstance(v, int | float)` 같은 float **거부** 형 검사(F-07 `shared/decimals.py`·`shared/hashing.py`)는 허용하도록 검사기를 정밀화.
- OpenAPI 기준 스냅샷 재생성(F-07 오류 스키마 `Problem` 참조 반영).

이하는 병합 전 기록:
- 충돌 예상 파일: `backend/README.md`(둘 다 구조·검사 절을 고침, 손으로 합침). F-09는 `compose.yaml`·`.env.example`·`pyproject.toml`의 F-02 변경 부분·`shared/db*`·모델·마이그레이션·`tests/conftest.py`를 건드리지 않았다. `pyproject.toml`·`uv.lock`은 import-linter 추가만(별도 커밋 7459a6c).
- 시험 병합(2026-11-30, F-02 a23e9e6을 이 브랜치에 임시 병합한 버리는 worktree, 실행 후 삭제): 텍스트 충돌은 README 1건. `bash scripts/ci.sh <백엔드 9단계>`에서 import-linter 25개 계약 KEPT(F-02의 `chz_crm.models` → `integration.infrastructure.models`는 composition root 예외로 이미 허용), 업무 시각·float 0건, 마이그레이션 검사 통과, pytest 225 passed·1 skipped(동기 훅 테스트 포함). 실패는 이 브랜치 자체의 포맷 1건뿐이었고 바로 고쳤다.
