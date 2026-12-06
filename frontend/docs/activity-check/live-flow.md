# V4-FE 실서버 브라우저 대조 (활동·Task)

- 실행: `npm run live-activity-flow` (개발 서버 /api 프록시 → 실제 백엔드 http://127.0.0.1:18471, Playwright Chromium 1440)
- 결과: **통과** · 단계 27개 · 콘솔 오류·경고 2건

## 단계

- ✓ 영업 담당자 로그인(UI) 성공
- ✓ 대조용 고객 시드(API 201)
- ✓ 대조용 담당자 시드(API 201)
- ✓ 전환 완료 Lead 시드(API 200, 200)
- ✓ Lead에 연결된 Task 시드(API 201)
- ✓ 그 Lead를 전환(종결 — 이제 새 Task를 붙일 수 없다)
- ✓ 고객사 상세 → 활동 탭: 기록이 없으면 `기록된 활동이 없습니다.`
- ✓ 활동 기록(통화, 담당자 선택) → 실서버 POST 201 → 토스트 `활동을 기록했습니다.` → 타임라인 맨 위에 반영
- ✓ 탭 건수 `활동 1`(relatedCounts.activities)
- ✓ 메모: 내용이 비면 기록 불가(내용 필수)
- ✓ 타임라인 최신순: NOTE → CALL · 탭 건수 활동 2
- ✓ Task 등록 폼: 이 고객사가 연결로 미리 채워진다(값: 활동흐름 mxbcbugb 고객)
- ✓ 패널 건수 1(relatedCounts.openTasks) + 목록에 새 Task
- ✓ 두 번째 Task 등록 → 패널 건수 2
- ✓ 전체 보기 → Task 목록에 고객사 연결 필터(해제 가능)가 걸려 2건
- ✓ 내 할 일에서 완료 → 실서버 complete 200 → 열린 목록에서 빠짐
- ✓ Task 취소: 사유가 비면 확인 불가
- ✓ Task 취소(사유) → 실서버 cancel 200 → 토스트 `… Task를 취소했습니다.`
- ✓ 전환 완료 Lead: `＋ Task` 비활성
- ✓ 사유 안내: 종결된 대상에는 새 Task를 만들 수 없습니다.
- ✓ 전환 완료 Lead: `＋ 활동 기록`은 활성
- ✓ 전환 완료 Lead에 활동 기록 → 실서버 201 → 타임라인 반영(종결 대상에도 기록 허용)
- ✓ 후속 Task: 연결 Lead가 종결 → 실서버 409 TASK_TARGET_CLOSED → 연결 칸 안내
- ✓ related[]의 진행 중 영업기회로 연결 바꾸기 버튼: 'O-2026-000002 활동흐름 mxbcbugb 전환기회2'(으)로 연결 바꾸기
- ✓ 연결 바꾸기 → 다시 저장 → 실서버 201 → 토스트 `후속 Task를 등록했습니다.`
- ✓ 보관 고객: `＋ 활동 기록` 비활성 + 사유 `보관된 고객입니다.`
- ✓ 보관 고객: `＋ Task` 비활성 + 사유 `보관된 고객입니다.`

## 응답 4xx(의도한 것 포함)

- 401 GET /api/v1/auth/me
- 409 POST /api/v1/tasks

## 콘솔(브라우저가 4xx 응답을 자원 오류로 적는다 — 위 401 `/auth/me`(로그인 전 확인)·409(의도한 TASK_TARGET_CLOSED)만이면 정상)

- [error] Failed to load resource: the server responded with a status of 401 (Unauthorized)
- [error] Failed to load resource: the server responded with a status of 409 (Conflict)
