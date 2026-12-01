# FE-03b API 클라이언트·타입 생성 기록

- 작성 2026-12-01 · Frontend (FE-03b) · 기준: `docs/architecture/phase2-foundation-tasks.md` FE-03b, `docs/architecture/api-conventions.md` §3~§9 (v1.0.6), `docs/ux/screen-spec-draft.md` §7.1·§10, `docs/ux/user-flows.md` 예외 표
- 백엔드 사실 확인: `backend/openapi/openapi.json`, `backend/src/chz_crm/shared/{errors,error_codes,concurrency,idempotency,listing,decimals,command,request_context}.py` (develop `4b0df33`)
- 화면(그리드·상세·폼)은 만들지 않았다. 예시는 테스트로만 있다.

## 1. 만든 것

| 파일 | 내용 |
|---|---|
| `scripts/gen-api.mjs` | `npm run gen:api`(생성) · `npm run check:api`(임시 폴더에 다시 생성해 커밋본과 비교, 다르면 실패) |
| `src/api/generated/` | 생성물(커밋). `types.gen.ts`, `index.ts` — 손으로 고치지 않는다 |
| `src/api/client.ts` | `ApiClient`: `get` · `patch`/`put`(버전 필수) · `post`(키·버전 없는 POST: calculate·로그인) · `prepareCreate`/`prepareAction` → `Submission`(보내기 한 번) |
| `src/api/problem.ts` | `ApiError` + 구분된 합 `ApiProblem`(kind 13종), problem+json 해석, `isTransient` |
| `src/api/session.ts` | 401 세션 만료 신호 `onSessionExpired` / `notifySessionExpired` |
| `src/api/list.ts` | 목록 파라미터 생성기 `buildListParams`, `filterKey`, `FiltersOf<생성 query 타입>` |
| `src/api/decimal.ts` | Decimal 문자열 표시(`formatDecimal`·`formatMoney`·`formatRate`), 입력 정리 `parseDecimalInput` — 문자열 연산만 |
| `src/api/calculate.ts` | `POST /quotations/calculate` 200 + `errors[]` 타입·`viewCalculation`·`parseFieldPath` |
| `src/api/errorCatalog.ts` | 오류 코드 → 표시 방식·문구 키·버튼 매핑표(§4), `describeError` |
| `src/api/query.ts` | TanStack Query 기본 설정(`createQueryClient`), 캐시 키 `queryKeys`, `detailQuery`/`listQuery`, 412 재조회 `refetchAfterVersionConflict` |
| `src/api/index.ts` | 진입점 + 앱 전역 `api`, `setCsrfToken`(FE-04가 연결) |
| `src/app/routes.tsx` `ScreenErrorBoundary`, `src/pages/states.tsx` | 셸 연결(§5) — `src/shell/`은 건드리지 않음 |
| `src/main.tsx` | `QueryClientProvider` 감싸기 |
| `scripts/contract-codes.mjs` (+ `.d.mts`) | 백엔드 소스·계약 문서에서 오류 코드·nextAction 목록 추출(매핑표 동기화 테스트용) |
| `tests/api-*.test.ts(x)`, `tests/error-catalog.test.ts`, `tests/helpers/fakeFetch.ts` | 단위 테스트(§6) |
| `tests/live-backend.test.ts` | 실제 백엔드 확인(선택 실행 — `CRM_LIVE_API`가 없으면 건너뜀) |
| `.dockerignore` | CI 이미지에 호스트 `node_modules`·`dist`가 들어가 컨테이너의 `npm ci` 결과를 덮지 않게 |
| `../scripts/ci.sh` (프론트 부분만) | `check:api` 단계 추가, 이미지에 계약 원천 3곳을 같은 상대 경로로 넣음(§2) |

## 2. 타입 생성

- **도구: `@hey-api/openapi-ts` 0.99.0**, 플러그인 `@hey-api/typescript`만(타입만, SDK·런타임 코드 없음). 사용법은 공식 문서(heyapi.dev Configuration·TypeScript 플러그인)와 설치본 CLI `--help`로 확인했다.
  - 고른 이유: `openapi-typescript` 7.13.0(최신)은 peer가 `typescript ^5.x`라 이 저장소의 TypeScript 6.0.3과 충돌한다(`overrides`로 우회해야 함). hey-api는 peer `>=5.5.3 || >=6.0.0`.
  - 생성 결과: 컴포넌트 스키마별 이름 있는 타입(`Problem`, `FieldError`, `RelatedRef`, `VersionConflictProblem`, `HealthResponse`) + 오퍼레이션별 `XxxData`(path·query·body), `XxxResponses`, `XxxErrors`.
- **입력은 `backend/openapi/openapi.json` 하나**(백엔드 CI의 `openapi_check`가 실제 앱과 같은지 검사하는 기준 스냅샷). 프론트에 사본을 두지 않는다 → 원천이 하나라 사본끼리 어긋날 일이 없다.
- **생성물은 커밋한다**(`src/api/generated/`). 리뷰에서 API 변경이 타입 diff로 보이고, 빌드에 생성 도구 실행이 필요 없다.
- **CI**: `npm run check:api`가 임시 폴더에 다시 생성해 커밋본과 비교한다(줄 끝만 정규화). 백엔드가 OpenAPI를 바꾸고 프론트 타입을 다시 만들지 않으면 실패한다. `scripts/ci.sh`의 프론트 이미지는 빌드 컨텍스트가 `frontend/`뿐이라, BuildKit 이름 있는 컨텍스트로 `backend/openapi/openapi.json`·`backend/src/`·`docs/architecture/api-conventions.md`를 `/backend/…`·`/docs/…`(= `/app` 기준 `../`)에 함께 넣었다.
- **필터 `field[op]=`**: api §1 v1.0.6에 따라 OpenAPI 필터 파라미터는 백엔드 `ListSpec`에서 자동으로 나온다(`status`(배열, 반복 = IN), `createdAt[gte]`, `stageId[in]`(쉼표), `x[isNull]`(boolean) …). hey-api는 이를 따옴표 키(`'createdAt[gte]'?: string`)로 생성하는 것을 시험 스펙으로 확인했다. 그래서 목록 함수는 `ListParams<ListXxxData['query']>`처럼 **생성된 query 타입을 넘기면 화이트리스트 밖 필드·연산자·열거 값이 컴파일 오류**가 된다(`FiltersOf<Q>` = 예약 키 `page pageSize limit cursor sort q scope`를 뺀 나머지). 생성 타입이 아직 없는 목록은 Q를 생략해 느슨하게 쓴다. 지금 OpenAPI에는 목록 엔드포인트가 없어 테스트에서 직접 쓴 타입으로 확인했다.

## 3. 클라이언트 규칙

- 기본 경로 `/api/v1`, `credentials: 'same-origin'`(같은 출처 쿠키), `Accept: application/json, application/problem+json`, 본문이 있으면 `Content-Type: application/json`. GET이 아닌 요청에 `X-CSRF-Token`(토큰 공급자 `getCsrfToken` — 앱 전역 `api`는 `setCsrfToken`으로 채운다, FE-04).
- **If-Match**: `patch(path, target, body)`, `put(path, target, body)`, `prepareAction(path, target, body)`의 `target: Versioned`(`{ version: number }` — 단건 응답 본문, 목록 항목)가 필수다. 버전 없이 부를 수 있는 변경 함수가 없고, `headers` 옵션의 타입은 `If-Match`·`Idempotency-Key`·`X-CSRF-Token`을 받지 않는다(실행 시에도 지운다). 서버 값이 이상해 version이 정수가 아니면 보내기 전에 `TypeError`. 값은 강한 형식 `"<version>"`. 응답 `version`은 `ETag: "<n>"`의 n → 없으면 본문 `version`.
- **멱등 키** (api §8, 화면 규칙): 생성·행위 POST는 `Submission`으로만 보낸다.
  - `prepareCreate`/`prepareAction`이 새 키(기본 `crypto.randomUUID()`)를 정하고 본문을 **JSON 문자열로 고정**한다 → 본문이 바뀌면 새 `Submission` = 새 키일 수밖에 없다(원본 객체를 나중에 바꿔도 고정 본문은 그대로).
  - `send()`는 한 번만(두 번째 호출은 거부 — 더블 클릭으로 같은 요청이 두 번 나가지 않게). `resend()`는 같은 키·같은 본문·같은 If-Match로만 보내고, **응답을 받지 못했을 때**(네트워크 오류, 호출부 중단, 게이트웨이 502·503·504)와 서버가 같은 키로 다시 시도하라고 한 **409 `IDEMPOTENCY_IN_PROGRESS`** 뒤에만 허용한다(`canResend`). 서버가 응답한 실패(422·409·412 …)는 입력을 고쳐 새로 prepare.
  - PATCH·PUT·`post`(calculate·로그인)에는 키를 보내지 않는다 — 키를 받지 않는 요청에 키를 보내면 서버가 400(api §8).
- **재시도**: 클라이언트는 스스로 재시도하지 않는다. TanStack Query 기본값이 조회에만 `shouldRetryQuery`(일시 오류 = 네트워크·502·503·504·problem+json이 아닌 5xx, 최대 2번, 0.5초부터 지수 대기)를 쓰고, mutation은 `retry: false`. 500 `INTERNAL_ERROR`·4xx는 재시도하지 않는다.
- **오류**: 모든 실패는 `ApiError`. `err.problem.kind`로 분기 — `unauthenticated`(401) `forbidden`(403) `notFound`(404, 없음·범위 밖 구분 없음) `conflict`(409: `code`·`nextAction`·`related`) `versionConflict`(412: `currentVersion`, null 가능) `validation`(422: `errors[]` 필드 경로·코드) `preconditionRequired`(428) `rateLimited`(429) `badRequest`(400) `client`(그 밖 4xx: 405·406·413·415) `server`(5xx) `network`(응답 없음, `cause` 보존) `nonProblem`(problem+json이 아닌 응답·깨진 본문·성공 응답 JSON 해석 실패). 모두 `traceId`를 가진다: 본문 `traceId` → 응답 헤더 `X-Trace-Id` → 없으면 null(네트워크). 호출부 취소(`AbortError`)는 오류로 바꾸지 않고 그대로 던진다(TanStack Query 취소와 맞춤). 401이면 `onUnauthenticated`(기본: 세션 만료 신호)를 부르고 요청은 그대로 실패한다.
- **Decimal**: 응답·요청 모두 문자열 그대로(JSON 파싱이 문자열을 바꾸지 않음 — 테스트로 확인). 표시 함수는 문자열 연산만(정규식·자리 삽입), `Number`·`parseFloat`·`toFixed`·`Math`가 모듈에 없는지 테스트가 검사한다. 자릿수가 모자라면 0을 채우고, 넘치면 자르거나 반올림하지 않는다. null → `—`. 통화 자릿수 기본표(KRW 0, USD 2, JPY 0, EUR 2, CNY 2)는 백엔드 `_DEFAULT_MINOR_UNITS`와 같고, 기준 통화는 `/auth/me`의 `currencyMinorUnit`을 넘겨 쓴다(FE-04). 통화 기호는 붙이지 않는다.
- **calculate**: 항상 200. `viewCalculation(res)` → `totalsAvailable`(오류 없음 + 합계 세 값 모두 있음), `lineErrors`(행 번호 → 그 행 오류, 행 안 경로 `quantity`), `documentErrors`(`totals`·`lines` 등), `isLineInvalid(i)`. 키·If-Match 없이 보내고 `signal`로 앞 요청을 취소한다.
- **목록 파라미터**: `buildListParams({ page, pageSize, limit, cursor, sort, q, scope, filters })`. `pageSize`·`limit` 200 초과, 0·소수는 보내기 전에 `RangeError`(서버도 잘라내지 않고 400). 정렬 키·필터 키·연산자 형식 검사. 배열 필터 = 같은 키 반복, `[in]` = 쉼표. 키 순서를 고정해 같은 조건 = 같은 문자열 = 같은 캐시 키. `id` 동률 기준은 서버가 붙인다.
- **TanStack Query**(`@tanstack/react-query` 5.108.4): 캐시 키 `[resource]` ⊃ `[resource,'list']` ⊃ `[resource,'list',정규화 파라미터]`, `[resource,'detail',id,...sub]`. `staleTime` 15초. **412 흐름** `refetchAfterVersionConflict(qc, error, resource, id)`: 412가 아니면 null, 412면 단건 쿼리를 다시 불러오고 그 리소스의 목록들을 무효화한 뒤 `{ currentVersion, latest }`를 돌려준다. 화면은 내 입력과 `latest`를 나란히 보여 주고(자동 덮어쓰기 없음), 다시 보낼 때 `latest.data`의 새 version으로 새 요청을 만든다.

## 4. 오류 코드 → 화면 표시 매핑표 (`src/api/errorCatalog.ts`)

표시 방식: `field`(필드 아래) · `banner`(작업면·모달 상단) · `dialog` · `toast` · `page`(화면 본문 전체 — 404 등). 지금 표에는 `toast`가 없다(Kanban 낙관적 갱신 실패의 토스트는 화면이 409·412를 받아 정한다, screen-spec §10).

- **응답 `code` 42개**(api §6.1 21 + §6.2 409 20 + §6.3 최상위 7, 겹침 제외 + 백엔드 전용 `HTTP_ERROR`), **`errors[].code` 34개**(§6.3 필드 22 + §6.2 422 업무 세부 12). §6.3 공통 검증 코드 29종(최상위 7 + 필드 22)은 모두 들어 있다(테스트로 확인). `PAGE_SIZE_EXCEEDED`는 두 표에 다 있다.
- **nextAction 18개**(§6.2의 16 + 백엔드가 내는 `FIX_FIELDS`·`LOGIN`) → 버튼(`effect`, 문서 버튼 이름). 코드별로 문서 버튼 이름이 다르면 덮는다(`DUPLICATE_ACCOUNT` → `기존 고객 연결로 바꾸기`, `ALREADY_CONVERTED` → `전환 결과 보기`, `ALREADY_ACCEPTED` → `최신 내용 불러오기`).
- **문구**: 문서에 있는 것만 `MESSAGES_KO`에 출처 주석과 함께 넣었다. 없으면 서버 문구(`detail`, 필드는 `errors[].message` — 백엔드가 한국어로 낸다). 서버 문구도 없으면(네트워크·비표준 응답·detail null) FE 기본 문구(`FE_DEFAULT_MESSAGES_KO` 4개 — 아래).
- **알 수 없는 코드·nextAction**: 상태 코드 기본 표시(404 page, 401 dialog, 422 field, 그 밖 banner) + 서버 문구 + 요청 참조, 버튼 없음(`effect: 'none'`). 테스트 있음.
- **동기화 검사** (`tests/error-catalog.test.ts`): OpenAPI의 `Problem.code`에는 열거값이 없어서, `scripts/contract-codes.mjs`가 ① 백엔드 소스(`error_codes.py`의 `DOCUMENTED_FIELD_CODES`·`F07_FIELD_CODES`, `ApiError(4xx, "CODE"`·`_HTTP_CODES`·`next_action="X"`)와 ② api-conventions §6.1·§6.2·§6.3 표에서 목록을 뽑는다. 매핑표 키 집합이 (백엔드 ∪ 문서)와 **정확히 같아야** 통과한다(빠진 코드·남는 코드 모두 실패). 백엔드 필드 코드와 문서 필드 코드가 같은지도 검사한다.

**문서 문구가 있는 코드**: `NOT_FOUND` `FORBIDDEN` `VERSION_CONFLICT` `VALIDATION_ERROR`(요약 `n개 항목을 확인해주세요.`) `IDEMPOTENCY_IN_PROGRESS` `INTERNAL_ERROR` `RATE_LIMITED` `DUPLICATE_ACCOUNT` `DUPLICATE_REQUIRES_ADMIN` `ALREADY_CONVERTED` `ALREADY_ACCEPTED` `ACCOUNT_ARCHIVED` `CONTACT_NOT_IN_ACCOUNT` `QUOTATION_NOT_EDITABLE` `SELF_DECISION_FORBIDDEN` `STAGE_NOT_ALLOWED` `INACTIVE_ASSIGNEE` / 필드 `LINE_COUNT_EXCEEDED` `INACTIVE_PRODUCT` `VALID_UNTIL_PASSED`.

**문서 문구가 없어 서버 문구를 쓰는 코드** (UX 문구가 필요하면 screen-spec에 더해 주세요):
- (FE-03c에서 해소 — PM 결정으로 screen-spec §10에 "409 업무 규칙 문구" 표를 더하고 매핑표에 넣었다. `docs/fe-03c-list-view.md` §1·§6-10) 409 업무 규칙 9개: `INVALID_STATE_TRANSITION`(user-flows에 `ⓘ 현재 단계에서 할 수 있는 조치: …` 틀만 있음), `ACCOUNT_HAS_OPEN_WORK`, `OPEN_QUOTATION_EXISTS`, `SECOND_QUOTATION_LINEAGE`, `QUOTATION_EXPIRED`, `NOT_LATEST_REVISION`(문서의 `최신 발송 개정만 수락할 수 있습니다.`는 수락 전용이라 일반 코드에 쓰지 않음), `LEAD_STEP_SKIPPED`, `TASK_CLOSED`(문서의 `이미 완료된 Task입니다.`는 완료만 — 취소된 Task에 맞지 않아 쓰지 않음), `INTEGRATION_NOT_RETRYABLE`
- 401 `UNAUTHENTICATED` `SESSION_EXPIRED`(로그인 모달 문구는 FE-04), 403 `CSRF_FAILED`, 503 `SERVICE_UNAVAILABLE`
- 클라이언트 구현 오류로만 생기는 코드(`clientBug`): 400 `BAD_REQUEST` `INVALID_FILTER` `INVALID_SORT` `PAGE_SIZE_EXCEEDED` `IDEMPOTENCY_KEY_REQUIRED`, 405 `METHOD_NOT_ALLOWED`, 406 `NOT_ACCEPTABLE`, 415 `UNSUPPORTED_MEDIA_TYPE`, 422 `IDEMPOTENCY_KEY_REUSED`, 428 `PRECONDITION_REQUIRED` / 그 밖 413 `PAYLOAD_TOO_LARGE`, `HTTP_ERROR`
- 필드 코드 31개: §6.3의 22개 전부(`REQUIRED` … `INVALID_CURSOR` — 백엔드 기본 문구가 한국어로 옴), 422 업무 세부 9개 `AMOUNT_LIMIT_EXCEEDED` `QUANTITY_LIMIT_EXCEEDED` `PRICE_LIMIT_EXCEEDED` `TAX_RATE_READ_ONLY` `REASON_REQUIRED` `NOTE_REQUIRED` `REGISTRATION_NO_INVALID_CHAR` `ACCEPTED_AT_OUT_OF_RANGE` `EVIDENCE_REF_REQUIRED`
- **문서에 버튼 이름이 없는 nextAction**: `START_CONTACT`, `CONTACT_ADMIN`(문구 안내만), `OPEN_RESULT`·`RESOLVE_OPEN_WORK`(코드별 이름·related 링크), `CHOOSE_*`·`FIX_FIELDS`(필드 수정), `LOGIN`(FE-04)
- **FE 기본 문구(문서에 없음)**: 네트워크 `서버에 연결하지 못했습니다. 연결을 확인하고 다시 시도해주세요.`, 비표준 응답 `요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요.`(500 문구와 같게), 알 수 없음 `요청을 처리하지 못했습니다.`, 세션 만료 화면 `로그인이 필요합니다. 다시 로그인해주세요.`

## 5. 셸 연결

`ScreenErrorBoundary`(FE-03a가 남긴 자리)가 `ApiError`를 받는다 — loader에서 `api.get(...)`의 실패를 그대로 던지면 된다:
- 404 → 기존 `NotFoundState`(요청 참조 + `목록으로`), 403 → `ForbiddenState`(+ 요청 참조)
- 401 → `SessionExpiredState`(안내 + 요청 참조). **로그인 모달은 FE-04** — 클라이언트가 이미 `onSessionExpired` 신호를 냈다.
- 그 밖(500·503·409·412·네트워크·비표준 응답) → `ApiErrorState`: `describeError` 문구 + 요청 참조 + 버튼(nextAction 이름, 없으면 `새로고침`) → `useRevalidator().revalidate()`로 loader 재실행. 500은 screen-spec §10 문구.
- `isRouteErrorResponse`(FE-03a의 `throw data(...)`) 경로는 그대로 둔다.

## 6. 테스트 도구와 확인 결과

- **fetch 대역**(`tests/helpers/fakeFetch.ts`)을 골랐다: 클라이언트가 `fetch`를 주입받으므로 요청 가로채기 도구(MSW 등) 없이 요청 헤더·본문·순서를 그대로 기록·검사할 수 있고, 의존성이 늘지 않는다. 응답은 Node 24의 표준 `Response`를 쓴다. 화면 단위에서 서비스 워커로 가로채야 할 필요가 생기면(FE-03c 이후 개발 서버 목업) 그때 MSW를 검토한다.

| 확인 | 명령 | 결과 |
|---|---|---|
| 단위 테스트 | `npm test` | develop(FE-03a2 병합) 위로 rebase 후 12파일 235개 통과, 1파일 3개 건너뜀(아래). FE-03b 신규: `api-client` 39, `api-values` 25, `error-catalog` 15, `api-query` 8, `api-boundary` 7 |
| 타입 생성 일치 | `npm run check:api` | 일치 |
| 빌드·린트·타입 | `npm run build`, `npm run lint`, `npm run typecheck` | 통과 |
| 스킬 비교 | `SKILL_EXAMPLE_DIR=<폴더> npm run compare` (폴더는 `fe-02-build-check.md` §1의 `gh api` 방법으로 CHZ_SKILLS `dfa09e8`의 `index.html`·`preview.js`·`theme.js`·`assets/pallet.css`를 받음, pallet.css sha256이 `source.json`과 같음) | rebase 후: 계산 스타일 차이 0건·Tailwind 실패 0건·콘솔 0건, 스킬 예제 실측 라이트 170/170·다크 170/170 같음, 예제 콘솔 0건 |
| 셸 확인 | `npm run build && npm run shell-check` | rebase 후: 모두 통과·콘솔 0건·대비 미달 0건 |

**건너뛰는 테스트**: `tests/live-backend.test.ts`(3개)는 실제 백엔드가 떠 있어야 도는 선택 확인이라 `CRM_LIVE_API`(예: `http://127.0.0.1:18080`)가 없으면 `describe.skipIf`로 건너뛴다 — `npm test`와 `scripts/ci.sh`(프론트 컨테이너에 API가 없음) 모두에서 건너뛰고, 실행은 아래 "실제 백엔드" 행의 명령으로 따로 한다.
| 실제 백엔드 | `CRM_KEEP=1 bash scripts/compose-smoke.sh`(프로젝트·포트 분리) 후 `CRM_LIVE_API=http://127.0.0.1:18093 npx vitest run tests/live-backend.test.ts` | 3개 통과: `GET /health` 200 `{status:'ok',database:'ok'}` + `X-Trace-Id` 32자 16진, 없는 경로 404 `NOT_FOUND`(필드 9개 모두, errors·related 빈 배열, nextAction null), `POST /health` 405 `METHOD_NOT_ALLOWED`(kind `client`) |
| 전체 CI | `CRM_CI_PROJECT=fe03b CRM_CI_DB_HOST_PORT=55463 bash scripts/ci.sh` (WSL, Docker Desktop 소켓) | rebase 후 재실행 통과: backend(pytest 423 통과·1 건너뜀), frontend lint·typecheck·test(235 통과, live 3 건너뜀)·check:api·build. (rebase 전 1차: pytest 409, 프론트 222 — 통과) |
| `check:api` 실패 확인 | 생성 파일에 한 줄 추가 후 `node scripts/gen-api.mjs --check` | 종료 코드 1, `내용 다름: src/api/generated/types.gen.ts` |

## 7. 문서와 구현의 차이 · 계약에 더 필요한 것 (고치지 않고 기록)

1. **401 `nextAction: "LOGIN"`** — 백엔드 `command.py`의 기본 인증 가드가 낸다. api §6.2 nextAction 목록·§6.1에 없다. 매핑표에는 넣었다(effect `login`).
2. **`HTTP_ERROR`** — 백엔드 `errors.py`가 `_HTTP_CODES`에 없는 상태의 기본 코드로 낸다. api §6.1에 없다.
3. **OpenAPI `Problem.traceId`가 `string | null`** — 문서(§6)는 항상 32자리 16진. 클라이언트는 null도 받는다.
4. **OpenAPI에 오류 코드·nextAction 열거값이 없다**(`code: string`). 지금은 백엔드 소스와 문서 표를 직접 읽어 동기화한다. `Problem.code`·`FieldError.code`·`nextAction`을 열거(또는 `x-error-codes` 확장)로 내 주면 생성 타입에서 바로 검사할 수 있다.
5. `SESSION_EXPIRED`·`CSRF_FAILED`는 문서에만 있고 아직 구현이 내지 않는다(F-04 몫으로 보임).
6. **`phase2-foundation-tasks.md` FE-03b의 "필터 파라미터 수동 보강분"** 표현은 api §1 v1.0.6("`ListSpec`에서 자동 생성 — 수동 보강 없음")과 다르다. 백엔드 `listing.py` 머리말도 "수동 보강이지만 선언과 어긋나지 않는다"로 섞여 있다. 구현은 자동 생성이다.
7. 목록 OpenAPI에서 `eq`는 `field`(배열·반복)로만 나오고, 파서가 받는 `field[eq]`는 OpenAPI에 없다. 클라이언트는 `field` 형태만 쓴다.
8. **멱등 키를 받는 엔드포인트를 OpenAPI로 구분할 수 있어야 한다** — 키를 받지 않는 요청에 키를 보내면 400이므로. 백엔드 명령 실행기가 `Idempotency-Key` 헤더 파라미터를 드러낸다고 되어 있으니, 도메인 엔드포인트가 생기면 FE-03c가 생성 타입(`XxxData['headers']`)으로 확인한다.
9. `POST /quotations/calculate`는 아직 OpenAPI에 없다 — `calculate.ts` 타입은 api §3 문장의 필드 이름(lineNet, lineTax, subtotal, taxTotal, grandTotal)으로 만든 [가정]이고, 응답 금액이 문자열인지 `Money` 객체인지도 정해지지 않았다.
10. 412 응답에 현재 `ETag`가 함께 온다(현재 버전을 알 때) — 문서와 같음. 428도 `nextAction: "RELOAD"`를 낸다(문서에 명시 없음).

## 8. 설계 이탈

- 없음(구조 결정은 문서 범위 안). 참고로 정한 것: 타입 생성 도구 hey-api(§2 이유), 생성물 커밋, 스냅샷 사본 없음, fetch 대역 테스트, `Submission`의 같은 키 재전송 허용 범위에 **게이트웨이 502~504**를 넣은 것(요청이 서버에 닿았는지 알 수 없는 응답이라 "응답을 받지 못함"으로 보았다 — 다르게 정하려면 `client.ts` `allowsSameKeyResend` 한 곳).
- `scripts/ci.sh` 프론트 부분 변경(지시된 예외) — 아래 단락.

**`scripts/ci.sh` 변경과 이유 (검수용, Architect 확인 필요)** — ① `FRONTEND_STEPS`에 `check:api`를 넣었다: 생성 타입이 OpenAPI 기준 스냅샷과 어긋나면 CI가 실패해야 한다는 인수 조건 때문이다. ② 프론트 검사 이미지의 빌드 컨텍스트는 `frontend/`뿐이라, BuildKit 이름 있는 컨텍스트(`--build-context`)로 `backend/openapi/openapi.json`(check:api 입력), `backend/src/`·`docs/architecture/api-conventions.md`(오류 코드 매핑표 동기화 테스트의 원천)를 `/backend/…`·`/docs/…`에 넣었다 — 컨테이너 `/app` 기준 상대 경로가 저장소와 같아 로컬·CI가 같은 코드로 돈다. ③ `frontend/.dockerignore`(`node_modules`·`dist` 등 제외): 없으면 `COPY . .`가 호스트(Windows)의 `node_modules`로 컨테이너의 `npm ci` 결과를 덮어 네이티브 바이너리가 맞지 않게 된다(작업 트리에 `node_modules`가 있을 때만 드러나던 기존 위험). **검토한 대안**: 스냅샷을 `frontend/`에 복사 — 사본끼리 어긋날 수 있어 다시 동기화 검사가 필요해 버림. 빌드 컨텍스트를 저장소 루트로 — 저장소 전체가 데몬으로 가고 Dockerfile의 경로가 모두 바뀌어 버림. `docker run -v` 바인드 마운트 — 이 환경(WSL 소켓)에서는 엔진 쪽 경로가 달라 스크립트가 환경에 묶여 버림. 호스트에서 직접 실행 — CI가 고정 이미지(Node 24.12.0)에서 도는 의미가 없어져 버림. **Architect가 볼 점**: 이로써 프론트 테스트(`error-catalog.test.ts`)가 백엔드 소스(`shared/error_codes.py` 등)를 정규식으로 읽는다 — 모듈 경계를 넘는 결합이고 백엔드 코드 모양이 바뀌면 깨질 수 있다. OpenAPI에 오류 코드·nextAction 열거값(또는 백엔드가 내보내는 코드 목록 파일)이 생기면(§7-4) 백엔드 소스 컨텍스트와 정규식 추출을 빼고 OpenAPI만 읽도록 바꾸는 것이 맞다.

## 9. 다음 작업에 넘길 것

- **FE-03c(그리드)**: 목록 함수는 `listQuery(api, resource, params)` + `ListParams<생성 query 타입>`. 목록 항목의 `version`을 그대로 `patch`/`prepareAction`에 넘긴다. 상태 5종의 오류 상태는 `describeError`를 쓴다. 조회 네트워크 오류 버튼 `다시 시도`는 매핑표에 있다.
- **FE-03d(작업면)**: `availableActions[].reasonCode`는 §6.2 코드와 같다 → `RESPONSE_CODES`/`MESSAGES_KO`로 사유 문구를 낸다(없으면 서버 문구가 없으므로 문구 보충 필요 — §4 목록).
- **FE-03e(폼·모달)**: 422 → `describeError(e).fieldMessages`(필드 경로 `lines[2].quantity` — `parseFieldPath`), 요약 `n개 항목을 확인해주세요.`. 저장·행위는 `Submission`으로: 실패 후 `canResend`면 `다시 시도`가 `resend()`, 아니면 입력을 고쳐 새 `prepare*`. 412는 `refetchAfterVersionConflict`. 입력 단계의 소수 자릿수 차단은 `parseDecimalInput`.
- **FE-04**: `onSessionExpired`로 로그인 모달, `setCsrfToken`(로그인·`/auth/me`), 기준 통화 자릿수(`currencyMinorUnit`)를 `formatMoney`에 넘기기, 401 문구.
- 문구가 없는 코드(§4)의 UX 문구 보충은 UX/PM에.
