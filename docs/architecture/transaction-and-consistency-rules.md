# CHZ CRM — 트랜잭션·정합성·격리 공통 규칙

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect, v0.3 2026-11-29 신규)
- v1.0.9 · 2026-12-05 · P3-0a 상세 패널 API·대비 예외 — §3.2(견적 계보 파생 값을 바꾸는 명령은 `quotation FOR UPDATE`, dm §3.3). 근거: P3-0a.
- v1.0.8 · 2026-12-02 · PHASE 2 검수 판단 일괄 반영(DOC-P2) — §1(RLS 제외·기업 컬럼 예외에 `login_throttle`, `enable_worker_claim()`은 마이그레이션 트랜잭션 안에서만), §4(F-06·F-08 훅 기록), §5(방식 A 행 단위 좁힘 훅, `security_event` 추가 전용·기록 위치·기록 실패 처리, 감사 행위 등록 목록). 근거: F-02c, F-04, F-04b, F-06, F-06b, F-08.
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — §2(D-1 RLS 정책 식 형태·미설정 오류 코드, D-2 쓰기 격리 판정, `SET LOCAL` 위치, 슈퍼유저 우회), §3.2 잠금 모드, §7 T-3(`lock_timeout` 뒤 트랜잭션 중단), §9(Outbox 처리 순서, T-4 리더 잠금 상실 쿨다운), §11 flush 순서. 근거: tech-facts-verification.md (8362723), F-01 구현 be72aac.
- v1.0.3 · 2026-11-30 · F-02 검수 판단 반영 — §1(`company` 테이블: 기업 컬럼 예외·RLS 적용·권한·로그인 순서, 인덱스 선두 규칙의 큐 점유 예외), §2(역할 표 `crm_owner` RLS 적용·부트스트랩 관리자, `set_config(…, true)`), §3.3(잠금 규칙 위반 검출), §9(큐 점유 조건·인덱스), §11(ORM 자동 필터 한계와 정적 검사 조건). 근거: F-02 (a23e9e6).
- v1.0.5 · 2026-11-30 · F-09 검수 판단 반영 — §4(등록 지점 `composition.py` 하나, 필수 훅·미등록 시 시작 실패·예외 시 전체 롤백, 수락·고객 변경 연동 기록 훅 2행, 필수 판정 "구현 1개 이상"과 PHASE 3 "필수 구현 모듈 목록" 확장). 근거: F-09 (05398a6).
- v1.0.6 · 2026-12-01 · F-03 RLS 판정·F-07 검수 판단 반영 — §1(큐 테이블 Worker 점유 정책 범위·컬럼 권한), §2(RLS 도입 판정 [사실], 역할 표 시드 경로, 후퇴 대비 조항 정리), §6(보존 정리의 DB `now()` 예외), §7(저장소 `response_headers`, 만료 멱등 기록의 교차 기업 정리), §9(정리 작업), §11(나중에 추가하는 FK의 검증, 정적 검사 조건 정리). 근거: F-03 (a9b5147), F-07 (733627d).
- v1.0.7 · 2026-12-01 · F-07 nil 정리 컨텍스트·F-02b 판단 — §1(인덱스 선두 규칙의 PK 제외), §2(nil UUID 컨텍스트 예외), §7(만료 멱등 기록 정리: nil UUID 컨텍스트·안전장치·검토한 대안), §9(PROCESSING 회수 인덱스 보류, 정리 작업), §11(여러 기업 행 데이터 마이그레이션). 근거: F-07 (d65a74b), F-02b (100d208).
- 목적: Backend 2차 검토 P-1~P-9(PHASE 2 착수 전 확정 항목)에 대한 답. 공통 기반 코드에 들어가는 규칙만 모았다.
- v1.0 마감 조정: Backend 최종 대조(§10.5) M-3(lock_timeout 범위)·M-4(기준 4 검증 방법) 반영, M-1·M-2는 Task 배치(phase2-foundation-tasks.md F-02).
- v1.0 변경: Backend 3차 확인(backend-risk-review.md §9) 반영 — RLS 스파이크 기준 6~9 추가, 기준 5 잠정 수치(p95 2초, 오너 결정 DE-2), 후퇴 판단 시점, T-1 공유 잠금 행 갱신 금지(§3), T-2 보조 커넥션 풀 분리(§5), T-3 멱등 경합·거부+커밋 처리(§7), T-4 Worker 단일 인스턴스 DB 잠금 강제(§9). 관련 Task: F-01·F-02·F-03·F-06·F-07·F-09 (phase2-foundation-tasks.md).
- 표기: [사실]/[제안]/[가정]/[미확인] — architecture.md §0. 기술 동작 서술 중 [미확인]은 PHASE 2 첫 작업(P-10)에서 확인한다.

## 1. 테넌트 컬럼과 RLS 범위 (P-1, V-01)

**규칙: 기업 데이터를 담는 모든 테이블은 자기 행에 `company_id`를 가진다. 부모 조인으로 기업을 판정하지 않는다.**
v0.2 ERD는 "핵심 컬럼만" 적으면서 하위 테이블의 `company_id`를 빠뜨렸다. 생략이 아니라 누락이었고, v0.3에서 아래 테이블에 모두 추가한다.

`quotation_revision`, `quotation_line`, `quotation_status_history`, `account_address`, `pipeline_stage`, `opportunity_stage_history`, `opportunity_contact`, `code_value`, `team_member`, `role_permission`, `membership_role`, `integration_attempt`, `inbox_message`, `idempotency_record`, `mock_erp_order`.

- 하위 FK는 복합 FK `(company_id, parent_id) → parent(company_id, id)`. 부모에는 `UNIQUE(company_id, id)`.
- 유일 제약은 예외 없이 `company_id` 포함. `outbox_event`는 `UNIQUE(company_id, event_type, idempotency_key)`로 고친다.
- **인덱스 선두 규칙** (v1.0.3, F-02 (a23e9e6)): 모든 인덱스의 선두 컬럼은 `company_id`다. **예외는 큐 테이블(`integration_request`, `outbox_event`)의 Worker 교차 기업 점유용 인덱스뿐**이고, 형태는 `(status, next_attempt_at)` 부분 인덱스 `WHERE status IN (처리 대상 상태)`로 고정한다(§9). 유일 제약은 예외 없이 `company_id`를 포함하고, 화면·API가 쓰는 기업 범위 조회 인덱스는 큐 테이블이어도 `company_id` 선두 그대로다.
  - 규약 검사(`schema_conventions`)는 이 예외를 **인덱스 이름 단위 명시 목록**으로 둔다. 목록 밖에서 `company_id`가 선두가 아닌 인덱스는 실패.
  - (v1.0.7, F-02b (100d208)) **PK `(id)`는 선두 검사에서 제외**한다. 단건 조회용이고, RLS가 기업 조건을 더하므로 다른 기업 행으로 새지 않는다.
- **기업 컬럼 예외**: `company`(테넌트 루트), `app_user`, `user_session`, `currency`, `login_throttle`(v1.0.8, F-04 — 정규화 이메일 HMAC 키, 기업 이전 단계)은 `company_id` 컬럼이 없다. 다른 테이블의 `company_id → company(id)` FK는 **단순 FK**(복합 아님)다.

### RLS 적용 구분

| 구분 | 테이블 | 접근 방식 |
|---|---|---|
| **RLS 제외 (기업 이전 단계)** | `app_user`, `user_session`, `company_membership`, `security_event`, `currency`, `login_throttle`(v1.0.8, F-04) | IAM/Audit 모듈의 전용 리포지토리만 접근. 쿼리에 `company_id` 또는 `user_id` 조건을 코드로 강제하고 리뷰·테스트로 검증. `login_throttle`은 로그인 전(기업·사용자 미정)에 키(정규화 이메일 HMAC)로만 접근한다(dm §3.1) |
| **큐 테이블 (Worker 교차 기업 점유)** | `integration_request`, `outbox_event` | 앱 역할에는 일반 기업 정책. Worker 역할에는 **점유용 교차 기업 SELECT/UPDATE 정책** 추가. UPDATE는 컬럼 권한으로 `id`·`company_id` 제외(v1.0.6, 아래) |
| **RLS 적용** | 그 밖의 모든 업무 테이블 | `company_id = current_setting('app.company_id')::uuid` |
| **RLS 적용 (테넌트 루트, v1.0.3)** | `company` | 기업 컬럼이 없으므로 정책 식은 `id = current_setting('app.company_id')::uuid`. 런타임 역할은 자기 기업 행 하나만 본다 |

### `company` 테이블 (v1.0.3, F-02 (a23e9e6) 검수 판단)

- `company`는 테넌트 루트라 `company_id` 컬럼을 두지 않는다(위 기업 컬럼 예외). 그래도 **RLS는 적용**한다. 정책 식은 §2 D-1 형태 규칙과 같은 꼴인 `id = current_setting('app.company_id')::uuid`이고, `missing_ok`·`NULLIF`·`COALESCE`·text 비교는 금지한다. F-03 정책 식 검사에 이 식을 포함한다.
- 기업 생성·시드는 **마이그레이션/시드 경로**(`crm_owner` + 해당 기업 컨텍스트 설정)에서만 한다. 런타임 역할(`crm_app`, `crm_worker`)에는 `company` INSERT·DELETE 권한을 주지 않는다. UPDATE는 기업 설정 변경용으로 허용하며 RLS로 자기 행만 바뀐다.
- 로그인 흐름: `app_user`·`company_membership`(RLS 제외)으로 기업을 정한 뒤 기업 컨텍스트를 설정하고, **그 다음에** `company`를 읽는다(`/auth/me`). 컨텍스트 설정 전에 `company`를 읽는 코드는 두지 않는다.
- (v1.0.6, F-03 (a9b5147)) 다른 기업 테이블의 `company_id → company(id)` FK는 공통 믹스인(`CompanyScoped`)이 `UNIQUE(company_id, id)`와 함께 **자동으로 붙인다**. 규약 검사는 이 FK 누락을 실패로 본다. `company` 컬럼은 data-model §3.1의 최소 컬럼이고 `status`는 `ACTIVE|INACTIVE`다. `version`·`updated_at/updated_by`는 기업 설정 변경(PATCH, `If-Match`)을 구현하는 Task에서 추가한다(phase2-foundation-tasks §2 F-03 결과).
- **런타임 기업 생성은 MVP 밖**이다(기업 생성 UI 제외와 같음). 필요해지면 `SECURITY DEFINER` 함수 등으로 별도 설계한다.

### 큐 테이블 Worker 점유 정책 (v1.0.6, F-03 (a9b5147) 검수 판단 — 설계 이탈 수용)

- 점유 정책 `worker_claim_select`·`worker_claim_update`는 `crm_worker`에만 있고 `USING (true)`다. 허용 정책은 OR로 합쳐지므로 **`crm_worker`는 기업 컨텍스트를 설정한 뒤에도 큐 테이블에서는 모든 기업 행을 보고 갱신할 수 있다** [사실]. 큐 밖 업무 테이블은 일반 정책이라 영향이 없다(기준 4·7 합격).
- 점유 UPDATE의 `WITH CHECK (true)`가 기업 변경을 열지 않도록 **`crm_worker`의 큐 테이블 UPDATE는 컬럼 권한으로 좁히고 `id`·`company_id`는 제외**한다(테이블 수준 UPDATE 권한을 주지 않음). 기업 변경 시도는 `42501` [사실].
- **규칙: 큐 테이블에 컬럼을 추가하는 마이그레이션은 `enable_worker_claim()`을 다시 호출해 컬럼 권한을 맞춘다.** 빠뜨리면 새 컬럼 갱신이 런타임에 `42501`로 드러난다. `rls_check`(F-03 메타 검사)는 Worker의 테이블 수준 UPDATE 권한과 큐 밖 점유 정책을 실패로 검사한다.
- (v1.0.8, F-02c) **`enable_worker_claim()`은 마이그레이션 트랜잭션 안에서만 호출한다.** 이 함수는 점유 정책·컬럼 권한을 지웠다 다시 만드는 방식으로 멱등이고, 그 사이에 정책이 없는 순간이 다른 세션에 보이지 않는다는 원자성은 PostgreSQL DDL이 트랜잭션 안에서 실행된다는 전제에 기대기 때문이다. AUTOCOMMIT 커넥션에서 부르면 문장마다 커밋되어 정책·권한이 빠진 중간 상태가 드러날 수 있다. 권고: 함수가 **열린 트랜잭션(AUTOCOMMIT 아님)인지 스스로 검사**하고 아니면 실패한다.
- 큐 테이블 INSERT·DELETE는 일반 기업 정책을 받는다. Worker는 점유한 행의 `company_id`로 컨텍스트를 설정한 뒤 업무 테이블을 다룬다(§2 역할 표 그대로).
- 앱의 교차 점유 실행 옵션(`CROSS_COMPANY_CLAIM`)은 역할을 보지 않지만, DB 점유 정책이 `crm_worker`에만 있어 `crm_app` 세션은 `42704`/`22P02`로 막힌다. 앱 옵션에 역할 검사를 넣는 것은 **필수가 아니며 낮은 우선순위 개선**으로만 둔다.

## 2. DB 역할과 Worker 접근 (P-2, V-02)

| 역할 | 용도 | RLS | 비고 |
|---|---|---|---|
| 부트스트랩 관리자 (v1.0.3) | 역할 생성 마이그레이션(0002)의 로그인 계정 | 런타임 사용 금지 | DDL은 `SET LOCAL ROLE crm_owner`로 실행해 객체 소유자는 `crm_owner`. 자격 증명은 `migrate` 서비스에만 두고 `api`·`worker`에는 주지 않는다. 0002 이후 마이그레이션은 `crm_owner`로 접속해도 된다 |
| `crm_owner` | 테이블 소유, 마이그레이션·시드 | **FORCE RLS 적용 대상(BYPASSRLS 없음)**. 시드·관리 작업은 기업 컨텍스트를 설정해 수행 (v1.0.3) | 앱·Worker 런타임에서는 사용 금지. 시드 경로는 F-03 판정(아래 "시드 경로", v1.0.6) |
| `crm_app` | API 프로세스 | 적용 (소유자 아님, BYPASSRLS 없음) | `audit_log` UPDATE/DELETE 권한 없음 |
| `crm_worker` | Worker 프로세스 | 적용 + 큐 테이블 점유 정책 | 점유 후 건별로 기업 컨텍스트를 행의 `company_id`로 설정하고(`set_config('app.company_id', 행의 company_id, true)`), 업무 테이블은 일반 정책으로 처리 |

- 테이블에 `FORCE ROW LEVEL SECURITY`를 걸어 소유자 우회 가능성도 닫는다. F-01에서 확인됨 [사실]: ENABLE만 하면 소유자는 정책을 우회하고, FORCE 뒤에는 소유자도 정책을 받는다. 단 **슈퍼유저와 `BYPASSRLS` 역할은 FORCE여도 우회한다**(근거: tech-facts-verification.md §3.2 (8362723), PG-3).
- 기업 컨텍스트는 트랜잭션마다 `SET LOCAL`(또는 동등한 `set_config('app.company_id', :id, true)`, **구현은 후자**)로 설정한다(커넥션 풀 누수 방지). 세 번째 인자 `true`가 같은 트랜잭션 한정이라 의미가 같고, 바인드 파라미터를 쓸 수 있어 문자열 조립이 없다(v1.0.3, F-02 (a23e9e6)). 세션 수준 `SET`·`set_config(…, false)`는 금지. 아래에서 `SET LOCAL`이라 쓴 곳은 둘 다를 가리킨다.
- **`SET LOCAL`은 트랜잭션을 시작한 뒤에 실행한다.** [사실] 트랜잭션 밖에서 쓰면 경고만 나고 효과가 없다(근거: tech-facts-verification.md §1·§3.3 (8362723), PG-2, PostgreSQL 18 `SET` 문서). Unit of Work가 트랜잭션 시작 직후 설정한다(F-02 인수 조건). F-02 구현: 세션 `after_begin`에서 `set_config`, AUTOCOMMIT 커넥션은 거부(F-02 (a23e9e6)).
- 컨텍스트 없이 실행된 쿼리는 0행이 아니라 **오류**가 나야 한다. F-01에서 확인됨 [사실]: `current_setting('app.company_id')`(missing_ok 없음)는 **그 세션에서 한 번도 설정하지 않았을 때만** `42704 unrecognized configuration parameter`를 낸다. 같은 세션에서 `SET LOCAL`을 한 번이라도 쓴 뒤에는 트랜잭션이 끝나도 값이 **빈 문자열 `''`**로 남아 `current_setting`은 오류를 내지 않고, 정책 식의 `::uuid` 변환에서 `22P02`(invalid input syntax for type uuid)가 난다. 풀에서 재사용되는 커넥션(SQLAlchemy reset-on-return = ROLLBACK 뒤 포함)이 바로 이 경우다(근거: tech-facts-verification.md §1 D-1·§3.3 (8362723), PG-1·PG-2. 빈 문자열로 남는 동작은 실행으로만 확인, 문서 문장 없음).
- **규칙: RLS 정책 식은 정확히 `company_id = current_setting('app.company_id')::uuid` 형태로 쓴다.** `current_setting`에 `missing_ok`(두 번째 인자 `true`)를 주거나, `NULLIF(…, '')`·`COALESCE`로 감싸거나, text로 비교하지 않는다. 감싸면 컨텍스트 미설정이 오류가 아니라 **0행으로 조용히 통과**한다(PG-2 마지막 줄). F-03은 모든 정책 식이 이 형태인지 `pg_policies`로 검사하는 테스트를 둔다(phase2-foundation-tasks.md F-03).
- (v1.0.7, F-07 (d65a74b)) **nil UUID(`00000000-0000-0000-0000-000000000000`) 컨텍스트는 만료 멱등 기록 정리 전용 예외다**(§7 "만료 멱등 기록 정리"). 일반 컨텍스트 설정 함수는 nil을 거부하고, `company.id`는 nil일 수 없다(dm §3.1 CHECK).

### RLS 스파이크 합격 기준 (PHASE 2 Foundation 첫 주)

1. 커넥션 풀이 커넥션을 재사용할 때 이전 요청의 기업 값이 남지 않는다(교차 요청 테스트).
2. 컨텍스트 미설정 쿼리는 오류로 실패한다.
3. `crm_app`과 `crm_worker`는 테이블 소유자 권한으로 정책을 우회할 수 없다.
4. Worker 2개가 서로 다른 기업 요청을 동시에 처리해도 격리가 유지된다. **검증 방법: 테스트가 `crm_worker` 역할 트랜잭션 2개를 직접 열어** 각각 다른 기업 컨텍스트로 큐 행을 점유·처리하게 하고, 서로의 업무 행이 보이거나 써지지 않음을 확인한다(운영에서는 Worker 1개 — T-4 — 이지만 RLS 격리 자체를 검증하기 위해).
5. 대표 목록·집계 쿼리의 RLS 적용 전후 실행 계획과 응답 시간을 기록한다. **잠정 합격 수치: 오너 결정 DE-2 부하(기업당 고객 1만·기회 5만·활동 20만)에서 RLS 적용 상태로 p95 2초 이내.** 스파이크 환경 수치이며 최종 성능 검증은 PHASE 4.
6. **쓰기 격리**(`WITH CHECK` 포함 정책): 기업 A 컨텍스트에서 기업 B 값으로 INSERT하거나 행의 기업을 B로 바꾸는 UPDATE는 `42501` 오류. 기업 B 행을 대상으로 한 UPDATE·DELETE는 **오류 또는 영향 0행이며 대상 행은 불변**. 앱은 0행 갱신을 기존 조건부 갱신 규칙대로 404/409로 처리한다. [사실] B 행은 A 컨텍스트에서 보이지 않으므로 UPDATE·DELETE의 대상이 없어 오류 없이 0행이 된다(근거: tech-facts-verification.md §1 D-2·§3.4 (8362723), PG-4).
7. **`crm_worker`의 큐 밖 접근 차단**: Worker 역할은 큐 테이블(`integration_request`, `outbox_event`)에서만 교차 기업 점유가 되고, 그 밖의 업무 테이블은 기업 컨텍스트 없이 읽거나 쓸 수 없다.
8. **테스트는 실제 런타임 역할로 접속**: 스파이크와 격리 테스트는 `crm_app`·`crm_worker` 역할로 접속해 실행한다. 소유자(`crm_owner`)나 슈퍼유저로 돌린 결과는 합격 근거가 아니다. [사실] 슈퍼유저는 `FORCE ROW LEVEL SECURITY`여도 정책을 우회한다 — 테스트 하네스의 관리자(슈퍼유저) 접속 결과는 RLS 근거가 아니다(근거: tech-facts-verification.md §3.2 (8362723), PG-3).
9. **풀 재사용 커넥션의 미설정 오류**: 앞 요청이 `SET LOCAL`로 기업을 설정했던 커넥션을 풀에서 다시 받아 쓰는 경우를 포함해, 컨텍스트 없이 쿼리하면 오류(`42704` 또는 `22P02`)가 난다 — **0행이면 불합격**. 재사용 커넥션에서는 `22P02`가 정상 결과다(위 D-1 사실). 오류 코드를 `42704` 하나로 가정하지 않는다.

**후퇴 판단 시점:** F-03 스파이크에 **2단위(Worker PR 2개 분량) 안에** 1~4, 6~9 중 해결하지 못한 항목이 남으면 후퇴를 판단한다. 기준 5만 미달이면 원인(인덱스·정책 식)을 먼저 고치고, 그래도 안 되면 같은 시점에 판단한다.
**후퇴 조건:** RLS를 빼고 앱 자동 필터 단독으로 간다. 오너에게 보고하고 격리 테스트 스위트(2개 기업 교차 호출)를 필수 게이트로 격상한다. DB 역할 분리(`crm_app`이 소유자가 아님)는 후퇴해도 유지한다.

### F-03 판정 (v1.0.6, F-03 (a9b5147))

- **[사실] RLS는 F-03에서 도입으로 판정됐다(2026-12-01, Architect 결론). 후퇴 조건에 해당하지 않는다.** 기준 1~4·6~9는 런타임 역할 접속의 자동 테스트로 합격했고(직접 SQL로 ORM 자동 필터 없이 판정), 기준 5는 **잠정 합격**이다 — DE-2 부하·동시 25에서 RLS 적용 p95 최대 420ms(활동 집계, 잠정선 2초). 적용 전후 차이는 측정 순서 영향과 같은 크기(±11%)였다. 최종 성능 검증은 그대로 PHASE 4(기준 5). 근거: `docs/backend/rls-spike-report.md` §1·§4.
- **앱 자동 필터는 유지한다.** 정책만 있고 앱 조건 `company_id = :c`가 없으면 순차 스캔·해시 조인이 있는 쿼리에서 정책 식이 행마다 평가되어 p95가 약 2배였다. 앱 조건과 정책 식이 함께 있으면 정책은 `One-Time Filter` 한 번으로 접혀 실행 계획이 같다(보고서 §4.2·§4.3). 부수 효과: 앱 조건의 기업과 DB 컨텍스트 기업이 다르면 오류가 아니라 0행이다.
- **후퇴 대비 조항은 "해당 없음(도입)"으로 정리한다**: 격리 교차 스위트(F-05)의 필수 게이트 격상, Core·직접 SQL 정적 검사의 CI 실패 게이트 격상(§11), `rls_check`·기준 테스트 제거는 하지 않는다. 단 **정적 검사(`raw_sql_check`) 자체와 `rls_check`·F-03 기준 테스트는 유지**한다.
- 개발 Compose `db`의 `/dev/shm` 기본 64MB에서는 동시 병렬 쿼리가 `DiskFull`로 실패했다(RLS 무관, 측정은 `shm_size: 256mb`). Compose 반영은 phase2-foundation-tasks §2 F-02b.

### 시드 경로 (v1.0.6, F-03 (a9b5147) 판정)

- 시드·기업 생성은 **`crm_owner`(BYPASSRLS 없음)**로 한다. 열린 트랜잭션에서 기업마다 `set_config('app.company_id', <기업>, true)`를 설정한 뒤 `company` INSERT와 그 기업의 시드 행을 넣고, 다음 기업으로 넘어갈 때 컨텍스트를 다시 설정한다(공통 함수 `migration_ops.create_company`). 부트스트랩 관리자 접속이면 먼저 `SET LOCAL ROLE crm_owner` — 슈퍼유저도 `SET ROLE crm_owner` 뒤에는 정책을 받는다 [사실].
- **부트스트랩 자격 증명은 `migrate`(및 같은 일회성 시드) 서비스에만** 둔다. 런타임 역할은 `company` INSERT·DELETE 권한이 없다(§1).

## 3. 교차 집계 불변식과 잠금 순서 (P-3, V-03)

조건부 갱신(`WHERE status=? AND version=?`)은 **한 행**의 경쟁만 막는다. 다른 행을 읽고 판단하는 규칙은 **판단 근거가 되는 상위 행을 잠그고** 검사한다.

### 3.1 전역 잠금 순서 (교착 방지)

```
company_membership → lead → account → opportunity → quotation → quotation_revision → integration_request → number_sequence
```

- 한 트랜잭션은 이 순서대로만 잠근다. 역순으로 잠가야 하면 설계를 다시 본다.
- 같은 종류의 행 여러 개는 `id` 오름차순으로 잠근다.
- 채번(`number_sequence`)은 항상 마지막이다. 한 트랜잭션에서 여러 번호를 받으면 문서 유형 순서(고객 → 기회 → 견적)를 지킨다(V-21).

### 3.2 규칙별 잠금표

| 불변식 | 변경하는 쪽이 잠그는 행 | 경쟁하는 쪽이 잠그는 행 |
|---|---|---|
| 열린 견적이 있으면 Lost 거부 `[DE B4]` | Lost: `opportunity FOR UPDATE` → 해당 계보의 `quotation FOR UPDATE` | 제출·승인·발송·개정 생성: `opportunity FOR SHARE` → `quotation FOR UPDATE` |
| 발송은 `allows_quote_send` 단계에서만 `[DE B3]` | 발송: `opportunity FOR SHARE` → `quotation_revision FOR UPDATE` | 단계 변경: `opportunity FOR UPDATE` |
| 열린 기회·미결 견적이 있으면 보관 거부 `[DE A1]` | 보관: `account FOR UPDATE` | 기회 생성·Lead 전환·견적 생성: `account FOR SHARE` |
| 보관 고객에는 새 연결 금지 | (위와 같음) | 활동·담당자 연결: `account FOR SHARE` |
| 비활성 membership에 배정 금지 `[DE C2]` | 비활성화: `company_membership FOR UPDATE` | 소유자 지정·이관·Task 배정: `company_membership FOR SHARE` |
| Lead 전환은 한 번 `[DE B2]` | 전환: `lead FOR UPDATE` → (기존 고객이면) `account FOR SHARE` | — |
| 견적 계보 파생 값(`latest_status`·`latest_revision_no`·`latest_expires_at`·`latest_subtotal`·`latest_grand_total`)은 최신 개정과 같다 (v1.0.9, P3-0a, dm §3.3) | 파생 값을 바꾸는 명령(제출·승인·반려·발송·수락·거절·철회·개정·라인 저장): `quotation FOR UPDATE` → `quotation_revision FOR UPDATE`(잠금 순서 §3.1) | 같은 계보의 다른 변경 명령: `quotation FOR UPDATE` |

- `FOR SHARE` 끼리는 서로 막지 않으므로 같은 고객 아래 기회를 동시에 여러 개 만드는 일반 작업은 경합하지 않는다. F-01에서 확인됨 [사실]: `FOR SHARE` 보유 중 다른 트랜잭션의 `FOR SHARE`·`FOR KEY SHARE`는 즉시 성공하고 `FOR UPDATE`·`FOR NO KEY UPDATE`·UPDATE는 막힌다(근거: tech-facts-verification.md §3.5 (8362723), PG-5, PostgreSQL 18 Table 13.3).
- **T-1: 한 트랜잭션에서 `FOR SHARE`로 잠근 행은 그 트랜잭션에서 갱신하지 않는다.** 두 트랜잭션이 같은 행을 공유 잠금한 뒤 둘 다 갱신하려 하면 교착이 난다. 갱신이 필요한 행은 처음부터 `FOR UPDATE`로 잠근다. 예: 기회 생성 시 `account`는 공유 잠금만 하고, `account`의 파생 값(예: 열린 기회 수)을 갱신하는 설계는 하지 않는다. 리뷰 체크리스트 항목으로 둔다. [사실] 같은 행을 `FOR SHARE`로 잡은 두 트랜잭션이 둘 다 UPDATE하면 하나가 `40P01 deadlock detected`로 실패함을 재현했다(근거: tech-facts-verification.md §3.5 (8362723), PG-5b).
- 수락 트랜잭션: `opportunity FOR UPDATE` → `quotation FOR UPDATE` → `quotation_revision FOR UPDATE` → `integration_request` 삽입.

### 3.3 잠금 규칙 위반 검출 (v1.0.3, F-02 (a23e9e6))

- 업무 행 잠금은 공통 헬퍼(`lock_rows`/`lock_row`)로 하고, 헬퍼가 전역 잠금 순서(§3.1) 위반과 T-1 위반(공유 잠금 행의 갱신·삭제·`FOR UPDATE` 승격·일괄 갱신)을 실행 중에 검출한다.
- **운영 외 환경(개발·테스트·CI)은 예외를 던져 실패**시키고, **운영은 오류 로그만 남기고 진행**한다. 운영에서 요청을 막지 않는 이유는 검출 로직의 오탐이 업무 중단으로 번지지 않게 하기 위해서다. 리뷰 체크리스트(F-09)의 잠금 항목은 그대로 둔다.

## 4. 모듈 간 동기 훅과 역방향 참조 (P-4, V-03)

architecture §4.3의 "하류 → 상류만 의존" 규칙은 유지한다. 그러나 상류가 같은 트랜잭션 안에서 하류의 상태를 확인하거나 거부해야 하는 경우가 있다. 비동기 이벤트로는 거부할 수 없으므로 **동기 훅**을 둔다.

**규칙:** 상류 모듈이 `public.py`에 훅 인터페이스(Protocol)를 선언하고, 하류 모듈이 구현을 만들어 앱 시작 시(composition root) 등록한다. 상류는 하류를 import하지 않는다. 훅은 같은 트랜잭션·같은 잠금 규칙 안에서 실행된다.

| 상류 훅 (선언) | 하류 구현 | 용도 |
|---|---|---|
| `customer.public.AccountArchiveGuard` | Sales, Quotation | 열린 기회·미결 견적이 있으면 차단 사유 반환 |
| `sales.public.OpportunityLoseHook` | Quotation | 유효 PENDING_APPROVAL/APPROVED/SENT가 있으면 차단, 유효 DRAFT는 같은 트랜잭션에서 WITHDRAWN 처리 `[DE A-4]` |
| `sales.public.OpportunityStageChangeGuard` | Quotation | (현재는 경합 잠금으로 충분, 확장용 예약) |
| `sales.public.OpportunityOwnerChangedHook` | Quotation | 견적 소유자 동기화 |
| `iam.public.MembershipDeactivationGuard` | Customer, Sales, Activity | 열린 소유 레코드 수 반환 → 관리자 이관 안내 `[DE C2]` |
| `quotation.public.QuotationAcceptedHandler` (v1.0.5) | Integration | **필수.** 도메인 이벤트 `QuotationAccepted`(수락 버전 ID, 상업 스냅샷 생성에 필요한 값)를 받아 **같은 트랜잭션에서** `integration_request`(상업 스냅샷·`event_id` 고정)와 Outbox `crm.quotation.accepted`를 삽입 (dm §3.3 수락 트랜잭션, ic §2) |
| `customer.public.CustomerChangedHandler` (v1.0.5) | Integration | **필수.** Customer 생성·연동 대상 변경·비활성화 사실을 받아 **같은 트랜잭션에서** Outbox `crm.customer.*` 기록 (ic §3) |
| `iam.public.SECURITY_EVENT_RECORDER` (v1.0.8, F-06) | Audit | 보안 이벤트를 `security_event`에 기록(iam → audit import 금지라 iam이 선언하고 audit가 구현, §5) |
| `iam.public.CODE_USAGE_GUARD` (v1.0.8, F-08 구현 기록) | PHASE 3에서 코드를 쓰는 모듈(Lead·Opportunity 등) | 사용 중인 공통 코드 삭제 거부(비활성화만). 지금은 자리와 테스트 대역. **선택 훅** — 필수화 여부에 대한 Architect 판단 기록 없음 |
| `iam.public.BASE_CURRENCY_CHANGE_GUARD` (v1.0.8, F-08 구현 기록) | PHASE 3 견적·기회 모듈 | 거래 데이터가 있으면 기업 기준 통화 변경 거부. 지금은 자리와 테스트 대역. **선택 훅** — 필수화 여부에 대한 Architect 판단 기록 없음 |

**등록·실행 규칙 (v1.0.5, F-09 (05398a6) 검수 판단)**
- **등록 지점은 composition root `chz_crm/composition.py` 하나**다. 훅 자리(`HookPoint`)는 그곳의 `HOOK_POINTS`에 선언 목록으로 모으고, 하류 구현도 그곳의 `register_hook_implementations`에서만 등록한다. 모듈 내부·`main` 등 다른 곳에서 등록하지 않는다.
- **필수 훅**(`required=True`)에 구현이 없으면 **앱 시작이 실패**한다(`create_app`이 레지스트리 `validate()` 호출). 수락·고객 변경 연동 기록 훅은 필수다 — 미등록 상태로 뜨면 연동 기록이 조용히 빠지기 때문이다.
- 훅이 예외를 내면 호출한 트랜잭션 **전체가 롤백**된다(훅은 넘겨받은 세션만 쓰고 커밋·롤백하지 않는다). 수락 훅의 경우 ACCEPTED·WON·`integration_request`·Outbox가 함께 롤백되어 원자성이 유지된다(`[DE D6]`). "연동 실패는 ACCEPTED/WON을 되돌리지 않는다"는 커밋 뒤 Worker 전달 실패를 말하며, 같은 트랜잭션의 기록 실패와는 다르다.
- **필수 판정**: F-09 구현은 "필수 훅 = 구현 1개 이상 등록". PHASE 3에서 여러 모듈의 구현이 **모두** 있어야 하는 가드(예: `AccountArchiveGuard` = Sales·Quotation 둘 다, `MembershipDeactivationGuard` = Customer·Sales·Activity)는 `HookPoint`에 **필수 구현 모듈 목록**을 두고, 목록의 모듈이 하나라도 등록하지 않으면 시작 실패로 확장한다(그 확장은 해당 가드를 추가하는 PHASE 3 Task에서).

하류 → 상류 직접 호출(일반 의존)은 그대로 허용한다. 예: 수락 시 Quotation이 `sales.public.mark_won(opportunity_id, revision_id, won_amount)`를 호출.

**역방향 참조:** 상류 테이블이 하류 행을 가리키는 컬럼은 **FK 없는 ID 참조**로 둔다. 무결성은 그 값을 쓰는 단일 트랜잭션(예: 수락)이 보장한다.
- `opportunity.won_quotation_revision_id` (Sales → Quotation): FK 없음.
- `lead.converted_opportunity_id`: 같은 Sales 모듈 안이므로 FK 유지.

## 5. 거부하되 기록은 커밋 (P-5, V-04)

"요청 1건 = 트랜잭션 1건, 오류면 롤백"이 기본이다. 예외는 아래 두 가지 방식만 쓴다.

| 방식 | 언제 | 구현 |
|---|---|---|
| **A. 거부 결과 + 커밋** | 같은 업무 트랜잭션의 일부 기록을 남긴 채 업무 전이를 거부할 때 (만료 기록) | application 서비스가 예외 대신 `Rejected(code, effects_committed=True)` 결과를 반환한다. Unit of Work가 **커밋한 뒤** API 계층이 409로 변환한다. 이때 영속화되는 것은 만료 이력 같은 "사실 기록"뿐이고, 업무 전이는 하지 않는다 |
| **B. 독립 트랜잭션** | 요청 결과와 무관하게 항상 남겨야 하는 보안 기록 (로그인 실패, 권한 거부 반복) | `security_event`에 별도 커넥션·트랜잭션으로 기록한다. 업무 트랜잭션 롤백의 영향을 받지 않는다 |

- `security_event`: `company_id` NULL 허용(로그인 전), RLS 제외, 운영 관리자의 감사 조회는 Audit 모듈이 `company_id` 조건을 코드로 강제해 읽는다. `audit_log`는 기업 업무 감사 전용으로 `company_id NOT NULL`을 유지한다.
- **T-2: 방식 B는 보조 커넥션 풀을 따로 둔다.** 업무 트랜잭션이 주 풀의 커넥션을 쥔 채 같은 풀에서 하나 더 받으면, 풀이 가득 찼을 때 요청끼리 서로 기다리는 고갈이 생긴다. 보조 풀은 작게(예: 2~5개) 잡고 `security_event` 기록과 채번 사전 할당(§8)에만 쓴다. 보조 풀 커넥션도 `crm_app` 역할을 쓴다.
- 방식 A에서 커밋되는 것은 만료 이력과 그 Audit뿐이다. 멱등 기록은 §7 T-3 규칙을 따른다.
  - (v1.0.8, F-06) Unit of Work의 거부+커밋 검사는 **행 단위로 좁히는 훅**을 둔다 — 테이블 단위가 아니라 행 단위로 "만료 이력과 그 감사 행"만 커밋 대상으로 인정하고, 그 밖의 변경이 섞이면 실패한다.

### `security_event` 기록 규칙 (v1.0.8, F-06·F-06b·F-04 검수 판단)

- **추가 전용**: 런타임 역할의 `security_event` UPDATE·DELETE(·TRUNCATE) 권한을 회수한다(`audit_log`와 같음). 컬럼 `outcome`·`trace_id`를 둔다(dm §3.4).
- **이메일 원문은 저장하지 않는다**(F-06b): 계정이 있으면 `user_id`, 입력 이메일은 `login_throttle`과 같은 정규화·같은 키의 HMAC(`email_hmac`)과 마스킹 값(`email_masked`)만 남긴다(dm §3.4).
- **기록 위치**: iam은 audit를 import하지 않는다(F-09 의존 규칙). 그래서 `security_event` 기록은 **iam이 선언한 훅(`SECURITY_EVENT_RECORDER`)을 audit가 구현**하는 방식(또는 shared 헬퍼)으로 한다. audit 모듈이 다른 모듈에 내놓는 것은 **조회뿐**이고, 다른 모듈이 audit의 기록 함수를 직접 부르지 않는다(§4 표).
- **기록 실패 처리 — 보안 통제는 닫힌 쪽으로**:
  - **로그인 실패 횟수 기록(`login_throttle`) 실패 = 요청 실패**다. 횟수를 못 남기고 로그인 시도를 계속 받으면 잠금이 무력화되기 때문이다.
  - **그 밖의 보안 이벤트 기록 실패**는 오류 로그(`traceId`·이벤트 유형)를 남기고 요청은 진행한다. **연속 실패는 운영 경보 대상**이다(F-06 구현: 연속 실패 수 설정값 이상이면 CRITICAL 경보 로그).

### 감사 행위 등록 목록 (v1.0.8, F-06 검수 판단)

- 감사 대상 행위는 **shared 한 곳의 등록 목록**(F-06 구현 `AUDIT_ACTIONS`)으로 관리하고, 항목마다 **소유 모듈**을 적는다. 목록 밖 행위 이름으로는 기록할 수 없다. PHASE 3 모듈은 자기 행위를 이 목록에 추가한다.
- 권고: **상태 전이 명령의 감사 누락을 잡는 공통 테스트**(전이 명령마다 감사 행이 생기는지 확인하는 공통 틀)를 두고, PHASE 3 수직 단위가 자기 전이 명령을 등록한다.

## 6. 업무 시각 주입 (P-9, V-10)

- 업무 규칙에 쓰는 "현재 시각"은 앱의 `Clock.now()`(UTC)로 얻어 SQL에 **바인드 파라미터로** 넘긴다. 업무 판정에 SQL `now()`·`CURRENT_TIMESTAMP`는 쓰지 않는다. `created_at` 같은 기록 시각도 같은 Clock을 쓴다.
- **예외 (v1.0.6, F-07 (733627d) 검수 판단)**: 업무 판정이 아닌 **보존 기간 정리**(만료 멱등 기록 삭제, §7)는 RLS 정책 식과 삭제 조건에 DB `now()`를 쓸 수 있다. 정책 식은 바인드 값을 받을 수 없고, 정리 시각이 몇 초 어긋나도 업무 결과가 바뀌지 않기 때문이다. 이 예외는 보존 정리에만 적용하고, 앞으로 다른 보존 정리도 같은 기준을 따른다. 업무 SQL `now()` 금지 검사(`business_time_check`)는 해당 정책·정리 쿼리만 근거와 함께 허용 목록에 둔다.
- 테스트는 Clock을 고정·이동시켜 만료·지연·재시도 경계를 검증한다 `[DE G3]`.
- 한 요청 안에서는 같은 `now` 값을 쓴다(요청 시작 시 1회 취득).
- 경계 시각은 저장한다(조회 때 계산하지 않음):
  - 견적 `expires_at` = (`valid_until` + 1일) 00:00을 기업 시간대로 환산한 UTC. 만료 판정은 `now >= expires_at`.
  - Task `due_at`: 날짜만 입력하면 다음 날 00:00(기업 시간대)의 UTC, 시각을 입력하면 그 시각. 지연 판정은 `status='OPEN' AND now >= due_at` `[DE C]`.
  - 기업 시간대를 바꿔도 이미 저장된 `expires_at`·`due_at`은 움직이지 않는다.

## 7. 멱등 (P-6, V-13)

두 층으로 나눈다. DE 정의(입력 기준)가 업무 규칙이고, `Idempotency-Key`는 전송 재시도용 보조 장치다.

| 층 | 대상 | 판정 | 결과 |
|---|---|---|---|
| **업무 멱등** (DE 정의) | Lead 전환, 견적 수락 | 이미 처리된 대상이면 **정규화된 입력의 해시**를 저장값과 비교 | 같으면 첫 결과를 200으로 다시 반환(권한 재검사), 다르면 409 `ALREADY_CONVERTED` / `ALREADY_ACCEPTED` + 권한 범위 안의 기존 결과 링크. 새 기록 없음 |
| **전송 멱등** | 모든 생성·행위 POST (전환·수락·재개는 필수) | `(company_id, user_id, key)` | 같은 키·같은 요청 해시면 저장된 응답 재생, 같은 키·다른 요청 해시면 422 `IDEMPOTENCY_KEY_REUSED` |

- 키는 다르고 입력이 같은 재요청(새로고침 후 재시도)은 업무 멱등이 잡아 200을 반환한다. v0.2의 "다른 키면 409"는 철회한다.
- 입력 해시: 전환은 `[DE 인수 기준 B]`의 비교 필드(재사용 고객·담당자 ID 또는 생성 값, 기회명, 담당자, 입력 예상금액·날짜, 빈 값 = 빈 값)를 정규화해 계산한다. 기본값은 첫 요청에서 확정하고 저장한다. `lead.conversion_input_hash`, `quotation_revision.acceptance_input_hash`. (v0.2의 `lead.conversion_idempotency_key`는 삭제)

### 저장소

```
idempotency_record(
  company_id, user_id, idem_key, request_hash,
  status 'IN_PROGRESS'|'COMPLETED', response_status, response_body jsonb, response_headers jsonb, resource_ref,
  created_at, expires_at,
  UNIQUE(company_id, user_id, idem_key))
```
- 업무 변경과 **같은 트랜잭션**에서 `IN_PROGRESS`로 먼저 삽입한다. 같은 키의 동시 요청은 유일 제약에서 대기하고, 앞 요청이 커밋되면 `COMPLETED` 응답을 재생한다. 앞 요청이 롤백되면 행도 사라지므로 뒤 요청이 처음부터 진행한다.
- `response_headers` (v1.0.6, F-07 (733627d) 설계 이탈 수용): 재생 때 복원하는 헤더는 **`ETag`·`Location`만**(허용 목록)이다. `Set-Cookie` 등 다른 헤더는 저장하지 않는다.
- 보존 24시간, 일 1회 정리 작업(Worker) — 방식은 아래 "만료 멱등 기록 정리".

### T-3: 경합과 거부+커밋 때의 멱등 행 처리

| 상황 | 처리 |
|---|---|
| 같은 키의 요청 둘이 동시에 도착 | 뒤 요청은 `IN_PROGRESS` 삽입에서 유일 제약 대기. 앞 요청 커밋 후 → 유일 제약 위반을 받으면 **새 트랜잭션에서** 행을 다시 읽어 `COMPLETED` 응답을 재생(권한 재검사). 앞 요청이 롤백됐으면 삽입이 성공하므로 처음부터 진행 |
| 대기 시간 상한 | `lock_timeout`(예: 5초)을 넘기면 409 `IDEMPOTENCY_IN_PROGRESS` — 화면은 같은 키로 잠시 후 재시도. **`lock_timeout`은 멱등 행 삽입 구간에만 적용한다**: 삽입 직전에 `SET LOCAL lock_timeout`, 삽입 직후 기본값으로 되돌린다. 업무 행 잠금(§3)에는 적용하지 않는다 (M-3). F-01에서 확인됨 [사실]: `SET LOCAL lock_timeout`은 그 트랜잭션에만 적용되고 `SET LOCAL lock_timeout = DEFAULT`로 되돌릴 수 있다. 같은 키의 미커밋 삽입이 있으면 뒤 삽입은 유일 인덱스에서 대기하다 `55P03`, 앞 트랜잭션 커밋 시 `23505`, 롤백 시 성공한다. **`lock_timeout` 초과는 트랜잭션 전체를 중단 상태로 만든다**(이후 문장은 `25P02`) — 그래서 409 `IDEMPOTENCY_IN_PROGRESS`는 **업무 트랜잭션 롤백과 함께** 반환한다. 같은 트랜잭션에서 계속 진행해야 하는 경우에만 삽입 앞에 SAVEPOINT를 둔다(근거: tech-facts-verification.md §1·§3.7 (8362723), PG-6) |
| 성공(2xx) | 같은 트랜잭션에서 `COMPLETED`로 바꾸고 응답 저장 |
| 422·409·412·403 등 일반 거부 | 업무 트랜잭션 롤백 → `IN_PROGRESS` 행도 사라진다. 키는 묶이지 않음 (api-conventions §8) |
| 거부+커밋(§5 방식 A, 만료 기록) | 커밋 전에 **`IN_PROGRESS` 행을 삭제**한 뒤 만료 이력만 커밋한다. 거부 응답은 키에 묶지 않는다. 같은 키로 다시 오면 처음 요청처럼 처리되고, 이미 만료가 기록되어 있으므로 같은 409가 나온다(만료 이력 추가 없음) |
| 업무 멱등과의 관계 | 업무 멱등(입력 해시)은 대상 행에 저장되므로 키와 무관하게 동작. 키 기록이 없어도 "같은 입력 → 첫 결과"는 보장된다 |

### 만료 멱등 기록 정리 (v1.0.6, F-07 (733627d) 검수 판단 — (a) 방식 확정)

- `idempotency_record`는 일반 기업 테이블(RLS 적용)이고 큐 테이블이 아니다. 교차 기업 정리를 위해 **`crm_worker`에만 SELECT·DELETE 정책 `USING (expires_at < now())`**를 추가한다. Worker는 이 정책으로 **일 1회, 작은 묶음으로** 만료 행을 삭제한다.
- (v1.0.7, F-07 (d65a74b)) **기업 컨텍스트 없이는 실패한다** [사실, F-07 재현]: 허용 정책은 OR로 합쳐지므로 만료 정책과 함께 일반 기업 정책 식도 평가되고, 컨텍스트가 없으면 그 식의 `current_setting`·`::uuid`에서 `42704`·`22P02`가 난다(§2). v1.0.6의 "기업 컨텍스트 없이"는 이 점을 빠뜨렸다.
- **해결 (v1.0.7): 정리 트랜잭션에서만 기업 컨텍스트를 nil UUID(`00000000-0000-0000-0000-000000000000`)로 설정한다.** 이 값은 어떤 기업과도 일치하지 않으므로 기업 정책은 모든 행에서 거짓이 되고, `crm_worker` 만료 정책으로 만료 행만 보인다.
- **안전장치 (필수)**:
  1. `company.id <> '00000000-0000-0000-0000-000000000000'` CHECK(dm §3.1) — nil이 실제 기업이 될 수 없다.
  2. 일반 컨텍스트 설정 함수(Unit of Work 등)는 nil을 거부한다.
  3. nil 설정은 **정리 모듈의 전용 함수 하나만** 한다. 다른 곳에서 nil을 쓰지 않음을 정적 테스트로 검사한다.
  4. 정리 트랜잭션은 **만료 삭제 외 다른 문장을 실행하지 않는다.**
  5. nil 컨텍스트 상태에서 다른 기업 테이블의 읽기·쓰기가 막힘(0행·삽입 거부)을 테스트한다.
- 이 정책으로는 만료 행만 보이므로 유효 기록은 Worker에게 노출되지 않는다. INSERT·UPDATE와 `crm_app`의 접근은 일반 기업 정책 그대로다. `now()` 사용은 §6 예외(보존 정리)다.
- 검토한 대안 (v1.0.7, 채택 안 함): 정리 전용 DB 역할(janitor)을 두고 일반 기업 정책을 런타임 역할로 한정(`TO crm_app, crm_worker`)하면 정리 역할에는 만료 정책만 적용된다. 구조상 더 깔끔하지만 역할·자격 증명이 하나 늘어나 MVP에서는 택하지 않는다. **정리 대상 테이블이 늘어나면 재검토**한다.
- 택하지 않은 (b) 기업별 반복: `company` 테이블도 RLS라 Worker가 기업 목록을 얻을 경로가 없다.
- **같은 방식(Worker 전용·만료 행만 보이는 정리 정책)이 앞으로 다른 보존 정리의 기준**이다. 정책 식 검사(`rls_check`)의 허용 정책 목록에 이 정책을 올린다.
- F-07 구현(733627d)의 `purge_expired`는 현재 기업 컨텍스트 안에서만 지운다 — F-07 rebase 때 이 정책과 Worker 정리로 바꾼다(phase2-foundation-tasks §2 F-07).

### 검사 순서

```
인증 → CSRF → 전송 멱등 재생(재생 시 권한 재검사) → 권한(행위) → 데이터 범위 → 업무 멱등 → If-Match 버전 → 상태·업무 규칙
```
응답이 유실된 뒤의 재시도는 옛 버전의 `If-Match`를 들고 온다. 그래서 버전 검사보다 멱등 판정을 먼저 한다.

## 8. 채번 (V-21)

- 견적 계보 번호만 결번 없이 발급한다(업무 트랜잭션 안에서 `number_sequence FOR UPDATE`).
- 고객·기회 번호는 결번을 허용한다(별도 짧은 트랜잭션에서 미리 할당 → 긴 잠금 없음). 오너 결정 B-5.
- 연도가 없는 문서 유형은 `year = 0`. 연도 첫 채번은 `INSERT … ON CONFLICT DO NOTHING` 후 `SELECT … FOR UPDATE`.

## 9. Worker 실행 (V-18, V-19)

- **MVP는 Worker 단일 인스턴스.** `outbox_event`는 **같은 aggregate 안에서는 `aggregate_version` 순, aggregate 사이는 `(occurred_at, id)` 순**으로 처리해 같은 aggregate의 순서를 보장한다. v1.0.2에서 "UUIDv7 `id` 순"을 고쳤다 — [사실] UUIDv7 단조성은 같은 프로세스 안에서만 보장되는데(근거: tech-facts-verification.md §3.1 (8362723), PY-2), 이벤트는 API·Worker 등 여러 프로세스가 만든다. 다중 Worker와 aggregate별 순서 보장은 실제 ERP를 연결할 때 구현한다(Backend 권장안 (b) 수용).
- **T-4: 단일 인스턴스를 배포 설정이 아니라 DB 잠금으로 강제한다.** Worker는 시작할 때 세션 수준 advisory lock(고정 키, 예: `crm_worker_leader`)을 비차단으로 얻고, 못 얻으면 대기 모드로 주기적으로 재시도한다. 잠금을 쥔 인스턴스만 폴링한다. 커넥션이 끊기면 잠금이 풀려 대기 중인 인스턴스가 이어받는다. Compose 설정 실수로 Worker가 둘 떠도 순서가 깨지지 않는다.
  - F-01에서 확인됨 [사실]: 세션 수준 advisory lock은 커밋·롤백으로 풀리지 않고 명시 해제나 세션 종료로만 풀린다. **풀 커넥션으로 잡은 뒤 풀에 반환해도 잠금이 남는다**(SQLAlchemy reset-on-return은 ROLLBACK만 한다). 그래서 리더 잠금용 커넥션은 **풀 밖 전용 커넥션**(F-01 구현: NullPool + AUTOCOMMIT)으로 잡는다(근거: tech-facts-verification.md §3.6 (8362723), PG-7).
  - **매 폴링 전에 `pg_locks`로 자기 세션이 리더 잠금을 아직 쥐고 있는지 확인**하고, 잃었으면 폴링을 멈춘다.
  - **리더 잠금을 잃으면 쿨다운(기본 10초) 뒤 재시도**한다. 대기 중이던 인스턴스가 먼저 이어받게 하기 위해서다(F-01 구현 be72aac와 일치).
- 점유는 그래도 `FOR UPDATE SKIP LOCKED` + `claimed_at`/`claim_expires_at`으로 한다. Worker가 재시작해도 안전하고, 나중에 다중화할 때 코드가 바뀌지 않는다.
- 점유 조건은 `status IN (처리 대상 상태) AND next_attempt_at <= :now`(`:now`는 Clock 바인드, §6) 하나로 끝낸다. 이를 위해 `next_attempt_at`은 **NOT NULL**이고 생성 시 생성 시각(Clock)으로 채운다(dm §3.4). 인덱스는 `(status, next_attempt_at)` 부분 인덱스 `WHERE status IN (처리 대상 상태)` — §1 인덱스 선두 규칙의 유일한 예외다. 종결 상태(SUCCEEDED·SENT 등)는 부분 인덱스에서 빠지므로 `next_attempt_at` 값이 남아 있어도 된다 (v1.0.3, F-02 (a23e9e6)).
- 점유가 만료된 PROCESSING(Worker 중단)은 회수한다. `integration_request`는 RETRYABLE_FAILURE로 바꾸고 시도 결과는 `CLAIM_EXPIRED`로 남긴다. 다음 시도는 `lookup`부터 한다.
  - (v1.0.7, F-02b (100d208)) 회수 쿼리(`status = 'PROCESSING' AND claim_expires_at < :now`)용 교차 기업 인덱스는 **지금 두지 않는다.** PROCESSING 행은 단일 Worker 기준 극소라 점유 부분 인덱스 밖에서 찾아도 비용이 작다. 성능 문제가 관측되면 `WHERE status = 'PROCESSING'` 부분 인덱스를 큐 점유 예외 목록(§1)에 추가한다.
- 정리 작업도 같은 Worker가 맡는다: 멱등 기록 정리, (선택) 만료 정리. 멱등 기록 정리는 `crm_worker` 전용 만료 행 정책과 **nil UUID 정리 컨텍스트**로 일 1회 작은 묶음 삭제한다(§7 "만료 멱등 기록 정리", v1.0.6·v1.0.7). 다른 보존 정리를 추가할 때도 같은 방식을 쓴다.

## 10. 이중 저장 값의 일치 (V-20)

- `opportunity(stage_id, status)` → `pipeline_stage(id, category)` 복합 FK. status 값 집합은 category와 같다(OPEN/WON/LOST).
- 사본의 원본은 생성 후 변경할 수 없다: `opportunity.account_id`, `contact.account_id`, `quotation.opportunity_id`/`account_id`. 고객을 바꿔야 하면 새 기회를 만든다(MVP).
- 소유자 사본: 견적 소유자는 `OpportunityOwnerChangedHook`으로 같은 트랜잭션에서 동기화한다.
- 주소(`account_address`) 변경은 Account `version`을 올리고 `crm.customer.updated` 대상이 된다(V-19).

## 11. 마이그레이션·ORM 주의 (V-24)

- forward-only. 검증은 "빈 DB에 전체 적용 + 모델과 스키마 일치 검사".
- 부분 유일 인덱스가 걸린 연속 변경(기존 개정 WITHDRAWN/EXPIRED → 새 DRAFT 삽입)은 ORM 자동 순서에 맡기지 않는다. 명시적으로 flush를 나눠 실행한다. 근거(F-01): SQLAlchemy 2.1.9에서 한 flush에 UPDATE가 INSERT보다 먼저 나가는 것을 **실행으로만 관찰**했고, 이 순서를 보장한다는 문장은 공식 문서에서 찾지 못했다 [미확인: 순서 보장] — 그래서 이 규칙을 유지한다(tech-facts-verification.md §3.10 (8362723), PY-4).
- **ORM 자동 필터의 알려진 한계 — 조건부 수용** (v1.0.3, F-02 (a23e9e6)): ORM 자동 기업 필터(`with_loader_criteria`)는 ORM 엔터티 조회에만 붙고, **SQLAlchemy Core 테이블 객체(`Model.__table__` 등) 조회와 직접 SQL에는 붙지 않는다.** 대응: 정적 검사(`raw_sql_check`)로 Core·직접 SQL 사용을 금지하고 `tenant_sql` 헬퍼만 허용한다. 실제 방어선은 RLS다.
  - **조건: F-03에서 RLS가 후퇴하면** 이 정적 검사는 CI **실패 게이트**여야 하고(경고 아님), `tenant_sql` 헬퍼 외 예외 허용 목록(`ALLOWED_FILES`)은 항목마다 Architect 검수를 받는다(phase2-foundation-tasks.md F-03·F-09).
  - (v1.0.6) **해당 없음(도입)** — F-03 (a9b5147)에서 RLS 도입으로 판정됐다(§2). 실패 게이트 격상 조건은 적용하지 않지만 **정적 검사 자체는 유지**한다. F-03은 `UnitOfWork(tenant=None)` + 직접 SQL도 RLS가 `22P02`로 막음을 보였다(기준 9).
- **나중에 추가하는 FK의 검증** (v1.0.6, F-03 (a9b5147) 검수 판단):
  - RLS 테이블의 FK는 **`create_table`에서 함께 만든다.**
  - 기존 RLS 테이블에 FK를 추가할 때는 **`SET ROLE` 없이 부트스트랩 관리자(슈퍼유저, RLS 우회)로** 실행해 모든 기업의 기존 행을 검증한다. 기존 행 검증 쿼리도 FORCE RLS를 받기 때문이다 — 컨텍스트가 없으면 `42704`로 실패하고, **어떤 기업 컨텍스트를 설정해 통과시키면 다른 기업의 고아 행이 있어도 `convalidated = true`로 검증된 것으로 표시된다** [사실] (scratch DB 재현, 보고서 §5-2).
  - 보류 FK(F-04 `created_by`/`updated_by` → `app_user` 등, phase2-foundation-tasks §2 보류 FK 목록)는 이 규칙으로 추가한다.
- **여러 기업 행을 고치는 데이터 마이그레이션** (v1.0.7, F-02b (100d208)): 기존 NULL 채우기처럼 모든 기업의 기존 행을 고치는 마이그레이션은 **FK 추가와 같이 부트스트랩 관리자 접속(`SET ROLE` 없이)으로 실행**한다. `crm_owner`로 하면 FORCE RLS를 받아 컨텍스트 없이는 실패하고, 한 기업 컨텍스트로는 그 기업 행만 고쳐진다. DDL은 위대로 `crm_owner`로 실행한다(F-02b 0005: 채우기는 부트스트랩 관리자, DDL은 `run_as_owner()`).
