# 기술 사실 확인 실행 기록 (자동 생성)

## PG-0 서버 버전

```text
[s1] SHOW server_version_num  →  [('180007',)]
[s1] SELECT version()  →  [('PostgreSQL 18.7 (Debian 18.7-1.pgdg13+5) on x86_64-pc-linux-gnu, compiled by gcc (Debian 14.2.0-19) 14.2.0, 64-bit',)]
```

## PG-1 current_setting: 한 번도 설정하지 않은 세션

```text
[s1] SELECT current_setting('app.company_id')  →  ERROR 42704: unrecognized configuration parameter "app.company_id"
[s1] SELECT current_setting('app.company_id', true)  →  [(None,)]
```

## PG-2 SET LOCAL 이후 같은 커넥션 재사용 (RLS 기준 1·9)

```text
[s1] BEGIN  →  'BEGIN'
[s1] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s1] SELECT current_setting('app.company_id')  →  [('11111111-1111-1111-1111-111111111111',)]
[s1] COMMIT  →  'COMMIT'
[s1] SELECT current_setting('app.company_id')  →  [('',)]
[s1] SELECT current_setting('app.company_id', true)  →  [('',)]
[s1] SELECT current_setting('app.company_id')::uuid  →  ERROR 22P02: invalid input syntax for type uuid: ""
[s1] SELECT NULLIF(current_setting('app.company_id', true), '')::uuid  →  [(None,)]
# 트랜잭션 밖 SET LOCAL은 경고만 내고 효과가 없다
[s1]   (WARNING: SET LOCAL can only be used in transaction blocks)
[s1] SET LOCAL app.company_id = '22222222-2222-2222-2222-222222222222'  →  'SET'
[s1] SELECT current_setting('app.company_id')  →  [('',)]
# SQLAlchemy QueuePool: 커넥션 반환(reset-on-return = ROLLBACK) 후 같은 DBAPI 커넥션 재사용
# pid1=1150 pid2=1150 same=True in_txn='11111111-1111-1111-1111-111111111111' after='' cast_error=InvalidTextRepresentation
```

## PG-3 RLS 준비

```text
[su] CREATE ROLE tf_owner_e09449 NOLOGIN  →  'CREATE ROLE'
[su] CREATE ROLE tf_app_e09449 NOLOGIN  →  'CREATE ROLE'
[su] CREATE ROLE tf_bypass_e09449 NOLOGIN BYPASSRLS  →  'CREATE ROLE'
[su] CREATE SCHEMA tf_e09449 AUTHORIZATION tf_owner_e09449  →  'CREATE SCHEMA'
[su] GRANT USAGE ON SCHEMA tf_e09449 TO tf_app_e09449, tf_bypass_e09449  →  'GRANT'
[su] SET ROLE tf_owner_e09449  →  'SET'
[su] CREATE TABLE tf_e09449.item (company_id uuid NOT NULL, name text NOT NULL)  →  'CREATE TABLE'
[su] INSERT INTO tf_e09449.item VALUES ('11111111-1111-1111-1111-111111111111', 'a1'), ('22222222-2222-2222-2222-222222222222', 'b1')  →  'INSERT 0 2'
[su] GRANT SELECT, INSERT, UPDATE, DELETE ON tf_e09449.item TO tf_app_e09449, tf_bypass_e09449  →  'GRANT'
[su] ALTER TABLE tf_e09449.item ENABLE ROW LEVEL SECURITY  →  'ALTER TABLE'
[su] CREATE POLICY company_isolation ON tf_e09449.item USING (company_id = current_setting('app.company_id')::uuid)  →  'CREATE POLICY'
[su] RESET ROLE  →  'RESET'
[su] RESET ROLE  →  'RESET'
[su]   (NOTICE: drop cascades to table tf_e09449.item)
[su] DROP SCHEMA tf_e09449 CASCADE  →  'DROP SCHEMA'
[su] DROP OWNED BY tf_owner_e09449  →  'DROP OWNED'
[su] DROP ROLE tf_owner_e09449  →  'DROP ROLE'
[su] DROP OWNED BY tf_app_e09449  →  'DROP OWNED'
[su] DROP ROLE tf_app_e09449  →  'DROP ROLE'
[su] DROP OWNED BY tf_bypass_e09449  →  'DROP OWNED'
[su] DROP ROLE tf_bypass_e09449  →  'DROP ROLE'
[su] CREATE ROLE tf_owner_1e4348 NOLOGIN  →  'CREATE ROLE'
[su] CREATE ROLE tf_app_1e4348 NOLOGIN  →  'CREATE ROLE'
[su] CREATE ROLE tf_bypass_1e4348 NOLOGIN BYPASSRLS  →  'CREATE ROLE'
[su] CREATE SCHEMA tf_1e4348 AUTHORIZATION tf_owner_1e4348  →  'CREATE SCHEMA'
[su] GRANT USAGE ON SCHEMA tf_1e4348 TO tf_app_1e4348, tf_bypass_1e4348  →  'GRANT'
[su] SET ROLE tf_owner_1e4348  →  'SET'
[su] CREATE TABLE tf_1e4348.item (company_id uuid NOT NULL, name text NOT NULL)  →  'CREATE TABLE'
[su] INSERT INTO tf_1e4348.item VALUES ('11111111-1111-1111-1111-111111111111', 'a1'), ('22222222-2222-2222-2222-222222222222', 'b1')  →  'INSERT 0 2'
[su] GRANT SELECT, INSERT, UPDATE, DELETE ON tf_1e4348.item TO tf_app_1e4348, tf_bypass_1e4348  →  'GRANT'
[su] ALTER TABLE tf_1e4348.item ENABLE ROW LEVEL SECURITY  →  'ALTER TABLE'
[su] CREATE POLICY company_isolation ON tf_1e4348.item USING (company_id = current_setting('app.company_id')::uuid)  →  'CREATE POLICY'
[su] RESET ROLE  →  'RESET'
[su] RESET ROLE  →  'RESET'
[su]   (NOTICE: drop cascades to table tf_1e4348.item)
[su] DROP SCHEMA tf_1e4348 CASCADE  →  'DROP SCHEMA'
[su] DROP OWNED BY tf_owner_1e4348  →  'DROP OWNED'
[su] DROP ROLE tf_owner_1e4348  →  'DROP ROLE'
[su] DROP OWNED BY tf_app_1e4348  →  'DROP OWNED'
[su] DROP ROLE tf_app_1e4348  →  'DROP ROLE'
[su] DROP OWNED BY tf_bypass_1e4348  →  'DROP OWNED'
[su] DROP ROLE tf_bypass_1e4348  →  'DROP ROLE'
```

## PG-3 FORCE ROW LEVEL SECURITY · 소유자·슈퍼유저·BYPASSRLS

```text
# ENABLE만: 소유자는 정책을 우회(컨텍스트 없이도 전 행, 오류 없음)
[s1] SET ROLE tf_owner_e09449  →  'SET'
[s1] SELECT count(*) FROM tf_e09449.item  →  [(2,)]
[s1] RESET ROLE  →  'RESET'
# 비소유자 런타임 역할: 컨텍스트 없으면 오류, 있으면 자기 기업 행만
[s1] SET ROLE tf_app_e09449  →  'SET'
[s1] SELECT count(*) FROM tf_e09449.item  →  ERROR 42704: unrecognized configuration parameter "app.company_id"
[s1] BEGIN  →  'BEGIN'
[s1] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s1] SELECT count(*) FROM tf_e09449.item  →  [(1,)]
[s1] COMMIT  →  'COMMIT'
[s1] RESET ROLE  →  'RESET'
# 같은 세션에서 SET LOCAL을 한 번 쓴 뒤에는 미설정 값이 ''이므로 오류 코드가 22P02로 바뀐다(PG-2)
[s1] SET ROLE tf_app_e09449  →  'SET'
[s1] SELECT count(*) FROM tf_e09449.item  →  ERROR 22P02: invalid input syntax for type uuid: ""
[s1] RESET ROLE  →  'RESET'
# FORCE 적용 후: 소유자도 정책 적용 (새 세션 s2)
[s2] SET ROLE tf_owner_e09449  →  'SET'
[s2] ALTER TABLE tf_e09449.item FORCE ROW LEVEL SECURITY  →  'ALTER TABLE'
[s2] SELECT count(*) FROM tf_e09449.item  →  ERROR 42704: unrecognized configuration parameter "app.company_id"
[s2] BEGIN  →  'BEGIN'
[s2] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s2] SELECT count(*) FROM tf_e09449.item  →  [(1,)]
[s2] COMMIT  →  'COMMIT'
[s2] RESET ROLE  →  'RESET'
# 슈퍼유저는 FORCE여도 우회, BYPASSRLS 역할도 우회
[s1] SELECT rolsuper FROM pg_roles WHERE rolname = current_user  →  [(True,)]
[s1] SELECT count(*) FROM tf_e09449.item  →  [(2,)]
[s1] SET ROLE tf_bypass_e09449  →  'SET'
[s1] SELECT count(*) FROM tf_e09449.item  →  [(2,)]
[s1] RESET ROLE  →  'RESET'
# row_security = off: 정책 영향을 받는 역할은 0행이 아니라 오류
[s1] SET ROLE tf_app_e09449  →  'SET'
[s1] SET row_security = off  →  'SET'
[s1] SELECT count(*) FROM tf_e09449.item  →  ERROR 42501: query would be affected by row-level security policy for table "item"
[s1] RESET row_security  →  'RESET'
[s1] RESET ROLE  →  'RESET'
```

## PG-4 WITH CHECK · 쓰기 격리 (RLS 기준 6)

```text
# 정책은 USING만 지정(WITH CHECK 생략). 기업 A 컨텍스트의 비소유자 역할
[s1] SET ROLE tf_app_1e4348  →  'SET'
[s1] BEGIN  →  'BEGIN'
[s1] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s1] INSERT INTO tf_1e4348.item VALUES ('22222222-2222-2222-2222-222222222222', 'x')  →  ERROR 42501: new row violates row-level security policy for table "item"
[s1] ROLLBACK  →  'ROLLBACK'
[s1] BEGIN  →  'BEGIN'
[s1] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s1] UPDATE tf_1e4348.item SET company_id = '22222222-2222-2222-2222-222222222222' WHERE company_id = '11111111-1111-1111-1111-111111111111'  →  ERROR 42501: new row violates row-level security policy for table "item"
[s1] ROLLBACK  →  'ROLLBACK'
# 다른 기업 행 UPDATE·DELETE는 오류가 아니라 0행 처리(보이지 않음)
[s1] BEGIN  →  'BEGIN'
[s1] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s1] UPDATE tf_1e4348.item SET name = 'hacked' WHERE company_id = '22222222-2222-2222-2222-222222222222'  →  'UPDATE 0'
[s1] ROLLBACK  →  'ROLLBACK'
[s1] BEGIN  →  'BEGIN'
[s1] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s1] DELETE FROM tf_1e4348.item WHERE company_id = '22222222-2222-2222-2222-222222222222'  →  'DELETE 0'
[s1] ROLLBACK  →  'ROLLBACK'
[s1] BEGIN  →  'BEGIN'
[s1] SET LOCAL app.company_id = '11111111-1111-1111-1111-111111111111'  →  'SET'
[s1] UPDATE tf_1e4348.item SET name = 'hacked' WHERE company_id = '22222222-2222-2222-2222-222222222222'  →  'UPDATE 0'
[s1] DELETE FROM tf_1e4348.item WHERE company_id = '22222222-2222-2222-2222-222222222222'  →  'DELETE 0'
[s1] COMMIT  →  'COMMIT'
[s1] RESET ROLE  →  'RESET'
[s1] SELECT name FROM tf_1e4348.item WHERE company_id = '22222222-2222-2222-2222-222222222222'  →  [('b1',)]
```

## PG-5 준비

```text
[su] CREATE TABLE tf_lock_49e91e (id int PRIMARY KEY, v int NOT NULL)  →  'CREATE TABLE'
[su] INSERT INTO tf_lock_49e91e VALUES (1, 0)  →  'INSERT 0 1'
[su] DROP TABLE tf_lock_49e91e  →  'DROP TABLE'
[su] CREATE TABLE tf_lock_ee63aa (id int PRIMARY KEY, v int NOT NULL)  →  'CREATE TABLE'
[su] INSERT INTO tf_lock_ee63aa VALUES (1, 0)  →  'INSERT 0 1'
[su] DROP TABLE tf_lock_ee63aa  →  'DROP TABLE'
```

## PG-5 행 잠금 호환 (FOR SHARE / FOR UPDATE)

```text
[s1] BEGIN  →  'BEGIN'
[s2] BEGIN  →  'BEGIN'
[s3] BEGIN  →  'BEGIN'
[s1] SELECT id FROM tf_lock_49e91e WHERE id = 1 FOR SHARE  →  [(1,)]
[s2] SELECT id FROM tf_lock_49e91e WHERE id = 1 FOR SHARE NOWAIT  →  [(1,)]
[s3] SELECT id FROM tf_lock_49e91e WHERE id = 1 FOR UPDATE NOWAIT  →  ERROR 55P03: could not obtain lock on row in relation "tf_lock_49e91e"
[s3] ROLLBACK  →  'ROLLBACK'
[s3] BEGIN  →  'BEGIN'
[s3] SELECT id FROM tf_lock_49e91e WHERE id = 1 FOR NO KEY UPDATE NOWAIT  →  ERROR 55P03: could not obtain lock on row in relation "tf_lock_49e91e"
[s3] ROLLBACK  →  'ROLLBACK'
[s3] BEGIN  →  'BEGIN'
[s3] SELECT id FROM tf_lock_49e91e WHERE id = 1 FOR KEY SHARE NOWAIT  →  [(1,)]
[s3] ROLLBACK  →  'ROLLBACK'
[s3] BEGIN  →  'BEGIN'
[s3] SET LOCAL lock_timeout = '200ms'  →  'SET'
[s3] UPDATE tf_lock_49e91e SET v = v + 1 WHERE id = 1  →  ERROR 55P03: canceling statement due to lock timeout
[s1] ROLLBACK  →  'ROLLBACK'
[s2] ROLLBACK  →  'ROLLBACK'
[s3] ROLLBACK  →  'ROLLBACK'
```

## PG-5b T-1: 같은 행을 FOR SHARE로 잡은 두 트랜잭션이 둘 다 갱신 → 교착

```text
[s1] BEGIN  →  'BEGIN'
[s1] SELECT id FROM tf_lock_ee63aa WHERE id = 1 FOR SHARE  →  [(1,)]
[s2] BEGIN  →  'BEGIN'
[s2] SELECT id FROM tf_lock_ee63aa WHERE id = 1 FOR SHARE  →  [(1,)]
[s1] UPDATE tf_lock_ee63aa SET v = v + 1 WHERE id = 1  →  ERROR 40P01: deadlock detected
[s2] UPDATE tf_lock_ee63aa SET v = v + 1 WHERE id = 1  →  'UPDATE 1'
# 결과: ['40P01', 'OK']
[s1] ROLLBACK  →  'ROLLBACK'
[s2] ROLLBACK  →  'ROLLBACK'
```

## PG-6 lock_timeout 범위 (M-3: 멱등 행 삽입 구간만)

```text
[s1] CREATE TABLE tf_idem_dfd361 (k text PRIMARY KEY)  →  'CREATE TABLE'
[s1] SHOW lock_timeout  →  [('0',)]
# SET LOCAL lock_timeout은 트랜잭션 안에서만, DEFAULT로 되돌릴 수 있다
[s2] BEGIN  →  'BEGIN'
[s2] SET LOCAL lock_timeout = '300ms'  →  'SET'
[s2] SHOW lock_timeout  →  [('300ms',)]
[s2] SET LOCAL lock_timeout = DEFAULT  →  'SET'
[s2] SHOW lock_timeout  →  [('0',)]
[s2] COMMIT  →  'COMMIT'
# 같은 키 미커밋 INSERT가 있으면 뒤 INSERT는 유일 인덱스에서 대기 → lock_timeout으로 중단
[s1] BEGIN  →  'BEGIN'
[s1] INSERT INTO tf_idem_dfd361 VALUES ('key-1')  →  'INSERT 0 1'
[s2] BEGIN  →  'BEGIN'
[s2] SET LOCAL lock_timeout = '300ms'  →  'SET'
[s2] INSERT INTO tf_idem_dfd361 VALUES ('key-1')  →  ERROR 55P03: canceling statement due to lock timeout
# 대기 0.30s
# 오류 뒤 트랜잭션은 중단 상태 → ROLLBACK 필요
[s2] SELECT 1  →  ERROR 25P02: current transaction is aborted, commands ignored until end of transaction block
[s2] ROLLBACK  →  'ROLLBACK'
# 앞 트랜잭션 커밋 → 대기하던 뒤 INSERT는 유일 제약 위반(23505)
[s2] BEGIN  →  'BEGIN'
[s1] COMMIT  →  'COMMIT'
[s2] INSERT INTO tf_idem_dfd361 VALUES ('key-1')  →  ERROR 23505: duplicate key value violates unique constraint "tf_idem_dfd361_pkey"
[s2] ROLLBACK  →  'ROLLBACK'
# 앞 트랜잭션 롤백 → 대기하던 뒤 INSERT 성공
[s1] BEGIN  →  'BEGIN'
[s1] INSERT INTO tf_idem_dfd361 VALUES ('key-2')  →  'INSERT 0 1'
[s2] BEGIN  →  'BEGIN'
[s1] ROLLBACK  →  'ROLLBACK'
[s2] INSERT INTO tf_idem_dfd361 VALUES ('key-2')  →  'INSERT 0 1'
[s2] COMMIT  →  'COMMIT'
[s1] DROP TABLE tf_idem_dfd361  →  'DROP TABLE'
```

## PG-7 세션 수준 advisory lock 수명

```text
[s1] SELECT pg_try_advisory_lock(424242)  →  [(True,)]
[s2] SELECT pg_try_advisory_lock(424242)  →  [(False,)]
# 트랜잭션 롤백·커밋으로 풀리지 않는다
[s1] BEGIN  →  'BEGIN'
[s1] SELECT 1  →  [(1,)]
[s1] ROLLBACK  →  'ROLLBACK'
[s2] SELECT pg_try_advisory_lock(424242)  →  [(False,)]
# 같은 세션에서 두 번 잡으면 두 번 풀어야 한다(재진입 카운트)
[s1] SELECT pg_try_advisory_lock(424242)  →  [(True,)]
[s1] SELECT pg_advisory_unlock(424242)  →  [(True,)]
[s2] SELECT pg_try_advisory_lock(424242)  →  [(False,)]
# 세션 종료(pg_terminate_backend)로 풀린다
[s3] SELECT pg_terminate_backend(%s)  →  [(True,)]
[s2] SELECT pg_try_advisory_lock(424242)  →  [(True,)]
# 커넥션 close로 풀린다
[s3] SELECT pg_try_advisory_lock(424242)  →  [(True,)]
[s3] SELECT pg_advisory_unlock(424242)  →  [(True,)]
# xact 수준(pg_advisory_xact_lock)은 트랜잭션 끝에 풀린다 (대조)
[s3] BEGIN  →  'BEGIN'
[s3] SELECT pg_advisory_xact_lock(424242)  →  [('',)]
[s4] SELECT pg_try_advisory_lock(424242)  →  [(False,)]
[s3] COMMIT  →  'COMMIT'
[s4] SELECT pg_try_advisory_lock(424242)  →  [(True,)]
[s4] SELECT pg_advisory_unlock(424242)  →  [(True,)]
# 풀 커넥션의 위험: QueuePool 커넥션으로 잡고 반환(close)해도 잠금이 남는다
[s4] SELECT pg_try_advisory_lock(424242)  →  [(False,)]
# pooled acquire=True still_held_after_return=True
[s4] SELECT pg_try_advisory_lock(424242)  →  [(True,)]
[s4] SELECT pg_advisory_unlock(424242)  →  [(True,)]
# pg_locks 표현: bigint 키 → classid=상위 32비트, objid=하위 32비트, objsubid=1
[s4] SELECT pg_try_advisory_lock(-1234567890123456789)  →  [(True,)]
[s4] SELECT classid::bigint, objid::bigint, objsubid FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()  →  [(4007522059, 2182512363, 1)]
[s4] SELECT pg_advisory_unlock(-1234567890123456789)  →  [(True,)]
```

## PG-8 UUIDv7 (PostgreSQL 18 내장)

```text
[s1] SELECT uuid_extract_version(uuidv7())  →  [(7,)]
[s1] SELECT uuidv7(), uuid_extract_timestamp(uuidv7())  →  [(UUID('01a22c2f-6de8-72d6-92c5-bd284bfa7701'), datetime.datetime(2026, 11, 30, 11, 20, 35, 560000, tzinfo=zoneinfo.ZoneInfo(key='Etc/UTC')))]
[s1] SELECT bool_and(a < b) FROM (SELECT u AS a, lead(u) OVER (ORDER BY n) AS b FROM (SELECT n, uuidv7() AS u FROM generate_series(1, 10000) n) x) y WHERE b IS NOT NULL  →  [(True,)]
[s1] SELECT pg_typeof(uuidv7())::text  →  [('uuid',)]
```

## PY-0 설치 버전 (컨테이너)

```text
python 3.14.10
fastapi 0.165.0
starlette 1.10.0
uvicorn 0.55.0
sqlalchemy 2.1.9
psycopg 3.3.9
psycopg-binary 3.3.9
alembic 1.20.1
pydantic 2.14.4
pydantic-core 2.50.5
pydantic-settings 2.16.3
pytest 9.2.0
ruff 0.17.6
mypy 2.4.1
```

## PY-1 Python Decimal 기본 컨텍스트

```text
prec=28 rounding=ROUND_HALF_EVEN Emax=999999 traps=['DivisionByZero', 'InvalidOperation', 'Overflow']
Decimal(1)/Decimal(3) = 0.3333333333333333333333333333 (유효 자릿수 28)
Inexact trap 기본값 = False
```

## PY-2 UUIDv7 (Python 표준 라이브러리)

```text
uuid.uuid7() 예: 01a22c2f-6e20-742c-8082-d837099d114e version=7
10000개 생성 순서 == 정렬 순서: True; 중복 없음: True
```

## PY-3 SQLAlchemy version_id_col (낙관적 잠금)

```text
INSERT 시 version 초기값 = 1, UPDATE SQL: UPDATE tf_rev SET status=%(status)s::VARCHAR, version=%(version)s::INTEGER WHERE tf_rev.id = %(tf_rev_id)s::INTEGER AND tf_rev.version = %(tf_rev_version)s::INTEGER
동시 수정(두 세션이 version=1을 읽고 각각 갱신) → 두 번째: StaleDataError: UPDATE statement on table 'tf_rev' expected to update 1 row(s); 0 were matched.
```

## PY-4 SQLAlchemy flush 순서 (같은 매퍼: UPDATE와 INSERT를 한 flush에)

```text
UPDATE tf_rev SET status=%(status)s::VARCHAR, version=%(version)s::INTEGER WHERE
INSERT INTO tf_rev (id, lineage, status, version) VALUES (%(id)s::INTEGER, %(lin
결과: 부분 유일 인덱스 위반 없이 성공 (이 버전에서는 UPDATE가 INSERT보다 먼저 나감)
```

## PY-5 FastAPI 쿼리 파라미터 `field[op]=` 선언

```text
Query(alias='amount[gte]') → {'amount_gte': '100'}; OpenAPI 파라미터 ['amount[gte]']
Pydantic 모델 Query(), alias 포함 → 200 {'amount_gte': '100', 'status_in': 'OPEN,WON'}; OpenAPI ['amount[gte]', 'status[in]']
모델 extra='forbid' + 선언 밖 키 name[like] → 422 extra_forbidden
Request.query_params(동적 키, 반복 키) → {'name[like]': ['x'], 'owner[eq]': ['a', 'b']}; OpenAPI 파라미터 []
```
