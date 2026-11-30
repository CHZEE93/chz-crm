# FE-03a 셸 확인 (자동 생성 — scripts/shell-check.mjs)

- 생성: 2026-11-30T11:59:29.361Z · 운영 빌드(dist) · 경로 /accounts · 높이 900
- 콘솔 오류·경고: 0건
- 기대: ≥1440 내비 160, 721–1439 내비 56(아이콘), ≤720 상단 가로 메뉴(pallet.css). 가로 스크롤 없음. 활성 내비·아웃라인 버튼 글자 = --c-text-*
- 판정: 모두 통과

## 폭 × 테마

| theme | width | data-theme | 내비 폭 | 내비 방향 | 활성 내비 글자 | --c-text-selected | 활성 내비 글자 = --c-text-selected | 아웃라인 버튼 글자 | 아웃라인 = --c-text-outline | 메뉴 이름 보임 | 상단바 높이 | 가로 스크롤 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| light | 1920 | light | 160x900 | column | 고객사 rgb(37, 107, 203) | rgb(37, 107, 203) | true | rgb(37, 107, 203) | true | true | 56 | false |
| light | 1440 | light | 160x900 | column | 고객사 rgb(37, 107, 203) | rgb(37, 107, 203) | true | rgb(37, 107, 203) | true | true | 56 | false |
| light | 1439 | light | 56x900 | column | 고객사 rgb(37, 107, 203) | rgb(37, 107, 203) | true | rgb(37, 107, 203) | true | false | 56 | false |
| light | 1281 | light | 56x900 | column | 고객사 rgb(37, 107, 203) | rgb(37, 107, 203) | true | rgb(37, 107, 203) | true | false | 56 | false |
| light | 1280 | light | 56x900 | column | 고객사 rgb(37, 107, 203) | rgb(37, 107, 203) | true | rgb(37, 107, 203) | true | false | 56 | false |
| light | 721 | light | 56x900 | column | 고객사 rgb(37, 107, 203) | rgb(37, 107, 203) | true | rgb(37, 107, 203) | true | false | 56 | false |
| light | 720 | light | 720x47 | row | 고객사 rgb(37, 107, 203) | rgb(37, 107, 203) | true | rgb(37, 107, 203) | true | true | 49 | false |
| dark | 1920 | dark | 160x900 | column | 고객사 rgb(166, 205, 255) | rgb(166, 205, 255) | true | rgb(166, 205, 255) | true | true | 56 | false |
| dark | 1440 | dark | 160x900 | column | 고객사 rgb(166, 205, 255) | rgb(166, 205, 255) | true | rgb(166, 205, 255) | true | true | 56 | false |
| dark | 1439 | dark | 56x900 | column | 고객사 rgb(166, 205, 255) | rgb(166, 205, 255) | true | rgb(166, 205, 255) | true | false | 56 | false |
| dark | 1281 | dark | 56x900 | column | 고객사 rgb(166, 205, 255) | rgb(166, 205, 255) | true | rgb(166, 205, 255) | true | false | 56 | false |
| dark | 1280 | dark | 56x900 | column | 고객사 rgb(166, 205, 255) | rgb(166, 205, 255) | true | rgb(166, 205, 255) | true | false | 56 | false |
| dark | 721 | dark | 56x900 | column | 고객사 rgb(166, 205, 255) | rgb(166, 205, 255) | true | rgb(166, 205, 255) | true | false | 56 | false |
| dark | 720 | dark | 720x47 | row | 고객사 rgb(166, 205, 255) | rgb(166, 205, 255) | true | rgb(166, 205, 255) | true | true | 49 | false |

## 키보드 (처음부터 Tab 6번 → Shift+Tab 4번 → Enter)

| 테마 | 폭 | 포커스 순서(포커스 링) | Enter 후 활성 메뉴 | 통과 |
|---|---|---|---|---|
| light | 1920 | 홈(solid 2px) → 대시보드(solid 2px) → Lead(solid 2px) → 영업기회(solid 2px) → 고객(solid 2px) → 활동(solid 2px) | 대시보드 | true |
| light | 1280 | 홈(solid 2px) → 대시보드(solid 2px) → Lead(solid 2px) → 영업기회(solid 2px) → 고객(solid 2px) → 활동(solid 2px) | 대시보드 | true |
| dark | 1920 | 홈(solid 2px) → 대시보드(solid 2px) → Lead(solid 2px) → 영업기회(solid 2px) → 고객(solid 2px) → 활동(solid 2px) | 대시보드 | true |
| dark | 1280 | 홈(solid 2px) → 대시보드(solid 2px) → Lead(solid 2px) → 영업기회(solid 2px) → 고객(solid 2px) → 활동(solid 2px) | 대시보드 | true |

## 접힌 내비 (1280): 이름·툴팁

| 테마 | 확인 | 결과 | 통과 |
|---|---|---|---|
| light | 보이는 항목 수 / 이름(aria-label) 없는 항목 | 12 / 0 | true |
| light | 아이콘만(글자 숨김) 항목 | 12 | true |
| light | 마우스 올림 → 툴팁 | 대시보드 | true |
| light | 벗어남 → 툴팁 사라짐 | null | true |
| light | 키보드 포커스 → 툴팁 | Lead | true |
| light | Esc → 툴팁 사라짐(초점 유지) | null | true |
| dark | 보이는 항목 수 / 이름(aria-label) 없는 항목 | 12 / 0 | true |
| dark | 아이콘만(글자 숨김) 항목 | 12 | true |
| dark | 마우스 올림 → 툴팁 | 대시보드 | true |
| dark | 벗어남 → 툴팁 사라짐 | null | true |
| dark | 키보드 포커스 → 툴팁 | Lead | true |
| dark | Esc → 툴팁 사라짐(초점 유지) | null | true |

## 닫은 뒤 초점 복귀 (1440)

| 테마 | 메뉴 | 닫는 방법 | 닫은 뒤 초점 | 기대 | 통과 |
|---|---|---|---|---|---|
| light | 아바타 메뉴 | Esc | 사용자 메뉴: 지은솔 (화면 테마) | 사용자 메뉴: 지은솔 (화면 테마) | true |
| light | 아바타 메뉴 | 바깥 클릭(빈 본문) | 사용자 메뉴: 지은솔 (화면 테마) | 사용자 메뉴: 지은솔 (화면 테마) | true |
| light | 아바타 메뉴 | 항목 선택(개인 환경설정) | 사용자 메뉴: 지은솔 (화면 테마) | 사용자 메뉴: 지은솔 (화면 테마) | true |
| light | 내비 하위 메뉴(고객) | Esc(하위 항목에서) | 고객 | 고객 | true |
| light | 내비 하위 메뉴(고객) | 펼침 버튼으로 닫기 | 고객 | 고객 | true |
| light | 내비 하위 메뉴(고객) | 항목 선택(담당자, Enter) | 담당자 | 담당자 | true |
| dark | 아바타 메뉴 | Esc | 사용자 메뉴: 지은솔 (화면 테마) | 사용자 메뉴: 지은솔 (화면 테마) | true |
| dark | 아바타 메뉴 | 바깥 클릭(빈 본문) | 사용자 메뉴: 지은솔 (화면 테마) | 사용자 메뉴: 지은솔 (화면 테마) | true |
| dark | 아바타 메뉴 | 항목 선택(개인 환경설정) | 사용자 메뉴: 지은솔 (화면 테마) | 사용자 메뉴: 지은솔 (화면 테마) | true |
| dark | 내비 하위 메뉴(고객) | Esc(하위 항목에서) | 고객 | 고객 | true |
| dark | 내비 하위 메뉴(고객) | 펼침 버튼으로 닫기 | 고객 | 고객 | true |
| dark | 내비 하위 메뉴(고객) | 항목 선택(담당자, Enter) | 담당자 | 담당자 | true |

대비 전수 검사: [contrast.md](contrast.md) — 미달(예외 아님) 0건
