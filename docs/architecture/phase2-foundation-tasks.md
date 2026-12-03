# CHZ CRM — PHASE 2 Foundation Task 선행·인수 조건 (Architect 검토)

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect). 마감 조정: Backend 최종 대조 §10.5 M-1~M-4·선택 반영, Frontend FE-03 5분할·FE-05 반영.
- v1.0.8 · 2026-12-02 · PHASE 2 검수 판단 일괄 반영(DOC-P2) — F-02c(마이그레이션 트랜잭션 안 호출), F-04(이메일 기준 `login_throttle`·IP 제한·CSRF·활성 재확인), F-05(live-contract CI 필수·운영 문서 경로·역할 테이블 쓰기 범위), F-06(`security_event` 기록 규칙·감사 행위 목록), FE-03b(필터 = `ListSpec` 자동 생성, 오류 코드 OpenAPI 열거 후속), FE-03d(큐·작업면 → 레코드 상세 틀·서랍), §4 뒤 PHASE 3 수직 단위 공통 인수 조건. 근거: F-02c, F-04, F-04b, F-05, F-06, F-06b, F-08, FE-03b, FE-03d.
- v1.0.1 · 2026-11-30 · FE-02 빌드 확인 반영
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — F-01 Compose·헬스·오류 필드(설계 이탈 수용), F-02 `SET LOCAL` 위치, F-03 기준 6·9 판정과 정책 식 검사, F-07 If-Match·422 코드 매핑·필터 선언 방식, §3 확인 결과. 근거: tech-facts-verification.md (8362723), F-01 구현 be72aac.
- v1.0.3 · 2026-11-30 · F-02 검수 판단 반영 — F-02 설계 이탈 5건 수용·결과, 보류 FK 목록, `next_attempt_at` NOT NULL 후속, 큐 점유 인덱스 예외 목록, F-03 시드 경로·`company` 정책 검사·정적 검사 조건, F-04 `company` 테이블·로그인 순서, F-09 정적 검사 게이트 조건. 근거: F-02 (a23e9e6).
- v1.0.5 · 2026-11-30 · F-09 검수 판단 반영 — F-06 audit → iam 계약 조정, F-09 결과(의존 = 상류 전체, 레이어 규칙, 훅 등록 지점·필수 판정, CI 프론트엔드 단계·이미지 접두사), §4 PHASE 3 착수 조건(F-03 판정 + 수락 경로 결정 반영). 근거: F-09 (05398a6).
- v1.0.6 · 2026-12-01 · F-03 RLS 판정·F-07 검수 판단 반영 — F-02b(F-02 후속: `next_attempt_at` NOT NULL 미반영 확인, Compose `shm_size`), 보류 FK 목록(`company_id → company` 완료, `company.base_currency` 추가, 추가 방식), F-03 결과(도입 판정·설계 이탈 수용·후속 인수 조건), F-04 `company` 선행 반영, F-07 결과(설계 이탈 수용·잠정값 확정·rebase 인수 조건), F-09 정적 검사 조건 정리, §4 조건 1 충족. 근거: F-03 (a9b5147), F-07 (733627d).
- v1.0.7 · 2026-12-01 · F-07 nil 정리 컨텍스트·F-02b 판단 — F-02b 결과(`next_attempt_at` NOT NULL, 점유 부분 인덱스 2개, 규약 검사, `shm_size` 256mb), F-02c 신규(`enable_worker_claim()` 멱등화), F-07 정리 방식 보완(nil UUID 정리 컨텍스트·안전장치), §4 조건 3 추가. 근거: F-07 (d65a74b), F-02b (100d208).
- 대상: 통합 계획 v1 [`integrated-plan.md`](../project/integrated-plan.md) §5의 F-01~F-09, FE-01~FE-04 (PM 작성). 이 문서는 각 Task의 선행 관계가 설계와 맞는지 확인하고, 설계 기준의 인수 조건을 붙인다. 작업 분할·담당·단위 수는 PM·Backend·Frontend 소관이라 바꾸지 않았고, 선행 관계는 **조정 제안**으로만 적었다.
- 설계 근거 약칭: rules = transaction-and-consistency-rules.md, dm = data-model.md, api = api-conventions.md, ic = integration-contract.md.

## 1. 선행 관계 검토 결과

| Task | 계획의 선행 | 판정 | 조정 제안 |
|---|---|---|---|
| F-01 | P1-05 | 맞음 | — |
| F-02 | F-01 | 맞음 | — |
| F-03 RLS 스파이크 | F-02 | **확정 (Backend 선택)** | 2개 기업·사용자 **최소 시드를 F-03 안에 포함**(F-08 비의존). 큐 테이블 2개(`integration_request`·`outbox_event`) 정의는 **F-02**에서 |
| F-04 인증·membership | F-02 | 맞음 | `security_event` 기록(로그인 실패)이 인수 조건에 있으므로 **F-06과 같이 가거나 F-06 이후**. 병렬이면 F-04는 기록 호출 지점만 두고 F-06에서 연결 |
| F-05 RBAC 교차 테스트 | F-04 | **보완 필요** | **F-03 판정 이후**에 최종 실행해야 한다. 교차 테스트는 RLS 적용 여부에 따라 기대 동작(오류 vs 0행)이 다르다. 제안: F-05 선행에 F-03 추가(구현은 병렬 가능, 최종 실행·인수만 F-03 뒤). 2개 기업 시드가 필요하므로 F-08도 선행 |
| F-06 Audit·security_event | F-02 | 맞음 | 보조 커넥션 풀은 **F-01**에서 만들고 F-06은 사용만 (Backend 선택). "거부+커밋" 결과 타입은 **F-02**로 이동(M-2) |
| F-07 If-Match·멱등·목록 파서 | F-01 | **확정: 선행 F-02** (Backend 선택) | 나누지 않고 한 Task로, 선행만 F-02로 바꾼다(`idempotency_record`가 `company_id`·RLS 대상) |
| F-08 기준 정보·채번·시드 | F-02 | 맞음 | 보조 풀은 F-01에 있으므로 순서 문제 없음 |
| F-09 import-linter·동기 훅·CI | F-01 | 맞음 | 동기 훅 등록 구조(composition root)만. 실제 훅 구현은 PHASE 3 각 모듈 |
| FE-01 정적 목업 | P1-03 | 맞음 | **다크 모드 포함(U-3)** — 라이트·다크 두 벌 |
| FE-02 프론트 골격·빌드 확인 | F-01 | **완화 가능 (Frontend 동의)** | Tailwind·pallet.css 빌드 확인은 백엔드가 필요 없다. 선행을 P1-05(저장소)로 당기면 FE-01과 병렬 가능. Compose 통합만 F-01 뒤 |
| FE-03 앱 셸·공통 컴포넌트·OpenAPI 타입 | FE-02 | 보완 필요 | OpenAPI 타입 생성은 F-01의 OpenAPI 출력과 F-07의 오류·페이지 스키마가 있어야 의미가 있다. 컴포넌트는 FE-02 후 바로, 타입 생성 인수만 F-07 뒤 |
| FE-04 로그인·권한 메뉴 | F-04, FE-03 | 맞음 | — |

**추가 제안 Task (계획에 없음)**
- **F-00 버전·기술 사실 확인** (P-10): F-01 안에 포함되어 있다면 별도 불필요. 확인 목록은 §3. 결과를 `docs/`에 기록하고 Architect 검수.
- **FE-05 다크 토큰 보충·테마 전환·대비 검사** (Frontend 제안, 1단위, 선행 FE-02·FE-03a) — §2 참조. FE-03은 Frontend가 5개 PR로 분할(§2).
- C-07(금액 계산)은 계획대로 조기 착수 가능 — DE 고정 케이스(1239, USD 0.12)와 한도 경계값을 인수 조건으로.

## 2. Task별 설계 인수 조건

공통: 모든 PR은 설계 문서와 다른 결정을 하면 PR 설명에 "설계 이탈"로 적고 Architect 코멘트 리뷰를 받는다.

### F-01 골격
- Compose: `web`(나중), `api`, `worker`, `db`. Worker는 같은 이미지, 다른 진입점. (v1.0.2: 일회성 `migrate`, `test` 프로필 서비스 추가 수용 — architecture §7)
- 오류 형식 RFC 9457 + `code`·`traceId`·`errors[]`·`nextAction`·`related[]` (api §6). `X-Trace-Id` 헤더. (v1.0.2: 다섯 확장 필드 항상 포함, `traceId` 32자리 16진·요청 헤더 무시, 405/406/413/415/503 코드 추가, 헬스 `GET /api/v1/health` — api §2·§6)
- `Clock` 주입: 업무 시각을 앱에서 얻어 바인드. 테스트에서 고정·이동 가능 (rules §6). 업무 SQL에 `now()` 사용 금지 — 린트 또는 리뷰 체크.
- 테스트 하네스: 실제 PostgreSQL 컨테이너. (런타임 역할 접속 픽스처는 역할이 생기는 F-02에서 — M-1)
- 커넥션 풀: 주 풀 + **보조 풀(T-2) 구현**(F-06·F-08이 사용). Worker 리더 잠금용 전용 커넥션(T-4).
- 버전·기술 사실 확인 결과 기록(§3).
- 운영 CSP는 HTTP 헤더로(FE-02 기준안 참조 — ADR-004 v1.0.1 (8)). meta로는 `frame-ancestors`를 지정할 수 없다.

### F-02 공통 모델
- 모든 기업 테이블 `company_id` NOT NULL, 부모 `UNIQUE(company_id, id)`, 하위 복합 FK (dm §1.1).
- `version` 컬럼(집계 루트), 감사 컬럼은 Clock 값.
- ORM 세션 수준 기업 자동 필터. 필터 없이 기업 테이블을 조회하는 경로가 테스트에서 실패해야 함.
- DB 역할 3종 생성 마이그레이션(`crm_owner`/`crm_app`/`crm_worker`), `crm_app`은 소유자 아님.
- **런타임 역할(`crm_app`, `crm_worker`)로 접속하는 테스트 픽스처**(rules §2 기준 8) — M-1로 F-01에서 이동.
- 큐 테이블 `integration_request`·`outbox_event` 정의(dm §3.4) — F-03 기준 7의 전제.
- **Unit of Work는 기업 컨텍스트 `SET LOCAL app.company_id`(구현은 동등한 `set_config('app.company_id', :id, true)` — v1.0.3)를 트랜잭션 시작 뒤에 실행한다**(v1.0.2). 트랜잭션 밖 `SET LOCAL`은 경고만 나고 효과가 없다 [사실] — 테스트로 확인(rules §2, tech-facts-verification.md §1 (8362723)).
- **"거부+커밋" Unit of Work 결과 타입**(rules §5 방식 A: 커밋 후 409 변환, 멱등 `IN_PROGRESS` 행 삭제 T-3) — M-2, 트랜잭션 경계 기능이므로 F-02 소속(PM 결정).
- forward-only 마이그레이션, "빈 DB 전체 적용 + 모델·스키마 일치 검사" (rules §11).
- 결과(F-02 (a23e9e6)): 구현 완료. **설계 이탈 5건 모두 수용**(v1.0.3):
  1. 마이그레이션 로그인은 부트스트랩 관리자, DDL은 `SET LOCAL ROLE crm_owner` → 객체 소유자는 `crm_owner`. 부트스트랩 관리자 자격 증명은 `migrate` 서비스에만 두고 `api`·`worker`에는 주지 않는다. 0002 이후 마이그레이션은 `crm_owner`로 접속해도 된다(rules §2 역할 표).
  2. `crm_owner`에 `BYPASSRLS` 없음 → FORCE RLS 적용 대상. 시드·관리 작업은 기업 컨텍스트를 설정해 수행한다. 시드 경로의 최종 방식은 F-03이 판정(rules §2).
  3. 대상 테이블이 없는 FK는 보류 — 아래 **보류 FK 목록**으로 관리.
  4. `SET LOCAL` 대신 `set_config('app.company_id', :id, true)` — 같은 트랜잭션 한정 의미이고 바인드 파라미터를 쓸 수 있어 더 낫다(rules §2, dm §2).
  5. 잠금 규칙(순서·T-1) 위반 검출: 운영 외 환경은 예외, 운영은 오류 로그(rules §3.3).
- **F-02 후속 (v1.0.3 판단) — 이하 "F-02b"** (v1.0.6 명칭):
  - 큐 테이블 `next_attempt_at`을 **NOT NULL**로 바꾸고 생성 시 Clock 생성 시각으로 채운다(0003은 NULL 허용 — forward-only 후속 마이그레이션). 처리 상태값(`claimed_at`, `claim_expires_at`, `external_order_ref`, `action_code`, `action_detail`, `last_error`, `sent_at`)은 NULL 허용 그대로(dm §3.4). **(v1.0.6 확인) F-03 (a9b5147) 보고서 §5-5: 아직 코드에 없음(다른 Task와 겹쳐 F-03은 고치지 않음) — 미해결 후속으로 유지.** 큐 테이블에 컬럼을 바꾸는 마이그레이션이므로 `enable_worker_claim()` 재호출 규칙(rules §1)을 따른다.
  - 큐 테이블 Worker 점유 인덱스 `(status, next_attempt_at)` 부분 인덱스 `WHERE status IN (처리 대상 상태)`를 두고, 규약 검사(`schema_conventions`)에 **인덱스 선두 검사 + 이름 단위 예외 목록**을 넣는다. 목록 밖에서 `company_id`가 선두가 아닌 인덱스는 실패(rules §1). (점유 인덱스는 Worker 점유 쿼리를 구현하는 Task에서 만들어도 되지만, 선두 검사와 예외 목록 자리는 규약 검사에 먼저 둔다.)
  - (v1.0.6, F-03 (a9b5147) 수용) **개발 Compose `db`에 `shm_size`(예: `256mb`)**를 둔다. 기본 64MB에서 동시 병렬 쿼리가 `DiskFull: could not resize shared memory segment`로 실패했다(RLS 무관, 보고서 §4.4). 운영 배포 설정은 범위 밖.
  - (v1.0.7) **결과 — F-02b (100d208)**: 구현 완료. 판단:
    1. `next_attempt_at` **NOT NULL 반영**(마이그레이션 0005, 위 v1.0.6 "미해결 후속" 해소). 기존 NULL 행은 `created_at`(생성 시 Clock 값)으로 채운 뒤 NOT NULL. 채우기는 부트스트랩 관리자(RLS 우회), DDL은 `run_as_owner()` — 이 방식을 rules §11 "여러 기업 행을 고치는 데이터 마이그레이션" 규칙으로 올린다. 컬럼 추가가 없어 `enable_worker_claim()` 재호출은 필요 없었다(컬럼 권한 테스트로 확인). 모델은 `ClaimQueued` 믹스인(DB 기본값 없음, flush 때 Clock 값).
    2. **점유 부분 인덱스 2개** `(status, next_attempt_at)`: `ix_integration_request_claim` `WHERE status IN ('PENDING', 'RETRYABLE_FAILURE')`, `ix_outbox_event_claim` `WHERE status IN ('PENDING', 'FAILED')`(ic §5.0·§5.1). 큐 점유 예외 목록은 이 둘뿐이다.
    3. **규약 검사**(`schema_conventions`): 인덱스 `company_id` 선두 검사 + 이름 단위 허용 목록, **PK `(id)`는 검사 제외**(단건 조회, RLS가 기업 조건을 더함 — rules §1). 규약 FK(`company_id`·`created_by`·`updated_by`) 누락은 실패, 보류 목록은 경고.
    4. 개발 Compose `db` **`shm_size: 256mb`** 반영(56fb0cb).
    5. PROCESSING 점유 만료 회수용 교차 기업 인덱스는 두지 않는다(PROCESSING 행 극소). 성능 문제가 관측되면 `WHERE status = 'PROCESSING'` 부분 인덱스를 예외 목록에 추가한다(rules §9).
- **F-02c `enable_worker_claim()` 멱등화 — PHASE 3 착수 전** (v1.0.7, F-02b (100d208) 검수 판단 — 신규):
  - 큐 테이블 컬럼을 바꾸는 마이그레이션은 `enable_worker_claim()`을 다시 호출해야 한다(rules §1). 그러므로 이 함수는 **이미 적용된 테이블에 다시 호출해도 오류 없이 같은 결과**(정책·컬럼 권한)가 되어야 한다 — 이미 있는 정책을 다시 만들다 실패하거나, 새 컬럼 권한이 빠지거나, 지운 컬럼 권한이 남으면 안 된다.
  - 인수 조건: 같은 테이블에 두 번 호출 테스트(오류 없음, 정책 수 불변), 컬럼 추가 후 재호출 시 새 컬럼 UPDATE 가능·`id`·`company_id`는 여전히 `42501`, `rls_check` 통과.
  - PHASE 3 착수 조건이다(§4 조건 3). PHASE 3 업무 단위가 큐 테이블에 컬럼을 추가할 수 있기 때문이다.
  - (v1.0.8, F-02c 검수 판단) **`enable_worker_claim()`은 마이그레이션 트랜잭션 안에서만 호출**한다 — 지웠다 다시 만드는 멱등 방식의 원자성은 PostgreSQL DDL 트랜잭션에 기댄다. 권고: 함수가 열린 트랜잭션(AUTOCOMMIT 아님)인지 스스로 검사(rules §1).

#### 보류 FK 목록 (v1.0.3)

대상 테이블이 아직 없어 F-02에서 걸지 않은 FK. 각 항목은 아래 Task의 **인수 조건**이다. 규약 검사는 이 목록에 있는 누락 FK를 **경고로 출력**하고, 목록 밖 누락은 **실패**로 처리한다. 해당 FK를 건 Task는 목록에서 항목을 지운다.

| FK | 형태 | 거는 Task |
|---|---|---|
| `created_by`/`updated_by` → `app_user(id)` (모든 기업 테이블) | 단순 FK | F-04 (`app_user`를 만드는 Task). F-03의 `company` FK와 같은 방식으로 믹스인·규약 검사에 추가(현재 검사 없음) |
| ~~`company_id` → `company(id)` (모든 기업 테이블)~~ | 단순 FK(복합 아님) | **완료 — F-03 (a9b5147)**: `company` 테이블 생성, 공통 믹스인(`CompanyScoped`)이 자동 부여, 누락은 규약 검사 실패 (v1.0.6) |
| `company.base_currency` → `currency` | 단순 FK | F-08 (`currency`를 만드는 Task). F-03 `migrations_check` 경고 1건 (v1.0.6) |
| `integration_request.source_revision_id` → `quotation_revision` | 복합 FK `(company_id, source_revision_id) → quotation_revision(company_id, id)` | PHASE 3 견적 수직 단위 |
| `idempotency_record.user_id` → `app_user(id)` | 단순 FK | F-04 (F-07 (733627d) 보류 목록, v1.0.6) |

- **추가 방식 (v1.0.6, rules §11)**: FK를 거는 테이블이 이미 만들어진 RLS 테이블이면(`create_table`에서 함께 만들지 못한 경우) FK 추가 마이그레이션은 `SET ROLE` 없이 **부트스트랩 관리자(RLS 우회)로** 실행해 모든 기업 행을 검증한다. 기업 컨텍스트를 설정해 통과시키면 다른 기업의 고아 행이 있어도 검증된 것으로 표시된다.

### F-03 RLS 스파이크 → 판정
- **2개 기업·사용자 최소 시드를 이 Task 안에서 만든다**(F-08과 독립).
- rules §2 기준 1~9 각각 테스트로 증명(런타임 역할 접속). 기준 4는 **`crm_worker` 역할 트랜잭션 2개를 테스트가 직접 열어** 서로 다른 기업 요청을 동시에 처리하게 하고 교차 노출이 없음을 확인(M-4). 기준 5: DE-2 부하에서 RLS 적용 p95 2초(잠정).
- (v1.0.2, D-1·D-2) 기준 9는 "오류(`42704` 또는 `22P02`), 0행이면 불합격"으로 판정한다 — 풀 재사용 커넥션은 `22P02`. 기준 6의 기업 B 행 UPDATE·DELETE는 "오류 또는 영향 0행 + 대상 행 불변"으로 판정한다(rules §2).
- (v1.0.2, D-1) **모든 RLS 정책 식이 정확히 `company_id = current_setting('app.company_id')::uuid` 형태인지 `pg_policies`로 검사하는 테스트**(`missing_ok`·`NULLIF`·`COALESCE`·text 비교 금지, rules §2). 큐 테이블의 Worker 점유 정책은 별도 목록으로 검사한다.
- 2단위 안에 미해결 항목이 남으면 후퇴 판단 → 오너 보고(PM 경유). 판정 결과와 근거를 `docs/`에 기록, **Architect·QA 검수**.
- 후퇴해도 역할 분리는 유지, 격리 교차 테스트는 필수 게이트로.
- (v1.0.3) 정책 식 검사에 `company` 테이블의 `id = current_setting('app.company_id')::uuid`를 포함한다(테넌트 루트 정책, rules §1).
- (v1.0.3) **시드 경로 판정**: `crm_owner`에 `BYPASSRLS`가 없으므로 시드·관리 작업은 기업 컨텍스트를 설정해 수행하는 것이 기본이다. F-03이 이 방식으로 2개 기업 시드가 되는지 확인하고 최종 방식을 판정해 기록한다.
- (v1.0.3) **RLS 후퇴 시 정적 검사 조건**: ORM 자동 필터는 SQLAlchemy Core 테이블 객체 조회에 붙지 않는다(rules §11). **RLS가 후퇴하면** `raw_sql_check`는 CI **실패 게이트**여야 하고(경고 아님), `tenant_sql` 헬퍼 외 예외 허용 목록은 Architect 검수를 받는다. 판정 기록에 이 조건의 적용 여부를 적는다.
- **F-03 판정 전에는 PHASE 3 착수 금지**(오너 결정 2026-11-30).
- (v1.0.6) **결과 — F-03 (a9b5147): RLS 도입 확정**(Architect 결론, 2026-12-01). 기준 1~4·6~9 합격, 기준 5 잠정 합격(DE-2 부하·동시 25, RLS 적용 p95 최대 420ms). 후퇴 조건 미해당. 판정 보고서 `docs/backend/rls-spike-report.md`. 판단:
  1. **후퇴 대비 조항 = 해당 없음(도입)**: `raw_sql_check`의 CI 실패 게이트 격상, 격리 교차 스위트 필수 게이트 격상은 적용하지 않는다. **정적 검사 자체·`rls_check`·기준 테스트는 유지**, 앱 자동 필터도 유지(정책만이면 순차 스캔 쿼리 p95 약 2배 — 보고서 §4.2·§4.3)(rules §2·§11).
  2. **Worker 큐 점유 정책 — 설계 이탈 수용**: 큐 테이블에서 `crm_worker`의 교차 기업 SELECT·UPDATE 허용(`USING (true)`, 컨텍스트 설정 뒤에도 큐 테이블은 모든 기업 행), UPDATE는 컬럼 권한으로 `id`·`company_id` 제외. 큐 테이블에 컬럼을 추가하는 마이그레이션은 `enable_worker_claim()`을 다시 호출하고 `rls_check`가 검사한다(rules §1).
  3. **나중에 추가하는 FK의 검증** 규칙을 rules §11에 추가(부트스트랩 관리자로 실행). 보류 FK는 이 규칙으로 건다.
  4. **`company` 최소 컬럼 수용**, `status`는 `ACTIVE|INACTIVE`(dm §3.1). `company_id → company` FK의 **믹스인 자동 부여 수용**(보류 FK 목록 완료 처리).
  5. **시드 경로 판정**: `crm_owner`(BYPASSRLS 없음)로 기업마다 `set_config('app.company_id', …, true)` 후 INSERT·시드(`migration_ops.create_company`). 부트스트랩 자격 증명은 `migrate`(및 같은 일회성 시드) 서비스에만. 런타임 역할은 `company` INSERT·DELETE 없음(rules §2 "시드 경로").
  6. Compose `shm_size`는 F-02b에 넣는다. `next_attempt_at` NOT NULL은 F-02b 후속으로 남아 있음을 확인.
  7. 참고 판단: 앱 교차 점유 옵션(`CROSS_COMPANY_CLAIM`)의 역할 검사는 필수 아님(DB 정책이 막음) — **낮은 우선순위 개선**. 런타임 기업 생성은 MVP 밖, 필요 시 별도 설계(`SECURITY DEFINER` 등).
- (v1.0.6) **F-03 결과에서 나온 후속 인수 조건**:
  - **기업 설정 변경(PATCH, `If-Match`)을 구현하는 Task**: `company`에 `version`과 `updated_at`/`updated_by`를 추가한다(forward-only 마이그레이션, dm §3.1).
  - F-04: `created_by`/`updated_by` → `app_user` FK를 믹스인·규약 검사에 추가하고 rules §11 방식으로 건다(보류 FK 목록).
  - 새 기업 테이블은 `op.create_table(...)` 직후 `enable_tenant_rls("<table>")`, 모델은 `CompanyScoped` 상속(F-04·F-06·F-07·F-08 공통).

### F-04 인증·membership·/auth/me
- 세션 쿠키(HttpOnly·Secure·SameSite=Lax), `user_session` 토큰·CSRF 해시 저장, 유휴 30분·절대 12시간(결정됨) (ADR-012).
- 로그인 실패 **연속 20회 → 1분 잠금**(결정됨), IP 분당 20회 초과 429(권장 기본값), `security_event` 독립 트랜잭션 기록.
  - (v1.0.8, F-04·F-04b 검수 판단) 잠금은 **정규화 입력 이메일 기준 `login_throttle`**(키 = HMAC, RLS 제외)로 **"24시간 창 안 연속 20회 실패 → 1분 잠금"**. 없는 계정도 같은 기준·같은 429 + `Retry-After`, 더미 Argon2 검증으로 응답 시간 맞춤. 잠금 원천은 이 테이블 하나(`app_user` 실패 횟수 컬럼 없음). 잠기지 않은 실패 행은 마지막 실패 후 24시간이 지나면 로그인 때 정리(잠금 중 제외, 앱 Clock, 작은 묶음 `LIMIT` — F-04b). IP 제한은 프로세스 메모리(MVP 인스턴스 1개 전제). 횟수 기록 실패는 요청 실패(rules §5). 상세 dm §3.1, ADR-012 v1.0.8.
  - (v1.0.8) CSRF 토큰은 세션 토큰에서 단방향 유도, 로그인 요청은 CSRF 제외 + `Origin`(없으면 `Referer`) 자기 출처 확인(권고). 요청마다 사용자·membership 활성 재확인. 세 IAM 테이블 `created_at`·`updated_at`, `user_session.revoked_reason`, 기본 membership 부분 유일 인덱스(dm §3.1).
- 로그인 시 `is_default` membership의 기업 컨텍스트. 비활성 membership으로 로그인 불가.
- `/auth/me`: 사용자, 현재 기업, 권한·범위, `{baseCurrency, currencyMinorUnit, timezone, locale}`, 단계 목록, CSRF 토큰 (api §9). 테마 값은 넣지 않음.
- (v1.0.6) `company` 테이블과 `company_id → company` FK는 **F-03 (a9b5147)이 이미 만들었다** — F-04는 아래 조건을 확인만 하고, `app_user` FK는 보류 목록대로 건다.
- (v1.0.3) **`company` 테이블**(F-08보다 먼저 들어가는 경우 F-04가 만든다): 기업 컬럼 없음, RLS 적용(`id = current_setting('app.company_id')::uuid`), 런타임 역할은 INSERT·DELETE 권한 없음·UPDATE만(rules §1). 보류 FK(`created_by`/`updated_by` → `app_user`, `company_id` → `company`)를 걸고 보류 목록에서 지운다(F-02 보류 FK 목록).
- (v1.0.3) 로그인 순서: `app_user`·`company_membership`(RLS 제외)으로 기업을 정함 → 기업 컨텍스트 설정 → `company` 조회. 컨텍스트 설정 전에 `company`를 읽지 않는다.

### F-05 RBAC 스코프·교차 테스트
- 리소스별 단일 스코프 함수가 행 조건 + 접근 수준(FULL/SUMMARY/NONE) 반환 (ADR-013).
- 기본 역할 4종 시드(권한표 architecture §6.2). TEAM 범위는 구현하지 않음(P1).
- 교차 테스트: 2개 기업 × 4역할 × (목록·상세·검색·집계 자리) — 없는 레코드와 범위 밖 레코드의 404 본문이 같은지, SUMMARY 응답에 다른 필드가 섞이지 않는지까지 확인. PHASE 3 각 수직 단위가 이 스위트에 엔드포인트를 등록하는 구조로.
- (v1.0.8, F-05 검수 판단) `role_permission.access_level`(`FULL|SUMMARY`)·`/auth/me` `accessLevel`, scope CHECK `OWN`·`COMPANY`만, 런타임 역할은 `role`·`role_permission` 쓰기 없음·`membership_role` 쓰기 유지, `company_membership` `UNIQUE(company_id, id)`, 다른 기업·없는 사용자 소유자 지정 = 409 `INACTIVE_ASSIGNEE`(dm §3.1, ADR-013 v1.0.8).
- (v1.0.8) **실제 백엔드 대조 테스트(live-contract)는 F-05부터 `ci.sh` 필수 단계**이고 PHASE 3 수직 단위 병합 조건이다. `/docs`·`/redoc`·`/openapi.json`은 운영에서 비활성(`CRM_DOCS_ENABLED`), 계약 원천은 `backend/openapi/openapi.json`(api §1).

### F-06 Audit·security_event
- `audit_log` append-only(`crm_app`에 UPDATE/DELETE 권한 없음), 같은 트랜잭션 기록, 변경 필드만 diff (ADR-010).
- `security_event`는 보조 풀(F-01) 독립 트랜잭션, `company_id` NULL 허용, RLS 제외 (rules §5).
- 보존: 최소 1년, 자동 삭제 없음(기본 가정).
- (v1.0.5, F-09 (05398a6)) 감사 기록 쓰기는 모든 모듈이 `shared` 감사 헬퍼로 하고 audit 모듈을 import하지 않는다. audit 모듈은 조회 API 권한 확인을 위해 `iam.public`만 import할 수 있다(architecture §4.3). **import-linter 계약을 audit → iam 허용으로 조정**한다(`backend/.importlinter`의 `graph-audit` 금지 목록에서 `chz_crm.modules.iam` 제외, `tests/test_import_contracts.py`의 허용 의존 표 함께 수정).
- (v1.0.8, F-06·F-06b 검수 판단) `security_event` 추가 전용·`outcome`·`trace_id`, 이메일 원문 대신 `email_hmac`·`email_masked`(F-06b), 기록은 iam 선언·audit 구현 훅(audit는 조회만), 로그인 실패 횟수 기록 실패 = 요청 실패·그 밖의 기록 실패 = 오류 로그 후 진행·연속 실패 경보, 감사 행위 shared 등록 목록(항목마다 소유 모듈, PHASE 3 모듈이 추가)과 상태 전이 감사 누락 공통 테스트(권고), 거부+커밋 행 단위 좁힘 훅(rules §5, dm §3.4, ADR-010 v1.0.8).

### F-07 If-Match/ETag·멱등·목록 파서 (선행: F-02)
- 강한 ETag `"<version>"`, `W/` 수용, 정수 비교, 428/412 (api §7, ADR-009). `W/` 수용은 RFC 9110 §13.1.1 이탈로 명시됨(v1.0.2, D-3).
- (v1.0.2) **If-Match 테스트**: `"3"`·`W/"3"` 모두 일치로, 그 밖의 형식·`*`·목록은 412/400으로 처리됨을 테스트로 고정. (v1.0.6: 그 밖의 형식·`*`·목록은 모두 400 `BAD_REQUEST`로 확정)
- (v1.0.2) **422 `errors[].code` 매핑 완료**: F-01 임시 코드(누락 = `REQUIRED`, 그 밖은 Pydantic 오류 유형 대문자)를 업무 코드(`DECIMAL_SCALE_EXCEEDED` 등, api §6.2)로 매핑한다. Pydantic 내부 유형 이름이 응답에 남지 않음을 테스트로 확인.
- `idempotency_record` + 검사 순서(인증 → CSRF → 재생 → 권한 → 범위 → 업무 멱등 → If-Match → 규칙), 성공 응답만 키에 묶음, 경합 대기 상한 → 409 `IDEMPOTENCY_IN_PROGRESS` (rules §7 T-3). `lock_timeout`은 멱등 행 삽입 구간에만 적용(M-3).
- 목록 파서: `field[op]=`, 화이트리스트 밖 400, `pageSize` 상한 200 초과 400(결정됨), 정렬 마지막 `id ASC`, OpenAPI 수동 보강. (v1.0.2: 리소스별 허용 필터가 고정 목록이면 쿼리 모델 + alias로 OpenAPI 자동 생성을 우선 — api §1. 방식 선택은 F-07 판단) (v1.0.6: F-07은 공통 파서 + `ListSpec`에서 OpenAPI 자동 생성 — 수용)
- Decimal 직렬화 고정 규칙 공통 유틸 (dm §1.4).
- (v1.0.6) **결과 — F-07 (733627d)**: 구현 완료. 판단:
  1. 설계 이탈 수용: `idempotency_record.response_headers` — 재생 때 복원하는 헤더는 **`ETag`·`Location`만**(허용 목록, `Set-Cookie` 등 저장 금지, rules §7·dm §3.4). 깨진 JSON 본문은 400 `BAD_REQUEST`(형식 오류, `errors[].code` `MALFORMED_JSON`), 422는 필드 검증(api §6.1). 필터 파서가 `ListSpec`에서 OpenAPI 파라미터 자동 생성(api §1 — "수동 보강" 대체). 412 본문 `currentVersion`은 설계와 같음(이탈 아님).
  2. 422/400 코드 표: F-07 코드의 실제 코드 문자열을 api §6.3 "공통 검증 코드"로 기록(F-01 임시 규칙 폐기). Pydantic 내부 유형 이름은 계약이 아니다.
  3. 잠정값 확정: 키 필수 엔드포인트의 키 누락 = 400 `IDEMPOTENCY_KEY_REQUIRED`. `If-Match: *`·여러 태그·형식 오류 = 400 `BAD_REQUEST`(`*`는 낙관적 잠금 우회라 받지 않음, ADR-009·api §7). 코드의 "잠정" 표기(`IF_MATCH_STAR_ERROR`, `KEY_REQUIRED_STATUS`)는 rebase 때 정리.
  4. 만료 멱등 기록의 교차 기업 정리 = **(a) 방식 확정**: `crm_worker` 전용 SELECT·DELETE 정책 `USING (expires_at < now())`, Worker 일 1회 작은 묶음 삭제. 보존 정리의 DB `now()`는 rules §6 예외(rules §7·§9).
- (v1.0.6) **F-07 rebase 시 인수 조건** (F-03 병합 뒤):
  - 마이그레이션 `idempotency_record`의 `down_revision`을 병합된 head로 다시 잇는다.
  - **RLS 정책 추가**: `create_table` 직후 `enable_tenant_rls("idempotency_record")`(일반 기업 정책) + **`crm_worker` 전용 만료 정리 정책** `FOR SELECT`·`FOR DELETE` `USING (expires_at < now())`. `rls_check` 허용 정책 목록에 이 정책을 올리고, `business_time_check` 허용 목록에 근거와 함께 추가한다.
  - `purge_expired`를 현재 기업 컨텍스트 안 삭제에서 Worker의 컨텍스트 없는 묶음 삭제로 바꾸고, 유효 기록이 Worker에 보이지 않음(SELECT 0행)과 `crm_app`에는 정책이 없음을 테스트한다.
  - (v1.0.7, F-07 (d65a74b)) **보완: "컨텍스트 없는" 삭제는 `42704`·`22P02`로 실패한다** [사실, F-07 재현] — 허용 정책이 OR로 합쳐져 일반 기업 정책 식도 평가되기 때문이다. 정리 트랜잭션에서만 기업 컨텍스트를 **nil UUID**로 설정한다(rules §7 "만료 멱등 기록 정리"). 필수 안전장치: ① `company.id <> nil` CHECK(dm §3.1, forward-only 마이그레이션) ② 일반 컨텍스트 설정 함수는 nil 거부 ③ nil 설정은 정리 모듈의 전용 함수 하나만(정적 테스트) ④ 정리 트랜잭션은 만료 삭제 외 다른 문장 없음 ⑤ nil 상태에서 다른 기업 테이블 읽기·쓰기가 막힘을 테스트. 정리 전용 역할(janitor) 대안은 MVP에서 채택하지 않음(정리 대상 테이블이 늘면 재검토).
  - 모델은 `CompanyScoped` 상속(`company_id → company` FK 자동). `user_id → app_user` FK는 보류 목록(F-04).

### F-08 기준 정보·채번·시드
- 기업 생성 시 시드 복사: 코드셋(`requires_note` 포함), 단계 5개(고정 키·`allows_quote_send`), 기본 세율 10%, 단위, 역할 4종 (dm §3.1).
- 채번: 견적만 결번 없음(업무 트랜잭션 `FOR UPDATE`), 고객·기회는 보조 풀 사전 할당, `year=0`, 연도 첫 행 `ON CONFLICT` (rules §8).
- 테스트 시드: 기업 2개, 역할별 사용자, 시스템 사용자.
- (v1.0.3) 기업 생성·시드는 마이그레이션/시드 경로(`crm_owner` + 해당 기업 컨텍스트 설정)에서만 한다(F-03 시드 경로 판정을 따른다). `company` 테이블이 F-04보다 먼저 필요하면 F-08이 만들고 `company_id → company` 보류 FK를 건다.
- (v1.0.8, 구현 기록 — Architect 판단 기록 없음) F-08 (b7484ac) 커밋의 "설계 이탈 / 판단"에 PHASE 3 하류가 구현할 **선택 동기 훅 2개**가 있다: `CODE_USAGE_GUARD`(사용 중 코드 삭제 거부), `BASE_CURRENCY_CHANGE_GUARD`(거래 데이터가 있으면 기준 통화 변경 거부). 지금은 자리와 테스트 대역뿐이다(rules §4 표). 이 훅의 필수화나 PHASE 3 인수 조건에 대한 Architect 판단 기록은 없다.

### F-09 모듈 경계·CI
- import-linter 계약: `<module>.public`만 import, 의존 그래프(architecture §4.3), 순환 금지.
- 동기 훅 등록 구조(상류 Protocol 선언, composition root 등록) — 예시 훅 1개로 동작 증명.
- CI: lint, 타입, pytest(PostgreSQL), import-linter, OpenAPI diff 산출.
- 리뷰 체크리스트: 업무 SQL `now()` 금지, `FOR SHARE` 행 갱신 금지(T-1), 잠금 순서(rules §3.1), float 금지.
- (v1.0.3) CI에 F-02 정적 검사(`raw_sql_check`, Core·직접 SQL 금지, `tenant_sql`만 허용)와 규약 검사(`schema_conventions`, 보류 FK는 경고·목록 밖은 실패)를 넣는다. **F-03에서 RLS가 후퇴하면 `raw_sql_check`는 실패 게이트**(경고 아님)이고, `tenant_sql` 헬퍼 외 예외 허용 목록은 Architect 검수를 받는다(rules §11). → (v1.0.6) **해당 없음(도입)** — F-03 (a9b5147) RLS 도입 판정. 실패 게이트 격상은 하지 않고 정적 검사는 유지.
- (v1.0.5) **검수 결과·판단** — F-09 (05398a6):
  - 의존 계약은 그래프의 직접 화살표가 아니라 **상류 전체(추이 폐포)** 허용, 항상 `<module>.public`만, 순환은 `acyclic_siblings` 계약(architecture §4.3 규칙 2). 수용.
  - 레이어: application → infrastructure 허용(리포지토리 포트 없음), api → infrastructure 금지, domain의 FastAPI·Starlette import 금지, domain의 DB 세션 직접 사용 금지는 리뷰 체크(architecture §4.2). 수용.
  - 훅 등록 지점은 `chz_crm/composition.py` 하나. 필수 훅 판정은 "구현 1개 이상"으로 수용하고, 여러 모듈 구현이 모두 필요한 가드는 PHASE 3에서 "필수 구현 모듈 목록"으로 확장(rules §4).
  - 수락 트랜잭션 경로: quotation → integration 의존 금지 유지. `quotation.public`의 `QuotationAccepted`·`QuotationAcceptedHandler`(필수 훅)를 Integration이 구현해 같은 트랜잭션에서 `integration_request`·Outbox 기록. Customer 변경 → `crm.customer.*`도 같은 방식(`CustomerChangedHandler`, 필수). 두 훅은 PHASE 3 해당 수직 단위에서 선언·구현한다(rules §4, dm §3.3, ic §2).
  - CI: `scripts/ci.sh`가 백엔드 9단계 + 프론트엔드 lint·typecheck·test·build를 실행. 이미지는 고정 태그 유지, 접두사 `CRM_IMAGE_PREFIX`(architecture §7). 수용.
  - audit → iam 허용으로 계약 조정은 F-06에서(F-06 인수 조건).

### FE-01 정적 HTML 목업
- `pallet.css` 원본(커밋 SHA 기록) 기반 3~4화면, **라이트·다크 두 벌**(U-3). 대비 확인 결과 기록: Primary 예외는 **라이트에만**, 보조 글자색 사용 규칙(흰 표면·박스 위만) 적용 여부(ADR-004 v1.0 (6)).

### FE-02 프론트 골격·빌드 확인 (선행: P1-05 — Frontend 동의)
- `pallet.css` 레이어 + 배치용 Tailwind(기본 팔레트 끔, 색은 `var(--p-*)`, `dark:` 변형 금지 린트). 버튼·입력·표·모달을 스킬 예제와 나란히 비교.
- `data-theme`·`color-scheme` 전환 시 레이어·유틸리티가 함께 바뀌는지 확인. 테마 초기화는 `<head>`에서 먼저 불러오는 정적 파일(인라인 스크립트 없음, CSP 예외 없음). 실패 시 CSS Modules로 후퇴하고 결과를 기록(ADR-004).
- **`pallet.css`의 고정 색 잔여분 전수 확인**(토스트 링크, 돋보기 SVG, hover 배경 등) — 다크에서 덮이지 않는 곳 목록을 FE-05로 넘김.
- **Architect 검수**: 토큰 단일 원천(스킬 `--p-*` 원본 무수정·재정의 없음, 확장은 `--c-*`)과 테마 전환 경로가 하나인지.
- 결과(88759bd): 통과 — Tailwind 공존 확정, Preflight 미사용, 고정 색 잔여분 목록 FE-05 인계 (ADR-004 v1.0.1).

### FE-03 앱 셸·공통 컴포넌트·OpenAPI 타입 (Frontend 분할: 5개 PR)
| 분할 | 인수 조건 | 선행 |
|---|---|---|
| FE-03a 셸·라우팅 | 앱 셸·라우터, 권한 없는 경로 처리 자리, 두 테마 렌더링. 확인 페이지(`src/check/CheckPage.tsx`)를 개발용 경로로 옮기거나 제거, 이때 `scripts/compare.mjs` 함께 이동; 웹폰트(Pretendard) 반입 여부와 `font-src` 결정 | FE-02 |
| FE-03b API 클라이언트·타입 생성 | OpenAPI 타입 생성(필터 파라미터는 **`ListSpec`에서 자동 생성**된 OpenAPI 그대로 — v1.0.8, api §1). 공통 클라이언트: `version` 보관 → `If-Match`, 412 재조회 흐름, 전송마다 새 `Idempotency-Key`(응답 유실 재전송만 같은 키), 오류 `code`·`nextAction`·`related`·`traceId` 처리, Decimal 문자열 그대로 표시, `calculate` 200 + `errors[]` 처리 | FE-02, **F-07**(F-07 선행은 F-02) |
| FE-03c 그리드·필터·상태 | TanStack Table 그리드, `field[op]=`·`sort`·`page/pageSize`(≤200) 생성, 목록 `version` 사용, 상태 5종(로딩·빈 화면·결과 없음·오류·성공) | FE-03b |
| FE-03d 레코드 상세 틀·서랍 (v1.0.8 — 이전 이름 "큐·작업면") | 레코드 상세 틀: 브레드크럼·이전/다음, 레코드 헤더·헤더 액션, 단계 진행 바, 탭, 관련 패널(320) + 서랍. 목록 → 상세 페이지 이동과 브레드크럼 복귀(목록 상태·행 초점 복원). `availableActions`로 헤더 액션 활성·비활성·사유 표시. 근거 `docs/ux/design-system-mapping.md` §12, crm-layout-principles §8-13. ~~232px 큐(행 클릭 = 이동 메뉴), 작업면~~ — 1차 목업 골격이라 폐기. 승인함·연동 요청의 **"배치 1/3 + 상세 2/3"도 폐기**: 승인함 = 목록 뷰 → 견적 화면(헤더의 승인·반려), 연동 요청 = 목록 뷰 → 서랍. 두 화면 자체는 PHASE 3 해당 수직 단위 | FE-03c |
| FE-03e 폼·모달 | 422 `errors[]` 필드 경로 매핑, 사유 입력 모달(역행·Lost·철회), 키보드 조작 | FE-03b |
- 공통: 두 테마 시각 회귀 + 대비 자동 검사(도구는 Frontend 선정).
- (v1.0.8, FE-03b 검수 판단) **FE-03b 후속 — 오류 계약을 OpenAPI만으로**: ① Backend가 오류 `code`·`nextAction`을 OpenAPI 열거값(`enum` 또는 `x-error-codes`)으로 노출하고 `traceId`를 필수 문자열로 선언한다(api §1·§6). ② 그 뒤 Frontend는 OpenAPI만 읽고 **백엔드 소스 정규식 대조(오류 코드 매핑표 생성)를 제거**한다. `nextAction`에 `LOGIN`(401)·`HTTP_ERROR`(대체 코드)·428 `RELOAD`가 더해졌다(api §6). eq 필터는 `field=값`(반복)이 정식, `field[eq]`는 받되 광고 안 함(api §4). 게이트웨이 502~504는 같은 키 재전송 허용(api §8). `calculate` 금액은 Decimal 문자열 + `currency`(Money 객체 아님, 실제 계약은 PHASE 3 견적 단위 — api §3).

### FE-04 로그인·권한 메뉴
- `/auth/me`의 권한으로 메뉴 노출, 최종 판단은 서버(403/404 처리). 세션 만료 401 → 재로그인 안내.

### FE-05 다크 토큰 보충·테마 전환·대비 검사 (신규, Frontend 제안, 1단위)
- 선행: FE-02(고정 색 잔여분 목록), FE-03a.
- 다크 묶음에 없는 색(차트 팔레트, 리소스 색 3종, FE-02에서 찾은 고정 색)을 `crm-ext.css`의 `--c-*` 두 벌로 보충. `--p-*` 재정의 없음.
- FE-02 §5의 미덮임 4곳(입력 포커스 글로우, 밑줄 입력 돋보기 아이콘, 세그먼트 눌림 그림자, 토스트 글자·링크)과 데이터 URI 아이콘 처리(`mask-image` + `--c-*`), 테마 저장·전환 시 `public/theme-init.js`와 `src/theme/theme.ts`를 함께 수정.
- 테마 선택 3가지(`시스템 설정 따름 | 라이트 | 다크`), localStorage 저장, OS 설정 변경 감지, `color-scheme` 동기화, 인쇄용 보기는 라이트 고정.
- 대비 검사 스크립트(토큰 조합 × 두 테마)를 CI에 넣고 예외 목록(라이트 Primary 등)을 문서로 유지. 오류 안내문·링크·상태 글자의 AA 적용 여부는 오너 결정 반영.
- **Architect 검수**: 스킬 원본 대조가 유지되는지(`--p-*` 무수정), 예외 목록이 ADR-004 (6)과 일치하는지.

## 3. F-01에서 확인할 기술 사실 (P-10, [미확인] 목록)

Python·PostgreSQL·SQLAlchemy·Pydantic·FastAPI 버전 고정 / UUIDv7 생성 수단 / RLS: `FORCE ROW LEVEL SECURITY`, `current_setting` 미설정 동작, `WITH CHECK` / 잠금 모드 호환표(`FOR SHARE` vs `FOR UPDATE`) / advisory lock 세션 수명 / `lock_timeout` 동작 / RFC 9110 `If-Match` 비교 / Python Decimal 기본 정밀도 / SQLAlchemy flush 순서·version 컬럼 기능 / FastAPI 쿼리 파라미터 선언 한계 / ISO 4217 자릿수 / RFC 9457·CloudEvents 필드명 / import-linter 기능.

**확인 결과 (v1.0.2, F-01 완료)** — 원문: tech-facts-verification.md (8362723). 일치 = 설계 가정과 같음, 다름 = Architect 판단 D-1~D-4로 설계 수정, 해소 = 설계의 "확인 후 결정"에 답이 나옴.

| 항목 | 결과 | 확인서 | 반영 |
|---|---|---|---|
| 버전 고정 | 해소 — Python 3.14, PostgreSQL 18.7, FastAPI 0.165.0, SQLAlchemy 2.1.9, psycopg 3.3.9, Alembic 1.20.1, Pydantic 2.14.4, uv 0.13.10 | §2 | ADR-002, architecture §7 |
| UUIDv7 생성 수단 | 해소 — Python 3.14 `uuid.uuid7()`, PG 18 `uuidv7()`. 단조성은 프로세스 안에서만 | §3.1 | ADR-014, rules §9 |
| `FORCE ROW LEVEL SECURITY` | 일치 — 단 슈퍼유저·`BYPASSRLS`는 FORCE여도 우회 | §3.2 | rules §2 |
| `current_setting` 미설정 | **다름(D-1)** — 첫 사용만 `42704`, 재사용 커넥션은 `''` → `22P02` | §1·§3.3 | rules §2 기준 9, F-02·F-03 |
| `WITH CHECK` | **부분 다름(D-2)** — INSERT·기업 변경 UPDATE는 `42501`, B 행 UPDATE·DELETE는 0행 | §1·§3.4 | rules §2 기준 6, F-03 |
| 잠금 모드 호환 | 일치 — `FOR SHARE`끼리 비차단, T-1 교착 재현 | §3.5 | rules §3.2 |
| advisory lock 수명 | 일치 — 세션 수준, 풀 반환 뒤에도 유지 → 전용 커넥션 | §3.6 | rules §9 T-4 |
| `lock_timeout` | 일치 — 뒤 트랜잭션은 중단(`25P02`) | §3.7 | rules §7 T-3 |
| RFC 9110 `If-Match` | **다름(D-3)** — 강한 비교 필수, `W/` 수용은 의도적 이탈로 명시 | §1·§3.8 | ADR-009, api §7, F-07 |
| Decimal 기본 정밀도 | 일치 — prec 28, `ROUND_HALF_EVEN`, `Inexact` 트랩 꺼짐 | §3.9 | dm §1.3 |
| SQLAlchemy version 컬럼 / flush 순서 | version 일치 / flush 순서는 실행 관찰만, 보장 문구 없음(미확인) | §3.10 | ADR-009, rules §11 |
| FastAPI 쿼리 파라미터 | 일치 — 고정 키는 alias·쿼리 모델, 동적 키는 수동 | §3.11 | api §1, F-07 |
| ISO 4217 | 일치 — KRW 0, USD 2 | §3.12 | dm §1.2 |
| RFC 9457 | 일치 — `instance`는 미사용 | §3.13 | api §6 |
| CloudEvents | **다름(D-4)** — 속성명 소문자만, "참고 자체 형식"으로 문구 조정 | §3.14 | ic §3.1 |
| import-linter | 문서 일치 / **실행은 F-09로 남김** | §3.15 | architecture §4.3, F-09 |

## 4. PHASE 3 착수 조건 (v1.0.5, F-09 (05398a6))

PHASE 3(업무 수직 단위)는 아래 조건을 모두 만족한 뒤 착수한다(v1.0.7: 조건 3 추가).

1. **F-03 판정 완료** — RLS 도입 여부 판정(오너 결정 2026-11-30: F-03 판정 전 PHASE 3 착수 금지, §2 F-03). → (v1.0.6) **충족**: 2026-12-01 도입 판정, F-03 (a9b5147).
2. **수락 경로 결정 반영** — 견적 수락 트랜잭션의 연동 기록 경로(Quotation이 선언한 필수 동기 훅 `QuotationAcceptedHandler`를 Integration이 구현해 같은 트랜잭션에서 `integration_request`·Outbox 기록, quotation → integration 의존 금지)와 Customer 변경 기록 경로(`CustomerChangedHandler`)가 설계 문서에 반영되어 있을 것 — 본 문서 v1.0.5 및 rules §4·dm §3.3·ic §2·architecture §4.3.
3. **F-02c 완료** (v1.0.7, F-02b (100d208)) — `enable_worker_claim()` 멱등화. 큐 테이블 컬럼 변경 마이그레이션이 이 함수를 재호출할 수 있어야 한다(§2 F-02c, rules §1).

### PHASE 3 수직 단위 공통 인수 조건 (v1.0.8, FE-03b·F-05·F-06 검수 판단)

착수 조건(위 1~3)과 별개로, PHASE 3 각 수직 단위의 **병합 조건**이다.

- 명령 엔드포인트(생성·행위 POST)는 `Idempotency-Key` 헤더를 OpenAPI에 엔드포인트별로 필수·선택을 구분해 선언한다(api §1·§8).
- 실제 백엔드 대조 테스트(live-contract)가 `ci.sh`에서 통과한다(api §1, F-05부터 필수 단계). 새 엔드포인트는 F-05 교차 권한 스위트에 등록한다(§2 F-05).
- 자기 감사 행위를 shared 감사 행위 등록 목록에 소유 모듈과 함께 추가하고, 상태 전이 명령을 감사 누락 공통 테스트에 등록한다(rules §5, 권고).
