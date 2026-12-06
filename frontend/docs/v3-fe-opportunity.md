# V3-FE 영업기회 화면 기록

- 작성 2026-12-05 · Frontend (V3-FE) · 브랜치 `task/V3-FE-opportunity` (기준: Backend 계약 커밋 `71d648d` + develop 병합 `16e039a` + V1-FE-b `1d458a7` 병합 `a0fc95d`)
- 기준: `docs/ux/screen-spec-draft.md` §1·§4·§5·§10·§11 · `docs/ux/crm-layout-principles.md` · `docs/architecture/api-conventions.md` §3.1·§6.2 · 계약 `backend/openapi/openapi.json`·`frontend/src/api/generated`(`check:api` 일치)
- 공통 컴포넌트 사용법: [`fe-03c-list-view.md`](fe-03c-list-view.md) · [`fe-03d-record-detail.md`](fe-03d-record-detail.md) · [`fe-03e-forms-modals.md`](fe-03e-forms-modals.md) · [`fe-03b-api-client.md`](fe-03b-api-client.md) · 조회·이관: [`v1-fe-customer.md`](v1-fe-customer.md) §10
- 화면·시험은 처음에 계약 기준 **가짜 응답 계층**(`src/dev/opportunity/fakeOpportunityServer.ts`) 위에서 만들었고, **실서버 대조는 §11에서 수행했다**(V3-BE 최종 240cd4a 병합 뒤).

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 도메인 API 함수 | `src/opportunity/api.ts` | `/pipeline-stages`(5분 캐시 `usePipelineStages`, 키 `['lookups','pipeline-stages']`)·`stage-history`·등록(`prepareCreateOpportunity`)·수정(`prepareUpdateOpportunity`, 멱등 키 없음)·행위 4개(`prepareOpportunityAction`: change-stage·lose·reopen·transfer — If-Match + 새 멱등 키). 실패 사유 코드셋 이름 `LOSS_REASON` |
| 목록 정의·열 | `src/opportunity/lists.tsx` | 조건 ↔ URL ↔ API 파라미터(`makeOpportunityList(meId)`, 훅 `useOpportunityList`), 열, 금액·날짜 표시, `지남` 칩 |
| 목록 화면 | `src/opportunity/OpportunityListPage.tsx`, `OpportunityFilters.tsx` | `/opportunities` — 테이블 보기와 Kanban 보기(`?view=kanban`)가 같은 목록 머리·검색·내 것·담당자 조건을 쓴다 |
| Kanban | `src/opportunity/KanbanBoard.tsx` | 열 = 진행 단계(`/pipeline-stages` 순서), 열 머리 = `stage-summary`, 카드 = 단계별 `?stageId=`. 키보드 탐색·복귀 초점 |
| 상세 | `src/opportunity/OpportunityDetailPage.tsx`, `StageHistory.tsx` | FE-03d 틀 + 단계 진행 바 + 탭 `개요`·`단계 이력` + 관련 패널(고객사·담당자) |
| 폼 | `src/opportunity/OpportunityForm.tsx` | 등록·수정 모달(FE-03e). 고객사 콤보박스·담당자 선택(고객의 활성 담당자)·소유자 선택·예상 공급가액(Money)·예상 수주일 |
| 실패·재개 | `src/opportunity/ActionDialogs.tsx` | 실패 처리(코드값 사유* + 메모, `requiresNote`면 필수)·재개(사유* + 필요할 때만 돌아갈 단계) |
| 이관 | `src/customer/TransferDialog.tsx`(공통, 작게 확장) | V1-FE-b 이관 모달에 `kind: 'opportunity'`를 더했다(새 컴포넌트를 만들지 않음) |
| 경로 연결 | `src/opportunity/index.ts`, `src/app/routes.tsx` | `opportunities`·`opportunities/:id`의 자리 표시를 실제 화면으로 교체(권한 가드·메뉴 그대로). 개발용 `/dev/list/opportunities…`는 그대로 |
| 가짜 응답 계층 | `src/dev/opportunity/fakeOpportunityServer.ts` | 계약 기준 `fetch` 대역(개발 전용 — 앱 번들에 안 들어간다). 고객·담당자·구성원 조회는 고객 가짜 응답 계층에 위임. §6 |
| 확인 도구 | `scripts/opportunity-check.mjs`(`npm run opportunity-check`), `scripts/mock-auth.mjs` | 브라우저 확인. `mockAuth`가 영업기회·단계 경로에 빈 응답을 준다(고객사와 같은 이유) |
| 테스트 | `tests/opportunity-list.test.tsx`(16) · `opportunity-detail.test.tsx`(16) · `opportunity-forms.test.tsx`(11) · `helpers/opportunityEnv.tsx` | §7 |

## 2. 계약 대조 — 계약에 없어 뺀 것 · 문서와 계약의 차이

### 2.1 계약에 없어(또는 이번 범위 밖이라) 화면에서 뺀 것

| 문서의 요구 | 계약·범위의 상황 | 화면 처리 |
|---|---|---|
| 등록 폼의 `단계` 선택 | `OpportunityCreateIn`·`OpportunityPatchIn`에 단계 필드가 없다(시작 단계는 서버가 첫 진행 단계로) | 폼에 두지 않고 `시작 단계는 첫 진행 단계입니다. 단계는 등록 뒤 상세의 단계 진행 바에서 옮깁니다.` 안내 |
| 실패 처리의 견적 철회 박스·`견적 철회 사유*` | `withdrawQuotation`은 견적 단위 전까지 효과 없음(Backend 통지) | 보내지도 않고 화면에도 없다 |
| 성공(Won) 처리 | `win` 행위 없음 — 견적 수락의 결과 | 버튼 없음. 진행 바의 `성공`은 `견적 수락 시`로 표시만(`aria-disabled`) |
| 목록 열·정렬 `최근 활동일` | `lastActivityAt` 없음(활동 모듈 전) | `수정일`(`updatedAt`)로 대체 — 고객사 목록과 같은 처리 |
| 목록 `예상 수주일 ⌄` 기간 필터 | 계약에 `expectedCloseDate[gte\|lte]`는 있으나 이번 범위에 넣지 않음 | 두지 않음(후속) |
| 행 `⋯` `단계 이동`·카드 메뉴의 `'협상'(으)로 이동`·`실패 처리` | 목록 항목(`OpportunityItem`)에 `availableActions`가 없다(api §3.1은 단일 리소스에만) | **Kanban 카드는 V3-FE-b에서 해결**: 메뉴를 열거나 드래그를 시작할 때 단건을 조회해 그 `availableActions`로 판단한다(§12). **테이블 행 `⋯`는 V3-FE-d에서 해결**(§13) |
| Kanban 드래그 이동 | V3-FE에서는 범위 밖이었다 | **V3-FE-b에서 구현**(§12) |
| 상세 헤더 `활동 기록`·`고객 수락 기록`, 탭 `활동`·`견적`, 관련 패널 Task·견적 | 활동·견적·Task 단위 | 해당 단위에서 추가(빈 탭을 미리 두지 않음) |
| 상세의 `원본 Lead` 표시 | `sourceLeadId`는 있으나 Lead 화면이 다른 브랜치(V2-FE) | 표시하지 않음 |
| 고객사 상세의 `영업기회` 탭·`진행 중 영업기회 요약` | 이번 범위 밖 | 후속. 단, `ACCOUNT_HAS_OPEN_WORK`의 `related[]`(`OPPORTUNITY` → `/opportunities/:id`)는 V1-FE부터 이 경로로 연결돼 있다 |
| 고객사 상세에서 `신규 영업기회`로 열 때 고객사 미리 채움 | 범위 밖(지시) | 폼은 `account` prop을 받을 수 있게 만들어 두었다 — 후속 |

### 2.2 문서와 계약의 차이

1. screen-spec §5는 `실패 처리`를 진행 바 오른쪽 끝, `재개`를 헤더 버튼으로 둔다 — 지시서는 `⋯`에 둔다고 적었다. **승인 목업·개발 예시·screen-spec을 따랐다**(`실패 처리` = 바 끝 위험 행위, `재개` = 헤더 보조, `⋯` = `소유자 이관`). 이동 경로 키보드 접근성은 같다.
2. screen-spec §5 "재개(사유* + 복귀 단계)" — 계약상 직전 진행 단계가 활성이면 **그 단계로만** 돌아가고(`targetStageId`를 보내도 같은 단계여야 함) 쓸 수 없을 때(없음·비활성)만 `targetStageId`가 필요하다. 화면은 그때만 `재개할 단계*` 선택을 보이고, 평소에는 `직전 진행 단계 '제안'(으)로 돌아갑니다.` 안내만 둔다.
3. screen-spec §4.2 "Kanban에서 연 상세의 `‹ n / m ›`는 예상 수주일 순서" — Kanban은 단계별 호출이라 한 줄 순번을 알 수 없어 **이전·다음을 두지 않는다**(브레드크럼 복귀는 Kanban·조건·카드 초점 복원). 테이블에서 연 상세는 FE-03c 규칙 그대로 이전·다음이 동작한다.
4. 상태에 안 맞는 행위는 `availableActions`에 `enabled:false, INVALID_STATE_TRANSITION`으로 오지만 **그리지 않는다**(종결 기회의 `수정`·`실패 처리`, 진행 중 기회의 `재개`) — V1-FE §3.2 규칙(서버 일반 문구가 사용자에게 의미 없음)과 screen-spec §5 "종결된 기회: 누를 수 있는 단계와 실패 처리가 없다"에 맞춤. 그 밖의 `enabled:false`(예: 이관의 다른 사유)는 비활성 + 사유 문구로 그린다.
5. `GET /pipeline-stages`와 `/auth/me`의 `stages`가 같은 데이터를 두 곳에서 준다 — 지시대로 `/pipeline-stages`를 캐시해 쓴다(단계 `id`가 필요하다 — `/auth/me`의 `stages`에는 `id`가 없다).

## 3. 동작 규칙 (정한 것)

### 3.1 목록(테이블)

- `영업기회 N건` · 주 버튼 `＋ 신규 영업기회`(`opportunity.create` 권한이 있을 때만) · `진행중 | 성공 | 실패`(`status`) · `전체 | 내 것`(`내 것` = `ownerUserId=<나>`, 계약에 `scope`가 없다) · 검색 `q`(기회 번호·기회명) · `담당자 ⌄`(구성원 조회, `?owner=`) · `단계 ⌄`(진행 단계, `?stageId`) · 정렬 · 페이지(50).
- 열: `기회명 | 고객사 | 단계 | 예상 공급가액 | 예상 수주일(+지남) | 담당자 | 수정일`. `성공` 필터는 `수락 공급가액`·`종료일`, `실패` 필터는 `종료 사유`·`종료일`이 더해지고 기본 정렬이 `-closedAt`이 된다(상태를 바꾸면 URL에 한 번에 반영).
- 기본 조건(진행중·전체·수정일 내림차순)은 URL에 쓰지 않는다. 행 클릭 = 상세(FE-03c 목록 맥락: 브레드크럼 복귀·이전/다음·스크롤·초점 복원).
- 등록 성공은 상세로 가지 않고 토스트 + 목록 재조회(고객사와 같은 방식).

### 3.2 Kanban

- 보기는 URL `?view=kanban`. 테이블 ↔ Kanban 전환 링크는 현재 조건(검색·내 것·담당자)을 이어 간다. 테이블 전용 조건(상태·단계)은 Kanban이 쓰지 않는다(진행 중 고정).
- 열 = `/pipeline-stages` 순서의 진행 단계(성공·실패 열 없음). 비활성 단계는 기회가 남아 있을 때만 열로 둔다. 열 머리 `단계명 n건` + `예상 공급가액 합계`(`stage-summary` — 목록과 같은 필터·권한 범위), 카드 = 열마다 `?stageId=&status=OPEN&sort=expectedCloseDate`(50건). 열이 50건을 넘으면 `n건 중 50건만 표시합니다. 테이블에서 전체 보기`(그 단계 필터가 걸린 테이블 링크).
- 카드 3줄: 기회명(링크) / 고객사 · 금액 / 예상 수주일(MM-DD) · `지남` · 담당자. 카드 어디를 눌러도 상세.
- 키보드: 카드 링크 사이 `↑ ↓`(열 안)·`← →`(옆 열의 같은 위치)·`Home End`(열 처음·끝). Tab은 카드를 하나씩 지난다.
- 이동: 카드 드래그 또는 `⋯` 메뉴 — §12.
- 상태: 전체 0건 = `등록된 영업기회가 없습니다.` + `Lead를 전환하거나 신규 영업기회를 등록해보세요.`(열은 유지), 조건 때문에 0건 = `조건에 맞는 영업기회가 없습니다.` + `필터 초기화`(열 유지, 보기는 유지), 빈 열 = `이 단계의 영업기회가 없습니다.`, 요약·단계 조회 실패 = 보드 오류 + 다시 시도, 한 열 조회 실패 = 그 열만 오류 + 다시 시도.
- 열 폭(V3-FE-b): 진행 단계 열이 가용 폭을 **균등하게 채운다**(`flex: 1 1 264px`, 최소 폭 264). `열 수 × 264`보다 좁으면 Kanban 컨테이너 안 가로 스크롤(스냅은 720–1099), 720 미만은 열을 세로로 쌓는다. 페이지 가로 스크롤은 어느 폭에서도 없다.

### 3.3 상세

- 헤더: 이름 · 상태 칩(진행 중 = 단계 칩, `성공`, `실패`) · 액션 · 핵심 필드(고객사 링크·담당·예상 공급가액·예상 수주일(`지남`)·고객 담당자 링크·번호). 액션은 `availableActions`로만 — 보조 `수정`·`재개`, `⋯` `소유자 이관`, 바 끝 `실패 처리`.
- 단계 진행 바(공통 `StageBar`, `locked` 속성만 더함): 다음 단계 = 확인 창 `'<단계>' 단계로 이동합니다.`(`취소` `이동`) → `change-stage {stageId}` → 토스트 `'<단계>' 단계로 이동했습니다.`. 이전 단계 = `이전 단계로 되돌립니다.` + `역행 사유*` → `{stageId, reason}`. 성공(Won)은 누를 수 없고 `견적 수락 시`. 이동 권한(`change-stage`)이 없거나 비활성이면 바 전체가 `aria-disabled`.
- 이동 오류: 422(사유)는 창 안 사유 칸 아래, 그 밖(412·409)은 창을 닫고 헤더 아래 빨강 한 줄(원인 + `최신 내용 불러오기` + 요청 참조).
- 실패 처리: `실패 사유*`(`LOSS_REASON` 활성 코드값 `label`, 보내는 값은 `id`) + `메모`(`requiresNote`인 사유면 필수 — 필수 표시·제출 불가 사유가 사유 선택에 따라 바뀐다) → `lose {lossReasonCode, note?}`. 성공하면 `실패` 상태·읽기 전용이 되고 초점은 헤더 액션 영역으로 간다(눌렀던 버튼이 사라지므로).
- 재개: `재개 사유*`(+ 필요할 때만 `재개할 단계*`) → `reopen {reason, targetStageId?}`. 업무 전이라 `되돌리기`는 없다.
- 종결: 성공 = 청록 칩 + `수락 공급가액 … · 종료 날짜`, 바는 `✓ 성공`. 실패 = 연분홍 칩 + `실패 사유 …`(재개 권한이 없으면 `재개는 영업 관리자만 할 수 있습니다.`), 바는 `✕ 실패 + 사유`.
- 탭 `개요`(기본 정보 — 종결이면 수락 공급가액 또는 실패 사유·메모, 종료일·종료 당시 소유자)·`단계 이력`(시각·변경(이전 → 다음, 전이 종류)·행위자·사유, **최신이 위**). 관련 패널: 고객사(링크·코드)·담당자(링크 또는 `지정된 담당자가 없습니다.`).
- Kanban에서 연 상세: 브레드크럼 `영업기회`가 `?view=kanban&…#r=<id>`로 돌아와 같은 카드에 초점·강조. 이전·다음은 두지 않는다(§2.2-3).

### 3.4 폼

- 등록: 필수 `기회명*`·`고객사*`(활성 고객 콤보박스)·`소유자*`(기본 = 로그인 사용자, 본인이면 `ownerUserId` 생략). 선택 `담당자`(고객을 고르기 전에는 비활성, 고른 뒤 그 고객의 활성 담당자 — 고객을 바꾸면 비움)·`예상 공급가액`·`예상 수주일`. 값이 있는 칸만 본문에 담는다.
- **금액**: 폼 값은 항상 Decimal 문자열, 보낼 때 `{ currency: <기준 통화>, amount: "<문자열>" }`. 통화 자릿수(KRW 0)를 넘는 입력·붙여넣기는 받지 않는다. 숫자로 바꾸는 코드가 없다. 표시는 천 단위 콤마(입력 중에는 없음).
- 수정: `PATCH` — 바뀐 필드만(지운 칸은 `null`), If-Match = 보던 version, 멱등 키 없음. 고객사는 바꿀 수 없다(읽기 전용 + 안내). 변경이 없으면 저장 불가 + `변경한 내용이 없습니다.`
- 422: 서버 필드 경로 → 칸(`accountId` → 고객사, `expectedAmount…` → 예상 공급가액, `expectedCloseDate` → 예상 수주일). 412: 입력은 그대로 두고 `최신 내용 불러오기` → 바뀐 값을 안내하고 기준 버전만 갱신 — 다시 저장하면 **내가 바꾼 필드만** 보낸다.

## 4. 상태 영역 이름 (`data-state-region`) — QA에 알림 대상

| 영역 | 이름 | 상태 값 |
|---|---|---|
| 영업기회 목록(테이블 그리드) | `opportunity-list` | loading · empty · no-results · error (행이 있으면 속성 없음) |
| Kanban 보드 | `opportunity-board` | loading · empty · no-results · error |
| Kanban 열 본문 | `kanban-column` | loading · empty · error |
| 영업기회 상세(불러오는 중·오류·없음) | `opportunity-detail` | loading · error(404 포함) — 단계 이동 거부 한 줄도 이 이름 |
| 단계 이력 탭 | `opportunity-stage-history` | loading · empty · error |
| 소유자·실패 사유·담당자 선택 칸 | `owner-select`·`loss-reason-select`·`contact-select` | loading · error · ready |
| `담당자 ⌄`·`단계 ⌄` 필터 | `owner-filter`·`stage-filter` | loading · error |
| 성공 토스트 | `toast`(셸 공통) | success |

상태별 문구: 목록 — 로딩 `영업기회를 불러오는 중입니다.`, 빈 화면 `등록된 영업기회가 없습니다.` / `Lead를 전환하거나 신규 영업기회를 등록해보세요.`, 결과 없음 `조건에 맞는 영업기회가 없습니다.` + `필터 초기화` + `＋ 신규 영업기회 등록`(권한 있을 때), 오류 `목록을 불러오지 못했습니다.`(테이블, FE-03c 공통) / `영업기회를 불러오지 못했습니다.`(보드) + 원인 + 요청 참조 + `다시 시도`. 상세 — 불러오는 중 `영업기회를 불러오고 있습니다…`, 없는 대상 `영업기회를 찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.` + 요청 참조 + `목록으로`(없는 경우와 범위 밖을 구분하지 않는다 — 서버가 둘 다 404). 단계 이력 — `단계 이력을 불러오는 중입니다.` / `기록된 단계 변경이 없습니다.` / `단계 이력을 불러오지 못했습니다.`

## 5. 설계 이탈 · 문서에 답이 없어 정한 것

**설계 이탈: 없음**(구조는 문서·승인 틀 범위 안. 지시서와 screen-spec이 갈린 한 곳은 §2.2-1). 정한 것:

1. `실패 처리` 위치 = 바 끝, `재개` = 헤더(§2.2-1).
2. 상태에 안 맞는 행위는 그리지 않는다(§2.2-4).
3. (V3-FE) Kanban 카드·테이블 행에 `⋯` 이동 메뉴를 두지 않는다 → Kanban 카드는 V3-FE-b에서 두었다(§12). 테이블 행은 V3-FE-d에서 두었다(§13).
4. Kanban 이전·다음 없음(§2.2-3).
5. 단계 이력은 최신이 위(서버는 오름차순).
6. `내 것 | 전체`의 기본은 `전체`(영업 담당자는 어차피 자기 소유만 보인다). `내 것`과 담당자 선택이 함께 있으면 담당자가 우선.
7. 재개 단계 선택은 서버 규칙상 필요할 때만 보인다(§2.2-2).
8. 단계 칩·바에 비활성 단계: 현재 단계이면 그리고, 아니면 숨긴다.
9. 행·카드 링크 접근 이름은 기회명 하나(카드의 나머지 줄은 같은 `li` 안의 글자).
10. 412 뒤 기준값 재조회는 `fetchQuery`(캐시에 상세가 없어도 동작)로.

## 6. 가짜 응답 계층

- `src/dev/opportunity/fakeOpportunityServer.ts` — 계약(71d648d)의 엔드포인트를 흉내 낸다: 접근 범위(영업 담당자 = 자기 소유만, 영업 관리자 = 전체), `availableActions`(서버 `domain/opportunity_rules.py`와 같은 규칙), 강한 ETag·If-Match(428·412), 멱등 키, 422(필수·역행 사유·실패 사유 선택·`requiresNote` 메모·재개 단계·금액 자릿수), 409(`INVALID_STATE_TRANSITION`·`ACCOUNT_ARCHIVED`·`CONTACT_NOT_IN_ACCOUNT`·`INACTIVE_ASSIGNEE`), 단계 이력, `stage-summary`, 목록 필터·정렬·페이지. 가상 데이터만(7건: 라인 증설·설비 교체 건·연간 공급·파일럿 도입·성공 1·실패 1·남의 기회 1).
- 고객·담당자·구성원 조회는 `createFakeCustomerServer`에 위임한다(같은 가상 고객 세림전자 등).
- 계약이 바뀌면(코디네이터 통지) `npm run gen:api` → 이 서버의 응답 모양과 `opportunity/api.ts`를 맞춘다. `npm run check:api`가 생성 타입 일치를 확인한다.

## 7. 확인 결과 (직접 실행한 것)

작업 PC(Windows, 로컬 Node 24)에서 직접 실행. 병합 충돌 해결·계약 재생성은 §9.

| 확인 | 명령 | 결과 |
|---|---|---|
| 단위·화면 테스트 | `npm test` | 35파일 중 31 통과·4 건너뜀(live-backend·live-customer-rep·live-customer-lookups·live-opportunity 초안), 테스트 738개 중 **696 통과·42 건너뜀·실패 0**. 새 테스트 43개: `opportunity-list` 16 · `opportunity-detail` 16 · `opportunity-forms` 11 |
| 새 테스트가 덮는 것 | — | **목록**: 조건 ↔ URL(상태·내 것·담당자·단계·검색·정렬)·보기 전환 유지·행 클릭 → 상세 → 같은 조건 복귀·권한별 주 버튼·빈 화면/결과 없음/오류 → 다시 시도. **Kanban**: 열 순서·건수·합계·단계별 stageId 호출·검색/내 것 공유·빈 열·전체 0건/결과 없음·요약 실패/한 열 실패·카드 → 상세 → 브레드크럼 복귀(`#r=` 같은 카드 초점)·키보드 탐색·권한. **상세**: 상태별 availableActions(진행 중/종결/영업 관리자)·`enabled:false` 사유·없는 대상·성공 클릭 불가·win 버튼 없음·다음 단계 확인(취소·이동·If-Match·멱등 키)·이전 단계 사유 필수·412·단계 목록 실패·실패 처리(사유 필수·requiresNote·withdrawQuotation 미전송)·재개(직전 단계 안내·단계 선택 필요한 경우)·이관·단계 이력(최신순·갱신·빈·오류). **폼**: 필수·본문(금액 문자열·통화·소유자 생략)·소수 붙여넣기 거부·담당자 연동·422 매핑·409·수정 PATCH(바뀐 필드만·null·If-Match·멱등 키 없음)·412 입력 유지·목록에서 등록 후 초점 |
| 고친 기존 시험 | — | `shell.test`(영업기회가 실제 화면이 되어 자리 표시 시험 제외, 브레드크럼·이전/다음 자리 시험은 남은 자리 표시 Lead 상세로). `catalog.test`(상품 fixture에 `availableActions` — 병합한 계약에서 필수) |
| 린트·타입·생성 타입·대비 | `npm run lint` · `typecheck` · `check:api` · `check:contrast` | 통과 · 통과 · 일치 · 통과(조합 124건: 통과 95·예외 29·실패 0) |
| 빌드 | `npm run build` | 통과(빌드 CSS 검사·개발 전용 코드 없음) |
| **이 화면 브라우저 확인** | `npm run opportunity-check` | **통과** — 라이트·다크 × 1440·1100·1024·390 × (목록 테이블·성공 필터·Kanban·상세 진행 중/성공/실패/단계 이력·등록·수정·다음 단계 확인·이전 단계 사유·실패 처리·재개·이관): 페이지 가로 스크롤 0, 콘솔 오류·경고 0, 대비 전수 7,930건 중 미달 198건 전부 승인 예외(예외 아닌 미달 0). Kanban은 1100·1024에서 3열이 들어가 보드 안 스크롤도 없고 390에서 열이 세로로 쌓임. 닫은 뒤 초점 복귀: 신규 모달 Esc·✕·취소, 수정 Esc, 실패 처리 Esc, 다음 단계 확인 취소(→ 진행 바 단계 버튼), 이관 Esc·취소·완료(→ `⋯`) 두 테마 통과. **키보드만으로** 등록 → (검색 → 상세) → 다음 단계 → 이전 단계(사유) → 실패 → 재개 두 테마 통과, Kanban Tab → ←→↓ 탐색 → 카드 Enter → 상세 → 브레드크럼 Enter → 같은 카드 초점 두 테마 통과. 결과 [`opportunity-check/summary.md`](opportunity-check/summary.md)·[`contrast.md`](opportunity-check/contrast.md), 스크린샷 `screenshots/v3fe-*.png`(1440·390 × 두 테마) |
| 기존 브라우저 확인 | `shell-check` · `list-check` · `form-check` · `detail-check` · `login-check` · `theme-check` · `customer-check` · `catalog-check` | 모두 통과(종료 0). `shell-check`는 영업기회 상세가 실제 화면이 되어 브레드크럼 측정 경로를 `/leads/L-0412`로 바꿨다. `login-check`·`theme-check`·`shell-check`는 `mock-auth`에 조회(lookups) 빈 응답을 더한 뒤 다시 돌려 통과(그 전에는 목록 필터가 `/lookups/*` 404를 콘솔 오류로 냈다 — 고객사 목록의 분류 필터도 같은 원인). 나머지 5개는 이 변경 전에 돌려 통과했고 변경 뒤 다시 돌리지 않았다(`customer-check`는 자기 경로를 덮어쓴다). 이 확인 도구들이 다시 쓴 `docs/*-check`·스크린샷은 이 작업과 무관해 되돌렸다(`shell-check` 문서·`shell-crumb-*`만 새 경로 기준으로 남김) |
| 저장소 전체 CI | `CRM_CI_PROJECT=v3fe CRM_CI_DB_HOST_PORT=55511 bash scripts/ci.sh` (WSL) | **종료 1** — 프론트 단계 6개(lint·typecheck·test·check:api·check:contrast·build) **전부 통과**. 나머지는 §10 "기준 문제"와 이 작업의 병합 흔적 1건(고침) |
| 실서버 대조(이 단위 화면) | — | **미실행**(live 초안 `tests/live-opportunity.test.ts`는 건너뜀) |

## 9. 병합과 계약 재생성

- `task/V3-FE-opportunity`는 `71d648d`에서 만든 브랜치다(원 브랜치 `task/V3-BE-opportunity`는 건드리지 않았다). 먼저 `develop`을 병합(`16e039a`, 충돌 없음 — V5-FE 상품 카탈로그), 다음 `task/V1-FE-b-lookups`의 `1d458a7`을 병합(`a0fc95d`).
- `1d458a7` 병합 충돌 9곳: `backend/src/chz_crm/main.py`(조회 4종 라우트 + 영업기회 라우터 — 양쪽 합집합)·`shared/audit.py`(영업기회 6 + 담당자 비활성/재활성 — 합집합)·`customer/application/linking.py`(`account_refs`·`contact_refs` + `lock_account_exclusive` — 합집합)·`dto.py`·`present.py`·`shared/api_model.py`(`UserRef`·`CodeRef`는 V3 계약 쪽 `shared/api_model.py` 위치를 유지하고 고객사 쪽 중복 정의·임포트 제거)·`openapi.json`·`frontend/src/api/generated/{index,types.gen}.ts`.
- **생성 타입을 손으로 고치지 않았다**: `openapi.json`은 저장소 방식(`python -m chz_crm.devtools.openapi_check --print`, WSL Docker test 이미지)으로 합친 앱에서 **다시 생성**했고 — 영업기회 경로 9 + 조회 4 + 상품 경로가 모두 들어 있다 — 그 스냅샷에서 `npm run gen:api`로 타입을 다시 만들었다. `npm run check:api` 일치.
- 병합 후 타입 오류 1건: `ProductOut.availableActions`가 필수가 되어 `tests/catalog.test.tsx` fixture에 `availableActions: []` 추가(카탈로그 화면 코드는 건드리지 않음 — V5-FE-b 소관).
- 병합 흔적 1건: 합집합으로 푼 `linking.py`의 함수 사이 빈 줄이 부족해 `ruff format --check`가 실패 → 두 줄로 고침(백엔드 파일 한 줄 서식, 로직 변경 없음). 고친 뒤 `ci.sh ruff ruff-format mypy import-linter` 통과.

## 10. 기준 문제 (당시 `71d648d` 기준 — develop e5530e3 병합으로 해소됨, §11)

저장소 전체 CI 첫 실행(`71d648d`는 계약만 확정, 핸들러·시나리오는 Backend 구현 중):

- 백엔드 pytest **13건 실패, 1528 통과**: `tests/f06/test_audit_coverage.py` 8(영업기회 감사 시나리오 미등록) · `tests/rbac/test_cross_suite.py`·`test_docs_toggle.py` 3(새 영업기회 라우트가 RBAC 스위트에 미등록) · `tests/test_harness.py` 1(마이그레이션 헤드 `0014` ≠ 기대 `0013`) · `tests/customer/test_accounts.py::test_archive_guard_rejects_with_related_work` 1(고객 시험이 `sales` 제공자로 보관 가드를 등록하는데 영업기회 구현(`OpportunityArchiveGuard`)이 이미 같은 자리에 등록되어 중복 — V1-BE 시험과 V3-BE 구현 조합).
- live-contract **통과 29·실패 1**(최소 30): `tests/live-backend.test.ts` V5-FE 상품 등록 시험이 `availableActions`가 **없어야** 한다고 단언하는데(V5-FE 당시 계약), 병합한 계약(V1-BE-b)은 `ProductOut.availableActions`를 준다 — V5-FE 시험이 이 계약 변경을 따라가야 한다(Frontend 카탈로그 소관).
- 이 작업이 만든 프론트 단계·live 단계 영향 없음(live 시험 중 영업기회 대조는 없다).

## 8. 실서버 대조 항목 (수행함 — 결과는 §11)

Backend 최종 HEAD 알림 뒤 별도 작업으로: 목록 필터(`status`·`stageId`·`ownerUserId`·`q`) 파라미터 이름·정렬 허용값 / `stage-summary`가 목록과 같은 필터를 받는지(건수 합 = 목록 `total`) / `change-stage` 역행 사유 422 필드 이름(`reason`) / `lose`의 `LOSS_REASON` 코드값 `id`·`requiresNote`(`NOTE_REQUIRED`가 `note` 필드로 오는지) / `reopen`의 직전 단계 비활성 시 `targetStageId` 필수(`REQUIRED`) / 소유자 이관(`INACTIVE_ASSIGNEE`) / 등록의 `ownerUserId`·`primaryContactId` 409 / 금액 자릿수 오류 필드 경로(`expectedAmount.amount`) / ETag·If-Match / `ACCOUNT_HAS_OPEN_WORK` + `related[]`(영업기회 링크 — 이제 실제 기회가 있다).

## 11. 실서버 대조 (V3-BE 최종 240cd4a = develop e5530e3 병합 후)

- 기준: `develop`(e5530e3, V3-BE·V1-BE-b 포함)을 병합했다. **`backend/`·`openapi.json`·생성 타입은 develop 것 그대로**(`git diff develop -- backend` 비어 있음), `check:api` 일치. 이 브랜치에서 이전에 임시로 합집합으로 푼 백엔드 충돌 해결과 `linking.py` 서식 수정은 병합 대상이 아니라 되돌렸다.
- 방법: WSL Docker로 빈 DB에서 migrate → 최초 관리자 → `python -m chz_crm.provisioning admin` → `provisioning dev-users`로 개발 사용자 3종 시드 → api(개발 스택 `v3fe-dev`) 후 역할별 로그인(영업 담당자·영업 관리자·운영 관리자)으로 직접 호출·시험·브라우저 흐름. 실패(손실) 사유 코드 6종(PRICE·COMPETITOR·HOLD·MISMATCH·NO_RESPONSE·OTHER)은 provisioning이 만든 값이며 화면은 조회 결과(`label`·`requiresNote`)만 쓴다. 가짜 응답·시험 픽스처를 이 6종으로 맞췄다(코드 하드코딩 없음).
- **반복 가능한 대조**: `tests/live-opportunity.test.ts`(11개, 건너뛰기 해제, 실행마다 고유 이름) — `scripts/ci.sh`가 `live-backend.test.ts`와 함께 돌린다(`LIVE_MIN_PASSED` 30 → 41). 같은 시험을 개발 스택에서 두 번 연속 실행해 통과.
- **개발 프록시 실제 브라우저 흐름**(`npm run live-opportunity-flow`, 결과 [`opportunity-check/live-flow.md`](opportunity-check/live-flow.md), 24단계 통과): 영업 담당자 로그인 → 등록 → 목록 검색 → 다음 단계(확인 창) → 이전 단계(사유, 이력 2줄) → 실패 처리(`기타`는 메모 없으면 비활성) → 영업 관리자 로그인 → 재개(직전 단계 `검증` 안내) → Kanban(열 건수·합계가 `stage-summary`와 같다) → 소유자 이관 → 영업 담당자 목록에서 사라짐. 콘솔 오류 0(로그인 전 세션 확인 401만 제외), 4xx 응답은 그 401뿐.

### 11.1 확인된 것(실제 응답 = 계약·화면)

단계 목록(순서·범주·`isActive`, 인증만 401) · 실패 사유 6종 순서·`OTHER`만 `requiresNote` · 등록 201 + `Location` + `ETag`(= version)·첫 진행 단계·`opportunityNumber`(`O-2026-000001`) · 422 경로 `expectedAmount.amount:DECIMAL_SCALE_EXCEEDED`·`expectedCloseDate:INVALID_FORMAT`·`expectedAmount.currency:INVALID_CHOICE`(기업 기준 통화만)·`accountId:REQUIRED` · 다른 고객의 담당자 409 `CONTACT_NOT_IN_ACCOUNT` · 목록 Page 형태·`version`·`q`·`status`·`stageId`·`ownerUserId`·정렬·`INVALID_SORT`·`PAGE_SIZE_EXCEEDED` · 운영 관리자 403 · `stage-summary` 건수 합 = 목록 `total`, 금액 합계 문자열 · 단건 `availableActions`(영업 담당자 = update·change-stage·lose, 영업 관리자 = + reopen(`enabled:false`, `INVALID_STATE_TRANSITION`)·transfer, 종결 뒤 update·change-stage·lose `enabled:false`) · ETag · 수정 412(`currentVersion`)·200·`null` 지우기 · 단계 이동(건너뛰기 허용, 역행 `reason:REASON_REQUIRED`·공백도, 수주·실주 지정 `stageId:INVALID_CHOICE`, 같은 단계 409) · 실패(`lossReasonCode:REQUIRED`, `note:NOTE_REQUIRED`, 종결 뒤 409) · 재개(영업 담당자 403, `targetStageId`가 직전 단계와 다르면 422 `INVALID_CHOICE`, 진행 중 재개 409) · 이관(영업 담당자·운영 관리자 403, 모르는 사용자 409 `INACTIVE_ASSIGNEE`, 이관 뒤 이전 소유자 404·목록에서 사라짐) · 단계 이력(오름차순, ADVANCE·REGRESS·LOSE·REOPEN·TRANSFER, 사유·`lossReason`).

### 11.2 화면을 실제에 맞춘 차이

- 가짜 응답 계층(V3-FE-c 이후): 재개 사유 누락은 `REASON_REQUIRED`, `stage-summary`는 상태 필터에 해당하는 범주의 단계만(`status=OPEN` → 진행 단계 3개). 화면은 진행 범주 열만 쓰므로 코드 변경 없음. live 대조 3건(stage-summary·재개 사유 코드·이력 REOPEN)은 새 값을 정확히 단언한다.
- 화면 코드 변경: 없음(대조에서 어긋난 화면 동작은 발견되지 않았다).

### 11.3 백엔드·문서 쪽 차이 (고치지 않고 보고)

1. (V3-BE-b에서 해소 — V3-FE-c 반영: 시드 표시명 자격 확인/제안/협상/성공/실패, 가짜·픽스처 일치, 화면은 서버 표시명 사용) 시드 단계 표시명이 문서·목업과 달랐다: 당시 `검증 / 제안 / 협상 / 수주 / 실주`(문서·가짜: 자격 확인·성공·실패). 화면은 서버 표시명을 쓰므로 진행 막대 끝이 `수주 견적 수락 시`, 이력이 `… → 실주`로 보인다. 상태 칩·종결 문구는 고정 `성공`·`실패` — 표시명 `수주`·`실주`와 한 화면에서 섞인다(문서 결정 필요).
2. (해소 — V3-BE-b: 사유 누락·빈값은 모두 `REASON_REQUIRED`로 통일, 가짜 응답도 맞춤) 재개 사유 누락의 오류 코드는 당시 `REQUIRED`(백엔드 규칙 문서 주석은 `REASON_REQUIRED`) — 역행 사유는 `REASON_REQUIRED`. 같은 "사유 필수"에 코드가 둘이다(필드 경로는 둘 다 `reason`이라 화면은 문제없음).
3. (해소 — V3-BE-b: 상태 필터에 해당하는 범주의 단계만 온다, 가짜 응답도 맞춤) `stage-summary`는 당시 `status=OPEN` 필터에도 수주·실주 단계를 0으로 돌려준다(계약 설명 "기회가 없는 활성 단계도 0"과는 맞음, Kanban 소비자는 범주로 걸러야 함).
4. 새로 등록한 기회의 단계 이력은 비어 있다(생성 이력 없음) — 문서 화면표의 "변경 이력"과 다르지 않은지 확인 필요.
5. `opportunityNumber` 형식이 `O-2026-000001`(목업·문서 예시 `OP-0412`).

### 11.4 미실행

성공(Won) 상태·`wonAmount`·`수락된 견적 보기`(견적 없이 만들 수 없음) · 직전 단계가 비활성일 때 재개의 `targetStageId` 필수·선택 화면(파이프라인 설정 API 없음 — 가짜 응답·Vitest로만) · 보관 고객 아래 등록 409 `ACCOUNT_ARCHIVED` 실서버 · `ACCOUNT_HAS_OPEN_WORK`의 `related[]` 영업기회 링크 실서버 · 같은 기업의 영업 담당자 둘 사이의 범위 시험(시드가 한 명).

## 12. Kanban 단계 이동 (V3-FE-b, 2026-12-05)

- 브랜치 `task/V3-FE-b-kanban`. 코드: `src/opportunity/useStageMove.tsx`(이동 함수), `KanbanBoard.tsx`(드래그·카드 `⋯`), 열 폭은 `styles/crm-ext.css`.
- **드래그와 `⋯` 메뉴는 같은 함수 `move(item, fromStageId, toStageId)`**를 부른다. 터치 기기는 브라우저 기본 드래그(HTML Drag and Drop, 새 의존성 없음)가 동작하지 않을 수 있어 **`⋯` 메뉴가 완전한 대안**이다(항상 보임, 버튼 이름 `<기회명> 이동 메뉴`, `Shift+F10`·컨텍스트 메뉴 키·우클릭으로도 열림). < 720에서도 동작.
- 규칙: 전진 = 확인 창 없이 바로 change-stage + 토스트 `'<기회명>' 기회를 '<단계>' 단계로 이동했습니다.` / 역행 = 사유 입력 다이얼로그(상세 단계 막대의 `StageMoveDialogs` 재사용, 사유*) → change-stage(reason), 취소 = 아무 일 없음 / 같은 열 = 무동작 / 성공(Won)·실패(Lost) 열이 없으므로 놓을 곳이 없다(성공은 견적 수락으로만) / 실패 처리 = 메뉴 항목 → 상세와 같은 `LoseDialog`(드래그 영역 없음).
- 권한·가능 여부: 메뉴·드래그는 `opportunity.change_stage`·`opportunity.lose` 권한이 있을 때만 그려진다(없으면 손잡이·메뉴 없음). 그 뒤 단건 `availableActions`로 판단 — 메뉴를 열거나 드래그를 시작할 때 조회(15초 캐시, 메뉴는 그동안 `불러오는 중…`), If-Match는 그 단건의 `version`. `change-stage`가 없거나 `enabled:false`면 항목 비활성 + 사유, 드래그해도 이동하지 않고 오류 토스트.
- 낙관적 갱신: 요청 즉시 카드를 새 열로 옮기고, 실패(409·412·422·403·네트워크)하면 원위치 + 오류 토스트(`⚠`, 서버 안내 + 요청 참조, 412는 `다른 사용자가 먼저 수정했습니다…`). 성공하면 `['opportunities']`(열 머리 stage-summary·두 열 카드·단건)를 서버 값으로 다시 조회한 뒤 낙관적 표시를 걷는다. 요청 중 카드는 다시 끌 수 없다. 역행의 422(사유 거부)는 다이얼로그 안에 표시.
- 접근성: 이동 결과는 토스트(라이브 영역). 다이얼로그를 닫으면 초점이 그 카드(이동했으면 새 위치의 같은 카드)의 메뉴 버튼으로 돌아온다(드래그로 열린 창도 같다). 메뉴로 옮긴 뒤에도 초점은 같은 카드의 메뉴 버튼. `prefers-reduced-motion`이면 강조 애니메이션 없음. 끄는 중 표시는 색만으로 하지 않는다(열 머리 `↓ 놓을 수 있음`·`↓ 여기로 이동`·`⊘ 현재 단계`, 끌린 카드 흐림, 그림자는 끌려가는 카드에만).
- 공통 변경(작게): `ui/Menu.tsx` `onOpenChange`·불러오는 동안 메뉴 자체가 초점을 받음, `ui/toast.tsx` 오류 변형(`tone:'error'`), `detail/StageMoveDialogs.tsx` 선택 `returnFocus`, `auth/user.ts` `PERM.opportunityChangeStage`·`opportunityLose`.
- **서버의 단계 건너뛰기**: 허용한다(실서버: 첫 진행 단계 → 마지막 진행 단계 change-stage 200, 이력에 기록). 화면은 서버가 거부하면 원위치 + 서버 안내로 따른다.
- 테이블 보기의 행 `⋯` 이동 메뉴는 V3-FE-b에서는 붙이지 않았고 **V3-FE-d에서 완료**했다(§13).
- 확인: `tests/opportunity-kanban-move.test.tsx`(18), `npm run opportunity-check`(+1920, 열 오른쪽 여백 0, 이동 단계), 실서버 `npm run live-kanban-move-flow` → [`opportunity-check/live-kanban-move.md`](opportunity-check/live-kanban-move.md)(스크린샷 `screenshots/v3feb-live-*.png`). 읽기만 가능한 역할은 기본 역할에 없어 실서버에서는 확인하지 못했고 Vitest(`READER`)로만 확인했다.

## 13. 테이블 행 `⋯` 단계 이동 + 보관 고객의 빈 활동 탭 문구 (V3-FE-d)

- 브랜치 `task/V3-FE-d-row-move`. 코드: `src/opportunity/useRowMoveMenu.tsx`(행 메뉴 항목·단건 조회), `useStageMove.tsx`(같은 이동 코드 — 세 번째 인자 `{ region }`이 있으면 테이블 행 모드: 초점 키 `more-<id>`와 끝난 뒤 초점 정리), `list/DataGrid.tsx`(`onRowMenuOpenChange`).
- 행 `⋯`(항상 보임, 버튼 이름 `<기회명> 이동 메뉴`): 항목·규칙·다이얼로그·문구는 Kanban 카드와 같다(전진 = 바로 + 토스트, 역행 = 사유 다이얼로그, `실패 처리` = 사유 모달, 오류 = 오류 토스트). 진행 중 보기의 행에만 있고 성공·실패 보기의 행에는 없다(screen-spec §4).
- 노출은 권한(`opportunity.change_stage`·`opportunity.lose`)으로, 가능 여부는 메뉴를 열 때 조회·캐시하는 단건 `availableActions`로 판단(그동안 `불러오는 중…`). 불가면 비활성 + 사유. 읽기만 가능한 사용자는 메뉴가 없다. < 720에서도 `⋯` 열은 남는다.
- 이동 뒤: 목록을 다시 조회해 단계 칸이 서버 값으로 바뀐다. **초점**: 행이 남으면 그 행의 `⋯`, 필터에서 벗어나 사라졌으면 다음 행의 `⋯`, 다음 행이 없으면 목록의 첫 초점 요소. 이동·실패 처리가 끝났고 창이 닫힌 첫 커밋에서 한 번 정한다(setTimeout 없음, 창의 자동 복귀는 끈다).
- 활동 탭의 빈 상태: `log-activity`가 없거나 `enabled:false`(보관 고객 등)면 `기록된 활동이 없습니다.`만 보이고 `남겨보세요` 권유는 없다(`ActivityTimeline`의 `canLog`). 사유는 버튼 옆에만 보인다. `/activities` 화면은 기록 버튼이 없으므로 권유도 없다. 열린 Task 패널에는 원래 권유 문구가 없다.
- 확인: `tests/opportunity-row-move.test.tsx`, `tests/activity-tabs.test.tsx`(빈 상태 문구), `npm run opportunity-check`(행 메뉴 키보드), 실서버 `npm run live-row-move-flow`(스크린샷 `screenshots/v3fed-*.png`).
