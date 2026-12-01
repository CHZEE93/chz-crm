# 셸 글자 대비 전수 검사 (자동 생성 — scripts/shell-check.mjs)

- 생성: 2026-12-01T12:33:20.255Z · 운영 빌드(dist) · Chromium
- 방법: 화면에 그려진 모든 텍스트 노드(+ 빈 입력의 placeholder)의 **계산된 글자색**과 **실효 배경색**(조상 배경을 겹쳐 합성, 글자 불투명도·조상 opacity 반영)으로 WCAG 2 대비를 낸다. 토큰 조합 계산이 아니라 렌더링 값이라 `pallet.css` 고정 색도 잡힌다.
- 기준: 4.5:1 (24px 이상 또는 18.66px 이상 굵게는 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤.
- 결과: 검사 296건 · 기준 미달 0건 중 **예외 아님 0건**

## 화면별 요약

| 테마 | 화면 | 검사한 글자 | 최저 대비 | 기준 미달 | 그중 예외 아님 |
|---|---|---|---|---|---|
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 23 | 4.55 | 0 | 0 |
| light | 기본(/accounts, 1440) | 18 | 4.55 | 0 | 0 |
| light | 아바타 메뉴 | 28 | 4.55 | 0 | 0 |
| light | 없는 경로 | 18 | 4.55 | 0 | 0 |
| light | 권한 없음 | 17 | 4.55 | 0 | 0 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | 10 | 4.55 | 0 | 0 |
| light | 접힌 내비(/accounts, 1280) | 7 | 4.55 | 0 | 0 |
| light | 접힌 내비 툴팁(마우스) | 8 | 4.55 | 0 | 0 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 19 | 4.55 | 0 | 0 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 23 | 6.9 | 0 | 0 |
| dark | 기본(/accounts, 1440) | 18 | 6.9 | 0 | 0 |
| dark | 아바타 메뉴 | 28 | 6.9 | 0 | 0 |
| dark | 없는 경로 | 18 | 7.19 | 0 | 0 |
| dark | 권한 없음 | 17 | 7.19 | 0 | 0 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | 10 | 7.19 | 0 | 0 |
| dark | 접힌 내비(/accounts, 1280) | 7 | 7.19 | 0 | 0 |
| dark | 접힌 내비 툴팁(마우스) | 8 | 7.19 | 0 | 0 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 19 | 6.9 | 0 | 0 |

## 기준 미달 목록 (예외 포함)

| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 크기/굵기 | 대비 | 기준 | 판정 |
|---|---|---|---|---|---|---|---|---|---|

## 전체 측정값

| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 대비 |
|---|---|---|---|---|---|---|
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | Lead | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 로그아웃 | `button.c-nav-btn > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 | `nav.c-crumb > a` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | › | `nav.c-crumb > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | OP-0412 | `nav.c-crumb > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | ‹ | `div.c-recnav > button.p-btn.icon` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | › | `div.c-recnav > button.p-btn.icon` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 준비 중입니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 OP-0412 작업면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 기본(/accounts, 1440) | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | Lead | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 영업기회 | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 기본(/accounts, 1440) | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 로그아웃 | `button.c-nav-btn > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | 영업기회 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 기본(/accounts, 1440) | 준비 중입니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 기본(/accounts, 1440) | 영업기회 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 기본(/accounts, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 아바타 메뉴 | 데모 기업(가상) | `div.p-org > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | Lead | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 영업기회 | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 아바타 메뉴 | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 로그아웃 | `button.c-nav-btn > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 영업기회 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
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
| light | 아바타 메뉴 | 로그아웃 | `div.p-pop.c-user-menu > button.p-menu-item` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | 준비 중입니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 아바타 메뉴 | 영업기회 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 아바타 메뉴 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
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
| light | 없는 경로 | 로그아웃 | `button.c-nav-btn > span` | #6B7280 | #FFFFFF | 4.83 |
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
| light | 권한 없음 | 로그아웃 | `button.c-nav-btn > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 권한 없음 | 사용자 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 권한 없음 | 이 화면을 볼 권한이 없습니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 권한 없음 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | 영업기회 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | 영업기회 | `nav.c-crumb > a` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | › | `nav.c-crumb > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | OP-0412 | `nav.c-crumb > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | ‹ | `div.c-recnav > button.p-btn.icon` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | › | `div.c-recnav > button.p-btn.icon` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | 준비 중입니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | 영업기회 OP-0412 작업면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 접힌 내비(/accounts, 1280) | 고객사 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | ＋ | `header.p-top > button.p-btn.outline` | #256BCB | #FFFFFF | 5.19 |
| light | 접힌 내비(/accounts, 1280) | 신규 고객사 | `header.p-top > button.p-btn.outline` | #256BCB | #FFFFFF | 5.19 |
| light | 접힌 내비(/accounts, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 접힌 내비(/accounts, 1280) | 준비 중입니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비(/accounts, 1280) | 고객사 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비(/accounts, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 접힌 내비 툴팁(마우스) | 대시보드 | `nav.p-nav > div.c-nav-tip` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 고객사 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | ＋ | `header.p-top > button.p-btn.outline` | #256BCB | #FFFFFF | 5.19 |
| light | 접힌 내비 툴팁(마우스) | 신규 고객사 | `header.p-top > button.p-btn.outline` | #256BCB | #FFFFFF | 5.19 |
| light | 접힌 내비 툴팁(마우스) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #2B2F36 | #E3DDF8 | 10.22 |
| light | 접힌 내비 툴팁(마우스) | 준비 중입니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 접힌 내비 툴팁(마우스) | 고객사 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 접힌 내비 툴팁(마우스) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 홈 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 대시보드 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | Lead | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 | `a > span` | #256BCB | #EEF7FE | 4.79 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 고객 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 활동 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 견적 | `button.c-nav-btn > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 상품 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 환경설정 | `a > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 로그아웃 | `button.c-nav-btn > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 | `header.p-top > h1` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 | `nav.c-crumb > a` | #256BCB | #FFFFFF | 5.19 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | › | `nav.c-crumb > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | OP-0412 | `nav.c-crumb > span` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | ‹ | `div.c-recnav > button.p-btn.icon` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | › | `div.c-recnav > button.p-btn.icon` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 준비 중입니다. | `div.p-empty > b` | #2B2F36 | #FFFFFF | 13.44 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 OP-0412 작업면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #6B7280 | #FFFFFF | 4.83 |
| light | 브레드크럼(/opportunities/OP-0412, 720) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #6B7280 | #F7F8FA | 4.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | Lead | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 로그아웃 | `button.c-nav-btn > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 | `nav.c-crumb > a` | #97C5FF | #192532 | 8.69 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | › | `nav.c-crumb > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | OP-0412 | `nav.c-crumb > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | ‹ | `div.c-recnav > button.p-btn.icon` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | › | `div.c-recnav > button.p-btn.icon` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 준비 중입니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | 영업기회 OP-0412 작업면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 기본(/accounts, 1440) | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | Lead | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 영업기회 | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 기본(/accounts, 1440) | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 로그아웃 | `button.c-nav-btn > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | 영업기회 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 기본(/accounts, 1440) | 준비 중입니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 기본(/accounts, 1440) | 영업기회 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 기본(/accounts, 1440) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 아바타 메뉴 | 데모 기업(가상) | `div.p-org > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | Lead | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 영업기회 | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 아바타 메뉴 | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | CHZ CRM · 가상 데이터 | `div.c-nav-bottom > div.p-nav-foot` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 메뉴 접기 | `button.c-nav-btn.c-nav-collapse > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 로그아웃 | `button.c-nav-btn > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 영업기회 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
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
| dark | 아바타 메뉴 | 로그아웃 | `div.p-pop.c-user-menu > button.p-menu-item` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | 준비 중입니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 아바타 메뉴 | 영업기회 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 아바타 메뉴 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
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
| dark | 없는 경로 | 로그아웃 | `button.c-nav-btn > span` | #B3C2D2 | #192532 | 8.55 |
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
| dark | 권한 없음 | 로그아웃 | `button.c-nav-btn > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 권한 없음 | 사용자 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 권한 없음 | 이 화면을 볼 권한이 없습니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 권한 없음 | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | 영업기회 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | 영업기회 | `nav.c-crumb > a` | #97C5FF | #192532 | 8.69 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | › | `nav.c-crumb > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | OP-0412 | `nav.c-crumb > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | ‹ | `div.c-recnav > button.p-btn.icon` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | › | `div.c-recnav > button.p-btn.icon` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | 준비 중입니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | 영업기회 OP-0412 작업면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 접힌 내비(/accounts, 1280) | 고객사 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | ＋ | `header.p-top > button.p-btn.outline` | #A6CDFF | #192532 | 9.47 |
| dark | 접힌 내비(/accounts, 1280) | 신규 고객사 | `header.p-top > button.p-btn.outline` | #A6CDFF | #192532 | 9.47 |
| dark | 접힌 내비(/accounts, 1280) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 접힌 내비(/accounts, 1280) | 준비 중입니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비(/accounts, 1280) | 고객사 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비(/accounts, 1280) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 접힌 내비 툴팁(마우스) | 대시보드 | `nav.p-nav > div.c-nav-tip` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 고객사 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | ＋ | `header.p-top > button.p-btn.outline` | #A6CDFF | #192532 | 9.47 |
| dark | 접힌 내비 툴팁(마우스) | 신규 고객사 | `header.p-top > button.p-btn.outline` | #A6CDFF | #192532 | 9.47 |
| dark | 접힌 내비 툴팁(마우스) | 은솔 | `button.c-avatar-btn > span.p-avatar` | #E0D2FF | #3D3556 | 8.05 |
| dark | 접힌 내비 툴팁(마우스) | 준비 중입니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 접힌 내비 툴팁(마우스) | 고객사 화면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 접힌 내비 툴팁(마우스) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 홈 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 대시보드 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | Lead | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 | `a > span` | #A6CDFF | #243C56 | 6.9 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 고객 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 활동 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 견적 | `button.c-nav-btn > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 상품 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 환경설정 | `a > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 로그아웃 | `button.c-nav-btn > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 | `header.p-top > h1` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 | `nav.c-crumb > a` | #97C5FF | #192532 | 8.69 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | › | `nav.c-crumb > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | OP-0412 | `nav.c-crumb > span` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | ‹ | `div.c-recnav > button.p-btn.icon` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | › | `div.c-recnav > button.p-btn.icon` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 준비 중입니다. | `div.p-empty > b` | #E9F0F7 | #192532 | 13.51 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | 영업기회 OP-0412 작업면은 이후 작업에서 만듭니다. | `div.p-empty > span` | #B3C2D2 | #192532 | 8.55 |
| dark | 브레드크럼(/opportunities/OP-0412, 720) | (placeholder) 통합 검색 | `header.p-top > input.p-input.fill.c-search` | #B3C2D2 | #223244 | 7.19 |
