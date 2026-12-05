# FE-03a 앱 셸·라우팅 기록

- 작성 2026-11-30 · Frontend (FE-03a) · 후속 FE-03a2(2026-12-01): 내비 접힘 확장 제거·브레드크럼 자리 — §2·§2a · 기준: `docs/architecture/phase2-foundation-tasks.md` FE-03a, `docs/ux/ui-sitemap.md` §2·§4, `docs/ux/screen-spec-draft.md` §1·§10·§11, `docs/ux/design-system-mapping.md` §10.3·§11.2
- 자동 측정: [`shell-check/summary.md`](shell-check/summary.md) (`npm run build && npm run shell-check`), 스크린샷: `screenshots/shell-*.png`

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 라우팅 | `src/app/screens.ts`, `src/app/routes.tsx`, `src/main.tsx` | React Router 8.5.3 data mode(`createBrowserRouter` + `react-router/dom`의 `RouterProvider`). ui-sitemap §4 경로 25개를 `screens.ts` 한 곳에 정의하고 메뉴·상단바·가드가 함께 읽는다. 각 화면은 자리 표시(제목 + 스킬 빈 상태 `준비 중입니다.`) |
| 셸 | `src/shell/AppShell.tsx`, `Nav.tsx`, `TopBar.tsx`, `AvatarMenu.tsx`, `icons.tsx` | 스킬 `.p-app`·`.p-nav`·`.p-top`·`.p-main`·`.p-body` 그대로. 내비: 기업명 자리 → 주 메뉴(하위 메뉴 ⌄ 펼침) → 하단 버전 문구·`메뉴 접기`·`환경설정`·`로그아웃`(FE-04 전까지 비활성). 상단바: 제목, 통합 검색 입력 자리, ~~화면별 아웃라인 버튼(`+ 신규 Lead/고객사/견적`)~~ (FE-03d에서 없앰 — 목록 머리 주 버튼과 겹쳐서, `fe-03d-record-detail.md` §1), 알림, 아바타 메뉴 |
| 역할별 메뉴 | `src/auth/user.ts`, `fakeUsers.ts`, `UserContext.tsx`, `src/app/menu.ts` | `UserProvider`로 현재 사용자(권한 목록)를 주입 → `visibleMenu()`가 메뉴를 거른다. 보이는 하위 항목이 없는 묶음은 숨긴다. 가짜 사용자 4명(역할 4종), 기본은 영업 담당자. 아바타 메뉴의 `개발용 · 가짜 사용자` 선택은 서버 세션이 없는 개발 맥락(오프라인 개발 세션·화면 테스트 하네스)에서만 보인다 — 실제 세션에서는 FIX-dev-user-switch로 없앴다(`UserContext.setUser`가 null) |
| 경로 처리 | `src/pages/states.tsx`, `routes.tsx` | 없는 경로(`*`)·서버 404 → 같은 화면 `찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.` + 요청 참조 자리(`traceId`가 있을 때 + 복사) + `목록으로`. 권한 없는 화면 → `이 화면을 볼 권한이 없습니다.` 화면 단위 오류 경계(`ScreenErrorBoundary`, 셸은 유지), 셸 자체 오류 경계(`RootErrorBoundary`) |
| 개발 전용 경로 | `routes.tsx` `DEV_ROUTES`, `scripts/check-dev-only.mjs` | FE-02 확인 페이지를 `/dev/check`(lazy)로 옮김. `import.meta.env.DEV || MODE === 'devtools'`일 때만 등록 — 운영 빌드에서는 상수로 접혀 빠진다. `npm run build` 마지막 단계가 dist에 확인 페이지·가짜 사용자 전환 문자열이 없는지 검사 |

**경로 결정**
- 활성 메뉴는 "경로 앞부분이 가장 길게 맞는 메뉴 하나"(`activeMenuKey`): `/quotes/approvals` → 승인함, `/quotes/Q-1` → 견적 목록, `/`는 정확히 `/`일 때만 홈. `NavLink`의 기본 판정은 `/quotes`와 `/quotes/approvals`가 동시에 활성이 되므로 `Link` + 직접 계산한 `aria-current="page"`를 쓴다.
- 홈(`/`)은 진입점이라, 홈 권한이 없는 역할(운영 관리자·연동 운영자 — ui-sitemap §2.3 "—")은 `권한 없음` 대신 **볼 수 있는 첫 메뉴로 보낸다**(운영 관리자 → `/accounts`, 연동 운영자 → `/admin/integrations`). 다른 화면은 `권한 없음`.
- `목록으로`: 상세 경로면 그 목록(`/leads/:id` → `/leads`), 목록 아래의 없는 경로면 그 목록, 그 밖은 `/`.
- 목록 상태는 검색 파라미터에 둔다(ui-sitemap §1-5). 자리 표시 화면은 `?view=`, `?rev=`를 지우지 않는다(테스트). 필터·정렬 생성은 FE-03c.
- `/login`은 셸 밖 자리 표시(FE-04).

## 2. 셸 CSS (crm-ext.css, components 레이어)

- **폭 구간 (FE-03a2에서 바뀜)**: 내비 폭은 스킬 `pallet.css` 기본 동작 그대로다 — **1281 이상 160 / 721–1280 56(아이콘) / 720 이하 상단 가로 메뉴**. FE-03a 때 1차 목업 구조(본문 앞 상시 열) 때문에 더했던 "1281–1439 내비 접힘" 확장(`@media (min-width: 721px) and (max-width: 1439px)`에서 그리드 열 56)은 2차 목업(오너 승인 2026-12-01, 상시 열 없음 → 1440에서도 160 유지)에 따라 **없앴다**. crm-ext에 남은 폭 규칙은 `@media (min-width: 721px) and (max-width: 1280px)` 하나로, 스킬이 모르는 셸 요소(묶음 펼침 버튼·하단 버튼 `.c-nav-btn`)의 이름·⌄ 숨김, 아이콘 가운데 정렬, `메뉴 접기` 숨김만 한다. 그리드 열·`--p-nav-w`는 건드리지 않는다. 하한 721은 그대로 둔다(뒤 레이어라 없으면 720 이하 상단 가로 메뉴에서 스킬이 다시 보이게 한 이름을 덮는다). 아이콘만 보일 때 이름은 링크의 `aria-label`·`title`과 툴팁으로 남는다(1280 이하, shell-check "접힌 내비" 표).
- 720 이하: 스킬 동작 그대로(상단 가로 메뉴, 아바타 숨김). 하위 묶음도 가로로 펼치고, 스킬이 아바타를 숨기므로 빈 아바타 버튼도 숨긴다. `메뉴 접기`도 숨긴다(FE-03a2 — 가로 메뉴에는 접을 열이 없어 누르면 아무 변화가 없는 버튼이었다) → **720 이하에서는 테마 선택에 닿을 수 없다**(FE-05에 기록). **FE-05에서 해결**: 상단바에 그 폭에서만 보이는 톱니 링크(→ `/settings`의 테마 세그먼트)를 더했다 — `docs/fe-05-theme.md` §3.
- `메뉴 접기`: **1281 이상**(내비가 160일 때)에서 셸에 `c-nav-collapsed`를 붙여 56으로 접는다(저장하지 않음, FE-03a 때는 1440 이상). 721–1280에서는 늘 접혀 있고 720 이하는 가로 메뉴라 버튼을 숨긴다.
- 하위 메뉴 펼침 버튼 `.c-nav-btn`은 `.p-nav a`와 같은 모양(34 높이·10 여백·radius·500 굵기). 하위 항목은 왼쪽 22px 들여쓰기. 하위 항목에서 `Esc` → 묶음을 접고 초점을 펼침 버튼으로 돌린다.
- **접힌 내비(56)**: 모든 항목(링크·펼침 버튼·하단 버튼)에 `aria-label`이 있어 보조 기술 이름이 남는다. 마우스 올림·키보드 포커스 때 오른쪽에 이름 툴팁(`.c-nav-tip`, 떠 있는 레이어, `position: fixed`라 내비 스크롤 영역에 잘리지 않음)을 띄우고 벗어남·초점 이동·`Esc`로 닫는다(툴팁은 `aria-hidden` — 이름은 `aria-label`이 전한다). 펼친 내비와 720 이하 가로 메뉴에서는 띄우지 않는다.
- **접힌 상태의 하위 메뉴**: 묶음 버튼은 아이콘만 보이고, 펼친 묶음의 하위 항목은 들여쓰기 없이 각자의 아이콘으로 묶음 버튼 바로 아래에 세로로 이어 나온다(묶음과 하위 항목의 구분은 아이콘·툴팁으로만 — 가로 플라이아웃은 만들지 않았다).
- 아이콘 버튼·아바타 버튼·아바타 메뉴 클래스(`.c-iconbtn`, `.c-avatar-btn`, `.c-menu-*`, `.c-theme`, `.c-who`)는 FE-01 목업 `crm-ext.css`에서 가져왔다. 세그먼트를 라디오 그룹으로 쓰는 `.p-seg button[aria-checked="true"]` 규칙도 목업과 같다.
- **글자색 변수(§11.2)**: `--c-text-*`를 7개(`link`, `selected`, `outline`, `error`, `danger-action`, `accent`, `tint`)로 보충(라이트·다크 두 벌, 값은 목업·§11.2 표와 같음). 적용은 **셸에서 쓰는 3곳만**, 그리고 `.p-app` 안으로 한정: 활성 내비 글자(`--c-text-selected`), 상단바 아웃라인 버튼 글자(`--c-text-outline`), 링크(`.p-app .p-link` → `--c-text-link`). 셸 밖 `/dev/check`는 스킬 원본 그대로 비교된다. 실측(shell-check): 라이트 `#256BCB`, 다크 `#A6CDFF`(selected·outline) — 변수 값과 같음.
- **셸의 읽는 글자 대비(§11.2 A, FE-01 QA D03 유형)**: 승인 예외(Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤) 밖에서 스킬이 흐린 색을 쓴 셸 글자를 `.p-app` 범위에서 올렸다 — 내비 하단 문구 `.p-nav-foot`(`--p-text-3` 2.42 → `--p-text-2` 4.83), 빈 상태 보조 글 `.p-empty span`(→ `--p-text-2`), 아바타 메뉴 테마 세그먼트 글자(트랙 위 `--p-text-2` 4.28 → `--p-text`), 아바타 이니셜(스킬 고정 색 `#6A54B8` on `#E3DDF8` 4.47, blue·pink 변형도 미달 → **라이트에서만** `--p-text`, 배경은 원본; `:root[data-theme="light"]` 규칙. 다크는 스킬 다크 값이 통과해 유지). `pallet.css`는 그대로다.
- **렌더링 값 기반 대비 전수 검사**(`shell-check`): 기본·아바타 메뉴·없는 경로·권한 없음·접힌 내비·접힌 내비 툴팁 × 두 테마에서 보이는 모든 텍스트 노드와 placeholder의 계산된 글자색·실효 배경색(조상 배경 합성, opacity 반영)으로 대비를 낸다. 결과 [`shell-check/contrast.md`](shell-check/contrast.md). 보정 전 실행에서 세그먼트 글자 4.28(라이트) 2건을 실제로 잡았고, 보정 후 208건 중 미달 0건(예외 해당도 0건).
- `tests/crm-ext.test.ts`의 "새 클래스는 c- 접두사만" 검사를 "c- 접두사이거나 `pallet.css`에 있는 이름(셀렉터로 참조만)"으로 고쳤다. 셸 보강은 `.p-nav a` 같은 스킬 셀렉터를 참조해야 하기 때문이다. `pallet.css`에 없는 `p-` 이름을 새로 만들면 여전히 실패한다.

## 2a. 브레드크럼 + 이전·다음 자리 (FE-03a2)

2차 목업(`mockups/opportunity-detail.html`, `mockups/assets/crm-ext.css` §9.2)의 `.c-crumbrow`/`.c-crumb`/`.c-recnav`를 React로 옮긴 최소 컴포넌트와 자리.

| 무엇 | 파일 | 내용 |
|---|---|---|
| 경로 정의 | `src/app/screens.ts` | `ScreenDef.crumbs?: (params) => Crumb[]`(`{ label, to? }`, 마지막이 현재 위치), `recordNav?: { noun }`. 상세 경로 5개(`/leads/:id`, `/opportunities/:id`, `/accounts/:id`, `/contacts/:id`, `/quotes/:lineageId`)에 예시로 `[목록(링크), 경로 값]`을 붙였다. 이전·다음 자리는 견적 상세를 뺀 4개(견적은 문서 편집 화면이라 목업에 없음). 목록·홈·관리 화면은 `crumbs`가 없어 그리지 않는다 |
| 자리 | `src/app/routes.tsx` `ScreenFrame` | 화면들을 감싸는 경로 없는 레이아웃 라우트(오류 경계가 있던 자리)의 Component. 본문(`.p-body`) **맨 위**에 브레드크럼 줄, 그 아래 `<Outlet/>`. 볼 권한이 없으면 그리지 않고, 화면 오류(서버 404 포함)는 같은 라우트의 ErrorBoundary가 틀째 바꾸므로 오류·없는 경로 화면에도 없다(테스트) |
| 컴포넌트 | `src/shell/Crumbs.tsx` | `CrumbRow`: `<nav class="c-crumb" aria-label="위치">` 링크 `›`(`aria-hidden`) 현재 항목 `<span aria-current="page">`. `RecordNav`: `.p-btn.icon` 28px 두 개 + 위치 `<b>n</b> / 전체`. `state`(`{ index, total, prev?, next? }`)가 없으면 **비활성 버튼 두 개**(`이전 영업기회 없음`/`다음 영업기회 없음`)만 그리고 숫자는 없다. `state`를 주면 링크(`이전 영업기회: <대상명>`)와 `3 / 11` — 목업과 같은 이름 규칙(테스트) |
| CSS | `src/styles/crm-ext.css` | 목업 값 그대로 + 링크 글자 `.p-app .c-crumb a { color: var(--c-text-link) }`(§11.2, `.p-app` 범위). 새 `p-` 이름 없음 |

- 지금 화면에 보이는 것: `/opportunities/OP-0412` → `영업기회 › OP-0412` + `‹ ›`(비활성). 레코드 이름(`라인 증설`)은 데이터가 없어 붙이지 않았다 — FE-03c가 `crumbs`의 마지막 항목 label을 `OP-0412 라인 증설`로 채운다.
- **설계 이탈(표면 상자)**: 목업에서 이 줄은 흰 레코드 헤더(`.c-rh.c-first`)의 첫 행이라 흰 표면 위에 있다. 레코드 헤더(FE-03c) 전에는 줄이 본문 캔버스(`--p-canvas` #E6EDF5) 위에 혼자 놓여 shell-check 대비 검사에서 라이트 링크 4.40·구분자 `›` 4.10으로 4.5 미달이 실제로 나왔다(`--c-text-link`는 흰 표면 기준 색). 그래서 `.p-body > .c-crumbrow`(본문의 직계 자식일 때만)에 `.c-rh`와 같은 흰 표면·선·카드 radius와 아래 여백 12를 줬다. FE-03c가 줄을 `.c-rh.c-first` 안으로 옮기면 직계 자식이 아니게 되어 이 규칙은 저절로 빠진다. 보정 후 브레드크럼 화면(1440·1280·720 × 두 테마) 미달 0건.
- 실측(shell-check, 1440×900): 줄 x 172 · 폭 1256 · 높이 40(목업 본문 x 172·폭 1256과 같음). 1281 172·1097, 1280 68·1200, 721 68·641, 720 12·696. 모든 폭에서 가로 스크롤 없음, 목록(`/opportunities`)에는 없음.

## 3. Preflight 없이 남는 브라우저 기본 여백 정리 (FE-02 검수 지적 3)

`src/styles/crm-base.css` (`app.css`에서 `layer(base)`, `pallet`보다 앞):

```css
:where(h1, h2, h3, h4, h5, h6, p, ul, ol, dl, dd, figure, blockquote) { margin: 0; }
```

| 정리한 것 | 정리하지 않은 것(브라우저 기본값 유지) | 이유 |
|---|---|---|
| 위 요소의 **바깥 여백(margin)** | 제목의 굵기·크기, 목록 기호·안쪽 여백(`padding-left`), 폼 요소(`appearance`, 비활성 `opacity`, 입력 안쪽 여백), `border-style`, `img/svg display`, `a` 색 | FE-02 §3 표에서 눈에 보이는 차이를 낸 것(모달 맥락 h3 굵기, 비활성 셀렉트 opacity, 수량 입력 padding)은 모두 margin이 아닌 속성이었다. 이것들을 건드리면 스킬 예제와 달라진다 |

- base 레이어라 `pallet.css`가 margin을 직접 지정한 곳(`.p-top h1`, `.p-card-h h2/h3`, `.p-modal-h h2`, `.p-modal-ctx h3`, `.p-orders hr`)은 항상 pallet 값이 이긴다. `:where()`라 특이도 0 — 화면 코드의 유틸리티(`mt-2`)·`c-` 클래스가 언제나 이긴다. 색 값 없음.
- **비교 방법**: `scripts/compare.mjs`의 기준(skill) 변형에서 `crm-base.css`도 빼도록 고쳤다(기준 = `pallet.css` 원본 + 배치 유틸리티만). 즉 정리를 넣은 앱을 정리 없는 스킬 조건과 비교한다. 결과 **라이트·다크 계산 스타일 차이 0건·포커스 차이 0건, 스킬 예제 170/170 같음**([`compare/summary.md`](compare/summary.md)). `[data-cmp]` 요소 중 이 정리의 대상이 되는 것은 `h2`·`h3` 두 개이고 둘 다 pallet이 margin을 지정한다.
- 확인 페이지 스크린샷(`screenshots/app-*.png`)은 FE-02 때와 바이트까지 같았다(확인 페이지에는 스킬이 여백을 지정하지 않은 `p`·`ul`이 없다).
- 앞으로: 화면 코드에서 `p`·`h*`·`ul`에 여백이 필요하면 `.p-*` 구조나 `mt-*`/`gap-*` 유틸리티로 준다. 목록 기호를 없애려면 `list-none pl-0` 유틸리티를 쓴다(전역 리셋하지 않음).

## 4. 테마 (FE-05 인계)

- FE-02 확인 페이지의 최소 전환 장치를 **아바타 메뉴 `화면 테마`**로 옮겼다(`AvatarMenu.tsx` `ThemeChoice`). 3선택지 라디오 그룹(`role="radio"`, `aria-checked`, 화살표 키로 이동), 상단바에 별도 버튼 없음(§10.3).
- 하는 일은 `src/theme/theme.ts`의 `applyTheme(resolveTheme(p))` 한 경로뿐이다. **저장(localStorage)·OS 설정 변경 감지·`public/theme-init.js`의 저장값 읽기·로그인 화면/개인 환경설정의 같은 세그먼트·인쇄 라이트 고정은 하지 않았다** — FE-05가 `ThemeChoice` 상태를 theme.ts의 저장소 훅으로 바꾸고 theme-init.js와 함께 고친다. 지금은 새로고침하면 시스템 설정으로 돌아간다. 메뉴 아래 목업의 "이 브라우저에 저장됩니다." 문구는 아직 사실이 아니라 넣지 않았다.
- `/dev/check`의 FE-02 세그먼트(`aria-pressed`)는 비교 하네스가 누르므로 그대로 두었다.
- 두 테마 셸 확인: 1920·1440·1439·1281·1280·721·720 × 라이트·다크 14조합, 콘솔 오류·경고 0건, 가로 스크롤 없음([`shell-check/summary.md`](shell-check/summary.md)). FE-03a2 실측 내비 폭: 1920·1440·1439·1281 → 160, 1280·721 → 56, 720 → 상단 가로 메뉴(720×47, row) — 두 테마 같음.

## 5. 확인 결과 요약

| 확인 | 명령 | 결과 |
|---|---|---|
| 빌드 | `npm run build` | 통과(빌드 CSS 검사 + 개발 전용 코드 없음 검사 포함) |
| 린트·타입 | `npm run lint`, `npm run typecheck` | 통과 |
| 테스트 | `npm test` | 7파일 141개 통과(`tests/shell.test.tsx` 63개, `crm-ext.test.ts` 12개) — FE-03a2에서 브레드크럼 11개·폭 규칙 2개를 더하고 1281–1439 검사를 바꿈 |
| 스킬 비교 | `npm run compare` (`SKILL_EXAMPLE_DIR` 지정) | 차이 0건(두 테마), Tailwind 17/17, 예제 170/170, 콘솔 0건 |
| 셸 브라우저 확인 | `npm run shell-check` | 14조합 통과(FE-03a2 기대 폭 ≥1281 160 / 721–1280 56 / ≤720 가로 메뉴, `메뉴 접기`는 ≥1281에서만 보임, 브레드크럼 14조합 통과), 대비 전수 검사 296건 미달 0건(브레드크럼 화면 포함), 키보드: Tab으로 내비 항목 순서대로 이동·포커스 링 2px·Enter로 이동(1920·1280 × 두 테마). 대비 전수 검사 미달 0건. 접힌 내비 이름·툴팁(마우스·키보드·Esc) 통과. 닫은 뒤 초점 복귀: 아바타 메뉴 Esc·바깥 클릭·항목 선택 → 아바타 버튼, 하위 메뉴 Esc·펼침 버튼 → 펼침 버튼, 하위 항목 선택 → 고른 항목(두 테마) |

스크린샷: `screenshots/shell-{1920,1440,1281,1280,720}-{light,dark}.png`, 브레드크럼 `shell-crumb-{1440,1281,1280,720}-{light,dark}.png`, 아바타 메뉴 `shell-avatar-menu-{light,dark}.png`, 없는 경로 `shell-not-found-{light,dark}.png`, 권한 없음 `shell-forbidden-{light,dark}.png`, 접힌 내비 툴팁 `shell-collapsed-tooltip-{light,dark}.png`.

닫은 뒤 초점 규칙: 아바타 메뉴는 `Esc`·항목 선택 시 아바타 버튼으로, 바깥 클릭은 누른 곳이 포커스를 받지 않는 곳일 때만 아바타 버튼으로 돌린다(다른 컨트롤을 눌렀으면 그 컨트롤에 둔다). 내비 하위 메뉴는 펼침/접힘 공개(disclosure)라 바깥 클릭으로 닫지 않는다.

## 6. 다음 작업에 주는 영향

- **FE-03b**: 서버 오류 본문의 `traceId`는 `ScreenErrorBoundary`가 `isRouteErrorResponse(error).data.traceId`로 읽는다 — loader에서 `throw data(body, { status: 404 })` 하면 같은 화면이 나온다(테스트 있음). 403/404 외 상태는 지금 `화면을 표시하지 못했습니다.`로 간다 → 500 문구(`요청을 처리하지 못했습니다…`)·409·412 처리는 FE-03b가 이 경계에 더한다.
- **FE-03c**: 목록 상태는 `useSearchParams`. 상태 5종 컴포넌트를 만들면 `src/pages/states.tsx`의 자리 표시·경로 처리 화면을 그 컴포넌트로 바꾼다(문구는 `MSG`에 모아 두었다). 빈 상태 보조 글(`.p-empty span`)·세그먼트 글자 보정은 `.p-app` 범위로 이미 들어가 있다. 새 컴포넌트를 만들면 `shell-check`의 대비 전수 검사(`contrastInPage`)를 그 화면에도 돌릴 수 있다.
- **FE-03c (FE-03a2 인계)**: 브레드크럼 줄(`CrumbRow`)을 레코드 헤더 `.c-rh.c-first` 안으로 옮기고(그러면 §2a의 임시 표면 상자 규칙이 빠진다), `crumbs`의 현재 항목을 `<id> <이름>`으로, 목록 링크에 목록 조건(`?status=…&sort=…`·`view=kanban`, 복귀 행 `#r=<id>`)을 붙인다. `RecordNav`에 목록 맥락(`{ index, total, prev, next }`)을 넘기고, 목록에 없는 레코드면 목업처럼 `목록(…)에 없는 기회입니다` 문구를 둔다.
- **FE-03c~e**: 남은 `--c-text-*` 적용(선택 행 이름, 탭, 오류 안내문, 위험 행위, tint 버튼, 강조 금액)은 목업 `crm-ext.css` §2를 `.p-app` 범위로 옮기면 된다.
- **FE-04**: `UserProvider initialUser`를 `/auth/me` 결과로 바꾸고, 로그아웃 버튼 두 곳(내비 하단·아바타 메뉴)을 연결한다. 권한 문자열(`PERM`)은 [가정]이다 — 백엔드 권한 시드와 맞춘다. 가짜 사용자 전환은 개발 모드 전용으로 남겨도 된다(운영 빌드 검사 있음).
- **FE-05**: §4.
