# ADR-004: 프론트엔드 스택 — React + TypeScript + Vite + TanStack Query/Table + React Router

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 · 오너 결정 D-3 · **Frontend 검토 필요**
- v1.0.9 · 2026-12-05 · P3-0a 상세 패널 API·대비 예외 — 결정 (6)의 대비 예외 목록을 `frontend/docs/contrast-exceptions.md` 9건과 일치시킴, 입력 포커스 테두리는 예외 아님 명시, 결정 (8) 직접 색 값 허용 위치 규칙 신설. 근거: P3-0a.
- v1.0.1 · 2026-11-30 · FE-02 빌드 확인 반영
- [미확인] 라이브러리 기능·버전은 기억 기반. (React·TypeScript·Vite·Tailwind 고정 버전은 FE-02에서 확인됨 — v1.0.1 절. TanStack Query·Table·React Router는 아직 [미확인])

## 맥락
- [사실] master-prompt §7 후보: React, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router. §4: 모든 UI는 Web_Design_Pallet 스킬 기준(`assets/pallet.css`, `references/tokens.md` 등). Architect는 스킬 내용을 읽지 않았다.
- 화면 성격: 고밀도 업무 그리드, 목록+상세 맥락 유지, Kanban, 폼 검증, 데스크톱 중심. SEO·SSR 불필요(로그인 후 내부 앱).

## 결정
- **SPA**: React + TypeScript + Vite. SSR 프레임워크 불필요.
- 서버 상태: **TanStack Query** (캐시·재조회·412 후 재조회 흐름에 적합). 전역 클라이언트 상태는 최소화.
- 그리드: **TanStack Table**(headless) — 디자인 스킬 스타일을 그대로 입힐 수 있음. 상용 그리드 라이브러리는 디자인 규칙 충돌·라이선스 문제로 지양.
- 라우팅: React Router.
- API 타입: OpenAPI → TS 타입 생성. 금액은 문자열로 받고 표시·입력에 Decimal 라이브러리 사용, **합계 계산은 서버 `calculate` 결과 사용**.
- **스타일링(Tailwind 여부)은 Frontend가 디자인 스킬을 읽은 뒤 결정**. 판단 기준: 스킬 토큰의 단일 원천 유지(토큰을 CSS 변수로 두고 Tailwind는 그 변수를 참조하는 방식이면 이중 관리 회피 가능 [제안]).

## 대안
- Next.js: SSR·라우팅 내장이나 내부 업무 앱엔 불필요한 서버 계층 추가.
- Vue/Angular: 후보 밖, 근거 없음.

## 결과
- (+) 후보 스택과 일치, 생태계·학습 자료 풍부.
- (−) 상태·폼·그리드 조합을 직접 구성 → Frontend가 공통 컴포넌트 우선 작성.

## v0.3 변경 — 스타일링 결정 (Frontend 검토 §6 반영)
- **`pallet.css` 원본 기반 + Tailwind는 배치 유틸리티로만.** `pallet.css`는 수정 없이 들여오고 원본 커밋 SHA를 기록한다(Frontend 기록: `dfa09e8`). 색·간격·radius·그림자는 `--p-*` 변수 한 곳에만 정의.
- Tailwind 테마에 색 값(hex)을 쓰지 않는다. 색·radius 이름은 `var(--p-*)`를 가리키고 **기본 팔레트는 끈다**. 임의 색 값은 린트로 막는다.
- Tailwind 사용 범위: grid·flex·gap·폭·overflow 같은 배치. 버튼·입력·칩·표·모달·토스트는 `.p-*` 클래스를 감싼 React 컴포넌트로만.
- 스킬에 없는 컴포넌트(Kanban, 페이지네이션, 날짜 선택)는 `c-` 접두사 CSS로 두고 `--p-*`만 참조.
- 캐스케이드: `pallet.css`를 유틸리티보다 앞선 레이어에 둔다.
- **검증 조건**: PHASE 2 Foundation 첫 작업으로 버튼·입력·표·모달을 스킬 예제(`index.html`)와 나란히 비교한다. 레이어 순서·Tailwind 기본 리셋 충돌 해소 비용이 크면 **Tailwind 없이 `pallet.css` + CSS Modules**로 물러난다. 어느 쪽이든 토큰 이중 관리는 생기지 않는다. [사실: FE-02에서 확인됨 — Tailwind 공존 성공, CSS Modules 후퇴 불필요. v1.0.1 절 참조]
- 보드는 단계별 목록 API 호출로 구성, 금액 계산은 서버 `calculate` 결과만 표시(화면 쪽 십진 연산 미리보기 철회).

## v1.0 변경 — 다크 모드 MVP 포함 (오너 결정 U-3, 권장안과 다름)

[사실] `pallet.css`의 토큰은 전부 `:root`의 `--p-*` CSS 변수이고, 다크 테마는 `:root[data-theme="dark"]`로 전환한다. 스킬 README는 다크 토큰을 "원본 영상에서 관찰한 색이 아닌 구현 제안"으로 표기한다. (출처: Frontend [`design-system-mapping.md`](../../ux/design-system-mapping.md) §1·§9 — Architect는 스킬 파일을 직접 읽지 않았다.)

**테마 구조 [결정, Frontend 확인 완료 — design-system-mapping.md §10.4, 2026-11-30]**
1. **전환 수단은 `<html data-theme="light|dark">` 하나.** 스킬 원본의 선택자를 그대로 쓴다. React는 이 속성만 바꾸고, 색은 CSS 변수가 바꾼다. 컴포넌트·Tailwind 클래스에 테마 분기(`dark:` 변형 등)를 쓰지 않는다.
2. **모든 색은 `var(--p-*)` 경유.** Tailwind 테마의 색 이름은 변수를 가리키므로 테마 전환 시 자동으로 따라간다. Tailwind의 `dark:` 변형은 린트로 금지한다(두 번째 전환 경로가 생기므로).
3. **확장 CSS(`crm-ext.css`, `c-` 접두사)도 `--p-*`만 참조.** 스킬에 없는 색이 필요하면 `--c-*` 변수를 라이트·다크 두 벌로 `crm-ext.css`에 정의한다(스킬 원본 파일은 수정하지 않음).
4. **선택지·기본값·저장**: 선택지는 `시스템 설정 따름 | 라이트 | 다크` 3가지(한 번 고른 뒤 OS 설정으로 되돌아갈 수 있어야 함). 기본은 "시스템 설정 따름"(`prefers-color-scheme`, 변경 감지). `data-theme`와 함께 **`color-scheme` 속성도 바꿔** 브라우저 기본 컨트롤·스크롤바가 따라오게 한다(스킬 `theme.js`와 같은 방식 — Frontend 확인). 인쇄용 보기(P1)는 항상 라이트. 사용자가 고르면 브라우저 저장소(localStorage)에 둔다. 서버 저장 API는 만들지 않는다(U-7 화면 설정 MVP 제외와 같은 원칙). 페이지 첫 그리기 전에 속성을 정하는 짧은 스크립트로 깜빡임을 막는다. **인라인 대신 별도 정적 파일을 `<head>`에서 먼저 불러온다**(Frontend 기본안) — 인라인 스크립트 CSP 예외를 만들지 않기 위해서다. CSP는 `script-src 'self'`로 이 파일을 허용하는 형태로 정한다(CSP 세부는 F-01·FE-02에서).
5. **차트 팔레트**: 대시보드 차트도 CSS 변수에서 색을 읽는다. **CSS 변수 값을 읽어 색을 정할 수 있는지를 차트 라이브러리 선정 기준에 넣는다**. 차트 라이브러리에 hex를 넣지 않고, 테마 전환 시 다시 그린다.
6. **대비 (U-2와 결합) — v1.0 정정, Frontend 계산 근거**: 본문 텍스트 WCAG AA 4.5:1을 두 테마 모두 검사한다. Frontend의 토큰 조합 계산(스크립트 계산, 브라우저 측정 아님 [미확인])으로는 **다크는 글자 조합 전부 통과(최저 4.86, Primary 버튼 8.2)이고, 미달은 라이트(스킬 원본 측정값) 쪽**이다: Primary 버튼 2.74/3.98, 링크 4.01, 오류 글자 3.91, 아웃라인 버튼·선택 행 글자 3.98, 정보 칩 4.15, 대기 글자 2.15, 성공 칩 2.81, placeholder 2.42, 보조 글자색은 보조 표면 4.46·트랙 4.28(흰 표면 4.83은 통과). 처음 적은 "다크 토큰 재정의" 규칙은 철회하고 다음으로 바꾼다.
   - Primary 버튼 색 예외는 **라이트에만** 기록한다(다크는 예외 불필요).
   - 스킬의 `--p-*` 값은 **어느 테마에서도 재정의하지 않는다**(원본 대조 유지).
   - 본문·라벨은 **사용 규칙**으로 해결: 보조 글자색은 흰 표면·박스 위에서만, 보조 표면·트랙 위에서는 본문 글자색.
   - 색 글자를 바꿔야 하면 `--c-*` 변수를 새로 두고 통과하는 기존 토큰을 가리킨다(예: `--c-text-link` → `--p-focus` 5.19).
   - **라이트 색 글자 (오너 결정 2026-11-30)**: 읽어야 하는 글자 — 오류 안내, 링크, 선택 행 이름, 아웃라인 버튼 글자 — 는 4.5:1을 통과하는 기존 스킬 토큰을 가리키는 `--c-*` 변수로 **글자색만** 바꾼다(배경·테두리는 원본 유지). 상태 글자·상태 칩·placeholder는 스킬 원본을 유지하고 예외 목록에 기록한다. Primary 버튼은 기존 승인 예외. 예외 목록은 FE-05가 관리하고 대비 검사 스크립트가 목록 밖 미달을 실패로 처리한다.
   - **승인된 대비 예외 9건 (v1.0.9, P3-0a)** — 원본은 [`frontend/docs/contrast-exceptions.md`](../../../frontend/docs/contrast-exceptions.md)(= `frontend/scripts/contrast-exceptions.json`)이고 이 목록과 같아야 한다. 모두 **비텍스트이거나 승인된 상태 표시**이고 값은 **스킬 원본 색**이다(`--p-*` 재정의 없음). 수치는 토큰 조합 계산(라이트 / 다크, `—` = 통과).

     | 키 | 대상 | 테마 | 근거 | 측정값 |
     |---|---|---|---|---|
     | `primary-button` | Primary 버튼 글자(`.p-btn.primary`·`.strong`) | 라이트 | 오너 결정 2026-11-30 | 2.74 · 3.98 / — |
     | `status-text` | 상태 글자(대기·성공·보라·초록·주황·빨강) | 라이트 | 오너 결정 2026-11-30 | 대기 2.15 · 초록 3.33 · 보라 4.38 · 주황 2.92 · 빨강 3.91 / — |
     | `status-chip` | 상태 칩(정보·성공·지연) | 라이트 | 오너 결정 2026-11-30 | 정보 4.15 · 성공 2.81 · 지연 3.25 / — |
     | `placeholder` | 입력 placeholder(`--p-text-3`) | 라이트 | 오너 결정 2026-11-30 | 2.42 / — |
     | `disabled-control` | 비활성 컨트롤 글자(WCAG 1.4.3 대비 요구 제외 대상) | 라이트 | Frontend 결정(design-system-mapping §11.2) | 2.14 · 2.42 / — |
     | `decorative-icon` | 장식 아이콘(밑줄 입력 돋보기 `--c-search-icon`) — 비텍스트 3:1 | 라이트 | Frontend 결정(design-system-mapping §10.2) | 2.42 / — |
     | `input-border` | 입력·컨트롤 테두리 `--p-line`(1px 옅은 선) — 비텍스트 3:1 | 라이트·다크 | Frontend 결정(design-system-mapping §11.2) | 1.23 / 1.79 |
     | `chart-light` | 차트 팔레트 시안·코랄·그린·노랑·보조 선 — 비텍스트 3:1 | 라이트 | Frontend 결정(design-system-mapping §10.2) | 시안 1.78 · 코랄 2.55 · 그린 2.40 · 노랑 1.67 · 보조 선 2.14 / — |
     | `resource-light` | 리소스 색 페어 글자·테두리(blue·red·green·violet·amber) | 라이트 | Frontend 결정(스킬 리소스 색 원본) | blue 3.64 · red 3.17 · green 3.29/2.98 · violet 4.34/3.75 · amber 3.13/2.86 / — |

   - **입력 포커스 테두리는 예외가 아니다** (v1.0.9, P3-0a — FE-05 Architect 결정): 라이트 포커스 테두리는 `--c-focus-ring`(→ `--p-focus`, 5.19)으로 3:1 이상이고, 다크는 `--p-primary`(8.09)를 유지한다. 위 `input-border` 예외는 **포커스가 아닌 평상시 1px 테두리**에만 해당한다 — 입력 칸의 식별은 배경·높이·라벨과 포커스 테두리로 하고, 포커스 표시를 `--p-line` 수준으로 낮추면 예외가 아니라 결함이다.
   - 예외를 늘리려면 근거를 적고 Architect 검수를 받으며, `contrast-exceptions.md`·JSON과 이 표를 함께 고친다.
7. **백엔드 영향 없음.** API·데이터 모델 변경 없음. `/auth/me`에 테마 값을 넣지 않는다.
8. **직접 색 값의 허용 위치 (v1.0.9, P3-0a)**: 직접 색 값(hex·`rgb()`·`hsl()`·`oklch()` 등)은 **`crm-ext.css`의 `--c-*` 정의 줄에서만** 허용한다(스킬 토큰에 없는 차트 팔레트·리소스 색·알파 값 — `fe-05-theme.md` §4). 그 밖의 CSS(`app.css`·`crm-base.css` 등)·컴포넌트(TS/TSX, `style` 속성, 차트 옵션 포함)·Tailwind는 `var(--p-*)`·`var(--c-*)`만 쓴다(Tailwind는 이 변수를 가리키는 테마 이름으로 — 임의 값 `bg-[…]` 금지, 위 v0.3). 수정 없이 들여온 스킬 원본 `pallet.css`(`@layer pallet`)는 이 규칙의 대상이 아니다. 강제 장치: `crm-ext.css` 테스트(정의 줄 밖 색 값 금지), 빌드 CSS 검사(`scripts/check-built-css.mjs`, `@layer pallet` 밖 색 값 금지), ESLint `chz/no-theme-escape`(Tailwind 임의 색·`style` 속성 색).

**작업·인수 조건 영향** (phase2-foundation-tasks.md)
- FE-01 정적 목업: 3~4화면을 라이트·다크 두 벌로 확인.
- FE-02 빌드 확인: `data-theme`·`color-scheme` 전환 시 `pallet.css` 레이어 + Tailwind 유틸리티가 함께 바뀌는지 확인. **`pallet.css` 라이트 정의에 직접 적힌 고정 색(토스트 링크, 돋보기 SVG, hover 배경 등) 전수 확인** — 다크 묶음이 덮지 않는 곳은 `--c-*`로 보충. CSS Modules로 후퇴해도 구조(1~6)는 같다.
- FE-03 공통 컴포넌트(Frontend가 5개 PR로 분할): 상태 5종·그리드·폼을 두 테마로 시각 회귀 테스트, 대비 자동 검사(도구는 Frontend 선정 [미확인]).
- **FE-05 (신규, Frontend 제안)**: 다크 토큰 보충(차트 팔레트·리소스 색 3종 등 다크 묶음에 없는 것을 `--c-*`로), 3선택지 테마 전환, 대비 검사 스크립트와 예외 목록.
- 작업량: Frontend 추정 **+3 단위**(FE-05 1, PHASE 4 전 화면 다크 점검 1, 목업 두 벌·단위별 두 테마 확인 1). Frontend 전체 P0 29단위·P1 포함 34단위(실측 속도 없는 추정). Playwright·대비 검사를 두 테마로 돌려 CI 시간이 늘어난다.
- 다크 테마 검수 기준: 스킬 다크 토큰이 측정값이 아니므로 "스킬 구조 규칙 + 대비 기준"으로 검수(Frontend가 QA·PM에 제안, Architect 동의).

## v1.0.1 — FE-02 빌드 확인으로 확인된 사실 (88759bd)

출처: 브랜치 `task/FE-02-frontend-skeleton` @ `88759bd`의 `frontend/docs/fe-02-build-check.md`(아래 § 번호는 이 문서 기준), 버전은 같은 커밋의 `frontend/package.json`. Architect는 기록을 읽어 옮겼고 빌드를 직접 돌리지 않았다.

1. [사실] **Tailwind 공존 성공 — CSS Modules 후퇴 불필요.** 스킬 조건 대비 계산 스타일 차이 0건, 스킬 예제 `index.html` 대비 라이트·다크 각 170/170 같음, 유틸리티 공존 17/17 통과. v0.3 검증 조건의 [미확인]은 "FE-02에서 확인됨"으로 바꿨다. (§0, §4)
2. [사실] **레이어 구조 확정**: `@layer theme, base, pallet, components, utilities;`. `pallet.css`는 반드시 `layer(pallet)`로 불러온다 — 레이어 밖에 두면 유틸리티가 진다(`.p-box` + `p-4`에서 `p-4`가 적용되지 않음). (§2)
3. [사실] **Tailwind Preflight를 쓰지 않는다.** Preflight는 스킬이 지정하지 않아 브라우저 기본값에 맡긴 속성을 바꾼다 — 모달 맥락 `h3` 굵기(700→400), 비활성 select opacity(0.7→1), 수량 입력 padding(1px 2px→0). 결과로 `h*`·`p`·`ul` 기본 여백이 남으므로 컴포넌트에서 직접 처리한다(`m-0` 등 또는 `.p-*` 구조). (§3)
4. [사실] **클래스 이름 충돌**: 스킬 수식 클래스 `outline`이 Tailwind `.outline` 유틸리티와 충돌 → `@source not inline("outline")`. `pallet.css` 클래스 이름 전체를 테스트로 검사하며(충돌은 `outline` 하나), 새 `pallet.css` 반입 시 충돌 이름을 같은 방식으로 제외한다. (§4)
5. [사실] **클래스 탐지 범위**: `source(none)` + `@source "../"` + `@source not "./vendor"` — 자동 탐지가 `eslint-rules/`·`scripts/`의 예시 문자열까지 유틸리티로 만들던 문제를 막는다. (§4 #4)
6. [사실] **테마 전환**: `<html data-theme>` + `color-scheme` 하나. 정적 파일 `public/theme-init.js`를 `<head>`에서 먼저 로드 — 인라인 스크립트 없이 CSP `script-src 'self'`로 동작 확인. `pallet` 레이어와 `utilities` 레이어의 색이 같은 전환으로 함께 바뀜 확인(전환 경로 하나). (§6)
7. [사실] **강제 장치**: ESLint 규칙(`dark:` 변형·임의 색 값·`style` 속성 색 금지), `@theme inline`으로 기본 팔레트·radius·그림자 끔, 빌드 CSS 검사 스크립트(`scripts/check-built-css.mjs`), `crm-ext.css` 테스트. (§7)
8. [사실] **CSP 기준안**: 빌드 `index.html`에 meta로 `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`. 확인 페이지에서 CSP 위반 0건(라이트·다크). `img-src data:`는 `pallet.css` 돋보기 아이콘(data URI SVG) 때문이다. **운영 CSP는 HTTP 헤더로 정한다**(meta로는 `frame-ancestors`를 지정할 수 없음) — F-01/배포 작업 항목. (§8)
9. [사실] **고정 버전(FE-02 시점)**: React 19.3.1, TypeScript 6.0.3, Vite 8.4.0, Tailwind 4.3.5, Node ≥ 24 (`frontend/package.json` @ 88759bd). TanStack Query·Table·React Router는 아직 미설치 — 사용하는 단위에서 도입한다. (§9)
10. [사실] **원본 고정**: `pallet.css` commit `dfa09e815d7250a78b20f3b7de0d95b740849c73`, SHA-256 `df8665cf…`(`source.json`), 무수정 검증 테스트 존재. (§0)
11. [사실] **`pallet.css` 고정 색 잔여분** 40개 값/27행 목록은 FE-05로 인계한다. 미덮임 4곳: 입력 포커스 글로우(108행), 밑줄 입력 돋보기 아이콘 data URI(110행, 라이트 비텍스트 대비 2.42), 세그먼트 눌림 그림자(117행), 토스트 글자·링크(250·253행, 대비는 통과). (§5)
