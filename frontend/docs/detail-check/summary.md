# FE-03d 레코드 상세 브라우저 확인

- 실행: `npm run detail-check` (devtools 모드 빌드 `.compare-tmp/dist-detail`, vite preview, Playwright Chromium 159.0.8154.6)
- 대상: 개발 전용 예시 `/dev/list/opportunities/OP-0412`(영업기회 OP-0412 — 발송된 견적, 활동 12건, Task 3건)
- 결과: **통과** · 콘솔 오류·경고 0건 · 대비 검사 6216건 중 4.5(큰 글자 3) 미달 116건(예외 아닌 것 0건)

## 폭 × 테마 (QA D01: 페이지 가로 스크롤 · 패널 위치 · 핵심 필드 · 진행 바)

| 테마 | 폭 | 페이지 가로 스크롤 | 본문(x·폭) | 탭 본문(x·폭) | 관련 패널(x·y·폭) | 패널 위치 | 묶음 열 수 | 핵심 필드 줄 수 | 진행 바 | 이름 줄 |
|---|---|---|---|---|---|---|---|---|---|---|
| light | 1920 | false | 172·1736 | 172·1404 | 1588·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| light | 1440 | false | 172·1256 | 172·924 | 1108·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| light | 1280 | false | 68·1200 | 68·868 | 948·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| light | 1100 | false | 68·1020 | 68·688 | 768·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| light | 1024 | false | 68·944 | 68·944 | 68·766·944 | 본문 아래 | 3 | 1 | 한 줄 | sticky |
| light | 768 | false | 68·688 | 68·688 | 68·789·688 | 본문 아래 | 3 | 2 | 한 줄 | sticky |
| light | 390 | false | 8·374 | 8·374 | 8·1169·374 | 본문 아래 | 1 | 3 | 가로 스크롤 | static |
| light | 1099 | false | 68·1019 | 68·1019 | 68·766·1019 | 본문 아래 | 3 | 1 | 한 줄 | sticky |
| light | 721 | false | 68·641 | 68·641 | 68·789·641 | 본문 아래 | 2 | 2 | 한 줄 | sticky |
| light | 720 | false | 8·704 | 8·704 | 8·1103·704 | 본문 아래 | 1 | 1 | 한 줄 | static |
| dark | 1920 | false | 172·1736 | 172·1404 | 1588·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| dark | 1440 | false | 172·1256 | 172·924 | 1108·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| dark | 1280 | false | 68·1200 | 68·868 | 948·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| dark | 1100 | false | 68·1020 | 68·688 | 768·249·320 | 본문 오른쪽 | 1 | 1 | 한 줄 | sticky |
| dark | 1024 | false | 68·944 | 68·944 | 68·766·944 | 본문 아래 | 3 | 1 | 한 줄 | sticky |
| dark | 768 | false | 68·688 | 68·688 | 68·789·688 | 본문 아래 | 3 | 2 | 한 줄 | sticky |
| dark | 390 | false | 8·374 | 8·374 | 8·1169·374 | 본문 아래 | 1 | 3 | 가로 스크롤 | static |
| dark | 1099 | false | 68·1019 | 68·1019 | 68·766·1019 | 본문 아래 | 3 | 1 | 한 줄 | sticky |
| dark | 721 | false | 68·641 | 68·641 | 68·789·641 | 본문 아래 | 2 | 2 | 한 줄 | sticky |
| dark | 720 | false | 8·704 | 8·704 | 8·1103·704 | 본문 아래 | 1 | 1 | 한 줄 | static |

## 좁은 화면 안내(견적 탭, 1099 이하에서만 보임)

| 테마 | 폭 | 보임 |
|---|---|---|
| light | 1280 | false |
| light | 1100 | false |
| light | 1099 | true |
| light | 1024 | true |
| light | 390 | true |
| dark | 1280 | false |
| dark | 1100 | false |
| dark | 1099 | true |
| dark | 1024 | true |
| dark | 390 | true |

## 닫은 뒤 초점 복귀 · 초점 가둠

| 테마 | 대상 | 방법 | 초점 | 기대 | 결과 |
|---|---|---|---|---|---|
| light | `⋯` 메뉴 | Esc | button[더보기]:⋯ | `⋯` 버튼 | 통과 |
| light | Task 서랍 열림 | 클릭 | button[닫기]:✕ | 서랍 안 | 통과 |
| light | Task 서랍 | Tab 8회 + Shift+Tab 4회 | 모두 서랍 안 | 서랍 안 | 통과 |
| light | Task 서랍 | Esc | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| light | Task 서랍 | ✕ 버튼 | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| light | Task 서랍 | 푸터 닫기 | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| light | Task 서랍 | 딤 클릭 | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| light | 헤더 활동 기록 → 서랍 | Esc | button:활동 기록 | `활동 기록` 버튼 | 통과 |
| light | `⋯` 메뉴 항목 → 서랍 | Esc | button[더보기]:⋯ | `⋯` 버튼 | 통과 |
| light | 확인 창(다음 단계) | 취소 | button[협상 — 이 단계로 이동]:협상 | 누른 단계 `협상` | 통과 |
| light | 확인 창(다음 단계) | Esc | button[협상 — 이 단계로 이동]:협상 | 누른 단계 `협상` | 통과 |
| light | 확인 창(다음 단계) | 딤 클릭 | button[협상 — 이 단계로 이동]:협상 | 누른 단계 `협상` | 통과 |
| light | 사유 창(이전 단계) | Esc | button[자격 확인 (완료) — 이 단계로 되돌리기, 사유 필요]:✓자격 확인 | 누른 단계 `자격 확인` | 통과 |
| light | 확인 창 → 이동 확정 | 이동 | button:●협상 현재 | 이동한 단계 `협상`(새 현재) | 통과 |
| dark | `⋯` 메뉴 | Esc | button[더보기]:⋯ | `⋯` 버튼 | 통과 |
| dark | Task 서랍 열림 | 클릭 | button[닫기]:✕ | 서랍 안 | 통과 |
| dark | Task 서랍 | Tab 8회 + Shift+Tab 4회 | 모두 서랍 안 | 서랍 안 | 통과 |
| dark | Task 서랍 | Esc | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| dark | Task 서랍 | ✕ 버튼 | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| dark | Task 서랍 | 푸터 닫기 | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| dark | Task 서랍 | 딤 클릭 | button:견적 회신 확인 | 연 Task 항목 | 통과 |
| dark | 헤더 활동 기록 → 서랍 | Esc | button:활동 기록 | `활동 기록` 버튼 | 통과 |
| dark | `⋯` 메뉴 항목 → 서랍 | Esc | button[더보기]:⋯ | `⋯` 버튼 | 통과 |
| dark | 확인 창(다음 단계) | 취소 | button[협상 — 이 단계로 이동]:협상 | 누른 단계 `협상` | 통과 |
| dark | 확인 창(다음 단계) | Esc | button[협상 — 이 단계로 이동]:협상 | 누른 단계 `협상` | 통과 |
| dark | 확인 창(다음 단계) | 딤 클릭 | button[협상 — 이 단계로 이동]:협상 | 누른 단계 `협상` | 통과 |
| dark | 사유 창(이전 단계) | Esc | button[자격 확인 (완료) — 이 단계로 되돌리기, 사유 필요]:✓자격 확인 | 누른 단계 `자격 확인` | 통과 |
| dark | 확인 창 → 이동 확정 | 이동 | button:●협상 현재 | 이동한 단계 `협상`(새 현재) | 통과 |

## 키보드 (탭 ←→Home End + URL · 진행 바 ←→Home End · Enter → 확인 창)

- light: 통과 — → ?tab=activity → →→ ?tab=log → Home (기본) → End → 변경 이력 → 새로고침 → 변경 이력 → 진행 바 → step-st-negotiate → 진행 바 End/Home 통과 → Enter → 확인 창 → Esc → 단계로 복귀
- dark: 통과 — → ?tab=activity → →→ ?tab=log → Home (기본) → End → 변경 이력 → 새로고침 → 변경 이력 → 진행 바 → step-st-negotiate → 진행 바 End/Home 통과 → Enter → 확인 창 → Esc → 단계로 복귀

## 이름 줄 고정(sticky)

| 테마 | 폭 | 스크롤 전 | 400 스크롤 후 | 결과 |
|---|---|---|---|---|
| light | 1440 | top 108 stuck false | top 56 / 스크롤 영역 top 56, data-stuck true, 아래 선 1px, scrollTop 353 | 통과 |
| light | 1024 | top 108 stuck false | top 56 / 스크롤 영역 top 56, data-stuck true, 아래 선 1px, scrollTop 400 | 통과 |
| light | 390 | top 144 stuck false | top -256 / 스크롤 영역 top 96, data-stuck false, 아래 선 0px, scrollTop 400 | 통과 |
| dark | 1440 | top 108 stuck false | top 56 / 스크롤 영역 top 56, data-stuck true, 아래 선 1px, scrollTop 353 | 통과 |
| dark | 1024 | top 108 stuck false | top 56 / 스크롤 영역 top 56, data-stuck true, 아래 선 1px, scrollTop 400 | 통과 |
| dark | 390 | top 144 stuck false | top -256 / 스크롤 영역 top 96, data-stuck false, 아래 선 0px, scrollTop 400 | 통과 |

## 흐름 결과

- light · 종결(성공): {"steps":["✓자격 확인","✓제안","✓협상","✓성공 2026-11-15"],"buttonsInPath":0,"danger":false,"actions":["수락된 견적 보기"]}
- light · 종결(실패): {"steps":["✓자격 확인","✓제안","✓협상","✕실패 2026-09-27 · 요구 사양 불일치"],"buttonsInPath":0,"danger":false,"actions":["활동 기록"]}
- dark · 종결(성공): {"steps":["✓자격 확인","✓제안","✓협상","✓성공 2026-11-15"],"buttonsInPath":0,"danger":false,"actions":["수락된 견적 보기"]}
- dark · 종결(실패): {"steps":["✓자격 확인","✓제안","✓협상","✕실패 2026-09-27 · 요구 사양 불일치"],"buttonsInPath":0,"danger":false,"actions":["활동 기록"]}
- light · 단계 이동(제안 → 협상): 현재 단계 "●협상 현재", 토스트 "'협상' 단계로 이동했습니다.", 초점 button:●협상 현재
- light · 서버 오류(500) → 헤더 아래 한 줄: {"text":"요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요. 요청 참조 47edc3a18f6dcb2907e5c3a18f6d4b29닫기","role":"alert","below":true,"inHeader":true}
- dark · 단계 이동(제안 → 협상): 현재 단계 "●협상 현재", 토스트 "'협상' 단계로 이동했습니다.", 초점 button:●협상 현재
- dark · 서버 오류(500) → 헤더 아래 한 줄: {"text":"요청을 처리하지 못했습니다. 잠시 후 다시 시도해주세요. 요청 참조 47edc3a18f6dcb2907e5c3a18f6d4b29닫기","role":"alert","below":true,"inHeader":true}

## 콘솔

- 오류·경고 0건
