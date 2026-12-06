# V4-FE-b Task — 목록·서랍·등록/수정·완료·취소·기한 변경·재배정

계약: `backend/openapi/openapi.json`·`frontend/src/api/generated`(Backend 계약 커밋 de45e33). **계약 기준 가짜 응답 계층으로 만들고 시험했다 — 실서버 대조는 하지 않았다**(Backend 최종 병합 뒤 따로).
명세: `docs/ux/screen-spec-draft.md` §8(Task), §1, §10·§11 / `ui-sitemap.md` / `user-flows.md` 흐름 4.

## 파일

| 파일 | 내용 |
|---|---|
| `src/task/tasks.ts` | 타입·라벨·목록 정의(`makeTaskList`)·기한 표기(`formatDue`)·시각 변환(`zonedLocalToIso`)·API 호출(`prepareCreateTask`·`preparePatchTask`·`prepareTaskAction`)·`canLinkTask`(막는 조건을 모은 한 곳) |
| `src/task/TaskListPage.tsx` | `/tasks` 목록(FE-03c) + 완료 체크 + 서랍 연결 |
| `src/task/TaskDrawer.tsx` | 상세 서랍 480(FE-03d `Drawer`) — `availableActions`로 푸터 버튼 |
| `src/task/TaskForm.tsx` · `DueFields.tsx` | 등록·수정 모달, 기한 입력(날짜만 / 날짜와 시각) |
| `src/task/TaskDialogs.tsx` | 완료·취소(사유)·기한 변경·재배정 창 |
| `src/task/chips.tsx` | 상태 칩, 지연·오늘 칩(색만으로 구분하지 않음) |
| `src/dev/task/fakeTaskServer.ts` | 시험용 가짜 응답 계층(개발 전용, 고정 시각) |
| `tests/task-list·task-detail·task-forms.test.tsx`, `tests/helpers/taskEnv.tsx` | Vitest |
| `scripts/task-check.mjs` (`npm run task-check`) | 브라우저 점검, 결과 `docs/task-check/summary.md`, 스크린샷 `docs/screenshots/task-*.png` |

## 목록

- 경로 `/tasks`(sitemap 그대로), 주 버튼 `＋ 신규 Task`(`task.create`).
- 조건은 URL: `scope`(`내 할 일`(기본) | `전체`) · `status`(`열림`(기본) | `완료` | `취소`) · `due`(`전체 | 지연 | 오늘 | 이번 주 | 이후` → 서버 `dueBucket`, **열림일 때만**, 상태를 바꾸면 풀린다) · `q` · `sort`(기본 `dueAt` 오름차순 — 서버 정렬) · `page`.
- `전체` 범위는 `task.reassign`(영업 관리자)이 있을 때만 보인다. 근거: 계약 목록 설명 "영업 담당자는 자기 담당 Task만" + 권한 표(재배정·타인 Task = 관리자). 영업 담당자에게는 범위 선택이 없다(내 것뿐). 권한이 없는데 URL이 `scope=all`이어도 내 것만 조회한다.
- **열 결정(Frontend)**: 완료 체크 | 제목 | 기한 | 연결 | 담당 | 상태. 720px 미만에서 담당·상태 열을 숨긴다(기존 목록 규칙의 낮은 우선순위).
  - 기한: 날짜만이면 `YYYY-MM-DD`, 시각이 있으면 `YYYY-MM-DD HH:mm`(기업 시간대). 지연(서버 `isOverdue`)이면 `⚠ 지남` 칩, 오늘(서버 `dueBucket=TODAY`)이면 `오늘` 칩. 화면은 날짜를 다시 비교하지 않는다. 종결 Task는 칩 없음.
  - 연결: 영업기회 · Lead · 고객사 링크(각 읽기 권한이 있을 때만 링크, 없으면 글자).
  - 완료 체크: 열린 Task에만, `button`(이름 `완료 처리: <제목>`). 완료·취소 행은 `✓`/`—` 표시(이름 `완료됨`/`취소됨`).
- 행 클릭 = 서랍(`?task=<id>`를 목록 조건 옆에 둔다 — 뒤로가기·새로고침·링크 공유에서 같은 서랍).

## 서랍·행위

- 서랍 본문: 기한 · 담당 · 연결 · 완료 시각/취소 사유 · 원본 Task(후속이면) · 등록일 · Task 내용(메모).
- 푸터(서버 `availableActions`): `기한 변경` · `취소`(danger) · `완료 처리`(주) · `⋯`(`수정`·`재배정`). 목록에 없는 행위는 그리지 않는다. 종결(완료·취소)이면 모두 `enabled=false`(TASK_CLOSED) → 비활성 + 사유 문구, 본문 아래 안내와 `후속 Task 만들기`.
- **완료**: screen-spec §8에 확인 모달 규정이 있어 따른다 — `완료 후에는 다시 열 수 없습니다.` + `☐ 후속 Task 만들기`(켜면 완료 뒤 같은 연결로 등록 폼, `reopenedFromTaskId`). 목록의 완료 체크와 서랍이 같은 창을 쓴다. 토스트에 Task 제목.
- **취소**: 사유* 확인 창(`REASON_REQUIRED` → 사유 칸 아래). **기한 변경**: 날짜만/날짜와 시각, 정확히 하나 전송. **재배정**: 구성원 조회(활성 구성원, 현재 담당 제외), 409 `INACTIVE_ASSIGNEE`는 담당 칸 + 배너.
- 오류: 412 → 창 안 배너 `최신 내용 불러오기`(상세를 다시 읽고 다음 제출부터 새 버전). 409 `TASK_CLOSED` → 서랍(또는 목록의 오류 토스트)에 안내 + `후속 Task 만들기`(CREATE_FOLLOW_UP → 같은 연결로 등록 폼). 403 등은 창 안 배너. 실패하면 아무것도 바뀌지 않는다(원위치).
- 업무 전이라 `되돌리기`는 없다.

## 등록·수정 폼

- 제목*, 기한*(`날짜만 | 날짜와 시각`, 정확히 하나만 전송 — 시각은 기업 시간대 값을 ISO(UTC)로), 담당, 연결, 메모.
- 담당: `task.reassign`이 있으면 활성 구성원 선택(기본 나, 본인이면 `ownerUserId` 생략), 없으면 본인 고정 표시(screen-spec §8 [DE FE-6]). 그래도 서버가 403을 주면 담당 칸 오류로도 보인다.
- 연결: `연결 없음 | 영업기회 | Lead | 고객사`(읽기 권한이 있는 종류만) + 검색 선택(콤보박스). 종류를 바꾸면 선택이 비워진다. 하나만 보낸다. 후속 Task는 원본의 연결(영업기회·Lead·고객사 id 모두)을 읽기 전용으로 보이고 그대로 보낸다.
- 수정: 제목·메모만(계약 `TaskPatchIn`), If-Match. 기한·담당은 각 행위로.
- 오류 매핑: 422 필드(`title`·`dueDate`·`dueAt`·`ownerUserId`, `accountId`/`leadId`/`opportunityId` → 연결 칸), 409 `INACTIVE_ASSIGNEE` → 담당 칸, 409 `ACCOUNT_ARCHIVED` → 연결 칸(배너도 함께), 412 → 최신 내용 불러오기.

## 종결 대상에 새 Task (계약 32cf45b — 409 TASK_TARGET_CLOSED, nextAction CHOOSE_OPEN_TARGET)

- 전환 완료·부적격 Lead, 성공·실패 영업기회(연결 대상 중 하나라도)에 `POST /tasks`는 거부된다. 고객은 보관(ACCOUNT_ARCHIVED)만. 이미 있던 Task의 행위(완료·취소·기한 변경·재배정·수정)는 대상이 종결돼도 막히지 않는다 — 화면도 막지 않는다.
- 오류 매핑표(`api/errorCatalog.ts`): 문구 `종결된 대상에는 새 Task를 만들 수 없습니다. 진행 중인 대상을 선택해주세요.`(원인 + 다음 조치), 표시 = 연결 칸(field), `CHOOSE_OPEN_TARGET` = 화면이 처리(버튼 이름 없음). screen-spec §10 표에는 아직 없다 — 문서 반영은 Architect 묶음.
- 등록 폼: 409가 오면 연결 칸 아래에 같은 문구(+ 배너). `related[]`에 진행 중 영업기회가 있으면 `'<이름>'(으)로 연결 바꾸기` 버튼 한 번으로 연결 종류·대상을 그 영업기회로 바꾼다(저장은 `등록`을 다시 누른다). 비면 `진행 중인 대상을 선택하세요.` 안내만. 후속 Task의 원본 연결이 종결이라 거부되면 읽기 전용 연결이 풀려 직접 고를 수 있다(원본 참조는 유지).
- 연결 검색: 응답에 상태가 있어(영업기회 `status` WON·LOST, Lead `status` CONVERTED·DISQUALIFIED) 종결 대상은 `… 종결` 표시와 함께 보이되 고를 수 없다(공통 `ComboOption.disabled` 추가). 고객은 활성만 검색.

## 상태 영역 이름(`data-state-region`)

`task-list`(목록: loading·empty·no-results·error) · `task-detail`(서랍 본문) · `owner-select`(구성원 조회: loading·error·ready) · `toast`(공통).

## 결정 목록(Frontend가 근거를 두고 정한 것)

1. 열 구성(위 표), 낮은 우선순위 열(담당·상태).
2. `전체` 범위 노출 = `task.reassign` 보유. 영업 담당자는 범위 선택 없음.
3. 서랍 상태를 URL(`?task=`)에 둔다. 닫으면 `replace`로 목록 조건만 남긴다. 닫은 뒤 초점은 연 요소 → 그 행 링크 → 첫 행 링크 → `＋ 신규 Task` 순.
4. 완료 확인 창은 screen-spec §8 규정대로 둔다(체크·서랍 공통). 완료한 행이 빠진 뒤 초점은 다음 행의 완료 체크(없으면 `＋ 신규 Task`).
5. 지연 표시 글자 `지남`(요청 지시). 서랍 상태 칩 `열림|완료|취소` + 지연·오늘 칩.
6. 새 Task를 붙일 수 있는 대상 조건은 `canLinkTask` 한 곳(32cf45b 이후: 종결 Lead·영업기회 거부 — 검색 후보를 막는 데 쓴다. 서버 거부는 409로도 처리).

## 건드린 공통 파일

`src/app/routes.tsx`(Task 경로 한 줄) · `src/auth/user.ts`(PERM: taskCreate·taskComplete·taskReassign) · `src/auth/fakeUsers.ts`·`scripts/mock-auth.mjs`(영업 역할에 task.create·task.complete, 관리자에 task.reassign) · `src/api/errorCatalog.ts`(TASK_TARGET_CLOSED·CHOOSE_OPEN_TARGET) · `src/forms/Combobox.tsx`(`disabled` 후보) · `src/styles/crm-ext.css`(Task 조각 CSS) · `eslint.config.js`·`package.json`(task-check) · `tests/shell.test.tsx`(Task는 더 이상 자리 표시 아님) · `tests/error-catalog.test.ts`.

## 계약에 없어 뺀 것 · 문서와 계약의 차이

- 완료의 결과 메모: screen-spec §8은 `결과 메모`를 말하지만 `complete`에 본문이 없다 → 메모 칸 없음.
- 목록 항목에 `availableActions`가 없다 → 목록의 완료 체크는 `task.complete` 권한으로 판단하고 실패는 창 안 배너/오류 토스트.
- `lastActivityAt`·홈 요약·열린 화면의 주기적 재조회(screen-spec §8 "일정 간격으로 다시 조회"): 창 초점 복귀 재조회(기본 동작)만 있고 간격 재조회는 두지 않았다(공통 목록 훅을 건드리지 않기 위해).
- 담당자(Contact) 연결 Task는 계약에 없다(Task 연결 = 영업기회·Lead·고객사).
- 취소 사유 422의 필드 이름이 계약에 명시돼 있지 않아 `reason`으로 매핑한다.

## 시험

Vitest `tests/task-*.test.tsx`(가짜 응답, 고정 시각 — 현재 날짜 무관), 브라우저 `npm run task-check`(두 테마 × 1440·1100·1024·390, 키보드 흐름). live 시험은 쓰지 않았다.

## 판단 근거가 서버 값으로 (계약 235b84c, V4-BE-b)

- 고객사·Lead·영업기회 상세의 `열린 Task` 패널 `＋ Task`는 **단건 응답의 `add-task`**로만 판단한다: 항목 없음(권한 없음) = 버튼 없음, `enabled:false` = 비활성 + 사유(`ACCOUNT_ARCHIVED` 공용 문구, `TASK_TARGET_CLOSED`는 `종결된 대상에는 새 Task를 만들 수 없습니다.` + 대상 상태), 가능 = 활성. 고객 보관이 종결보다 우선(서버 값). 담당자 상세에는 `add-task`가 없어 패널도 없다. 화면이 레코드 상태로 판단하던 `taskBlockReason`은 없앴다(§6의 `canLinkTask`는 **연결 검색 후보**의 종결 표시용으로만 남는다 — 검색 응답의 상태). 자세한 표·시험: `v4-fe-activity.md` §9.
- Task 취소 사유는 키 누락·null·빈 문자열·공백 모두 `REASON_REQUIRED`(4a2ff3a), `dueBucket`은 열림이 아닌 `status`와 함께면 `400 INVALID_FILTER` — 화면은 상태가 열림일 때만 보낸다.
- Task 서랍의 완료·`Task 취소` 성공 뒤 초점은 공통 경로(`useSettleFocus`·`closeSettled`): `후속 Task 만들기`, 없으면 서랍 제목.
