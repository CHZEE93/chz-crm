# CHZ CRM — API Conventions

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect)
- v1.0.20 · 2026-12-12 · `GET /admin/users` 정렬 키 오류를 422 `VALIDATION_ERROR`(INVALID_CHOICE)에서 다른 목록과 같은 400 `INVALID_SORT`(`errors[]` `sort`·`SORT_NOT_ALLOWED`)로(§3.3·§4). 근거: PM 결정(2026-12-12, Frontend 대조).
- v1.0.19 · 2026-12-12 · V7-BE 매핑 정정 — §6.2 422 업무 세부 코드 `EXTERNAL_ID_ALREADY_LINKED` 신설(ERP ID가 다른 고객·품목에 이미 연결됨, `UNIQUE(company_id, system, target_id, entity_type, external_id)`). 근거: PM 승인(2026-12-12). (develop 병합 때 v1.0.17·v1.0.18에서 다시 매김)
- v1.0.18 · 2026-12-12 · V7-BE ERP 연동 — §3(연동 요청 목록 cursor·단건 `availableActions` = `retry`·`update-mappings`, 재개 본문 `{ reason }` 필수), §6.2(`INTEGRATION_NOT_RETRYABLE` 적용 범위: 재개는 ACTION_REQUIRED·RETRYABLE_FAILURE 밖 전부, 매핑 정정은 PROCESSING·SUCCEEDED). 근거: V7-BE (C-11), 새 코드 없음. (develop 병합 때 v1.0.16·v1.0.17에서 다시 매김)
- v1.0.17 · 2026-12-12 · 감사 조회 가림 보강 — §3.3 `GET /audit-logs`(조회 응답의 `changes`에서 견적 수락 증빙 참조 `acceptance_evidence_ref`·입력 해시 `acceptance_input_hash`와 증빙·해시 이름 키도 `***`로 가림. `quotation.evidence.read` 보유 여부와 무관, 증빙은 견적 화면 전용 경로). 값만 바뀌며 OpenAPI 스키마 변경 없음. 근거: Frontend 실서버 대조 보고, 보안 수정.
- v1.0.16 · 2026-12-12 · V9-BE 시스템 관리 — §3.3(신규: `/admin/users`·`/admin/roles`·`/admin/company`·`/admin/code-sets`·`/audit-logs` 경로·행위·권한·`If-Match`·`Idempotency-Key`), §6.2(409 `LAST_ADMIN_REQUIRED`·`SELF_CHANGE_FORBIDDEN`·`SYSTEM_CODE_PROTECTED`·`CODE_IN_USE`·`BASE_CURRENCY_LOCKED`·`EMAIL_ALREADY_REGISTERED` 신규). 근거: V9-BE, PM·Architect 결정. 설계 이탈: 비활성화 시 소유 레코드 이관 가드(훅)는 코드에 없어 만들지 않음 — 후속 백로그.
- v1.0.15 · 2026-12-09 · V8-BE 대시보드 집계 — §10(집계 4개 경로 확정·`owner-performance` 추가, 지표별 기준·`from`/`to` 의미, 권한 `report.read`). 근거: V8-BE (C-13), PM 지시. 설계 이탈: 고객 현황(`customer-summary`)·기간 내 수락 수는 이번 범위 밖(미구현).
- v1.0.14 · 2026-12-09 · 문서 묶음 p3-batch-2 — §3(Contact `deactivate`·`reactivate`, 견적 `withdraw` 주체 = 견적 소유자·`decline` 권한, 인증 전용 조회 `/pipeline-stages`), §3.1(`log-activity`·`add-task`, `reasonCode` 범위 문구), §6(422 필드 경로에서 판별 유니온 태그 제외), §6.1(500 견적 금액 불일치). 근거: V4-BE(de45e33), V6-BE, V1-BE-b, V2-BE, V3-BE — 구현된 내용 기재, 계약 변경 없음.
- v1.0.13 · 2026-12-06 · V6-BE 후속 — §3.1(`availableActions.reasonCode` 허용 범위 = 사용자가 할 일을 알려 주는 등록 코드, 범용 코드 금지), §6.2(`QUOTATION_INCOMPLETE` 신규, `availableActions` 사유 전용). 근거: Architect 판정, PM 확정.
- v1.0.12 · 2026-12-06 · V4-BE 활동·Task — §6.2(409 `TASK_TARGET_CLOSED` 신규, `nextAction` `CHOOSE_OPEN_TARGET`: 종결된 Lead·영업기회에 새 Task 연결 거부 — Domain Expert 판정·PM 결정, 활동은 사후 기록 허용). 근거: V4-BE.
- v1.0.11 · 2026-12-06 · V3-BE-b — §6.3(사유 필드 누락·빈값은 `REASON_REQUIRED`로 통일, 영업기회 재개·Lead 재개·담당자 비활성/재활성 등). 근거: V3-BE-b, Frontend 실서버 대조.
- v1.0.10 · 2026-12-05 · V1-BE-b 계약 공백 — §3(조회용 `lookups` 경로는 인증만 필요), §3.2(권한 `contact.deactivate`·`contact.reactivate` 추가). 근거: V1-BE-b, PM 결정.
- v1.0.9 · 2026-12-05 · P3-0a 상세 패널 API·대비 예외 — §4(관련 패널용 표준 필터 표, 브레드크럼 이전/다음은 API 없음), §5(관련 레코드 패널은 단건 API 호출, `relatedCounts`, `primaryContact`, 견적 `latestSubtotal`·`latestGrandTotal`), §6·§6.1·§9(429 분리: 계정 잠금 `ACCOUNT_LOCKED` 신규 / IP 과다 `RATE_LIMITED` 유지, `nextAction` `RETRY_LATER` — PM 결정, Architect 동의). 근거: P3-0a.
- v1.0.8 · 2026-12-02 · PHASE 2 검수 판단 일괄 반영(DOC-P2) — §1(오류 코드·`nextAction` OpenAPI 열거값, `Idempotency-Key` 엔드포인트별 선언, live-contract CI 필수, 운영 문서 경로 비활성·계약 원천 스냅샷), §3(`calculate` 금액 형식), §3.2(`access_level`), §4(eq 필터 정식 형태), §6(`nextAction` `LOGIN`·`HTTP_ERROR`·428 `RELOAD`, `traceId` 필수 문자열, `INACTIVE_ASSIGNEE` 확장), §8(게이트웨이 502~504 같은 키 재전송), §9(로그인 실패 제한·CSRF·Origin 확인·요청마다 활성 재확인·`accessLevel`). 근거: FE-03b, F-04, F-05.
- v1.0.4 · 2026-11-30 · 권한 목록 확정(FE-03a 검수)
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — §1 필터 선언 방식, §2 헬스 엔드포인트, §6 오류 본문 필드 항상 포함·RFC 9457 확인·`traceId` 형식, §6.1 상태 코드 5개 추가, §6.2 422 `errors[].code` 임시 규칙, §7 `W/` 수용을 RFC 9110 이탈로 명시(D-3), §9 `X-Trace-Id`. 근거: tech-facts-verification.md (8362723), F-01 구현 be72aac의 설계 이탈 8건 중 해당 항목.
- v1.0.6 · 2026-12-01 · F-03 RLS 판정·F-07 검수 판단 반영 — §1(필터 파라미터 OpenAPI를 `ListSpec`에서 자동 생성), §6.1(깨진 JSON 400, 422는 필드 검증), §6.3 공통 검증 코드 표(신규, F-01 임시 규칙 대체), §7(`If-Match` `*`·여러 태그·형식 오류 = 400 확정, 412 `currentVersion`), §8(키 누락 400 `IDEMPOTENCY_KEY_REQUIRED` 확정, 재생 헤더 허용 목록). 근거: F-07 (733627d).
- v1.0 변경: `calculate` 응답 조건(Frontend 동의 조건) 확정, 매핑 정정 권한 = 연동 운영자 명시, 만료 DRAFT 제출은 422, 멱등 경합 코드 추가, D-11(요약 응답) 확정.
- v0.3 반영: Frontend 검토(availableActions, 목록 version, 강한 ETag, 집계 필터, 멱등 키 규칙, 자릿수, 연동 요약, Task 지연, 라인 일괄 저장, `/auth/me`), Backend 2차 V-05·V-08·V-13·V-15·V-23·V-26, DE 인수 기준·Frontend 화면 규칙 7건.
- 범위: 브라우저 SPA ↔ CRM API (REST/JSON). 시스템 간 이벤트 계약은 integration-contract.md, 트랜잭션·멱등 공통 규칙은 transaction-and-consistency-rules.md.

## 1. 기본

- Base path `/api/v1`. URL 메이저 버전만. 하위 호환 변경(필드·선택 파라미터 추가)은 버전 유지, 필드 제거·의미 변경은 `v2`.
- `application/json; charset=utf-8`, 오류는 `application/problem+json`(§6).
- OpenAPI(FastAPI 생성)가 계약의 단일 원천. PR마다 OpenAPI diff 리뷰, 프론트 타입은 OpenAPI에서 생성. `field[op]=` 필터 파라미터는 공통 파서 모듈이 처리하고, OpenAPI 파라미터는 **리소스별 목록 선언(`ListSpec`)에서 자동 생성**한다(V-23, v1.0.6 F-07 (733627d)). 선언과 OpenAPI가 한 원천이라 어긋나지 않는다.
  - F-01에서 확인됨 [사실]: FastAPI는 고정 키 `field[op]`를 `Query(alias="amount[gte]")` 또는 쿼리 파라미터 모델(`Annotated[Model, Query()]`, 필드 alias, `extra="forbid"`면 선언 밖 키 422)로 선언할 수 있고 OpenAPI에 그 이름이 자동으로 나온다(쿼리 모델은 FastAPI 0.115.0+). 임의 조합(동적 키)은 선언할 수 없어 `Request.query_params` 파서로 읽어야 하고, 그때는 OpenAPI를 수동으로 보강해야 한다(근거: tech-facts-verification.md §3.11 (8362723), PY-5).
  - **리소스별 허용 필터가 고정 목록이면 쿼리 모델 방식을 우선한다**(OpenAPI 자동). 동적 조합이 꼭 필요한 리소스만 공통 파서 + 수동 보강. 최종 판단은 F-07.
  - **F-07 판단 (v1.0.6, F-07 (733627d) 수용)**: 화이트리스트는 고정이지만 필드 × 연산자 조합이 많고 같은 키 반복(= IN)도 받아야 해서 쿼리 모델 대신 **공통 파서**를 쓴다. 대신 파서가 쓰는 같은 선언(`ListSpec`)에서 OpenAPI 파라미터를 자동으로 만들어 넣는다 — 수동 보강은 없다. 선언 밖 쿼리 파라미터는 400 `INVALID_FILTER`(§6.3).
- **오류 계약의 OpenAPI 노출** (v1.0.8, FE-03b 검수 판단): 오류 본문의 `code`(§6.1~§6.3)와 `nextAction`(§6)은 **OpenAPI 열거값으로 노출**한다(`enum` 또는 `x-error-codes` 확장 — Backend 작업). `traceId`는 **필수 문자열**로 선언한다. 이것이 되면 프론트는 OpenAPI만 읽고, 지금 쓰는 **백엔드 소스 정규식 대조(오류 코드 매핑표 생성)를 없앤다**(phase2-foundation-tasks FE-03b 후속).
- **`Idempotency-Key` 헤더 선언** (v1.0.8, FE-03b): 명령 엔드포인트(생성·행위 POST)는 `Idempotency-Key` 헤더를 OpenAPI에 **엔드포인트별로 필수·선택을 구분해** 선언한다(§8). **PHASE 3 각 수직 단위의 인수 조건**이다.
- **실제 백엔드 대조 테스트(live-contract)** (v1.0.8, F-05): 프론트 클라이언트를 실제로 띄운 `api`+`db`에 붙여 돌리는 대조 테스트는 **F-05부터 `scripts/ci.sh`의 필수 단계**이고, **PHASE 3 수직 단위의 병합 조건**이다.
- **문서 경로** (v1.0.8, F-05): `/docs`·`/redoc`·`/openapi.json`은 **운영에서 비활성**이다(설정으로 개발·CI에서만 켬, F-05 구현 `CRM_DOCS_ENABLED`). 계약의 원천은 실행 중인 서버가 아니라 **저장소 스냅샷 `backend/openapi/openapi.json`**이고, 프론트 타입은 이 스냅샷에서 생성한다(`npm run gen:api`).

## 2. 명명

- 리소스: 복수형 kebab-case. `/accounts`, `/contacts`, `/leads`, `/opportunities`, `/pipelines/{id}/stages`, `/activities`, `/tasks`, `/products`, `/quotations`, `/quotations/{id}/revisions`, `/admin/users`, `/admin/roles`, `/admin/code-sets`, `/integration/requests`, `/audit-logs`. (`/admin/custom-fields`는 P2)
- 중첩은 소유 관계가 강할 때만 (`/quotations/{id}/revisions/{revNo}/lines`까지 허용). 그 외는 필터: `/activities?opportunityId=...`.
- JSON 필드 camelCase, 열거값 `UPPER_SNAKE`, ID는 UUID 문자열, 사람이 읽는 번호는 별도 필드(`quoteNumber`).
- **헬스 엔드포인트 `GET /api/v1/health`** (v1.0.2, F-01 구현 be72aac): 인증·CSRF·RBAC 밖. DB 연결(`SELECT 1`)까지 확인해 200 `{ "status": "ok", "database": "ok" }`, 실패하면 503 `SERVICE_UNAVAILABLE`(`application/problem+json`). 업무 데이터는 노출하지 않는다.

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
  - Quotation 버전: `POST /quotations/{id}/revisions/{revNo}/actions/{submit|approve|reject|send|accept|decline|withdraw}`. 새 개정: `POST /quotations/{id}/actions/revise` `{ fromRevisionNo, reason }`(SENT에서 호출하면 철회 + 새 DRAFT 일괄). `withdraw`(사유)는 **견적 소유자**가 한다 — 권한 `quotation.withdraw` + 행 범위(영업 담당자 OWN, 영업 관리자 COMPANY), 대상 DRAFT·PENDING_APPROVAL·APPROVED·SENT. 견적 소유자는 기회 소유자를 따르고 이관 시 새 소유자다(ADR-013). 고객 거절 `decline`(사유)은 권한 `quotation.accept`(v1.0.14, dm §3.3 전이표).
  - 견적 라인: `PUT /quotations/{id}/revisions/{revNo}/lines` — **개정 단위 일괄 교체**(DRAFT만, `If-Match`는 개정 version, 성공 시 개정 version +1). 행별 API는 두지 않는다(Frontend §4-3, V-05). 행 세율은 서버가 채우고 요청 값은 받지 않는다(DE 규칙 5).
  - 계산 미리보기: `POST /quotations/calculate` — 저장 없음. 라인 0건·빈 칸도 받는다. **항상 200**으로 응답하고(본문 자체가 JSON으로 해석되지 않을 때만 400), 다음 규칙을 따른다(Frontend 동의 조건, 확정):
    - `errors[]`의 형태·필드 경로(`lines[2].quantity`)·코드는 **저장 API의 422 응답과 같다**. 같은 검증 함수를 쓴다.
    - 잘못된 행이 하나라도 있으면 문서 합계(`subtotal`, `taxTotal`, `grandTotal`)는 `null`. 유효한 행의 행별 값(`lineNet`, `lineTax`)은 계속 돌려주고, 잘못된 행의 행별 값은 `null`.
    - 문서 한도(합계 금액·200행) 초과도 `errors[]`(경로는 `totals` 또는 `lines`)로 알리고 합계는 `null`.
    - (v1.0.8, FE-03b) 금액 형식: 금액 필드는 **Decimal 문자열**(§5 자릿수 규칙)이고 통화는 응답의 `currency` 필드 하나로 함께 준다 — 금액마다 `{ amount, currency }` Money 객체로 감싸지 않는다. 실제 요청·응답 필드 계약은 PHASE 3 견적 수직 단위에서 정한다.
  - Task: `complete`, `cancel`(사유), `change-due`(본인 담당 열린 Task — 영업 담당자 허용), `reassign`(영업 관리자). 일반 PATCH는 제목·설명만.
  - Account: `archive`, `reactivate`(운영 관리자), `transfer`(영업 관리자). Contact: `transfer`(영업 관리자), `deactivate`(사유, 소유자 또는 영업 관리자 — 권한 `contact.deactivate`, 보관 고객의 담당자면 409 `ACCOUNT_ARCHIVED`, 대표 담당자였다면 같은 트랜잭션에서 고객의 대표 지정 해제), `reactivate`(사유, 영업 관리자 — 권한 `contact.reactivate`, 보관 고객이면 409 `ACCOUNT_ARCHIVED`, 해제된 대표 지정은 되살리지 않음)(v1.0.14, V1-BE-b·V3-BE-b 구현 기준).
  - Product(카탈로그): 생성·수정(`PATCH`)·`deactivate`·`activate`는 권한 `catalog.manage` — **기본 역할 중 운영 관리자(`ADMIN`)만** 보유(기준 정보 관리). 조회(`catalog.read`)는 모든 역할. 견적 라인에서는 활성·선택 가능 품목만 선택. ERP 도입 후(ADR-015) ERP 원본 필드는 읽기 전용.
  - 연동: `PUT /integration/requests/{id}/mappings`(권한 `integration.mapping.manage`), `POST /integration/requests/{id}/actions/retry`(권한 `integration.retry`). 재개 본문 `{ reason }`(필수, 422 `REASON_REQUIRED`). 단건 `availableActions`: `retry`·`update-mappings`(v1.0.18). **기본 역할 중 두 권한을 가진 역할은 연동 운영자(`INTEGRATION_OPERATOR`)뿐**이다. 영업 역할·운영 관리자는 기본으로 갖지 않는다 (integration-contract §5.3).
- 물리 삭제 `DELETE`는 쓰지 않는다(라인은 일괄 교체로 처리).
- 조회용 참조 값 경로(`GET /lookups/assignable-members`·`/lookups/code-sets/{code}/values`·`/lookups/units-of-measure`·`/lookups/tax-rates`)는 인증만 필요하다(권한 없음, 모든 역할이 읽는다). 같은 기업 값만 나가며 구성원 항목은 사용자 id·표시 이름·역할뿐이다(v1.0.10, V1-BE-b). 파이프라인 단계 조회 `GET /pipeline-stages`(기본 파이프라인 단계, 정렬 순·비활성 포함 — Kanban 열과 단계 이동·재개 대상 `stageId`)도 같이 인증만 필요하다(v1.0.14, V3-BE).

### 3.1 `availableActions` (Frontend §3)

모든 단건 응답(행위가 있는 리소스)에 현재 사용자가 지금 할 수 있는 행위 목록을 넣는다. 표시용이고, 최종 판단은 행위 호출 시 서버가 다시 한다.

```json
"availableActions": [
  { "action": "send",     "enabled": false, "reasonCode": "STAGE_NOT_ALLOWED" },
  { "action": "withdraw", "enabled": true },
  { "action": "revise",   "enabled": true }
]
```

- 같은 domain 전이표·권한·규칙 함수에서 만든다(규칙이 서버 한 곳에만 있음). `reasonCode`는 §6의 **등록된 구체 오류 코드** 중 사용자가 할 일을 알려 주는 것(409·422 계열 포함, 예: `STAGE_NOT_ALLOWED`·`VALID_UNTIL_PASSED`·`INACTIVE_PRODUCT`·`QUOTATION_INCOMPLETE`)이다. 범용 `VALIDATION_ERROR`·`BAD_REQUEST`는 사유로 쓰지 않는다(v1.0.13, 문구 v1.0.14).
- 권한이 아예 없는 행위는 목록에서 뺀다(존재 노출 최소화). 권한은 있는데 상태·규칙 때문에 안 되는 행위는 `enabled: false` + 사유.
- 목록 항목에는 넣지 않는다. 기회 목록의 Kanban 이동처럼 단순한 경우는 권한 + 단계 `category`로 화면이 판단한다.
- 기회 단건에는 고객 수락 기록 바로가기를 위한 `acceptLatestQuotation` 항목을 넣는다: 최신·유효한 SENT 버전이 있고 수락 권한이 있을 때만 `enabled: true`, 대상 버전 참조 포함(DE 규칙 1).
- (v1.0.14, V4-BE) 관련 레코드 바로가기 행위: 고객·Lead·영업기회 단건에는 `log-activity`(활동 기록)·`add-task`(Task 추가), 담당자(Contact) 단건에는 `log-activity`만 넣는다(Task는 담당자에 직접 연결하지 않는다). 권한(`activity.create`·`task.create`)이 없으면 항목을 뺀다. 판정은 실제 생성(`POST /activities`·`POST /tasks`)의 연결 검사와 같은 순서·같은 규칙 함수다.
  - `ACCOUNT_ARCHIVED`: 고객이 보관됨(고객 단건, 담당자의 소속 고객, 영업기회의 고객) — 두 행위 모두 비활성.
  - `CONTACT_NOT_IN_ACCOUNT`: 담당자 단건에서 담당자가 활성이 아님 — `log-activity` 비활성.
  - `TASK_TARGET_CLOSED`: Lead(전환 완료·부적격)·영업기회(성공·실패)가 종결됨 — `add-task`만 비활성. 활동은 사후 기록을 허용하므로 `log-activity`는 그대로.
  - 영업기회의 고객이 조회 범위 밖이면 실제 요청이 404이므로 두 행위를 모두 뺀다.

### 3.2 권한 목록과 기본 역할

형식 `<resource>.<action>`(architecture §6.2). 범위: **O** = OWN, **C** = COMPANY, **S** = COMPANY 요약(SUMMARY — 다른 담당자 레코드는 요약 필드만, D-11). 빈칸 = 권한 없음. 서버 시드(F-05)와 화면 메뉴(`frontend/src/auth/user.ts`의 `PERM`)는 **이 표를 단일 원천**으로 쓴다. TEAM 범위는 P1.

| 권한 | 대상 행위 | 영업 담당자 | 영업 관리자 | 운영 관리자 | 연동 운영자 |
|---|---|---|---|---|---|
| account.read | 고객 목록·상세·검색·중복 확인 | O + S | C | C | S |
| account.create | 고객 생성 | O | C | C | |
| account.update | 고객 수정(PATCH) | O | C | C | |
| account.archive | 보관 | O | C | C | |
| account.reactivate | 보관 고객 재활성화 | | | C | |
| account.transfer | 소유자 이관 | | C | | |
| contact.read | 담당자 조회 | O + S | C | C | S |
| contact.create / contact.update | 담당자 생성·수정 | O | C | C | |
| contact.transfer | 담당자 소유자 이관 | | C | | |
| contact.deactivate | 담당자 비활성화(사유 필수, 활성 고객 아래) | O | C | | |
| contact.reactivate | 담당자 재활성(사유 필수) | | C | | |
| lead.read / lead.create / lead.update | Lead 조회·생성·수정 | O | C | | |
| lead.transition | start-contact·qualify·disqualify | O | C | | |
| lead.reopen | 부적격 재개 | | C | | |
| lead.convert | 전환 | O | C | | |
| lead.transfer | Lead 이관 | | C | | |
| opportunity.read / opportunity.create / opportunity.update | 기회 조회·생성·수정 | O | C | | |
| opportunity.change_stage | 진행 단계 이동 | O | C | | |
| opportunity.lose | Lost 처리(철회 동반 포함) | O | C | | |
| opportunity.reopen | Lost 재개 | | C | | |
| opportunity.transfer | 기회 이관 | | C | | |
| activity.read / activity.create / activity.update | 활동 | O | C | | |
| task.read / task.create / task.update | Task 조회·생성·제목/설명 수정 | O | C | | |
| task.complete / task.cancel | 완료·취소 | O | C | | |
| task.change_due | 기한 변경(본인 담당 열린 Task) | O | C | | |
| task.reassign | 재배정 | | C | | |
| quotation.read | 견적 조회 | O | C | | |
| quotation.create | 계보·개정 생성, DRAFT 라인 저장, revise | O | C | | |
| quotation.submit / quotation.withdraw | 승인 요청·철회 | O | C | | |
| quotation.approve | 승인·반려(자기 제출본 제외, 규칙) | | C | | |
| quotation.send | 발송 기록 | O | C | | |
| quotation.accept | 고객 수락·거절 기록 | O | C | | |
| quotation.evidence.read | 수락 증빙 참조 조회 | O | C | | |
| catalog.read | 상품 조회 | C | C | C | C |
| catalog.manage | 상품 생성·수정·활성/비활성 | | | C | |
| report.read | 대시보드 | O | C | | |
| integration.read | 연동 요청 조회 | | | | C |
| integration.retry | 연동 재시도 | | | | C |
| integration.mapping.manage | 매핑 등록·정정 | | | | C |
| audit.read | 감사 조회(민감 증빙 본문 제외) | | | C | |
| admin.user.manage | 사용자·membership | | | C | |
| admin.role.manage | 역할 배정(MVP 역할 고정 세트) | | | C | |
| admin.company.manage | 기업 설정 | | | C | |
| admin.code.manage | 공통 코드 | | | C | |
| admin.pipeline.manage | 단계 표시명·순서 | | | C | |

- 영업 담당자 "O + S": 자기 소유는 전체, 같은 기업의 다른 활성 고객·담당자는 요약(코드·표시명·활성 / 이름·업무 이메일·업무 전화)으로 찾기·연결만.
- 연동 운영자 account/contact S: 매핑 정정 때 고객 식별용. 상품 조회(`catalog.read`)는 모든 역할 — 연동 운영자는 매핑 정정 시 CRM 품목 코드·단위 확인에 쓴다. 화면 메뉴도 이 권한을 따른다(상품 메뉴를 연동 운영자에게 읽기 전용으로 표시, ui-sitemap §2.3).
- 운영 관리자는 영업 레코드(Lead·기회·견적·활동·Task·대시보드) 권한이 없다 — 필요하면 영업 역할을 함께 배정(DE 인수 기준 G).
- 홈(`/`)은 `task.read` 기준. 이 권한이 없는 역할은 첫 허용 메뉴로 이동(FE-03a 구현과 같음).
- 견적 자기 승인 금지·보관 차단 등은 권한이 아니라 업무 규칙(409).
- 권한 없음 403, 범위 밖 404(§6).
- (v1.0.8, F-05) 표의 범위는 `role_permission(scope, access_level)`로 저장한다: **O** = `OWN`·`FULL`, **C** = `COMPANY`·`FULL`, **S** = `COMPANY`·`SUMMARY`(dm §3.1). scope는 `OWN`·`COMPANY`만(TEAM은 P1에서 추가). `/auth/me` 권한 항목에 `accessLevel`이 나간다(§9).

### 3.3 시스템 관리·감사 조회 (v1.0.16, V9-BE)

모두 운영 관리자 전용(§3.2 `admin.*`·`audit.read`). 변경은 `If-Match` 필수(428/412)·`Idempotency-Key` 선택(§8)·감사 기록. 단건 응답에 `availableActions`(목록 항목에는 없음).

| 리소스 | 경로 | 권한 | 비고 |
|---|---|---|---|
| 역할 선택지 | `GET /admin/roles` | `admin.user.manage` | MVP 고정 4종 `{ items: [{ code, name }] }` — 사용자 생성·역할 배정 폼의 조회(lookup) 경로 |
| 사용자 | `GET /admin/users`(`q`·`status`·`role`·`sort`=`displayName`\|`email`\|`createdAt`(키 하나, 허용 밖은 400 `INVALID_SORT` — v1.0.20)·`page`·`pageSize`) · `GET /admin/users/{id}` | `admin.user.manage` | `id` = 사용자 id, `version` = membership 버전. 응답에 비밀번호·해시 없음 |
| 사용자 생성 | `POST /admin/users` `{ email, displayName, password, roles[] }` → 201 | `admin.user.manage` | 초기 비밀번호는 최소 12자(응답·감사·로그에 남지 않음). 이미 있는 이메일은 409 `EMAIL_ALREADY_REGISTERED` |
| 사용자 수정 | `PATCH /admin/users/{id}` `{ displayName? }` | `admin.user.manage` | 상태·역할은 PATCH로 바꾸지 않는다 |
| 역할 배정 | `PUT /admin/users/{id}/roles` `{ roles[] }`(전체 교체) | `admin.role.manage` | `iam.assign_roles`. 바뀌면 그 사용자의 세션을 모두 무효화. 마지막 활성 ADMIN의 ADMIN 제거 409 `LAST_ADMIN_REQUIRED`, 자기 자신 409 `SELF_CHANGE_FORBIDDEN` |
| 비활성·재활성 | `POST /admin/users/{id}/actions/deactivate`·`reactivate` | `admin.user.manage` | 비활성화는 세션 즉시 폐기. 자기 자신 409 `SELF_CHANGE_FORBIDDEN`, 마지막 활성 관리자 409 `LAST_ADMIN_REQUIRED`, 이미 그 상태면 409 `INVALID_STATE_TRANSITION` |
| 기업 설정 | `GET·PATCH /admin/company` `{ name?, baseCurrency?, timezone? }` | `admin.company.manage` | 기준 통화는 견적·영업기회가 있으면 409 `BASE_CURRENCY_LOCKED`. 시간대·통화 검증 실패는 422(필드별 `INVALID_CHOICE`) — 로캘·`settings`는 읽기 전용 |
| 코드 그룹 | `GET /admin/code-sets` | `admin.code.manage` | `{ items: [{ id, code, name, isSystem, valueCount }] }` |
| 코드값 | `GET /admin/code-sets/{setId}/values` · `GET …/values/{id}` · `POST …/values` · `PATCH …/values/{id}` `{ code?, label?, requiresNote?, sortOrder? }` · `POST …/values/{id}/actions/activate`\|`deactivate` · `DELETE …/values/{id}` → 204 | `admin.code.manage` | 시스템 그룹 값의 `code`·`requiresNote` 변경과 삭제는 409 `SYSTEM_CODE_PROTECTED`, 사용 중인 코드 삭제는 409 `CODE_IN_USE`(비활성화만). `availableActions`: `update`·`activate`·`deactivate`·`delete` |
| 감사 조회 | `GET /audit-logs`(cursor: `limit`·`cursor` → `nextCursor`) | `audit.read` | 읽기 전용. 필터 `occurredAt[gte\|lt]`(기간)·`actorUserId`·`entityType`·`entityId`·`action`, 정렬 `-occurredAt`(기본, 동률 `id`). 항목: `id, occurredAt, actor{id,name}, actorType, action, entityType, entityId, changes, reason, requestRef, traceId`. 민감 키(비밀번호·토큰 등)는 기록 시 제외되고, 조회에서도 연락처(`email`·`phone`·`mobile`)·증빙(`acceptance_evidence_ref`)·해시(`acceptance_input_hash`)·민감 키 값은 `***`로 가린다(누구에게나, `quotation.evidence.read`가 있어도 풀지 않는다. 가림 목록은 코드 `audit_logs.MASKED_FIELDS`·`MASKED_NAME_PARTS` 한 곳, 값만 가리고 DB 원문은 그대로) |

`availableActions`(사용자): `update`·`assign-roles`·`deactivate`·`reactivate`, 불가 사유 `reasonCode`는 `LAST_ADMIN_REQUIRED`·`SELF_CHANGE_FORBIDDEN`·`INVALID_STATE_TRANSITION`.

## 4. 목록: 페이지네이션·필터·정렬·검색

- 업무 그리드: offset `?page=1&pageSize=50`(최대 200, **초과하면 400 `PAGE_SIZE_EXCEEDED`** — 잘라내지 않음, 오너 결정), 응답에 `total`.
- 피드형(타임라인·감사 로그·연동 시도): cursor `?limit=50&cursor=<opaque>`, 응답 `nextCursor`.
- **목록 항목에도 `version`을 넣는다**(Frontend §2.1, V-05). 견적 목록 항목은 `effectiveStatus`도 포함.
- 필터: 단순 일치 `?status=OPEN`(같은 키 반복 = IN), 연산자 `field[op]=value`(`eq, ne, gt, gte, lt, lte, in, contains, isNull`), 검색어 `?q=`, 범위 `?scope=mine|all`(`team`은 P1). 허용 필드는 리소스별 화이트리스트, 아니면 400.
  - (v1.0.8, FE-03b) **일치(eq)의 정식 형태는 `field=값`(반복 = IN)**이다. `field[eq]=값`도 받지만 **OpenAPI에는 광고하지 않는다**(`ListSpec` 자동 생성 파라미터에서 제외). 프론트는 정식 형태만 만든다.
- 정렬: `?sort=-expectedAmount,name`. 동률이면 `id ASC`를 마지막 키로 붙인다 `[DE 인수 기준 A]`. 타임라인 기본은 `occurredAt DESC, id ASC`, 예정 작업은 `dueAt ASC, id ASC`.
- Task 목록: 서버가 계산한 `isOverdue`, `dueBucket`(`OVERDUE|TODAY|THIS_WEEK|LATER`)을 넣고 `?dueBucket=` 필터를 제공한다(Frontend §4-2). 화면은 기업 시간대 경계를 직접 계산하지 않는다.
- Kanban: 단계별로 목록 API를 따로 부르는 방식(`?stageId=`)으로 충분하다(MVP 진행 단계 3개). Frontend §2.5-2 질문에 대한 답.
- 통합 검색 API는 두지 않는다(리소스별 `q` 병렬 호출).
- **관련 패널용 표준 필터** (v1.0.9, P3-0a): 레코드 상세의 탭·관련 패널은 아래 필터로 해당 리소스 목록 API를 부른다. 각 리소스의 `ListSpec` 화이트리스트에 반드시 포함한다(정식 형태 `field=값`, 위 eq 규칙). 조회자 범위·접근 수준은 일반 목록과 같다(§3.2, §5). 패널 건수(`relatedCounts`, §5)는 같은 조건 목록의 `total`과 같아야 한다.

| 목록 | 관련 패널 필터 | 쓰는 화면 |
|---|---|---|
| `GET /contacts` | `accountId` | 고객 상세 담당자 탭 |
| `GET /opportunities` | `accountId`, `status`(`OPEN` 등) | 고객 상세 기회 탭(열린 기회) |
| `GET /tasks` | `accountId` \| `opportunityId` \| `leadId`, `status`(`OPEN` 등) | 고객·기회·Lead 상세 Task 탭(열린 Task) |
| `GET /activities` | `accountId` \| `opportunityId` \| `leadId` \| `contactId` | 고객·기회·Lead·담당자 상세 타임라인 |
| `GET /quotations` | `accountId` \| `opportunityId` | 고객·기회 상세 견적 탭 |

- **브레드크럼 이전/다음(`‹ n / m ›`)** (v1.0.9, P3-0a): 전용 API를 두지 않는다. 프론트가 직전 목록 상태(검색 파라미터·현재 페이지의 항목 순서와 `total`)로 계산하고, 페이지 경계에서는 같은 조건으로 다음(이전) 페이지를 조회한다.

## 5. 데이터 표현

- **Decimal은 문자열**, 자릿수는 data-model §1.4 고정 규칙: 금액은 통화 자릿수(KRW `"1126"`, USD `"0.12"`), 수량·단가는 소수 4자리(`"1.2500"`), 율은 소수 2자리(`"10.00"`). 응답은 항상 이 표기로 낸다. 요청은 자릿수 이하의 값을 받고(예: `"1.25"`), 초과하면 422.
- 금액에는 통화 코드 동반.
- 시각: ISO 8601 UTC. 업무 날짜: `YYYY-MM-DD`(기업 시간대로 해석).
- 응답은 모든 필드 포함(없으면 `null`). PATCH는 보낸 필드만 바꾸고 `null`은 값 지우기.
- 참조 요약: `account: { id, name, accountNumber }`.
- **응답 형태는 접근 수준에 따라 다르다** (D-11 A-1안, 오너 확정): 같은 기업의 다른 담당자 고객·연락처는 요약 형태(`AccountSummary`: 고객 코드·표시명·활성 / `ContactSummary`: 이름·업무 이메일·업무 전화)로만 나간다. 목록·상세·검색·참조 요약 모두 같은 규칙. 응답에 `accessLevel: "FULL" | "SUMMARY"`.
- 견적·기회 응답에 **연동 요청 요약** `integration: { status, actionCode, externalOrderRef, isMock }`(Frontend §4-1).
- 보관 차단(409 `ACCOUNT_HAS_OPEN_WORK`) 응답의 `related[]`에 정리할 거래 목록(권한 범위 안)을 넣는다.
- **관련 레코드 패널은 해당 리소스 단건 API를 호출한다** (v1.0.9, P3-0a): 다른 리소스의 정보를 상세 응답에 펼쳐 넣는 전용 API를 만들지 않는다. 예: 기회 상세의 고객사 정보(분류·소유자·대표 전화)는 화면이 `GET /accounts/{id}`를 따로 부르고, `accessLevel`이 `SUMMARY`면 요약 필드만 표시한다(위 접근 수준 규칙). 상세 응답 안의 참조는 참조 요약(`{ id, name, … }`)까지만.
- **`relatedCounts` — 탭 건수** (v1.0.9, P3-0a): 레코드 단건 응답(Account·Contact·Lead·Opportunity)에 넣는다. **목록 항목에는 넣지 않는다.**

| 리소스 | `relatedCounts` 키 |
|---|---|
| Account | `contacts`, `openOpportunities`, `quotations`, `activities`, `openTasks` |
| Opportunity | `activities`, `openTasks`, `quotations` |
| Lead | `activities`, `openTasks` |
| Contact | `activities` (`openTasks`는 보류 — 아래) |

  - **조회자 데이터 범위를 적용한 건수**다. 범위 밖 레코드는 세지 않는다(존재 노출 방지, §6 404 원칙과 같은 취지). 각 값은 §4 관련 패널용 표준 필터로 같은 조회자가 목록을 불렀을 때의 `total`과 같다(예: Account `openOpportunities` = `/opportunities?accountId={id}&status=OPEN`의 `total`).
  - 조회자에게 해당 리소스 읽기 권한이 없으면 그 키는 `null`(0이 아님 — 0은 "권한 안에서 없음"). 예: 운영 관리자가 보는 Account의 `openOpportunities`·`quotations`·`activities`·`openTasks`.
  - 응답이 요약 형태(`accessLevel: "SUMMARY"`)면 `relatedCounts`는 `null`이다 — 요약 필드 목록(D-11) 밖이다.
  - 조회 시점에 계산하며 부모 행에 저장하지 않는다(파생 값 갱신 금지 — transaction-and-consistency-rules T-1).
  - Contact `openTasks`: `task`에 Contact 연결 컬럼이 없어(dm §3.2) 정의할 수 없다. Contact 연결 Task가 필요하면 데이터 모델 변경과 함께 추가한다.
- **고객 주요 담당자 `primaryContact`** (v1.0.9, P3-0a): Account 응답(FULL)에 `primaryContact: { id, name } | null`. 같은 고객 소속 Contact만 지정할 수 있다(dm §3.2). 변경은 `PATCH /accounts/{id}`의 `primaryContactId`(권한 `account.update`) — 다른 고객의 담당자면 409 `CONTACT_NOT_IN_ACCOUNT`. 요약 형태(SUMMARY)에는 넣지 않는다(`null`).
- **견적 요약 금액** (v1.0.9, P3-0a): 견적(계보) 단건·목록 항목에 최신 개정의 `latestSubtotal`·`latestGrandTotal`(Decimal 문자열, 위 자릿수 규칙)과 `currency`를 넣는다. 원천은 `quotation.latest_subtotal`·`latest_grand_total`(dm §3.3 목록용 파생 값).

## 6. 오류 형식 — RFC 9457 Problem Details

F-01에서 확인됨 [사실]: RFC 9457(RFC 7807 대체)의 표준 멤버는 `type`·`status`·`title`·`detail`·`instance`(§3.1), 확장 멤버 허용(§3.2), 미디어 타입 `application/problem+json`, `type` 기본값 `about:blank`(§4.2.1). 이 API는 `instance`를 쓰지 않고(선택 멤버), `code`·`traceId`·`errors`·`nextAction`·`related`는 확장 멤버다(근거: tech-facts-verification.md §3.13 (8362723)).

```json
{
  "type": "https://chz-crm.invalid/problems/validation-error",
  "title": "Validation failed",
  "status": 422,
  "code": "VALIDATION_ERROR",
  "detail": "2개 항목을 확인해 주세요.",
  "traceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "errors": [
    { "field": "lines[0].quantity", "code": "DECIMAL_SCALE_EXCEEDED", "message": "소수점 이하 4자리까지 입력할 수 있습니다." },
    { "field": "expectedCloseDate", "code": "REQUIRED", "message": "필수 항목입니다." }
  ],
  "nextAction": "FIX_FIELDS",
  "related": []
}
```

- **오류 본문은 `type`·`title`·`status`·`code`·`detail`·`traceId`·`errors`·`nextAction`·`related`를 항상 포함한다**(v1.0.2, F-01 구현 be72aac). 해당 없는 `nextAction`·`detail`은 `null`, `errors`·`related`는 빈 배열. 화면은 필드 존재 여부로 분기하지 않는다.
- `traceId`는 화면에 "요청 참조"로 보여도 되는 값이다(요청 추적용 난수, 내부 정보 없음 — Frontend §2.2-3 답) `[DE G4]`. 형식은 **32자리 16진 난수**다(v1.0.2. v1.0 예시의 16자리는 예시였다). 같은 값이 응답 헤더 `X-Trace-Id`와 구조화 로그의 `traceId`에 들어간다. **요청의 `X-Trace-Id`는 받지 않고 서버가 요청마다 항상 새로 만든다**(클라이언트가 로그의 추적 ID를 위조하지 못하게). 분산 추적 헤더(W3C `traceparent`) 수용은 관측성 확장 때 결정한다.
- `related`: `[{ "type": "quotation", "id": "uuid", "label": "Q-2026-000123 v2" }]` 고정 형식(Frontend §2.2-1). 권한 범위 밖 리소스는 넣지 않는다.
- 없는 레코드와 다른 기업·범위 밖 레코드는 **같은 404 본문**을 쓴다 `[DE 인수 기준 G]`.
- (v1.0.14, V2-BE) 422 `errors[].field` 경로는 요청 본문의 필드 이름과 배열 첨자만 쓴다(`lines[0].quantity`). 판별 유니온의 태그(검증기가 내부적으로 붙이는 대문자 분기 이름)는 경로에 넣지 않는다.
- (v1.0.8, FE-03b) `traceId`는 OpenAPI에서 **필수 문자열**이다(`null` 없음). `code`·`nextAction`은 OpenAPI 열거값으로 노출한다(§1).
- **`nextAction` 공통 값** (v1.0.8, FE-03b 검수 판단): §6.2 표의 409 값 외에 아래를 쓴다.

| nextAction | 쓰는 응답 | 화면 동작 |
|---|---|---|
| `LOGIN` | 401 `UNAUTHENTICATED`·`SESSION_EXPIRED` | 재로그인 안내 |
| `RELOAD` | 412 `VERSION_CONFLICT`, **428 `PRECONDITION_REQUIRED`**, §6.2의 `RELOAD` 항목 | 최신 데이터를 다시 불러온다 |
| `RETRY_LATER` | **429 `ACCOUNT_LOCKED`·`RATE_LIMITED`**(v1.0.9, P3-0a), §6.2의 `RETRY_LATER` 항목 | `Retry-After`가 있으면 그 시간 뒤 다시 시도하도록 안내 |
| `HTTP_ERROR` | **표에 없는 상태의 대체 코드** — 프록시·게이트웨이가 만든 비 Problem 응답 등 서버가 `nextAction`을 정하지 않은 경우의 클라이언트 쪽 대체 값. 정상 경로의 API 응답에서는 나오지 않는다 | 일반 오류 안내 + `traceId`(있으면) |

### 6.1 상태 코드

| HTTP | code (예) | 상황 |
|---|---|---|
| 400 | `BAD_REQUEST`, `INVALID_FILTER`, `INVALID_SORT`, `PAGE_SIZE_EXCEEDED`, `IDEMPOTENCY_KEY_REQUIRED` | 형식 오류(**본문이 JSON으로 해석되지 않음** = `BAD_REQUEST` + `errors[].code` `MALFORMED_JSON`, 헤더 형식 오류), 허용되지 않은 필터·정렬, 페이지 크기 초과, 필수 멱등 키 누락 (v1.0.6, §6.3) |
| 401 | `UNAUTHENTICATED`, `SESSION_EXPIRED` | 세션 없음/만료 → 재로그인 안내 |
| 403 | `FORBIDDEN`, `CSRF_FAILED` | 행위 권한 없음 |
| 404 | `NOT_FOUND` | 없음 또는 범위 밖 |
| 405 | `METHOD_NOT_ALLOWED` | 경로는 있으나 메서드가 없음 (v1.0.2, F-01 구현) |
| 406 | `NOT_ACCEPTABLE` | `Accept`로 낼 수 있는 표현이 없음 (v1.0.2) |
| 409 | §6.2 | 다른 업무 행위가 먼저 필요 |
| 412 | `VERSION_CONFLICT` | `If-Match` 불일치. `currentVersion` 포함 → 최신 데이터 새로고침 |
| 413 | `PAYLOAD_TOO_LARGE` | 요청 본문 크기 초과 (v1.0.2) |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 지원하지 않는 `Content-Type` (v1.0.2) |
| 422 | `VALIDATION_ERROR` + `errors[].code`, `IDEMPOTENCY_KEY_REUSED` | 입력을 고치면 해결 — **필드 검증**(JSON으로는 해석된 본문의 값 오류). 깨진 JSON은 400 |
| 428 | `PRECONDITION_REQUIRED` | `If-Match` 없음 |
| 429 | `ACCOUNT_LOCKED`, `RATE_LIMITED` | 로그인 시도 제한, 둘 다 `Retry-After` 포함, `nextAction` `RETRY_LATER`(v1.0.9, P3-0a — PM 결정, Architect 동의). **`ACCOUNT_LOCKED`** = 계정 잠금(24시간 창 안 연속 20회 실패 → 1분 잠금). 없는 계정도 같은 기준으로 잠기고 **같은 `ACCOUNT_LOCKED` 본문**(계정 존재 비노출, F-04 결정). **`RATE_LIMITED`** = IP 과다 시도(IP당 분당 20회 초과). (v1.0.8까지는 둘 다 `RATE_LIMITED`, §9) |
| 500 | `INTERNAL_ERROR` | 상세 노출 금지, `traceId`만. (v1.0.14, V6-BE) 견적 제출 시 저장 금액과 서버 재계산 금액이 다르면 사용자가 고칠 수 없는 내부 불일치로 500 + 전체 롤백 — `traceId`와 내부 사유를 ERROR 로그에 남기고 운영 경보 대상이다(응답에는 내부 정보 없음, `availableActions` 사유도 아님) |
| 503 | `SERVICE_UNAVAILABLE` | 헬스 검사에서 DB 연결 불가 등 일시적 서비스 불가 (v1.0.2) |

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
| `QUOTATION_INCOMPLETE` | **`availableActions` 사유 전용**(v1.0.13): DRAFT 견적을 제출할 수 없음 — 라인 0건·필수 항목 누락·한도 초과. 실제 제출 요청은 422 `VALIDATION_ERROR` + `errors[]`(`lines` → `REQUIRED` 등)로 거부한다 | `FIX_FIELDS` |
| `IDEMPOTENCY_IN_PROGRESS` | 같은 키의 앞 요청이 아직 처리 중(대기 상한 초과) | `RETRY_LATER` |
| `NOT_LATEST_REVISION` | 구버전 조작 | `OPEN_LATEST` |
| `SELF_DECISION_FORBIDDEN` | 제출자 본인 승인·반려 | — |
| `STAGE_NOT_ALLOWED` | 발송 불가 단계의 기회 | `CHANGE_STAGE` |
| `LEAD_STEP_SKIPPED` | Lead NEW → QUALIFIED 직접 이동 | `START_CONTACT` |
| `TASK_CLOSED` | 완료·취소된 Task 조작 | `CREATE_FOLLOW_UP` |
| `TASK_TARGET_CLOSED` | 종결된 Lead(전환 완료·부적격)·영업기회(성공·실패)에 **새 Task**를 연결하려 함(연결 대상 중 하나라도 종결이면 거부). 활동은 해당 없음(사후 기록 허용). 이미 있던 Task의 완료·취소·기한 변경·재배정은 막지 않는다. 전환된 Lead면 `related`에 연결된 진행 중 영업기회(조회 범위 안) | `CHOOSE_OPEN_TARGET` |
| `INACTIVE_ASSIGNEE` | 비활성 사용자 배정. (v1.0.8, F-05) **다른 기업 사용자·없는 사용자를 소유자·담당자로 지정해도 같은 코드** — 존재를 드러내지 않는다 | `CHOOSE_ASSIGNEE` |
| `INTEGRATION_NOT_RETRYABLE` | SUCCEEDED·PROCESSING(·PENDING) 요청 재시도, PROCESSING·SUCCEEDED 요청 매핑 정정(v1.0.18) | `RELOAD` |
| `LAST_ADMIN_REQUIRED` | 마지막 활성 운영 관리자(ADMIN)의 비활성화·ADMIN 역할 제거(v1.0.16, V9-BE). `availableActions` 사유로도 쓴다 | — |
| `SELF_CHANGE_FORBIDDEN` | 자기 자신의 비활성화·역할 변경(v1.0.16, V9-BE). `availableActions` 사유로도 쓴다 | — |
| `SYSTEM_CODE_PROTECTED` | 시스템 코드값 삭제, 시스템 코드값의 `code`·`requiresNote` 변경(v1.0.16, V9-BE) | — |
| `CODE_IN_USE` | 사용 중인 코드값 삭제(비활성화만 가능, v1.0.16, V9-BE) | — |
| `BASE_CURRENCY_LOCKED` | 금액 데이터(영업기회·견적)가 있어 기준 통화 변경 불가(v1.0.16, V9-BE) | — |
| `EMAIL_ALREADY_REGISTERED` | 사용자 생성 시 이미 등록된 이메일(v1.0.16, V9-BE) | — |

**422 업무 세부 코드(예)**: `AMOUNT_LIMIT_EXCEEDED`(라인·문서 금액 한도), `LINE_COUNT_EXCEEDED`(200행 초과), `QUANTITY_LIMIT_EXCEEDED`, `PRICE_LIMIT_EXCEEDED`, `INACTIVE_PRODUCT`, `VALID_UNTIL_PASSED`(유효일이 지난 DRAFT 제출), `TAX_RATE_READ_ONLY`, `REASON_REQUIRED`, `NOTE_REQUIRED`(`requires_note` 코드), `REGISTRATION_NO_INVALID_CHAR`, `ACCEPTED_AT_OUT_OF_RANGE`, `EVIDENCE_REF_REQUIRED`, `EXTERNAL_ID_ALREADY_LINKED`(연동 매핑 정정: ERP ID가 같은 대상 ERP의 다른 고객·품목에 이미 연결됨, v1.0.19). 공통 입력 검증 코드(`REQUIRED`, `DECIMAL_SCALE_EXCEEDED` 등)는 §6.3 표 하나로 관리한다(v1.0.6).

**422 `errors[].code` 임시 규칙 (v1.0.2, F-01 구현 be72aac)**: F-01에서는 요청 검증 오류를 누락 = `REQUIRED`, 그 밖은 Pydantic 오류 유형 이름을 대문자로 바꾼 값(예: `missing` → `REQUIRED`, `decimal_max_places` → `DECIMAL_MAX_PLACES`)으로 냈다. → **v1.0.6: F-07 (733627d)에서 매핑을 완료해 이 임시 규칙은 폐기한다.** 코드 체계는 §6.3.

### 6.3 공통 검증 코드 (v1.0.6, F-07 (733627d))

F-07 공통 모듈(`shared/error_codes.py`·`decimals.py`·`listing.py`·`concurrency.py`·`idempotency.py`·`errors.py`)이 실제로 내는 코드다. **Pydantic 내부 오류 유형 이름(`missing`, `decimal_max_places` 등)은 계약이 아니며 응답에 나가지 않는다.** Pydantic 기본 유형은 명시 매핑 → 접미사 규칙(`*_type` → `INVALID_TYPE`, `*_parsing` → `INVALID_FORMAT`) → `INVALID_VALUE` 순으로 바꾸고, 업무 검증이 대문자 코드로 직접 올린 오류는 등록된 코드(`FIELD_CODES`)일 때만 그대로 나간다(미등록은 `INVALID_VALUE`). 새 코드는 코드의 등록 목록과 이 표(업무 코드는 §6.2)에 함께 추가한다. `calculate`의 200 `errors[]`도 같은 코드를 쓴다(§3).

**응답 `code` (최상위)**

| code | HTTP | 의미 |
|---|---|---|
| `BAD_REQUEST` | 400 | 형식 오류: 본문이 JSON으로 해석되지 않음(`errors[]`에 `MALFORMED_JSON`), `If-Match` 형식 오류·`*`·여러 태그(§7), `Idempotency-Key` 형식 오류(공백 없는 ASCII 1~200자 아님)·키를 받지 않는 요청에 키를 보냄, 그 밖의 목록 파라미터 오류(페이지·커서·중복 파라미터) |
| `INVALID_FILTER` | 400 | 화이트리스트 밖 필터 필드·연산자, `cf.*`(P2), 필터 값 해석 실패, 선언 밖 쿼리 파라미터 |
| `INVALID_SORT` | 400 | 화이트리스트 밖 정렬 필드, `id`가 마지막 정렬 기준이 아님 |
| `PAGE_SIZE_EXCEEDED` | 400 | `pageSize`·`limit`가 상한 200 초과(잘라내지 않음). 목록 오류가 섞이면 이 코드가 우선(그다음 `INVALID_FILTER` → `INVALID_SORT` → `BAD_REQUEST`) |
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | 키 필수 엔드포인트(Lead `convert`·견적 `accept`·연동 `retry`)에서 `Idempotency-Key` 누락 (§8) |
| `VALIDATION_ERROR` | 422 | 필드 검증 실패. 상세는 `errors[]` |
| `IDEMPOTENCY_KEY_REUSED` | 422 | 같은 키로 다른 요청 (§8) |

409 `IDEMPOTENCY_IN_PROGRESS`는 §6.2, 412 `VERSION_CONFLICT`·428 `PRECONDITION_REQUIRED`는 §6.1·§7.

**`errors[].code` (필드 단위)**

| code | HTTP | 의미 |
|---|---|---|
| `REQUIRED` | 422 | 필수 항목 누락. **사유 필드(`reason`·`duplicateOverrideReason`)의 누락·빈값·공백뿐은 `REQUIRED`가 아니라 `REASON_REQUIRED`로 통일한다**(v1.0.11). 메모 필수(`requires_note` 코드)는 `NOTE_REQUIRED` |
| `UNKNOWN_FIELD` | 422 | 선언되지 않은 필드(요청 모델은 선언 밖 필드를 거부) |
| `INVALID_TYPE` | 422 | 형이 다름(문자열 자리에 객체 등) |
| `INVALID_FORMAT` | 422 | 형식 해석 실패(날짜·UUID·정수 문자열·통화 코드 형식 등) |
| `INVALID_CHOICE` | 422 | 허용 값(열거·리터럴) 밖 |
| `TOO_SHORT` | 422 | 문자열·목록 최소 길이 미만 |
| `TOO_LONG` | 422 | 문자열·목록 최대 길이 초과 |
| `OUT_OF_RANGE` | 422 | 수 범위·날짜 과거/미래 조건 위반 |
| `INVALID_VALUE` | 422 | 그 밖의 값 오류(매핑되지 않은 유형의 기본값) |
| `DECIMAL_STRING_REQUIRED` | 422 | Decimal을 JSON number로 보냄 — 문자열만 받는다(§5) |
| `INVALID_DECIMAL` | 422 | 숫자 문자열 형식 아님(지수 표기·부호·앞자리 0 등) |
| `DECIMAL_SCALE_EXCEEDED` | 422 | 소수 자릿수 초과(data-model §1.4) |
| `DECIMAL_PRECISION_EXCEEDED` | 422 | 정수부 자릿수가 DB 정밀도 초과(`numeric(19,4)` → 15자리 등) |
| `CURRENCY_NOT_SUPPORTED` | 422 | 자릿수를 알 수 없는 통화 |
| `MALFORMED_JSON` | 400 | 본문이 JSON으로 해석되지 않음(최상위 `BAD_REQUEST`, `field`는 빈 문자열) |
| `FILTER_NOT_ALLOWED` | 400 | 화이트리스트 밖 필터 필드·연산자, `cf.*`, 선언 밖 파라미터(최상위 `INVALID_FILTER`) |
| `INVALID_FILTER_VALUE` | 400 | 필터 값 해석 실패(최상위 `INVALID_FILTER`) |
| `DUPLICATE_PARAMETER` | 400 | 한 번만 올 수 있는 키가 반복됨 |
| `SORT_NOT_ALLOWED` | 400 | 정렬할 수 없는 필드·`id` 위치 위반(최상위 `INVALID_SORT`) |
| `PAGE_SIZE_EXCEEDED` | 400 | 페이지 크기 상한 초과(최상위 코드도 같음) |
| `INVALID_PAGINATION` | 400 | `page`·`pageSize`·`limit`이 1 이상의 정수가 아님 |
| `INVALID_CURSOR` | 400 | 커서 해석 실패·정렬 불일치 |

## 7. 동시성 (ADR-009)

- 단건 응답 헤더 **`ETag: "<version>"`(강한 ETag)**, 본문 `version` (V-05, Frontend 요청).
- `PATCH`·행위는 `If-Match: "<version>"` 필수 → 없으면 428, 불일치 412. 압축 프록시가 `W/`를 붙여 돌려보내는 경우를 대비해 서버는 `"3"`와 `W/"3"`를 모두 받아 정수 버전만 비교한다.
- **`W/` 수용은 RFC 9110 §13.1.1 이탈이다(v1.0.2, D-3 결정).** [사실] RFC 9110 §13.1.1은 `If-Match`에 강한 비교를 요구하고, 강한 비교에서 `W/"3"`은 어떤 태그와도 일치하지 않는다(§8.8.3.2)(근거: tech-facts-verification.md §1 D-3·§3.8 (8362723)). 그래도 수용을 유지하는 이유: 이 ETag는 바이트 표현 검증자가 아니라 리소스 `version` 값을 실은 **낙관적 잠금 토큰**이고, 서버는 태그 문자열이 아니라 정수 버전만 비교한다. 압축 프록시가 `W/`를 붙여도 동시성 판단은 바뀌지 않는다.
  - 발급은 계속 강한 형태 `ETag: "<version>"`로 한다.
  - `If-Match` 처리: `"3"`·`W/"3"` 모두 버전 3으로 비교(일치 → 진행, 불일치 → 412). 그 밖의 형식(따옴표 없음, 숫자 아님, 빈 값), `*`, 여러 태그 목록은 받지 않는다 — **모두 400 `BAD_REQUEST`** (v1.0.6 확정, F-07 (733627d)). `*`는 "어떤 버전이든 일치"라 낙관적 잠금을 우회하므로 받지 않는다. (v1.0.2의 "412/400"을 400으로 정했다.)
  - 412 본문에 `currentVersion`과 현재 `ETag`를 넣는다(설계와 같음, F-07 확인). flush 시점 경합처럼 현재 버전을 알 수 없는 412는 `currentVersion: null`이다.
  - `If-None-Match`(캐시 검증)는 MVP에서 쓰지 않는다.
- 목록 항목의 `version`으로 상세 조회 없이 행위 호출 가능.
- 412 수신 시 화면은 최신 데이터를 다시 불러와 비교 후 재시도(자동 덮어쓰기 금지).
- 견적 라인 변경은 개정 version을 명시적으로 1 올린다.

## 8. 멱등성 (transaction-and-consistency-rules §7)

- `Idempotency-Key`: 모든 생성·행위 POST에서 허용, Lead `convert`·견적 `accept`·연동 `retry`에서 필수. **필수 엔드포인트에서 키가 없으면 400 `IDEMPOTENCY_KEY_REQUIRED`** (v1.0.6 확정, F-07 (733627d)). 키 형식은 공백 없는 ASCII 1~200자, 어기면 400 `BAD_REQUEST`. 키를 받지 않는 요청에 키를 보내도 무시하지 않고 400 `BAD_REQUEST`.
- 재생 응답은 저장된 상태 코드·본문과 **허용 목록 헤더 `ETag`·`Location`만** 복원한다(`idempotency_record.response_headers`, v1.0.6). `Set-Cookie` 등 다른 헤더는 저장하지 않는다.
- **성공한 응답만 키에 묶인다.** 검증 오류(422)·업무 거부(409)·버전 충돌(412)은 트랜잭션이 롤백되면서 멱등 기록도 사라진다. 그래서 입력을 고쳐 같은 키로 다시 보내도 처음 요청처럼 처리된다. 예외: 만료 기록을 커밋하는 409(`QUOTATION_EXPIRED`)도 키에 응답을 묶지 않는다.
- 같은 키 + 같은 본문(성공 후) → 저장된 응답 재생(권한 재검사). 같은 키 + 다른 본문(성공 후) → 422 `IDEMPOTENCY_KEY_REUSED`.
- 화면 규칙(Frontend §2.3 제안에 동의): "보내기" 한 번마다 새 키, 응답을 못 받은 같은 본문만 같은 키로 재전송, 본문이 바뀌면 새 키. 이미 처리된 대상은 업무 멱등이 판정한다(같은 입력 200, 다른 입력 409).
  - (v1.0.8, FE-03b) **게이트웨이 502·503·504**는 요청이 서버에 닿았는지 알 수 없는 경우라 "응답을 못 받음"과 같이 보고 **같은 키로 재전송을 허용**한다.
- (v1.0.8, FE-03b) 키를 받는 엔드포인트와 필수 여부는 OpenAPI에 엔드포인트별로 선언한다(§1, PHASE 3 인수 조건).
- 검사 순서: 인증 → CSRF → 전송 멱등 재생 → 권한 → 데이터 범위 → 업무 멱등 → `If-Match` → 상태·규칙.

## 9. 인증·세션

- 세션 쿠키(HttpOnly, Secure, SameSite=Lax), 상태 변경 요청은 `X-CSRF-Token` 필수.
- `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`.
- `/auth/me` 응답 (Frontend §2.4-3): 사용자, 현재 기업, 권한(행위·범위), **기업 설정 요약 `{ baseCurrency, currencyMinorUnit, timezone, locale }`**, 단계 목록(`stageKey, label, category, allowsQuoteSend, sortOrder`), CSRF 토큰. 메뉴·버튼 노출용이며 최종 판단은 서버.
- 응답 헤더 `X-Trace-Id`(오류 본문 `traceId`와 같은 값, 32자리 16진). 요청 헤더 `X-Trace-Id`는 무시하고 서버가 새로 만든다(§6, v1.0.2).
- `GET /api/v1/health`는 이 절의 세션·CSRF 검사 밖이다(§2).
- **v1.0.8 (F-04·F-05 검수 판단)**:
  - CSRF 토큰은 **세션 토큰에서 단방향으로 유도**한다(dm §3.1). `POST /auth/login`은 세션이 없으므로 **CSRF 검사에서 제외**하고, 대신 **`Origin`(없으면 `Referer`)이 자기 출처인지 확인**한다(권고, F-04 구현 반영).
  - 로그인 실패 제한: **정규화 입력 이메일 기준**(`login_throttle`, dm §3.1)으로 **24시간 창 안 연속 20회 실패 → 1분 잠금**. 없는 계정도 같은 기준으로 잠기고 같은 429 + `Retry-After`, 없는 계정에도 더미 Argon2 검증으로 응답 시간을 맞춘다. **IP당 분당 20회 초과 429는 프로세스 메모리**로 센다(MVP 인스턴스 1개 전제, 재시작 시 초기화, 다중 인스턴스가 되면 공유 저장소로 이전).
  - (v1.0.9, P3-0a — PM 결정, Architect 동의) 두 429의 코드를 나눈다: 계정 잠금 = **`ACCOUNT_LOCKED`**(없는 계정도 같은 코드·본문), IP 과다 = **`RATE_LIMITED`**. 둘 다 `Retry-After`, `nextAction` `RETRY_LATER`(§6.1).
  - **요청마다 사용자·membership 활성을 다시 확인**한다(ADR-012 즉시 폐기 원칙). 비활성이면 세션이 살아 있어도 인증 실패다.
  - `/auth/me` 권한 항목은 행위·범위와 함께 **`accessLevel`(`FULL|SUMMARY`)**을 준다(§3.2, dm §3.1).

## 10. 대시보드

- `GET /reports/pipeline-summary`, `/reports/close-performance`, `/reports/customer-summary`, `/reports/quotation-summary`.
- **집계 API는 해당 목록과 같은 필터 파라미터를 받는다**(범위, 담당자, 예상 수주일, 검색어 등 — Frontend §2.5-1). 서버는 목록과 같은 조회 함수로 집계해 열 머리 숫자와 카드가 어긋나지 않게 한다.
- 응답에 `asOf`, 지표 정의 코드. 정의는 data-model §5.
- (v1.0.15, V8-BE) **구현된 경로와 집계 정의.** 모두 읽기 전용 GET, 권한 `report.read`(영업 담당자 OWN·영업 관리자 COMPANY, 없으면 403), 행 범위는 기회·견적 목록과 같은 스코프 함수(담당자는 자기 소유만). 공통 쿼리 `from`·`to`(`YYYY-MM-DD`, 기업 시간대 날짜, **양끝 포함**, 둘 다 선택; 형식 오류·`from > to`는 422 필드 오류). 금액은 `Money`(통화 + 고정 자릿수 문자열) 목록으로 통화별 묶음이고 통화 간 합산이 없다(기회는 기업 기준 통화 한 묶음). `pipeline-summary`: 진행(OPEN) 기회의 현재 단계별 건수·`expectedAmount` 합, `from`/`to` = 예상 수주일(날짜가 있으면 예상 수주일이 없는 기회는 제외). `close-performance`: 종료일(`closedAt`)이 `[from 00:00, to 다음 날 00:00)`(기업 시간대)인 Won·Lost 건수와 금액(Won = `wonAmount`, Lost = `expectedAmount`), 성공률 = Won/(Won+Lost) 소수 4자리 문자열(분모 0이면 `null`), Lost 사유별 건수. `owner-performance`: 같은 기간의 Won 건수·금액을 종료 시 담당자(`closedOwnerUserId`) 기준으로, 진행 건수는 현재 소유자 기준(기간 무관). `quotation-summary`: 계보별 최신 개정의 유효 상태(`effectiveStatus`, 만료 반영 — 견적 목록과 같은 식·서버 Clock)별 건수, 날짜 필터 없음(현재 스냅샷), 모든 상태를 0 포함해 반환. 미구현: `customer-summary`(고객 현황), 기간 내 수락 수.

## 11. MVP에서 빼는 것

내보내기·일괄 작업(Frontend가 화면에서 제거), 사용자 화면 설정 저장 API, 저장 필터(`POST /search`), 사용자 정의 필드 API(P2), TEAM 범위(P1).

## 12. 쟁점

남은 쟁점 없음. `field[op]=` 필터 파서(V-23)는 Frontend·Backend 수용(OpenAPI는 `ListSpec` 자동 생성, v1.0.6), `calculate` 응답 형식은 §3 조건으로 확정.
