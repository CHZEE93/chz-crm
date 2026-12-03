# FE-05 테마 확인 (자동 생성 — scripts/theme-check.mjs)

- 생성: 2026-12-03T12:15:14.738Z · devtools 모드 빌드(.compare-tmp/dist-theme) · Chromium 159.0.8154.6
- 판정: 모두 통과 · 확인 72건 · 콘솔 오류·경고 0건 · 대비 측정 384건(예외 아닌 미달 0)

## 확인 결과

| 구분 | 확인 | 결과 | 통과 |
|---|---|---|---|
| 1. 보충 light | 입력 포커스 글로우 = --c-focus-glow | rgba(90, 157, 252, 0.25) 0px 0px 0px 2px | ✓ |
| 1. 보충 light | 돋보기 = mask-image + --c-search-icon | rgb(160, 167, 180) / url("data:image/svg+xml,%3Csvg xmlns='ht… / 입력 배경이미지 none | ✓ |
| 1. 보충 light | 세그먼트 눌림 그림자 = --c-seg-shadow | rgba(30, 40, 70, 0.12) 0px 1px 2px 0px | ✓ |
| 1. 보충 dark | 입력 포커스 글로우 = --c-focus-glow | rgba(141, 190, 255, 0.3) 0px 0px 0px 2px | ✓ |
| 1. 보충 dark | 다크 글로우가 라이트 primary(rgba(90,157,252,.25))가 아니다 | rgba(141, 190, 255, 0.3) 0px 0px 0px 2px | ✓ |
| 1. 보충 dark | 돋보기 = mask-image + --c-search-icon | rgb(152, 171, 191) / url("data:image/svg+xml,%3Csvg xmlns='ht… / 입력 배경이미지 none | ✓ |
| 1. 보충 dark | 세그먼트 눌림 그림자 = --c-seg-shadow | rgb(59, 77, 96) 0px 0px 0px 1px | ✓ |
| 1. 보충 light | 토스트 글자 = --c-toast-text | rgb(255, 255, 255) | ✓ |
| 1. 보충 dark | 토스트 글자 = --c-toast-text | rgb(233, 240, 247) | ✓ |
| 2. 3선택지 | 처음(저장값 없음) = 시스템(OS 라이트) → light, pref=system | {"theme":"light","pref":"system","scheme":"light"} | ✓ |
| 2. 3선택지 | 세그먼트 선택지 3개·순서 | 시스템 설정 따름,라이트,다크 | ✓ |
| 2. 3선택지 | 다크 선택 → data-theme=dark, color-scheme=dark, 저장 dark | {"theme":"dark","pref":"dark","scheme":"dark"} 저장=dark | ✓ |
| 2. 3선택지 | 새로고침 후 복원(다크) | {"theme":"dark","pref":"dark","scheme":"dark"} · DOMContentLoaded 시점 data-theme=dark | ✓ |
| 2. 3선택지 | 다크 고정 + OS 변경 → 그대로 dark | {"theme":"dark","pref":"dark","scheme":"dark"} | ✓ |
| 2. 3선택지 | 라이트 선택 → light | {"theme":"light","pref":"light","scheme":"light"} | ✓ |
| 2. 3선택지 | 라이트 고정 + OS 다크 → 그대로 light | {"theme":"light","pref":"light","scheme":"light"} | ✓ |
| 2. 3선택지 | 시스템 선택(OS 다크) → dark, 저장 system | {"theme":"dark","pref":"system","scheme":"dark"} 저장=system | ✓ |
| 2. 3선택지 | 시스템 + OS 변경(→라이트) → 즉시 light, color-scheme도 | {"theme":"light","pref":"system","scheme":"light"} | ✓ |
| 2. 3선택지 | 시스템 + OS 변경(→다크) → dark | {"theme":"dark","pref":"system","scheme":"dark"} | ✓ |
| 2. 3선택지 | 아바타 메뉴 세그먼트가 같은 선택을 보여 준다 | 시스템 설정 따름 | ✓ |
| 2. 3선택지 | 아바타 메뉴에서 바꾸면 설정 화면 세그먼트도 따라온다 | true | ✓ |
| 2. 3선택지(저장소) | 잘못된 저장값(purple) 무시 → 시스템(OS 다크) → dark | {"theme":"dark","pref":"system","scheme":"dark"} | ✓ |
| 2. 3선택지(저장소) | 저장소 접근 차단 — 페이지가 뜨고 시스템 설정을 따른다 | {"theme":"dark","pref":"system","scheme":"dark"} | ✓ |
| 2. 3선택지(저장소) | 저장소 차단 상태에서도 이번 화면에는 전환된다 | {"theme":"light","pref":"light","scheme":"light"} | ✓ |
| 3. 720 이하 진입점 light/720 | 아바타 버튼은 숨겨져 있다(문제 재현) | false | ✓ |
| 3. 720 이하 진입점 light/720 | 상단 가로 메뉴 끝 `환경설정` 항목이 보인다(가로 스크롤 메뉴 안) | true | ✓ |
| 3. 720 이하 진입점 light/720 | 상단바 톱니(개인 환경설정) 아이콘이 화면 안에 보인다 | true | ✓ |
| 3. 720 이하 진입점 light/720 | 환경설정 항목에 키보드 초점 | 환경설정 | ✓ |
| 3. 720 이하 진입점 light/720 | /settings 에 테마 세그먼트가 보인다 | true | ✓ |
| 3. 720 이하 진입점 light/720 | 이 폭에서 테마를 바꿀 수 있다 | {"theme":"dark","pref":"dark","scheme":"dark"} | ✓ |
| 3. 720 이하 진입점 light/720 | 페이지 가로 스크롤 없음 | false | ✓ |
| 3. 720 이하 진입점 light/390 | 아바타 버튼은 숨겨져 있다(문제 재현) | false | ✓ |
| 3. 720 이하 진입점 light/390 | 상단 가로 메뉴 끝 `환경설정` 항목이 보인다(가로 스크롤 메뉴 안) | true | ✓ |
| 3. 720 이하 진입점 light/390 | 상단바 톱니(개인 환경설정) 아이콘이 화면 안에 보인다 | true | ✓ |
| 3. 720 이하 진입점 light/390 | 환경설정 항목에 키보드 초점 | 환경설정 | ✓ |
| 3. 720 이하 진입점 light/390 | /settings 에 테마 세그먼트가 보인다 | true | ✓ |
| 3. 720 이하 진입점 light/390 | 이 폭에서 테마를 바꿀 수 있다 | {"theme":"dark","pref":"dark","scheme":"dark"} | ✓ |
| 3. 720 이하 진입점 light/390 | 페이지 가로 스크롤 없음 | false | ✓ |
| 3. 720 이하 진입점 dark/720 | 아바타 버튼은 숨겨져 있다(문제 재현) | false | ✓ |
| 3. 720 이하 진입점 dark/720 | 상단 가로 메뉴 끝 `환경설정` 항목이 보인다(가로 스크롤 메뉴 안) | true | ✓ |
| 3. 720 이하 진입점 dark/720 | 상단바 톱니(개인 환경설정) 아이콘이 화면 안에 보인다 | true | ✓ |
| 3. 720 이하 진입점 dark/720 | 환경설정 항목에 키보드 초점 | 환경설정 | ✓ |
| 3. 720 이하 진입점 dark/720 | /settings 에 테마 세그먼트가 보인다 | true | ✓ |
| 3. 720 이하 진입점 dark/720 | 이 폭에서 테마를 바꿀 수 있다 | {"theme":"light","pref":"light","scheme":"light"} | ✓ |
| 3. 720 이하 진입점 dark/720 | 페이지 가로 스크롤 없음 | false | ✓ |
| 3. 720 이하 진입점 dark/390 | 아바타 버튼은 숨겨져 있다(문제 재현) | false | ✓ |
| 3. 720 이하 진입점 dark/390 | 상단 가로 메뉴 끝 `환경설정` 항목이 보인다(가로 스크롤 메뉴 안) | true | ✓ |
| 3. 720 이하 진입점 dark/390 | 상단바 톱니(개인 환경설정) 아이콘이 화면 안에 보인다 | true | ✓ |
| 3. 720 이하 진입점 dark/390 | 환경설정 항목에 키보드 초점 | 환경설정 | ✓ |
| 3. 720 이하 진입점 dark/390 | /settings 에 테마 세그먼트가 보인다 | true | ✓ |
| 3. 720 이하 진입점 dark/390 | 이 폭에서 테마를 바꿀 수 있다 | {"theme":"light","pref":"light","scheme":"light"} | ✓ |
| 3. 720 이하 진입점 dark/390 | 페이지 가로 스크롤 없음 | false | ✓ |
| 4. 인쇄 (선택=dark, OS 다크) | 화면은 다크 | {"theme":"dark","pref":"dark","scheme":"dark"} | ✓ |
| 4. 인쇄 (선택=dark, OS 다크) | print 미디어 → data-theme=light, color-scheme=light | {"theme":"light","pref":"dark","scheme":"light"} 배경 rgb(230, 237, 245) | ✓ |
| 4. 인쇄 (선택=dark, OS 다크) | 인쇄 중 저장값은 그대로 | dark | ✓ |
| 4. 인쇄 (선택=dark, OS 다크) | 인쇄 끝 → 선택대로 다크 복귀 | {"theme":"dark","pref":"dark","scheme":"dark"} | ✓ |
| 4. 인쇄 (선택=dark, OS 다크) | beforeprint → light | {"theme":"light","pref":"dark","scheme":"light"} | ✓ |
| 4. 인쇄 (선택=dark, OS 다크) | afterprint → 다크 복귀 | {"theme":"dark","pref":"dark","scheme":"dark"} | ✓ |
| 4. 인쇄 (선택=system, OS 다크) | 화면은 다크 | {"theme":"dark","pref":"system","scheme":"dark"} | ✓ |
| 4. 인쇄 (선택=system, OS 다크) | print 미디어 → data-theme=light, color-scheme=light | {"theme":"light","pref":"system","scheme":"light"} 배경 rgb(230, 237, 245) | ✓ |
| 4. 인쇄 (선택=system, OS 다크) | 인쇄 중 저장값은 그대로 | system | ✓ |
| 4. 인쇄 (선택=system, OS 다크) | 인쇄 끝 → 선택대로 다크 복귀 | {"theme":"dark","pref":"system","scheme":"dark"} | ✓ |
| 4. 인쇄 (선택=system, OS 다크) | beforeprint → light | {"theme":"light","pref":"system","scheme":"light"} | ✓ |
| 4. 인쇄 (선택=system, OS 다크) | afterprint → 다크 복귀 | {"theme":"dark","pref":"system","scheme":"dark"} | ✓ |
| 5. 전환 중 입력 유지 | 아바타 메뉴로 다크 전환 후 검색 입력값 유지 | dark / "설비" | ✓ |
| 5. 전환 중 입력 유지 | 시스템 선택 + OS 다크 전환 — 열린 모달·입력값·초점 유지 | dark / "요구 사양" / 모달 true / 초점 true | ✓ |
| 6b. 로그인 화면 light | 로그인 화면에 3선택지가 있다 | ["시스템 설정 따름","라이트","다크"] | ✓ |
| 6b. 로그인 화면 light | 로그인 전에도 바꾸면 저장·반영 | {"theme":"dark","pref":"dark","scheme":"dark"} 저장=dark | ✓ |
| 6b. 로그인 화면 dark | 로그인 화면에 3선택지가 있다 | ["시스템 설정 따름","라이트","다크"] | ✓ |
| 6b. 로그인 화면 dark | 로그인 전에도 바꾸면 저장·반영 | {"theme":"light","pref":"light","scheme":"light"} 저장=light | ✓ |
| 7. 팔레트 정의 | 17개 변수가 두 테마에 정의됨 | 모두 있음 | ✓ |
| 7. 팔레트 정의 | 다크 값이 라이트와 다르다(시안·노랑 제외) | 모두 다름 | ✓ |

## 차트 팔레트·리소스 색 (--c-*)

| 변수 | 라이트 | 다크 |
|---|---|---|
| --c-chart-1 | #357efb | #6ba4ff |
| --c-chart-2 | #5355fd | #8f91ff |
| --c-chart-3 | #6e61e5 | #a99cff |
| --c-chart-4 | #4bd4e3 | #4bd4e3 |
| --c-chart-5 | #e8896d | #f0a18a |
| --c-chart-6 | #35be6c | #4ccb80 |
| --c-chart-7 | #f5c142 | #f5c142 |
| --c-chart-alt | #f0a040 | #f3b286 |
| --c-res-green-fill | #f2faf5 | #20352b |
| --c-res-green-chip | #ddf2e4 | #2a4a3a |
| --c-res-green-ink | #3e9a62 | #94d9ad |
| --c-res-violet-fill | #f6f4fd | #2a2842 |
| --c-res-violet-chip | #e7e2fa | #38345c |
| --c-res-violet-ink | #7a62cc | #c8b2ff |
| --c-res-amber-fill | #fdf8ee | #382f20 |
| --c-res-amber-chip | #fbedcc | #4a3e24 |
| --c-res-amber-ink | #b9831e | #f1bd72 |

스크린샷: docs/screenshots/theme-*.png (supp-before/after = 보충 전후, toast-before/after, nav-720/390, settings-*, avatar-menu, modal-switched).
