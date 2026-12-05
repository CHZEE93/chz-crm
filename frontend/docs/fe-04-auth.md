# FE-04 로그인·세션·권한 기반 메뉴 기록

- 작성 2026-12-02 · Frontend (FE-04) · 기준: develop 최신(FE-03e 병합 `41ce63b`, F-05 RBAC 포함) — FE-03e는 이미 develop에 있어 `task/FE-03e-forms-modals`를 따로 병합하지 않았다(코디네이터 지시)
- 기준 문서: `docs/architecture/api-conventions.md` §3.2·§6.1·§9 · `backend/openapi/openapi.json`(`MeOut`·`PermissionOut.accessLevel`·`LoginIn`) · `docs/architecture/owner-decisions.md`(세션·잠금) · `docs/ux/screen-spec-draft.md` §10 · `docs/ux/ui-sitemap.md` §2.3 · FE-03a 후속 조건(운영 경로 초기 사용자는 `/auth/me`, 가짜 사용자는 개발 전용, 운영 번들 검사)
- 확인 결과: [`login-check/summary.md`](login-check/summary.md) · [`login-check/contrast.md`](login-check/contrast.md), 스크린샷 `screenshots/login-*.png`
- 백엔드·OpenAPI·`docs/`는 고치지 않았다. 변경은 `frontend/`와 `scripts/ci.sh`의 실서버 대조(live) 단계(§7).

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 세션 상태 | `src/auth/AuthProvider.tsx` | 시작 시 `GET /auth/me` 부트스트랩(`loading`·`authenticated`·`unauthenticated`·`error`), `login`·`logout`·`retry`, 만료 상태(`expired`). TanStack Query 클라이언트를 알고 있어 로그아웃·다른 사용자 로그인에서 캐시를 비운다 |
| 게이트 | `src/auth/RequireAuth.tsx` | 셸 경로 전체를 감싼다. 로딩·오류(`다시 시도`)·미인증(→ `/login`, 원래 경로를 `state.from`으로)·인증됨(`UserProvider`에 사용자·기업 설정·단계 목록 공급 + 세션 만료 모달) |
| 로그인 화면 | `src/auth/LoginPage.tsx` · `loginForm.tsx` | `/login`(셸 밖). 이메일·비밀번호는 FE-03e `TextField`·`useAppForm`, 실패·잠금·429 안내, 로그인 뒤 원래 경로로 복귀 |
| 세션 만료 모달 | `src/auth/SessionExpiredModal.tsx` | 401 → 현재 화면 위 로그인 모달(`ui/Layer` 위). 화면·입력·초점 유지 |
| `/auth/me` → 화면용 | `src/auth/me.ts` | `sessionFromMe`(권한 행 → 메뉴 권한·`grants`, 설정·단계 정렬), `fetchMe`·`postLogin`·`postLogout`(CSRF 토큰 설정·해제) |
| 권한 | `src/auth/user.ts` · `permissionCatalog.ts` | `CurrentUser`에 `grants`(범위·`accessLevel`)·`email` 추가, `accessLevelOf`, 권한 문자열 확정 목록(api §3.2 사본) |
| 컨텍스트 | `src/auth/UserContext.tsx` | `useCompanySettings()`·`useStages()` 추가(`baseCurrency`·`currencyMinorUnit`·`timezone`·`locale`, 단계 목록) |
| 로그아웃 | `src/shell/Nav.tsx` · `AvatarMenu.tsx` | 두 자리 연결. 서버 세션 종료 → CSRF·캐시·사용자 상태 정리 → `/login` |
| 가짜 사용자 | `src/auth/fakeUsers.ts` · `devOffline.ts` | **개발 전용**. 운영 번들에 없음(§5). 백엔드 없이 예시를 열려면 `VITE_CRM_FAKE_AUTH=1 npm run dev` |
| 개발 서버 프록시 | `vite.config.ts` | `/api` → `CRM_DEV_API`(기본 `http://127.0.0.1:8000`), `changeOrigin` 끔, `vite preview`는 프록시 비움 |
| 오류 | `src/api/problem.ts` | 429 `rateLimited`에 `retryAfterSeconds`(`Retry-After` 초) 추가 |
| 확인 도구 | `scripts/login-check.mjs`(`npm run login-check`)·`mock-auth.mjs` | 로그인·세션 만료 브라우저 확인. 기존 확인 스크립트(shell·list·detail·form·compare)는 `/auth/me` 대역(`mockAuth`)을 쓰도록 바꿨다 |
| 테스트 | `tests/auth.test.tsx`(42) · `permissions.test.ts`(7) · `dev-only-check.test.ts`(8) · `live-backend.test.ts`(+5, 실서버) | §6 |

기존 코드 변경: `forms/fields.tsx`의 `TextField`에 선택 속성 `type`(`text|password|email`)·`autoComplete` 추가(기본값 그대로), `app/routes.tsx`에 `RequireAuth`·`LoginPage` 연결과 `buildRoutes` 옵션 `{ auth }`, `main.tsx`에서 고정 가짜 사용자 제거, 연동 운영자 가짜 사용자에 `catalog.read` 추가·운영 관리자에 `account.create` 추가(문서 권한표와 맞춤).

## 2. 흐름

```
앱 시작 ─ AuthProvider: GET /auth/me ─┬─ 200 → authenticated (session: 사용자·기업·권한·설정·단계, CSRF 토큰 → api 클라이언트)
                                     ├─ 401 → unauthenticated → RequireAuth가 /login 으로 (state.from = 원래 경로)
                                     └─ 그 밖(5xx·네트워크) → error: "서버에 연결하지 못했습니다" + 다시 시도

/login ─ POST /auth/login ─┬─ 200 → authenticated → state.from(같은 출처 `/…`만, 아니면 `/`) 으로 replace 이동
                           ├─ 401 → "이메일 또는 비밀번호가 올바르지 않습니다." (이유 구분 없음), 비밀번호 칸 비움·이메일 유지
                           ├─ 429 잠금 → 잠금 문구 + 서버가 준 남은 시간(1초마다 줄어듦)
                           ├─ 429 IP 제한 → "요청이 많습니다. 잠시 후 다시 시도하세요." + 남은 시간
                           └─ 네트워크 → 입력 유지 + 다시 시도(같은 입력)

인증된 화면에서 401(api 클라이언트 신호) ─ expired=true → 로그인 모달 ─ 로그인 성공 → 모달 닫힘, 화면·입력·초점 그대로, CSRF 토큰 갱신
                                                           └─ `로그인 화면으로` → /login (state.from = 지금 경로)
로그아웃 ─ POST /auth/logout(CSRF) → CSRF 토큰·Query 캐시·사용자 상태 정리 → /login (되돌아갈 경로 없음)
```

- **권한 → 메뉴**: `me.ts`가 `/auth/me`의 권한 행에서 `accessLevel === 'FULL'`인 권한 문자열만 `CurrentUser.permissions`로 만든다. 메뉴(`visibleMenu`)·경로 가드(`ScreenPage`)는 이 목록만 본다. 요약(`SUMMARY`)만 가진 권한(연동 운영자의 고객·담당자 조회)은 목록 메뉴·화면을 열지 않는다(ui-sitemap §2.3 "고객 —"). 영업 담당자의 `account.read`("O + S")는 OWN·FULL 행이 있어 열린다. 전체 행은 `CurrentUser.grants`·`accessLevelOf()`로 읽는다(PHASE 3 화면이 요약 전용 표시를 가를 때 쓴다).
- **상품 메뉴**는 `catalog.read`(모든 역할) 기준 — 연동 운영자에게도 읽기 전용으로 보인다(PM 결정, api §3.2).
- 최종 판단은 서버다: 권한 없는 화면은 `이 화면을 볼 권한이 없습니다.`, 서버 403/404는 기존 `ScreenErrorBoundary`가 그대로 처리한다(변경 없음).
- **세션 만료 신호**는 FE-03b `onSessionExpired`(api 클라이언트가 401마다 낸다)를 `AuthProvider`가 구독한다. 인증된 상태에서만 모달을 띄운다 — 부트스트랩(`/auth/me`)·로그인 화면의 401은 해당 화면이 처리한다. `SESSION_EXPIRED`와 `UNAUTHENTICATED`는 같은 모달(문서에 구분이 없다).
- **원 요청은 자동 재전송하지 않는다**(변경 요청 자동 재시도 금지). 모달 문구가 그렇게 안내한다. 화면 loader가 401을 던진 경우는 기존 `SessionExpiredState`가 본문에 남고 모달이 위에 뜬다 — 로그인 뒤 그 화면은 `새로고침`·다시 열기로 다시 불러온다(조회도 자동 재요청하지 않는다).

## 3. 결정한 것

문서에 답이 있는 것은 따랐고, 없는 것을 아래처럼 정했다. 보안과 닿는 항목(S)은 **더 엄격한 쪽**으로 정했고 바꾸기 쉽다 — Architect·PM 확인 요청(§8).

| # | 결정 | 근거·이유 |
|---|---|---|
| 1 (S) | **다른 사용자로 다시 로그인하면** 모달/로그인 화면에서 이전 사용자의 Query 캐시를 비우고 홈(`/`)으로 보낸다(화면·입력을 잇지 않는다). 같은 사용자면 그대로 잇는다 | 문서는 "입력 유지"만 말한다. 다른 사람의 입력·데이터가 새 사용자의 화면에 남는 것을 막는다 |
| 2 (S) | **로그아웃 요청이 실패해도**(이미 만료·네트워크·403) 이 브라우저의 상태(CSRF·캐시·사용자)는 정리하고 `/login`으로 간다. 서버 세션은 유휴 30분·절대 12시간에 끝난다 | 사용자가 "로그아웃했다"고 믿는 화면을 남기지 않는다. 서버 쪽 종료를 보장하려면 재시도 UI가 필요한데 문서에 없다 |
| 3 (S) | **직접 로그아웃한 뒤 로그인하면** 이전 화면이 아니라 홈으로 간다(`state.from` 없음). 세션 만료·미인증 진입은 원래 경로로 | 다음에 로그인하는 사람이 다른 사람일 수 있다 |
| 4 | 로그인 모달은 `Esc`·딤 클릭으로 닫히지 않고 `✕`도 없다. 나가는 길은 `로그인 화면으로`(현재 경로를 `state.from`으로) | 닫아도 다음 요청이 다시 401이라 의미가 없다. 입력 유지가 목적이면 모달 뒤 화면이 그대로 있어야 한다 |
| 5 | 로그인 뒤 돌아갈 경로는 `/`로 시작하는 앱 안 경로만(`//`·`/\`·`/login…`·절대 URL은 `/`) | 열린 리다이렉트 방지(`state`는 앱이 넣지만 방어) |
| 6 | 로그인 실패 시 비밀번호 칸을 비운다(이메일 유지). 응답을 받지 못한 실패(`canResend`)는 같은 입력으로 `다시 시도`할 수 있게 둔다 | 비밀번호를 화면 상태에 오래 두지 않는다 |
| 7 | 로그인 요청은 `useAppForm`의 `Submission`으로 감싸되 **멱등 키·If-Match를 보내지 않는다**(평범한 POST, `api.post`) | 백엔드가 받지 않는 요청에 키를 보내면 400. 폼의 필수·중복 제출·오류 표시 규칙은 그대로 쓴다 |
| 8 | 429 남은 시간은 `Retry-After`(초 정수) 그대로 보여 주고 클라이언트에서 1초마다 줄인다. 헤더가 없거나 HTTP 날짜 형식이면 시간 표시 없이 문구만 | 문구에 수치(20회·1분)를 넣지 않는다(screen-spec §10) |
| 9 | 로그인 화면은 `.p-app c-login-app`을 루트에 단다: `.p-app` 범위의 대비 보정(오류 글자색·링크색·입력 오류 테두리)을 그대로 받고, `c-login-app`이 내비+본문 그리드·`100vh`만 푼다 | 보정 규칙을 복제하지 않는다. 확인: `login-check` 대비 전수 미달 0 |
| 10 | 비밀번호는 입력 칸·요청 본문에만 둔다: `ApiError.request`는 메서드·URL뿐, 로그·오류 보고·테스트 출력에 없음(테스트는 임의 문자열을 쓰고 화면에 남지 않는지 확인) | AGENTS.md·명세 |
| 11 | 테마 선택(`시스템 | 라이트 | 다크`)과 저장은 두지 않았다(FE-05). 첫 그리기 테마는 `public/theme-init.js`가 정한다 | 범위 밖 |

## 4. 문서와 구현의 차이 (구현을 사실로 보고 따랐다)

| # | 문서 | 구현(OpenAPI·백엔드) | 처리 |
|---|---|---|---|
| 1 | api §9: `/auth/me` 권한은 "(행위·범위)" | `PermissionOut`에 `accessLevel`(FULL·SUMMARY)이 더해짐(F-05), `roles`도 있음 | 구현대로. 문서 보강 필요(Architect) |
| 2 | screen-spec §10: 계정 잠금과 IP 과다 시도를 다른 문구로 | (해소 — P3-0b) 429를 코드로 구분: 계정 잠금 `ACCOUNT_LOCKED`, IP 과다 `RATE_LIMITED`. 둘 다 `Retry-After` | 코드로 분기한다. `LOCK_DETAIL_MARK`(`detail` 문구 판별)는 제거. 알 수 없는 429 코드는 IP 문구 |
| 3 | api §3.2: 연동 운영자 `account.read`·`contact.read` = S(요약) / ui-sitemap §2.3: 연동 운영자 고객 메뉴 "—" | `/auth/me`는 SUMMARY 행으로 내려줌 | FULL만 메뉴·화면 권한 → 고객 메뉴 숨김(sitemap과 일치) |
| 4 | api §9: 로그인 출처 확인 언급 없음 | 로그인 POST는 `Origin`(없으면 `Referer`)이 허용 출처(`CRM_AUTH_ALLOWED_ORIGINS`, 비면 요청 자신의 출처)와 다르면 403 `CSRF_FAILED`(백엔드 주석: "근거 없음 — 보수적으로 거부") | 개발 프록시는 `changeOrigin`을 끈다. 문서 보강 필요 |
| 5 | api §9: "세션 쿠키(HttpOnly, Secure, SameSite=Lax)" | 그대로 — 단 Secure라 개발에서는 `http://localhost`로만 쿠키가 남는다 | README에 적음 |
| 6 | api §9: 단계 목록·설정 요약 | `currencyMinorUnit`은 `null` 가능 | 타입 `number | null`로 받음. 값 정규화는 쓰는 화면(PHASE 3) |
| 7 | 문서 시드 계정 없음 | 고정 시드 계정은 **없다**. `python -m chz_crm.provisioning admin`이 환경 변수로 받은 이메일·비밀번호(12자 이상)로 기업·기준 정보·역할 4종과 ADMIN 하나를 만든다(개발 사용자는 `provisioning dev-users`) | README에 절차. "계정 미확인"이 아니라 "고정 계정 없음"(저장소에 비밀번호를 두지 않는 방침) |
| 8 | — | 영업 담당자·관리자·연동 운영자로 로그인해 볼 시드 사용자가 없다(사용자 관리 화면은 PHASE 3) | 역할별 메뉴는 문서 권한표로 만든 `/auth/me` 응답으로 시험(`tests/auth.test.tsx`). 실서버로는 ADMIN만 확인 |

## 5. 가짜 사용자 개발 전용화

- 가짜 사용자 데이터(`fakeUsers.ts`)와 전환 장치(`AvatarMenu`의 `DevUserSwitch` — 실제 세션 아래에서는 렌더도 `setUser`도 없다: `RequireAuth`가 `UserProvider allowSwitch`를 오프라인 개발 세션(`AuthSession.offline`)일 때만 켠다. 판별은 "개발 빌드인가"가 아니라 "실제 세션인가"다. 실제 세션에서는 개발 빌드에 `다른 역할로 보려면 로그아웃 후 해당 계정으로 로그인하세요.` 안내만 보인다)·오프라인 세션(`devOffline.ts`)·`window.__chzDevApi`는 모두 `import.meta.env.DEV || MODE === 'devtools'` 조건식(+ 오프라인은 `VITE_CRM_FAKE_AUTH=1`) 뒤에만 있다. 운영 빌드에서 상수로 접혀 번들에서 빠진다.
- 운영 사용자 경로: `main.tsx`는 가짜 사용자를 가져오지 않는다 — `AuthProvider`(`/auth/me`)만.
- **빌드 검사**(`scripts/check-dev-only.mjs`, `npm run build` 마지막 단계): dist에 가짜 사용자 식별자(`fake-sales-rep`·`fake-admin` …)·이름(`지은솔` …)·`데모 기업(가상)`·`개발용 · 가짜 사용자`·`data-dev-only`·`__chzDevApi`·`오프라인 개발 세션`이 없는지, 그리고 실제 세션 경로(`/auth/me`·`/auth/login`·`/auth/logout`)가 **있는지** 본다(가짜 사용자만 지운 빈 앱 방지).
- **검사가 잡는지 확인한 것**: (a) `tests/dev-only-check.test.ts` — 위반 번들을 만들어 종료 코드 1·해당 문자열 출력(마커 6종 + 세션 경로 누락), (b) 실제로 `AvatarMenu.tsx`의 `SHOW_DEV_TOOLS`를 `true`로 고정하고 운영 빌드해 검사를 돌리니 `data-dev-only`·`개발용 · 가짜 사용자`·`fake-*`·이름 12건이 걸려 종료 코드 1 → 되돌림.

## 6. 확인한 것 (실제로 실행한 것만)

| 확인 | 결과 |
|---|---|
| Vitest `tests/auth.test.tsx` 42개 | 통과. 부트스트랩(인증됨·로딩·미인증·500·네트워크), 역할 4종 메뉴(문서 권한표 → `/auth/me` 응답), 상품 메뉴(연동 운영자 포함), 로그인 성공·실패(401)·잠금(429)·IP(429)·카운트다운·네트워크 재시도, 세션 만료 모달(입력 유지·초점·원 요청 미재전송·CSRF 갱신·Esc 불가·다른 사용자·부트스트랩 401 무시), 로그아웃(두 자리·캐시 정리·CSRF·실패해도 정리·이전 화면 비복귀) |
| Vitest `tests/permissions.test.ts` 7개 | 통과. 확정 목록 = 문서 §3.2 표, `PERM` ⊂ 목록, 가짜 사용자 = 문서 역할 열. **`catalogRead`를 `catalog.view`로 바꿔 보니 2개가 실패**(되돌림) |
| Vitest `tests/dev-only-check.test.ts` 8개 | 통과(§5) |
| 전체 `npm test` | 450 통과 · 8 건너뜀(실서버 대조 — `CRM_LIVE_API` 없을 때) |
| `npm run build`·`lint`·`typecheck`·`check:api` | 통과 |
| `npm run compare`·`shell-check`·`list-check`·`detail-check`·`form-check`·`login-check` | 통과(콘솔 오류·경고 0, 대비 예외 아닌 미달 0, 목업 대조 다름 0). 기존 스크립트는 `/auth/me` 대역을 쓰도록 고쳐 돌렸다(결과 문서·스크린샷은 FE-04 변경 없는 것이라 되돌려 커밋하지 않았다) |
| 실서버 대조(`ci.sh live`) | **통과 8/8**(기존 3 + 신규 5): 세션 없는 `/auth/me` 401, 틀린 비밀번호 401(같은 문구)·쿠키 없음, 로그인 → `/auth/me`(사용자·기업·권한 `accessLevel`·설정·단계·CSRF, 권한 문자열 ⊂ 확정 목록, `sessionFromMe` → ADMIN 메뉴 9개), 로그아웃(CSRF 없음 403 `CSRF_FAILED`·세션 유지 → CSRF와 함께 204 → 401), 다른 `Origin`의 로그인 403 |
| 실제 브라우저 + 개발 프록시 + 실제 백엔드(수동) | 시드 ADMIN으로 `http://localhost:5199`: 미인증 `/accounts` → `/login` → 틀린 비밀번호 안내 → 로그인 → `/accounts`, 쿠키 `crm_session`(HttpOnly·Secure·Lax), 새로고침 유지, 로그아웃 → `/login`·`/auth/me` 401·`/accounts` → `/login`, 콘솔 오류 없음. 세션 만료: 서버에서 세션을 끝낸 뒤 앱 클라이언트 요청 → 401 → 모달(이메일 채움) → 키보드 재로그인 → `/dev/forms` 입력 유지, 새 CSRF 토큰으로 `logout` 204 |
| 브라우저(Playwright) `login-check` | 로그인 화면·실패 3종·세션 만료 모달 × 라이트·다크 × 1440·390: 콘솔 오류 0, 가로 스크롤 없음, 대비 424개 텍스트 미달(예외 제외) 0, 키보드만으로 로그인(첫 초점 이메일 → Tab → 비밀번호 → Enter → 원래 경로), 모달 키보드 재로그인 → 입력·초점 복귀·원 요청 1회 |

실행하지 않은 것: 계정 잠금 20회 도달(백엔드 pytest 소관 — 프론트 대조로는 IP 제한 분당 20회가 먼저 걸린다), 영업 담당자·관리자·연동 운영자 **실서버** 로그인(시드 없음), 유휴 30분·12시간 실제 만료 대기, 다중 탭 동시 로그아웃·만료.

## 7. ci.sh 변경 (프론트 단계 + live 단계)

- `LIVE_MIN_PASSED` 3 → 8.
- live 4단계 `docker run`에 시드 관리자 이메일(`ci-admin@example.invalid`)과 비밀번호를 환경 변수로 전달(`CRM_LIVE_ADMIN_EMAIL`·`CRM_LIVE_ADMIN_PASSWORD` — 비밀번호는 `-e NAME`만 쓰고 값은 실행 환경 변수로 넘겨 프로세스 인자에 싣지 않는다). 변수가 없으면 신규 5개가 건너뜀으로 잡혀 실패한다.
- 프론트 단계 목록(`lint typecheck test check:api build`)은 그대로 — 새 테스트는 `test`, 빌드 검사는 `build`에 들어간다. `login-check`·`form-check` 등 브라우저 확인은 CI 단계가 아니라 수동 `npm run`이다(기존과 같음).

## 8. 설계 이탈·확인 요청

- **설계 이탈: 없음.** 문서와 다른 결정은 §3의 문서에 없던 항목뿐이고 §4는 구현이 문서보다 앞선 차이다.
- **확인 요청(보안 S 항목 §3 #1~#3)**: 다른 사용자 재로그인 시 캐시 폐기·홈 이동, 로그아웃 실패 시에도 로컬 정리, 직접 로그아웃 뒤 홈 이동 — 문서에 답이 없어 엄격한 쪽으로 정했다. 다르게 하려면 `AuthProvider.login`·`logout`·`RequireAuth`의 한 줄씩.
- **백엔드에 요청**: 계정 잠금 429와 IP 제한 429를 가르는 코드(§4 #2).

## 9. FE-05에 넘길 것

1. **로그인 화면 테마 선택**: `LoginPage`의 카드 위나 아래에 `ThemeChoice`(AvatarMenu에서 export 됨)를 둘 자리. 로그인 화면은 `.p-app c-login-app` 루트라 같은 CSS 보정을 받는다 — 세그먼트 대비(`.p-app .p-seg button`)도 그대로 적용된다. 저장(localStorage)과 로그인 화면 첫 그리기는 `public/theme-init.js`·`theme.ts`.
2. 로그인 화면·세션 만료 모달의 색은 모두 `var(--p-*)`·`--c-*`(새 `--c-*` 없음). 다크 보충에 걸리는 것 없음 — 확인: `login-check/contrast.md`.
3. 개인 환경설정(`/settings`)의 테마 선택은 여전히 자리 표시다.
4. 대비 검사 스크립트를 CI에 넣을 때 `login-check`의 `contrastInPage` 사용 방식을 같이 쓰면 된다(모의 응답은 `scripts/mock-auth.mjs`).

## 10. PHASE 3 화면이 쓰는 법

- 사용자·권한: `useCurrentUser()`(`permissions`는 FULL, `grants`는 전체), `accessLevelOf(user, 'account.read')`로 요약 전용 판단. 기업 설정·단계: `useCompanySettings()`·`useStages()`.
- 새 메뉴·경로는 `screens.ts`의 `perm`에 `PERM`의 문자열만 쓴다. `PERM`에 없는 권한은 `PERM`에 추가하되 `permissionCatalog.ts`(문서 §3.2)에 있는 문자열이어야 한다 — 아니면 `tests/permissions.test.ts`가 실패한다.
- 변경 요청의 401은 모달이 처리한다. 화면은 실패한 요청을 사용자가 다시 실행하게 두면 된다(자동 재시도 금지).
- 테스트에서 셸을 직접 띄우려면 `buildRoutes([], undefined, { auth: false })` + `UserProvider`(이 하네스는 로그아웃 버튼이 비활성이다).
