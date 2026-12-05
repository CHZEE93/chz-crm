# V2-FE Lead 화면 기록

- 작성 2026-12-05 · Frontend (V2-FE) · 브랜치 `task/V2-FE-lead` (기준: `task/V2-BE-lead`의 계약 커밋 `9bb136f` + develop(V5-FE) + `task/V1-FE-b-lookups` @ `1d458a7`)
- 기준: `docs/ux/screen-spec-draft.md` §1·§3·§3.1·§3.2·§10·§11 · `docs/ux/crm-layout-principles.md` · `docs/architecture/api-conventions.md` §3.1·§6.2 · 계약 `backend/openapi/openapi.json`·`frontend/src/api/generated`(9bb136f)
- 공통 컴포넌트 사용법: [`fe-03c-list-view.md`](fe-03c-list-view.md) · [`fe-03d-record-detail.md`](fe-03d-record-detail.md) · [`fe-03e-forms-modals.md`](fe-03e-forms-modals.md) · [`fe-03b-api-client.md`](fe-03b-api-client.md) · 조회·이관 [`v1-fe-customer.md`](v1-fe-customer.md) §10
- 화면·시험은 계약 기준 **가짜 응답 계층**(`src/dev/lead/fakeLeadServer.ts`) 위에서 만들었다. **실서버 대조는 하지 않았다**(9bb136f 시점은 계약만 확정 — Backend 최종 HEAD 뒤 코디네이터가 따로 지시). live 시험 초안은 만들지 않았다.

## 1. 만든 것

| 영역 | 파일 | 내용 |
|---|---|---|
| 도메인 API 함수 | `src/lead/api.ts` | 계약의 Lead 엔드포인트를 FE-03b 클라이언트로 감쌈. 변경은 버전(If-Match)+`Submission`(멱등 키), 행위 `prepareStartContact`·`prepareQualify`·`prepareDisqualify`·`prepareReopen`·`prepareLeadTransfer`·`prepareConvert`(항상 키를 보냄). `useApi`는 고객 쪽과 같은 주입 자리를 쓴다 |
| 목록 정의·열 | `src/lead/lists.tsx` | `leadList`(조건 ↔ URL ↔ API 파라미터), 열, `StatusChip`, 신규 빨간 점(`NewDot`) |
| 목록 화면 | `src/lead/LeadListPage.tsx`, `LeadFilters.tsx` | `/leads` — FE-03c 목록 뷰. `상태 ⌄`·`소유자 ⌄`·`출처 ⌄`·검색·정렬·페이지. 주 버튼 `＋ 신규 Lead`(`lead.create` 있을 때) |
| 상세 | `src/lead/LeadDetailPage.tsx` | `/leads/:id` — FE-03d 틀. 헤더 액션은 `availableActions`만으로, 단계 진행 바, 탭 `개요`, 전환 결과·부적격 사유 카드 |
| 등록·수정 | `src/lead/LeadForm.tsx` | FE-03e `useAppForm`·`ModalForm`. 소유자(등록)·출처는 조회 계층(`lookups`) 재사용 |
| 부적격·재개 | `src/lead/LeadActionDialogs.tsx` | 사유*(코드값)+비고(`requiresNote`면 필수) / 재개 사유* |
| 이관 | `src/customer/TransferDialog.tsx` | V1-FE-b의 모달을 `kind: 'lead'`로 확장(§5) |
| 전환 | `src/lead/ConvertDialog.tsx`, `ConvertOpportunity.tsx` | wide 모달. 영업기회 부분만 `ConvertOpportunity.tsx` 한 곳(계약 4cc1511 확정) |
| 진행 바 확장 | `src/detail/StageBar.tsx` | 선택 prop 추가(§5) |
| 경로 | `src/lead/index.ts`, `src/app/routes.tsx` | `LEAD_SCREENS` — 자리 표시 화면을 실제 화면으로 교체 |
| 가짜 응답 계층 | `src/dev/lead/fakeLeadServer.ts` (+ `src/dev/customer/fakeCustomerServer.ts`의 확장 처리기) | Lead 상태 머신·`availableActions`·If-Match·멱등 키·전환(새 고객·담당자 내부 호출) |

## 2. 화면 상태 5종 (`data-state-region`)

| 영역 이름 | 화면 | 상태 |
|---|---|---|
| `lead-list` | 목록 | 로딩 `Lead를 불러오는 중입니다.` · 빈 화면 `등록된 Lead가 없습니다.` + `상단의 신규 Lead 버튼으로 등록해보세요.` · 검색 결과 없음 `조건에 맞는 Lead가 없습니다.` + `필터 초기화` + `＋ 신규 Lead` · 오류(요청 참조 + `다시 시도`) |
| `lead-detail` | 상세 | 불러오는 중 · 없음/범위 밖 `Lead를 찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.` + `목록으로` · 오류 `다시 시도`. 헤더 아래 한 줄 오류(전이 거부·412)도 같은 이름 |
| `lead-conversion` | 상세 개요 | 전환 결과 카드(성공) |
| `owner-filter` · `source-filter` | 목록 필터 | 조회 로딩·오류(`… 불러오기 실패 · 다시 시도`) |
| `source-select` · `owner-select` · `disqualify-reason-select` · `classification-select` · `opportunity-owner-select` · `convert-contacts` | 폼·모달의 조회 선택 칸 | 로딩·오류(`다시 시도`)·성공 |

모달의 422·409·412·네트워크 오류는 FE-03e 공통 배너·필드 아래 규칙이다.

## 3. 계약과 문서의 차이 · 계약에 없어 뺀 것

- **계약 우선**: `contactName`은 선택(screen-spec §3.1 `이름*`과 다름) → 필수는 회사만, 상세 제목도 회사명. 전환의 담당자 `연락 수단*`(§3.2)도 계약상 선택 → 전화·이메일 선택.
- 뺀 것(계약에 필드·엔드포인트 없음): Lead 번호(`L-0231`)·`관심 내용`·최근 활동·변경 이력·`중복 후보`·`Task` 관련 패널·`활동 기록` 버튼과 `활동`·`변경 이력` 탭(활동·Task·감사는 해당 단위) · 목록 `내 것|전체` 세그먼트(→ `소유자 ⌄`로 대신) · 전환 모달의 `최근 활동` 요약.
- `relatedCounts`(`activities`·`openTasks`)는 지금 항상 `null`이라 쓰지 않는다.
- 영업기회 부분(`ConvertOpportunity`·`OpportunityRefOut`)은 계약 4cc1511에서 확정 — `ConvertOpportunity.tsx` 한 곳(통화는 기업 기준 통화 고정 표시, 결과가 `null`이면 `확인할 수 있는 권한이 없습니다.`).
- 새 권한·새 오류 코드 없음(문서 반영 필요 없음).

## 4. 결정 목록 (근거 있는 작은 결정은 직접 정했다)

1. **진행 바가 단계 이동 수단, 헤더 주 버튼은 `▶ 전환`**: 작업 지시 문구는 "주 버튼 = 다음 행위(접촉 시작 / 적격 / 전환)"였으나 screen-spec §3은 "헤더에 `접촉 시작`·`적격 처리` 버튼은 두지 않는다"로 명시 → 명세를 따랐다(접촉 시작·적격은 진행 바 + 확인 창만).
2. **`부적격 처리`는 진행 바 오른쪽 끝, `재개`는 헤더 보조 버튼**(지시는 `⋯`): screen-spec §3 명시 + 영업기회 `실패 처리`와 같은 `path` 자리(`PathActions`). `⋯`에는 `소유자 이관`만(영업 관리자). 남은 행위가 없으면 `⋯`가 없다.
3. **`전환` 단계(진행 바 끝)를 누르면 전환 모달을 연다**(spec은 "누르지 않는다", 지시는 "바로 실행하지 않고 전환 화면을 연다") — 이동 확인 창이 아니라 모달. 적격이 아니면 `aria-disabled` + `적격 상태에서 전환할 수 있습니다.`
4. **전환은 모달(wide 860)** — screen-spec §3.2.
5. **건너뛰기·역행 불가**: 신규 → 적격은 `aria-disabled` + `접촉을 시작한 뒤에 적격 처리할 수 있습니다.`(서버 `LEAD_STEP_SKIPPED` 사유 문구), 이전 단계는 `이전 단계로는 돌아갈 수 없습니다.`. 권한 없는 행위(목록에 없음)의 단계는 `권한이 없습니다.`
6. **전환 전 `▶ 전환`의 비활성 사유는 화면 문구**(`적격 상태에서 전환할 수 있습니다.`) — 서버 사유 코드 `INVALID_STATE_TRANSITION`의 문구는 "다른 변경으로 상태가 바뀌어…"라 맞지 않는다. 전환·부적격 Lead는 읽기 전용이라 수정·전환·이관·진행 액션을 그리지 않는다(부적격은 `재개`만).
7. **종결 표시**: 전환 `✓ 전환 + 전환일`, 부적격 `✕ 부적격 + 사유` — 부적격은 어디까지 갔는지 모르므로 앞 단계에 `✓`를 두지 않는다(`StageClosed.steps: 'plain'`).
8. **목록**: 기본 `진행 중`(신규·접촉중·적격), `상태 ⌄`에 개별 상태·`전체`. 소유자·출처 필터는 URL 값 `?owner=<구성원 id>`·`?source=<코드값 id>`.
9. **상태 칩**: 신규 회색 · 접촉중·적격 파랑 tint(`p-st doing`) · 전환 청록 · 부적격 빨강 — 색 외에 글자로도 구분. 목록의 신규는 회사 이름 뒤 빨간 점(`role=img`, 이름 `신규`).
10. **전환 기본값**: 새 고객 표시명 = 회사, 새 담당자 이름·전화·이메일 = Lead 값, 기회명 = 회사, 영업기회 소유자 = Lead 소유자(항상 명시해 보냄). 새 고객·새 담당자의 `ownerUserId`는 보내지 않는다(서버 기본 = 요청자 — 고객 등록 폼과 같은 규칙).
11. **새 고객이면 기존 담당자 선택 불가**(분할 버튼 비활성 + 안내), 고객을 바꾸면 고른 기존 담당자는 비운다.
12. **중복 고객**: 입력 중 확인·저장 시 409를 고객 등록 폼과 **같은 모델**(`assessDuplicates`)로 처리. 확정 키 중복·접근 제한은 `전환` 막힘, 약한 후보는 `이 고객에 연결` 또는 `신규 생성 사유*`. 409 `DUPLICATE_ACCOUNT`의 배너 버튼은 서버 `nextAction`(`SELECT_EXISTING`)의 기본 문구 `기존 고객 연결로 바꾸기`(고객 등록 폼의 `기존 고객 열기` 덮어쓰기와 달리 이 화면은 기본 문구) → 후보를 `EXISTING`으로 전환.
13. **`ALREADY_CONVERTED`**: 배너 `전환 결과 보기` → 모달을 닫고 상세를 새로 불러온다. 전환 결과의 고객·담당자가 `null`(권한 범위 밖)이면 `확인할 수 있는 권한이 없습니다.`, 영업기회는 `/opportunities/:id` 링크(`OP-번호 이름`, `null`이면 같은 안내).
14. **전환 성공 토스트**: `<이름> Lead를 전환했습니다.` — screen-spec의 `영업기회 열기` 링크는 영업기회 화면(V3-FE) 전이라 없다.
15. **닫은 뒤 초점**: 연 버튼이 사라지는 행위(전환·부적격 처리·재개)는 `settleFocus`가 헤더 액션 첫 요소 → 진행 바 종결 표시 → 레코드 이름 순으로 잇는다(body로 풀리지 않게).
16. **가짜 서버의 412·428에 `nextAction: RELOAD`**(api-conventions §6.2 표) — 상세 헤더 오류 줄의 `최신 내용 불러오기`가 이 값으로 정해진다. 고객 가짜 서버는 그대로 둔다.

## 5. 건드린 공통 파일 (최소 변경)

| 파일 | 변경 |
|---|---|
| `src/detail/StageBar.tsx` | 선택 prop 추가(기본 동작 불변): `backward: 'none'`(이전 단계 누를 수 없음), `blocked`(단계별 이동 불가 사유), `endAction`(끝 단계를 눌러 전환 화면을 연다), `closedNames`·`closed.steps`(종결 표시 이름·✓ 유무) |
| `src/customer/TransferDialog.tsx` | `TransferTarget`에 `kind: 'lead'` 추가(경로 `/leads/{id}/actions/transfer`, 같은 본문 `{ ownerUserId }`) — 모달 자체는 그대로 재사용 |
| `src/dev/customer/fakeCustomerServer.ts` | 확장 처리기 훅(`opts.extend`) — Lead 가짜 서버가 멱등·CSRF·기록·실패 주입·고객 데이터를 공유 |
| `src/app/routes.tsx` | `LEAD_SCREENS` 연결 한 줄 |
| `src/styles/crm-ext.css` | `c-newdot`·`c-convert-*`·끝 단계 눌림 스타일(`c-` 접두사·`.p-app` 범위·토큰만) |
| `scripts/mock-auth.mjs` | 정적 서버 확인용 빈 응답 목록에 `leads` 추가 |
| `tests/shell.test.tsx` | `/leads`·`/leads/:id`를 자리 표시 목록에서 뺌(실제 화면) |
| `package.json` | `lead-check` 스크립트 |

## 6. 검증 (실제 실행한 것만)

- `CRM_CI_PROJECT=v2fe bash scripts/ci.sh`(WSL Docker 소켓, 직접 실행) — 프론트 단계 **모두 통과**: lint · typecheck · test(725 통과·38 건너뜀, 작업자 3) · check:api · check:contrast · build. 백엔드·live 단계는 **실패 — 기준 문제**로 구분(아래).
- Vitest 신규 4파일: `lead-list`(16) · `lead-detail`(25) · `lead-forms`(9) · `lead-convert`(23) — 조건 ↔ URL, 상태별 availableActions(없음·enabled:false 사유·true), 진행 바(확인 창·건너뛰기/역행 불가·전환 단계·키보드), 부적격(사유 필수·requiresNote)·재개·이관, 등록·수정(필수·422·412), 전환(새/기존 고객 × 새/기존 담당자, 멱등 키 재시도 = 같은 키, 중복 409 → 기존 고객 연결, ALREADY_CONVERTED, 전환 뒤 읽기 전용, 권한 밖 결과 null), 권한별 버튼.
- 브라우저 `npm run lead-check`(Playwright, 가짜 응답 계층): 라이트·다크 × 1440·1100·1024·390 — 가로 스크롤 없음, 콘솔 오류·경고 0, 대비 전수 11593건 중 예외 아닌 미달 0, 키보드만으로 등록 → 접촉 시작 → 적격 → 전환 통과, 닫은 뒤 초점 복귀 전부 통과. 결과 `docs/lead-check/summary.md`·`contrast.md`, 스크린샷 `docs/screenshots/v2fe-*.png`.
- 기준 문제(이 작업과 무관): 백엔드 pytest 실패(영업기회 감사 시나리오 `opportunity.*`, RBAC 경로 등록 시험, 고객 일부, harness)·ruff-format·live-contract는 V3 미완 항목 때문에 실패하는 Backend 기준 브랜치의 상태다. 이번에 병합 충돌을 푼 백엔드 파일(`main.py`·`audit.py`·`linking.py`·`dto.py`·`present.py`·`api_model.py`·`rbac/endpoints.py`)은 양쪽 내용을 유지했을 뿐 의미를 바꾸지 않았다.

## 7. 미실행

- **실서버 대조**(live 시험) — 하지 않았다(Backend 최종 HEAD 뒤 지시).
- 기존 `*-check` 명령 중 `customer-check`·`shell-check` 등 개별 실행은 하지 않았다(`lead-check`만 실행).

## 8. 실서버 대조 (V2-BE 최종 8e4b0cc = develop, 역할별 개발 시드)

- 실행: 개발 시드 스택(영업 담당자·영업 관리자, `provisioning dev-users`)을 띄워 `tests/live-lead.test.ts`(19)와 `npm run live-lead-flow`(개발 프록시 → 실제 백엔드, 실제 브라우저 1회)를 통과했다. 시험은 `scripts/ci.sh`의 live 단계에서 `live-backend.test.ts`와 함께 돈다(`LIVE_MIN_PASSED` 30 → 49). 운영 관리자(ADMIN)에게는 `lead.*` 권한이 없어 시험은 개발 시드 두 사용자로 한다.
- **확인한 것(실제 = 계약·화면)**: 코드셋 `LEAD_SOURCE`·`DISQUALIFY_REASON`(활성 값·정렬·`requiresNote`는 `OTHER`만) · 등록 201 + Location + ETag(필수는 회사명뿐) · 신규의 `availableActions`(`qualify` enabled:false `LEAD_STEP_SKIPPED`, `convert` enabled:false `INVALID_STATE_TRANSITION`, 담당자에게 `reopen`·`transfer` 없음) · 목록(`version`·정렬·페이지·`q`·`status`·`sourceCode`·`ownerUserId`, 담당자는 자기 소유만, `PAGE_SIZE_EXCEEDED`·`INVALID_SORT`) · 수정 412(`currentVersion`·`RELOAD`)·428·422 경로 · start-contact → qualify(건너뛰기 409 `LEAD_STEP_SKIPPED`) · 부적격(사유·`기타`는 `note` 422) · 부적격 뒤 모든 행위 enabled:false · 담당자의 재개·이관 403, 관리자 재개(사유 422)·이관 · 남의 Lead 404 · 전환 3조합(새+새·기존+기존·기존+새)과 `/opportunities/{id}` 조회(`sourceLeadId`) · 멱등(같은 키 재시도 = 같은 결과, 같은 입력·새 키 = 첫 결과, 다른 입력 409 `ALREADY_CONVERTED` + `related` account·contact·opportunity, 키 없음 400) · 중복 고객 409 `DUPLICATE_ACCOUNT`(`candidates`) → 기존 고객 연결 · 약한 중복 422 `account.duplicateOverrideReason` · 기준 통화 외 422 `opportunity.expectedAmount.currency` · 전환 뒤 수정 409.
- **422 필드 경로**: 실제 응답에 판별 태그가 없다(`account.phone`·`contact.name`·`opportunity.name`·`opportunity.expectedAmount.currency`). 화면의 `mapConvertField`가 이 경로를 그대로 쓴다(시험으로 고정).
- **화면을 실제에 맞춘 차이**: ① 가짜 서버가 전환 중 내부 호출한 고객 등록의 422 경로에 `account.`·`contact.` 접두사가 없었다 → 실제처럼 붙임. ② 입력 중 중복 확인이 놓쳐 저장 때에야 422 `account.duplicateOverrideReason`이 오는 경우 `신규 생성 사유` 칸이 그때 생기므로, 칸이 생긴 뒤 그 아래에 오류를 단다(`ConvertDialog`). 그 밖에 화면 변경은 필요 없었다.
- **백엔드·문서 쪽 차이(고치지 않고 보고)**: ① Lead 등록은 `companyName: ''`과 잘못된 이메일을 함께 보내면 `companyName` 오류만 돌려준다(첫 오류에서 멈춤 — 두 오류가 필드별로 오지 않는다. 이메일만 틀리면 `email`로 온다). ② 영업 관리자의 조회에서 부적격 Lead의 `transfer`가 `INVALID_STATE_TRANSITION`으로 enabled:false인 것은 기대대로다. ③ 코드셋 실제 값(`웹사이트`·`소개`·`행사`·`아웃바운드` / `필요 없음`·`연락 불가`·`중복`·`기타`)은 가짜 서버(`웹 문의` 등)와 다르다 — 화면은 서버 값을 그대로 쓴다.
- **미확인(시드로 만들 수 없음)**: 전환 결과가 권한 범위 밖이라 `conversion.account|contact|opportunity`가 `null`인 실제 응답 — 개발 시드에 영업 담당자가 한 명이라 만들지 못했다(가짜 응답으로만 확인). 전환 결과의 영업기회는 V3-FE 병합 뒤 `/opportunities/:id` 링크로 연결했다.
