# CHZ CRM — F-03 RLS 스파이크 판정 보고서

- 작성: Backend Worker · 2026-11-30 · 브랜치 `task/F-03-rls` (develop 43fa032 기준)
- 근거: [transaction-and-consistency-rules.md](../architecture/transaction-and-consistency-rules.md) §1·§2(합격 기준 1~9, 후퇴 판단), [phase2-foundation-tasks.md](../architecture/phase2-foundation-tasks.md) F-03, [backend-risk-review.md](backend-risk-review.md) §10.3·§10.5(M-4), [tech-facts-verification.md](tech-facts-verification.md) D-1·D-2·PG-1~PG-4
- 상태: **판정 제안**. 확정은 Architect·QA 검수와 오너 보고 뒤(phase2-execution-plan 관문 2).

## 1. 판정 제안: **도입**

| 기준 | 결과 | 근거 요약 |
|---|---|---|
| 1 풀 재사용 시 이전 기업 값 미잔류 | **합격** | 풀 크기 1, 같은 PID로 A→B→A 요청, 각 요청은 자기 기업 행만. 요청 사이 값은 `''` |
| 2 컨텍스트 미설정 쿼리 = 오류 | **합격** | 새 세션 SELECT·COUNT·UPDATE·DELETE·INSERT 모두 `42704` (0행 아님) |
| 3 런타임 역할의 소유자 권한 우회 불가 | **합격** | `crm_app`·`crm_worker`의 SET ROLE·ALTER/DROP/CREATE POLICY·DISABLE/NO FORCE·OWNER 변경 모두 `42501`, `row_security=off`는 우회가 아니라 `42501`. 소유자 `crm_owner`도 FORCE로 정책을 받음 |
| 4 Worker 2개 동시 처리 격리 | **합격** | `crm_worker` 트랜잭션 2개를 직접 열어 서로 다른 기업 큐 행 점유·처리(M-4). 상대 기업 업무 행 조회 0, UPDATE·DELETE 0행, INSERT `42501`. 스레드 2개 반복 처리에서도 노출 0 |
| 5 성능 (잠정 p95 2초) | **잠정 합격** | 동시 25, DE-2 부하에서 RLS 적용 p95 최대 **420ms**(활동 집계). 적용 전후 차이는 측정 잡음 범위(±11%) |
| 6 쓰기 격리(`WITH CHECK`) | **합격** | B 값 INSERT·기업 변경 UPDATE `42501`, B 행 UPDATE·DELETE 0행 + 대상 행 불변(관리자 확인). 점유 UPDATE의 기업 변경도 컬럼 권한으로 `42501` |
| 7 `crm_worker` 큐 밖 접근 차단 | **합격** | 컨텍스트 없이 큐 밖 테이블·`company` 읽기·쓰기 = 오류(새 세션 `42704`, 재사용 `22P02`). 큐 테이블도 INSERT·DELETE는 기업 정책 |
| 8 런타임 역할 접속 | **합격** | 기본 하네스 `crm_app`, 판정 엔진은 커넥션마다 역할 검사(슈퍼유저·BYPASSRLS·소유자 멤버면 실패). 가드 자체도 관리자·소유자 접속에서 실패함을 테스트 |
| 9 재사용 커넥션 미설정 = 오류 | **합격** | 앞 요청이 `SET LOCAL`한 같은 PID에서 컨텍스트 없이 쿼리 → `22P02`. 0행 결과 없음 |

**근거**
1. 기준 1~4, 6~9가 모두 자동 테스트로 통과했다(후퇴 판단 예산 2단위 안). 해결하지 못한 항목이 없어 후퇴 조건에 해당하지 않는다.
2. 기준 5: RLS 적용 상태 p95가 잠정 합격선(2초)의 약 1/5 이하다. 실행 계획상 앱 자동 필터의 `company_id = :c`와 정책 식이 함께 있으면 정책은 `One-Time Filter`로 접혀 인덱스 사용이 바뀌지 않는다(§4.3).
3. RLS는 F-02가 문서로 남긴 앱 자동 필터의 한계(Core 테이블 FROM에 조건이 안 붙음, 직접 SQL)를 DB에서 닫는다 — 기준 9 테스트는 `UnitOfWork(tenant=None)` + 직접 SQL도 `22P02`로 막힘을 보인다.
4. 애매하게 해석한 기준은 없다. 다만 §5의 설계 공백(특히 5-1·5-2)은 Architect 판단이 필요하다.

## 2. 환경

| 항목 | 값 |
|---|---|
| DB | PostgreSQL 18.7 (`postgres:18.7` 이미지), `shared_buffers` 128MB, `work_mem` 4MB, `max_parallel_workers_per_gather` 2, `jit` on (기본값) |
| 컨테이너 | Docker Desktop 엔진 23.0.5 (WSL2), 호스트 12 CPU · 7.65GiB 메모리(엔진 할당). Compose 프로젝트 `chz-crm-f03`, 커밋하지 않은 override로 이미지 태그만 분리·소스 바인드 마운트 |
| `/dev/shm` | **기준 5 측정은 db 컨테이너 `shm_size: 256mb`(override)로 실행**. 기본 64MB에서는 동시 25 병렬 쿼리가 `DiskFull: could not resize shared memory segment`로 실패했다(§4.4) |
| 앱 스택 | Python 3.14 · SQLAlchemy 2.1.9 · psycopg 3.3.9 · Alembic 1.20.1 |
| 동시 실행 | 다른 Worker의 `chz-crm-f07-db-1`(대기 상태, CPU 0~6%)과 2차 측정 중 `chz-crm-f07-test-run` 컨테이너가 같은 엔진에서 돌았다. 측정 수치에 섞였을 수 있다 |

## 3. 기준별 테스트와 실행

실행 명령(저장소 루트, override는 이미지 태그·포트만 바꾼다):

```sh
docker compose -p chz-crm-f03 --profile test run --rm test pytest -v tests/f03 tests/test_harness.py
docker compose -p chz-crm-f03 --profile test run --rm test pytest                 # 전체
docker compose -p chz-crm-f03 --profile test run --rm test python -m chz_crm.devtools.migrations_check
```

결과: `tests/f03` + `test_harness` **34 passed**, 전체 **194 passed, 1 skipped**(F-01부터 있던 저장소 루트 미마운트 skip), `ruff`·`ruff format`·`mypy`(strict) 통과, `migrations_check` 0 problem(경고 1: 보류 FK `company.base_currency → currency`, F-08), `raw_sql_check`·`business_time_check` 0 violation.

| 기준 | 테스트 (`backend/tests/f03/test_rls_criteria.py`) | 결과 |
|---|---|---|
| 1 | `test_c1_pool_reuse_does_not_leak_previous_company[crm_app/crm_worker]` | PASSED ×2 |
| 2 | `test_c2_query_without_context_is_error_on_fresh_session[crm_app/crm_worker]`, `test_c2_insert_without_context_is_error` | PASSED ×3 |
| 3 | `test_c3_runtime_roles_cannot_bypass_rls_via_owner_privileges[app_engine/worker_engine]`, `test_c3_owner_role_is_also_bound_by_forced_policy`, `test_c3_bootstrap_superuser_with_set_role_owner_is_bound_by_policy` | PASSED ×4 |
| 4 | `test_c4_two_worker_transactions_process_different_companies_concurrently`, `test_c4_threaded_worker_transactions_never_see_other_company` | PASSED ×2 |
| 5 | `backend/tools/rls_spike/bench.py` (일반 테스트 밖, §4) | 측정 2회 |
| 6 | `test_c6_write_isolation[app_engine/worker_engine]`, `test_c6_worker_claim_update_cannot_change_company` | PASSED ×3 |
| 7 | `test_c7_worker_claims_queue_rows_across_companies_without_context`(양성 대조), `test_c7_worker_cannot_touch_non_queue_tables_without_context[fresh-session/reused-connection]`, `test_c7_worker_with_context_sees_only_that_company_outside_queue` | PASSED ×4 |
| 8 | `test_c8_isolation_suite_connects_as_runtime_roles[app_engine/worker_engine]`, `test_c8_harness_guard_rejects_superuser_and_owner[admin_engine/owner_engine]`, `test_c8_seed_path_requires_owner_and_runtime_roles_cannot_create_company`, `tests/test_harness.py::test_default_harness_connects_as_crm_app`, 그리고 `tests/conftest.py`의 런타임 역할 가드(모든 `database`·`app_*`·`worker_*` 커넥션) | PASSED ×6 + 가드 |
| 9 | `test_c9_reused_pooled_connection_without_context_is_error_not_zero_rows[crm_app/crm_worker]`, `test_c9_unit_of_work_without_tenant_on_reused_connection_is_error[crm_app/crm_worker]` | PASSED ×4 |
| 메타 | `tests/f03/test_rls_meta.py` 5개: 실제 스키마 통과, `pg_policies` 전수 식 형태, deparse 상수 = PG 18 출력, 제외 목록, 위반 검출(RLS 없음·FORCE 없음·정책 없음·`missing_ok`·`NULLIF`·`COALESCE`·text 비교·WITH CHECK 없음·허용 밖 정책·Worker 테이블 수준 UPDATE·큐 밖 점유 정책) | PASSED ×5 |

판정 방식: 모든 판정 쿼리는 런타임 역할 접속에서 **ORM 자동 필터가 붙지 않는 직접 SQL**로 실행해 DB만으로 격리되는지 본다. 관리자(슈퍼유저) 접속은 샘플 테이블 준비와 "대상 행 불변" 확인에만 쓴다. 기업 데이터가 있는 업무 테이블이 아직 없어 테스트 전용 샘플 `f03_rls_note`(일반 기업 테이블)와 실제 `company`·큐 테이블 2개를 쓴다.

## 4. 기준 5 성능 측정 (스파이크 환경 수치)

> 스파이크 환경 수치다. 최종 성능 검증은 PHASE 4(rules §2 기준 5). 테이블은 측정 전용 샘플(`spike_*`)이며 업무 스키마가 아니다.

- 명령: `docker compose -p chz-crm-f03 --profile test run --rm test python tools/rls_spike/bench.py --out /app/tools/rls_spike/results/run1` (2차: `--modes rls_only,rls_on,rls_off --seed 11 … run2`)
- 부하: 기업 2개 × (고객 1만 · 기회 5만 · 활동 20만) = 52만 행(기회 36MB, 활동 104MB), `VACUUM ANALYZE` 후 측정. 동시 25(스레드 25 × 커넥션 25, `crm_app`), 요청 1건 = `BEGIN; set_config('app.company_id', …, true); 쿼리; COMMIT`, 요청마다 기업 무작위.
- 반복: 모드마다 스레드당 쿼리 종류별 20회 × 2라운드 = **쿼리·모드별 1,000건**. 측정은 2회(1차: off→on→only 순, 2차: only→on→off 순 — 순서 영향 확인).
- 모드: `rls_off`(RLS 끔, 앱 조건 `company_id = :c`만 = 적용 전), `rls_on`(정책+FORCE, 앱 조건 포함 = 적용 후, **판정 대상**), `rls_only`(정책만, 앱 조건 없음 — 참고)
- 원자료: [`backend/tools/rls_spike/results/run1`](../../backend/tools/rls_spike/results/run1), [`run2`](../../backend/tools/rls_spike/results/run2) (`result.json`, `plans.md` = 모드별 `EXPLAIN (ANALYZE, BUFFERS)`)

### 4.1 쿼리

| 키 | 내용 |
|---|---|
| `opp_list` | 기회 목록: `status='OPEN'` + 담당자 5명 필터, 고객명 조인, `updated_at DESC, id DESC`, 50건 페이지(0~19쪽 무작위) **+ 같은 조건 총건수** |
| `opp_list_all` | 기회 목록(필터 없음, 기업 5만 건 전체 정렬) 50건 페이지 + 총건수 |
| `pipeline_agg` | 열린 기회 단계별 건수·금액 합계 |
| `activity_agg` | 기준 시각 이후 활동(약 5.4만 건)의 기회 담당자별·유형별 건수 — 활동 ⋈ 기회 |

### 4.2 p50 / p95 (ms, 요청 단위, n=1,000)

| 쿼리 | rls_off 1차 | rls_on 1차 | rls_off 2차 | rls_on 2차 | rls_only 1차 / 2차 (참고) |
|---|---|---|---|---|---|
| `opp_list` | 17.2 / 59.5 | 13.5 / 40.8 | 14.5 / 36.3 | 14.4 / 37.5 | 17.0 / 51.5 · 15.9 / 45.9 |
| `opp_list_all` | 114.0 / 266.4 | 99.4 / 195.3 | 95.8 / 176.8 | 102.7 / 196.8 | 269.9 / 525.1 · 241.9 / 522.4 |
| `pipeline_agg` | 57.7 / 134.7 | 51.0 / 104.2 | 49.1 / 93.1 | 52.0 / 96.9 | 53.9 / 111.9 · 53.7 / 109.0 |
| `activity_agg` | 249.4 / 510.2 | 204.0 / 420.1 | 196.6 / 365.8 | 208.2 / 399.2 | 393.5 / 792.5 · 363.3 / 725.9 |

- **판정 값(`rls_on` p95 최대): 420.1ms (`activity_agg`, 1차) < 2,000ms → 잠정 합격.** 최대 지연(max)도 `rls_on`은 693.5ms 이하.
- 적용 전후 차이: 1차는 `rls_on`이 더 빠르고(먼저 돈 `rls_off`가 캐시 예열을 떠안음), 2차(`rls_off`가 마지막)는 `rls_on`이 p95 기준 +3~11%. **측정 순서 영향과 같은 크기라 RLS 비용은 이 환경에서 구분되지 않는다**고 본다.
- `rls_only`(앱 조건 없이 정책만)는 순차 스캔이 있는 쿼리에서 p95가 약 2배다(아래 4.3). 앱 자동 필터를 함께 두는 현재 설계(F-02)를 유지해야 하는 근거다.

### 4.3 실행 계획 차이 (`plans.md`)

- `rls_off` vs `rls_on`: **인덱스·조인 방식이 같다.** `rls_on`에는 정책 식이 `One-Time Filter: ((current_setting('app.company_id'))::uuid = '<기업>'::uuid)`로 한 번만 평가되는 노드가 추가될 뿐이다. 앱 조건 `company_id = :c`와 정책 식 `company_id = current_setting(…)::uuid`가 같은 동치 클래스로 묶여, 행 단위 필터가 아니라 상수 비교 1회가 된다. (부수 효과: 앱 조건의 기업과 DB 컨텍스트 기업이 다르면 오류가 아니라 0행이다.)
- `rls_only`: 인덱스 조건은 `company_id = (current_setting('app.company_id'))::uuid`로 그대로 인덱스를 탄다(STABLE 함수). 그러나 순차 스캔·해시 조인 쪽(`opp_list_all` 정렬 전 스캔, `activity_agg`의 기회 쪽 스캔)은 **행마다 `current_setting()::uuid`를 평가하는 Filter**가 되어 실행 시간이 늘었다(예: `opp_list_all` 15.9ms → 29.9ms, 단건 EXPLAIN 기준).
- 인덱스는 스파이크 샘플에 `(company_id, …)` 선두로 붙였다(data-model §1.1). 인덱스·정책 식 조정은 필요하지 않았다.

### 4.4 측정 중 발견: 개발 Compose의 `/dev/shm`

기본 Docker `/dev/shm` 64MB에서 동시 25 병렬 쿼리(Gather)가 `could not resize shared memory segment … No space left on device`(DiskFull)로 실패했다. RLS와 무관한 컨테이너 설정 문제이며, 측정은 override로 `shm_size: 256mb`를 주고 했다. **compose.yaml `db`에 `shm_size`를 두는 것을 제안한다**(이 Task에서는 바꾸지 않음 — §5-6).

## 5. 설계 이탈·Architect 판단이 필요한 공백

1. **Worker 점유 정책의 범위 (판단 필요).** 큐 테이블의 `worker_claim_select`·`worker_claim_update`는 `USING (true)`라, `crm_worker`는 **기업 컨텍스트를 설정한 뒤에도** 큐 테이블에서는 모든 기업 행을 보고 갱신할 수 있다(허용 정책 OR). 업무 테이블(큐 밖)은 일반 정책이라 기준 4·7은 충족한다. 점유 UPDATE의 `WITH CHECK (true)` 때문에 기업 변경이 열리는 문제는 **`crm_worker`의 큐 테이블 UPDATE를 컬럼 권한(id·company_id 제외)으로 좁혀** 닫았다(설계 문서에 없는 추가 수단 — 설계 이탈로 적는다). 큐 테이블에 컬럼을 더하는 마이그레이션은 `enable_worker_claim()`을 다시 불러 권한을 맞춰야 한다(빠뜨리면 런타임에 `42501`로 드러나고, 테이블 수준 UPDATE를 주면 `rls_check`가 실패).
2. **RLS 테이블에 FK를 나중에 추가할 때의 검증 누락 위험 (실행 확인).** 기존 행이 있는 RLS 테이블에 `ADD FOREIGN KEY`를 하면 기존 행 검증 쿼리가 FORCE RLS를 받는다. 컨텍스트가 없으면 `42704`로 실패하고(0004에서 실제로 겪어 FK를 RLS보다 먼저 붙였다), **어떤 기업 컨텍스트를 설정해 통과시키면 다른 기업의 고아 행이 있어도 `convalidated = true`가 된다**(scratch DB에서 재현). 규칙 제안: FK는 `create_table`에서 함께 만들고, 기존 테이블에 추가할 때는 `SET ROLE` 없이 부트스트랩 관리자(슈퍼유저, RLS 우회)로 실행한다. `migration_ops.enable_tenant_rls` 문서에 적었다. rules §11에 넣을지 Architect 판단 필요.
3. **`company` 컬럼.** data-model §3.1의 최소 컬럼만 만들었다(`id, name, base_currency, timezone, locale, settings jsonb, status`). §1.1 공통 감사 컬럼(`created_*`·`updated_*`)과 `version`은 §3.1에 없어 넣지 않았다 — 기업 설정 변경(If-Match)이 필요하면 F-08/F-04에서 추가. `status`는 `ACTIVE|INACTIVE` CHECK로 가정했다(§1.1 삭제 정책 표기 기준). `base_currency → currency` FK는 보류 목록(경고)에 두었다(F-08).
4. **`company_id → company` FK를 믹스인에 넣었다.** `CompanyScoped`가 `UNIQUE(company_id, id)`처럼 FK도 자동으로 붙인다. 규약 검사는 `company` FK 누락을 실패로, 보류 목록(`DEFERRED_FOREIGN_KEYS`)은 경고로 본다. `created_by/updated_by → app_user` FK 규약은 F-04가 `app_user`를 만들 때 같은 방식으로 추가해야 한다(현재 검사 없음).
5. **큐 테이블 `next_attempt_at` NULL 허용(F-02).** 확정 사항(NOT NULL, 생성 시 Clock 값)과 다르다. 다른 Task와 겹치므로 **고치지 않았다**. 테스트 샘플 큐 행은 값을 넣는다.
6. **개발 Compose `shm_size`** (§4.4). 운영 배포 설정은 범위 밖. compose.yaml은 Backend 소유라 별도 PR로 제안한다.
7. **앱 가드와 DB 정책의 차이.** 앱의 `CROSS_COMPANY_CLAIM` 실행 옵션은 역할을 보지 않아 `crm_app` 세션에서도 앱 가드는 통과하지만, DB 점유 정책이 `crm_worker`에만 있어 `crm_app`은 `42704/22P02`로 막힌다(F-02 테스트를 이 기대로 고쳤다). 앱 가드에 역할 검사를 넣을지는 판단 필요(DB가 막으므로 필수는 아님).
8. **런타임 기업 생성 경로 없음.** 기업 생성은 시드 경로(마이그레이션·시드 명령, `crm_owner`)뿐이다. "기업 생성 UI는 MVP 제외"(data-model §2)와 맞지만, 이후 런타임 생성이 필요해지면 `SECURITY DEFINER` 함수 등 별도 설계가 필요하다.

## 6. 시드·마이그레이션 경로 제안 (`crm_owner` FORCE 상태)

- `crm_owner`는 BYPASSRLS 없이 유지한다(검증: `test_c3_owner_role_is_also_bound_by_forced_policy`).
- **기업 생성 = `migration_ops.create_company(conn, company_id=…, name=…)`**: 열린 트랜잭션에서 `crm_owner`로(부트스트랩 관리자 접속이면 먼저 `SET LOCAL ROLE crm_owner`) 그 기업의 `app.company_id`를 `set_config(…, true)`로 설정한 뒤 INSERT한다 — 정책 `WITH CHECK (id = current_setting(…)::uuid)`를 그대로 통과한다. 같은 트랜잭션에서 그 기업의 시드 행(F-08: 코드셋·단계·세율·역할)을 이어서 넣고, 다음 기업으로 넘어갈 때 다시 컨텍스트를 설정한다.
- 부트스트랩 자격 증명은 `migrate` 서비스에만 둔다(현재와 같음). 시드 명령(F-08)도 `migrate`와 같은 일회성 서비스(또는 `migrate` 뒤 단계)로 실행하고, 테이블 DDL·시드 DML은 `SET LOCAL ROLE crm_owner` 아래에서 한다. 부트스트랩 슈퍼유저가 `SET ROLE crm_owner`로 바꾸면 정책을 받는다(검증: `test_c3_bootstrap_superuser_with_set_role_owner_is_bound_by_policy`).
- 런타임 역할은 `company` INSERT·DELETE 권한이 없고 UPDATE는 자기 행만이다(검증: `test_c6_write_isolation`, `test_c8_seed_path_…`).
- 테스트 시드: `tests.conftest.create_companies(owner_engine, *names)`(같은 함수 사용), 세션 픽스처 `seed_companies`(기업 2개). F-02 `companies` 픽스처도 이 경로로 바꿨다.

## 7. 이후 Task 안내 (F-04·F-06·F-07·F-08)

- **새 기업 테이블 정책: 마이그레이션에서 `op.create_table(...)` 직후 `enable_tenant_rls("<table>")` 한 줄.** 모델은 `CompanyScoped`를 상속하면 `company_id → company(id)` FK가 자동으로 붙는다. 빠뜨리면 `migrations_check`와 `tests/f03/test_rls_meta.py`가 실패한다.
- RLS 제외 테이블(`app_user`, `user_session`, `company_membership`, `security_event`, `currency`)은 `PRE_COMPANY_TABLES` 목록으로만 예외다(F-04·F-06·F-08이 만드는 테이블 중 해당). 목록을 바꾸려면 rules §1과 함께 Architect 검토.
- `audit_log`(F-06)·`idempotency_record`(F-07)·기준 정보 테이블(F-08)은 일반 기업 테이블 → `enable_tenant_rls`. `idempotency_record` 정리 작업(Worker)은 큐 테이블이 아니므로 기업 컨텍스트별로 돌아야 한다(교차 기업 삭제 불가 — 설계 시 유의).
- **테스트 픽스처 변경점**
  - 기본 `settings`/`database` = `crm_app`(관리자 대체 없음, `CRM_TEST_DB_RUNTIME_*` 삭제). `database`·`app_database`·`worker_database` 엔진은 커넥션마다 역할 가드가 돈다.
  - 런타임 역할은 `alembic_version` 권한이 없다 — 관찰은 `admin_engine`.
  - 기업 테이블 행은 실제 `company` 행이 있어야 한다(FK). `create_companies(owner_engine, …)` 또는 F-02의 `companies` 픽스처를 쓴다. 무작위 UUID를 기업으로 쓰면 `23503`.
  - 기업 무관 임시 테이블은 `crm_owner`로 만든다(`SET ROLE crm_owner`) — 관리자 소유 테이블은 런타임 역할 권한이 없다.
  - 테스트 전용 샘플 기업 테이블은 `enable_tenant_rls(table, conn)`으로 RLS를 붙인다(`tests/f02/conftest.py`, `tests/f03/conftest.py` 참고). 붙이지 않으면 메타 테스트가 실패한다.
  - 소유 역할로 직접 SQL을 쓸 때도 FORCE RLS를 받는다 → 트랜잭션 안에서 `set_db_company_context(conn, company_id)` 먼저.

## 8. 후퇴했다면 필요했을 작업 (참고, 미구현)

판정은 오너 보고 뒤 확정되므로 목록만 남긴다: (1) 0004의 RLS·FORCE·정책 제거 마이그레이션(역할 분리·`company`·FK는 유지), (2) 2개 기업 교차 호출 스위트(F-05)를 병합 필수 게이트로, (3) F-02 Core 테이블 직접 조회 정적 검사(`raw_sql_check`의 `__table__`·`text`)를 실패 게이트로 유지·강화, (4) `rls_check`와 F-03 기준 테스트는 제거(정책이 없는 상태가 정상이 되므로).

## 9. 변경 파일 요약

| 구분 | 파일 |
|---|---|
| 마이그레이션 | `backend/migrations/versions/20261130_0004_company_rls.py` (신규) |
| 공통 | `shared/rls.py`(신규: 정책 문장·확정 식·deparse 상수), `shared/migration_ops.py`(`enable_tenant_rls`·`enable_company_rls`·`enable_worker_claim`·`create_company`), `shared/model.py`(`COMPANY_TABLE`, 믹스인 company FK) |
| 모델 | `modules/iam/infrastructure/models.py`(신규: `Company`), `models.py`(등록) |
| 검사 | `devtools/rls_check.py`(신규), `devtools/schema_conventions.py`(company 예외·company FK·보류 FK 경고), `devtools/migrations_check.py`(RLS 검사·경고 출력) |
| 테스트 | `tests/f03/`(신규: 기준 1~4·6~9, 메타), `tests/conftest.py`(기본 crm_app, 역할 가드, 기업 시드), F-02 테스트 조정(`conftest`·`sample_models`·`test_conventions`·`test_db_roles`·`test_tenancy`·`test_uow`), `test_harness`·`test_pools`·`test_worker_leader` |
| 측정 | `backend/tools/rls_spike/bench.py`(신규), `results/run1`·`run2` |
| 설정(별도 커밋) | `compose.yaml`·`.env.example`(`CRM_TEST_DB_RUNTIME_*` 제거), `backend/pyproject.toml`(ruff: `tools/**` S608·S311 예외) |
| 문서 | `backend/README.md`, 이 보고서 |
