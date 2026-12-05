# 셸 글자 대비 전수 검사 (자동 생성 — scripts/shell-check.mjs)

- 생성: 2026-12-05T13:25:42.906Z · 운영 빌드(dist) · Chromium
- 방법: 화면에 그려진 모든 텍스트 노드(+ 빈 입력의 placeholder)의 **계산된 글자색**과 **실효 배경색**(조상 배경을 겹쳐 합성, 글자 불투명도·조상 opacity 반영)으로 WCAG 2 대비를 낸다. 토큰 조합 계산이 아니라 렌더링 값이라 `pallet.css` 고정 색도 잡힌다.
- 기준: 4.5:1 (24px 이상 또는 18.66px 이상 굵게는 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤.
- 결과: 검사 668건 · 기준 미달 25건 중 **예외 아님 0건**

## 화면별 요약

| 테마 | 화면 | 검사한 글자 | 최저 대비 | 기준 미달 | 그중 예외 아님 |
|---|---|---|---|---|---|
| light | 브레드크럼(/leads/L-0412, 1440) | 57 | 2.42 | 3 | 0 |
| light | 기본(/accounts, 1440) | 40 | 2.42 | 3 | 0 |
| light | 아바타 메뉴 | 50 | 2.42 | 3 | 0 |
| light | 없는 경로 | 18 | 4.55 | 0 | 0 |
| light | 권한 없음 | 17 | 4.55 | 0 | 0 |
| light | 브레드크럼(/leads/L-0412, 1280) | 44 | 2.42 | 3 | 0 |
| light | 접힌 내비(/accounts, 1280) | 28 | 2.42 | 5 | 0 |
| light | 접힌 내비 툴팁(마우스) | 29 | 2.42 | 5 | 0 |
| light | 브레드크럼(/leads/L-0412, 720) | 51 | 2.42 | 3 | 0 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 57 | 6.4 | 0 | 0 |
| dark | 기본(/accounts, 1440) | 40 | 6.59 | 0 | 0 |
| dark | 아바타 메뉴 | 50 | 6.59 | 0 | 0 |
| dark | 없는 경로 | 18 | 7.19 | 0 | 0 |
| dark | 권한 없음 | 17 | 7.19 | 0 | 0 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 44 | 6.4 | 0 | 0 |
| dark | 접힌 내비(/accounts, 1280) | 28 | 6.59 | 0 | 0 |
| dark | 접힌 내비 툴팁(마우스) | 29 | 6.59 | 0 | 0 |
| dark | 브레드크럼(/leads/L-0412, 720) | 51 | 6.4 | 0 | 0 |

## 기준 미달 목록 (예외 포함)

| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 크기/굵기 | 대비 | 기준 | 판정 |
|---|---|---|---|---|---|---|---|---|---|
| light | 브레드크럼(/leads/L-0412, 1440) | ‹ | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 1440) | › | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 1440) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #6B7280 | #EFF1F5 | 11px/600 | 4.28 | 4.5 | 예외: 상태 칩 |
| light | 기본(/accounts, 1440) | ＋ 신규 Lead | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 13px/600 | 2.74 | 4.5 | 예외: Primary 버튼 글자 |
| light | 기본(/accounts, 1440) | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 기본(/accounts, 1440) | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 아바타 메뉴 | ＋ 신규 Lead | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 13px/600 | 2.74 | 4.5 | 예외: Primary 버튼 글자 |
| light | 아바타 메뉴 | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 아바타 메뉴 | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 1280) | ‹ | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 1280) | › | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 1280) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #6B7280 | #EFF1F5 | 11px/600 | 4.28 | 4.5 | 예외: 상태 칩 |
| light | 접힌 내비(/accounts, 1280) | ＋ 신규 고객사 | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 13px/600 | 2.74 | 4.5 | 예외: Primary 버튼 글자 |
| light | 접힌 내비(/accounts, 1280) | 분류 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 13px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 접힌 내비(/accounts, 1280) | · 등록 없음 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 13px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 접힌 내비(/accounts, 1280) | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 접힌 내비(/accounts, 1280) | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 접힌 내비 툴팁(마우스) | ＋ 신규 고객사 | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 13px/600 | 2.74 | 4.5 | 예외: Primary 버튼 글자 |
| light | 접힌 내비 툴팁(마우스) | 분류 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 13px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 접힌 내비 툴팁(마우스) | · 등록 없음 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 13px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 접힌 내비 툴팁(마우스) | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 접힌 내비 툴팁(마우스) | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 720) | ‹ | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 720) | › | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 12px/600 | 2.42 | 4.5 | 예외: 비활성 컨트롤 |
| light | 브레드크럼(/leads/L-0412, 720) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #6B7280 | #EFF1F5 | 11px/600 | 4.28 | 4.5 | 예외: 상태 칩 |

## 전체 측정값

| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 대비 |
|---|---|---|---|---|---|---|
| light | 브레드크럼(/leads/L-0412, 1440) | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | Lead | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 1440) | 영업기회 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 로그아웃 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | Lead | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 브레드크럼(/leads/L-0412, 1440) | Lead | `nav.c-crumb > a` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/leads/L-0412, 1440) | › | `nav.c-crumb > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 확인용 회사(가상) | `nav.c-crumb > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | ‹ | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 브레드크럼(/leads/L-0412, 1440) | › | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 브레드크럼(/leads/L-0412, 1440) | 확인용 회사(가상) | `div.c-rh.c-rh-title > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #6B7280 | #EFF1F5 | 4.28 |
| light | 브레드크럼(/leads/L-0412, 1440) | 담당자 이름 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | — | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 출처 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | — | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 소유자 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 지은솔 | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 연락 수단 | `div.c-hide-sm > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | — | `div.c-hide-sm > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | ● | `button.c-step > span.c-ic` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 1440) | 신규 | `li > button.c-step` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 1440) | 현재 | `button.c-step > small` | #2B2F36 | #EEF7FE | 12.4 |
| light | 브레드크럼(/leads/L-0412, 1440) | 접촉중 | `li > button.c-step.c-future` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 적격 | `li > button.c-step.c-future` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 전환 | `li > button.c-step.c-end.c-end-open` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 개요 | `div.c-tabs > button` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/leads/L-0412, 1440) | 기본 정보 | `div.p-card-h > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 회사 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 확인용 회사(가상) | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 담당자 이름 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 전화 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 이메일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 출처 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 소유자 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 지은솔 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 상태 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 신규 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 등록일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 2026-01-01 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | 수정일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1440) | 2026-01-01 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 기본(/accounts, 1440) | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | Lead | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 기본(/accounts, 1440) | 영업기회 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 로그아웃 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | Lead | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 기본(/accounts, 1440) | Lead | `div.c-listhead > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 0건 | `div.c-listhead > span.c-count` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | ＋ 신규 Lead | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 2.74 |
| light | 기본(/accounts, 1440) | 상태: 진행 중 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 소유자 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 출처 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | ↻ | `div.c-filters > button.p-btn.icon` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 등록된 Lead가 없습니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 상단의 신규 Lead 버튼으로 등록해보세요. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 0 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 건 중 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | – | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 페이지당 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 50 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 건 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 기본(/accounts, 1440) | 1 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | / | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 1 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 기본(/accounts, 1440) | 등록된 Lead가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 기본(/accounts, 1440) | (placeholder) 회사명, 담당자 이름, 이메일로 검색 | `span.c-search-under > input.p-input.under.c-search` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | Lead | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 아바타 메뉴 | 영업기회 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 로그아웃 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | Lead | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 아바타 메뉴 | 지은솔 | `div.c-who > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 영업 담당자 | `div.c-who > span.p-hint` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | · | `div.c-who > span.p-hint` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 데모 기업(가상) | `div.c-who > span.p-hint` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 화면 테마 | `div.p-pop.c-user-menu > div.c-menu-h` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 시스템 설정 따름 | `div.p-seg > button` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 라이트 | `div.p-seg > button` | #2B2F36 | #EFF1F5 | 11.88 |
| light | 아바타 메뉴 | 다크 | `div.p-seg > button` | #2B2F36 | #EFF1F5 | 11.88 |
| light | 아바타 메뉴 | 개인 환경설정 | `div.p-pop.c-user-menu > a.p-menu-item` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 로그아웃 | `div.p-pop.c-user-menu > button.p-menu-item` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | Lead | `div.c-listhead > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 0건 | `div.c-listhead > span.c-count` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | ＋ 신규 Lead | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 2.74 |
| light | 아바타 메뉴 | 상태: 진행 중 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 소유자 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 출처 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | ↻ | `div.c-filters > button.p-btn.icon` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 등록된 Lead가 없습니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 상단의 신규 Lead 버튼으로 등록해보세요. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 0 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 건 중 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | – | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 페이지당 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 50 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 건 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 아바타 메뉴 | 1 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | / | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 1 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 아바타 메뉴 | 등록된 Lead가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 아바타 메뉴 | (placeholder) 회사명, 담당자 이름, 이메일로 검색 | `span.c-search-under > input.p-input.under.c-search` | #6B7280 | #FFFFFF | 4.83 |
| light | 없는 경로 | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | Lead | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 영업기회 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 없는 경로 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 로그아웃 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 찾을 수 없음 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 없는 경로 | 찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 없는 경로 | 목록으로 | `div.p-empty > a.p-link` | #256BCB | #FFFFFF | 5.19 |
| light | 없는 경로 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 권한 없음 | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | Lead | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 영업기회 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 권한 없음 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 로그아웃 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 사용자 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 권한 없음 | 이 화면을 볼 권한이 없습니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 브레드크럼(/leads/L-0412, 1280) | Lead | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 브레드크럼(/leads/L-0412, 1280) | Lead | `nav.c-crumb > a` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/leads/L-0412, 1280) | › | `nav.c-crumb > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | 확인용 회사(가상) | `nav.c-crumb > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | ‹ | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 브레드크럼(/leads/L-0412, 1280) | › | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 브레드크럼(/leads/L-0412, 1280) | 확인용 회사(가상) | `div.c-rh.c-rh-title > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #6B7280 | #EFF1F5 | 4.28 |
| light | 브레드크럼(/leads/L-0412, 1280) | 담당자 이름 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | — | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 출처 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | — | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 소유자 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | 지은솔 | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 연락 수단 | `div.c-hide-sm > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | — | `div.c-hide-sm > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | ● | `button.c-step > span.c-ic` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 1280) | 신규 | `li > button.c-step` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 1280) | 현재 | `button.c-step > small` | #2B2F36 | #EEF7FE | 12.4 |
| light | 브레드크럼(/leads/L-0412, 1280) | 접촉중 | `li > button.c-step.c-future` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 적격 | `li > button.c-step.c-future` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 전환 | `li > button.c-step.c-end.c-end-open` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 개요 | `div.c-tabs > button` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/leads/L-0412, 1280) | 기본 정보 | `div.p-card-h > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 회사 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | 확인용 회사(가상) | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 담당자 이름 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 전화 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 이메일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 출처 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 소유자 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | 지은솔 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 상태 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | 신규 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 등록일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | 2026-01-01 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | 수정일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 1280) | 2026-01-01 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 접힌 내비(/accounts, 1280) | 고객사 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 접힌 내비(/accounts, 1280) | 고객사 | `div.c-listhead > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | 0건 | `div.c-listhead > span.c-count` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | ＋ 신규 고객사 | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 2.74 |
| light | 접힌 내비(/accounts, 1280) | 활성 | `div.p-seg > button` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | 보관 | `div.p-seg > button` | #2B2F36 | #EFF1F5 | 11.88 |
| light | 접힌 내비(/accounts, 1280) | 분류 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비(/accounts, 1280) | · 등록 없음 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비(/accounts, 1280) | ↻ | `div.c-filters > button.p-btn.icon` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | 등록된 고객사가 없습니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | 상단의 신규 고객사 버튼으로 등록해보세요. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | 0 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | 건 중 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | – | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | 페이지당 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | 50 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | 건 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비(/accounts, 1280) | 1 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | / | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | 1 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비(/accounts, 1280) | 등록된 고객사가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 접힌 내비(/accounts, 1280) | (placeholder) 고객 코드, 표시명, 도메인으로 검색 | `span.c-search-under > input.p-input.under.c-search` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 대시보드 | `nav.p-nav > div.c-nav-tip` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 고객사 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 접힌 내비 툴팁(마우스) | 고객사 | `div.c-listhead > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 0건 | `div.c-listhead > span.c-count` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | ＋ 신규 고객사 | `div.c-listhead > button.p-btn.primary` | #FFFFFF | #5A9DFC | 2.74 |
| light | 접힌 내비 툴팁(마우스) | 활성 | `div.p-seg > button` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 보관 | `div.p-seg > button` | #2B2F36 | #EFF1F5 | 11.88 |
| light | 접힌 내비 툴팁(마우스) | 분류 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비 툴팁(마우스) | · 등록 없음 | `span > button.p-btn.c-dropbtn` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비 툴팁(마우스) | ↻ | `div.c-filters > button.p-btn.icon` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 등록된 고객사가 없습니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 상단의 신규 고객사 버튼으로 등록해보세요. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 0 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 건 중 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | – | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 0 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 페이지당 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 50 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 건 | `div.c-pager > span.c-hide-sm` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | ‹ | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비 툴팁(마우스) | 1 | `span > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | / | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | 1 | `div.c-pager > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | › | `div.c-pager > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 접힌 내비 툴팁(마우스) | 등록된 고객사가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 접힌 내비 툴팁(마우스) | (placeholder) 고객 코드, 표시명, 도메인으로 검색 | `span.c-search-under > input.p-input.under.c-search` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | Lead | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 720) | 영업기회 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 로그아웃 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | Lead | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | Lead | `nav.c-crumb > a` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/leads/L-0412, 720) | › | `nav.c-crumb > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 확인용 회사(가상) | `nav.c-crumb > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | ‹ | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 브레드크럼(/leads/L-0412, 720) | › | `div.c-recnav > button.p-btn.icon` | #A0A7B4 | #FFFFFF | 2.42 |
| light | 브레드크럼(/leads/L-0412, 720) | 확인용 회사(가상) | `div.c-rh.c-rh-title > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #6B7280 | #EFF1F5 | 4.28 |
| light | 브레드크럼(/leads/L-0412, 720) | 담당자 이름 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | — | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 출처 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | — | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 소유자 | `div > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 지은솔 | `div > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | ● | `button.c-step > span.c-ic` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 720) | 신규 | `li > button.c-step` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/leads/L-0412, 720) | 현재 | `button.c-step > small` | #2B2F36 | #EEF7FE | 12.4 |
| light | 브레드크럼(/leads/L-0412, 720) | 접촉중 | `li > button.c-step.c-future` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 적격 | `li > button.c-step.c-future` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 전환 | `li > button.c-step.c-end.c-end-open` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 개요 | `div.c-tabs > button` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/leads/L-0412, 720) | 기본 정보 | `div.p-card-h > h2` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 회사 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 확인용 회사(가상) | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 담당자 이름 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 전화 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 이메일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 출처 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 소유자 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 지은솔 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 상태 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 신규 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 등록일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 2026-01-01 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | 수정일 | `dl.c-kv > dt` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/leads/L-0412, 720) | 2026-01-01 | `dl.c-kv > dd` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/leads/L-0412, 720) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | Lead | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 영업기회 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 로그아웃 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | Lead | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 브레드크럼(/leads/L-0412, 1440) | Lead | `nav.c-crumb > a` | #97C5FF | #192532 | 8.69 |
| dark | 브레드크럼(/leads/L-0412, 1440) | › | `nav.c-crumb > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 확인용 회사(가상) | `nav.c-crumb > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | ‹ | `div.c-recnav > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 브레드크럼(/leads/L-0412, 1440) | › | `div.c-recnav > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 확인용 회사(가상) | `div.c-rh.c-rh-title > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #B3C2D2 | #2A3A4C | 6.4 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 담당자 이름 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | — | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 출처 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | — | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 소유자 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 지은솔 | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 연락 수단 | `div.c-hide-sm > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | — | `div.c-hide-sm > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | ● | `button.c-step > span.c-ic` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 신규 | `li > button.c-step` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 현재 | `button.c-step > small` | #E9F0F7 | #243C56 | 9.85 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 접촉중 | `li > button.c-step.c-future` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 적격 | `li > button.c-step.c-future` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 전환 | `li > button.c-step.c-end.c-end-open` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 개요 | `div.c-tabs > button` | #A6CDFF | #192532 | 9.47 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 기본 정보 | `div.p-card-h > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 회사 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 확인용 회사(가상) | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 담당자 이름 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 전화 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 이메일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 출처 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 소유자 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 지은솔 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 상태 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 신규 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 등록일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 2026-01-01 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 수정일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1440) | 2026-01-01 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 기본(/accounts, 1440) | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | Lead | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 기본(/accounts, 1440) | 영업기회 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 로그아웃 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | Lead | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 기본(/accounts, 1440) | Lead | `div.c-listhead > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 0건 | `div.c-listhead > span.c-count` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | ＋ 신규 Lead | `div.c-listhead > button.p-btn.primary` | #10243B | #8DBEFF | 8.18 |
| dark | 기본(/accounts, 1440) | 상태: 진행 중 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 소유자 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 출처 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | ↻ | `div.c-filters > button.p-btn.icon` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 등록된 Lead가 없습니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 상단의 신규 Lead 버튼으로 등록해보세요. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 0 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 건 중 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | – | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 페이지당 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 50 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 건 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | ‹ | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 기본(/accounts, 1440) | 1 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | / | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 1 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | › | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 기본(/accounts, 1440) | 등록된 Lead가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 기본(/accounts, 1440) | (placeholder) 회사명, 담당자 이름, 이메일로 검색 | `span.c-search-under > input.p-input.under.c-search` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | Lead | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 아바타 메뉴 | 영업기회 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 로그아웃 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | Lead | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 아바타 메뉴 | 지은솔 | `div.c-who > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 영업 담당자 | `div.c-who > span.p-hint` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | · | `div.c-who > span.p-hint` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 데모 기업(가상) | `div.c-who > span.p-hint` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 화면 테마 | `div.p-pop.c-user-menu > div.c-menu-h` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 시스템 설정 따름 | `div.p-seg > button` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 라이트 | `div.p-seg > button` | #E9F0F7 | #2A3A4C | 10.11 |
| dark | 아바타 메뉴 | 다크 | `div.p-seg > button` | #E9F0F7 | #2A3A4C | 10.11 |
| dark | 아바타 메뉴 | 개인 환경설정 | `div.p-pop.c-user-menu > a.p-menu-item` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 로그아웃 | `div.p-pop.c-user-menu > button.p-menu-item` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | Lead | `div.c-listhead > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 0건 | `div.c-listhead > span.c-count` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | ＋ 신규 Lead | `div.c-listhead > button.p-btn.primary` | #10243B | #8DBEFF | 8.18 |
| dark | 아바타 메뉴 | 상태: 진행 중 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 소유자 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 출처 | `span.c-dropwrap > button.p-btn.c-dropbtn` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | ↻ | `div.c-filters > button.p-btn.icon` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 등록된 Lead가 없습니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 상단의 신규 Lead 버튼으로 등록해보세요. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 0 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 건 중 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | – | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 페이지당 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 50 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 건 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | ‹ | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 아바타 메뉴 | 1 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | / | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 1 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | › | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 아바타 메뉴 | 등록된 Lead가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 아바타 메뉴 | (placeholder) 회사명, 담당자 이름, 이메일로 검색 | `span.c-search-under > input.p-input.under.c-search` | #B3C2D2 | #192532 | 8.55 |
| dark | 없는 경로 | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | Lead | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 영업기회 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 없는 경로 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 로그아웃 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 찾을 수 없음 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 없는 경로 | 찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 없는 경로 | 목록으로 | `div.p-empty > a.p-link` | #97C5FF | #192532 | 8.69 |
| dark | 없는 경로 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 권한 없음 | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | Lead | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 영업기회 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 권한 없음 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 로그아웃 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 사용자 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 권한 없음 | 이 화면을 볼 권한이 없습니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 브레드크럼(/leads/L-0412, 1280) | Lead | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 브레드크럼(/leads/L-0412, 1280) | Lead | `nav.c-crumb > a` | #97C5FF | #192532 | 8.69 |
| dark | 브레드크럼(/leads/L-0412, 1280) | › | `nav.c-crumb > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 확인용 회사(가상) | `nav.c-crumb > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | ‹ | `div.c-recnav > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 브레드크럼(/leads/L-0412, 1280) | › | `div.c-recnav > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 확인용 회사(가상) | `div.c-rh.c-rh-title > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #B3C2D2 | #2A3A4C | 6.4 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 담당자 이름 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | — | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 출처 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | — | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 소유자 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 지은솔 | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 연락 수단 | `div.c-hide-sm > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | — | `div.c-hide-sm > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | ● | `button.c-step > span.c-ic` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 신규 | `li > button.c-step` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 현재 | `button.c-step > small` | #E9F0F7 | #243C56 | 9.85 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 접촉중 | `li > button.c-step.c-future` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 적격 | `li > button.c-step.c-future` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 전환 | `li > button.c-step.c-end.c-end-open` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 개요 | `div.c-tabs > button` | #A6CDFF | #192532 | 9.47 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 기본 정보 | `div.p-card-h > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 회사 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 확인용 회사(가상) | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 담당자 이름 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 전화 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 이메일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 출처 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 소유자 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 지은솔 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 상태 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 신규 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 등록일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 2026-01-01 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 수정일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 1280) | 2026-01-01 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 접힌 내비(/accounts, 1280) | 고객사 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 접힌 내비(/accounts, 1280) | 고객사 | `div.c-listhead > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | 0건 | `div.c-listhead > span.c-count` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | ＋ 신규 고객사 | `div.c-listhead > button.p-btn.primary` | #10243B | #8DBEFF | 8.18 |
| dark | 접힌 내비(/accounts, 1280) | 활성 | `div.p-seg > button` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | 보관 | `div.p-seg > button` | #E9F0F7 | #2A3A4C | 10.11 |
| dark | 접힌 내비(/accounts, 1280) | 분류 | `span > button.p-btn.c-dropbtn` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비(/accounts, 1280) | · 등록 없음 | `span > button.p-btn.c-dropbtn` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비(/accounts, 1280) | ↻ | `div.c-filters > button.p-btn.icon` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | 등록된 고객사가 없습니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | 상단의 신규 고객사 버튼으로 등록해보세요. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | 0 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | 건 중 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | – | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | 페이지당 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | 50 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | 건 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | ‹ | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비(/accounts, 1280) | 1 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | / | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | 1 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | › | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비(/accounts, 1280) | 등록된 고객사가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 접힌 내비(/accounts, 1280) | (placeholder) 고객 코드, 표시명, 도메인으로 검색 | `span.c-search-under > input.p-input.under.c-search` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 대시보드 | `nav.p-nav > div.c-nav-tip` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 고객사 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 접힌 내비 툴팁(마우스) | 고객사 | `div.c-listhead > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 0건 | `div.c-listhead > span.c-count` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | ＋ 신규 고객사 | `div.c-listhead > button.p-btn.primary` | #10243B | #8DBEFF | 8.18 |
| dark | 접힌 내비 툴팁(마우스) | 활성 | `div.p-seg > button` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 보관 | `div.p-seg > button` | #E9F0F7 | #2A3A4C | 10.11 |
| dark | 접힌 내비 툴팁(마우스) | 분류 | `span > button.p-btn.c-dropbtn` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비 툴팁(마우스) | · 등록 없음 | `span > button.p-btn.c-dropbtn` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비 툴팁(마우스) | ↻ | `div.c-filters > button.p-btn.icon` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 등록된 고객사가 없습니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 상단의 신규 고객사 버튼으로 등록해보세요. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 0 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 건 중 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | – | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 0 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 페이지당 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 50 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 건 | `div.c-pager > span.c-hide-sm` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | ‹ | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비 툴팁(마우스) | 1 | `span > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | / | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | 1 | `div.c-pager > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | › | `div.c-pager > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 접힌 내비 툴팁(마우스) | 등록된 고객사가 없습니다. | `section.p-card.c-gridcard > div.c-sr` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 접힌 내비 툴팁(마우스) | (placeholder) 고객 코드, 표시명, 도메인으로 검색 | `span.c-search-under > input.p-input.under.c-search` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | Lead | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 720) | 영업기회 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 로그아웃 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | Lead | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | Lead | `nav.c-crumb > a` | #97C5FF | #192532 | 8.69 |
| dark | 브레드크럼(/leads/L-0412, 720) | › | `nav.c-crumb > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 확인용 회사(가상) | `nav.c-crumb > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | ‹ | `div.c-recnav > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 브레드크럼(/leads/L-0412, 720) | › | `div.c-recnav > button.p-btn.icon` | #98ABBF | #192532 | 6.59 |
| dark | 브레드크럼(/leads/L-0412, 720) | 확인용 회사(가상) | `div.c-rh.c-rh-title > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 신규 | `div.c-rh.c-rh-title > span.p-chip.gray` | #B3C2D2 | #2A3A4C | 6.4 |
| dark | 브레드크럼(/leads/L-0412, 720) | 담당자 이름 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | — | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 출처 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | — | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 소유자 | `div > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 지은솔 | `div > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | ● | `button.c-step > span.c-ic` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 720) | 신규 | `li > button.c-step` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/leads/L-0412, 720) | 현재 | `button.c-step > small` | #E9F0F7 | #243C56 | 9.85 |
| dark | 브레드크럼(/leads/L-0412, 720) | 접촉중 | `li > button.c-step.c-future` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 적격 | `li > button.c-step.c-future` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 전환 | `li > button.c-step.c-end.c-end-open` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 개요 | `div.c-tabs > button` | #A6CDFF | #192532 | 9.47 |
| dark | 브레드크럼(/leads/L-0412, 720) | 기본 정보 | `div.p-card-h > h2` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 회사 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 확인용 회사(가상) | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 담당자 이름 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 전화 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 이메일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 출처 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | — | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 소유자 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 지은솔 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 상태 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 신규 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 등록일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 2026-01-01 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | 수정일 | `dl.c-kv > dt` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/leads/L-0412, 720) | 2026-01-01 | `dl.c-kv > dd` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/leads/L-0412, 720) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
