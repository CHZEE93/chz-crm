# CHZ CRM — ERP Integration Contract

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect). v1.0 변경: 재시도 3회(B-3)·판매주문 ERP 소유(D-7)·카탈로그 CRM 소유(D-8) 확정 표기, 매핑 정정·재시도 권한은 기본 역할 중 연동 운영자만 보유로 명시, Worker 단일 인스턴스 DB 잠금 강제(T-4).
- v1.0.14 · 2026-12-09 · 문서 묶음 p3-batch-2 — §5.0(ACTION_REQUIRED 조치 사유 코드별 사용자 문구 표). 근거: Domain Expert V7 (2026-12-09), 새 코드 없음.
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — §2 Outbox 처리 순서(UUIDv7 `id` 순 → `aggregate_version`·`(occurred_at, id)` 순), §3.1 Envelope을 "CloudEvents 1.0을 참고한 자체 형식"으로 낮추고 대응표 추가(D-4), §8 미확인 해소. 근거: tech-facts-verification.md §1 D-4·§3.1·§3.14 (8362723).
- v1.0.5 · 2026-11-30 · F-09 검수 판단 반영 — §2 기록 주체(Integration이 Quotation·Customer의 필수 동기 훅 구현으로 같은 트랜잭션에 기록). 근거: F-09 (05398a6).
- v0.3 주요 변경: 수주 요청 전달 경로를 `integration_request` 하나로(V-16), 상업 스냅샷과 매핑 분리(V-17), PROCESSING 고착 복구(V-18), 자동 재시도 3회(오너 결정 B-3), MVP Worker 단일 인스턴스(V-19), P0 매핑 등록·정정 API(DE Frontend 규칙 7).
- 근거: [사실] master-prompt §6 — CRM 소유(영업기회·활동·영업용 고객 관계·견적/수락), ERP 소유(공식 Sales Order·구매·생산·재고평가·매출·회계), 이벤트 예시 `CustomerCreated`, `CustomerUpdated`, `QuotationAccepted`, `SalesOrderRequested`, 초기 Mock Adapter 또는 영속 연동 요청 기록, 이벤트 ID·중복 방지·재시도·처리 상태·오류 추적, ERP DB 직접 수정 금지.
- 관련 ADR: [ADR-011](adr/ADR-011-integration-outbox.md), [ADR-015](adr/ADR-015-catalog-ownership.md), [ADR-016](adr/ADR-016-sales-order-ownership.md)

## 1. 데이터 소유권 표 [제안]

| 데이터 | MVP 소유 | ERP 도입 후 소유 | CRM 측 역할 |
|---|---|---|---|
| 고객(영업 관계: 담당자, 활동, 기회) | CRM | CRM | 원본 |
| 고객(거래 마스터: 거래처 코드, 여신, 결제조건, 세금계산서 정보) | (없음) | ERP | ERP 고객 코드를 `external_ref`로 보관, 읽기 전용 표시 |
| 담당자(Contact) | CRM | CRM | 원본 |
| 영업기회·활동·Task | CRM | CRM | 원본 |
| 상품 카탈로그(영업용) | CRM | **ERP 품목 마스터** | MVP 원본 → ERP 도입 시 ERP 사본 + 영업 속성만 소유 (ADR-015) |
| 견적·고객 수락 | CRM | CRM | 원본 |
| 판매주문(Sales Order) | (없음) | ERP | 요청 발행 + 상태 미러 (ADR-016) |
| 재고·생산·원가·회계 | — | ERP/MES/WMS | 다루지 않음 |

## 2. 전송 방식 [제안]

- **Transactional Outbox**: 업무 변경과 같은 트랜잭션에서 `outbox_event`에 기록 → 별도 Worker가 폴링해 `ErpPort`로 전달. 업무 커밋과 이벤트 기록이 원자적이므로 "저장은 됐는데 이벤트 유실" 또는 "이벤트는 갔는데 저장 롤백"이 발생하지 않는다.
- **기록 주체 (v1.0.5, F-09 (05398a6))**: `integration_request`·`outbox_event`는 **Integration이 상류 모듈의 동기 훅 구현으로 같은 트랜잭션에 기록**한다. Quotation(`quotation.public.QuotationAcceptedHandler`)·Customer(`customer.public.CustomerChangedHandler`)가 훅을 선언하고 Integration이 구현해 `chz_crm/composition.py`에서 등록한다. 상류는 Integration을 import하지 않는다(architecture §4.3). 두 훅은 필수(미등록 시 앱 시작 실패)이고, 훅 예외는 업무 트랜잭션 전체를 롤백한다(transaction-and-consistency-rules §4).
- **At-least-once 전달 + 수신 측 멱등 처리**. Exactly-once는 보장하지 않으며 요구하지도 않는다.
- 전송 수단은 Port 뒤로 숨긴다. MVP = Mock Adapter(프로세스 내). 향후 ERP가 생기면 동일 Port의 `HttpErpAdapter`(ERP REST 수신 엔드포인트) 또는 브로커 어댑터로 교체. 어느 쪽이 될지는 ERP 설계 시 결정.
- 전달 경로는 두 개이고 겹치지 않는다: 수주 요청은 `integration_request`(§5.0), 그 밖의 알림성 이벤트는 `outbox_event`(§5.1). `crm.sales_order.requested`는 Outbox에 넣지 않는다(V-16).
- 순서 보장: **MVP는 Worker 단일 인스턴스**로 `outbox_event`를 **같은 aggregate 안에서는 `aggregate_version` 순, aggregate 사이는 `(occurred_at, id)` 순**으로 처리해 같은 aggregate의 순서를 지킨다(v1.0.2: UUIDv7 단조성은 같은 프로세스 안에서만 보장되고 이벤트는 API·Worker 여러 프로세스가 만들므로 `id` 순을 처리 순서로 쓰지 않는다 — transaction-and-consistency-rules §9, tech-facts-verification.md §3.1 (8362723)). 선행 이벤트가 FAILED/DEAD이면 같은 aggregate의 후속 이벤트는 보류한다. 다중 Worker에서의 aggregate별 순서 보장은 실제 ERP 연결 때 구현한다(V-19, Backend 권장 (b)).

## 3. 이벤트 카탈로그 (Outbound: CRM → ERP)

명명 규칙: `type = "<system>.<aggregate>.<past-tense-verb>"`, 소문자 snake. 버전은 별도 필드 `eventVersion`(정수). 문서·코드에서는 PascalCase 별칭(`CustomerCreated`)을 함께 쓴다. 외부 계약에서는 CRM 내부 용어 Account 대신 **ERP 관점 용어 Customer**를 쓴다.

| 별칭 | type | 발생 시점 | 멱등 키(idempotencyKey) | MVP |
|---|---|---|---|---|
| CustomerCreated | `crm.customer.created` | Account 생성 커밋 | `account:{id}:v{version}` | ✅ |
| CustomerUpdated | `crm.customer.updated` | 연동 대상 필드 변경 시만 (이름, 등록번호, 주소, 상태 등 — 담당자 메모 변경 등은 제외) | `account:{id}:v{version}` | ✅ |
| CustomerDeactivated | `crm.customer.deactivated` | Account 비활성화 | `account:{id}:v{version}` | ✅ |
| QuotationAccepted | `crm.quotation.accepted` | 견적 개정 수락 | `quotation_revision:{revId}` | ✅ |
| SalesOrderRequested | `crm.sales_order.requested` | 수주 요청 생성(§3.3). **`integration_request`가 직접 전달**(Outbox 미사용) | `sales_order_request:{quotation_revision_id}` | ✅ |
| SalesOrderRequestCancelled | `crm.sales_order.request_cancelled` | 수락 후 운영 예외 취소 (`[DE D3]` 후속 절차) | `sales_order_request:{id}:cancel` | 확장 |
| ProductCreated/Updated | `crm.product.created/updated` | CRM이 카탈로그 원본일 때만 | `product:{id}:v{version}` | 확장(선택) |

> `QuotationAccepted`(도메인 사실)와 `SalesOrderRequested`(연동 요청)를 분리한다. ERP 외 소비자(예: 향후 분석)는 사실만 필요할 수 있고, 수주 요청은 취소·재요청 등 독자 생명주기를 가지기 때문이다.

### 3.1 공통 Envelope

MVP Envelope은 **CloudEvents 1.0을 참고한 자체 형식**이다(v1.0.2에서 "CloudEvents 속성 명칭과 호환"을 고쳤다, D-4 결정). 필드명은 이 API의 JSON 규칙대로 camelCase를 유지한다.

[사실] CloudEvents 1.0 속성 이름은 소문자 영문·숫자만 쓴다("MUST consist of lower-case letters [a-z] or digits [0-9]"). 필수 속성 `id`·`source`·`specversion`·`type`, 선택 `datacontenttype`·`dataschema`·`subject`·`time`. 따라서 아래 camelCase 필드는 CloudEvents 속성 명칭이 아니다(근거: tech-facts-verification.md §1 D-4·§3.14 (8362723), 출처 CloudEvents 1.0 spec https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md).

실 ERP·브로커 연결 시 CloudEvents가 필요하면 **Adapter가 아래 대응표대로 변환**한다(PHASE 3 이후). Outbox 저장 형식과 Port 계약은 바꾸지 않는다.

| MVP Envelope | CloudEvents 1.0 속성 | 비고 |
|---|---|---|
| `eventId` | `id` | |
| `eventType` | `type` | |
| `source` | `source` | CloudEvents는 URI-reference — 변환 시 형식 확인 |
| `occurredAt` | `time` | |
| (없음) | `specversion` = `"1.0"` | Adapter가 채운다 |
| `companyId`, `eventVersion`, `aggregateType`, `aggregateId`, `aggregateVersion`, `idempotencyKey`, `correlationId`, `causationId`, `actor` | 소문자 확장 속성 (예: `companyid`, `eventversion`, `aggregatetype`, `aggregateid`, `aggregateversion`, `idempotencykey`, `correlationid`, `causationid`) | 확장 속성 이름도 소문자 영문·숫자, 20자 이하 권장(SHOULD). `actor`처럼 구조가 있는 값은 `data`에 넣거나 평탄화 — 변환 시 결정 |
| `payload` | `data` (+ `datacontenttype` = `application/json`) | |

```json
{
  "eventId": "0193f1a2-7c3e-7b10-9a4e-2f6b8c1d0e55",
  "eventType": "crm.sales_order.requested",
  "eventVersion": 1,
  "source": "chz-crm",
  "occurredAt": "2026-11-29T05:12:33.120Z",
  "companyId": "0193f19e-....",
  "aggregateType": "sales_order_request",
  "aggregateId": "0193f1a2-....",
  "aggregateVersion": 1,
  "idempotencyKey": "sales_order_request:0193f1a0-....",
  "correlationId": "0193f1a2-....",
  "causationId": "0193f1a1-....",
  "actor": { "type": "USER", "userId": "0193f19f-...." },
  "payload": { }
}
```

- `eventId`: UUIDv7. 수주 요청은 생성 때 `integration_request.event_id`에 고정 저장하고, 재시도·재개해도 같은 값을 쓴다.
- `idempotencyKey`: **업무 사실 단위** 고유. 수신 측(ERP)은 이 키로 중복 처리 판단.
- `correlationId`: 하나의 사용자 행위에서 파생된 이벤트 묶음(예: 수락 → QuotationAccepted + SalesOrderRequested). `causationId`: 직접 원인 이벤트 ID.
- 금액·수량은 **문자열 Decimal**, 통화 코드 동반. 날짜는 ISO 8601(UTC `Z`), 업무 날짜는 `YYYY-MM-DD`.
- 페이로드는 **자기 완결형 스냅샷**(ERP가 CRM을 되물어보지 않아도 처리 가능). 단 개인정보는 필요한 최소한만.

### 3.2 Payload 초안

**crm.customer.created / updated (v1)**
```json
{
  "customer": {
    "crmId": "uuid", "accountNumber": "C-000123", "name": "가상상사 주식회사",
    "jurisdiction": "KR", "registrationType": "BRN", "registrationNo": "1234567890", "status": "ACTIVE",
    "phone": "+82-2-0000-0000", "website": "https://example.invalid",
    "addresses": [{ "type": "BILLING", "line1": "...", "city": "...", "postalCode": "...", "country": "KR", "isDefault": true }],
    "erpCustomerId": null
  },
  "changedFields": ["name", "addresses"]
}
```
(`changedFields`는 updated에만. 사용자 정의 필드는 v1 계약에서 제외 — 업종 비종속 계약을 깨지 않기 위해.)

**crm.quotation.accepted (v1)**
```json
{
  "quotation": { "crmId": "uuid", "quoteNumber": "Q-2026-000123", "revisionId": "uuid", "revisionNo": 2,
    "opportunityId": "uuid", "customerCrmId": "uuid", "erpCustomerId": null,
    "currency": "KRW", "subtotal": "1500000", "taxTotal": "150000", "grandTotal": "1650000",
    "customerAcceptedAt": "2026-11-29T04:50:00Z", "acceptedRecordedAt": "2026-11-29T05:12:30Z",
    "acceptanceChannel": "PURCHASE_ORDER", "validUntil": "2026-12-31" }
}
```
(수락 고객 담당자의 이름·연락처와 증빙 참조는 이벤트에 넣지 않는다 — 개인정보 최소화, 증빙 접근 통제 `[DE 인수 기준 G]`.)

**crm.sales_order.requested (v1)** — 페이로드를 두 부분으로 나눈다 (V-17)

```json
{
  "commercial": {
    "request": { "requestId": "uuid", "requestedAt": "2026-11-29T05:12:30Z", "requestedBy": "uuid" },
    "customer": { "crmId": "uuid", "accountNumber": "C-000123", "name": "...", "jurisdiction": "KR",
                  "registrationType": "BRN", "registrationNo": "...", "billingAddress": {}, "shippingAddress": {} },
    "quotation": { "crmId": "uuid", "quoteNumber": "Q-2026-000123", "revisionNo": 2 },
    "currency": "KRW",
    "pricing": { "roundingMode": "HALF_UP", "taxCalcMode": "LINE" },
    "lines": [
      { "lineNo": 1, "productCrmId": "uuid", "productCode": "SVC-001", "productName": "설치 서비스",
        "uomCode": "EA", "quantity": "2.0000", "unitPrice": "500000.0000", "discountRate": "0.00",
        "lineNet": "1000000", "taxRate": "10.00", "lineTax": "100000" }
    ],
    "totals": { "subtotal": "1500000", "taxTotal": "150000", "grandTotal": "1650000" }
  },
  "commercialHash": "sha256:...",
  "mapping": {
    "resolvedAt": "2026-11-29T05:12:31Z",
    "customer": { "erpCustomerId": "ERP-C-0001" },
    "lines": [ { "lineNo": 1, "erpItemId": null, "erpUom": null } ]
  }
}
```

- **`commercial`**: 수락 시점에 고정되는 상업 스냅샷. 불변이고 `commercialHash`(data-model §1.4 직렬화 규칙 + SHA-256)의 대상이다. 재시도·재개해도 바이트 단위로 같다.
- **`mapping`**: 전달할 때마다 `external_ref`에서 새로 조회한다. 해시 대상이 아니다. 시도마다 쓴 값은 `integration_attempt.resolved_mapping`에 남긴다. 매핑을 고친 뒤 재개하면 상업 스냅샷은 그대로 두고 **고친 매핑만 다시 확인**한다 `[DE 인수 기준 D/E]`.
- 수신 측 "같은 키 + 다른 내용 = 충돌" 판정은 **`commercialHash`로만** 한다. 매핑이 바뀐 재전송은 충돌이 아니다.
- 매핑이 비어 있거나 ERP가 매칭하지 못하면 ACTION_REQUIRED(`UNMAPPED_CUSTOMER`/`UNMAPPED_ITEM`). 단위가 다르면 자동 변환 없이 `UOM_MISMATCH`. ERP가 고객을 자동 생성할지는 ERP 설계 시 결정.
- ERP는 수신 금액을 재계산해 CRM 스냅샷과 다르면 `AMOUNT_MISMATCH`로 회신. **CRM의 수락 상업 조건이 기준**이며 ERP가 금액을 고쳐 받지 않는다 `[DE D6]`.

### 3.3 수주 요청 생성 정책 — `[DE D6]` 채택 (v0.1 쟁점 해소)

- **수락 트랜잭션에서 항상 자동 생성**. 별도 "수주 요청" 버튼 없음. 수락·기회 Won·요청 기록이 원자적으로 저장된다 (data-model §3.3).
- **수락 개정 1개당 요청 1건, 영구**. 실패해도 새 요청을 만들지 않고 **같은 요청을 재시도/재개**한다(같은 키, 같은 스냅샷). v0.1의 "취소 후 새 키 재요청" 안은 철회.

## 4. Inbound (ERP → CRM, 향후 / Mock으로 MVP 검증)

| type | 의미 | CRM 처리 |
|---|---|---|
| `erp.sales_order.created` | 공식 수주 생성 (ERP 수주번호 포함) — 비동기 ERP일 때 | → SUCCEEDED, `external_order_ref`·`external_ref`(SALES_ORDER) 저장 |
| `erp.sales_order.rejected` | 요청 거부 (사유 코드·메시지) | → ACTION_REQUIRED(`REJECTED`), 사유 표시 |
| `erp.sales_order.status_changed` | 출하·청구 등 ERP 주문 상태 (P2) | 참조 표시만 |

| `erp.customer.linked` | ERP 고객 코드 매핑 | `external_ref`(CUSTOMER) 저장 |
| `erp.item.upserted` | ERP 품목 마스터 변경 (ERP가 품목 원본이 된 이후) | Catalog 사본 갱신 (ADR-015) |

- MVP의 Mock은 동기 응답(`deliver` 반환값)으로 처리하므로 Inbound 엔드포인트는 MVP 범위 밖이다. 계약만 정의해 둔다.
- 수신 엔드포인트(향후): `POST /api/v1/integration/inbox` (시스템 간 인증 — 서비스 계정 토큰 또는 mTLS, ERP 설계 시 결정).
- 모든 수신 메시지는 먼저 `inbox_message`에 `UNIQUE(company_id, source, message_id)`로 저장 → 중복이면 200 응답 후 무시(멱등).

## 5. 처리 상태·재시도·오류 추적

전달 큐는 두 개이고, 하나의 메시지는 한 큐로만 나간다 (V-16):
- **integration_request** — 수주 요청 전용. 업무 상태(조치 필요·재개)가 있으므로 자체 상태 머신(§5.0).
- **outbox_event** — 알림성 이벤트(`crm.customer.*`, `crm.quotation.accepted`). 전송 상태만(§5.1).

### 5.0 수주 요청(integration_request) 상태 — `[DE D6, 인수 기준 D/E]`

```mermaid
stateDiagram-v2
  [*] --> PENDING: 수락 트랜잭션에서 생성
  PENDING --> PROCESSING: Worker 점유 (claim_expires_at 설정)
  PROCESSING --> SUCCEEDED: ACCEPTED / DUPLICATE(첫 주문 참조 반환)
  PROCESSING --> RETRYABLE_FAILURE: 네트워크·5xx·타임아웃·응답 유실
  PROCESSING --> RETRYABLE_FAILURE: 점유 만료(Worker 중단) — 시도 결과 CLAIM_EXPIRED
  RETRYABLE_FAILURE --> PROCESSING: next_attempt_at 도달 (먼저 lookup)
  RETRYABLE_FAILURE --> ACTION_REQUIRED: 자동 재시도 3회 소진
  PROCESSING --> ACTION_REQUIRED: 미매핑 고객/품목, 단위 불일치, 금액 불일치, ERP 거부
  ACTION_REQUIRED --> PENDING: 매핑 정정 후 재시도 (같은 키·같은 상업 스냅샷, Audit)
  SUCCEEDED --> [*]
```

- **자동 재시도** (오너 확정): 최초 실패 후 **최대 3회**(예: 1분 → 5분 → 15분, 지터 포함), 소진되면 ACTION_REQUIRED(`RETRY_EXHAUSTED`) — 오너 결정 B-3, DE·Backend 권장. v0.2의 10회안은 철회. 시도 기록은 모두 보존.
- **응답 유실·점유 만료 복구** `[DE S09]`: PROCESSING에서 Worker가 죽어 `claim_expires_at`(예: 점유 후 5분)이 지나면 Worker가 RETRYABLE_FAILURE로 회수한다(V-18). 다음 시도는 항상 `ErpPort.lookup(idempotencyKey)`부터 한다. 이미 주문이 있으면 그 참조로 SUCCEEDED. 회수는 자동 재시도 횟수에 포함한다.
- **수동 재시도·재개** (권한 `integration.retry`, 연동 운영자): ACTION_REQUIRED → PENDING. 자동 재시도 횟수를 0으로 되돌린다. 키·`event_id`·상업 스냅샷은 그대로이고 매핑만 다시 조회한다.
- **SUCCEEDED는 종결**이다. 같은 키 조회는 첫 주문 참조를 돌려준다.
- **사용자 화면** (Frontend §4-1): 영업 담당자는 연동 요청 리소스 권한이 없으므로, 견적·기회 응답에 **연동 요청 요약**(`status`, `actionCode`, `externalOrderRef`, `isMock`)을 넣는다. 상세(시도 이력·오류·매핑)는 연동 운영자 화면. Mock 결과는 "모의 주문"으로 표시.
- 연동 운영자가 보는 범위: 요청 ID·상태·외부 참조·오류 요약·매핑 상태. 증빙 전체·영업 메모는 거부 `[DE 인수 기준 G]`.

**ACTION_REQUIRED 조치 사유 코드(`action_code`)별 사용자 문구** (v1.0.14, 출처: Domain Expert V7 (2026-12-09)):

| 사유 코드 | 사용자에게 보일 한 줄 | 할 일(연동 운영자) | 근거 |
|---|---|---|---|
| `UNMAPPED_CUSTOMER` | ERP에서 이 고객을 찾을 수 없습니다. | 요청 상세에서 대상 ERP 고객 ID를 확인하고 매핑을 등록·정정한 뒤 같은 요청을 재시도합니다. | §3.2, §5.3 |
| `UNMAPPED_ITEM` | ERP에서 견적 품목을 찾을 수 없습니다. | 요청 상세의 문제 행에서 대상 Item과 동등한 판매 단위 매핑을 확인·정정하고 같은 요청을 재시도합니다. | §3.2, §5.3 |
| `UOM_MISMATCH` | 견적의 판매 단위와 ERP 품목 단위가 일치하지 않습니다. | 계약 단위와 매핑 단위를 비교해 동등한 ERP 단위로 정정합니다. 수량 변환이 필요하면 조치 필요 상태를 유지하고 ERP 담당자에게 이관합니다. | §3.2, §5.3 |
| `AMOUNT_MISMATCH` | ERP가 계산한 금액이 고객 수락 견적과 일치하지 않습니다. | ERP의 단가·할인·세금·반올림 적용 결과를 수락 견적과 대조합니다. ERP 측 원인을 해소한 뒤 같은 요청을 재시도합니다. 수락 금액은 그대로 유지합니다. | §3.2, §5.0 |
| `REJECTED` | ERP가 수주 요청을 거부했습니다. | 요청 상세에서 거부 사유를 확인하고 ERP 담당자와 원인을 해소합니다. 재처리가 가능해지면 같은 요청을 재시도합니다. | §4, §6 |
| `RETRY_EXHAUSTED` | 자동 재시도 3회 후에도 ERP 수주 처리를 완료하지 못했습니다. | 연결 상태와 마지막 시도 이력을 확인합니다. 원인 해소 후 같은 요청을 수동 재개합니다. 재개 시 기존 주문 참조를 먼저 조회합니다. | §5.0 |

- 등록 코드가 아닌 경우의 대체 안내: 위 표에 없는 사유 코드(예: 정의되지 않은 `UNMAPPED_PRODUCT` — 정의 코드는 `UNMAPPED_ITEM`이며 별칭 여부는 **확인 필요**)는 "수주 요청에 조치가 필요합니다." 일반 문구와 요청 참조로 연동 운영자에게 문의하도록 안내한다.
- `CLAIM_EXPIRED`는 시도 결과(`integration_attempt.result`)이고, 같은 키·다른 상업 스냅샷은 `PERMANENT_ERROR` 결과다 — 별도 조치 사유 코드가 아니다.
- 견적·기회 화면은 요약 문구와 연동 운영자 문의 안내만 보이고, 원인 상세와 매핑·재시도는 권한 있는 연동 운영자에게만 제공한다. 재시도는 같은 요청 키·수락 스냅샷을 쓴다.

### 5.1 outbox_event 상태 (알림성 이벤트)

```mermaid
stateDiagram-v2
  [*] --> PENDING
  PENDING --> PROCESSING: Worker 점유
  PROCESSING --> SENT: ACCEPTED / DUPLICATE
  PROCESSING --> FAILED: 일시 오류 (attempts < 3)
  PROCESSING --> FAILED: 점유 만료
  FAILED --> PROCESSING: next_attempt_at 도달
  PROCESSING --> DEAD: 영구 오류 또는 attempts >= 3
  DEAD --> PENDING: 연동 운영자 수동 재처리 (Audit)
```

- 재시도 한도는 수주 요청과 같게 3회로 맞춘다(운영 정책 하나로).
- 같은 aggregate의 선행 이벤트가 FAILED/DEAD이면 후속 이벤트는 보류(§2). DEAD는 그 aggregate를 수동 조치 때까지 막는다.
- MVP에서 `crm.customer.*` 이벤트는 기록하고 Mock이 수신(ACCEPTED)만 한다 — 계약을 일찍 검증하려는 목적. Worker 단일 인스턴스이므로 순서 보장 비용이 작다(V-19).
- 주소(`account_address`) 변경도 Account `version`을 올리고 `crm.customer.updated` 대상이 된다.

### 5.2 멱등성 정리

| 위치 | 장치 |
|---|---|
| API 요청 (더블클릭·응답 유실 재전송) | 전송 멱등 `Idempotency-Key` + 업무 멱등(입력 해시) — transaction-and-consistency-rules §7 |
| 이벤트 생성 | `UNIQUE(company_id, event_type, idempotency_key)` |
| 수주 요청 | `UNIQUE(company_id, request_type, idempotency_key)` — 수락 버전당 1건 |
| 같은 키 + 다른 상업 스냅샷 | CRM에서는 생길 수 없다(스냅샷 고정). ERP·Mock 수신 측이 받으면 충돌(PERMANENT_ERROR) 반환, 주문을 새로 만들거나 덮어쓰지 않음 |
| ERP 수신 측 | `idempotencyKey`로 중복 판정, 키당 주문 1건 (계약 요구사항) |
| CRM 수신 측 (향후) | `inbox_message UNIQUE(company_id, source, message_id)` |

### 5.3 P0 매핑 등록·정정 — `[DE Frontend 규칙 7]`

MVP(P0)의 매핑 수단은 **연동 요청 상세 화면에서 오류가 난 고객·품목의 매핑을 등록·정정하고 같은 요청을 재시도**하는 것이다. 전체 매핑 관리 화면은 P1.

| API | 권한 | 동작 |
|---|---|---|
| `GET /integration/requests/{id}` | `integration.read` | 요청 상태, 시도 이력, 마지막 `resolved_mapping`, 조치가 필요한 항목 목록(`actionDetail`: 고객 또는 라인 번호·CRM 품목·계약 단위·현재 매핑) |
| `PUT /integration/requests/{id}/mappings` | `integration.mapping.manage` (기본 역할: 연동 운영자) | 본문 `{ customer?: {erpCustomerId}, lines?: [{lineNo, erpItemId, erpUom}] }`. 해당 고객·품목의 `external_ref`를 등록·정정(요청 행이 아니라 공통 매핑 테이블에 저장되므로 이후 다른 요청에도 적용). 상업 스냅샷은 바꾸지 않는다. Audit 기록. `If-Match`는 요청 행 `version` |
| `POST /integration/requests/{id}/actions/retry` | `integration.retry` (기본 역할: 연동 운영자) | ACTION_REQUIRED/RETRYABLE_FAILURE → PENDING. `Idempotency-Key` 필수 |

- 단위가 같은 판매 단위를 뜻하는 다른 ERP 코드일 때만 매핑으로 해결한다. 수량 변환이 필요하면 ACTION_REQUIRED를 유지하고 예외로 넘긴다 `[DE 인수 기준 D/E]`.
- 권한 분리(DE): 매핑 관리 권한자가 매핑을 고치고, 연동 운영자가 검증 후 재시도한다. 기본 역할에서는 `INTEGRATION_OPERATOR`가 둘 다 가진다(기업이 나눌 수 있음).

## 6. Mock ERP Adapter (MVP)

```python
# [제안] Port 시그니처 — 코드가 아니라 계약 설명용
class ErpPort(Protocol):
    def deliver(self, envelope: EventEnvelope) -> DeliveryResult: ...
    def lookup(self, idempotency_key: str) -> LookupResult: ...   # 응답 유실·점유 만료 후 재시도 전 조회
# DeliveryResult(kind: ACCEPTED|DUPLICATE|RETRYABLE_ERROR|PERMANENT_ERROR|ACTION_REQUIRED,
#                external_ref: str|None, action_code: str|None, action_detail: dict|None, message: str|None)
```

Mock 동작(설정으로 시나리오 전환, 테스트에서 주입). **Mock도 키당 모의 주문 1건, 같은 참조 반환**(`mock_erp_order UNIQUE(company_id, idempotency_key)`), 같은 키에 다른 `commercialHash`가 오면 충돌:
- `ACCEPT`: 모의 주문 `SO-MOCK-000001` 생성.
- `ACCEPT_THEN_LOSE_RESPONSE`: 주문은 만들고 타임아웃 → 재시도 때 `lookup`이 같은 참조 반환 `[DE S09]`.
- `FAIL_N_TIMES(n)`: n번 RETRYABLE 후 성공(n ≥ 4이면 ACTION_REQUIRED로 가는 경로 검증).
- `UNMAPPED_ITEM` / `UOM_MISMATCH` / `AMOUNT_MISMATCH`: ACTION_REQUIRED → 매핑 정정 후 재시도 검증.
- `REJECT`: PERMANENT_ERROR → ACTION_REQUIRED(`REJECTED`).
- `CRASH_DURING_PROCESSING`: Worker 중단을 흉내 내 점유 만료 회수 경로 검증(V-18).
- Mock의 가상 매핑(고객·품목)은 시드로 제공. Mock은 운영 빌드에서 비활성(`ERP_ADAPTER=mock|http`).

## 7. 카탈로그 ↔ ERP 품목 마스터 ID 매핑 정책 (ADR-015 요약)

1. **MVP (ERP 없음)**: CRM `product`가 원본(`master_source='CRM'`). 코드(`code`)는 기업 내 유일.
2. **ERP 도입 시 이관**: ERP 품목 마스터가 원본이 된다. 초기 동기화는 `code` 기준 매칭 → `external_ref(system='ERP', entity_type='PRODUCT')` 생성 → `master_source='ERP'`로 전환. 매칭 실패 품목은 관리자 검토 목록.
3. **이관 이후**: ERP 원본 필드(코드, 명칭, 단위, 기준가, 활성)는 CRM에서 **읽기 전용**, `erp.item.upserted`로 갱신. CRM은 **영업 속성만** 소유(`is_sellable`, 영업용 설명, 사용자 정의 필드).
4. 견적 라인은 항상 스냅샷이므로 이관 전후 과거 견적은 영향 없음. `SalesOrderRequested`의 라인은 `productCrmId` + `erpItemId`(있으면) + `productCode`를 모두 보내 ERP가 매칭.
5. BOM/MRP·품목 원가는 CRM에서 다루지 않음 ([사실] master-prompt §5-E).

## 8. 쟁점 · 미확인

- (해소) 수주 요청 자동 vs 수동 → DE D6에 따라 수락 시 자동.
- (해소) 고객 이벤트: MVP에서 기록 + Mock 수신, Worker 단일 인스턴스로 순서 보장 (Backend 권장 (b) 수용).
- 쟁점: 품목 매핑 단위 — DE는 "기업·연동 대상·품목 ID와 대상 Item/UOM 조합". `external_ref`에 `target_id`·`external_uom`을 두어 수용. 한 CRM 품목이 여러 ERP 단위로 매핑되는 경우는 P2.
- 쟁점: `CustomerUpdated`를 어떤 필드 변경 시 발행할지 — ERP가 필요로 하는 고객 필드 목록은 ERP 설계 전이라 [가정].
- 쟁점: ERP 고객 마스터 생성 주체 — CRM 고객 생성 시 즉시 ERP 고객 생성(이벤트) vs 첫 수주 요청 시 생성. 제안: 이벤트는 항상 발행하되, ERP가 생성 시점을 정한다(CRM은 관여 안 함).
- (해소, v1.0.2) CloudEvents 스펙 세부 명칭 — F-01에서 확인됨(tech-facts-verification.md §3.14 (8362723)). Envelope은 "CloudEvents 1.0 참고 자체 형식"으로 두고 §3.1 대응표로 변환한다(D-4).
