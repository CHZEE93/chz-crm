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
