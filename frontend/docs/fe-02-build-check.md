# FE-02 빌드 확인 기록 — `pallet.css` + 배치용 Tailwind 공존

- 작성 2026-11-30 · Frontend (FE-02) · 기준: `docs/architecture/phase2-foundation-tasks.md` §2 FE-02, ADR-004 v0.3·v1.0, `docs/ux/design-system-mapping.md` §9.2·§10·§11
- 자동 측정 원자료: [`compare/summary.md`](compare/summary.md) (`npm run compare`가 다시 만든다), 스크린샷: [`screenshots/`](screenshots/)

## 0. 결론

**Tailwind 공존 성공. CSS Modules로 물러나지 않는다.**

| 근거 | 결과 |
|---|---|
| 스킬 조건과 계산 스타일 비교 (확인 페이지의 `[data-cmp]` 요소 78개 × 계산 스타일 45속성 + 포커스 상태, 라이트·다크) | **차이 0건** |
| 실제 스킬 예제 `index.html`의 같은 컴포넌트와 비교 (버튼·입력·셀렉트·세그먼트·모달·표·토스트·아바타 17종, 170개 값) | 라이트 **170/170 같음**, 다크 **170/170 같음** |
| Tailwind 유틸리티가 `.p-*`와 같은 요소·부모에서 먹는지 (17항목) | 라이트·다크 **17/17 통과** |
| `pallet.css` 수정 | 없음 (SHA-256 검증, 원격 원본과 바이트 비교) |
| 컴포넌트별 덮어쓰기 | 없음 |
| 확인 페이지 콘솔 오류·경고 (CSP meta 포함 빌드, 라이트·다크) | 0건 |

해소에 든 것은 세 줄이다: ① `pallet.css`를 `layer(pallet)`로 불러오기 ② Preflight를 불러오지 않기 ③ `@source not inline("outline")`. 후퇴 기준(원본 수정 필요, 컴포넌트마다 덮어쓰기 필요)에 해당하지 않는다.

## 1. 다시 실행하는 법

```sh
cd frontend
npm ci
npm run lint && npm run typecheck && npm test && npm run build
# 스킬 예제까지 나란히 찍으려면(선택): 스킬 원본을 받아 둔 폴더를 넘긴다
#   for f in index.html preview.js theme.js assets/pallet.css; do
#     gh api "repos/CHZEE93/CHZ_SKILLS/contents/Web_Design_Pallet/$f?ref=dfa09e815d7250a78b20f3b7de0d95b740849c73" \
#       -H "Accept: application/vnd.github.raw" > "$SKILL/$f"; done
SKILL_EXAMPLE_DIR=<폴더> npm run compare
```

`npm run compare`는 `dist`를 `vite preview`로 띄워 Playwright(Chromium)로 잰다. 차이·실패·콘솔 오류가 하나라도 있으면 종료 코드 1이다.

비교 방법: 확인 페이지에서 모달·토스트를 연 뒤 DOM을 떠서, 같은 마크업을 CSS만 바꿔 다시 그린다.

| 변형 | CSS | 용도 |
|---|---|---|
| **skill (기준)** | `pallet.css` 원본을 레이어 없이(= 스킬 예제 조건) + 감싸는 요소의 배치 유틸리티 | 비교 기준. `[data-cmp]` 요소에는 Tailwind 클래스가 없어 그 스타일은 `pallet.css`·브라우저 기본값만으로 정해진다. 부모가 flex/grid면 자식 `display`가 바뀌므로 같은 배치 조건을 맞췄다 |
| app | 실제 빌드(라이브 페이지) | 채택안 |
| preflight | app + `tailwindcss/preflight.css` (layer base) | 리셋 충돌 측정 |
| unlayered | app에서 `pallet.css`를 레이어 밖으로 | 레이어 순서 필요성 측정 |
| no-guard | app에서 `@source not inline("outline")` 제거 | 클래스 이름 충돌 측정 |

## 2. 레이어 구조 (채택)

`src/styles/app.css`:

```css
@layer theme, base, pallet, components, utilities;
@import "tailwindcss/theme.css" layer(theme);
/* Preflight 없음 */
@import "./vendor/web-design-pallet/pallet.css" layer(pallet);   /* 스킬 원본, 무수정 */
@import "./crm-ext.css" layer(components);                         /* c- 확장, --c-* */
@import "tailwindcss/utilities.css" layer(utilities) source(none);
@source "../";            /* 클래스 탐지는 src/ 만 */
@source not "./vendor";
@source not inline("outline");
@theme inline { --color-*: initial; --radius-*: initial; --shadow-*: initial; … 이름 → var(--p-*) }
```

- Tailwind 문서(v4.3, tailwindcss.com/docs/preflight·theme)를 확인했다: `@import "tailwindcss"`는 위 4줄(theme·preflight·utilities + 레이어 선언)과 같고, Preflight는 그 import를 빼면 꺼진다. 기본값은 `--color-*: initial` 식으로 이름공간 단위로 끈다. 변수를 가리키는 테마 값은 `@theme inline`이 유틸리티에 `var(--p-*)`를 그대로 넣는다.
- 빌드 결과의 레이어 순서: `properties → theme → base → pallet → components → utilities` (Tailwind가 `@property` 대체용 `properties` 레이어를 맨 앞에 둔다. 가장 약하므로 영향 없음). `tests/tailwind-coexistence.test.ts`와 `scripts/check-built-css.mjs`가 확인한다.
- **레이어 순서 근거 (unlayered 변형)**: `pallet.css`를 레이어 밖에 두면 `.p-box` + `p-4`에서 유틸리티가 진다(`10px 12px`가 남음, 기대 `16px`). 레이어 안에 두면 이긴다. `.p-*` 요소 자체의 모양은 두 경우 모두 스킬과 같다(차이 0).

## 3. Preflight 충돌 정리 — **Preflight를 넣지 않는다**

design-system-mapping §9.2 ②의 두 안(리셋을 `pallet.css` 앞 레이어에 둔다 / 리셋을 끄고 `pallet.css` 전역 규칙만 쓴다)을 모두 재 보았다. Preflight를 `base` 레이어(= `pallet`보다 앞)에 넣어도 `pallet.css`가 직접 지정한 속성은 `pallet`이 이긴다. 문제는 **`pallet.css`가 지정하지 않아 브라우저 기본값에 맡긴 속성**이다. 스킬 예제는 Preflight 없이 만들어졌으므로 이 값들이 달라진다.

preflight 변형에서 스킬 조건과 달라진 값 (라이트·다크 같음, 101건 중 눈에 보이는 것):

| 요소 | 속성 | 스킬 | Preflight 있을 때 | 원인 | 보이는 차이 |
|---|---|---|---|---|---|
| `.p-modal-ctx h3` | font-weight | 700 (브라우저 기본) | **400** | Preflight `h1–h6 { font-weight: inherit }`, `pallet.css`는 굵기를 지정하지 않음 | 모달 맥락 패널 제목이 얇아짐 |
| `.p-select:disabled` | opacity | 0.7 (브라우저 기본) | **1** | Preflight `select { opacity: 1 }` | 비활성 셀렉트가 활성처럼 진해짐 |
| `.p-qty` | padding | 1px 2px (브라우저 기본) | **0** | Preflight `* { padding: 0 }` | 수량 입력 안쪽 여백 |
| 버튼 류 (`.p-btn`, `.p-seg button`, `.p-row2`, `.p-slot`, `.p-link`…) | appearance | auto | button | Preflight `button { appearance: button }` | 없음(스킬이 배경·테두리를 모두 지정) |
| 대부분 요소 | border-style | none | solid | Preflight `* { border: 0 solid }` | 없음(폭 0). 다만 `border-width`만 주는 확장 CSS를 쓰면 예제와 달리 선이 생긴다 |

그 밖에 Preflight는 `p`·`ul`·`figure` 여백 0, 목록 기호 제거, `img/svg { display:block }`, `a { color: inherit }` 를 바꾼다. 스킬 예제 `index.html`의 예제 전용 스타일(`.visit p { margin: 0 }` 등)은 이 기본값을 전제로 직접 지운다.

**결정**: Preflight를 불러오지 않는다. 전역 기본은 `pallet.css`의 전역 규칙(`*` box-sizing, `html, body` 여백·높이, `body` 글꼴·색·배경, 폼 요소 `font/color: inherit`, `button { cursor: pointer }`, `:focus-visible`, `mark`, `textarea`, placeholder)과 브라우저 기본값이다. 이렇게 하면 스킬 예제와 1:1로 대조된다(QA 검수 기준과 같음).

FE-03 이후 주의: Tailwind 예제 코드는 Preflight를 전제로 쓰인 것이 많다. 이 저장소에서는 `p`·`h*`·`ul` 여백이 브라우저 기본값이므로 필요하면 `m-0` 등을 직접 붙이거나 `.p-*` 구조를 쓴다. Tailwind v4의 `border` 유틸리티는 `border-style`을 스스로 넣으므로 Preflight 없이도 동작한다(확인: `[data-tw=theme-color]`).

## 4. 스킬 예제와 나란히 비교 — 차이와 조치

스크린샷: 확인 페이지 [`app-light.png`](screenshots/app-light.png) · [`app-dark.png`](screenshots/app-dark.png) · 모달+토스트 [`app-light-modal-toast.png`](screenshots/app-light-modal-toast.png) · [`app-dark-modal-toast.png`](screenshots/app-dark-modal-toast.png) / 같은 마크업을 스킬 조건으로 그린 것 [`skill-condition-light.png`](screenshots/skill-condition-light.png) · [`skill-condition-dark.png`](screenshots/skill-condition-dark.png) / 스킬 예제 실제 화면 [`skill-example-light.png`](screenshots/skill-example-light.png) · [`skill-example-dark.png`](screenshots/skill-example-dark.png) · 모달 [`skill-example-light-modal.png`](screenshots/skill-example-light-modal.png) · [`skill-example-dark-modal.png`](screenshots/skill-example-dark-modal.png) · 표+토스트 [`skill-example-light-res-toast.png`](screenshots/skill-example-light-res-toast.png) · [`skill-example-dark-res-toast.png`](screenshots/skill-example-dark-res-toast.png)

채택안(app)의 최종 차이는 **0건**이다. 작업 중 찾은 차이와 조치:

| # | 어디서 | 무엇이 달랐나 (높이·테두리·글꼴·여백·포커스 링) | 원인 분류 | 조치 |
|---|---|---|---|---|
| 1 | `.p-btn.outline` (아웃라인 버튼) | 1px 외곽선(`outline-style: solid; outline-width: 1px`)이 항상 보임. 포커스 링 굵기도 2px → 1px | **기타: 클래스 이름 충돌** — 스킬의 수식 클래스 `outline`을 Tailwind가 `.outline` 유틸리티로 생성. 유틸리티 레이어가 이겨 `pallet.css`의 `:focus-visible` 2px도 덮음 | `@source not inline("outline")`. `pallet.css`의 모든 클래스 이름(113개)을 넣어 컴파일해 유틸리티가 하나도 생기지 않음을 테스트로 고정(`tests/tailwind-coexistence.test.ts`). 충돌 이름은 `outline` 하나였다 |
| 2 | 비활성 셀렉트, 모달 맥락 h3, 수량 입력 | §3 표 (opacity, 굵기, 안쪽 여백) | **리셋 충돌** | Preflight 미사용 |
| 3 | `.p-box` + `p-4` 같은 요소 | 유틸리티 패딩이 적용되지 않음 | **레이어 순서** (레이어 밖 CSS가 레이어 안 CSS를 이김) | `pallet.css`를 `layer(pallet)`로, 유틸리티보다 앞 |
| 4 | 클래스 탐지 범위 | `eslint-rules/`·`scripts/`의 주석·예시 문자열(`bg-[#fff]`, `[color:red]`)까지 유틸리티로 생성되어 빌드 CSS에 hex가 들어감 | 기타: Tailwind 자동 탐지가 프로젝트 전체를 훑음 | `source(none)` + `@source "../"`(src) + `@source not "./vendor"` |
| 5 | (측정상) 모달 입력 테두리·그림자 | 예제는 모달을 열면 첫 입력에 포커스를 준다(preview.js `openModal`) | 상태 차이(CSS 아님) | 비교 전에 포커스를 뺌. 포커스 링은 따로 비교(차이 0) |
| 6 | (측정상) `display: inline-flex` → `flex` 등 | 비교 기준 페이지에 감싸는 요소의 배치가 없어 flex 자식 blockify가 달랐음 | 비교 방법 오류 | 기준에도 같은 배치 유틸리티를 넣음(§1) |

글꼴: 확인 페이지와 예제 모두 `--p-font`(`"Pretendard", "Noto Sans KR", system-ui, …`)이다. 이 환경에는 Pretendard가 없어 둘 다 같은 대체 글꼴로 그렸다(170개 값 비교에 font-family 포함, 같음). 웹폰트 반입은 FE-02 범위 밖이다(§9).

Tailwind 유틸리티 공존 확인 (`[data-tw]`, 라이트·다크 모두 통과):

| 확인 | 결과 |
|---|---|
| `.p-card` + `grid grid-cols-3 gap-3 p-3` 같은 요소 | grid·3열·gap 12px·padding 12px, `.p-card` 테두리 1px 유지 |
| `.p-box`(10px 12px) + `p-4` | 16px — 유틸리티가 이김 |
| 부모 `flex justify-end gap-2` 안의 `.p-btn` | gap 8px, 오른쪽 정렬, 버튼 높이 32px 유지 |
| `.p-btn primary` + `w-full justify-center` | 부모 폭, 가운데 정렬, 높이 32px 유지 |
| `bg-surface-box text-text-2 border border-line rounded-card` | `var(--p-*)` 값과 같음, 테마 전환 시 함께 바뀜 |
| `text-c-text-link` | `var(--c-text-link)` 값과 같음 (라이트 `#256BCB`, 다크 `#97C5FF`) |

## 5. `pallet.css` 고정 색 잔여분 전수 목록 (FE-05 인계)

`node scripts/fixed-colors.mjs`로 뽑았다. 대상: 변수 정의(`--p-*`) 밖에 직접 적힌 색 전부 — hex, rgb/rgba, data URI SVG 안의 `%23` hex, 색 이름(없음). 결과 **40개 값 / 27행**(라이트 규칙 30, 다크 전용 규칙 10). `tests/fixed-colors.test.ts`가 이 수를 고정한다.

참고: 색 토큰 자체는 라이트 39개가 모두 다크 묶음에 있다(빠진 토큰 없음, 테스트로 확인). 아래는 토큰을 거치지 않는 곳이다.

중요한 구조: `pallet.css` 311–329행의 보정 규칙은 **테마 선택자 없이** 쓰여 라이트에도 적용된다. 그래서 라이트에서도 원래 적힌 hex 대신 변수 값으로 그려지는 항목이 있다(예: `.p-group-h`는 `#FAFBFC`가 아니라 `--p-surface-box` `#F7F8FA`). 스킬 예제도 같은 파일을 쓰므로 예제와 확인 페이지는 같다(§4).

"다크 실측"은 확인 페이지(Chromium 159)에서 해당 상태(hover·focus 포함)를 만든 뒤 잰 계산값이다.

| 행 | 셀렉터 · 속성 | 적힌 값 | 덮는 규칙 | 라이트 실측 | 다크 실측 | 판정 |
|---|---|---|---|---|---|---|
| 84 | `.p-avatar` background / color | `#E3DDF8` / `#6A54B8` | 324 (다크 전용 hex) | 같음 | `#3D3556` / `#E0D2FF` (대비 8.05) | 덮임 — 다만 다크 값도 hex |
| 85 | `.p-avatar.blue` bg / color | `#C6D9F7` / `#3F6FB0` | 325 (다크 전용 hex) | 같음 | `#2E4560` / `#CEE3FF` | 덮임 — 다크 값도 hex |
| 86 | `.p-avatar.pink` bg / color | `#F9D0DE` / `#B04870` | 326 (다크 전용 hex) | 같음 | `#513343` / `#FFD1E0` | 덮임 — 다크 값도 hex |
| 94 | `.p-btn.primary` color | `#fff` | 314 `var(--p-on-primary)` (두 테마) | `#FFFFFF` | `#10243B` | 덮임 |
| 96 | `.p-btn.strong` color | `#fff` | 314 (두 테마) | `#FFFFFF` | `#10243B` | 덮임 |
| 108 | `.p-input:focus, .p-select:focus` box-shadow | `rgba(90,157,252,.25)` | **없음** | 그대로 | **그대로** — 라이트 primary(`#5A9DFC`) 25% 링이 다크 테두리(`--p-primary` `#8DBEFF`) 옆에 붙음 | **미덮임** — 색상이 다크 primary와 어긋남. 링은 보임 |
| 110 | `.p-input.under` 돋보기 아이콘 (data URI SVG `stroke`) | `%23A0A7B4` | **없음** (data URI 안이라 변수로 못 바꿈) | 그대로 (표면 대비 2.42) | **그대로** (표면 대비 6.42, 다크 `--p-text-3` `#98ABBF`와 근소하게 다른 회색) | **미덮임** — 다크에서 보이긴 하나 토큰과 어긋남. 라이트 2.42는 비텍스트 3:1 미달(원본) |
| 117 | `.p-seg button[aria-pressed=true]` box-shadow | `rgba(30,40,70,.12)` | **없음** | 그대로 | **그대로** — 다크 배경에서 거의 안 보임. 눌림은 배경(`--p-surface` vs `--p-track`)·글자색으로만 구분 | **미덮임** — 기능 영향 작음 |
| 139 | `.p-chip.done` bg / color | `#6B7280` / `#fff` | 328 (다크 전용 hex) | 같음 (4.83) | `#435268` / `#E9F0F7` (6.91) | 덮임 — 다크 값도 hex |
| 141 | `.p-chip.check` bg / color | `#FDEBDF` / `#C2410C` | 327 (다크 전용 hex) | 같음 (4.47) | `#493629` / `#FFD1AC` (8.12) | 덮임 — 다크 값도 hex |
| 148 | `.p-st.doing` border | `#CFE3FD` | 320 `var(--p-line)` (두 테마) | `#E5E8EE` | `#3B4D60` | 덮임 (라이트도 변수 값) |
| 164 | `.p-group-h` background | `#FAFBFC` | 317 `var(--p-surface-box)` (두 테마) | `#F7F8FA` | `#223244` | 덮임 |
| 168 | `.p-row2:hover` background | `#FAFCFF` | 318 `var(--p-surface-sub)` (두 테마) | `#F3F6FB` | `#1D2C3C` | 덮임 |
| 176 | `@keyframes p-flash` 50% background | `#FDECF1` | 329 같은 이름 키프레임이 뒤에서 대체 `var(--p-danger-bg)` | `#F9E6E2` | `#492D35` | 덮임 |
| 196 | `.p-order:hover` background | `#FAFBFC` | 317 (두 테마) | `#F7F8FA` | `#223244` | 덮임 |
| 208 | `.p-dl > div.sub` background | `#FAFBFC` | 317 (두 테마) | `#F7F8FA` | `#223244` | 덮임 |
| 216 | `.p-table tbody tr:hover` background | `#FAFCFF` | 318 (두 테마) | `#F3F6FB` | `#1D2C3C` | 덮임 |
| 250 | `.p-toast` color | `#fff` | **없음** | 그대로 (토스트 배경 대비 11.35) | **그대로** (10.64) | **미덮임** — 대비 문제 없음, 토큰 아님 |
| 253 | `.p-toast button` (토스트 링크) color | `#9CC4FF` | **없음** | 그대로 (6.35) | **그대로** (5.96) | **미덮임** — 대비 통과, 토큰 아님 |
| 260 | `.p-slot` `--c` / `--fill` | `#5A7FCF` / `#F4F7FD` | 321 `var(--p-slot-blue*)` (두 테마) | 같은 값 | `#9CBDFF` / `#24354E` | 덮임 |
| 265 | `.p-slot.full` 줄무늬 `#fff` ×2 | `#fff` | 323 `var(--p-surface)` (두 테마) | `#FFFFFF` | `#192532` | 덮임 |
| 266 | `.p-slot.red` `--c` / `--fill` | `#D9695C` / `#FDF4F3` | 322 `var(--p-slot-red*)` (두 테마) | 같은 값 | `#FFAAA7` / `#422E38` | 덮임 |
| 324–328 | 다크 전용 `.p-avatar`×3, `.p-chip.check`, `.p-chip.done` | (위 행의 다크 값 10개) | — | — | 위와 같음 | 다크용으로 정해진 hex — 토큰 아님 |

**FE-05에 넘기는 목록** (`crm-ext.css`에 `--c-*` 두 벌로 보충 제안, 여기서는 고치지 않음):

1. 108 입력·셀렉트 포커스 글로우 → 예: `--c-focus-glow` (라이트는 원본 값 유지, 다크는 다크 primary 기준). `.p-input:focus` 보정 규칙이 필요하다.
2. 110 밑줄형 입력 돋보기 아이콘 → data URI 안의 색은 변수로 바꿀 수 없다. `mask-image` + `background-color: var(--c-search-icon)` 같은 `c-` 보정이 필요하다. 라이트 2.42(비텍스트 3:1 미달)는 예외 목록 후보.
3. 117 세그먼트 눌림 그림자 → 예: `--c-seg-shadow` (다크에서 보이는 값으로, 또는 눌림을 테두리로 보강).
4. 250·253 토스트 글자·토스트 링크 → 대비는 두 테마 모두 통과. 토큰 단일 원천 원칙상 `--c-toast-text`·`--c-toast-action`으로 옮길지 FE-05가 판단.
5. 84–86·139·141·324–328 아바타·점검/완료 칩 → 두 테마 모두 값이 있고 대비 통과(라이트 점검 칩 4.47·아바타 4.47은 상태 칩 예외 범위). 토큰화는 선택.

대비 수치는 `scripts/compare.mjs`가 실측 색으로 계산한 WCAG 대비다(`compare/summary.md` 끝 표).

## 6. 테마 전환 확인

- 수단은 `<html data-theme>` + `color-scheme` 하나(`src/theme/theme.ts` `applyTheme`). 첫 그리기 전 결정은 `public/theme-init.js`(정적 파일, `<head>`에서 CSS·앱 스크립트보다 먼저). FE-02 최소판은 시스템 설정만 따른다. 저장·3선택지 완성은 FE-05.
- 확인 페이지 세그먼트(시스템 설정 따름 | 라이트 | 다크) 클릭 결과 (Playwright, `compare/summary.md` "테마 전환"):

| 단계 | data-theme | color-scheme (계산값) | body 배경 (pallet 전역) | `.p-btn.primary` 배경 (pallet 레이어) | `bg-surface-box` (utilities) | `text-c-text-link` (utilities → `--c-*`) |
|---|---|---|---|---|---|---|
| 초기 (OS 라이트) | light | light | `#E6EDF5` | `#5A9DFC` | `#F7F8FA` | `#256BCB` |
| 다크 클릭 | dark | dark | `#101923` | `#8DBEFF` | `#223244` | `#97C5FF` |
| 라이트 클릭 | light | light | `#E6EDF5` | `#5A9DFC` | `#F7F8FA` | `#256BCB` |
| OS 다크 + 시스템 설정 따름 | dark | dark | `#101923` | `#8DBEFF` | `#223244` | `#97C5FF` |

- OS 다크로 처음 열면 `readyState=interactive` 시점(앱 스크립트 실행 전)에 이미 `data-theme=dark`.
- `pallet` 레이어와 `utilities` 레이어의 색이 같은 전환으로 함께 바뀐다 — 전환 경로가 하나임을 확인.

## 7. 린트·빌드 검사

| 장치 | 막는 것 | 검증 |
|---|---|---|
| ESLint `chz/no-theme-escape` (`eslint-rules/tailwind-guard.js`, `src/**`에 error) | `dark:` 변형(임의 변형 `[@media(prefers-color-scheme:dark)]:` 포함), 임의 색 값(`bg-[#fff]`, `text-[rgb(…)]`, `[color:red]`, `bg-[var(--p-x)]`, `bg-(--p-x)`, `bg-[red]` 등), JSX `style` 속성 안 색 값 | `tests/lint-rule.test.ts`: RuleTester 유효 9·위반 18, 그리고 저장소 ESLint 설정으로 위반 예제를 실제 lint해 오류 6건이 나오는지 확인 |
| `@theme inline { --color-*: initial; … }` | 기본 팔레트·radius·그림자 | `bg-red-500`·`text-white`·`rounded-lg`·`shadow-md` 등이 아무 CSS도 만들지 않음(테스트) |
| `scripts/check-built-css.mjs` (`npm run build` 마지막 단계) | 빌드 CSS에 `prefers-color-scheme`이 생기면 실패, 색 값이 `@layer pallet` 밖에 있으면 실패, `.p-*` 규칙이 레이어 밖에 있으면 실패 | 빌드마다 실행 |
| `tests/crm-ext.test.ts` | `crm-ext.css`에서 `--p-*` 재정의, 색 값 직접 사용, `prefers-color-scheme`, `c-` 아닌 클래스 | 테스트 |

## 8. CSP (확인용)

빌드 결과 `index.html`에만 CSP meta를 넣었다(`vite.config.ts`): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; …`. 인라인 스크립트·스타일 없이 확인 페이지가 동작하고 콘솔에 CSP 위반이 없음을 확인했다(라이트·다크). `img-src data:`는 `pallet.css` 돋보기 아이콘(data URI SVG) 때문에 필요하다. 개발 서버는 HMR 인라인 스크립트 때문에 넣지 않는다. 운영 CSP는 F-01/배포에서 HTTP 헤더로 정하는 것을 권한다(meta로는 `frame-ancestors`를 지정할 수 없다).

## 9. 다음 작업에 주는 영향

- **FE-03a**: `src/main.tsx`가 지금은 확인 페이지(`src/check/CheckPage.tsx`)를 바로 그린다. 앱 셸·라우터를 넣을 때 확인 페이지는 개발용 경로로 옮기거나 지운다. 지우면 `scripts/compare.mjs`도 함께 옮겨야 한다(셀렉터가 `data-cmp`·`data-tw`·`data-testid`에 의존). React Router는 설치하지 않았다.
- **FE-03 공통 컴포넌트**: `.p-*`를 감싸는 React 컴포넌트에 Tailwind는 배치에만 쓴다. Preflight가 없으므로 `h*`·`p`·`ul` 기본 여백이 있다. 스킬 수식 클래스와 이름이 같은 Tailwind 유틸리티는 `@source not inline(...)`에 추가한다(새 `pallet.css` 반입 시 충돌 테스트가 알려 준다). `--c-text-*` 5개 변수는 정의만 했고 `.p-link`·`.p-btn.outline` 등에 아직 적용하지 않았다 — 적용 위치(컴포넌트 래퍼에서 `c-` 클래스로 글자색만 덮기)는 FE-03/FE-05에서 정한다.
- **FE-03b·c**: TanStack Query·Table은 설치하지 않았다(사용처가 생기는 단위에서 그때의 안정 버전으로 넣는다).
- **FE-05**: §5 목록을 받아 `--c-*`로 보충. 테마 저장·3선택지·OS 변경 감지는 `public/theme-init.js`와 `src/theme/theme.ts` 두 곳을 함께 고쳐야 한다(`tests/theme.test.ts`가 두 경로의 결과가 같은지 본다). 대비 검사 스크립트는 `scripts/compare.mjs`의 `contrast()`와 측정 방식을 재사용할 수 있다.
- **QA·시각 회귀**: `npm run compare`가 두 테마 스크린샷과 계산 스타일 비교를 이미 한다. CI에 넣으려면 Playwright 브라우저 설치 단계가 필요하다(이 환경에는 Chromium 1255가 있었다).
- 웹폰트(Pretendard)는 스킬 예제도 불러오지 않는다. 반입 여부·방식(자체 호스팅, `font-src 'self'`)은 FE-03a에서 정한다.
