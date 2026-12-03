# CHZ CRM — 기술 사실 확인서 (P-10, F-01)

- 작성: Backend Worker · 2026-11-30 · Task F-01 · 검수: Architect
- 범위: [phase2-foundation-tasks.md](../architecture/phase2-foundation-tasks.md) §3 목록 전부, [backend-risk-review.md](backend-risk-review.md) §10.3 F-01-2
- 방법
  - **실행 확인**: 이 저장소의 Compose PostgreSQL(18.7)과 백엔드 이미지(Python 3.14.10) 안에서 `backend/tests/tech_facts/`를 실행했다. 실행한 SQL과 결과 원문은 [tech-facts-transcript.md](tech-facts-transcript.md)(자동 생성)에 있다. 이 테스트는 이후에도 회귀 검사로 돈다.
  - **문서 확인**: 아래 URL을 2026-11-30에 내려받아 해당 문장을 직접 읽었다. 열지 못한 문서는 없다. 문서에서 해당 문장을 찾지 못한 항목은 "문서 미확인"으로 적었다.
  - 설계 문서는 고치지 않았다. 설계 가정과 다른 결과는 §1에 모았다.
- 실행 환경 주의: 역할 동작(RLS)은 슈퍼유저 세션에서 확인용 임시 역할로 `SET ROLE`해서 확인했다. 로그인 역할로 직접 접속한 결과가 아니다. 런타임 역할 접속 검증은 F-02(픽스처)·F-03(스파이크 기준 8) 소관이다.

## 1. 설계 가정과 다른 결과 (Architect 확인 요청)

| # | 항목 | 설계 가정 | 확인 결과 | 영향 Task |
|---|---|---|---|---|
| D-1 | `current_setting` 미설정 동작 (rules §2, RLS 기준 9) | "`current_setting('app.company_id')`를 missing_ok 없이 쓰면 오류가 난다" | **세션에서 한 번도 설정하지 않았을 때만** `42704 unrecognized configuration parameter`. 같은 세션(= 풀에서 재사용되는 커넥션)에서 한 번이라도 `SET LOCAL`을 쓴 뒤에는 트랜잭션이 끝나면 값이 **빈 문자열 `''`**로 남고 오류가 나지 않는다. SQLAlchemy QueuePool 반환(reset-on-return = ROLLBACK) 뒤 같은 커넥션에서도 동일. 오류는 정책 식의 `::uuid` 변환에서 `22P02`로 난다. (PG-2) | **F-03**: 기준 9는 "uuid 변환 오류"로만 충족된다. 정책 식은 `current_setting('app.company_id')::uuid`를 유지해야 하고 `missing_ok=true`·`NULLIF(...,'')`로 감싸거나 text로 비교하면 **0행으로 조용히 통과**한다(PG-2 마지막 줄). 오류 코드를 42704 하나로 가정한 테스트는 실패한다 |
| D-2 | RLS 쓰기 격리 (기준 6) | "기업 B 행을 INSERT·UPDATE·DELETE하려 하면 실패한다" | INSERT와 "자기 행을 B로 옮기는 UPDATE"는 `42501 new row violates row-level security policy`로 **오류**. B 행을 대상으로 한 UPDATE·DELETE는 **오류 없이 0행**(`UPDATE 0`, `DELETE 0`) — 행이 보이지 않으므로 대상이 없다. (PG-4) | **F-03**: 기준 6 테스트는 UPDATE·DELETE에서 "오류"가 아니라 "영향 행 0 + B 행 불변"으로 판정해야 한다. 앱은 0행 갱신을 404/409로 바꾸는 기존 규칙(조건부 갱신)과 같은 경로로 처리된다 |
| D-3 | `If-Match`와 약한 ETag (ADR-009, api §7) | 서버는 `"3"`과 `W/"3"`을 모두 받아 정수만 비교 | RFC 9110 §13.1.1: "An origin server **MUST use the strong comparison function** when comparing entity tags for If-Match". 강한 비교에서 `W/"1"`은 어떤 태그와도 일치하지 않는다(§8.8.3.2 표). 설계의 `W/` 수용은 **RFC와 다른 의도적 완화**다. ADR-009 본문의 "Backend V-05: 강한 비교라 약한 ETag는 일치하지 않음"은 RFC와 일치한다 | **F-07**: Architect가 (a) RFC대로 `W/`는 412, (b) 설계대로 수용(RFC 이탈로 명시) 중 하나를 확정해야 한다 |
| D-4 | CloudEvents 호환 명칭 (integration-contract §3.1) | 공통 Envelope을 "CloudEvents 속성 명칭과 호환되게 잡았다" | CloudEvents 1.0 속성 이름은 **소문자 영문·숫자만**(MUST consist of lower-case letters [a-z] or digits [0-9]), 필수 `id`·`source`·`specversion`·`type`, 선택 `datacontenttype`·`dataschema`·`subject`·`time`. 설계 Envelope의 `eventId`·`eventType`·`occurredAt`·`companyId` 등 camelCase는 **CloudEvents 속성 명칭이 아니다**(대응: `id`·`type`·`time`, 확장 속성은 `companyid`처럼 소문자). `specversion` 없음 | Integration(PHASE 3). 명칭을 CloudEvents에 맞출지, "호환" 문구를 "참고"로 낮출지 Architect 결정 |

다르지 않았지만 구현 시 주의가 필요한 결과:
- **`SET LOCAL`을 트랜잭션 밖에서 쓰면 경고만 내고 효과가 없다**(PG-2, 공식 문서 동일). F-02 Unit of Work는 트랜잭션 시작 뒤에 기업 컨텍스트를 설정해야 한다. 빠뜨리면 D-1 때문에 `22P02`로 실패한다(조용한 누수는 아님).
- **`lock_timeout` 초과는 트랜잭션 전체를 중단 상태로 만든다**(이후 문장은 `25P02`, PG-6). T-3의 "대기 상한 → 409 `IDEMPOTENCY_IN_PROGRESS`"는 업무 트랜잭션 롤백과 같이 가므로 문제는 없지만, 같은 트랜잭션에서 계속 진행하려면 SAVEPOINT가 필요하다.
- **슈퍼유저는 `FORCE ROW LEVEL SECURITY`여도 정책을 우회한다**(PG-3). F-01 하네스의 관리자 접속(슈퍼유저)은 RLS 근거가 될 수 없다 — 기준 8과 같은 결론.

## 2. 버전 고정표

확인일 2026-11-30. 출처: PyPI(각 패키지 페이지 `https://pypi.org/project/<이름>/`), [Python 버전 상태](https://devguide.python.org/versions/), [PostgreSQL 버전 정책](https://www.postgresql.org/support/versioning/). 실제 설치 버전은 컨테이너에서 출력(PY-0)했다. 잠금 파일: `backend/uv.lock`.

| 구성 | 고정 버전 | 당시 최신 | 선택 근거 |
|---|---|---|---|
| Python | **3.14** (이미지 `python:3.14-slim`, 실측 3.14.10) | 3.15.2 (2026-10-09 출시) | 3.14는 2025-10 출시 후 13개월, bugfix 단계(지원 2030-10). 3.15는 출시 7주로 바이너리 휠 생태계(psycopg-binary 등) 안정성 확인 전. 3.14에 `uuid.uuid7()`이 표준으로 들어왔다(PY-2) |
| PostgreSQL | **18.7** (이미지 `postgres:18.7`) | 19.0 (2026-11-19 출시) | 18은 2025-09 출시, 지원 2030-11. 19.0은 출시 11일. 18에 `uuidv7()` 내장(PG-8) |
| FastAPI | 0.165.0 | 0.165.0 | 최신 안정판. 쿼리 파라미터 모델(0.115.0+) 사용 가능 |
| Starlette | 1.10.0 (FastAPI 의존으로 잠금) | — | FastAPI가 정한 범위 |
| Uvicorn | 0.55.0 | 0.55.0 | 최신 |
| SQLAlchemy | 2.1.9 | 2.1.9 | ADR-002 "2.x 동기 세션". 2.1 계열 최신 패치(2026-11-16) |
| psycopg (+binary) | 3.3.9 | 3.3.9 | SQLAlchemy `postgresql+psycopg` 드라이버, cp314 manylinux 휠 있음 |
| Alembic | 1.20.1 | 1.20.1 | 최신 |
| Pydantic | 2.14.4 (pydantic-core 2.50.5) | 2.14.4 | ADR-002 v2 |
| pydantic-settings | 2.16.3 | 2.16.3 | 환경 변수 설정 |
| pytest / pytest-timeout / httpx | 9.2.0 / 2.4.0 / 0.29.0 | 동일 | 테스트 |
| ruff / mypy | 0.17.6 / 2.4.1 | 동일 | 린트·포맷 / 타입(strict) |
| uv | 0.13.10 (이미지 `ghcr.io/astral-sh/uv:0.13.10`) | 0.13.10 | 패키지 관리 도구 |

**패키지 관리 도구: uv** — 해시가 들어간 단일 잠금 파일(`uv.lock`)로 로컬·이미지·CI 설치를 같게 하고(`uv sync --frozen`), 의존성 그룹(dev)·프로젝트 빌드를 한 도구로 처리하기 때문.

## 3. 항목별 확인 결과

표기: **일치** = 설계 가정과 같음, **다름** = §1, **해소** = 설계의 "확인 후 결정" 항목에 답이 나옴, **미확인** = 이유 기재.

### 3.1 UUIDv7 생성 수단 — 해소

- 확인한 사실
  - Python 3.14 표준 라이브러리 `uuid.uuid7()`: "embed a 48-bit timestamp and use a 42-bit counter to guarantee monotonicity within a millisecond. Added in version 3.14." 실행: 10,000개 생성 순서 = 정렬 순서, 중복 없음, version 7 (PY-2).
  - PostgreSQL 18 내장 `uuidv7([shift interval])`: "Generates a version 7 (time-ordered) UUID … millisecond precision + sub-millisecond timestamp + random". 실행: 한 쿼리 10,000개가 생성 순으로 증가, `uuid_extract_version` = 7 (PG-8).
- 공식 문서: https://docs.python.org/3.14/library/uuid.html#uuid.uuid7 · https://www.postgresql.org/docs/18/functions-uuid.html
- 설계(ADR-014 "앱에서 생성, 표준 라이브러리 또는 DB 내장 확인, 없으면 라이브러리"): 둘 다 있으므로 **외부 라이브러리 불필요**. 앱 생성 방침이면 `uuid.uuid7()`. 프로세스 간(API·Worker) 단조성은 보장 범위 밖(밀리초 내 단조는 프로세스 안에서만) — `outbox_event` 처리 순서를 UUIDv7 순으로 둔 rules §9는 같은 프로세스의 같은 트랜잭션 흐름에서만 엄밀하다. **[판단 필요 아님, 정보]**

### 3.2 RLS — `FORCE ROW LEVEL SECURITY` — 일치

- 확인한 사실 (PG-3): ENABLE만 하면 소유자는 컨텍스트 없이 전 행(2행)을 본다. `FORCE` 후 소유자도 정책 적용(컨텍스트 없으면 오류, 있으면 1행). 비소유자 역할은 ENABLE만으로 적용. **슈퍼유저와 `BYPASSRLS` 역할은 FORCE여도 우회**(2행). `row_security = off`이면 정책 영향을 받는 쿼리는 0행이 아니라 `42501` 오류.
- 공식 문서: https://www.postgresql.org/docs/18/ddl-rowsecurity.html — "Superusers and roles with the BYPASSRLS attribute always bypass the row security system … Table owners normally bypass row security as well, though a table owner can choose to be subject to row security with ALTER TABLE … FORCE ROW LEVEL SECURITY."
- 설계(rules §2 "FORCE로 소유자 우회 가능성도 닫는다"): 일치. 단 슈퍼유저 우회는 FORCE로 막을 수 없다(§1 주의).

### 3.3 RLS — `current_setting` 미설정 동작 — **다름 (D-1)**

- 확인한 사실 (PG-1, PG-2): 위 §1 D-1.
- 공식 문서: https://www.postgresql.org/docs/18/functions-admin.html — "If there is no such setting, current_setting throws an error unless missing_ok is supplied and is true (in which case NULL is returned)." · https://www.postgresql.org/docs/18/sql-set.html — `SET LOCAL` "Issuing this outside of a transaction block emits a warning and otherwise has no effect." (트랜잭션 종료 후 사용자 정의 파라미터가 빈 문자열로 남는 동작은 문서에서 해당 문장을 찾지 못했다 — **실행으로만 확인**)

### 3.4 RLS — `WITH CHECK` — 부분 다름 (D-2)

- 확인한 사실 (PG-4): `USING`만 있는 정책에서 다른 기업 값 INSERT와 기업을 바꾸는 UPDATE는 `42501`. 다른 기업 행 대상 UPDATE·DELETE는 0행.
- 공식 문서: https://www.postgresql.org/docs/18/sql-createpolicy.html — "For policies that can have both USING and WITH CHECK expressions (ALL and UPDATE), if no WITH CHECK expression is defined, then the USING expression will be used both to determine which rows are visible (normal USING case) and which new rows will be allowed to be added (WITH CHECK case)." 같은 문서: 조건이 거짓인 기존 행은 "will not be available for modification (in an UPDATE or DELETE). Typically, such rows are silently suppressed".
- 설계: `WITH CHECK` 포함 정책은 그대로 유효. 판정 방식만 §1 D-2.

### 3.5 잠금 모드 호환 (`FOR SHARE` vs `FOR UPDATE`) — 일치

- 확인한 사실 (PG-5): `FOR SHARE` 보유 중 다른 트랜잭션의 `FOR SHARE`·`FOR KEY SHARE`는 즉시 성공, `FOR UPDATE`·`FOR NO KEY UPDATE`는 `55P03`(NOWAIT), 일반 UPDATE는 대기(→ lock_timeout). **T-1 재현** (PG-5b): 같은 행을 `FOR SHARE`로 잡은 두 트랜잭션이 둘 다 UPDATE하면 하나가 `40P01 deadlock detected`.
- 공식 문서: https://www.postgresql.org/docs/18/explicit-locking.html (Table 13.3 Conflicting Row-Level Locks) — "A shared lock blocks other transactions from performing UPDATE, DELETE, SELECT FOR UPDATE or SELECT FOR NO KEY UPDATE on these rows, but it does not prevent them from performing SELECT FOR SHARE or SELECT FOR KEY SHARE."
- 설계(rules §3.2 "FOR SHARE끼리는 서로 막지 않는다", T-1): 일치.

### 3.6 advisory lock 세션 수명 — 일치

- 확인한 사실 (PG-7): 세션 수준 잠금은 롤백·커밋으로 풀리지 않는다. 같은 세션이 두 번 잡으면 두 번 풀어야 한다. 세션 종료(`pg_terminate_backend`, 커넥션 close)로 풀린다. `pg_advisory_xact_lock`은 트랜잭션 끝에 풀린다. **풀 커넥션으로 잡은 뒤 풀에 반환해도 잠금이 남는다**(SQLAlchemy reset-on-return은 ROLLBACK만 한다). `pg_locks`에서 bigint 키는 `classid`=상위 32비트, `objid`=하위 32비트, `objsubid`=1.
- 공식 문서: https://www.postgresql.org/docs/18/explicit-locking.html §13.3.5 — "Once acquired at session level, an advisory lock is held until explicitly released or the session ends. Unlike standard lock requests, session-level advisory lock requests do not honor transaction semantics: a lock acquired during a transaction that is later rolled back will still be held following the rollback". https://docs.sqlalchemy.org/en/21/core/pooling.html "Reset On Return" — "call the rollback() method of the DBAPI connection when the connection is returned to the pool". 함수 목록: https://www.postgresql.org/docs/18/functions-admin.html
- 설계(rules §9 T-4 "리더 잠금용 커넥션은 풀 밖 전용 커넥션으로"): 일치, 근거 확인. 구현: `chz_crm/worker/leader.py`(NullPool + AUTOCOMMIT).

### 3.7 `lock_timeout` 동작 — 일치 (M-3 적용 가능)

- 확인한 사실 (PG-6): 기본 `0`. `SET LOCAL lock_timeout`은 그 트랜잭션에만 적용되고, 트랜잭션 안에서 `SET LOCAL lock_timeout = DEFAULT`로 되돌릴 수 있다(M-3의 "삽입 직후 기본값으로"). 같은 키의 미커밋 INSERT가 있으면 뒤 INSERT는 유일 인덱스에서 대기하고 300ms 뒤 `55P03 canceling statement due to lock timeout`. 앞 트랜잭션이 커밋되면 뒤 INSERT는 `23505`, 롤백되면 성공 — rules §7 T-3 전제와 같다. 타임아웃 후 트랜잭션은 중단 상태(`25P02`).
- 공식 문서: https://www.postgresql.org/docs/18/runtime-config-client.html#GUC-LOCK-TIMEOUT — "Abort any statement that waits longer than the specified amount of time while attempting to acquire a lock on a table, index, row, or other database object. The time limit applies separately to each lock acquisition attempt." "Unlike statement_timeout, this timeout can only occur while waiting for locks."
- 설계(rules §7 T-3, M-3): 일치.

### 3.8 RFC 9110 `If-Match` 비교 — **다름 (D-3)**

- 확인한 사실: §13.1.1 If-Match는 강한 비교 필수. §8.8.3.2 비교 표: `W/"1"` vs `"1"` 강한 비교 no match. 문법 `If-Match = "*" / #entity-tag`.
- 공식 문서: https://www.rfc-editor.org/rfc/rfc9110#section-13.1.1 · https://www.rfc-editor.org/rfc/rfc9110#section-8.8.3.2
- 실행: 해당 없음(HTTP 의미론). F-07 구현 시 테스트.

### 3.9 Python `Decimal` 기본 정밀도 — 일치

- 확인한 사실 (PY-1): 기본 컨텍스트 `prec=28`, `ROUND_HALF_EVEN`, 트랩 `InvalidOperation`·`DivisionByZero`·`Overflow`, `Inexact` 트랩 꺼짐. `Decimal(1)/Decimal(3)` = 유효 28자리.
- 공식 문서: https://docs.python.org/3.14/library/decimal.html — `Context(prec=28, rounding=ROUND_HALF_EVEN, Emin=-999999, Emax=999999, … traps=[Overflow, DivisionByZero, InvalidOperation])`
- 설계(dm §1.4 "기본 28자리, 계산 모듈은 넉넉히(예: 50) 명시 설정, 정밀도 손실은 오류로"): 일치. 기본값으로는 반올림 손실(Inexact)이 오류가 되지 않으므로, 설계대로 계산 모듈이 전용 컨텍스트에서 `Inexact`/`Rounded` 트랩을 켜야 한다(C-07).

### 3.10 SQLAlchemy flush 순서 · version 컬럼 — version 일치 / flush 순서 문서 미확인

- version 컬럼 (PY-3): `__mapper_args__ = {"version_id_col": version}`이면 INSERT 시 1, UPDATE는 `WHERE id = ? AND version = ?`와 `version = version+1`을 낸다. 두 세션이 같은 버전을 읽고 각각 갱신하면 두 번째 커밋이 `StaleDataError ("expected to update 1 row(s); 0 were matched")`. 공식 문서: https://docs.sqlalchemy.org/en/21/orm/versioning.html ("… is stale, and a StaleDataError is raised"). 설계(ADR-009): 일치.
- flush 순서 (PY-4): 같은 매퍼에서 새 행 `add()`를 먼저 하고 기존 행 상태를 나중에 바꿔도, 한 flush에서 **UPDATE가 INSERT보다 먼저** 나갔고 부분 유일 인덱스 위반이 없었다(SQLAlchemy 2.1.9). **이 순서를 보장한다는 문장은 공식 문서(https://docs.sqlalchemy.org/en/21/orm/session_basics.html 등)에서 찾지 못했다 — 미확인.** 설계(rules §11 "ORM 자동 순서에 맡기지 않고 flush를 나눈다")를 그대로 유지하는 것이 맞다.

### 3.11 FastAPI 쿼리 파라미터 선언 한계 — 일치

- 확인한 사실 (PY-5): `Query(alias="amount[gte]")`로 괄호 키를 선언할 수 있고 OpenAPI에 그 이름으로 나온다. Pydantic 모델을 `Annotated[Model, Query()]`로 받으면 필드 alias(`amount[gte]`, `status[in]`)가 동작하고 `extra="forbid"`이면 선언 밖 키는 422(`extra_forbidden`). **임의의 `field[op]` 조합(동적 키)은 선언할 수 없고** `Request.query_params`로 읽어야 하며 그 경우 OpenAPI에 파라미터가 나오지 않는다.
- 공식 문서: https://fastapi.tiangolo.com/tutorial/query-params-str-validations/ (alias, `item-query` 예) · https://fastapi.tiangolo.com/tutorial/query-param-models/ ("Forbid Extra Query Parameters", "supported since FastAPI version 0.115.0")
- 설계(api §1 "공통 파서 + OpenAPI 수동 보강"): 일치. 대안: 리소스별 허용 필터가 고정 목록이면 쿼리 모델 + alias로 OpenAPI 자동 생성이 가능하다(F-07 판단 자료).

### 3.12 ISO 4217 자릿수 — 일치

- 확인한 사실: ISO 4217 유지기관(SIX) 목록 1(발행 2026-09-17)에서 `KRW` minor unit **0**, `USD` **2**, `JPY` 0, `EUR` 2, `CNY` 2.
- 공식 문서: https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml (ISO 4217 Maintenance Agency 공개 목록. ISO 본문은 유료라 열지 않았다)
- 설계(dm §1.4 "KRW 0, USD 2"): 일치.

### 3.13 RFC 9457 필드명 — 일치

- 확인한 사실: 표준 멤버 `type`·`status`·`title`·`detail`·`instance`(§3.1), 확장 멤버 허용(§3.2), 미디어 타입 `application/problem+json`, `type` 기본값 `about:blank`(§4.2.1). RFC 7807을 대체(Obsoletes: 7807).
- 공식 문서: https://www.rfc-editor.org/rfc/rfc9457
- 설계(api §6): 일치. 구현은 `instance`를 쓰지 않는다(선택 멤버). `code`·`traceId`·`errors`·`nextAction`·`related`는 확장 멤버.

### 3.14 CloudEvents 필드명 — **다름 (D-4)**

- 확인한 사실: CloudEvents 1.0 필수 `id`·`source`·`specversion`·`type`, 선택 `datacontenttype`·`dataschema`·`subject`·`time`. 속성 이름 규칙 "MUST consist of lower-case letters [a-z] or digits [0-9] … SHOULD NOT exceed 20 characters".
- 공식 문서: https://github.com/cloudevents/spec/blob/main/cloudevents/spec.md (cloudevents.io가 가리키는 명세 원문)
- 설계: §1 D-4.

### 3.15 import-linter 기능 — 문서 일치 / 실행 미확인

- 확인한 사실: 최신 2.17. 계약 종류 Forbidden · Layers · Independence · Protected · Acyclic siblings · Custom. "`<module>.public`만 import"는 Forbidden/Protected 계약, 의존 방향은 Layers/Forbidden, 순환 금지는 Independence·Layers로 표현 가능.
- 공식 문서: https://import-linter.readthedocs.io/en/stable/contract_types/ · https://pypi.org/project/import-linter/
- **미확인(실행)**: 설치·계약 실행은 F-09 범위라 이번에 하지 않았다.

## 4. F-01 구현에 반영한 것

| 사실 | 반영 |
|---|---|
| 3.6 advisory lock은 세션 수준·풀 반환 후에도 유지 | 리더 잠금은 NullPool 전용 커넥션(AUTOCOMMIT)으로 잡고, 매 폴링 전에 `pg_locks`로 자기 세션 보유 여부를 확인. 끊기면 폴링 중단 |
| 3.1 UUIDv7 | 이번 Task에서는 ID 생성기를 만들지 않음(업무 테이블 없음). F-02에서 `uuid.uuid7()` 사용 권장 |
| 3.13 RFC 9457 | `chz_crm.shared.errors` 구현 |
| D-1 | 미적용(RLS는 F-03). F-03 판단 자료 |

## 5. 미확인으로 남은 것

| 항목 | 이유 |
|---|---|
| SQLAlchemy flush의 UPDATE→INSERT 순서 보장 | 실행으로는 관찰했으나 보장 문구를 공식 문서에서 찾지 못함. 설계대로 의존하지 않음 |
| 사용자 정의 GUC가 트랜잭션 종료 후 `''`로 남는 동작의 문서 근거 | 실행으로만 확인(PG-2). 공식 문서에서 해당 문장을 찾지 못함 |
| import-linter 실제 실행 | F-09 범위 |
| RLS를 로그인 런타임 역할로 직접 접속해 확인 | 역할 생성은 F-02, 런타임 역할 검증은 F-03 기준 8. 이번에는 `SET ROLE`로 확인 |
