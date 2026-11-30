# CHZ CRM — API Conventions

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect)
- v1.0 변경: `calculate` 응답 조건(Frontend 동의 조건) 확정, 매핑 정정 권한 = 연동 운영자 명시, 만료 DRAFT 제출은 422, 멱등 경합 코드 추가, D-11(요약 응답) 확정.
- v0.3 반영: Frontend 검토(availableActions, 목록 version, 강한 ETag, 집계 필터, 멱등 키 규칙, 자릿수, 연동 요약, Task 지연, 라인 일괄 저장, `/auth/me`), Backend 2차 V-05·V-08·V-13·V-15·V-23·V-26, DE 인수 기준·Frontend 화면 규칙 7건.
- 범위: 브라우저 SPA ↔ CRM API (REST/JSON). 시스템 간 이벤트 계약은 integration-contract.md, 트랜잭션·멱등 공통 규칙은 transaction-and-consistency-rules.md.

## 1. 기본

- Base path `/api/v1`. URL 메이저 버전만. 하위 호환 변경(필드·선택 파라미터 추가)은 버전 유지, 필드 제거·의미 변경은 `v2`.
- `application/json; charset=utf-8`, 오류는 `application/problem+json`(§6).
- OpenAPI(FastAPI 생성)가 계약의 단일 원천. PR마다 OpenAPI diff 리뷰, 프론트 타입은 OpenAPI에서 생성. 예외: `field[op]=` 필터 파라미터는 공통 파서 모듈이 처리하고 OpenAPI 설명을 수동으로 보강한다(V-23) [미확인: FastAPI 선언 방식 한계는 착수 시 확인].

## 2. 명명

- 리소스: 복수형 kebab-case. `/accounts`, `/contacts`, `/leads`, `/opportunities`, `/pipelines/{id}/stages`, `/activities`, `/tasks`, `/products`, `/quotations`, `/quotations/{id}/revisions`, `/admin/users`, `/admin/roles`, `/admin/code-sets`, `/integration/requests`, `/audit-logs`. (`/admin/custom-fields`는 P2)
- 중첩은 소유 관계가 강할 때만 (`/quotations/{id}/revisions/{revNo}/lines`까지 허용). 그 외는 필터: `/activities?opportunityId=...`.
- JSON 필드 camelCase, 열거값 `UPPER_SNAKE`, ID는 UUID 문자열, 사람이 읽는 번호는 별도 필드(`quoteNumber`).

## 3. 메서드와 행위

| 행위 | 메서드·경로 | 성공 |
|---|---|---|
| 목록 | `GET /accounts` | 200 |
| 단건 | `GET /accounts/{id}` | 200 + `ETag` |
| 생성 | `POST /accounts` | 201 + `Location` + `ETag` |
| 부분 수정 | `PATCH /accounts/{id}` (`If-Match` 필수) | 200 + 새 `ETag` |
| 상태 전이·업무 행위 | `POST /{resource}/{id}/actions/{verb}` (`If-Match` 필수) | 200 (변경된 리소스) |

- **상태·소유자 필드는 PATCH로 바꾸지 않는다.** 전이와 이관은 행위 엔드포인트로만.
- 행위 목록:
  - Lead: `start-contact`(NEW→CONTACTING), `qualify`(CONTACTING→QUALIFIED, **NEW에서 직접 불가**), `disqualify`(사유), `reopen`(영업 관리자, 사유), `convert`, `transfer`(영업 관리자)
  - Opportunity: `change-stage` `{ stageId, reason? }`(역행 시 reason 필수), `lose` `{ lossReasonCode, note?, withdrawQuotation?: { reason } }`(유효한 미결 견적이 있으면 같은 트랜잭션에서 철회 후 Lost — DE 규칙 2), `reopen` `{ reason, targetStageId? }`(영업 관리자), `transfer` `{ ownerUserId }`(영업 관리자). **`win`은 없다** — Won은 견적 `accept`의 결과.
  - Quotation 버전: `POST /quotations/{id}/revisions/{revNo}/actions/{submit|approve|reject|send|accept|decline|withdraw}`. 새 개정: `POST /quotations/{id}/actions/revise` `{ fromRevisionNo, reason }`(SENT에서 호출하면 철회 + 새 DRAFT 일괄).
  - 견적 라인: `PUT /quotations/{id}/revisions/{revNo}/lines` — **개정 단위 일괄 교체**(DRAFT만, `If-Match`는 개정 version, 성공 시 개정 version +1). 행별 API는 두지 않는다(Frontend §4-3, V-05). 행 세율은 서버가 채우고 요청 값은 받지 않는다(DE 규칙 5).
  - 계산 미리보기: `POST /quotations/calculate` — 저장 없음. 라인 0건·빈 칸도 받는다. **항상 200**으로 응답하고(본문 자체가 JSON으로 해석되지 않을 때만 400), 다음 규칙을 따른다(Frontend 동의 조건, 확정):
    - `errors[]`의 형태·필드 경로(`lines[2].quantity`)·코드는 **저장 API의 422 응답과 같다**. 같은 검증 함수를 쓴다.
    - 잘못된 행이 하나라도 있으면 문서 합계(`subtotal`, `taxTotal`, `grandTotal`)는 `null`. 유효한 행의 행별 값(`lineNet`, `lineTax`)은 계속 돌려주고, 잘못된 행의 행별 값은 `null`.
    - 문서 한도(합계 금액·200행) 초과도 `errors[]`(경로는 `totals` 또는 `lines`)로 알리고 합계는 `null`.
  - Task: `complete`, `cancel`(사유), `change-due`(본인 담당 열린 Task — 영업 담당자 허용), `reassign`(영업 관리자). 일반 PATCH는 제목·설명만.
  - Account: `archive`, `reactivate`(운영 관리자), `transfer`(영업 관리자). Contact: `transfer`(영업 관리자).
  - Product(카탈로그): 생성·수정(`PATCH`)·`deactivate`·`activate`는 권한 `catalog.manage` — **기본 역할 중 운영 관리자(`ADMIN`)만** 보유(기준 정보 관리). 조회(`catalog.read`)는 모든 역할. 견적 라인에서는 활성·선택 가능 품목만 선택. ERP 도입 후(ADR-015) ERP 원본 필드는 읽기 전용.
  - 연동: `PUT /integration/requests/{id}/mappings`(권한 `integration.mapping.manage`), `POST /integration/requests/{id}/actions/retry`(권한 `integration.retry`). **기본 역할 중 두 권한을 가진 역할은 연동 운영자(`INTEGRATION_OPERATOR`)뿐**이다. 영업 역할·운영 관리자는 기본으로 갖지 않는다 (integration-contract §5.3).
- 물리 삭제 `DELETE`는 쓰지 않는다(라인은 일괄 교체로 처리).

### 3.1 `availableActions` (Frontend §3)

모든 단건 응답(행위가 있는 리소스)에 현재 사용자가 지금 할 수 있는 행위 목록을 넣는다. 표시용이고, 최종 판단은 행위 호출 시 서버가 다시 한다.

```json
"availableActions": [
  { "action": "send",     "enabled": false, "reasonCode": "STAGE_NOT_ALLOWED" },
  { "action": "withdraw", "enabled": true },
  { "action": "revise",   "enabled": true }
]
```

- 같은 domain 전이표·권한·규칙 함수에서 만든다(규칙이 서버 한 곳에만 있음). `reasonCode`는 §6.2의 409/403 코드와 같은 값.
- 권한이 아예 없는 행위는 목록에서 뺀다(존재 노출 최소화). 권한은 있는데 상태·규칙 때문에 안 되는 행위는 `enabled: false` + 사유.
- 목록 항목에는 넣지 않는다. 기회 목록의 Kanban 이동처럼 단순한 경우는 권한 + 단계 `category`로 화면이 판단한다.
- 기회 단건에는 고객 수락 기록 바로가기를 위한 `acceptLatestQuotation` 항목을 넣는다: 최신·유효한 SENT 버전이 있고 수락 권한이 있을 때만 `enabled: true`, 대상 버전 참조 포함(DE 규칙 1).

## 4. 목록: 페이지네이션·필터·정렬·검색

- 업무 그리드: offset `?page=1&pageSize=50`(최대 200, **초과하면 400 `PAGE_SIZE_EXCEEDED`** — 잘라내지 않음, 권장 기본값·오너 확인 대상), 응답에 `total`.
- 피드형(타임라인·감사 로그·연동 시도): cursor `?limit=50&cursor=<opaque>`, 응답 `nextCursor`.
- **목록 항목에도 `version`을 넣는다**(Frontend §2.1, V-05). 견적 목록 항목은 `effectiveStatus`도 포함.
- 필터: 단순 일치 `?status=OPEN`(같은 키 반복 = IN), 연산자 `field[op]=value`(`eq, ne, gt, gte, lt, lte, in, contains, isNull`), 검색어 `?q=`, 범위 `?scope=mine|all`(`team`은 P1). 허용 필드는 리소스별 화이트리스트, 아니면 400.
- 정렬: `?sort=-expectedAmount,name`. 동률이면 `id ASC`를 마지막 키로 붙인다 `[DE 인수 기준 A]`. 타임라인 기본은 `occurredAt DESC, id ASC`, 예정 작업은 `dueAt ASC, id ASC`.
- Task 목록: 서버가 계산한 `isOverdue`, `dueBucket`(`OVERDUE|TODAY|THIS_WEEK|LATER`)을 넣고 `?dueBucket=` 필터를 제공한다(Frontend §4-2). 화면은 기업 시간대 경계를 직접 계산하지 않는다.
- Kanban: 단계별로 목록 API를 따로 부르는 방식(`?stageId=`)으로 충분하다(MVP 진행 단계 3개). Frontend §2.5-2 질문에 대한 답.
- 통합 검색 API는 두지 않는다(리소스별 `q` 병렬 호출).

## 5. 데이터 표현

- **Decimal은 문자열**, 자릿수는 data-model §1.4 고정 규칙: 금액은 통화 자릿수(KRW `"1126"`, USD `"0.12"`), 수량·단가는 소수 4자리(`"1.2500"`), 율은 소수 2자리(`"10.00"`). 응답은 항상 이 표기로 낸다. 요청은 자릿수 이하의 값을 받고(예: `"1.25"`), 초과하면 422.
- 금액에는 통화 코드 동반.
- 시각: ISO 8601 UTC. 업무 날짜: `YYYY-MM-DD`(기업 시간대로 해석).
- 응답은 모든 필드 포함(없으면 `null`). PATCH는 보낸 필드만 바꾸고 `null`은 값 지우기.
- 참조 요약: `account: { id, name, accountNumber }`.
- **응답 형태는 접근 수준에 따라 다르다** (D-11 A-1안, 오너 확정): 같은 기업의 다른 담당자 고객·연락처는 요약 형태(`AccountSummary`: 고객 코드·표시명·활성 / `ContactSummary`: 이름·업무 이메일·업무 전화)로만 나간다. 목록·상세·검색·참조 요약 모두 같은 규칙. 응답에 `accessLevel: "FULL" | "SUMMARY"`.
- 견적·기회 응답에 **연동 요청 요약** `integration: { status, actionCode, externalOrderRef, isMock }`(Frontend §4-1).
- 보관 차단(409 `ACCOUNT_HAS_OPEN_WORK`) 응답의 `related[]`에 정리할 거래 목록(권한 범위 안)을 넣는다.

## 6. 오류 형식 — RFC 9457 Problem Details [미확인: RFC 번호·필드는 기억 기반]

```json
{
  "type": "https://chz-crm.invalid/problems/validation-error",
  "title": "Validation failed",
  "status": 422,
  "code": "VALIDATION_ERROR",
  "detail": "2개 항목을 확인해 주세요.",
  "traceId": "4bf92f3577b34da6",
  "errors": [
    { "field": "lines[0].quantity", "code": "DECIMAL_SCALE_EXCEEDED", "message": "소수점 이하 4자리까지 입력할 수 있습니다." },
    { "field": "expectedCloseDate", "code": "REQUIRED", "message": "필수 항목입니다." }
  ],
  "nextAction": "FIX_FIELDS",
  "related": []
}
```

- `traceId`는 화면에 "요청 참조"로 보여도 되는 값이다(요청 추적용 난수, 내부 정보 없음 — Frontend §2.2-3 답) `[DE G4]`.
- `related`: `[{ "type": "quotation", "id": "uuid", "label": "Q-2026-000123 v2" }]` 고정 형식(Frontend §2.2-1). 권한 범위 밖 리소스는 넣지 않는다.
- 없는 레코드와 다른 기업·범위 밖 레코드는 **같은 404 본문**을 쓴다 `[DE 인수 기준 G]`.

### 6.1 상태 코드

| HTTP | code (예) | 상황 |
|---|---|---|
| 400 | `BAD_REQUEST`, `INVALID_FILTER` | 형식 오류, 허용되지 않은 필터 |
| 401 | `UNAUTHENTICATED`, `SESSION_EXPIRED` | 세션 없음/만료 → 재로그인 안내 |
| 403 | `FORBIDDEN`, `CSRF_FAILED` | 행위 권한 없음 |
| 404 | `NOT_FOUND` | 없음 또는 범위 밖 |
| 409 | §6.2 | 다른 업무 행위가 먼저 필요 |
| 412 | `VERSION_CONFLICT` | `If-Match` 불일치. `currentVersion` 포함 → 최신 데이터 새로고침 |
| 422 | `VALIDATION_ERROR` + `errors[].code` | 입력을 고치면 해결 |
| 428 | `PRECONDITION_REQUIRED` | `If-Match` 없음 |
| 429 | `RATE_LIMITED` | 로그인 시도 제한 |
| 500 | `INTERNAL_ERROR` | 상세 노출 금지, `traceId`만 |

구분 원칙: 데이터를 다시 보면 해결 → 412, 다른 업무 행위가 먼저 필요 → 409, 입력을 고치면 해결 → 422.

### 6.2 409 업무 규칙 코드

| code | 상황 | nextAction |
|---|---|---|
| `INVALID_STATE_TRANSITION` | 현재 상태에서 허용되지 않는 전이(먼저 커밋된 경합 포함) | `RELOAD` |
| `DUPLICATE_ACCOUNT` | 접근 가능한 고객과 확정 키 충돌. `candidates[]`(표시명·코드·활성·신호 유형만) | `SELECT_EXISTING` |
| `DUPLICATE_REQUIRES_ADMIN` | 접근 제한 고객(다른 담당자의 보관 고객 포함)과 확정 키 충돌. **행·건수·식별 정보 없음**, 일반 문구 + `traceId`만 (PM 조정 1) | `CONTACT_ADMIN` |
| `ALREADY_CONVERTED` | 다른 입력으로 이미 전환된 Lead. `related`에 권한 안의 결과 | `OPEN_RESULT` |
| `ALREADY_ACCEPTED` | 다른 입력으로 이미 수락된 버전 | `OPEN_RESULT` |
| `ACCOUNT_HAS_OPEN_WORK` | 열린 기회·유효 미결 견적 때문에 보관 불가. `related`에 거래 목록 | `RESOLVE_OPEN_WORK` |
| `ACCOUNT_ARCHIVED` | 보관 고객을 기회·활동·담당자에 연결하려 함 | `CHOOSE_ACTIVE_ACCOUNT` |
| `CONTACT_NOT_IN_ACCOUNT` | 선택한 담당자가 해당 고객 소속이 아님 | `CHOOSE_CONTACT` |
| `OPEN_QUOTATION_EXISTS` | Lost 전 유효 미결 견적 존재(`withdrawQuotation` 없이 요청) | `WITHDRAW_QUOTATION` |
| `SECOND_QUOTATION_LINEAGE` | 기회에 이미 견적 계보가 있음. `related`에 기존 계보 | `OPEN_EXISTING` |
| `QUOTATION_NOT_EDITABLE` | DRAFT가 아닌 버전 수정 | `REVISE` |
| `QUOTATION_EXPIRED` | PENDING_APPROVAL·APPROVED·SENT 버전의 유효기간 경과(만료 기록은 커밋됨). DRAFT는 해당 없음 — 제출 시 422 `VALID_UNTIL_PASSED` | `REVISE` |
| `IDEMPOTENCY_IN_PROGRESS` | 같은 키의 앞 요청이 아직 처리 중(대기 상한 초과) | `RETRY_LATER` |
| `NOT_LATEST_REVISION` | 구버전 조작 | `OPEN_LATEST` |
| `SELF_DECISION_FORBIDDEN` | 제출자 본인 승인·반려 | — |
| `STAGE_NOT_ALLOWED` | 발송 불가 단계의 기회 | `CHANGE_STAGE` |
| `LEAD_STEP_SKIPPED` | Lead NEW → QUALIFIED 직접 이동 | `START_CONTACT` |
| `TASK_CLOSED` | 완료·취소된 Task 조작 | `CREATE_FOLLOW_UP` |
| `INACTIVE_ASSIGNEE` | 비활성 사용자 배정 | `CHOOSE_ASSIGNEE` |
| `INTEGRATION_NOT_RETRYABLE` | SUCCEEDED·PROCESSING 요청 재시도 | `RELOAD` |

**422 세부 코드(예)**: `DECIMAL_SCALE_EXCEEDED`, `AMOUNT_LIMIT_EXCEEDED`(라인·문서 금액 한도), `LINE_COUNT_EXCEEDED`(200행 초과), `QUANTITY_LIMIT_EXCEEDED`, `PRICE_LIMIT_EXCEEDED`, `INACTIVE_PRODUCT`, `VALID_UNTIL_PASSED`(유효일이 지난 DRAFT 제출), `TAX_RATE_READ_ONLY`, `REASON_REQUIRED`, `NOTE_REQUIRED`(`requires_note` 코드), `REGISTRATION_NO_INVALID_CHAR`, `ACCEPTED_AT_OUT_OF_RANGE`, `EVIDENCE_REF_REQUIRED`.

## 7. 동시성 (ADR-009)

- 단건 응답 헤더 **`ETag: "<version>"`(강한 ETag)**, 본문 `version` (V-05, Frontend 요청).
- `PATCH`·행위는 `If-Match: "<version>"` 필수 → 없으면 428, 불일치 412. 압축 프록시가 `W/`를 붙여 돌려보내는 경우를 대비해 서버는 `"3"`와 `W/"3"`를 모두 받아 정수 버전만 비교한다 [미확인: RFC 9110 비교 규칙은 착수 시 확인].
- 목록 항목의 `version`으로 상세 조회 없이 행위 호출 가능.
- 412 수신 시 화면은 최신 데이터를 다시 불러와 비교 후 재시도(자동 덮어쓰기 금지).
- 견적 라인 변경은 개정 version을 명시적으로 1 올린다.

## 8. 멱등성 (transaction-and-consistency-rules §7)

- `Idempotency-Key`: 모든 생성·행위 POST에서 허용, Lead `convert`·견적 `accept`·연동 `retry`에서 필수.
- **성공한 응답만 키에 묶인다.** 검증 오류(422)·업무 거부(409)·버전 충돌(412)은 트랜잭션이 롤백되면서 멱등 기록도 사라진다. 그래서 입력을 고쳐 같은 키로 다시 보내도 처음 요청처럼 처리된다. 예외: 만료 기록을 커밋하는 409(`QUOTATION_EXPIRED`)도 키에 응답을 묶지 않는다.
- 같은 키 + 같은 본문(성공 후) → 저장된 응답 재생(권한 재검사). 같은 키 + 다른 본문(성공 후) → 422 `IDEMPOTENCY_KEY_REUSED`.
- 화면 규칙(Frontend §2.3 제안에 동의): "보내기" 한 번마다 새 키, 응답을 못 받은 같은 본문만 같은 키로 재전송, 본문이 바뀌면 새 키. 이미 처리된 대상은 업무 멱등이 판정한다(같은 입력 200, 다른 입력 409).
- 검사 순서: 인증 → CSRF → 전송 멱등 재생 → 권한 → 데이터 범위 → 업무 멱등 → `If-Match` → 상태·규칙.

## 9. 인증·세션

- 세션 쿠키(HttpOnly, Secure, SameSite=Lax), 상태 변경 요청은 `X-CSRF-Token` 필수.
- `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`.
- `/auth/me` 응답 (Frontend §2.4-3): 사용자, 현재 기업, 권한(행위·범위), **기업 설정 요약 `{ baseCurrency, currencyMinorUnit, timezone, locale }`**, 단계 목록(`stageKey, label, category, allowsQuoteSend, sortOrder`), CSRF 토큰. 메뉴·버튼 노출용이며 최종 판단은 서버.
- 응답 헤더 `X-Trace-Id`.

## 10. 대시보드

- `GET /reports/pipeline-summary`, `/reports/close-performance`, `/reports/customer-summary`, `/reports/quotation-summary`.
- **집계 API는 해당 목록과 같은 필터 파라미터를 받는다**(범위, 담당자, 예상 수주일, 검색어 등 — Frontend §2.5-1). 서버는 목록과 같은 조회 함수로 집계해 열 머리 숫자와 카드가 어긋나지 않게 한다.
- 응답에 `asOf`, 지표 정의 코드. 정의는 data-model §5.

## 11. MVP에서 빼는 것

내보내기·일괄 작업(Frontend가 화면에서 제거), 사용자 화면 설정 저장 API, 저장 필터(`POST /search`), 사용자 정의 필드 API(P2), TEAM 범위(P1).

## 12. 쟁점

남은 쟁점 없음. `field[op]=` 필터 파서(V-23)는 Frontend·Backend 수용, `calculate` 응답 형식은 §3 조건으로 확정.
