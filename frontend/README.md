# CHZ CRM — frontend

React + TypeScript + Vite SPA (ADR-004). 스타일은 디자인 스킬 `pallet.css` 원본(무수정) + 배치용 Tailwind.
현재는 **FE-02 골격**이다: 화면 기능은 없고, `pallet.css`·Tailwind 공존과 테마 전환을 확인하는 페이지 한 장만 있다.
결과 기록: [`docs/fe-02-build-check.md`](docs/fe-02-build-check.md).

## 실행

Node 24 이상(이 골격은 Node 24.12.0, npm 11.6.2에서 확인).

```sh
npm ci
npm run dev          # 개발 서버
npm run build        # tsc -b → vite build → 빌드 CSS 검사(check-built-css)
npm run lint         # ESLint (chz/no-theme-escape 포함)
npm run typecheck    # tsc -b
npm test             # Vitest
npm run verify:pallet            # pallet.css 해시 검증 (--remote: 원격 원본과 바이트 비교, gh 필요)
npm run compare                  # build 후: Playwright로 스킬 조건·예제와 비교, 스크린샷 (docs/compare, docs/screenshots)
```

## 구조

| 경로 | 내용 |
|---|---|
| `index.html` | `<head>`에서 `/theme-init.js`를 CSS·앱보다 먼저 불러온다(인라인 스크립트 없음) |
| `public/theme-init.js` | 첫 그리기 전에 `data-theme`·`color-scheme`을 정하는 정적 파일 |
| `src/theme/theme.ts` | 테마 전환의 유일한 경로(`applyTheme`) |
| `src/styles/app.css` | 레이어 순서와 Tailwind 테마(색·radius·그림자 이름 → `var(--p-*)`) |
| `src/styles/vendor/web-design-pallet/` | 스킬 원본 `pallet.css`(커밋 `dfa09e8`, 수정 금지)와 출처·해시 |
| `src/styles/crm-ext.css` | CRM 확장: `c-` 클래스, `--c-*` 변수(라이트·다크 두 벌). `--p-*` 재정의 금지 |
| `src/check/CheckPage.tsx` | FE-02 확인 페이지(버튼·입력·셀렉트·세그먼트·표·모달·토스트·칩, Tailwind 공존) |
| `eslint-rules/tailwind-guard.js` | `dark:` 변형·임의 색 값·style 색 값 금지 규칙 |
| `scripts/` | 해시 검증, 빌드 CSS 검사, 고정 색 목록, 비교 하네스 |
| `tests/` | Vitest |

## 스타일 규칙 (ADR-004 v0.3·v1.0)

- 색·radius·그림자는 `--p-*`(스킬) 한 곳에만 있다. Tailwind 이름은 그 변수를 가리킨다: `bg-surface`, `text-text-2`, `border-line`, `rounded-card`, `shadow-float`, CRM 글자색 `text-c-text-link` 등. 기본 팔레트(`bg-red-500` 등)는 꺼져 있다.
- Tailwind는 배치(grid·flex·gap·폭·overflow)에만 쓴다. 버튼·입력·칩·표·모달·토스트는 `.p-*` 클래스를 쓴다.
- `dark:` 변형, 임의 색 값(`bg-[#fff]`, `bg-[var(--p-x)]`, `[color:red]` …), `style={{ color: '#…' }}`는 린트 오류다.
- 테마는 `<html data-theme="light|dark">` + `color-scheme` 하나로만 바꾼다.
- Tailwind Preflight는 쓰지 않는다(스킬 예제와 같은 기본값 유지 — 이유는 기록 §3). `p`·`h*`·`ul`에는 브라우저 기본 여백이 있다.
- 레이어: `theme → base → pallet → components(crm-ext) → utilities`. 유틸리티가 `.p-*`를 이긴다.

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
| @playwright/test | 1.65.1 | 비교 하네스(`npm run compare`) — 브라우저는 `npx playwright install chromium` |

설치하지 않은 것: TanStack Query·Table, React Router — 사용처가 생기는 FE-03a~c에서 그때의 안정 버전으로 넣는다. API 클라이언트·OpenAPI 타입(FE-03b), Docker Compose 통합(F-01 뒤)은 범위 밖.
