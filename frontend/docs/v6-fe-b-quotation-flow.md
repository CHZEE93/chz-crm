# V6-FE-b 견적 상태 전이 — 전이 행위·다이얼로그, 승인함, 개정·상태 이력

계약: `backend/openapi/openapi.json` Backend 최종 641f104(= a65dfe8, C-09 전이 · C-10 수락 · 승인함 목록 확장 · `QUOTATION_INCOMPLETE`). 이 브랜치가 견적의 **결합 브랜치**다 — 견적 문서 화면(V6-FE-a, `src/quotation/`)·수락(V6-FE-c, `src/quotation-accept/`)과 연결되어 있고, 실서버 대조를 마쳤다(아래 "실서버 대조").
화면 기준: `docs/ux/screen-spec-draft.md` §7.2(상태별 잠금과 버튼) · §7 탭 · §9.2(승인함) · §10, `docs/ux/user-flows.md` 흐름 3.
코드: `frontend/src/quotation-flow/`(운영), `frontend/src/dev/quotation/`(개발 전용 — 가짜 응답 계층·예시 화면 `/dev/quotation-flow`).

## 구성

| 파일 | 내용 |
|---|---|
| `api.ts` | 전이 호출 `prepareQuotationAction(api, 개정, verb, 본문?)` — If-Match = **개정 version**, 새 멱등 키. `prepareRevise(api, 계보, 본문)` — If-Match = **계보 version**. 경로 도우미 |
| `actions.ts` | **순수 함수** `buildQuotationActions({ revision, sendStageLabels })` → 주 버튼 · 보조 · `⋯` · 비활성 사유(+ 주 버튼 비활성 안내 `notice`). screen-spec §7.2 표 그대로. `STATUS_LABEL`·`ACTION_LABEL` |
| `dialogs.tsx` | 승인 요청·승인 확인(상단 박스에 공급가액·세액·합계), 반려·거절 기록·철회(기존 `ConfirmDialog` 사유*), 발송 기록(`ModalForm`), 개정 작성(`ConfirmDialog` 사유*) |
| `QuotationActions.tsx` | `useQuotationActions` / `QuotationHeaderActions` — 버튼 + 다이얼로그 + 실행 + 성공 뒤 초점·토스트·캐시 무효화 |
| `RevisionHistory.tsx` | `개정·상태 이력` 탭 본문 `RevisionHistory`, 상태 칩 `StatusChip` |
| `ApprovalInboxPage.tsx` | 승인함 `/quotes/approvals` (목록 뷰) |
| `WithdrawOnLose.tsx` | 영업기회 실패 처리의 견적 철회 사유(`OPEN_QUOTATION_EXISTS` 뒤에 칸이 나타남) |

## 연결된 곳 (결합 브랜치)

| 자리 | 연결 |
|---|---|
| 견적 문서 화면 헤더(`QuotationDetailPage`) | `useQuotationActions` — 전이 버튼·다이얼로그·수락 모달. 순서(§7): 저장되지 않은 변경 n건 → 보조(철회·반려·거절 기록·개정 작성) → `임시 저장` → 주 버튼 → `⋯`. 저장 전 변경이 있으면 `승인 요청`은 먼저 저장을 요구(비활성 + 사유). 최신이 아니면 `최신 개정 열기` |
| 상태 칩 옆 / 핵심 필드 아래 | `ErpStatusChip` / 비활성 사유 한 줄(`ActionNotice`) + `ErpActionBanner` |
| `견적서` 탭 맨 아래 | `AcceptanceEvidenceCard`(수락된 개정만) |
| `개정·상태 이력` 탭 | 문서 화면의 `HistoryItem`에 발송 기록(방법·기록자)·만료 기록(효력·기록 시각)을 더했다(상태 이력·사유는 이미 있었다). FE-b가 따로 만들었던 `RevisionHistory`는 같은 기능이라 지웠다 |
| 개정 작성 | `quotation-flow`의 `ReviseDialog` 하나(발송됨 = 철회 + 새 초안, 만료본 포함, 사유 필수). 문서 화면의 옛 `ReviseDialog`는 지웠다 |
| 영업기회 상세 | 헤더 주 버튼 `고객 수락 기록`(서버 `acceptLatestQuotation`) → `AcceptFromOpportunity`(최신 개정을 찾아 같은 `AcceptModal`), 관련 패널 견적 요약에 `ErpStatusChip`, 실패 처리의 견적 철회 사유(`OPEN_QUOTATION_EXISTS` 뒤) |
| 승인함 → 견적 화면 | 행 링크 `/quotes/:id`, 승인·반려 뒤 승인함에서 빠진다. 메뉴·경로는 `quotation.approve` 권한 |

아래 "연결 방법"은 처음 연결할 때의 설명이며 지금은 위 표대로 이미 연결되어 있다(다른 화면에 같은 조각을 쓸 때 참고).

## 연결 방법 (견적 문서 화면 — 참고)

1. **헤더 오른쪽 액션**: 헤더에서 `<QuotationHeaderActions … />` 하나로 바꾼다(전이 버튼은 이 컴포넌트가 모두 그린다).

   ```tsx
   <QuotationHeaderActions
     revision={revision}                                    // GET /quotations/{id}/revisions/{revNo} 단건(availableActions·version 포함)
     lineage={{ id: detail.id, version: detail.version }}   // 개정 작성(If-Match = 계보 version)
     opportunityId={detail.opportunity.id}                  // 발송 비활성 사유의 `기회 열기`
     account={detail.account}                               // `▶ 고객 수락 기록` 모달의 담당자 선택지·안내 문구 ({ id, name })
     onOpenLatest={() => …}                                 // 수락 모달 409 `최신 개정 열기`(선택)
     onChanged={(r) => …}                                   // 전이·수락: { verb, revision }(수락은 verb 'accept') · 개정 작성: { verb: 'revise', detail }(새 계보 상세 — 새 개정으로 이동)
   />
   ```
   `임시 저장`·`저장되지 않은 변경 n건`은 문서 화면 몫이다(이 컴포넌트는 그리지 않는다 — 헤더에서 이 컴포넌트 왼쪽에 둔다).
   주 버튼이 비활성일 때의 사유 한 줄은 기본으로 버튼 아래에 나온다. 위치를 직접 정하려면 `notice={false}`를 주고
   `useQuotationActions(props)`의 `actions`로 `<ActionNotice actions={actions} opportunityId=… />`를 원하는 자리에 놓는다.
2. **조회 캐시 키**: 개정 단건을 `['quotations', <계보 id>, 'revision', <번호>]`, 계보 상세를 `['quotations', <계보 id>]` 아래에 두면 전이·개정 작성 성공 뒤 자동으로 다시 읽는다(`['quotations']`·`['opportunities']`를 무효화). 다른 키를 쓰면 `onChanged`에서 직접 다시 읽는다. `최신 내용 불러오기`(412)도 같은 무효화다.
3. **`개정·상태 이력` 탭**: `<RevisionHistory lineageId={detail.id} revisions={detail.revisions} />`. 개정별 상태 이력은 펼칠 때 개정 단건을 읽는다(같은 캐시 키).
4. **상태 칩**: `<StatusChip status={revision.effectiveStatus} />`(서버의 유효 상태 — 화면에서 만료를 다시 계산하지 않는다). 유효기간이 지난 작성중의 `유효기간 경과`(주황 글자)는 문서 화면이 `validUntil`과 서버 사유(`availableActions`의 `VALID_UNTIL_PASSED`)로 그린다.
5. **초점**: 전이 성공 뒤 초점은 갱신된 헤더의 주 버튼으로 간다(`useSettleFocus`, 헤더 액션 영역 `data-slot="record-actions"`는 `HeaderActions`가 이미 붙인다). 취소·실패는 누른 버튼으로.
6. **승인함 → 견적 화면**: 행은 `/quotes/:id`(`quotationHref`)로 간다. 브레드크럼으로 승인함에 돌아오려면 `screens.ts`의 `quotes/:lineageId`가 `listPath`로 `/quotes/approvals`를 읽어야 한다(목록 맥락 상태의 `path`가 `/quotes/approvals`다 — 지금은 `/quotes`로 고정이라 문서 화면 쪽에서 `readListContext`의 경로를 보고 정한다).
7. **영업기회 실패 처리**: 연결 없음 — `LoseDialog`에 이미 붙었다(아래).
8. **수락(V6-FE-c, `src/quotation-accept/` — 상세는 `v6-fe-c-quotation-accept.md`)**: 발송됨의 주 버튼 `▶ 고객 수락 기록`은 위 `QuotationHeaderActions`가 이미 `AcceptModal`과 잇는다(서버 `availableActions`의 `accept`, 비활성이면 사유). 모달은 409여도 열린 채 두고(`flow.key`로만 그림), 409 `REVISE`는 개정 작성 창으로, `OPEN_LATEST`는 `onOpenLatest`로 넘긴다. 문서 화면이 따로 할 일은 둘뿐이다:
   - 헤더 상태 칩 옆 `<ErpStatusChip integration={detail.integration} canOpenIntegration={useCanOpenIntegration()} />`, 핵심 필드 아래 `<ErpActionBanner integration={detail.integration} canOpenIntegration=… />`(조치 필요일 때만 그려진다).
   - 견적서 탭 맨 아래 `<AcceptanceEvidenceCard revision={revision} />`(수락된 개정에서만 그려진다). `개정·상태 이력` 탭의 `RevisionHistory`·`StatusChip`(수락됨 칩 포함)과 같은 `revision`·`detail`을 넘기면 된다.
   - 영업기회 상세 헤더의 `고객 수락 기록` 바로가기(`findLatestRevisionRef` → `getRevision` → `AcceptModal`)와 관련 패널 `ErpStatusChip`은 영업기회 연결 작업 몫(`v6-fe-c-quotation-accept.md` 참조).

## 공통 파일 변경(최소)

- `app/routes.tsx`: 승인함 경로 연결 한 줄 + 개발 전용 경로 `dev/quotation-flow`(운영 번들에서 빠진다).
- `opportunity/ActionDialogs.tsx`(LoseDialog): 훅 지점 — 서버가 409 `OPEN_QUOTATION_EXISTS`를 주면 `견적 철회 사유*` 칸이 나타나고 다시 보낼 때 `withdrawQuotation: { reason }`이 함께 간다. `opportunity/api.ts`는 주석 한 줄.
- `package.json`(`approval-check`) · `scripts/run-checks.mjs`(CHECKS) · `scripts/check-dev-only.mjs`(개발 전용 문자열).
- `screens.ts`·`menu.ts`·오류 매핑표(`errorCatalog.ts`)·`mock-auth`·`crm-ext.css`는 건드리지 않았다(승인함 경로·메뉴·권한 `quotation.approve`와 409 문구 `QUOTATION_EXPIRED`·`NOT_LATEST_REVISION`·`SELF_DECISION_FORBIDDEN`·`STAGE_NOT_ALLOWED`·`OPEN_QUOTATION_EXISTS`는 이미 있었다).

## 동작 요약

| 행위 | 창 | 본문 | 성공 토스트 |
|---|---|---|---|
| submit | 확인(공급가액·세액·합계 박스) | 없음 | 승인을 요청했습니다. |
| approve | 확인(같은 박스) | 없음 | 견적을 승인했습니다. |
| reject | 사유* | `{ reason }` | 견적을 반려했습니다. |
| send | 발송 기록(발송 일시·방법 메모 30자, 둘 다 선택) | `{ sentAt?, channel? }` | 발송을 기록했습니다. |
| decline | 사유* | `{ reason }` | 거절을 기록했습니다. |
| withdraw | 사유* | `{ reason }` | 견적을 철회했습니다. |
| revise | 사유*(SENT는 `철회 사유`) | `{ fromRevisionNo, reason }` | 개정 n를 작성했습니다. |

오류: 422 사유 칸 아래(`REASON_REQUIRED`)·그 밖 필드(`validUntil`·`lines[i].productId`·`totals`)는 창 안 배너 목록 · 412 입력 유지 + `최신 내용 불러오기` · 409 `QUOTATION_EXPIRED`는 창이 개정 작성 안내로 바뀜 · 409 그 밖(`INVALID_STATE_TRANSITION` 등)·500은 창 안 배너 + 요청 참조. 응답을 못 받은 재시도는 같은 키·같은 본문으로만 다시 보낸다.

## 명세와 계약 — 맞지 않아 빼거나 정한 것 (코디네이터 확인 요청)

1. **승인함 열**(3acb166 이후): 견적번호 · 개정 · 고객사 · 제출자 · 제출일 · 공급가액 · 합계(명세 §9.2 그대로). `QuotationItem.submittedBy·submittedAt` 사용, 기본 정렬 `submittedAt` 오름차순, 조건 `effectiveStatus=PENDING_APPROVAL`(만료 건은 서버가 뺌).
2. **승인함 서랍은 없다**(명세 §9.2·user-flows 행동 6 — 행 → 견적 화면, 결정 확정).
3. (해소) 만료 건은 `effectiveStatus` 필터로 목록에서 빠진다.
4. **개정 작성 사유**: 계약대로 모든 상태에서 필수(SENT는 `철회 사유`, 그 밖은 `개정 사유`). 명세 §7.2를 같이 고쳤다(v1.1.4).
5. (해소) 발송됨의 주 버튼 `▶ 고객 수락 기록`은 `quotation-accept`의 `AcceptModal`과 이어졌다(위 8번). 개발 예시 `/dev/quotation-flow`의 수락 모달은 열고 닫기만 된다(수락 전송·담당자 조회 가짜 응답은 `/dev/accept`).
6. **승인 확인 창**: 명세는 `승인`의 확인 창을 따로 정하지 않았다(승인 요청만 확인 창). 오작동·금액 확인을 위해 승인 요청과 같은 확인 창(상단 박스)을 두었다. 불필요하면 `ApprovalConfirmDialog`의 `approve`를 직접 실행으로 바꾼다.
7. 승인 요청 비활성 사유 `QUOTATION_INCOMPLETE`(6634489, availableActions 사유 전용)는 명세 §7.1 문장 `품목을 1개 이상 추가해주세요.`로 보인다(오류 매핑표 `error.quotationIncomplete`). 이전에 쓰던 `VALIDATION_ERROR` 분기는 없앴다. 실제 제출의 422 `errors[]`는 그대로 창 안 배너에.
8. `STATUS_LABEL`(상태 표시명)은 이 폴더에 정의했다. V6-FE-a에도 같은 표가 있으면 병합 때 한 곳으로 모은다.

## 실서버 대조 (641f104 = a65dfe8, 자기 compose 프로젝트)

`tests/live-quotation-flow.test.ts` 10건 + 기존 `live-quotation.test.ts`의 기대값을 실제에 맞춤 + 브라우저 `npm run live-quotation-transition-flow`(결과 `docs/quotation-check/live-transition-flow.md`, 스크린샷 `docs/screenshots/quotation-transition-live-*.png`).

확인한 것: 제출(If-Match 개정 version · 412 · 응답으로 개정·계보 version +1 · 상태 이력 · 제출자·제출 시각), 승인·반려(사유 누락 422 `reason:REASON_REQUIRED`, 제출자 본인 `SELF_DECISION_FORBIDDEN` — availableActions 사유와 실제 요청 모두), `QUOTATION_INCOMPLETE`(품목 0건의 availableActions 사유) · 실제 제출은 422 `lines:REQUIRED`, 발송(자격 확인 단계 `STAGE_NOT_ALLOWED` → 제안 단계로 옮기면 가능, `allowsQuoteSend` = 제안·협상, 미래 `sentAt`·31자 `channel` 422), 발송됨에서 `revise`(철회 + 새 초안, 철회 사유), 거절 기록·철회(사유 필수), 영업기회 lose: 미결 견적이 있으면 409 `OPEN_QUOTATION_EXISTS` → `withdrawQuotation`과 함께 한 번에(철회 사유 칸 422 경로 `withdrawQuotation.reason`), 수락(멱등 키 필수, 같은 키·같은 입력 재전송 = 200 같은 결과, 다른 입력 409 `ALREADY_ACCEPTED`, 422 errors[], 성공 시 영업기회 `WON` + `integration.status = PENDING`), 수락 증빙 참조는 `quotation.evidence.read`(영업 담당자 = 본인 소유 · 영업 관리자 = 회사)가 있을 때만 값 — 두 역할 모두 값, 운영 관리자는 견적 읽기 403, 승인함(`effectiveStatus=PENDING_APPROVAL&sort=submittedAt`: 제출자·제출 시각 값, 오름차순, 잘못된 값 400 `INVALID_FILTER`, `[in]`·`[ne]`).
**화면·시험을 실제에 맞춘 차이**: ① 작성중 개정의 availableActions에도 `submit`(품목 0건 `QUOTATION_INCOMPLETE`)·`withdraw`(enabled)·`send`·`accept`·`decline`·`revise`(상태 불일치)가 내려온다 ② 영업기회 availableActions의 마지막은 `acceptLatestQuotation`(이름으로 찾는다) ③ 실패 처리가 작성중 견적을 자동 철회하므로 종결된 기회의 견적 `update`·`save-lines` 사유는 `QUOTATION_NOT_EDITABLE` ④ 수락 시각은 발송 시각 이상·**현재 이하**(서버 시각) — 발송 직후 +1초는 422.
**미실행**: `QUOTATION_EXPIRED`(유효기간 경과는 시계를 조작하지 않고는 만들 수 없다 — 가짜 응답·단위 시험으로만), 영업 담당자 사이의 타인 소유 견적 증빙 비공개(두 번째 영업 담당자 시드가 없다).
실서버 응답이 OpenAPI·문서와 다른 곳은 찾지 못했다.

## 점검

- Vitest: `tests/quotation-flow.test.tsx`(버튼 목록 표·전이 실행·오류·이력) · `tests/approval-inbox.test.tsx` · `tests/lose-withdraw.test.tsx`. 가짜 응답 계층 — **실서버 대조 미실행**.
- 브라우저: `npm run approval-check`(devtools 빌드, 라이트·다크 × 1440·1100·1024·390 × 8 화면, 키보드 흐름) → `docs/approval-check/summary.md`, 스크린샷 `docs/screenshots/approval-*.png`.
- 개발 전용 예시: `npm run dev` → `/dev/quotation-flow?role=manager&q=q-1` (시나리오 목록은 화면 위쪽). 운영 빌드에는 들어가지 않는다(`npm run build`의 check-dev-only).
