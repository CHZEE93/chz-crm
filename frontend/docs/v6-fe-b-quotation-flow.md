# V6-FE-b 견적 상태 전이 — 전이 행위·다이얼로그, 승인함, 개정·상태 이력

계약: `backend/openapi/openapi.json` C-09 계약 커밋 fc3849c (Backend 구현 병합 전 — 응답은 가짜 응답 계층, **실서버 대조 미실행**).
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

## 연결 방법 (견적 문서 화면, V6-FE-a 병합 뒤)

1. **헤더 오른쪽 액션**: 헤더에서 `<QuotationHeaderActions … />` 하나로 바꾼다(전이 버튼은 이 컴포넌트가 모두 그린다).

   ```tsx
   <QuotationHeaderActions
     revision={revision}                                    // GET /quotations/{id}/revisions/{revNo} 단건(availableActions·version 포함)
     lineage={{ id: detail.id, version: detail.version }}   // 개정 작성(If-Match = 계보 version)
     opportunityId={detail.opportunity.id}                  // 발송 비활성 사유의 `기회 열기`
     onChanged={(r) => …}                                   // 전이: { verb, revision } · 개정 작성: { verb: 'revise', detail }(새 계보 상세 — 새 개정으로 이동)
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

1. **승인함 `제출자`·`제출일` 열을 뺐다.** 계약 `QuotationItem`에 제출자·제출 시각이 없다(개정 단건에만 있음 — 행마다 읽으면 N+1). 열: 견적번호 · 개정 · 고객사 · 공급가액 · 합계. Backend가 목록 항목에 `submittedBy`·`submittedAt`을 주면 열을 더한다.
2. **승인함 `서랍`은 만들지 않았다.** 지시서는 "목록 + 서랍"이었으나 명세 §9.2·user-flows 행동 6은 "행 클릭 → 견적 화면, 승인·반려는 견적 화면 헤더"다(서랍 없음). 명세를 따랐다. 서랍이 필요하면 명세부터 바뀌어야 한다.
3. **승인함의 만료 표시**: 목록의 `status` 필터는 저장 상태라 유효기간이 지난 승인대기도 나온다. 서버의 `effectiveStatus`가 `EXPIRED`면 견적번호 옆에 `만료됨` 칩만 붙였다(화면에서 판단하지 않음). 유효 상태로 거르려면 Backend 필터가 필요하다.
4. **개정 작성의 사유**: 명세는 SENT만 `사유*`, 그 밖(반려·거절·철회·만료)은 사유 없는 `개정 작성`이다. 계약 `ReviseIn.reason`은 필수라 모든 상태에서 사유를 받는다(SENT는 `철회 사유`, 그 밖은 `개정 사유`). 명세와 계약이 어긋나니 어느 쪽으로 맞출지 정해 달라.
5. **`수락` 주 버튼(발송됨)은 없다**(C-10 다음 단위). 발송됨의 주 버튼 자리는 비어 있다.
6. **승인 확인 창**: 명세는 `승인`의 확인 창을 따로 정하지 않았다(승인 요청만 확인 창). 오작동·금액 확인을 위해 승인 요청과 같은 확인 창(상단 박스)을 두었다. 불필요하면 `ApprovalConfirmDialog`의 `approve`를 직접 실행으로 바꾼다.
7. `VALIDATION_ERROR`(제출 불가 사유 중 라인 0건·금액 불일치)의 문구: 품목 0건이면 `품목을 1개 이상 추가해주세요.`(명세 §7.1), 그 밖은 `품목과 합계를 확인해주세요.`(FE 기본 문구, 문서에 없음).
8. `STATUS_LABEL`(상태 표시명)은 이 폴더에 정의했다. V6-FE-a에도 같은 표가 있으면 병합 때 한 곳으로 모은다.

## 점검

- Vitest: `tests/quotation-flow.test.tsx`(버튼 목록 표·전이 실행·오류·이력) · `tests/approval-inbox.test.tsx` · `tests/lose-withdraw.test.tsx`. 가짜 응답 계층 — **실서버 대조 미실행**.
- 브라우저: `npm run approval-check`(devtools 빌드, 라이트·다크 × 1440·1100·1024·390 × 8 화면, 키보드 흐름) → `docs/approval-check/summary.md`, 스크린샷 `docs/screenshots/approval-*.png`.
- 개발 전용 예시: `npm run dev` → `/dev/quotation-flow?role=manager&q=q-1` (시나리오 목록은 화면 위쪽). 운영 빌드에는 들어가지 않는다(`npm run build`의 check-dev-only).
