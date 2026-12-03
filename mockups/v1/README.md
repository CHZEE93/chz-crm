# CHZ CRM 정적 HTML 목업 (FE-01) — 1차, 구조 폐기

> **1차 목업, 구조 폐기 (2026-11-30).** 오너 피드백(색감·컨셉은 유지, 큐 열·이력 열·레일·하단 액션 바 구조는 CRM에 맞지 않음)에 따라 2차 목업(`../README.md`)으로 구조를 다시 짰다. 이 폴더는 비교용으로 보존하며 고치지 않는다.
> - 공용 자산 `../assets/pallet.css`·`crm-ext.css`·`theme.js`는 2차와 한 벌을 같이 쓴다. 1차에만 있던 레이아웃 규칙(대상 목록 232 + 작업면 열 + 레일 + 1281–1439 내비 접힘)은 `assets/v1.css`로 분리했고, 1차 동작 스크립트는 `assets/mock.js`·`assets/accept.js`에 그대로 있다.
> - 아래 본문의 경로(`mockups/tools/…`, `screenshots/`)는 이제 `mockups/v1/tools/…`, `mockups/v1/screenshots/`를 뜻한다. `node mockups/v1/tools/interact.cjs` 등으로 그대로 실행된다. 토큰 대비 계산(`contrast.mjs`)은 2차 `mockups/tools/`에 합쳤다.

구현(FE-02 이후) 전에 오너에게 화면 방향을 보여 주기 위한 **빌드 도구 없는 정적 목업**이다. 라이트·다크 두 테마로 볼 수 있다. 회사·사람·금액은 모두 가상 데이터이며 새로고침하면 처음 상태로 돌아간다.

- 근거 문서: `docs/ux/design-system-mapping.md`(§2–§4, §10, §11), `docs/ux/screen-spec-draft.md`(§1, §4–§7, §11), `docs/architecture/phase2-foundation-tasks.md`(FE-01)
- 디자인 스킬: `CHZEE93/CHZ_SKILLS` `Web_Design_Pallet/` @ `dfa09e815d7250a78b20f3b7de0d95b740849c73`

## 여는 방법

서버·빌드·CDN이 필요 없다. 아래 HTML 파일을 브라우저(Chrome·Edge 최신)로 바로 연다. 화면끼리는 왼쪽 내비로 이어진다.

| URL 매개변수 | 뜻 |
|---|---|
| `?theme=light` · `?theme=dark` · `?theme=system` | 테마를 직접 지정(브라우저 저장값보다 우선). 없으면 저장값 → 시스템 설정 순 |
| `?slot=ref` · `memo` · `task` · `log` | 작업면에서 레일 패널(참고·메모·Task·변경 이력)을 연 상태로 시작 |
| `quotation-editor.html?state=draft\|pending\|approved\|sent\|accepted` | 견적 상태별 화면 |
| `accounts-grid.html?preview=1` | 요약 보기 행(대성기계(주))의 미리보기를 연 상태로 시작 |

테마 전환은 화면 오른쪽 위 **아바타 메뉴 → 화면 테마 `시스템 설정 따름 | 라이트 | 다크`**. `<html data-theme>`와 `color-scheme`이 함께 바뀌고 선택은 이 브라우저에 저장된다(`localStorage` 키 `chz-crm-theme`). 페이지 사이를 옮길 때 URL의 `?theme=`는 유지된다.

## 화면 목록

| 파일 | 화면 | 볼 것 |
|---|---|---|
| `opportunity-workspace.html` | 영업기회 작업면 (screen-spec §5) | 내비 160 + 대상 목록 232(단계별 그룹) + 작업면(요약 바 · 활동 이력 · 카드 스택 · 참고 · 메모 · 레일 · 하단 액션 바). 큐 행 클릭 → 이동 메뉴(첫 항목 `열기`). 액션 바 `[협상 ⌄][▶ 단계 이동]` 드롭업(역행은 사유 다이얼로그, 맨 아래 `실패 처리`, 성공 안내 한 줄). `실패 처리` → 견적 철회와 함께 확정하는 다이얼로그. `고객 수락 기록` 바로가기, `✏ 활동 기록` 모달 |
| `quotation-editor.html` | 견적 작업면 (§7) | 개정 이력 열, 품목 편집 표(열 제목, 밑줄형 입력, 세율 읽기 전용), 합계 박스, 상태별 액션 바. 오른쪽 위 **목업 전용** 선택으로 상태·보는 사람을 바꾼다. `발송됨`에서 `▶ 고객 수락 기록` 모달(증빙 참조는 한 줄 문자열) |
| `accounts-grid.html` | 고객사 전체 폭 그리드 (§6) | 필터 줄, 표(정렬·열 필터 표시, 행 hover 액션), 페이지네이션. 다른 담당자 소유 행에 `요약 보기` 칩, 클릭하면 요약 보기 미리보기 |
| `opportunity-kanban.html` | 영업기회 Kanban (§4.2) | 진행 단계 열만, 열 머리에 건수·예상 공급가액 합계. 카드 클릭 = 열기, `⋯`·우클릭·`Shift+F10` = 이동 메뉴, 드래그 이동(역행은 사유 다이얼로그) |
| `states.html` | 화면 상태 5종 | 로딩·빈 화면·검색 결과 없음·오류·성공(토스트). 각 영역에 `data-state`·`role`·`aria-busy` |

대시보드 대신 Kanban을 고른 이유: Kanban은 스킬에 없는 확장 컴포넌트라(design-system-mapping §3.3) 오너 확인 가치가 크다.

## 파일 구성

```
mockups/
  assets/pallet.css   스킬 원본 무수정 복사 (아래 해시)
  assets/crm-ext.css  스킬에 없는 것만 c- 접두사. 색은 var(--p-*)·--c-*만
  assets/theme.js     테마 초기화(<head>에서 CSS보다 먼저) + 3가지 선택
  assets/mock.js      메뉴·모달(포커스 가둠, Esc, 포커스 복귀)·토스트·세그먼트·레일 동작
  assets/accept.js    고객 수락 기록 모달(두 화면이 같이 씀)
  tools/contrast.mjs  명도 대비 계산 (node mockups/tools/contrast.mjs)
  tools/*.cjs         Playwright 점검 스크립트(스크린샷·상호작용·폭 구간)
  screenshots/        1440×900 기준 라이트·다크
```

## pallet.css 원본 대조

| 항목 | 값 |
|---|---|
| 원본 | `CHZEE93/CHZ_SKILLS` `Web_Design_Pallet/assets/pallet.css` @ `dfa09e815d7250a78b20f3b7de0d95b740849c73` |
| GitHub contents API의 blob SHA | `4bb3c3a05ab92c4426c0918f946621eb289b52ff` |
| 복사본 `git hash-object` | `4bb3c3a05ab92c4426c0918f946621eb289b52ff` (일치) |
| SHA-256 (원본 내려받기 · 복사본) | `df8665cfe84a7b6c6a03eb37c5ea8c0d291cf933dfb20c2c735b7943e4d42741` (일치) |

`mockups/.gitattributes`에 `assets/pallet.css -text`를 두어 Windows의 `core.autocrlf`가 줄바꿈을 바꾸지 않게 했다.

## 작업면 폭 구간 (문서 오류 정정에 따른 구현)

screen-spec §11의 폭 표는 열 폭 합계와 맞지 않는다(1440에서 이력·카드·참고·레일을 모두 두면 카드 열이 약 410). Frontend 확인(2026-11-30)에 따라 기준을 **스킬 §8 "보조 열은 레일로 접히고 작업(카드) 열 640 이상"**으로 두고 아래처럼 구현했다. 경계값은 `내비 + 목록 232 + 바깥 여백·거터 32 + 고정 열 + 640`으로 계산했다.

| 화면 폭 | 내비 | 상시 열 | 참고·메모 |
|---|---|---|---|
| ≥ 1910 | 160 | 이력 300 · 카드 · 참고 260 · 메모 230 · 레일 48 | 상시 (레일은 메모 슬롯 내용 교체) |
| 1680–1909 | 160 | 이력 300 · 카드 · 참고 260 · 레일 | 메모·Task·변경 이력은 레일에서 참고 자리로 |
| 1440–1679 | 160 | 이력 300 · 카드 · 레일 | 레일 버튼으로 오른쪽에 덮어 여는 패널(떠 있는 레이어, 그림자 있음). 한 번에 하나, `Esc`·`✕`로 닫힘 |
| 1280–1439 | 56 | 이력 240 · 카드 · 레일 | 위와 같음 |
| ≤ 1279 | — | 구현하지 않음 — FE-03c~e 인수 조건으로 이관(QA D01) | — |

Frontend가 제시한 경계(1660·1900)에서는 카드 열이 628·638로 640에 못 미쳐 1680·1910으로 옮겼다. 스킬 `pallet.css`는 1280 이하에서만 내비를 56으로 접으므로, 1281–1439에서도 접히도록 `crm-ext.css`에서 `.p-app`의 열 정의만 바꿨다(`--p-nav-w`는 재정의하지 않음).

**실측(Chromium, Playwright, 2026-11-30)** — 카드 열(`.c-main-col`) 폭, 두 작업면 모두 같다. 모든 화면에서 가로 스크롤 없음.

| 폭 | 1280 | 1281 | 1439 | 1440 | 1679 | 1680 | 1909 | 1910 | 1920 |
|---|---|---|---|---|---|---|---|---|---|
| 카드 열(px) | **672** | 673 | 831 | **668** | 907 | 648 | 877 | 648 | **658** |
| 참고 / 메모 상시 | – / – | – / – | – / – | – / – | – / – | ○ / – | ○ / – | ○ / ○ | ○ / ○ |

고객사 그리드·Kanban·상태 화면도 1280·1440·1920에서 가로 스크롤이 없다.

## 스킬에 없는 확장 (crm-ext.css, `c-` 접두사)

| 확장 | 근거 |
|---|---|
| 글자색 변수 `--c-text-link` · `--c-text-selected` · `--c-text-outline` · `--c-text-error` · `--c-text-danger-action` (라이트·다크 두 벌) | mapping §11.2 C |
| **`--c-text-accent`(추가, 채택)** — 합계 박스 강조 금액 `.p-dl .amt.accent`(스킬 `--p-primary-strong`, 박스 위 3.74) | §11.2 표에 없던 경우. 라이트 `--p-focus`, 다크 `--p-primary-strong` |
| **`--c-text-tint`(추가, 채택)** — tint 버튼 `.p-btn.tint` 글자(배경 `--p-info-bg`). `--p-focus`는 이 배경에서 4.22라 미달 | 라이트 `--p-text`(10.93), 다크 `--p-primary-strong`(6.68). 목업 화면에서는 아직 쓰지 않음 |
| 대비 보정 범위 `<body class="c-aa">` — 링크·선택·아웃라인·위험 행위·오류 글자색, `--p-text-3`로 정의된 읽는 글자(`.p-empty span`, `.p-empty-row`, `.p-count`, `.p-order .code`) → `--p-text-2`, 트랙·tint·보조 표면 위 보조 글자 → `--p-text` | §11.2 A·C |
| 위험 행위 표기: 글자는 본문 색, 빨강은 버튼 테두리 또는 글자 앞 `⚠` 아이콘(`.p-link.danger`, `.p-menu-item.danger`, `.p-btn.danger`) | §11.2 적용 규칙 |
| 상태 식별: `data-state`(상태 종류 `loading` · `empty` · `no-results` · `error` · `success`, 고유하지 않아도 됨) + `data-state-region="<영역 이름>"`(영역 구분) | screen-spec §1, Q05 (2026-11-30 결정) |
| 세그먼트를 라디오 그룹(`role=radio` + `aria-checked`)으로 쓰는 스타일 | mapping §10.3 접근성 |
| 아바타 메뉴 안 테마 선택(`.c-theme`) | §10.3 |
| 대상 목록 + 작업면 분할(`.c-split`, `.c-work`), 폭 구간별 열(`.c-work-cols`), 레일(`.c-rail`), 덮개 패널 | 스킬 `index.html` 예제 스타일 + §11 |
| 활동·개정 카드(`.c-act`), 라벨–값 목록(`.c-kv`), 카드 안 목록 행(`.c-line`) | 스킬 `index.html` `.visit` |
| 견적 품목 표(`.c-items`: 열 제목, 밑줄형 숫자 입력 `.c-uin`, 오른쪽 정렬), 합계 박스 배치 | mapping §3.6, 오너 결정 §8-4 |
| 필터 줄(`.c-filters`), 페이지네이션(`.c-pager`), sticky 표 머리 | mapping §3.1–3.2 |
| Kanban(`.c-board`, `.c-kcol`, `.c-kcard`): 열·카드 그림자 없음, 드래그 중 카드만 그림자, 놓을 열에 파랑 2px 링 | mapping §3.3 |
| 버튼 안 스피너(`.c-spin`), 액션 바 위 오류 한 줄(`.c-err-line`), 제자리 토스트(`.p-toast.c-static`, 상태 화면 전용) | mapping §4.3 |
| 단가 수정됨 주황 글자(`.c-tag-orange`) | mapping §3.6 |

## 스킬과 다른 점 (pallet.css 원본은 그대로, crm-ext.css에서 덮어씀)

토큰(`--p-*`) 값은 바꾸지 않고, 컴포넌트 규칙만 `body.c-aa` 범위에서 덮어쓴다.

| 스킬 원본 | 목업 | 이유 |
|---|---|---|
| 링크·선택 행 이름·활성 내비/탭·아웃라인 버튼 글자 `--p-link` / `--p-primary-strong` | `--c-text-link` · `--c-text-selected` · `--c-text-outline` (라이트 `--p-focus`) | §11.2 C — 라이트 4.5:1 |
| tint 버튼 글자 `--p-primary-strong` | `--c-text-tint` (라이트 `--p-text`) | 버튼 글자 4.5:1 (오너 측 결정 2026-11-30) |
| 강조 금액 `.p-dl .amt.accent` `--p-primary-strong` | `--c-text-accent` | 박스 위 3.74 → 4.89 |
| 위험 행위(`.p-link.danger`, `.p-menu-item.danger`, `.p-btn.danger`) 빨강 글자 | 본문 색 글자 + 빨강 테두리 또는 앞 ⚠ | §11.2 적용 규칙 |
| 오류 안내(`.p-hint.err`, `.p-placeholder-err`, `.p-err`) 빨강 글자 | 본문 색 + 빨강 ⚠ | §11.2 C |
| 읽는 글자 `.p-empty span`, `.p-empty-row`, `.p-card-h .p-count`, `.p-order .code` = `--p-text-3`(2.42) | `--p-text-2` | §11.2 A 연장 (채택) |
| 세그먼트 글자 `--p-text-2`(트랙 위 4.28), tint·보조 표면 위 보조 글자 | `--p-text` | §11.2 A |
| **행 hover 배경** `.p-row2:hover`, `.p-table tbody tr:hover` = `--p-surface-sub`(보조 글자 4.46) | `--p-surface-box`(4.55). 선택 행은 tint 유지 | §11.2 A (채택) |
| 내비 접힘 ≤ 1280 | ≤ 1439 (`.p-app` 열 정의만 변경) | 폭 구간 표 |
| 내비 하단 문구 기본 줄바꿈 | `word-break: keep-all`(어절 단위) | 한국어 줄바꿈 |
| 내비 하단 문구 `--p-text-3`(2.42) | `--p-text-2`(4.83) | QA D03 |
| 아바타 이니셜 글자 `#6A54B8`·`#3F6FB0`·`#B04870`(라이트 4.47 · 3.57 · 3.77) | 라이트 `--p-text`(10.22 · 9.39 · 9.67). 다크는 스킬 원본 유지(8.05 · 7.52 · 8.11) | QA D03 — 담당자 이니셜은 사람을 식별하는 글자라 예외가 아님 |
| 보조 표면 위 고스트 버튼(`✕`)·선택 카드 위 `⋯` = `--p-text-2`(4.46) | `--p-text` | 렌더링 전수 검사에서 발견 |
| `hidden` 속성이 `.p-field`·`.p-banner-err`의 `display`에 짐 | `.c-aa [hidden] { display: none !important }` | 숨긴 필드가 보이는 문제 |

## 명도 대비 (node mockups/tools/contrast.mjs)

`pallet.css`·`crm-ext.css`의 실제 토큰 값으로 WCAG 2.x 대비를 계산한 결과다(2026-11-30 실행, 종료 코드 0). 브라우저 렌더링 측정이 아니라 토큰 값 계산이다. 구분 C = 글자색 교체(`--c-*`), A = 본문·보조 글자 규칙, X = 승인된 예외(기록만), N = 참고(쓰지 않는 조합 확인).

| 구분 | 조합 | 라이트 | 다크 | 판정 |
|---|---|---|---|---|
| C | 링크 `--c-text-link` / 표면 | 5.19 (#256BCB / #FFFFFF) | 8.69 | 통과 |
| C | 링크 `--c-text-link` / 박스 | 4.89 (#256BCB / #F7F8FA) | 7.31 | 통과 |
| C | 링크 `--c-text-link` / 보조 표면 | 4.79 (#256BCB / #F3F6FB) | 7.95 | 통과 |
| C | 링크 `--c-text-link` / tint | 4.79 (#256BCB / #EEF7FE) | 6.33 | 통과 |
| C | 선택 행 이름 `--c-text-selected` / tint | 4.79 (#256BCB / #EEF7FE) | 6.90 | 통과 |
| C | 활성 내비·탭 `--c-text-selected` / 표면 | 5.19 (#256BCB / #FFFFFF) | 9.47 | 통과 |
| C | 아웃라인 버튼 `--c-text-outline` / 표면 | 5.19 (#256BCB / #FFFFFF) | 9.47 | 통과 |
| C | 오류 안내 `--c-text-error` / 표면 | 13.44 (#2B2F36 / #FFFFFF) | 8.55 | 통과 |
| C | 오류 안내 `--c-text-error` / 오류 배경 | 11.16 (#2B2F36 / #F9E6E2) | 6.76 | 통과 |
| C | 위험 행위 `--c-text-danger-action` / 표면 | 13.44 (#2B2F36 / #FFFFFF) | 8.55 | 통과 |
| C | 강조 금액 `--c-text-accent` / 박스 (추가) | 4.89 (#256BCB / #F7F8FA) | 7.96 | 통과 |
| C | tint 버튼 글자 `--c-text-tint` / `--p-info-bg` (추가) | 10.93 (#2B2F36 / #DAE9FF) | 6.68 | 통과 |
| A | 아바타 이니셜(기본) — 라이트 `--p-text`, 다크 스킬 원본 | 10.22 (#2B2F36 / #E3DDF8) | 8.05 | 통과 |
| A | 아바타 이니셜(blue) | 9.39 (#2B2F36 / #C6D9F7) | 7.52 | 통과 |
| A | 아바타 이니셜(pink) | 9.67 (#2B2F36 / #F9D0DE) | 8.11 | 통과 |
| A | 내비 하단 문구 `--p-text-2` / 표면 | 4.83 | 8.55 | 통과 |
| N | 아바타 이니셜 스킬 원본 글자색(기본 · blue · pink) | 4.47 · 3.57 · 3.77 | 8.05 · 7.52 · 8.11 | 라이트 미달 → 덮어씀 |
| N | 아바타 연초록 `#D6F0E0`(tokens.md에만 있고 CSS 미정의) / 본문 색 | 11.14 | — | 다크 값 없음(쓰지 않음) |
| A | 본문 `--p-text` / 표면 | 13.44 | 13.51 | 통과 |
| A | 본문 `--p-text` / 캔버스 | 11.39 | 15.41 | 통과 |
| A | 본문 `--p-text` / 보조 표면 | 12.41 | 12.36 | 통과 |
| A | 본문 `--p-text` / 트랙(세그먼트) | 11.88 | 10.11 | 통과 |
| A | 본문 `--p-text` / tint | 12.40 | 9.85 | 통과 |
| A | 보조 `--p-text-2` / 표면 | 4.83 | 8.55 | 통과 |
| A | 보조 `--p-text-2` / 박스 | 4.55 | 7.19 | 통과 |
| A | 보조 `--p-text-2` / 행 hover(`--p-surface-box`로 덮어씀) | 4.55 | 7.19 | 통과 |
| N | 아웃라인 글자색 `--c-text-outline` / `--p-info-bg` | 4.22 | 6.68 | 미달 → tint 버튼에는 `--c-text-tint` |
| N | 보조 `--p-text-2` / 보조 표면 · 트랙 · tint | 4.46 · 4.28 · 4.46 | 7.83 · 6.40 · 6.23 | 미달 → 이 배경에서는 본문색 사용 |
| N | 흐린 `--p-text-3` / 표면 | 2.42 | 6.59 | 미달 → 읽는 글자에 쓰지 않음 |
| N | 링크색 `--c-text-link` / 캔버스 | 4.40 | 9.91 | 미달 → 링크를 캔버스에 두지 않음(Kanban 필터 줄은 흰 띠 위) |
| N | 토스트 글자 / 토스트 · 되돌리기 링크(고정 `#9CC4FF`) / 토스트 | 11.35 · 6.35 | 10.64 · 5.96 | 통과(참고) |

필수(C·A) 미달 0건. 다크 테마는 위 조합 전부 4.5 이상이다. 아바타 기본·blue·pink는 스킬이 정의한 아바타 배경 전부다(`.sm`은 크기만 다르고 색이 같다).

## 렌더링 값 전수 대비 검사 (node mockups/tools/render-contrast.cjs)

토큰 조합 계산만으로는 고정 색(아바타)과 `--p-text-3` 직접 사용(내비 문구)을 놓쳤다(QA D03). 그래서 실제 화면에서 **보이는 모든 텍스트 노드와 입력 값·placeholder**의 계산된 글자색과, 투명 배경이면 조상으로 올라가며 합성한 실제 배경색으로 대비를 다시 쟀다. 다른 레이어에 가려진 글자(모달 뒤)는 제외한다. 큰 글자(24px 이상, 또는 18.66px 이상 굵게)는 3:1, 보조 기술에서 숨긴 기호 하나짜리 아이콘(`⚠` 등)은 비텍스트 기준 3:1(WCAG 1.4.11)로 본다.

- 실행: 2026-11-30, Chromium(Playwright), 29개 상황(5화면 기본 + 메뉴·모달·덮개 패널·견적 상태별·검증 오류·1920 등) × 라이트·다크 = 58회, 텍스트·입력 5,834개.
- **다크: 미달 0건.**
- 라이트: 처음 실행에서 예외 아닌 미달 5묶음 → 처리 후 **0묶음**.
  - `✕`(메모 덮개의 고스트 버튼, 보조 표면 위 4.46), `⋯`(선택된 Kanban 카드 위 4.46) → `--p-text`로 고침.
  - 빨강 `⚠` 아이콘 3곳(3.25 · 3.91) → `aria-hidden` 장식 아이콘이라 비텍스트 3:1 기준으로 통과. 판정 규칙을 스크립트에 넣었다.
- 남은 라이트 미달은 모두 승인 예외다(아래 표, 스크립트 출력 그대로).

| 테마 | 분류 | 글자 예 | 요소 | 글자 / 배경 | 대비 | 위치 |
|---|---|---|---|---|---|---|
| 라이트 | 비활성 컨트롤 | `2026-12-03` | `.p-input` | #A0A7B4 / #EFF1F5 | 2.14 (기준 4.5) | opportunity-workspace·활동 기록 모달 |
| 라이트 | 비활성 컨트롤 | `지은솔` | `.p-select` | #A0A7B4 / #EFF1F5 | 2.14 (기준 4.5) · 반투명 조상 | opportunity-workspace·활동 기록 모달 |
| 라이트 | 상태 글자 | `지남`, `작성중`, `ERP 요청 대기` | `.p-st.wait` | #F0A030 / #FFFFFF | 2.15 (기준 4.5) | opportunity-workspace·기본, opportunity-workspace·참고 덮개 외 11 |
| 라이트 | Primary 버튼 글자 | `▶ 단계 이동`, `▶ 승인 요청`, `▶ 승인` | `.p-btn.primary` | #FFFFFF / #5A9DFC | 2.74 (기준 4.5) | opportunity-workspace·기본, opportunity-workspace·큐 행 메뉴 외 6 |
| 라이트 | Primary 버튼 글자 | `✏` | `.p-btn.primary.icon` | #FFFFFF / #5A9DFC | 2.74 (기준 4.5) | opportunity-workspace·메모 덮개, opportunity-workspace·1920 전체 열 외 1 |
| 라이트 | 상태 칩 | `활성`, `수락됨` | `.p-chip.success` | #1F9D8C / #D8F0EC | 2.81 (기준 4.5) | opportunity-workspace·참고 덮개, opportunity-workspace·1920 전체 열 외 2 |
| 라이트 | 상태 글자 | `단가 수정됨` | `.c-item-tag.c-tag-orange` | #E8792B / #FFFFFF | 2.92 (기준 4.5) | quotation-editor·기본, quotation-editor·승인대기·관리자 외 3 |
| 라이트 | 비활성 컨트롤 | `확인`, `기록`, `수락 기록` | `.p-btn.strong` | #6B7280 / #BDD7FB | 3.29 (기준 4.5) | opportunity-workspace·실패 처리 모달, opportunity-workspace·활동 기록 모달 외 4 |
| 라이트 | 비활성 컨트롤 | `▶ 승인 요청`, `▶ 발송 기록` | `.p-btn.primary` | #6B7280 / #BDD7FB | 3.29 (기준 4.5) | quotation-editor·검증 오류(수량 0), states·기본 외 1 |
| 라이트 | 상태 글자 | `제안`, `발송됨`, `승인대기` | `.p-st.doing` | #347DEB / #EEF7FE | 3.67 (기준 4.5) | opportunity-workspace·기본, opportunity-workspace·참고 덮개 외 7 |
| 라이트 | 상태 칩 | `지연` | `.p-chip.request` | #E5484D / #FFFFFF | 3.91 (기준 4.5) | opportunity-workspace·기본, opportunity-workspace·참고 덮개 외 5 |
| 라이트 | Primary 버튼 글자 | `수락 기록` | `.p-btn.strong` | #FFFFFF / #347DEB | 3.98 (기준 4.5) | quotation-editor·수락 모달(오류 표시) |
| 라이트 | 상태 칩 | `세림전자`, `개정 2` | `.p-chip.info` | #3F6FB0 / #DAE9FF | 4.15 (기준 4.5) | opportunity-workspace·기본, opportunity-workspace·참고 덮개 외 10 |
| 라이트 | 상태 칩 | `Lead에서`, `철회됨`, `요약 보기` | `.p-chip.gray` | #6B7280 / #EFF1F5 | 4.28 (기준 4.5) | opportunity-workspace·기본, opportunity-workspace·참고 덮개 외 13 |
| 라이트 | 상태 칩 | `검증 오류 1` | `.p-chip.check` | #C2410C / #FDEBDF | 4.47 (기준 4.5) | quotation-editor·검증 오류(수량 0) |

한계: hover·focus 같은 일시 상태, 그라데이션 배경, 반투명 조상(`opacity`)은 합성하지 않는다(발견 시 표에 표시). 표의 "반투명 조상"은 비활성 입력 묶음이며 예외 분류에 영향이 없다.

### 대비 예외 목록 (스킬 원본 유지, 오너 승인 2026-11-30)

| 예외 | 라이트 대비 | 다크 대비 | 보완 |
|---|---|---|---|
| Primary 버튼 글자 (`--p-primary` / `-strong` 위 흰 글자) | 2.74 / 3.98 | 8.18 / 9.57 | 라이트에만 해당 |
| 상태 글자: 대기 `--p-wait`(`지남`, `작성중`, `ERP 요청 대기`) · 주황 `--p-orange`(`단가 수정됨`) | 2.15 · 2.92 | 9.07 · 8.52 | 항상 글자로 상태를 쓴다 |
| 상태 칩: 진행(파랑 tint) · 성공(청록) · 실패(연분홍) · 지연(빨강 아웃라인) · 분류(정보 칩) · 회색 칩(`철회됨`, `요약 보기`, `Lead에서`) · 점검(살구, `검증 오류 n`) | 3.67 · 2.81 · 3.25 · 3.91 · 4.15 · 4.28 · 4.47 | 6.90 · 6.88 · 6.76 · 8.55 · 7.34 · 6.40 · 8.12 | 칩 안 글자로 상태를 읽을 수 있다 |
| placeholder | 4.83 (스킬이 `--p-text-2`로 지정해 실제로는 통과) | 8.55 | 필요한 정보는 placeholder에 두지 않는다(라벨은 항상 입력 위) |
| 비활성 컨트롤(비활성 입력·셀렉트 `--p-text-3` on `--p-track`, 비활성 주 버튼 `--p-text-2` on `--p-primary-disabled`) | 2.14 · 3.29 | — (다크 미달 없음) | WCAG가 비활성 컨트롤을 대비 요구에서 제외. 비활성 사유는 옆 힌트 글자로 쓴다 |

글자가 아닌 요소(참고): 입력 테두리 `--p-line`은 표면 대비 1.23(라이트)·1.79(다크)로 컨트롤 경계 3:1 권고에 못 미친다(스킬의 1px 옅은 선 규칙 그대로).

## pallet.css 고정 색 잔여분 (FE-02·FE-05 전달)

`pallet.css`에 색이 직접 적힌 곳 중 다크 묶음이 덮는지 확인한 결과다(소스 대조 + 다크 화면 확인).

| 위치 | 고정 값 | 다크에서 | 메모 |
|---|---|---|---|
| `.p-input:focus` 포커스 링 | `rgba(90,157,252,.25)` | **덮지 않음** | 다크 표면에서 링이 흐리게 보이지만 식별 가능 |
| `.p-seg button[aria-pressed]` 그림자 | `rgba(30,40,70,.12)` | **덮지 않음** | 다크에서 거의 보이지 않음. 이 목업은 라디오 그룹 스타일(`aria-checked`)에 1px `--p-line` 테두리를 썼다 |
| `.p-input.under` 돋보기 아이콘(SVG data URI) | stroke `#A0A7B4` | **덮지 않음** | 다크 표면에서도 보이지만 토큰을 따르지 않음 |
| `.p-toast` 글자 | `#fff` | **덮지 않음** | 다크 토스트(`#2D4054`) 위 10.6:1이라 문제는 없음 |
| `.p-toast button`(되돌리기) | `#9CC4FF` | **덮지 않음** | 다크 토스트 위 5.96:1 |
| `.p-st.doing` 테두리 | `#CFE3FD` | 뒤쪽 공통 규칙이 **두 테마 모두** `--p-line`으로 덮음 | 라이트에서도 스킬 의도값(`#CFE3FD`)과 달라진다(스킬 내부 불일치) |
| `.p-group-h`, `.p-order:hover`, `.p-dl>div.sub` | `#FAFBFC` | 공통 규칙이 두 테마 모두 `--p-surface-box`로 덮음 | 라이트 값이 `#FAFBFC` → `#F7F8FA`로 바뀐다 |
| `.p-row2:hover`, `.p-table tbody tr:hover` | `#FAFCFF` | 공통 규칙이 두 테마 모두 `--p-surface-sub`로 덮음 | 그대로면 라이트 hover 배경 위 `--p-text-2`가 4.46 → 목업은 `.c-aa`에서 `--p-surface-box`로 덮어씀(위 "스킬과 다른 점") |
| `.p-avatar` 3색 | 고정 값 | 덮음 | 라이트 글자색은 대비 미달이라 `.c-aa`에서 `--p-text`로 덮어씀(QA D03) |
| `.p-chip.done`, `.p-chip.check`, `@keyframes p-flash`, `.p-btn.primary/strong` 글자 | 고정 값 | 덮음 | — |
| `.p-slot*`, `.mini`, `#theme-toggle` | — | — | 예제 전용, CRM에서 쓰지 않음 |

## 초점 복귀 (QA D06)

메뉴·모달·확인 다이얼로그·덮개 패널을 닫으면 초점이 그것을 연 요소(행·카드·버튼)로 돌아간다(`assets/mock.js`).

- 연 요소가 다시 그려져 사라졌으면 같은 대상의 새 요소(`data-focus-key`, 예: `opp:OP-0410`)로 보낸다. 이동으로 다른 그룹·열로 옮겨졌으면 옮겨진 행·카드로 간다.
- 대상 자체가 없어졌으면(실패 처리로 빠진 행·카드, 상태가 바뀌어 사라진 버튼) 원래 속했던 영역(`data-focus-region`: 큐 그룹, Kanban 열, 액션 바)의 첫 초점 요소로, 없으면 그 영역으로 보낸다.
- 메뉴 항목을 실행해 메뉴가 닫히면(초점이 메뉴 안에 있었으면) 연 요소로 돌아가고, 이어서 모달이 열리면 그 모달은 메뉴를 연 요소를 복귀 대상으로 기억한다.
- `interact.cjs`에 경로별 검사 55개(Esc · ✕ · 취소 · 확인/실행 각각)를 넣었다. 결과는 "검증 방법" 참고.

## 알려진 한계

- 다음은 이 목업에서 구현하지 않으며 **FE-03c~e의 인수 조건으로 이관**되었다(QA 결함 D01, D02, D04, D05, N01): 1279px 이하 좁은 작업면 배치, 1099px 이하 견적 품목 표 읽기 전용과 안내 문구, 재조회·검색 결과 없음 상태 전환과 견적 합계 영역의 role·live 속성, 그리드 페이지네이션과 맥락 보존, Kanban 서버 거부 시 복구와 큐 필터·정렬 보존.
- Pretendard 웹폰트를 넣지 않았다(CDN·파일 없음). 스킬 글꼴 목록의 대체 글꼴(Windows에서는 시스템 한글 글꼴)로 보인다.
- 금액 계산: 실제 화면은 서버 계산 API 결과를 표시한다(ADR-008). 목업은 그 응답을 흉내 내려고 정수로 계산하고 300ms 뒤 갱신한다.
- 목업 범위 밖: 홈·Lead·Task 화면, 고객사 작업면(그리드 행 클릭은 선택 표시만, 요약 보기 행은 미리보기), Kanban의 `라인 증설` 외 카드 열기, 테이블 보기, 필터·검색 실제 동작, 메모 저장, 서버 거부·충돌 응답 흐름(상태 화면에 표시 예만 있음).
- 키보드: 메뉴 화살표 이동, 모달 포커스 가둠·`Esc`, `Shift+F10` 카드 메뉴, 초점 복귀(아래)는 넣었지만 Tab 순서 등 전 화면 키보드 점검은 하지 않았다. 스크린 리더로 읽어 보지 않았다(아바타 이름 전달은 `aria-label` 속성 값만 확인).
- 견적 작업면의 상태·보는 사람 선택은 **목업 전용** 조작이며 실제 화면에는 없다.
- 영업기회 작업면의 Q-0098은 `발송됨`, 견적 작업면의 기본 상태는 `작성중`이다(품목 편집을 보여 주기 위해). `?state=sent`로 열면 두 화면이 맞는다.

## 검증 방법

```
node mockups/tools/contrast.mjs                         # 대비 계산
npm i playwright                                         # 아래 스크립트용(저장소에는 넣지 않음)
node mockups/tools/shot.cjs <출력 폴더> opportunity-workspace.html opportunity-workspace 1440 900
node mockups/tools/interact.cjs                          # 상호작용·초점 복귀 105항목
node mockups/tools/render-contrast.cjs                   # 렌더링 값 전수 대비 검사(예외 아닌 미달이 있으면 종료 코드 1)
node mockups/tools/sweep.cjs                             # 폭 구간 실측
```

설치된 Chromium을 쓰려면 `PW_CHROMIUM` 환경 변수에 실행 파일 경로를 넣는다.
