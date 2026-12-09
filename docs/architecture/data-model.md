# CHZ CRM — Data Model / ERD

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect)
- v1.0.14 · 2026-12-09 · 문서 묶음 p3-batch-2 — §3.2(`opportunity_stage_history.loss_reason_code`, Lead 상태 이력 = `audit_log`, Lead 필수 항목 = 회사명), §3.3(견적 전이표 철회 주체 = 견적 소유자, `decline` 권한). 근거: V2-BE, V3-BE, V6-BE — 구현된 내용 기재.
- v1.0.9 · 2026-12-05 · P3-0a 상세 패널 API·대비 예외 — §3.2(`account.primary_contact_id`, 같은 고객 소속 복합 FK), §3.3(`quotation.latest_subtotal`·`latest_grand_total` 목록용 파생 값, 파생 값 갱신 규칙). 근거: P3-0a.
- v1.0.8 · 2026-12-02 · PHASE 2 검수 판단 일괄 반영(DOC-P2) — §1.1(기업 컬럼 예외에 `login_throttle`), §3.1(`login_throttle` 신규, IAM 세 테이블 `created_at`·`updated_at`, `user_session.revoked_reason`, 기본 membership 부분 유일 인덱스, `company_membership` `UNIQUE(company_id, id)`, `role_permission.access_level`·scope CHECK, 역할 테이블 런타임 쓰기 범위, 다른 기업·없는 사용자 소유자 지정), §3.4(`security_event` 컬럼: `email_attempted` → `email_hmac`·`email_masked`, `outcome`·`trace_id`, 추가 전용). 근거: F-04, F-04b, F-05, F-06, F-06b.
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — §1.2 ISO 4217 자릿수 확인, §1.3 Decimal 기본 컨텍스트와 C-07 전용 컨텍스트, §1.1 UUIDv7 생성 수단, §6 미확인 정리. 근거: tech-facts-verification.md (8362723).
- v1.0.3 · 2026-11-30 · F-02 검수 판단 반영 — §1.1(`company` 기업 컬럼 예외·`company_id → company` 단순 FK·인덱스 선두 예외·보류 FK), §2(`set_config(…, true)`, 기업 생성 경로, 로그인 순서), §3.1(`company` RLS), §3.4(큐 테이블 NULL 규칙·`next_attempt_at` NOT NULL·점유 인덱스). 근거: F-02 (a23e9e6).
- v1.0.6 · 2026-12-01 · F-03 RLS 판정·F-07 검수 판단 반영 — §1.1(`company_id → company` FK 믹스인 자동 부여, 나중에 추가하는 FK의 검증), §2(RLS 도입 판정, 시드 경로), §3.1(`company` 최소 컬럼·`status`·후속 컬럼), §3.4(큐 테이블 Worker 컬럼 권한, `idempotency_record.response_headers`·만료 정리 정책). 근거: F-03 (a9b5147), F-07 (733627d).
- v1.0.7 · 2026-12-01 · F-07 nil 정리 컨텍스트·F-02b 판단 — §3.1(`company.id` nil UUID 금지 CHECK). 근거: F-07 (d65a74b), F-02b (100d208).
- v1.0.5 · 2026-11-30 · F-09 검수 판단 반영 — §3.3 수락 트랜잭션(`integration_request`·Outbox 기록은 Integration의 필수 동기 훅 `QuotationAcceptedHandler` 구현, quotation → integration 의존 금지 유지, 훅 예외 시 전체 롤백). 근거: F-09 (05398a6).
- v1.0 변경: 오너 결정(D-9·D-9a·D-11·D-12·B-2~B-5·DE-1·DE-2, 기본 부가세 10%, Lost 시 유효 DRAFT 자동 철회) 확정 표기, DE 동의 2건(만료 DRAFT는 유효일 수정, 수락 집계는 서버 기록 시각) 확정, Backend T-5(DRAFT→EXPIRED 없음, 만료 검사는 제출 시점) 반영.
- v0.3 반영: Backend 2차 V-01~V-26, DE 인수 기준·v0.2 검토 의견·Frontend 화면 규칙 7건, Frontend 검토, PM 조정안. 공통 트랜잭션·잠금·멱등 규칙은 [transaction-and-consistency-rules.md](transaction-and-consistency-rules.md)에 있다.
- 표기: [사실]/[제안]/[가정]/[미확인] — architecture.md §0. DE 요구 ID는 `[DE A1]`, Backend 검토는 `(V-03)`처럼 표기.
- ERD에는 구조 결정에 필요한 컬럼을 적었다. 단 **`company_id`와 공통 컬럼은 모든 기업 테이블에 있다**(§1.1). ERD 박스에서 공통 컬럼은 생략한다.

## 1. 공통 규칙

### 1.1 공통 컬럼 (모든 기업 테이블, 하위 테이블 포함)

| 컬럼 | 타입 | 설명 |
|---|---|---|
| `id` | `uuid` PK | UUIDv7, 앱에서 Python 3.14 `uuid.uuid7()`로 생성 (ADR-014, F-01 확인) |
| `company_id` | `uuid` NOT NULL | 테넌트 경계. **하위 테이블도 자기 행에 보유**(V-01). 모든 유일 제약에 포함, 모든 인덱스의 선두(유일한 예외: 큐 점유 인덱스, §3.4 — v1.0.3) |
| `created_at`, `updated_at` | `timestamptz` | 앱 Clock 값(UTC) |
| `created_by`, `updated_by` | `uuid` → app_user | 시스템 작업은 시드된 시스템 사용자. FK는 `app_user`를 만드는 F-04에서 건다(보류 FK, phase2-foundation-tasks §2 F-02) |
| `version` | `integer` NOT NULL DEFAULT 1 | 낙관적 잠금 — 집계 루트에만 (ADR-009) |

- 기업 컬럼이 없는 테이블은 `company`, `app_user`, `user_session`, `currency`, `login_throttle`(v1.0.8, F-04)뿐이다. `company`는 테넌트 루트(자기 `id`가 기업 ID)라 기업 컬럼이 없지만 **RLS는 적용**한다 — 정책 `id = current_setting('app.company_id')::uuid` (v1.0.3, 규칙 문서 §1). `company_membership`·`security_event`는 `company_id`를 갖지만 RLS 제외(규칙 문서 §1).
- `company_id → company(id)` FK는 **단순 FK**(복합 아님). 대상 테이블이 생기기 전까지는 보류 FK로 관리한다(v1.0.3, F-02 (a23e9e6)). → v1.0.6: F-03 (a9b5147)에서 `company`를 만들었고, **공통 믹스인(`CompanyScoped`)이 `UNIQUE(company_id, id)`와 함께 이 FK를 자동으로 붙인다**(보류 목록에서 제외, 누락은 규약 검사 실패).
- RLS 테이블의 FK는 `create_table`에서 함께 만든다. 기존 RLS 테이블에 FK를 추가할 때는 `SET ROLE` 없이 부트스트랩 관리자(RLS 우회)로 실행해 모든 기업 행을 검증한다(v1.0.6, 규칙 문서 §11).
- 하위 FK는 복합 FK `(company_id, parent_id) → parent(company_id, id)`.
- **소유자 FK** (V-26): `(company_id, owner_user_id) → company_membership(company_id, user_id)`. 다른 기업 사용자를 소유자로 지정하는 것을 DB가 막는다. `company_membership`에 `UNIQUE(company_id, user_id)`.
- 소유 엔터티: Account, Contact, Lead, Opportunity, Activity, Task, Quotation. 모두 `owner_user_id`와 `owner_team_id`(TEAM 범위는 P1, 컬럼만 예약 — 오너 결정 B-4)를 가진다.
- 설정 확장 엔터티는 `custom_fields jsonb NOT NULL DEFAULT '{}'` (기능은 P2, ADR-006).
- **삭제 정책**: 마스터·거래 데이터는 물리 삭제하지 않는다. 마스터는 `status`(ACTIVE/ARCHIVED 또는 INACTIVE) + `archived_at`, 견적은 종결 상태로 끝낸다. 물리 삭제는 DRAFT 개정의 라인뿐이다(개정 단위 일괄 교체).
- 명명: 테이블 단수 snake_case, `user`는 예약어라 `app_user`.

### 1.2 금액·수량·비율 정밀도 (ADR-008)

| 용도 | DB 타입 | 입력 규칙 `[DE D4, 인수 기준 D]` | 한도 (오너 결정 D-9a, DE 권장) |
|---|---|---|---|
| 수량 | `numeric(19,4)` | 소수 4자리 이하, 양수 | ≤ 999,999.9999 |
| 단가 | `numeric(19,4)` | 소수 4자리 이하, 0 이상 | ≤ 999,999,999.9999 |
| 라인·문서 금액 (공급가·세액·세포함액) | `numeric(19,4)` | 통화 표시 자릿수로 반올림된 값만 저장 | 각각 ≤ 999,999,999,999 통화 단위 |
| 할인율·세율(%) | `numeric(5,2)` | 소수 2자리 이하, 0~100 | — |
| 문서당 라인 수 | — | — | ≤ 200 |

- 통화 소수 자릿수: `currency.minor_unit` (KRW 0, USD 2). F-01에서 확인됨 [사실]: ISO 4217 유지기관(SIX) 목록 1(발행 2026-09-17)에서 KRW minor unit 0, USD 2(JPY 0, EUR 2, CNY 2)(근거: tech-facts-verification.md §3.12 (8362723)).
- 기준 통화: 기업별 1개 `[DE D4]`. 견적 통화 = 기준 통화, 환율 없음.
- 반올림: `ROUND_HALF_UP`, 라인 단위 세액 반올림 후 합산 `[DE D5]`. 정책 값(`rounding_mode='HALF_UP'`, `tax_calc_mode='LINE'`)은 개정에 복사 저장.
- 한도 초과는 라인 단위와 문서 합계 단위 모두에서 검사하고 422로 거부한다. 라인 하나하나가 유효해도 합계가 넘으면 거부 `[DE 인수 기준 D]`.

### 1.3 견적 계산 규칙 — `[DE D5]`

```
line_net    = round_currency(quantity × unit_price × (1 − discount_rate/100))   # 공급가액, 반올림 1회
line_tax    = round_currency(line_net × tax_rate/100)
subtotal    = Σ line_net ;  tax_total = Σ line_tax ;  grand_total = subtotal + tax_total
round_currency = ROUND_HALF_UP, currency.minor_unit 자리
```

- 고정 테스트: KRW 1.25 × 1001, 할인 10%, 세율 10% → 공급가 **1126**, 세액 **113**, 총 **1239** `[DE S06]`. USD 0.05 두 행, 세율 10% → 행별 세액 0.01씩, 세액 합 0.02, 총 0.12 `[DE 인수 기준 D]`.
- 계산 모듈은 Decimal 정밀도를 **명시적으로 넉넉하게(예: 유효 자릿수 50) 설정**하고, 정밀도 손실(부정확 연산)·오버플로를 오류로 처리한다(V-14). 입력 한도 검증이 계산보다 먼저다.
  - F-01에서 확인됨 [사실]: Python `Decimal` 기본 컨텍스트는 `prec=28`, `ROUND_HALF_EVEN`, 트랩은 `InvalidOperation`·`DivisionByZero`·`Overflow`만 켜져 있고 **`Inexact` 트랩은 꺼져 있다** — 기본값으로는 반올림 손실이 오류가 되지 않는다(근거: tech-facts-verification.md §3.9 (8362723), PY-1).
  - 그래서 **C-07 계산 모듈은 전용 컨텍스트(`prec=50`, `rounding=ROUND_HALF_UP`)**에서 계산한다. 중간 곱셈(`quantity × unit_price × (1 − discount_rate/100)`, `line_net × tax_rate/100`)은 **`Inexact` 트랩을 켠 상태**로 수행해 정밀도 손실을 오류로 만들고, 통화 반올림(`round_currency`, `quantize`)만 트랩을 끈 범위에서 명시적으로 수행한다. 전역 기본 컨텍스트는 바꾸지 않는다(로컬 컨텍스트 사용).
- float 금지(린트 규칙). 서버 `calculate`가 정본이고 화면은 그 결과를 표시한다.
- **행 세율은 읽기 전용**이다 `[DE Frontend 규칙 5]`, 오너 승인. 라인을 추가할 때 품목의 기본 세율(없으면 기업 기본 세율)을 서버가 채운다. 요청 본문에 세율이 있으면 422. **기업 기본 부가세는 10%로 시드**(`tax_rate` 기본 행). 면세·영세·혼합세는 확장(MVP는 기업 기본 세율 1개 + 품목별 기본 세율 지정만, 품목 세율도 시드는 10%).

### 1.4 Decimal 직렬화 규칙 (V-15, Frontend §2.4)

API·이벤트·스냅샷 해시에서 같은 표기를 쓴다.

| 값 | 표기 | 예 |
|---|---|---|
| 금액 | 통화 소수 자릿수 고정 | KRW `"1126"`, USD `"0.12"` |
| 수량·단가 | 소수 4자리 고정 | `"1.2500"`, `"1001.0000"` |
| 할인율·세율 | 소수 2자리 고정 | `"10.00"` |

- 지수 표기 금지, 앞자리 0 없음(`"0.12"`는 허용), 음수 없음.
- 스냅샷 해시: 상업 스냅샷만 대상으로, 키 정렬·공백 없는 UTF-8 JSON의 SHA-256 (integration-contract §3.2).

## 2. 테넌트 경계 (ADR-005)

- 모든 기업 테이블에 `company_id`(§1.1). 공통 코드·세율·단위·역할·파이프라인은 기업 생성 시 시드 복사. `company_id NULL` 공용 행 없음.
- MVP 운영은 1개 기업, **테스트 시드는 2개 기업**(격리 검증). 기업 생성 UI는 MVP 제외.
- 앱: 요청 컨텍스트의 기업을 ORM 세션에 자동 주입. Raw SQL은 테넌트 헬퍼(`tenant_sql`)만. Core 테이블 객체 조회에는 ORM 자동 필터가 붙지 않으므로 정적 검사로 금지한다(규칙 문서 §11).
- DB 기업 컨텍스트는 트랜잭션마다 `SET LOCAL`(또는 동등한 `set_config('app.company_id', :id, true)`, **구현은 후자**)로 설정한다 (v1.0.3, F-02 (a23e9e6), 규칙 문서 §2).
- 기업 생성·시드는 마이그레이션/시드 경로(`crm_owner` + 해당 기업 컨텍스트 설정)에서만 한다. 런타임 역할은 `company` INSERT·DELETE 권한이 없고, UPDATE(기업 설정 변경)는 자기 행만 된다.
  - (v1.0.6, F-03 (a9b5147) 판정) 시드는 `crm_owner`(BYPASSRLS 없음)로, 기업마다 `set_config('app.company_id', …, true)` 후 `company` INSERT와 그 기업의 시드를 넣는다. 부트스트랩 자격 증명은 `migrate`(및 같은 일회성 시드) 서비스에만 둔다. 런타임 기업 생성은 MVP 밖이며, 필요해지면 별도 설계(`SECURITY DEFINER` 등)한다.
- (v1.0.6) **RLS는 F-03에서 도입으로 판정됐다**(2026-12-01). 앱 자동 필터도 유지한다 — 정책만 있으면 순차 스캔 쿼리의 p95가 약 2배(규칙 문서 §2 "F-03 판정").
- 로그인: `app_user`·`company_membership`(RLS 제외)으로 기업을 정함 → 기업 컨텍스트 설정 → `company` 조회(`/auth/me`) 순서다.
- RLS 범위·DB 역할·Worker 접근·스파이크 합격 기준: 규칙 문서 §1~§2.

## 3. ERD

### 3.1 IAM / 설정

```mermaid
erDiagram
  company ||--o{ company_membership : has
  app_user ||--o{ company_membership : belongs
  app_user ||--o{ user_session : has
  company ||--o{ team : has
  team ||--o{ team_member : has
  company_membership ||--o{ team_member : joins
  company ||--o{ role : defines
  role ||--o{ role_permission : grants
  company_membership ||--o{ membership_role : assigned
  role ||--o{ membership_role : assigned
  company ||--o{ code_set : defines
  code_set ||--o{ code_value : contains
  company ||--o{ number_sequence : owns
  company ||--o{ tax_rate : defines
  company ||--o{ unit_of_measure : defines
  currency ||--o{ company : base_currency

  company { uuid id PK; string name; string base_currency FK; string timezone; string locale; jsonb settings; string status "ACTIVE|INACTIVE" }
  app_user { uuid id PK; string email UK; string password_hash; string display_name; string status; boolean is_system; timestamptz last_login_at; timestamptz created_at; timestamptz updated_at }
  user_session { uuid id PK; uuid user_id FK; uuid company_id; string token_hash UK; string csrf_token_hash; timestamptz created_at; timestamptz last_seen_at; timestamptz idle_expires_at; timestamptz absolute_expires_at; timestamptz revoked_at; string revoked_reason }
  company_membership { uuid id PK; uuid company_id FK; uuid user_id FK; string status "ACTIVE|INACTIVE"; boolean is_default; timestamptz deactivated_at; timestamptz created_at; timestamptz updated_at }
  login_throttle { string key_hash PK "정규화 이메일 HMAC"; int failed_count; timestamptz locked_until; timestamptz updated_at }
  team { uuid id PK; string name; uuid parent_id; uuid manager_user_id }
  team_member { uuid team_id FK; uuid membership_id FK; boolean is_primary }
  role { uuid id PK; string code; string name; boolean is_system }
  role_permission { uuid role_id FK; string permission; string scope "OWN|COMPANY (TEAM은 P1)"; string access_level "FULL|SUMMARY" }
  membership_role { uuid membership_id FK; uuid role_id FK }
  code_set { uuid id PK; string code "LEAD_SOURCE, LOSS_REASON, DISQUALIFY_REASON, ACCOUNT_CLASS ..."; boolean is_system }
  code_value { uuid id PK; uuid code_set_id FK; string code; string label; boolean requires_note; int sort_order; boolean is_active }
  number_sequence { uuid id PK; string doc_type; string prefix; int year "연도 없는 유형은 0"; bigint next_value }
  currency { string code PK; int minor_unit; string name }
  tax_rate { uuid id PK; string code; numeric rate; boolean is_default; boolean is_active }
  unit_of_measure { uuid id PK; string code; string name; int decimal_places }
```

- **사용자 = 전역 신원 + 기업 소속(`company_membership`).** 역할·팀·활성은 membership 단위. 로그인하면 `is_default` membership의 기업이 현재 기업이 된다(기업 전환 UI는 MVP 제외, D-10)(V-22).
- `user_session`: 서버 세션 저장소. 토큰·CSRF 토큰은 해시로 저장. 유휴 만료는 오너 결정 DE-1(권장 30분).
  - (v1.0.8, F-04) CSRF 토큰은 세션 토큰에서 **단방향으로 유도**한다(세션 토큰을 모르면 만들 수 없고, CSRF 토큰으로 세션 토큰을 되돌릴 수 없음). 폐기 시 `revoked_at`과 함께 **폐기 사유 `revoked_reason`**(로그아웃·비활성화·권한 변경 등)을 남긴다.
  - (v1.0.8, F-04) **요청마다 사용자(`app_user.status`)와 membership 활성을 다시 확인**한다 — 세션이 살아 있어도 비활성화된 사용자·membership의 요청은 인증 실패로 처리한다(ADR-012 즉시 폐기 원칙).
- (v1.0.8, F-04) **IAM 세 테이블(`app_user`·`user_session`·`company_membership`)에 `created_at`·`updated_at`**(앱 Clock). §1.1 공통 컬럼을 상속하지 않는 RLS 제외 테이블이라 따로 둔다.
- (v1.0.8, F-04·F-05) `company_membership`: **사용자당 기본 membership 하나** — 부분 유일 인덱스 `UNIQUE(user_id) WHERE is_default`. `membership_role`의 복합 FK `(company_id, membership_id)` 대상으로 **`UNIQUE(company_id, id)`**(소유자 FK 대상 `UNIQUE(company_id, user_id)`와 별도).
- **로그인 실패 제한 `login_throttle`** (v1.0.8, F-04·F-04b 검수 판단):
  - 키 = **정규화 입력 이메일의 HMAC**(`key_hash`). 이메일 원문은 저장하지 않는다. 계정이 **없는 이메일도 같은 기준으로 세고 잠근다** — 응답은 계정 유무와 관계없이 같은 429 + `Retry-After`이고, 없는 계정에도 **더미 Argon2 검증**을 돌려 응답 시간을 맞춘다(계정 존재 비노출).
  - **잠금 상태의 원천은 이 테이블 하나**다. `app_user`에 실패 횟수·잠금 컬럼을 두지 않는다.
  - 잠금 기준: **24시간 창 안 연속 20회 실패 → 1분 잠금**(오너 결정 수치, ADR-012). 성공하면 행을 지운다.
  - 정리: 잠기지 않은 실패 행은 **마지막 실패 후 24시간이 지나면 로그인 처리 중에 정리**한다(잠금 중인 행 제외, 시각은 앱 Clock, 작은 묶음 `LIMIT`) — F-04b.
  - 기업 이전 단계라 기업 컬럼 없음, **RLS 제외**(규칙 문서 §1). 횟수 기록 실패는 요청 실패다(규칙 문서 §5).
  - IP당 분당 20회 초과 429는 이 테이블이 아니라 **프로세스 메모리**로 센다(MVP API 인스턴스 1개 전제, 재시작 시 초기화). 다중 인스턴스가 되면 공유 저장소로 옮긴다.
- **보안 이벤트**: `security_event`(Audit 모듈, 규칙 문서 §5). 로그인 실패 등 기업 컨텍스트가 없을 수 있으므로 `company_id` NULL 허용. 컬럼·기록 규칙은 §3.4 (v1.0.8).
- **역할·권한** (v1.0.8, F-05 검수 판단):
  - `role_permission.access_level` `FULL|SUMMARY` — api §3.2 표의 **S**(COMPANY 요약)를 데이터로 표현한다. `/auth/me`의 permissions 항목에 `accessLevel`로 나간다(api §9).
  - `role_permission.scope` CHECK는 **`OWN`·`COMPANY`만**. TEAM은 P1에서 마이그레이션으로 CHECK에 추가한다.
  - 런타임 역할(`crm_app`)은 `role`·`role_permission`에 **쓰기 권한이 없다**(MVP 역할 정의는 시드 고정). **`membership_role` 쓰기는 `crm_app`에 유지**한다(역할 배정, `admin.role.manage`).
  - 소유자 지정·이관·배정에서 **다른 기업 사용자나 없는 사용자를 지정해도 409 `INACTIVE_ASSIGNEE`**로 답한다 — 비활성 사용자와 같은 응답이라 다른 기업·없는 사용자의 존재가 드러나지 않는다(api §6.2).
- `code_value.requires_note`: 손실 사유 "기타"처럼 메모가 필수인 코드를 화면과 서버가 같은 속성으로 판단한다(Frontend §2.6). 표시명은 설정, 코드와 `requires_note`는 시스템 코드셋에서 변경 불가.
- `company`: 테넌트 루트. 기업 컬럼 없음, RLS 적용(`id = current_setting('app.company_id')::uuid`), 런타임 역할은 UPDATE만(§2, v1.0.3).
  - (v1.0.6, F-03 (a9b5147) 수용) 지금은 위 ERD의 **최소 컬럼만** 둔다(`id, name, base_currency, timezone, locale, settings, status`). `status`는 `ACTIVE|INACTIVE`. 공통 감사 컬럼·`version`은 없다 — **기업 설정 변경(PATCH, `If-Match`)을 구현하는 Task에서 `version`과 `updated_at`/`updated_by`를 추가**한다(phase2-foundation-tasks §2 인수 조건). `base_currency → currency` FK는 보류(F-08).
  - (v1.0.7, F-07 (d65a74b)) `CHECK (id <> '00000000-0000-0000-0000-000000000000')` — nil UUID는 만료 멱등 기록 정리 전용 컨텍스트라 실제 기업 ID가 될 수 없다(규칙 문서 §2·§7).
- `company.settings` jsonb: `quotation_validity_days`, 기본 세율 등. 키 목록은 코드에서 스키마로 검증. 시간대는 `company.timezone` 컬럼.
- `number_sequence`: 견적 계보 번호만 결번 없이, 고객·기회 번호는 결번 허용(오너 결정 B-5, 규칙 문서 §8).
- `team`, `team_member`는 P1 기능용으로 테이블만 둔다(B-4).

### 3.2 Customer · Sales · Activity

```mermaid
erDiagram
  account ||--o{ contact : employs
  account ||--o{ account_address : has
  account ||--o{ opportunity : has
  lead }o--o| account : converted_to
  lead }o--o| contact : converted_to
  lead }o--o| opportunity : converted_to
  pipeline ||--o{ pipeline_stage : has
  pipeline_stage ||--o{ opportunity : current
  opportunity ||--o{ opportunity_stage_history : logs
  opportunity ||--o{ opportunity_contact : involves
  contact ||--o{ opportunity_contact : plays
  account ||--o{ activity : about
  lead ||--o{ activity : about
  opportunity ||--o{ activity : about
  opportunity ||--o{ task : about
  lead ||--o{ task : about
  account ||--o{ task : about

  account { uuid id PK; string account_number; string name; string name_normalized; string jurisdiction; string registration_type; string registration_no; string registration_no_normalized; uuid classification_code; string phone; string phone_e164; string website_domain; uuid primary_contact_id "NULL 허용, 같은 고객 소속"; string status "ACTIVE|ARCHIVED"; timestamptz archived_at; uuid owner_user_id; uuid owner_team_id; jsonb custom_fields; int version }
  contact { uuid id PK; uuid account_id FK "생성 후 변경 불가"; string name; string business_email; string email_normalized; string business_phone; string phone_e164; string job_title; string status "ACTIVE|INACTIVE"; uuid owner_user_id; uuid owner_team_id; jsonb custom_fields; int version }
  account_address { uuid id PK; uuid account_id FK; string type "BILLING|SHIPPING|OTHER"; string line1; string city; string postal_code; string country; boolean is_default }
  lead { uuid id PK; string company_name; string contact_name; string email; string phone; uuid source_code; string status "NEW|CONTACTING|QUALIFIED|CONVERTED|DISQUALIFIED"; uuid disqualify_reason_code; string disqualify_note; string conversion_input_hash; jsonb conversion_result; uuid converted_account_id; uuid converted_contact_id; uuid converted_opportunity_id; timestamptz converted_at; uuid owner_user_id; uuid owner_team_id; jsonb custom_fields; int version }
  pipeline { uuid id PK; string name; boolean is_default; boolean is_active }
  pipeline_stage { uuid id PK; uuid pipeline_id FK; string stage_key "QUALIFICATION|PROPOSAL|NEGOTIATION|WON|LOST"; string label; int sort_order; string category "OPEN|WON|LOST"; boolean allows_quote_send; boolean is_active }
  opportunity { uuid id PK; string opportunity_number; string name; uuid account_id FK "생성 후 변경 불가"; uuid primary_contact_id; uuid pipeline_id FK; uuid stage_id FK; string status "OPEN|WON|LOST"; numeric expected_amount; date expected_close_date; uuid last_open_stage_id; timestamptz closed_at; uuid closed_owner_user_id; numeric won_amount; uuid won_quotation_revision_id "FK 없음"; uuid loss_reason_code; string close_note; uuid source_lead_id; uuid owner_user_id; uuid owner_team_id; jsonb custom_fields; int version }
  opportunity_stage_history { uuid id PK; uuid opportunity_id FK; uuid from_stage_id; uuid to_stage_id; string from_status; string to_status; string transition "ADVANCE|REGRESS|WIN|LOSE|REOPEN|TRANSFER"; string reason; uuid loss_reason_code "LOSE 이력의 실패 사유(code_value 복합 FK)"; uuid owner_user_id_snapshot; numeric amount_snapshot; timestamptz changed_at; uuid changed_by }
  opportunity_contact { uuid opportunity_id FK; uuid contact_id FK; string role }
  activity { uuid id PK; string activity_type "CALL|EMAIL|VISIT|MEETING|NOTE"; string subject; text body; timestamptz occurred_at; int duration_min; uuid account_id; uuid contact_id; uuid lead_id; uuid opportunity_id; uuid owner_user_id; uuid owner_team_id; int version }
  task { uuid id PK; string title; text description; timestamptz due_at; boolean due_date_only; timestamptz completed_at; string status "OPEN|DONE|CANCELLED"; string cancel_reason; uuid reopened_from_task_id; uuid account_id; uuid lead_id; uuid opportunity_id; uuid owner_user_id "담당자"; uuid owner_team_id; int version }
```

#### Account·Contact

- **보관** `[DE A1, 인수 기준 A]`: 열린 기회 또는 유효한 최신 견적(DRAFT/PENDING_APPROVAL/APPROVED/SENT이면서 만료 전)이 있으면 409 `ACCOUNT_HAS_OPEN_WORK` + 정리할 거래 목록(권한 범위 안). 보관 후에는 조회·이력·검색(보관 필터)만 허용하고, 신규 담당자·기회·활동 연결, 고객·기존 연락처 편집, 물리 삭제는 차단. 처리 중인 ERP 요청은 기존 참조로 계속 처리. 재활성화는 운영 관리자.
- 보관과 연결 작업의 경합은 `account` 행 잠금으로 막는다(규칙 문서 §3.2). 차단 조건 확인은 `AccountArchiveGuard` 동기 훅(Sales·Quotation 구현).
- **Contact**: 하나의 Account에 속하고 생성 후 소속을 바꿀 수 없다(V-20). **Contact도 자체 소유권(`owner_user_id`)으로 편집 권한을 검사**한다 `[DE A-1]`. 활동·전환·수락 증빙에서 Contact는 같은 Account 소속만 허용 → 복합 FK `(company_id, account_id, contact_id)` 또는 서비스 검증.
- **주요 담당자 `account.primary_contact_id`** (v1.0.9, P3-0a): `uuid NULL` 허용. **같은 고객 소속 Contact만** 지정한다 — 복합 FK `account (company_id, id, primary_contact_id) → contact (company_id, account_id, id)`를 권장한다(contact에 `UNIQUE(company_id, account_id, id)` 필요, 서비스 검증만으로 대신할 수 있으나 DB 제약 우선). `primary_contact_id`가 NULL이면 FK 검사 밖(MATCH SIMPLE). Contact는 Account가 있어야 생기므로 지정은 생성 뒤 `PATCH`(권한 `account.update`)로 하고 지연 제약은 필요 없다. 다른 고객의 담당자면 409 `CONTACT_NOT_IN_ACCOUNT`(api §6.2).
  - 지정된 담당자가 비활성(`INACTIVE`)이 될 때 **NULL로 되돌릴지, 비활성 담당자 지정을 거부할지는 고객 수직 단위(V1, C-01)에서 결정**한다. 되돌리는 방식이면 Contact 상태 변경 트랜잭션이 `account` 행을 갱신하므로 `account`를 `FOR UPDATE`로 잠근다(규칙 문서 T-1).
  - API 응답은 요약 `primaryContact: { id, name }`(api §5).
- **중복 고객** `[DE A2·A3, 인수 기준 A]`
  - 확정 키: `(jurisdiction, registration_type, registration_no_normalized)`. 유형별로 허용된 구분자만 제거하고 선행 0은 유지한다. 허용되지 않은 문자(예: 점)는 422. 예: 하이픈·공백을 허용하는 유형이면 `001-234`와 `001 234`는 `001234`로 충돌하고 `1234`와는 다르다.
    `UNIQUE(company_id, jurisdiction, registration_type, registration_no_normalized) WHERE registration_no_normalized IS NOT NULL` — 보관 고객 포함. 확정 키 중복은 권한과 관계없이 생성을 막는다.
  - 유형별 정규화 함수는 코드 레지스트리로 관리. MVP는 최소 `KR`/`BRN` 1종 (V-08).
  - 동시 등록에서 유일 제약 위반이 나면 **세이브포인트로 되돌린 뒤** 충돌 상대를 조회해 응답 형태를 정한다. 제약 이름 → 오류 코드 매핑표를 둔다 (V-08).
  - 후보 신호: `name_normalized`, 동일 `website_domain`(공용 도메인 제외 목록), `phone_e164`, 같은 고객 안의 동일 이메일.
  - **응답 형태** (PM 조정 1, DE 기준):
    - 접근 가능한 후보: 표시명·고객 코드·활성 여부·일치 신호 유형만.
    - 접근 제한 후보(다른 담당자의 보관 고객 포함): **개별 행도 건수도 반환하지 않는다.** `restrictedMatch: true` 하나와 일반 안내 문구, 요청 참조만. 이름·ID·연락처·신호 유형·소유자는 본문에도 넣지 않는다. v0.2의 `restricted: true` 항목 배열은 삭제.
    - 약한 후보만 있으면: 기존 고객 연결 또는 사유 입력 후 생성(`duplicateOverrideReason`, Audit). 제한된 약한 후보는 운영 관리자 확인 후 진행.
  - 병합은 P2.

#### Lead

- 상태 `[DE B1, Frontend 규칙 3]`: `NEW → CONTACTING → QUALIFIED → CONVERTED`(종결). **NEW → QUALIFIED 직접 이동은 차단**(반드시 CONTACTING을 거친다). NEW/CONTACTING/QUALIFIED → `DISQUALIFIED`(사유 필수). DISQUALIFIED → CONTACTING은 영업 관리자 + 사유.
- (v1.0.14, V2-BE 구현 기준) **상태 이력은 `audit_log`로 남긴다** — 전이마다 감사 기록(상태 [이전, 이후] + 사유), Lead 전용 상태 이력 테이블은 두지 않는다. 생성 시 필수 항목은 **회사명(`company_name`)뿐**이다.
- **전환** `[DE B2, 인수 기준 B]`: QUALIFIED만. 한 트랜잭션에서 Account(재사용/신규) · Contact(재사용/신규) · Opportunity 생성 + Lead CONVERTED + 링크 + 이력. 재사용하는 고객·연락처의 기존 값은 갱신하지 않는다. 실패 시 전체 롤백.
  - 잠금: `lead FOR UPDATE` → 재사용 고객 `account FOR SHARE` (규칙 문서 §3.2).
  - **업무 멱등** (V-13, 규칙 문서 §7): 정규화된 전환 입력의 해시를 `conversion_input_hash`에, 결과 ID를 `conversion_result`에 저장. 이미 전환된 Lead에 같은 입력이 오면 첫 결과를 200으로 반환(권한 재검사), 다른 입력이면 409 `ALREADY_CONVERTED` + 권한 안의 결과 링크. 키가 달라도 입력이 같으면 200이다. 기본값은 첫 요청에서 확정해 저장한다.
  - 활동은 Lead에 그대로 두고, 기회 타임라인은 `opportunity_id = X OR lead_id = X.source_lead_id`로 조회.

#### Activity·Task

- 활동 연결: 명시적 nullable FK 4개 + `CHECK (num_nonnulls(account_id, contact_id, lead_id, opportunity_id) >= 1)`. 기회에 연결하면 `account_id`도 채운다(기회의 고객은 바뀌지 않으므로 사본이 어긋나지 않음, V-20).
- 정렬 `[DE 인수 기준 C]`: 타임라인은 `occurred_at DESC, id ASC`, 예정 작업은 `due_at ASC, id ASC`.
- **활동 조회 범위** (V-06, `[DE 인수 기준 G]`): 영업 담당자는 ① 자기 소유 활동, ② **자기 소유(OWN 범위) 기회·Lead에 연결된 활동**만 본다. 공유 조회로만 보이는 Account는 근거가 되지 않는다. 즉 다른 담당자의 고객 화면을 열어도 그 고객의 남의 활동은 보이지 않는다. 영업 관리자는 COMPANY.
- **Task** `[DE C2, 인수 기준 C, Frontend 규칙 6]`
  - 기한: 날짜만 입력하면 `due_at` = 다음 날 00:00(기업 시간대)의 UTC, `due_date_only=true`. 시각을 입력하면 그 시각. 예: Asia/Seoul 11월 29일 기한 → 11월 30일 00:00 KST부터 지연.
  - 지연 = `status='OPEN' AND now >= due_at`(앱 주입 시각). 응답에 서버가 계산한 `isOverdue`와 기한 구간(`OVERDUE|TODAY|THIS_WEEK|LATER`)을 넣고, 같은 구간 필터를 제공한다(Frontend §4-2).
  - 완료(서버 완료 시각 필수)·취소(사유 필수, 완료 시각 공란)는 종결. 다시 해야 하면 원본 참조(`reopened_from_task_id`)를 남긴 새 Task.
  - 권한: 영업 담당자는 **본인 담당 열린 Task의 기한만 변경**할 수 있다. 재배정은 영업 관리자. 비활성 membership에는 배정 불가(membership 행 잠금, 규칙 문서 §3.2).

#### 영업기회

- 단일 파이프라인, 고정 단계 키 5개. 관리자는 OPEN 단계의 표시명·순서만 바꾼다 (ADR-007).
- `(stage_id, status)` → `pipeline_stage(id, category)` 복합 FK로 상태와 단계 범주의 일치를 DB가 강제 (V-20).
- 전이표 `[DE 인수 기준 B]`:

| 현재 | 허용 전이 | 조건 |
|---|---|---|
| 진행(OPEN) | 다른 활성 진행 단계 | 담당 영업 또는 영업 관리자. 역행은 사유 필수 |
| 진행 | LOST | 같은 권한. 손실 사유 필수(`requires_note` 코드는 메모 필수). 유효 미결 견적 처리(아래) |
| 진행 | WON | 견적 수락 명령으로만 |
| LOST | 진행 단계로 재개 | **영업 관리자** + 사유. 기본 복귀 단계 = `last_open_stage_id`. 그 단계가 비활성이면 관리자가 활성 진행 단계를 지정(`targetStageId`) |
| WON | 없음 | 거부. 운영 예외는 별도 기록 |

- **Lost와 열린 견적** `[DE A-4, Frontend 규칙 2]`: Lost 명령은 `OpportunityLoseHook`(Quotation 구현)을 같은 트랜잭션에서 호출한다.
  - 유효한 최신 DRAFT → 자동 WITHDRAWN(사유: 기회 Lost 참조, 행위자 기록).
  - 유효한 PENDING_APPROVAL/APPROVED/SENT → 요청에 `withdrawQuotation: { reason }`이 있으면 **같은 트랜잭션에서 철회 후 Lost**(한 다이얼로그, 사유·감사는 각각 기록, 함께 저장). 없으면 409 `OPEN_QUOTATION_EXISTS`.
  - 만료된 버전은 규칙 문서 §6과 아래 만료 규칙대로 기록만 한다.
  - Lost가 실패하면 DRAFT 단독 철회도 남지 않는다(같은 트랜잭션).
- **견적 작성·발송 단계 조건** `[DE Frontend 규칙 4]`: 활성 진행 단계면 견적 작성·개정·승인 요청 가능. **발송만** `allows_quote_send=true`(제안·협상) 단계에서 가능.
- **이관** (V-26): 기회·Lead·Account의 소유자 변경은 `transfer` 행위로만(영업 관리자). 기회 이관은 `OpportunityOwnerChangedHook`으로 견적 소유자를 함께 바꾼다. 종료된 기회를 이관해도 실적은 `closed_owner_user_id`에 남는다 `[DE 인수 기준 F]`.
- 종료 시 `closed_at`(서버 기록 시각), `closed_owner_user_id`. 재개 시 null로 되돌리고 history에 남김.
- 모든 전이: 조건부 갱신 + 잠금표 + history + Audit.

### 3.3 Catalog · Quotation

```mermaid
erDiagram
  product }o--|| unit_of_measure : sold_in
  product }o--o| tax_rate : default_tax
  opportunity ||--o| quotation : has
  quotation ||--|{ quotation_revision : versions
  quotation_revision ||--|{ quotation_line : contains
  quotation_revision ||--o{ quotation_status_history : logs
  product ||--o{ quotation_line : referenced_by

  product { uuid id PK; string code; string name; string type "GOODS|SERVICE"; uuid uom_id FK; numeric base_price; uuid default_tax_rate_id FK; boolean is_active; boolean is_sellable; string master_source "CRM|ERP"; jsonb custom_fields; int version }
  quotation { uuid id PK; string quote_number; uuid opportunity_id FK "UK, 변경 불가"; uuid account_id FK "변경 불가"; uuid contact_id; int latest_revision_no; uuid accepted_revision_id; string latest_status; timestamptz latest_expires_at; numeric latest_subtotal; numeric latest_grand_total; uuid owner_user_id; uuid owner_team_id; int version }
  quotation_revision { uuid id PK; uuid quotation_id FK; int revision_no; uuid copied_from_revision_id; string status; string currency; date valid_until; timestamptz expires_at; numeric subtotal; numeric tax_total; numeric grand_total; string rounding_mode; string tax_calc_mode; text terms; uuid created_by; uuid submitted_by; timestamptz submitted_at; uuid decided_by; timestamptz decided_at; string decision_reason; timestamptz sent_at; string sent_channel; uuid sent_recorded_by; uuid accepted_contact_id; string acceptance_channel; string acceptance_channel_note; string acceptance_evidence_ref; timestamptz customer_accepted_at; timestamptz accepted_recorded_at; uuid accepted_recorded_by; string acceptance_input_hash; timestamptz expired_effective_at; timestamptz expired_recorded_at; string close_reason; int version }
  quotation_line { uuid id PK; uuid revision_id FK; int line_no; uuid product_id FK; string product_code; string product_name; string description; string uom_code; numeric quantity; numeric unit_price; numeric discount_rate; numeric line_net; numeric tax_rate; numeric line_tax }
  quotation_status_history { uuid id PK; uuid revision_id FK; string from_status; string to_status; string reason; uuid actor_user_id; timestamptz effective_at; timestamptz recorded_at }
```

#### 계보·버전

- 기회당 계보 1개(`UNIQUE(company_id, opportunity_id)`), 두 번째 계보 생성은 기존 계보를 안내하며 거부 `[DE A-5]`. 계보당 유효 버전 1개, 수락 1개.
- 저장 상태 기준 부분 유일 인덱스: `UNIQUE(company_id, quotation_id) WHERE status IN ('DRAFT','PENDING_APPROVAL','APPROVED','SENT','ACCEPTED')`. 새 개정을 만들 때는 같은 트랜잭션에서 기존 버전을 먼저 종결(WITHDRAWN/EXPIRED 기록)하고 flush한 뒤 삽입한다 (V-24).
- `UNIQUE(company_id, quotation_id, revision_no)`.
- DRAFT만 내용 수정. **라인 저장은 개정 단위 일괄 교체**(`PUT .../revisions/{n}/lines`, 개정 `version` 1 증가)다 (V-05, Frontend §4-3).
- **목록용 파생 값** (v1.0.9, P3-0a): `quotation`의 `latest_revision_no`·`latest_status`·`latest_expires_at`·`latest_subtotal`·`latest_grand_total`은 최신 개정의 사본이다. `latest_subtotal`·`latest_grand_total`은 `numeric(19,4)`(§1.2 문서 금액, 통화 자릿수로 반올림된 값)이고, **`latest_status`와 같은 트랜잭션에서 함께 갱신**한다 — 새 개정 생성·라인 일괄 교체(합계가 바뀌는 저장)·상태 전이. 통화는 최신 개정의 `currency`(= 기업 기준 통화, §1.2)를 쓴다. 원본은 `quotation_revision`이고 파생 값은 목록·패널 표시용이다. 파생 값을 갱신하는 명령은 잠금 순서(규칙 문서 §3.1, `… → quotation → quotation_revision`)대로 `quotation`을 `FOR UPDATE`로 잡는다 — 발송처럼 규칙 문서 표에 `quotation_revision`만 적힌 명령도 `latest_status`를 바꾸므로 같다(`FOR SHARE`로 잡고 갱신 금지, T-1). API 필드는 `latestSubtotal`·`latestGrandTotal`(api §5).

#### 상태 전이 — `[DE D2·D3, 인수 기준 D]` 기준 단일본 (V-09, PM 조정 6)

```mermaid
stateDiagram-v2
  [*] --> DRAFT
  DRAFT --> PENDING_APPROVAL: submit (작성자, 유효일 이내 — 아니면 422, 비활성 품목 없음)
  DRAFT --> WITHDRAWN: withdraw (견적 소유자, 사유) / 기회 Lost 자동
  PENDING_APPROVAL --> APPROVED: approve (영업 관리자, 제출자 본인 불가)
  PENDING_APPROVAL --> REJECTED: reject (영업 관리자, 사유, 제출자 본인 불가)
  PENDING_APPROVAL --> WITHDRAWN: withdraw (견적 소유자, 사유)
  APPROVED --> SENT: send (만료 전, 기회 단계 allows_quote_send)
  APPROVED --> WITHDRAWN: withdraw (견적 소유자, 사유)
  SENT --> ACCEPTED: accept (증빙, 만료 전)
  SENT --> DECLINED: decline (quotation.accept 권한, 사유)
  SENT --> WITHDRAWN: withdraw (견적 소유자, 사유)
  PENDING_APPROVAL --> EXPIRED: 만료 후 첫 변경 명령에서 기록
  APPROVED --> EXPIRED: 〃
  SENT --> EXPIRED: 〃
  ACCEPTED --> [*]
```

- **철회 주체** (v1.0.14, V6-BE 구현 기준): `withdraw`는 **견적 소유자** — 권한 `quotation.withdraw` + 행 범위(영업 담당자 OWN, 영업 관리자 COMPANY). 대상 DRAFT·PENDING_APPROVAL·APPROVED·SENT. 견적 소유자는 기회 소유자를 따르고 이관 시 새 소유자다(ADR-013). 작성자·제출자 여부로 판단하지 않는다. 고객 거절 `decline`은 권한 `quotation.accept`(같은 행 범위).
- 새 개정: `REJECTED/WITHDRAWN/DECLINED/EXPIRED` 버전에서 복사해 새 DRAFT. `SENT`에서 즉시 개정 = WITHDRAWN + 새 DRAFT를 한 트랜잭션으로.
- 자기 결정 금지: `CHECK (decided_by IS NULL OR decided_by <> submitted_by)` — **승인과 반려 모두** 적용 (V-09). 제출자는 반려 대신 철회를 쓴다.
- **DRAFT와 만료 (확정, DE 동의 + Backend T-5)**: DRAFT → EXPIRED 전이는 없다. 유효일이 지난 DRAFT는 DRAFT 그대로 두고 `valid_until`을 고쳐 다시 쓴다(새 개정 불필요). 만료 검사는 **제출(submit) 시점**에 한다 — `now >= expires_at`이면 422 `VALID_UNTIL_PASSED`(입력을 고치면 해결되므로 422, 만료 이력은 남기지 않음). 목록·보관 차단 판정에서 유효일이 지난 DRAFT는 "유효한 미결 견적"이 아니다.

#### 만료 — 시각 저장 (V-10, `[DE A-7, 인수 기준 D]`)

- `expires_at` = (`valid_until` + 1일) 00:00, 기업 시간대 → UTC. `valid_until`을 저장할 때 함께 계산해 저장한다. 기업 시간대를 나중에 바꿔도 이미 저장된 값은 바뀌지 않는다.
- **유효 상태** `effective_status` = 저장 상태가 PENDING_APPROVAL/APPROVED/SENT이고 `now >= expires_at`이면 `EXPIRED`, 아니면 저장 상태. 목록·필터·집계·검증이 이 한 식을 공유한다(기업 설정 조인 불필요). 목록용으로 `quotation.latest_expires_at`도 둔다.
- 조회는 만료로 표시만 하고 기록하지 않는다. 만료된 최신 버전에 **첫 변경 명령**(승인·반려·발송·수락·철회·새 개정·기회 Lost — 대상은 PENDING_APPROVAL·APPROVED·SENT, DRAFT 제외)이 오면 만료를 한 번 영속화한다: 상태 EXPIRED, `expired_effective_at = expires_at`, `expired_recorded_at = now`. 업무 전이는 거부하고 만료 기록만 커밋한다(규칙 문서 §5 방식 A). 동시에 여러 명령이 와도 조건부 갱신으로 만료 이력은 1건 `[DE A-7]`.
- 새 개정·Lost처럼 만료본을 정리하고 계속 진행하는 명령은 같은 트랜잭션에서 만료 기록 후 진행한다.
- 승인·수락 뒤에 과거 날짜를 입력해 유효성을 되살릴 수 없다.

#### 수락 — `[DE D2·D6, 인수 기준 D]`, PM 조정 5

- 필수 입력: 해당 고객의 활성 담당자 ID, 채널(EMAIL/SIGNED_DOCUMENT/PURCHASE_ORDER/OTHER, OTHER는 사유), **실제 수락 시각**(`customer_accepted_at`, `sent_at` 이상·서버 현재 이하), 증빙 참조(MVP는 문서 번호·URL 문자열, 오너 결정 B-2).
- 서버 기록: `accepted_recorded_at`(Clock), `accepted_recorded_by`(인증 사용자).
- **유효기간 판정과 기간 집계는 서버 기록 시각을 쓴다**(V-11, DE 동의로 확정). 기록 시각은 소급할 수 없으므로 마감된 기간의 실적이 사후에 바뀌지 않는다. 기회 `closed_at`도 기록 시각. 실제 수락 시각은 표시·증빙용이다.
- 증빙은 **참조 문자열만**(오너 결정 B-2). 파일 업로드·저장소는 MVP 범위 밖. 보존 1년(DE-1)은 문자열 값 기준.
- 누락·다른 고객의 담당자·형식이 틀린 참조·시각 경계 위반이면 필드별 422, Accepted·Won·요청 세 가지 모두 생성하지 않음.
- **수락 트랜잭션** (원자적, `[DE D6, S12]`): 잠금 `opportunity → quotation → quotation_revision` → 업무 멱등 검사(`acceptance_input_hash`) → 개정 ACCEPTED → `quotation.accepted_revision_id` → `sales.public.mark_won(...)`(기회 WON, `won_amount = subtotal`, `won_quotation_revision_id`) → `integration_request` 생성(상업 스냅샷 고정, `event_id` 고정) → Outbox `crm.quotation.accepted` → 상태 이력·Audit. `crm.sales_order.requested`는 Outbox에 넣지 않는다(전달 경로는 integration_request 하나, V-16).
  - (v1.0.5, F-09 (05398a6)) **`integration_request`·Outbox 기록 경로**: Quotation은 Integration을 import하지 않는다(architecture §4.3). Quotation이 `quotation.public`에 선언한 도메인 이벤트 `QuotationAccepted`(수락 버전 ID, 상업 스냅샷 생성에 필요한 값)를 동기 훅 `QuotationAcceptedHandler`로 호출하고, **Integration의 훅 구현**이 같은 트랜잭션에서 `integration_request`와 Outbox `crm.quotation.accepted`를 삽입한다(rules §4). 이 훅은 필수(미등록 시 앱 시작 실패)이고, 훅이 예외를 내면 수락 트랜잭션 전체가 롤백된다(`[DE D6]` 원자성).
- 같은 버전에 같은 입력으로 다시 수락 → 첫 결과 200. 다른 입력 → 409 `ALREADY_ACCEPTED`.
- 연동 실패는 ACCEPTED/WON을 되돌리지 않는다.

#### 스냅샷·품목

- 라인은 카탈로그 ID + 코드·명칭·단위·단가·할인·세율 스냅샷. 비활성 품목이 있는 DRAFT는 제출 거부(422 `INACTIVE_PRODUCT`). 카탈로그 밖 자유 입력 라인은 MVP 불허.

### 3.4 Integration · Audit

```mermaid
erDiagram
  integration_request ||--o{ integration_attempt : tries
  outbox_event { uuid id PK "event_id"; string event_type; int event_version; string aggregate_type; uuid aggregate_id; int aggregate_version; string idempotency_key; uuid correlation_id; uuid causation_id; jsonb payload; string status "PENDING|PROCESSING|SENT|FAILED|DEAD"; int attempts; timestamptz next_attempt_at; timestamptz claimed_at; timestamptz claim_expires_at; text last_error; timestamptz occurred_at; timestamptz sent_at }
  integration_request { uuid id PK; string request_type "SALES_ORDER"; string target_system "ERP"; string target_id; uuid source_revision_id; string idempotency_key; uuid event_id "고정"; jsonb commercial_snapshot "불변"; string commercial_snapshot_hash; string status "PENDING|PROCESSING|SUCCEEDED|RETRYABLE_FAILURE|ACTION_REQUIRED"; string action_code; jsonb action_detail; int auto_attempts; timestamptz next_attempt_at; timestamptz claimed_at; timestamptz claim_expires_at; string external_order_ref; boolean is_mock; int version }
  integration_attempt { uuid id PK; uuid request_id FK; int attempt_no; string trigger "AUTO|MANUAL_RESUME"; jsonb resolved_mapping; timestamptz started_at; timestamptz finished_at; string result "ACCEPTED|DUPLICATE|RETRYABLE_ERROR|PERMANENT_ERROR|ACTION_REQUIRED|CLAIM_EXPIRED"; text error; uuid trace_id }
  external_ref { uuid id PK; string system "ERP|MES|WMS"; string target_id; string entity_type "CUSTOMER|PRODUCT|SALES_ORDER"; uuid entity_id; string external_id; string external_code; string external_uom; timestamptz linked_at; uuid linked_by }
  inbox_message { uuid id PK; string source; string message_id; string message_type; jsonb payload; string status "RECEIVED|PROCESSED|FAILED|IGNORED"; text last_error; timestamptz received_at; timestamptz processed_at }
  idempotency_record { uuid id PK; uuid user_id; string idem_key; string request_hash; string status "IN_PROGRESS|COMPLETED"; int response_status; jsonb response_body; jsonb response_headers "ETag·Location만"; string resource_ref; timestamptz expires_at }
  mock_erp_order { uuid id PK; string idempotency_key; string order_ref; string commercial_snapshot_hash; timestamptz created_at }
  audit_log { uuid id PK; timestamptz occurred_at; uuid actor_user_id; string actor_type "USER|SYSTEM|INTEGRATION"; string action; string entity_type; uuid entity_id; jsonb changes; jsonb context; string trace_id }
  security_event { uuid id PK; uuid company_id "NULL 허용"; uuid user_id "계정이 있을 때"; string email_hmac "login_throttle 키와 같음"; string email_masked; string event_type; string outcome; string ip; string trace_id; jsonb detail; timestamptz occurred_at }
```

- `outbox_event`: `UNIQUE(company_id, event_type, idempotency_key)` (V-01). 알림성 이벤트 전용(`crm.customer.*`, `crm.quotation.accepted`).
- `integration_request`: 수주 요청의 **유일한 전달 큐이자 업무 상태** (V-16). `UNIQUE(company_id, request_type, idempotency_key)`, 키 = 수락 버전 ID. **상업 스냅샷**(고객·라인·금액·조건)은 불변이고 해시 대상이다. **매핑(ERP 고객·품목·단위 ID)은 스냅샷에 넣지 않고 전달 시점에 `external_ref`에서 조회**해 `integration_attempt.resolved_mapping`에 남긴다 (V-17, `[DE 인수 기준 D/E]`).
- `external_ref`: `UNIQUE(company_id, system, target_id, entity_type, external_id)`, `UNIQUE(company_id, system, target_id, entity_type, entity_id)`. 품목은 Item + UOM 조합.
- `idempotency_record`: `UNIQUE(company_id, user_id, idem_key)`, 24시간 보존 (규칙 문서 §7).
  - (v1.0.6, F-07 (733627d)) `response_headers jsonb`: 재생 때 복원할 헤더 — **`ETag`·`Location`만** 저장한다(`Set-Cookie` 등 저장 금지). 정리 인덱스 `(company_id, expires_at)`.
  - (v1.0.6) 일반 기업 테이블 RLS + **`crm_worker` 전용 SELECT·DELETE 정책 `USING (expires_at < now())`**. Worker가 기업 컨텍스트 없이 만료 행만 보고 일 1회 작은 묶음으로 삭제한다. `now()`는 보존 정리 예외(규칙 문서 §6·§7).
- `mock_erp_order`: `UNIQUE(company_id, idempotency_key)` — Mock도 키당 주문 1건.
- `audit_log`: append-only, `company_id NOT NULL`. `security_event`는 별도(규칙 문서 §5).
- `security_event` (v1.0.8, F-06·F-06b 검수 판단):
  - **추가 전용** — 런타임 역할의 UPDATE·DELETE 권한 회수. `outcome`(결과)·`trace_id`(요청 참조) 컬럼을 둔다.
  - **이메일 원문 저장 안 함** — v1.0의 `email_attempted`를 대체한다. 계정이 있으면 `user_id`, 입력 이메일은 `email_hmac`(`login_throttle` 키와 같은 정규화·같은 HMAC — 같은 입력이면 값이 같다)과 `email_masked`(로컬부 앞 2자 + `***` + `@도메인`, 예 `ab***@example.com`. 로컬부가 2자 이하면 앞 1자만 — F-06c)만 저장한다. 근거: `docs/project/tasks/F-06b.md`(Architect 2026-12-01 결정).
  - F-06 구현은 iam 이벤트 필드에 맞춰 `reason`·`session_id`·`actor_user_id`도 둔다(위 ERD는 구조 결정에 필요한 컬럼만).
  - 기록 위치·기록 실패 처리는 규칙 문서 §5 "`security_event` 기록 규칙".
- `inbox_message`: Inbound는 MVP 범위 밖, 계약만 정의. `UNIQUE(company_id, source, message_id)`.

#### 큐 테이블 NULL·인덱스 규칙 (v1.0.3, F-02 (a23e9e6) 검수 판단)

| 구분 | 컬럼 | NULL |
|---|---|---|
| 업무 필수값 | 공통 컬럼(`company_id`, `created_at` 등), `integration_request`의 `request_type`·`target_system`·`target_id`·`source_revision_id`·`idempotency_key`·`event_id`·`commercial_snapshot`·`commercial_snapshot_hash`·`status`·`auto_attempts`·`is_mock`, `outbox_event`의 `event_type`·`event_version`·`aggregate_type`·`aggregate_id`·`idempotency_key`·`payload`·`status`·`attempts`·`occurred_at` | NOT NULL |
| 점유 기준 | `next_attempt_at` | **NOT NULL** — 생성 시 생성 시각(Clock)으로 채운다 |
| 처리 상태값 | `claimed_at`, `claim_expires_at`, `external_order_ref`, `action_code`, `action_detail`, `last_error`, `sent_at` | NULL 허용 |

- `next_attempt_at`을 NOT NULL로 두는 이유: 점유 쿼리가 `next_attempt_at <= :now` 한 조건으로 끝나고 부분 인덱스를 그대로 쓰게 하기 위해서다(`IS NULL OR …` 분기 없음). SUCCEEDED·SENT 등 종결 상태는 부분 인덱스에서 빠지므로 값이 남아도 무방하다. (F-02 a23e9e6의 마이그레이션 0003은 NULL 허용이므로 후속 마이그레이션으로 고친다 — phase2-foundation-tasks §2 F-02.)
- **Worker 점유 인덱스**: `(status, next_attempt_at)` 부분 인덱스 `WHERE status IN (처리 대상 상태)`. `company_id`가 선두가 아닌 유일한 허용 인덱스이며(규칙 문서 §1·§9), 규약 검사(`schema_conventions`)의 이름 단위 허용 목록에 올린다. 유일 제약은 위대로 `company_id`를 포함하고, 화면·API의 기업 범위 조회 인덱스는 `company_id` 선두다.
- `integration_request.source_revision_id → quotation_revision` 복합 FK는 PHASE 3 견적 수직 단위에서 건다(보류 FK).
- **Worker 점유 권한** (v1.0.6, F-03 (a9b5147)): `crm_worker`는 큐 테이블에서 교차 기업 SELECT·UPDATE 정책을 갖고(`USING (true)` — 컨텍스트를 설정해도 큐 테이블은 모든 기업 행이 보임), UPDATE는 **컬럼 권한으로 `id`·`company_id` 제외**다. 큐 테이블에 컬럼을 추가하는 마이그레이션은 `enable_worker_claim()`을 다시 호출해 권한을 맞추고, `rls_check`가 검사한다(규칙 문서 §1).
- (v1.0.7) `next_attempt_at` NOT NULL은 F-02b (100d208)에서 반영됨 — NOT NULL, 기존 NULL은 `created_at`으로 채움(마이그레이션 0005, phase2-foundation-tasks §2 F-02b 결과).

## 4. 사용자 정의 필드 (ADR-006)

MVP는 `custom_fields jsonb` 컬럼만 예약한다. 정의 테이블(`custom_field_definition`)·API·`cf.*` 필터·화면은 P2.

## 5. 대시보드 집계 정의 — `[DE F1~F3, 인수 기준 F]`

| 지표 | 정의 |
|---|---|
| 파이프라인 건수·금액 | 접근 가능한 OPEN 기회의 고유 개수, `expected_amount` 합 |
| 단계별 건수·금액 | 현재 `stage_id`별 — **영업기회 목록과 같은 필터·같은 조회 함수**(Frontend §2.5) |
| Won 건수·금액 | `status=WON`, `closed_at` ∈ [from, to), 금액 = `won_amount` |
| Lost 건수 | `status=LOST`, `closed_at` ∈ [from, to). 재개된 건은 현재 OPEN이라 자동 제외 |
| 성공률 | Won / (Won + Lost), 분모 0 → `null` |
| 담당자별 실적 | 종료 지표를 `closed_owner_user_id` 기준으로 |
| 고객 현황 | 활성 고객 수(현재), 기간 내 신규 등록 수 |
| 견적 현황 | 계보별 최신 버전의 **유효 상태**(`effective_status`) 건수(현재 스냅샷, 날짜 필터 미적용), 기간 내 수락 수(`accepted_recorded_at`) |

- 기간: 기업 시간대 [시작, 종료). 경계는 앱이 계산해 UTC로 바인드.
- 집계 API는 목록과 같은 필터 파라미터(범위, 담당자, 예상 수주일, 검색어)를 받는다. 데이터 범위도 동일 적용.
- 응답에 `asOf`와 지표 정의 코드. 저장이 끝난 뒤 같은 필터로 처음 새로고침한 조회에 반영(실시간 OLTP 쿼리).
- DE의 11월 예시(기회 X·Y·Z)를 집계 테스트 fixture로 그대로 쓴다.

## 6. 미확인·남은 일

- [미확인] 한국 부가세 실무와 라인 반올림 정책의 일치 여부 — 오너가 D-9를 승인했으므로 MVP 정책은 확정, 실무 일치는 정보로만 남김.
- (해소, v1.0.2) ISO 4217 자릿수, Python Decimal 기본 정밀도, PostgreSQL RLS·잠금 모드·UUIDv7 동작 → F-01에서 확인됨(tech-facts-verification.md (8362723)). RLS를 런타임 역할로 직접 접속해 검증하는 일은 F-03.
- (해소) 만료된 DRAFT 처리, 기간 내 수락 집계 기준 시각 — DE 동의.
- 등록번호 유형별 정규화 규칙 목록(최소 KR/BRN) → DE 최종본(P1-02)에서 확인.
