# CHZ CRM — frontend

React + TypeScript + Vite SPA (ADR-004). 스타일은 디자인 스킬 `pallet.css` 원본(무수정) + 배치용 Tailwind.
현재는 **FE-03a 앱 셸·라우팅** + **FE-03b API 클라이언트·타입 생성** + **FE-03c 목록 뷰 공통 컴포넌트** + **FE-04 로그인·세션·권한 기반 메뉴**(`/auth/me` 연동)까지다: 내비·상단바·라우터와 화면별 자리 표시(`준비 중`), 공통 API 클라이언트(`src/api/`), 목록 뷰 공통 컴포넌트(`src/list/`·`src/ui/` — 목록 머리·필터·그리드·페이지네이션·상태 5종·목록↔상세 맥락)와 개발 전용 예시 화면(`/dev/list`)이 있다. 도메인 화면은 아직 없다.
결과 기록: [`docs/fe-02-build-check.md`](docs/fe-02-build-check.md) (골격·Tailwind 공존), [`docs/fe-03a-shell.md`](docs/fe-03a-shell.md) (셸·라우팅), [`docs/fe-03b-api-client.md`](docs/fe-03b-api-client.md) (API 클라이언트·타입 생성·오류 매핑표), [`docs/fe-03c-list-view.md`](docs/fe-03c-list-view.md) (목록 뷰 — 사용법·결정·확인 결과), [`docs/webfont-proposal.md`](docs/webfont-proposal.md) (웹폰트 제안), [`docs/fe-04-auth.md`](docs/fe-04-auth.md) (로그인·세션·권한 메뉴 — 구조·결정·확인 결과·FE-05로 넘길 것).

## 실제 백엔드에 붙여 개발하기 (FE-04)

앱은 시작할 때 `GET /api/v1/auth/me`로 사용자·권한을 받는다 — **백엔드 없이 `npm run dev`만 켜면 "서버에 연결하지 못했습니다" 오류와 `다시 시도`가 보인다**(셸 안의 `/dev/list`·`/dev/forms` 예시도 같은 게이트 아래다). **백엔드 없이 예시 화면만 열려면 `VITE_CRM_FAKE_AUTH=1 npm run dev`**(개발 서버·devtools 빌드 전용 — `/auth/me` 대신 가짜 영업 담당자로 시작, 운영 빌드에는 이 경로도 가짜 사용자 데이터도 없다). 확인 스크립트(`shell-check` 등)는 `scripts/mock-auth.mjs`가 `/auth/*`를 대신 답한다.

Vite 개발 서버가 `/api`를 백엔드로 넘긴다(`vite.config.ts` `server.proxy`, 대상 `CRM_DEV_API` 기본 `http://127.0.0.1:8000` = compose의 `api` 게시 포트). 브라우저는 계속 `http://localhost:5173` 한 출처만 보므로 세션 쿠키·`X-CSRF-Token`·로그인 출처 확인이 그대로 동작한다.

```sh
# 1. 저장소 루트: 백엔드 띄우기 (db → migrate → api). .env는 .env.example을 복사해 쓴다
cp .env.example .env                        # 없으면. 자리표시자 값이라 로컬 전용
docker compose up -d --build db migrate api

# 2. 시드 사용자 만들기 — **고정 계정은 없다**(저장소에 계정·비밀번호를 두지 않는다). 이메일·비밀번호(12자 이상)는 직접 정한다
read -rs CRM_SEED_ADMIN_PASSWORD && export CRM_SEED_ADMIN_PASSWORD
docker compose run --rm -e CRM_SEED_ADMIN_EMAIL=admin@example.invalid -e CRM_SEED_ADMIN_PASSWORD   migrate python -m chz_crm.provisioning admin      # 기업 + 기준 정보 + 역할 4종 + 최초 관리자(ADMIN)
read -rs CRM_SEED_DEV_PASSWORD && export CRM_SEED_DEV_PASSWORD     # 개발용 사용자 3명 공통(12자 이상)
docker compose run --rm -e CRM_SEED_ADMIN_EMAIL=admin@example.invalid -e CRM_SEED_DEV_PASSWORD   migrate python -m chz_crm.provisioning dev-users  # 영업 담당자·영업 관리자·연동 운영자

# 3. 프론트
cd frontend && npm ci && npm run dev        # http://localhost:5173 → 위 이메일·비밀번호로 로그인
```

- **`localhost`로 열어야 한다**: 세션 쿠키가 `Secure`라 `http://localhost`에서만 저장된다(`127.0.0.1`·PC 이름으로 열면 로그인은 되어도 쿠키가 안 남아 곧바로 다시 로그인 화면). Chrome·Firefox·Edge는 localhost를 보안 맥락으로 본다.
- 프록시에 `changeOrigin`을 켜지 않는다: 서버가 로그인 요청의 `Origin`이 요청 `Host`(또는 `CRM_AUTH_ALLOWED_ORIGINS`)와 같은지 확인한다 — Host를 바꾸면 403 `CSRF_FAILED`. 다른 포트·주소로 열려면 api 컨테이너 환경 변수 `CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5173"]'`.
- 다른 역할(영업 담당자 등)로 보려면 그 역할 계정으로 **다시 로그인**한다(`dev-users`가 만드는 `sales-rep@`·`sales-manager@`·`integration-operator@example.invalid`). 실제 세션(로그인한 상태)에서는 화면 사용자를 바꾸는 수단이 없다 — 아바타 메뉴에는 `다른 역할로 보려면 로그아웃 후 해당 계정으로 로그인하세요.` 안내만 보인다(개발 빌드). `개발용 · 가짜 사용자` 전환은 서버 세션이 없는 개발 맥락(`VITE_CRM_FAKE_AUTH=1` 오프라인 세션·화면 테스트)에서만 있다.
- 로그아웃은 내비 맨 아래·아바타 메뉴 두 곳. 세션 만료는 유휴 30분·절대 12시간(서버 설정) — 개발 중에 보려면 `backend`의 세션 설정을 줄이거나 `docker compose exec db`로 `user_session`을 지운 뒤 아무 요청이나 보낸다.
- 비밀번호는 입력 칸·요청 본문에만 있다. 화면 상태·로그·오류 보고·테스트 출력에 남기지 않는다.

## 목록 뷰 예시 화면 보기 (개발 전용, FE-03c)

백엔드 없이 열린다(데이터는 브라우저 안의 가짜 응답 계층 `src/dev/list/fakeServer.ts`).

```sh
cd frontend
npm ci
npm run dev
# 브라우저: http://localhost:5173/dev/list/opportunities  (고객사: /dev/list/accounts)
```

| 경로 | 볼 수 있는 것 |
|---|---|
| `/dev/list/opportunities` | 영업기회 목록(가짜 137건): `진행중|성공|실패`·`내 것|전체`·검색(입력 후 0.3초)·`담당자 ⌄`·정렬 헤더·행 `⋯`(단계 이동 → 성공 토스트)·페이지네이션 |
| `/dev/list/accounts` | 고객사 목록(가짜 1,248건, 50건씩 25쪽): 검색·`활성|보관`·`분류 ⌄`·결과 없음 CTA |
| `/dev/forms` | FE-03e 폼·모달 예시: 활동 기록·고객 수락 기록·실패 처리·Lead 전환(wide 분할)·품목 행 입력. 위쪽 `폼 응답 시나리오`(422·409·412·네트워크·느린 응답·응답 유실)와 서버가 받은 요청 기록(멱등 키). 사용법: `docs/fe-03e-forms-modals.md` |
| 행 클릭 → `/dev/list/…/:id` | 상세 자리: 레코드 헤더 첫 줄(브레드크럼 + `‹ n / 전체 ›` 이전·다음). 브레드크럼으로 돌아가면 조건·스크롤·행 초점 복원 |

- 화면 위 `개발용 예시` 줄의 **응답 시나리오**로 `지연(1.5초)`·`빈 결과`·`검색 0건`·`오류 500`·`네트워크 오류`·`느린 재조회`를 고른다. **다음 조회부터** 적용된다 — `↻`(새로고침), 오류 배너의 `다시 시도`, 필터·정렬·페이지 변경 때. 검색 0건은 아무 글자(예: `zzz`)를 검색해도 보인다. `성공 토스트 보기` 버튼도 있다. 테마는 아바타 메뉴 → `화면 테마`.
- **Compose(통합 실행)로는 보이지 않는다**: `compose.yaml`에 프론트엔드 서비스가 없고(db·migrate·api·worker), 운영 빌드(`npm run build`)에서는 개발 전용 경로가 빠진다. 빌드본으로 보려면 `npx vite build --mode devtools --outDir .compare-tmp/dist-list && npx vite preview --outDir .compare-tmp/dist-list` 후 표시된 주소 + `/dev/list/opportunities`.

## 실행

Node 24 이상(이 골격은 Node 24.12.0, npm 11.6.2에서 확인).

```sh
npm ci
npm run dev          # 개발 서버
npm run build        # tsc -b → vite build → 빌드 CSS 검사(check-built-css)
npm run lint         # ESLint (chz/no-theme-escape, chz/no-color-literal 포함)
npm run typecheck    # tsc -b
npm test             # Vitest
npm run gen:api      # ../backend/openapi/openapi.json → src/api/generated/ (생성물은 커밋)
npm run check:api    # 다시 생성해 커밋본과 비교 — 다르면 실패 (CI 단계)
npm run verify:pallet            # pallet.css 해시 검증 (--remote: 원격 원본과 바이트 비교, gh 필요)
npm run compare                  # devtools 모드로 따로 빌드해 /dev/check를 Playwright로 스킬 조건·예제와 비교, 스크린샷 (docs/compare, docs/screenshots)
npm run shell-check              # build 후: 운영 빌드의 셸을 라이트·다크 × 폭별로 열어 확인·스크린샷 (docs/shell-check, docs/screenshots/shell-*)
npm run detail-check             # devtools 모드로 따로 빌드해 /dev/list/opportunities/:id 레코드 상세를 폭·테마별로 확인(대비 전수·초점 복귀·키보드·고정·목업 대조) (docs/detail-check, docs/screenshots/detail-*)
npm run list-check               # devtools 모드로 따로 빌드해 /dev/list 목록 뷰를 폭·테마별로 확인(대비 전수·초점·키보드·복원·목업 대조) (docs/list-check, docs/screenshots/list-*)
npm run login-check              # devtools 모드로 따로 빌드해 로그인 화면·실패 안내·세션 만료 모달을 폭·테마별로 확인(대비 전수·키보드만 로그인·입력 유지·초점 복귀) (docs/login-check, docs/screenshots/login-*)
npm run form-check               # devtools 모드로 따로 빌드해 /dev/forms 폼·모달을 폭·테마별로 확인(대비 전수·키보드 흐름·초점 복귀·목업 대조) (docs/form-check, docs/screenshots/form-*)
npm run check:contrast           # FE-05: 토큰 조합 × 두 테마 대비 계산(브라우저 불필요, CI 프론트 단계) — scripts/contrast-pairs.json·contrast-exceptions.json (docs/contrast-exceptions.md)
npm run theme-check              # FE-05: 다크 보충·3선택지·720 이하 진입점·인쇄 라이트·입력 유지 확인 (docs/theme-check, docs/fe-05-theme.md)
npm run contrast-all             # FE-05: 그려진 값 기준 대비 전수 검사 — 빌드 후 shell/list/detail/form/theme-check를 두 테마로 차례로(로컬 전용: Chromium 필요)
npm run checks                   # 화면 점검 10종(shell·list·detail·form·login·theme·customer·catalog·lead·opportunity-check)을 순서대로 — 하나가 실패해도 끝까지 돌고 실패 목록과 함께 종료 코드 1 (`npm run checks -- lead-check` 처럼 일부만도 가능)
```

### 화면 점검(*-check)과 CI

- **브라우저 준비**: `cd frontend && npx playwright install chromium` (Linux는 `--with-deps` 추가). 없으면 `npm run checks`가 무엇이 없는지 한 줄로 알리고 실패한다. 개별 `npm run <이름>-check`는 직접 돌려도 되지만 `shell-check`는 먼저 `npm run build`가 필요하다(`npm run checks`는 `dist`가 없으면 알아서 빌드).
- **로컬 실행은 문서를 갱신한다**: 점검은 `docs/<이름>-check/*.md`와 `docs/screenshots/*.png`를 덮어쓴다(결과 기록 용도). 관련 없는 파일은 `git checkout`으로 되돌린다.
- **`scripts/ci.sh`에서**: 프론트 단계 뒤에 Playwright 공식 이미지(`CRM_CI_PLAYWRIGHT_IMAGE`, 기본 `mcr.microsoft.com/playwright:v1.65.1-noble` — **태그는 `@playwright/test` 버전과 같게** 올린다)로 `<접두사>-frontend:screen` 이미지를 만들어 `npm run checks`를 돈다(`bash scripts/ci.sh screen`으로 이 단계만). 일회용 컨테이너라 작업 트리의 docs·스크린샷은 바뀌지 않는다. 급할 때는 `CRM_CI_SKIP_SCREEN_CHECKS=1`(SUMMARY에 SKIP으로 남는다).
- **새 `*-check`를 만들면** `scripts/run-checks.mjs`의 `CHECKS` 배열에 이름을 더한다(빠뜨리면 `npm run checks`가 처음에 실패한다). 외부 자원이 필요한 `compare`와 실서버가 필요한 `live-*-flow`는 대상이 아니다.

## 구조

| 경로 | 내용 |
|---|---|
| `index.html` | `<head>`에서 `/theme-init.js`를 CSS·앱보다 먼저 불러온다(인라인 스크립트 없음) |
| `public/theme-init.js` | 첫 그리기 전에 `data-theme`·`color-scheme`을 정하는 정적 파일 |
| `src/theme/theme.ts` | 테마 전환의 유일한 경로(`applyTheme`) |
| `src/styles/app.css` | 레이어 순서와 Tailwind 테마(색·radius·그림자 이름 → `var(--p-*)`) |
| `src/styles/vendor/web-design-pallet/` | 스킬 원본 `pallet.css`(커밋 `dfa09e8`, 수정 금지)와 출처·해시 |
| `src/styles/crm-ext.css` | CRM 확장: `c-` 클래스, `--c-*` 변수(라이트·다크 두 벌). `--p-*` 재정의 금지 |
| `src/main.tsx` | 라우터(React Router data mode) + 현재 사용자 주입 |
| `src/app/` | `screens.ts`(ui-sitemap §4 경로·제목·권한 — 단일 원천), `routes.tsx`(라우트 등록·오류 경계·개발 전용 경로), `menu.ts`(주 메뉴·권한 거르기·활성 판정), `handle.ts` |
| `src/shell/` | 앱 셸: `AppShell`(.p-app, 토스트 라이브 영역), `Nav`(.p-nav), `TopBar`(.p-top), `AvatarMenu`(화면 테마·개발용 가짜 사용자 — 서버 세션이 없을 때만), `Crumbs`(브레드크럼·이전·다음, FE-03a2 → FE-03c 목록 맥락 연결), `RecordHeader`(레코드 헤더 첫 줄 최소 틀, FE-03c) |
| `src/api/` | API 공통(FE-03b): `client.ts`(If-Match·멱등 키 `Submission`·CSRF), `problem.ts`(오류 → `ApiError`), `errorCatalog.ts`(오류 코드 → 표시 매핑), `list.ts`·`decimal.ts`·`calculate.ts`·`query.ts`(TanStack Query)·`session.ts`, `generated/`(OpenAPI 생성 타입 — 손으로 고치지 않음) |
| `src/list/` | 목록 뷰 공통(FE-03c): `listState.ts`(URL ↔ 조건, 단일 원천), `listDef.ts`(목록 정의), `useListQuery.ts`·`useListView.ts`(조회·그리드 상태·복귀 복원), `ListParts.tsx`(목록 머리·필터 줄·페이지네이션), `DataGrid.tsx`(TanStack Table), `listContext.ts`·`useRecordNav.ts`(목록 ↔ 상세 맥락, 이전·다음) |
| `src/ui/` | 화면 상태 5종(`states.tsx` — `StateRegion` 등), 성공 토스트(`toast.tsx` — `useToast`), 메뉴 버튼(`Menu.tsx`) |
| `src/dev/list/` | FE-03c 목록 뷰 예시 — **개발 전용 경로 `/dev/list/…`**(운영 빌드에는 없음). 가짜 응답 계층(`fakeServer.ts`, fetch 대역)·가짜 데이터·예시 목록 정의 |
| `src/auth/` | 로그인·세션(FE-04, `docs/fe-04-auth.md`): `AuthProvider`(`/auth/me` 부트스트랩·로그인·로그아웃·만료 상태), `RequireAuth`(셸 경로 게이트), `LoginPage`(`/login`), `SessionExpiredModal`, `loginForm.tsx`, `me.ts`(`/auth/me` → 화면용 세션), `user.ts`(사용자 형태·권한 판정), `permissionCatalog.ts`(권한 문자열 확정 목록), `UserContext`, `fakeUsers.ts`(**개발 전용** 가짜 사용자 4명 — 운영 번들에 없음) |
| `src/pages/states.tsx` | 자리 표시·없는 경로·권한 없음·렌더링 오류 화면(문구 screen-spec §10, 틀은 FE-03c `StateRegion`) |
| `src/check/CheckPage.tsx` | FE-02 확인 페이지 — **개발 전용 경로 `/dev/check`** (개발 서버·devtools 모드 빌드에만, 운영 빌드에는 없음) |
| `src/styles/crm-base.css` | base 레이어: 브라우저 기본 바깥 여백(margin)만 0 (`docs/fe-03a-shell.md` §3) |
| `eslint-rules/tailwind-guard.js` | `dark:` 변형·임의 색 값·style 색 값 금지(`no-theme-escape`), TS/TSX 문자열의 색 리터럴 금지(`no-color-literal`, FE-FU) 규칙 |
| `scripts/` | 해시 검증, 빌드 CSS 검사(색 값은 pallet 안, `--c-*` 색 정의는 crm-ext.css 출처만), 개발 전용 코드 검사, 고정 색 목록, 비교 하네스, 셸·목록 뷰·레코드 상세·폼·로그인 브라우저 확인(`shell-check`·`list-check`·`detail-check`·`form-check`·`login-check`, 대비 검사 함수 `contrast-in-page.mjs`, 백엔드 없는 확인용 `/auth/me` 대역 `mock-auth.mjs`) |
| `tests/` | Vitest |

## 스타일 규칙 (ADR-004 v0.3·v1.0)

- 색·radius·그림자는 `--p-*`(스킬) 한 곳에만 있다. Tailwind 이름은 그 변수를 가리킨다: `bg-surface`, `text-text-2`, `border-line`, `rounded-card`, `shadow-float`, CRM 글자색 `text-c-text-link` 등. 기본 팔레트(`bg-red-500` 등)는 꺼져 있다.
- Tailwind는 배치(grid·flex·gap·폭·overflow)에만 쓴다. 버튼·입력·칩·표·모달·토스트는 `.p-*` 클래스를 쓴다.
- `dark:` 변형, 임의 색 값(`bg-[#fff]`, `bg-[var(--p-x)]`, `[color:red]` …), `style={{ color: '#…' }}`는 린트 오류다.
- 테마는 `<html data-theme="light|dark">` + `color-scheme` 하나로만 바꾼다.
- Tailwind Preflight는 쓰지 않는다(스킬 예제와 같은 기본값 유지 — 이유는 기록 §3). 대신 `crm-base.css`가 `p`·`h*`·`ul` 등의 바깥 여백(margin)만 0으로 만든다(특이도 0, pallet이 지정한 값이 이김). 목록 기호·안쪽 여백·제목 굵기는 브라우저 기본값 그대로다.
- 레이어: `theme → base(crm-base) → pallet → components(crm-ext) → utilities`.
- 유틸리티가 `.p-*`를 이긴다.

## 설치한 패키지 (정확한 버전 고정, 2026-11-30 설치)

| 패키지 | 버전 | 용도 |
|---|---|---|
| react, react-dom | 19.3.1 | UI |
| vite | 8.4.0 | 빌드·개발 서버 |
| @vitejs/plugin-react | 6.3.0 | React 변환 |
| tailwindcss, @tailwindcss/vite | 4.3.5 | 배치 유틸리티 |
| typescript | 6.0.3 | 타입 검사 — 7.0.2가 최신이나 typescript-eslint 8.74.0의 지원 범위가 `<6.1.0`이라 6.0 최신으로 고정 |
| @types/react / @types/react-dom | 19.3.3 / 19.3.0 | 타입 |
| @types/node | 24.19.4 | 타입(Node 24 계열) |
| eslint / @eslint/js | 10.16.0 / 10.0.1 | 린트 |
| typescript-eslint | 8.74.0 | TS 린트 |
| eslint-plugin-react-hooks | 7.1.1 | Hooks 규칙 |
| globals | 17.14.0 | 린트 전역 |
| vitest | 5.1.2 | 테스트 |
| jsdom | 29.1.1 | 테스트 DOM — 31.x는 Node `^24.15`를 요구해(이 환경 24.12) engines 경고가 나서 29 최신으로 고정 |
| @playwright/test | 1.65.1 | 비교 하네스(`npm run compare`)·화면 점검(`npm run checks`) — 브라우저는 `npx playwright install chromium`. 올리면 `scripts/ci.sh`의 `CRM_CI_PLAYWRIGHT_IMAGE` 기본 태그도 같게 |
| react-router | 8.5.3 | 라우팅 (FE-03a, data mode. `react-router-dom`은 v8에서 없어짐 — `react-router`·`react-router/dom`) |
| @testing-library/react / dom / user-event | 16.3.3 / 10.4.2 / 14.6.13 | 셸 컴포넌트 테스트(jsdom) (FE-03a) |
| @tanstack/react-query | 5.108.4 | 조회 캐시·재시도(GET만)·412 재조회 (FE-03b, 2026-12-01 설치) |
| @tanstack/react-table | 9.3.1 | 데이터 그리드(headless, 서버 정렬 상태) (FE-03c, 2026-12-01 설치. v9 API — 패키지의 `skills/`·`dist/*.d.ts`로 확인) |
| @hey-api/openapi-ts | 0.99.0 | OpenAPI → TypeScript 타입 생성(`@hey-api/typescript` 플러그인만) — `openapi-typescript` 7.13.0은 peer `typescript ^5.x`라 TS 6과 충돌 (FE-03b) |

설치하지 않은 것: 요청 가로채기 도구(MSW 등 — 테스트와 개발 예시는 fetch 대역, `docs/fe-03b-api-client.md` §6·`docs/fe-03c-list-view.md`). Docker Compose의 프론트 서비스는 범위 밖.
