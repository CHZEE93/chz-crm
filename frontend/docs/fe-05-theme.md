# FE-05 다크 토큰 보충 · 테마 전환 · 대비 검사

- 작성 2026-12-02 · Frontend (FE-05) · 기준: `docs/architecture/phase2-foundation-tasks.md` §FE-05, ADR-004 v1.0 테마 구조 1~7, `docs/ux/design-system-mapping.md` §10·§11, `frontend/docs/fe-02-build-check.md` §5
- 예외 목록: [`contrast-exceptions.md`](contrast-exceptions.md)

## 1. 한눈에

| 항목 | 위치 |
|---|---|
| 테마 규칙(저장 키·3선택지·system 해석·OS 변경 감지·인쇄) | `src/theme/theme.ts` — 첫 그리기 전 같은 규칙: `public/theme-init.js` (`tests/theme-preference.test.ts`가 저장값 × OS 설정 14조합으로 두 파일의 결과를 비교) |
| 3선택지 컴포넌트(재사용) | `src/theme/ThemeChoice.tsx` — `ThemeSetting`(라벨+세그먼트, 앱 전체 선택에 연결)·`ThemeChoice`(세그먼트만)·`useThemePreference` |
| 쓰는 곳 | 아바타 메뉴(`src/shell/AvatarMenu.tsx`), 개인 환경설정 `/settings`(`src/pages/SettingsScreen.tsx`), **로그인 화면 `/login`(카드 아래, `src/auth/LoginPage.tsx`)**, 확인 페이지. 세션 만료 로그인 모달에는 두지 않는다 |
| 다크 보충 `--c-*` | `src/styles/crm-ext.css` "다크 보충 (FE-05)" 절 |
| 대비 검사 (a) 토큰 조합 × 두 테마 | `npm run check:contrast` → `scripts/contrast-tokens.mjs` + `scripts/contrast-pairs.json`(허용 조합표) + `scripts/contrast-exceptions.json`(예외 목록). **CI(`scripts/ci.sh` 프론트 단계)에 들어 있다** |
| 대비 검사 (b) 그려진 값 전수 | `npm run contrast-all` → shell-check · list-check · detail-check · form-check · theme-check (각각 라이트·다크). **로컬 명령** |
| 테마 브라우저 확인 | `npm run theme-check` → `docs/theme-check/summary.md`·`contrast.md`, 스크린샷 `docs/screenshots/theme-*.png` |

## 2. 테마 규칙

- 선택지 `system | light | dark`, 기본 `system`. 저장은 `localStorage['chz-crm-theme']` 하나(기기별, 서버 저장 없음). 올바르지 않은 값(`purple`, `DARK`, 빈 문자열)은 저장되지 않은 것으로 본다.
- 반영은 `<html data-theme>` + `style.color-scheme`(+ 참고용 `data-theme-pref`=선택, system 포함) 한 경로 `applyPreference`. React는 이 속성만 바꾸고 색은 CSS 변수가 바꾼다. Tailwind `dark:` 없음.
- 첫 그리기 전: `public/theme-init.js`가 `<head>`에서 CSS·앱보다 먼저 같은 규칙으로 정한다(인라인 아님 — CSP `script-src 'self'`). 앱이 뜨면 `startThemeSync()`(`src/main.tsx` 한 줄)가 같은 결과로 맞추고 아래를 감시한다.
  - **OS 설정 변경**: `prefers-color-scheme` change — 선택이 `system`일 때만 반영(라이트·다크 고정이면 무시).
  - **다른 탭의 변경**: `storage` 이벤트로 따라간다.
- **인쇄 라이트 고정**: `beforeprint`·`print` 미디어 변경 때 `data-theme=light`·`color-scheme=light`, `afterprint`·화면 복귀 때 선택대로 되돌린다. 저장값·선택 상태는 건드리지 않는다. (CSS만으로는 `--p-*`를 재정의하지 않고 라이트를 고정할 방법이 없어 속성 전환으로 했다. `@media print` 안에서 `prefers-color-scheme`을 쓰지 않는다.)
- **저장소 접근이 막힌 환경**(`localStorage` getter가 `SecurityError`를 던지는 경우 등): 읽기·쓰기 모두 `try/catch` — 읽기 실패는 `system`으로, 쓰기 실패는 이번 화면에만 적용된다. `matchMedia`가 없으면 라이트.
- 전환 시 화면 이동·입력 중인 내용은 유지된다(속성만 바꾸므로 React 트리가 다시 만들어지지 않는다 — `theme-check` §5가 열린 모달의 입력값·초점 유지를 확인).

## 3. 전환 위치와 720 이하 진입점

| 폭 | 방법 |
|---|---|
| ≥ 721 | 상단바 아바타 메뉴 → `화면 테마` 세그먼트(기존 자리), 또는 `개인 환경설정`(`/settings`) |
| **≤ 720** | 스킬 `pallet.css`(와 FE-03a의 `.c-avatar-btn`)가 아바타를 숨기므로, **상단바 오른쪽(알림 옆)에 톱니 아이콘 링크**(`개인 환경설정 (화면 테마)` → `/settings`)를 이 폭에서만 보여 준다. `/settings`에 테마 세그먼트가 있다. **상단 가로 메뉴 끝의 `환경설정` 항목**(FE-03a부터 있던 `.c-nav-bottom`)도 그대로 있다. |

정한 방식과 이유: 과제의 안(상단 가로 메뉴 끝 항목)만으로는 720 이하에서 가로 메뉴가 화면보다 길어(`theme-nav-720-*.png`) 끝 항목이 화면 밖에 있어, 가로로 밀거나 Tab으로 가야만 닿는다 — 있어도 찾기 어렵다. 그래서 늘 보이는 상단바에 아이콘 하나를 더했다(`src/shell/TopBar.tsx`). 메뉴 끝 항목은 지우지 않았다(키보드·가로 스크롤로도 닿는다). 확인: `theme-check` §3(720·390 × 라이트·다크 — 톱니가 화면 안에 보임 → 클릭 → `/settings` → 세그먼트로 전환, 가로 스크롤 없음).

로그인 화면(③): FE-04 병합 뒤 `LoginPage` 카드 아래에 `ThemeSetting`을 연결했다(로그인 전에도 3선택지 변경·저장). `login-check`·`theme-check` §6b가 두 테마로 확인하고 그려진 값 대비를 잰다.

## 4. 보충한 `--c-*` (crm-ext.css, 라이트 `:root` · 다크 `:root[data-theme="dark"]` 두 벌)

`--p-*`는 어느 테마에서도 재정의하지 않는다(`tests/crm-ext.test.ts`·`tests/contrast-tokens.test.ts`). 보정 규칙은 `.p-app` 범위만 — 셸 밖 `/dev/check`는 스킬 원본 그대로라 `npm run compare` 차이 0건이 유지된다.

| fe-02 §5 | 변수 | 라이트 | 다크 | 적용 |
|---|---|---|---|---|
| #108 입력·셀렉트 포커스 글로우 | `--c-focus-glow` | `rgba(90,157,252,.25)`(스킬 원본 값) | `rgba(141,190,255,.3)`(다크 `--p-primary` 기준) | `.p-app .p-input:focus, .p-select:focus` |
| #110 밑줄 입력 돋보기 | `--c-search-icon` | `var(--p-text-3)`(= 원본 `#A0A7B4`) | `var(--p-text-3)` | `.c-search-under::before` — `mask-image`(색 없는 SVG) + `background-color`. 입력은 래퍼 `<span class="c-search-under">` 안(`src/list/ListParts.tsx` SearchInput). 입력 자신의 data URI 배경은 `background-image: none` |
| (Architect 결정) 입력 포커스 테두리 | `--c-focus-ring` | `var(--p-focus)` — 표면 5.19·박스 4.89·보조 표면 4.79 (스킬 `--p-primary` 2.74 미달 교체) | `var(--p-primary)` 8.09 (스킬 원본 유지) | `.p-app .p-input:focus, .p-select:focus`의 `border-color`, `.p-qty:focus` 밑줄. 글로우(`--c-focus-glow`)와 함께 쓴다. 조합표 `focus.border.*`(3:1) |
| #117 세그먼트 눌림 그림자 | `--c-seg-shadow` | `rgba(30,40,70,.12)`(원본) | `var(--p-line)` — 어두운 배경에서 그림자는 안 보이므로 1px 테두리 | `.p-app .p-seg button[aria-pressed="true"]` (앱의 라디오형 세그먼트 `aria-checked`는 FE-03a부터 이미 1px 테두리) |
| #250 토스트 글자 | `--c-toast-text` | `var(--p-surface)`(흰색) | `var(--p-text)` | `.p-app .p-toast` |
| #253 토스트 링크 | `--c-toast-action` | `#9CC4FF`(원본) | `var(--p-link)` | `.p-app .p-toast button` |
| (FE-03a 후속) 아바타 이니셜 | `--c-avatar-ink` | `var(--p-text)` | `var(--p-text)`(다크 규칙은 없음 — 스킬 다크 값 유지) | `:root[data-theme="light"] .p-app .p-avatar` — `--p-text` 직접 사용을 변수 경유로 |

| 항목 | 변수 | 라이트(스킬 원본 값) | 다크(FE-05가 정한 값) |
|---|---|---|---|
| 차트 팔레트 7색 + 이중 축 보조 선 | `--c-chart-1`…`7`, `--c-chart-alt` | `#357EFB #5355FD #6E61E5 #4BD4E3 #E8896D #35BE6C #F5C142` / `#F0A040` | `#6BA4FF #8F91FF #A99CFF #4BD4E3 #F0A18A #4CCB80 #F5C142` / `#F3B286` — 다크 표면(`#192532`) 대비 전부 3:1 이상 |
| 리소스 색 green·violet·amber (채움·칩·글자) | `--c-res-{green,violet,amber}-{fill,chip,ink}` | green `#F2FAF5 #DDF2E4 #3E9A62`, violet `#F6F4FD #E7E2FA #7A62CC`, amber `#FDF8EE #FBEDCC #B9831E` | green `#20352B #2A4A3A #94D9AD`, violet `#2A2842 #38345C #C8B2FF`, amber `#382F20 #4A3E24 #F1BD72` — 글자 × 채움·칩 4.5:1 이상 |

시안(`--c-chart-4`)·노랑(`--c-chart-7`)은 라이트 값이 이미 밝아 다크 표면 위에서 통과하므로 같은 값을 쓴다. 차트 화면은 아직 없다 — 변수 정의와 대비 검증까지(`npm run check:contrast`, `theme-check` §7). blue·red 리소스 색은 스킬 `--p-slot-*`가 이미 두 테마에 있다.

**색 값 규칙 변경(설계 이탈 경미)**: 스킬에 같은 색 토큰이 없는 값(차트·리소스·알파)은 기존 `--p-*`를 가리킬 수 없다. 그래서 *`--c-*` 변수 정의 줄에서만* hex·rgba를 허용하도록 `tests/crm-ext.test.ts`와 `scripts/check-built-css.mjs`의 "색 값 직접 금지" 범위를 좁혔다. 값을 쓰는 규칙은 전부 `var(--c-*)`다.

**예외 범위 좁힘(FE-FU)**: 색 값이 든 `--c-*` 정의는 **`src/styles/crm-ext.css`에서 온 것만** 허용한다. 빌드 산출물은 합쳐지고 압축돼 출처 파일이 남지 않으므로 `check-built-css.mjs`가 두 단계로 막는다 — (a) 원본: `src/**/*.css`(vendor 제외) 중 `crm-ext.css`가 아닌 파일의 `--c-*` 색 정의는 실패, (b) 산출물: 색 값이 든 `--c-*` 정의의 이름이 `crm-ext.css`에서 색으로 정의한 이름이 아니면 실패(값 문자열 비교는 압축기의 hex 길이·소수 표기 변환 때문에 이름으로 비교). `@layer pallet`(스킬 원본)의 색 값은 그대로 허용. 위반·정상 예: `tests/check-built-css.test.ts`.

**TS/TSX 색 리터럴 금지(FE-FU)**: ESLint `chz/no-color-literal`이 모든 `.ts`/`.tsx`(`tests/`·`scripts/`·`eslint-rules/` 제외)의 문자열·템플릿 리터럴에서 `#rgb`·`#rgba`·`#rrggbb`·`#rrggbbaa`·`rgb(`·`rgba(`·`hsl(`·`hsla(`를 막는다(인라인 `style`·차트 옵션·상수 포함). `var(--p-*)`·`var(--c-*)`는 통과. 16진 오탐 기준: 앞이 단어 문자·`&`(URL 해시·HTML 엔티티), 뒤가 단어 문자·`-`(`#root`·`#abc-def`), 숫자만(`#123` 이슈 번호), 5·7자리·`#r=`은 색이 아니라 통과. 남는 오탐은 영문 a–f만의 3·4·6·8자 id(`#fade`) — id를 바꾸거나 근거 주석과 함께 줄 단위 disable. 예: `tests/lint-rule.test.ts`.

## 5. 대비 검사

- **(a) `npm run check:contrast`** (CI 프론트 단계, 브라우저 불필요): `pallet.css`·`crm-ext.css`에서 토큰을 읽어 `contrast-pairs.json`의 조합 60개 × 라이트·다크를 계산한다. 4.5(글자)·3(그래픽·컨트롤 경계) 미달인데 `contrast-exceptions.json`의 해당 테마 예외가 없으면 실패. 예외는 조합별 측정 하한(`min`)을 가지며, **통과하는데 남은 낡은 예외**·**하한보다 나빠진 값**·**조합표가 안 쓰는 예외**·**없는 토큰/예외 키**도 실패다. 조합표에 없는 조합은 화면에서 쓰지 않는다(새 조합을 쓰려면 표에 먼저 추가).
- **(b) `npm run contrast-all`** (로컬): 운영 빌드 후 shell-check·list-check·detail-check·form-check·theme-check를 차례로 실행. 각 확인이 화면에 그려진 모든 글자의 계산된 글자색 × 실효 배경색 대비를 두 테마로 재서 승인 예외 밖 미달을 실패 처리한다(`scripts/contrast-in-page.mjs`). 로컬 명령인 이유: Playwright Chromium이 필요하고 CI 프론트 이미지(`node:slim`)에는 브라우저가 없다. 결과는 `docs/*-check/contrast.md`.
- Vitest: `tests/contrast-tokens.test.ts`가 실제 파일 위반 0건, 위반 예(예외 없는 미달·낡은 예외·하한 악화·없는 토큰)가 실패하는지, 다크 테마의 예외가 입력 테두리 하나뿐인지 확인한다.

## 6. FE-04 연결 결과(2026-12-03 rebase 뒤)

- **로그인 화면의 테마 선택(완료)**: `import { ThemeSetting } from '../theme/ThemeChoice'` 한 줄로 쓴다. 라벨 모양은 `labelClassName`·`label` 속성으로 바꾼다(기본은 아바타 메뉴 모양). 선택·저장·OS 변경 감지는 `src/main.tsx`의 `startThemeSync()`가 이미 모든 경로(로그인 포함)에 적용한다 — 로그인 화면에서 따로 할 일 없음. 세그먼트만 필요하면 `ThemeChoice`+`useThemePreference`.
- 로그인 화면 대비: 새 조합은 `scripts/contrast-pairs.json`에 먼저 넣고 `npm run check:contrast`·`contrast-all`로 확인.
- `src/main.tsx`에 FE-05가 `startThemeSync()` 두 줄(import + 호출)을 더했다. FE-04가 같은 파일을 고치면 이 두 줄만 유지하면 된다. `src/app/routes.tsx`의 `ScreenPage`에도 `settings` 한 줄(`SettingsScreen`)이 있다. `src/shell/TopBar.tsx`에는 톱니 링크가 있다(FE-04가 로그아웃을 옮긴다면 거기에 맞춰 둔다).

## 7. 실행한 것(2026-12-02)

보고서 본문의 "검증" 표 참고. 결과 파일: `docs/theme-check/summary.md`, `docs/shell-check/summary.md`, `docs/list-check/`, `docs/detail-check/`, `docs/form-check/`, `docs/compare/summary.md`.
