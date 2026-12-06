# V4-FE-a 활동 화면 기록

- 작성 2026-12-06 · Frontend (V4-FE-a) · 브랜치 `task/V4-FE-a-activity` (기준: Backend 계약 커밋 `de45e33`, develop `fdf1de0`)
- 기준: `docs/ux/screen-spec-draft.md` §1·§3·§5·§6·§10·§11 · `docs/ux/crm-layout-principles.md` · `docs/ux/ui-sitemap.md`(`/activities`) · `docs/architecture/api-conventions.md`(cursor 목록) · 계약 `backend/openapi/openapi.json`·`frontend/src/api/generated`(`check:api` 일치)
- 공통 컴포넌트: [`fe-03d-record-detail.md`](fe-03d-record-detail.md) · [`fe-03e-forms-modals.md`](fe-03e-forms-modals.md) · [`fe-03b-api-client.md`](fe-03b-api-client.md) · 조회·이관: [`v1-fe-customer.md`](v1-fe-customer.md) §10
- 화면·시험은 계약 기준 **가짜 응답 계층**(`src/dev/activity/fakeActivityServer.ts`, 고정 시각) 위에서 만들었다. **실서버 대조는 하지 않았다** — Backend 최종 병합 뒤 코디네이터가 따로 보낸다. live 시험 초안은 건너뛰는 상태(없음).
- Task(목록·폼·행위·상세의 Task 패널)는 V4-FE-b — 이 문서·코드에 없다.

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 도메인 API 함수 | `src/activity/api.ts` | `GET /activities`(cursor → `useActivityFeed`, TanStack 무한 조회, 키 `['activities','list',…]`) · 기록 `prepareCreateActivity`(새 멱등 키, If-Match 없음) · 수정 `prepareUpdateActivity`(If-Match, 멱등 키 없음) · 유형 표시명·모양 · 연결 키(`accountId`·`contactId`·`leadId`·`opportunityId`) · `activityBlockReason` |
| 시각 보조 | `src/activity/time.ts` | UTC ISO ↔ 기업 시간대(`dayKey`·`clockIn`·`stampIn`), `datetime-local` ↔ ISO, `relativeDay`(날짜 두 개의 차 — 현재 시각을 인자로 받는다) |
| 타임라인 | `src/activity/Timeline.tsx` | 한 컴포넌트를 네 상세와 `/activities`가 쓴다 — 최신순, 날짜 묶음 머리(`2026-11-30 · 1일 전`), 유형 세그먼트, `더 보기` 버튼, `Lead에서` 표식, 연결 링크, 상태 영역 |
| 상세 서랍 | `src/activity/ActivityDrawer.tsx` | 항목 클릭 → 480 서랍(`detail/Drawer`) → 단건 조회로 `availableActions`·`version` → 푸터 `수정` |
| 기록·수정 폼 | `src/activity/ActivityForm.tsx` | FE-03e 모달 폼. 기록·수정 한 컴포넌트 |
| 탭 본문 | `src/activity/ActivityTab.tsx` | 카드(`활동` + 주 버튼 `＋ 활동 기록`) + 타임라인 + 서랍·모달 흐름(`useModalFlow` — 닫으면 연 요소로 초점) |
| 활동 기록 화면 | `src/activity/ActivityListPage.tsx` | `/activities` — 같은 타임라인 + 조건(유형·작성자·기간·검색, URL) |
| 상세 연결 | `customer/AccountDetailPage`·`ContactDetailPage`, `lead/LeadDetailPage`, `opportunity/OpportunityDetailPage` | `활동` 탭 추가(`relatedCounts.activities` 건수) |
| 가짜 응답 | `src/dev/activity/fakeActivityServer.ts` · `checkServer.ts` | 다른 가짜 계층의 `fetch`를 감싼다(고객·Lead·영업기회 + `relatedCounts.activities` 채움). 브라우저 점검용 묶음은 `checkServer.ts` |

## 2. 화면 규칙

- **타임라인 항목**: 시각(`HH:mm`) · 유형 칩(모양 + 글자: ☎ 통화 · ✉ 이메일 · ⌂ 방문 · ◎ 미팅 · ✎ 메모 — 색만으로 구분하지 않는다) · 제목(버튼 — 상세 서랍) · 작성자 · 본문 요약(2줄, 140자) · 연결 링크. 제목 없는 메모는 본문 앞 60자가 제목.
- **연결 링크**: 그 화면의 레코드 자신은 뺀다. 보는 권한(`account.read` 등)이 없는 대상은 링크를 그리지 않는다.
- **원본 Lead의 활동(`fromLead`)**: 영업기회 타임라인에서 `Lead에서` 칩(명세 문구). 단건 응답은 어느 타임라인에서 열었는지 모르므로 서랍은 목록 항목의 `fromLead`를 이어 쓴다.
- **더 보기**: 버튼(무한 스크롤 아님, 키보드 접근). 누른 뒤 초점은 새로 붙은 첫 항목, 알림 `활동 n건을 더 불러왔습니다.`. 다음 쪽 조회 실패는 목록을 지키고 버튼 옆에 안내.
- **기록 모달**: 유형*(통화·이메일·방문·미팅·메모) · 제목 · 내용 · 발생 시각(도움말 `비워 두면 기록하는 지금 시각으로 저장됩니다.`) · 연결(고정 표시). 필수 표시와 사유 줄이 유형에 따라 바뀐다 — 메모 외 제목*, 메모는 내용*. 고객사에서만 `담당자`(그 고객의 활성 담당자) 선택. 기본 유형은 통화.
- **수정 모달**: 제목·내용·발생 시각만. 유형·연결은 글자로 읽기 전용(`유형과 연결은 수정에서 바꿀 수 없습니다.`). PATCH는 바뀐 필드만(지운 칸 = `null`). 바뀐 것이 없으면 저장 비활성 + `변경한 내용이 없습니다.`. 412는 입력을 둔 채 `최신 내용 불러오기` → `다른 사용자가 바꾼 최신 값: …`.
- **오류**: 422 `accountId`·`leadId`·`opportunityId`(연결 없음 REQUIRED 등) → 연결 영역(`aria-invalid` + 초점), `contactId` → 담당자 칸(없으면 연결 영역), `subject`·`body`·`occurredAt` → 그 칸. 409 `CONTACT_NOT_IN_ACCOUNT`·`ACCOUNT_ARCHIVED` → 공통 배너(요청 참조 포함, 모달·입력 유지).
- **성공**: 토스트 `활동을 기록했습니다.`/`활동을 수정했습니다.` → `['activities']`·`accounts`·`contacts`·`leads`·`opportunities`를 무효화(타임라인 맨 위 반영 + 탭 건수 갱신). 모달 닫은 뒤 초점은 `＋ 활동 기록`(기록) · 연 항목(수정).
- **보관 고객**: `＋ 활동 기록`은 `aria-disabled` + 사유(`보관된 고객입니다.`, 화면에도 글자로). 이력 조회는 된다.
- **권한**: 탭은 `activity.read`가 있을 때만. `＋ 활동 기록`은 `activity.create`가 있을 때만. `수정`은 서버 `availableActions`(작성자 또는 영업 관리자)만 — 없으면 그리지 않고, `enabled:false`면 비활성 + 사유.
- **탭 건수**: `relatedCounts.activities`(`null`이면 표시하지 않는다). 요약 보기(타 담당 고객) 화면에는 활동 탭이 없다.
- **시각**: 날짜·시각은 기업 시간대(`/auth/me`의 `timezone`, 없으면 `Asia/Seoul`). `n일 전`·`오늘`은 날짜 두 개의 차 — 컴포넌트가 `now`를 받아 시험·점검이 시각을 고정한다.

### 상태 영역 이름 (`data-state-region`)

| 영역 | 상태 |
|---|---|
| `activity-timeline` | `loading`(`활동을 불러오는 중입니다.`) · `error`(`활동을 불러오지 못했습니다.` + 요청 참조 + `다시 시도`) · `empty`(`기록된 활동이 없습니다.`) · `no-results`(`조건에 맞는 활동이 없습니다.` + `필터 초기화`) · 정상 |
| `activity-drawer-load` | 서랍의 단건 조회 오류(항목 내용은 그대로 두고 `다시 시도`) |
| `activity-contact-select` | 고객사 기록 모달의 담당자 선택(LookupSelect 규칙) |

권한 없음: 탭을 그리지 않는다. `/activities`는 기존 경로 가드의 권한 없음 화면.

## 3. 결정 목록 (근거가 있는 작은 결정 — 문서에 답이 없거나 갈리는 곳)

1. **유형 필터 선택지**: `전체 | 통화 | 이메일 | 방문 | 미팅 | 메모`(지시문). 명세 §5의 `전체 | 활동 | 메모` 묶음(`활동` = 통화·이메일·방문·미팅)은 두지 않았다 — 유형별 필터가 `활동` 묶음을 포함하므로. 유형 이름은 명세 표기(통화·미팅)를 따랐다(지시문의 `전화`·`회의` 대신).
2. **주 버튼 자리**: 탭 안 카드 머리의 `＋ 활동 기록`만(지시). 명세의 헤더 `활동 기록`·개요 최근 활동 미리보기·`메모 작성` 버튼은 만들지 않았다 — 메모는 같은 모달에서 유형 = 메모.
3. **`Lead에서 이어짐` 대신 명세 문구 `Lead에서`** (§5 활동·타임라인 항목).
4. **담당자 상세에 탭 도입**: 지금까지 탭이 없던 담당자 상세에 `개요 | 활동` 탭을 만들었다(활동 읽기 권한이 없으면 탭 줄을 그리지 않는다).
5. **새 권한 상수** `PERM.activityCreate`(`activity.create`, 확정 목록에 있다)를 추가하고 가짜 영업 사용자·`mock-auth.mjs`에 넣었다 — `permissions.test.ts`가 문서 표(활동 = 영업 담당자 O·영업 관리자 C)와 대조한다. `activity.update`는 서버 `availableActions`로 판단하므로 상수를 만들지 않았다.
6. **보관 고객 판단**: 고객사 상세는 `status`, 담당자·Lead·영업기회는 계약에 보관 여부 필드가 없어 서버 `availableActions`의 `ACCOUNT_ARCHIVED` 사유로 추정한다 — 그 밖의 경우는 서버 409가 알려 준다. 판단은 `activityBlockReason()` 한 함수에 모았다.
7. **종결 대상에도 활동을 기록한다**(전환 완료·부적격 Lead, 성공·실패 영업기회) — 처음엔 서버 동작을 따랐고, 계약 변경 `32cf45b`(Domain Expert 판정)로 확정됐다: 막는 조건은 보관 고객뿐. `＋ 활동 기록`은 읽기 전용 레코드에서도 활성이다(`tests/activity-tabs.test.tsx`의 `종결 대상에도 …` 4건으로 고정). 바뀌면 `activityBlockReason()`만 고친다.
8. **`/activities` 조건은 URL**(`type`·`owner`·`from`·`to`·`q`) — 새로고침·링크 공유. 기간은 기업 시간대의 하루 경계(`occurredAt[gte]` ≤ … < `occurredAt[lt]`, 종료일은 다음 날 0시 미만). 작성자 선택지는 구성원 조회(`/lookups/assignable-members`). cursor 목록이라 서버가 total을 주지 않아 **머리에 건수를 그리지 않고**, 이 화면에는 새 활동 기록 버튼을 두지 않았다(연결 대상 고르기는 명세에 없다).
9. **소요 시간(`durationMin`)**: 계약에 있으나 지시·명세에 입력 항목이 없다 — 서랍에 값이 있을 때만 읽기 전용으로 보이고, 기록·수정 폼에는 없다.
10. **고객사에서 담당자 선택**은 고객사 상세에서만(지시). 담당자·Lead·영업기회에서는 그 레코드로 고정이고 담당자 선택이 없다(영업기회 → 고객, 담당자 → 고객은 서버가 채운다).
11. 서랍 푸터 `수정`: 단건 조회가 끝나기 전에는 그리지 않는다(목록 항목에는 `availableActions`가 없다).

## 4. 계약·문서와 차이

| 항목 | 내용 |
|---|---|
| 명세 §5.1 | `관련 담당자` 필드·`☐ 후속 Task 만들기`: 담당자 선택은 고객사 상세에서만(지시), 후속 Task는 V4-FE-b 범위라 만들지 않았다 |
| 명세 §5 | `발생 시각 (n일 전)`을 항목마다가 아니라 **날짜 묶음 머리**에 `n일 전`으로 둔다(같은 날 묶음이라 중복 표기를 피함) |
| 명세 §5 | `활동 n`·`견적 n` 중 견적 탭은 이번 단위에 없다(V6). 영업기회 탭 순서는 `개요 · 활동 · 단계 이력` |
| 계약 | `ActivityCreateIn.durationMin`·`ActivityPatchIn.durationMin`: 위 결정 9. 그 밖의 필드·헤더·오류는 계약대로 |
| 계약에 없어 뺀 것 | 목록의 `최근 활동일`(lastActivityAt — 이번 계약에 없다), 활동 첨부·이메일 연동·알림(범위 밖) |

설계 이탈: 없음(공유 인터페이스·API 규약 변경 없음). FE-03b 클라이언트는 cursor 목록을 이미 지원한다(`buildListParams`의 `limit`·`cursor`) — 추가한 것 없음.

## 5. 건드린 공통 파일 (최소)

`src/app/routes.tsx`(화면 등록 한 줄) · `src/auth/user.ts`(`PERM.activityCreate`) · `src/auth/fakeUsers.ts`(가짜 영업 사용자 권한) · `scripts/mock-auth.mjs`(점검용 권한) · `package.json`(`activity-check` 스크립트) · `src/styles/crm-ext.css`(끝에 `c-act-*` 블록) · 상세 4개(탭 추가) · 시험 3개(탭·`/activities`가 자리 표시가 아니게 된 기대 갱신). 목록·레코드 상세 공통 컴포넌트, forms/core, 오류 매핑표, eslint, ci.sh, 초점 복귀 공통 코드는 건드리지 않았다.

## 6. 검증 (실제 실행한 것)

- 계약 변경 `32cf45b`(Backend, `de45e33` 위)를 `git merge`로 가져왔고 `npm run check:api` 일치. OpenAPI·생성 타입 변경은 Problem.code·nextAction 열거 추가뿐(`TASK_TARGET_CLOSED`·`CHOOSE_OPEN_TARGET`) — Task 단위(V4-FE-b)가 오류 매핑표에 반영한다. 이 단위는 오류 매핑표를 건드리지 않았다.
- Vitest 활동 시험 68개: `tests/activity-timeline.test.tsx`(정렬·날짜 묶음·유형 필터·더 보기·fromLead·빈/오류·시각 보조) · `tests/activity-tabs.test.tsx`(네 상세의 탭 연결·필터 키·건수·권한·보관·종결 대상 기록·`/activities` 조건) · `tests/activity-form.test.tsx`(유형별 필수·연결 고정·고객의 담당자만·422·409·성공 반영·수정 읽기 전용·412·서랍). 기존 시험 4개의 기대를 갱신(활동 탭이 생김).
- 브라우저 점검 `npm run activity-check` → `docs/activity-check/summary.md`·`contrast.md`: 라이트·다크 × 1440·1100·1024·390 × (활동 탭 4곳·`/activities`·더 보기 뒤·메모 필터·기록 모달·상세 서랍·수정 모달·보관 고객) 가로 스크롤 0, 콘솔 오류·경고 0, 예외 아닌 대비 미달 0. 닫은 뒤 초점 복귀(기록 모달 → `＋ 활동 기록`, 서랍 → 항목)와 키보드만으로 `탭 → 활동 기록 → 서랍 → 수정 → 저장 → 항목 초점` 통과. 브라우저 시계 고정(2026-12-01).
- 스크린샷: `frontend/docs/screenshots/v4fea-*.png`.
- 영향 확인: 기존 상세 화면 점검 `detail-check`·`customer-check`·`lead-check`·`opportunity-check`를 탭 추가 뒤 각각 실행 — 모두 종료 코드 0(가로 스크롤·콘솔·대비 기준 통과). 이 점검들이 다시 쓰는 산출 문서·스크린샷은 이 단위 변경이 아니라 되돌렸다(활동 탭이 생긴 상세 스크린샷은 다음 해당 단위에서 갱신).

## 7. 미실행·남은 것

- **실서버 대조**(Backend 최종 병합 뒤): 가짜 응답 계층은 계약 기준 추정 — 실제 오류 본문(특히 409 `CONTACT_NOT_IN_ACCOUNT`의 `errors[]` 유무)·`fromLead`가 단건 응답에서 어떻게 오는지·보관 고객의 담당자 `availableActions` 사유 코드는 live에서 확인해야 한다.
- 개요 탭의 최근 활동 미리보기(영업기회·Lead), 홈의 활동 요약, `최근 활동일` 열은 범위 밖.

## 8. 활동·Task 결합 브랜치 (task/V4-FE-activity-task)

- 활동 단위(`21bfdc3`)에 `29a464e`(V4-FE-b Task 화면)와 Backend 구현 `2a1fedd`를 각각 병합 커밋으로 가져왔다(rebase 없음). 충돌은 `scripts/mock-auth.mjs`·`src/auth/fakeUsers.ts`·`src/styles/crm-ext.css`·`tests/shell.test.tsx` — 모두 양쪽 내용을 살렸다(권한은 `activity.create` + `task.create`·`task.complete`, CSS 두 블록 유지, 자리 표시 제외 목록은 `/tasks`·`/activities` 둘 다). `backend/`·OpenAPI·생성 타입은 `2a1fedd` 그대로(`git diff 2a1fedd -- backend frontend/src/api/generated` 0줄, `check:api` 일치). 병합 뒤 `error-catalog` 시험 3건이 해소됐다.
- **`Task 취소`**: Task를 취소하는 버튼 이름을 서랍 푸터·확인 창 확인 버튼 모두 `Task 취소`로(창 닫기 `취소`와 구분). 확인 창 제목 `'…' Task를 취소합니다.`, 토스트 `'…' Task를 취소했습니다.`로 일관.
- **열린 Task 패널**(`src/task/OpenTasksPanel.tsx`): 고객사·Lead·영업기회 상세의 관련 패널에 `열린 Task` 묶음 — 기존 `RelatedSection`·`TaskRow`를 쓴다. 건수는 `relatedCounts.openTasks`(없으면 조회한 total), 기한 순 최대 5건(`GET /tasks?status=OPEN&<연결 키>=<id>&sort=dueAt`), 지남·오늘은 서버 값, 제목 = Task 서랍, `전체 보기` = `/tasks?<opportunity|lead|account>=<id>`(전체 범위를 볼 수 있으면 `scope=all` 포함), `＋ Task` = 그 레코드가 연결로 미리 채워진 등록 폼. `＋ Task`는 종결 대상(전환 완료·부적격 Lead, 성공·실패 영업기회)과 보관 고객에서 비활성 + 사유(`종결된 대상에는 새 Task를 만들 수 없습니다. (전환 완료)`·`보관된 고객입니다.`) — 판단은 `taskBlockReason()` 한 함수(레코드 상태로). 이미 있는 Task의 완료·`Task 취소`는 종결 대상에서도 서랍에서 된다. 담당자 상세에는 없다(계약에 Task 연결 없음). 상태 영역 `record-open-tasks`.
- **연결 필터**: Task 목록이 `opportunity`·`lead`·`account` 조건(URL)을 받아 서버 필터 `opportunityId`·`leadId`·`accountId`로 보낸다. 걸려 있으면 필터 줄에 `<대상>의 Task만 보는 중` + `필터 해제`.
- **서로의 건수**: 활동을 기록하면 `activities`·`accounts`·`contacts`·`leads`·`opportunities`를, Task를 만들고 바꾸면 `tasks`·`accounts`·`leads`·`opportunities`(`TASK_REFRESH_KEYS`)를 다시 조회한다 — 탭 건수(`활동 n`)와 패널 건수가 각자 갱신된다(`tests/record-open-tasks.test.tsx`).
- **활동 유형 필터**는 `전체 | 통화 | 이메일 | 방문 | 미팅 | 메모` 유지(Frontend 결정) — `docs/ux/screen-spec-draft.md`의 해당 문장 고침 + §10 409 문구표에 `TASK_TARGET_CLOSED` 행(v1.1.3 변경 이력).
- 가짜 응답 묶음: `src/dev/activity/composite.ts`(`createCombined` — 고객·Lead·영업기회 위에 Task 계층 + 활동 계층, `relatedCounts.openTasks`·`activities` 채움). 시험·`activity-check`가 같은 묶음을 쓴다.

### 실서버 대조 (Backend 2a1fedd, 자기 compose 프로젝트, 시드 = README 절차 `provisioning admin` → `dev-users`)

시험: `tests/live-activity.test.ts`(14)·`tests/live-task.test.ts`(14) — `ci.sh` live 파일 목록에 추가, `LIVE_MIN_PASSED` 73 → 101(합산 설명은 ci.sh 주석). `tests/live-opportunity.test.ts`의 `relatedCounts` 기대를 `{activities: 0, openTasks: 0, quotations: null}`로 고쳤다(견적은 V6 전이라 null). 로그인 시험 도우미(`tests/helpers/liveClient.ts`)는 같은 IP 분당 20회 제한 때문에 파일 사이에 세션 쿠키를 임시 파일로 나눠 쓴다(잠금 파일로 첫 로그인만).

| 확인한 것 | 결과 |
|---|---|
| 활동 cursor 목록(limit·nextCursor·정렬 `-occurredAt`, 동률 안정, 끝에서 null, `INVALID_SORT`·`PAGE_SIZE_EXCEEDED`·잘못된 cursor 400) | 일치 |
| 필터 accountId·contactId·leadId·opportunityId·activityType·ownerUserId·occurredAt[gte\|lt]·q, 허용 밖 필터 400 | 일치 |
| 영업기회 타임라인에 원본 Lead 활동 `fromLead=true`(Lead 타임라인은 false) | 일치. 단건 응답의 `fromLead`는 목록 항목 값을 이어 쓴다(서랍) |
| 기록: 유형별 필수(메모 body·그 외 subject)·연결 없음 422 `accountId:REQUIRED`(문구 `연결할 고객·담당자·Lead·영업기회를 하나 이상 선택해 주세요.`)·영업기회만 → 고객 자동·담당자만 → 고객 자동·Lead만 → 고객 없음 | 일치 |
| 409 `CONTACT_NOT_IN_ACCOUNT`: **`errors[]`는 빈 배열**, `nextAction: CHOOSE_CONTACT`, `detail` 한글 문구 | 화면은 배너(공통 규칙) — 가짜 응답을 같게 맞췄다(이전: nextAction 없음) |
| 보관 고객 409 `ACCOUNT_ARCHIVED`(고객·그 고객의 담당자·영업기회 연결 모두) | 일치. 보관 고객의 담당자 상세 `availableActions`에 `ACCOUNT_ARCHIVED` 사유가 와서 `＋ 활동 기록` 비활성 추정이 실제로 동작. **종결된 영업기회는 보관 고객 아래여도 `availableActions`에 보관 사유가 없다**(`INVALID_STATE_TRANSITION`) → 그 경우 버튼은 활성이고 서버 409가 알려 준다(진행 중 영업기회는 보관을 막으므로 해당 없음) |
| 수정: If-Match 없음 428·옛 버전 412(currentVersion)·제목/내용/발생 시각, 통화 제목 비움 422, 메모 내용 비움 422, 유형·연결은 못 바꾼다 | 일치 |
| 작성자 또는 영업 관리자만 수정, 영업 담당자는 남의 활동(공유 고객 근거)을 못 본다, 단건 `availableActions=[update]` | 일치 |
| 종결 대상(부적격·전환 완료 Lead, 실패 영업기회)에 활동 기록 201, 대상 상태 불변 | 일치 |
| relatedCounts(고객·담당자·Lead·영업기회 단건) = 목록 건수(영업기회는 원본 Lead 활동 포함), 기록하면 +1 | 일치 |
| Task 목록(page·pageSize·total, status·ownerUserId·dueBucket·q·opportunityId·leadId, 정렬 `dueAt`·`-dueAt`) | 일치. **`dueBucket`을 `status=OPEN` 없이 보내도 400이 아니라 200**(계약 설명은 OPEN만) — 화면은 열린 Task에서만 보내므로 영향 없음, 가짜 응답을 실제에 맞췄다 |
| 기한 정확히 하나: 둘 다·둘 다 없음 422(필드 경로 `dueDate`·`dueAt`) | 일치(화면은 기한 칸으로 매핑) |
| isOverdue·dueBucket 실제 값(먼 과거 `OVERDUE`, 먼 미래 `LATER`, 종결은 false·null), change-due 뒤 서버 재판정 | 일치 |
| 취소 사유: 키 없음 422 `reason:REQUIRED`, 공백 422 `reason:REASON_REQUIRED` | 일치(화면은 필드 경로로 사유 칸). 가짜 응답을 이 구분에 맞췄다 |
| 종결 뒤 행위 409 `TASK_CLOSED` + `CREATE_FOLLOW_UP`, 종결된 Task `availableActions` 전부 `enabled=false`·`TASK_CLOSED` | 일치 |
| 영업 담당자가 타인에게 배정해 생성 403 `FORBIDDEN`(detail null, errors []) | 화면은 담당 칸을 본인으로 고정해 이 응답이 오지 않는다 — 응답 모양과 어긋남 없음 |
| `TASK_TARGET_CLOSED`: 전환 완료 Lead → `related=[{type:opportunity,…}]`, 부적격 Lead·실패 영업기회 → 빈 related, 연결 대상 중 하나라도 종결이면 거부, 이미 있던 Task는 종결 뒤 완료 가능 | 일치 |
| 보관 고객 409 `ACCOUNT_ARCHIVED`(Task) | 일치 |
| `INACTIVE_ASSIGNEE`(비활성 구성원 배정) | **미대조** — 시드에 비활성 구성원이 없고 만들 API도 없다 |

**개발 서버 프록시 실제 브라우저 흐름**(`npm run live-activity-flow` → `docs/activity-check/live-flow.md`, 스크린샷 `docs/screenshots/v4fe-live-*.png`): 영업 담당자 로그인 → 고객사 상세에서 활동 기록(통화)·메모 → 타임라인·탭 건수 → 열린 Task 패널에서 Task 등록(고객사 연결 미리 채움)·두 번째 Task → 전체 보기(연결 필터) → 내 할 일에서 완료 → 다른 Task `Task 취소`(사유) → 전환 완료 Lead 상세에서 활동 기록은 되고 `＋ Task`는 비활성 + 사유 → 종결된 Lead의 Task를 완료하며 후속 Task → 실서버 409 → `연결 바꾸기` → 등록. 25단계 통과. **이 흐름에서 개발 모드(StrictMode)에만 나는 결함을 찾아 고쳤다**: Task 등록 폼의 연결 종류 효과가 `첫 실행 건너뛰기` 플래그를 써서, 개발 서버의 효과 이중 실행이 미리 채운 연결(`＋ Task`의 레코드)을 지웠다 → 이전 값과 비교하는 방식으로 고쳤고 StrictMode 시험을 더했다(`활동 기록` 모달의 담당자 선택 효과도 같게). 같은 `첫 실행 건너뛰기` 패턴이 V3 영업기회 폼(`OpportunityForm`의 담당자 선택)에도 있다 — **이번 범위 밖이라 고치지 않았다**(개발 모드에서 수정 모달을 열면 담당자 선택이 비워질 수 있음, 확인 필요).

## 9. 판단 근거가 서버 값으로 바뀐 것 (계약 235b84c, V4-BE-b) · 4a2ff3a 맞춤

- **`＋ 활동 기록`·`＋ Task`는 단건 응답의 `availableActions`로만 판단한다.** 고객·담당자·Lead·영업기회 **단건**에 `log-activity`·`add-task`가 더해진다(목록 항목에는 없다). 항목이 없으면(권한 없음) 버튼을 그리지 않고, `enabled:false`면 비활성(`aria-disabled`) + 사유(버튼 `title`·`aria-describedby`·화면 글자), 가능이면 활성. 화면이 레코드 상태(보관·종결)로 스스로 판단하던 `activityBlockReason`·`taskBlockReason`·`accountArchived`는 없앴다(`src/activity/api.ts`의 `findAction`·`logActivityReason`, `src/task/OpenTasksPanel.tsx`의 `addTaskReason`만 남았다 — 사유 **문구**를 정할 뿐 판단하지 않는다).
- 사유 문구: `ACCOUNT_ARCHIVED` → 공용 매핑표 `보관된 고객입니다.`. `TASK_TARGET_CLOSED`는 매핑표 문구(`…진행 중인 대상을 선택해주세요.`)가 버튼 맥락에 어색해 화면 문구 `종결된 대상에는 새 Task를 만들 수 없습니다.` + 대상 상태(전환 완료·부적격·성공·실패, 설명용). `CONTACT_NOT_IN_ACCOUNT`(비활성 담당자)는 `비활성 담당자에게는 활동을 기록할 수 없습니다.` 공용 매핑표 기본 문구는 바꾸지 않았다.
- 표와 화면(`tests/record-actions.test.tsx`가 칸마다 고정): 고객 보관 → 두 행위 `ACCOUNT_ARCHIVED` / 담당자 → `log-activity`만(고객 보관 `ACCOUNT_ARCHIVED`, 비활성 `CONTACT_NOT_IN_ACCOUNT`), Task 패널·버튼 없음 / Lead → `log-activity` 항상 가능, `add-task`는 전환 완료·부적격이면 `TASK_TARGET_CLOSED` / 영업기회 → 고객 보관이면 두 행위 `ACCOUNT_ARCHIVED`(종결보다 우선), 아니면 `add-task`는 성공·실패일 때 `TASK_TARGET_CLOSED`, `log-activity`는 가능. 종결 Lead·영업기회에서 `＋ 활동 기록`이 활성인 것은 서버가 가능으로 주기 때문이다.
- **헤더 액션·`⋯` 메뉴에는 중복되지 않는다.** 헤더는 화면이 정한 행위 정의(specs)에 있는 것만 그리므로 이 두 action은 나오지 않는다(시험이 헤더 안에 두 버튼·`data-action`이 없음을 확인). 비활성으로 보여 주는 쪽은 탭·패널의 버튼뿐이다.
- 서버가 가능으로 줬는데 저장 때 409가 오는 경우(그사이 상태가 바뀜)의 기존 처리(공통 배너)는 그대로. 전체 활동 화면·Task 목록의 `＋ 신규 Task`는 대상 단건을 모르므로 지금처럼 서버 응답으로 처리한다(연결 검색 후보의 종결 표시는 검색 응답의 상태로).
- 가짜 응답: `src/dev/activity/composite.ts`의 `recordActions`가 네 리소스 단건에 표대로 두 행위를 더한다(`perms`로 권한 없음 = 항목 없음).
- live: `tests/live-activity.test.ts`·`tests/live-task.test.ts`에 단건 두 행위의 실제 값(가능·보관 고객·비활성 담당자·종결 Lead·실패 영업기회·권한 없는 역할, 요청 거부와 같은 코드) 각 1건 — 합 103. V2·V3 live 시험의 `availableActions` 정확 일치 기대는 끝의 두 행위를 반영해 고쳤다.

### 4a2ff3a 맞춤 (Backend가 관찰을 반영해 바꾼 동작)

- Task 취소 사유: 키 누락·null·빈 문자열·공백 **모두 `REASON_REQUIRED`**. 지난번 실제에 맞추느라 가짜 응답에 두었던 `REQUIRED` 구분을 되돌렸다(화면은 처음부터 필드 경로로 사유 칸에 붙여 코드에 의존하지 않는다). live 기대도 하나로.
- `GET /tasks`의 `dueBucket`은 열린 Task로 한정: 열림이 아닌 `status`와 함께면 `400 INVALID_FILTER`(가짜 응답·live 같게). 화면은 상태가 열림이 아니면 URL에 `due`가 남아 있어도 `dueBucket`을 보내지 않는다(`tests/task-list.test.tsx`).
- 초점(공통 경로): Task 서랍에서 완료·`Task 취소`가 성공하면 행위 버튼이 모두 비활성이 되므로 `useSettleFocus` + `closeSettled`로 — 다음에 할 수 있는 행위(`후속 Task 만들기`), 없으면 서랍 제목. 열린 Task 패널에서 서랍을 닫았을 때 항목이 사라졌으면 다음 항목, 없으면 `＋ Task`(없으면 `전체 보기`), 서랍을 연 때의 순서로 다음을 정하고 닫힘·재조회가 모두 반영된 첫 커밋에서 옮긴다(시간 지연 없음). 활동 쪽은 행위로 사라지는 요소가 없다(수정은 같은 항목이 남아 연 항목으로 복귀).
- 영업기회 수정 폼의 담당자 선택(`첫 실행 건너뛰기` 플래그 → StrictMode 이중 실행에서 비워짐)을 Task·활동 폼과 같은 방식(이전 값 비교)으로 고쳤고 StrictMode 시험을 더했다. 같은 패턴 점검: 코드 전체에서 `useRef(true)`·`first.current` 형태는 이 한 곳뿐이었다(Lead 전환 `ConvertDialog`는 이미 이전 값 비교, `ProductForm` 세율 채우기는 한 번 채우는 멱등 동작이라 안전, 고객사·담당자 폼에는 해당 패턴 없음).
- 한글 줄바꿈: 전역 규칙이 없었다 → `.p-app { word-break: keep-all }` + 본문·배너·토스트·도움말·모달·서랍에만 `overflow-wrap: anywhere`(표 칸에 주면 최소 폭이 줄어 열이 눌린다)를 `crm-ext.css` 끝에 더했다. 벤더 pallet.css는 그대로.
- `frontend/scripts/run-checks.mjs`의 CHECKS에 `activity-check`·`task-check` 추가(12종).
