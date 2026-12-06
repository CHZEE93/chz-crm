# CHZ CRM — 백엔드 코드 리뷰 체크리스트

- 버전 1.0 · 2026-11-30 · 작성: Backend (F-09)
- 근거: [transaction-and-consistency-rules.md](../architecture/transaction-and-consistency-rules.md)(rules), [architecture.md](../architecture/architecture.md) §4, [ADR-008](../architecture/adr/ADR-008-money-precision.md), [phase2-foundation-tasks.md](../architecture/phase2-foundation-tasks.md) F-09
- 쓰는 법: 모든 백엔드 PR(브랜치)의 리뷰어가 아래 항목을 확인하고, 해당 없는 항목은 "해당 없음"으로 둔다. **자동** 표시 항목은 `bash scripts/ci.sh`가 잡으므로 CI 통과 결과만 확인하고, 예외 표시(`# business-time: allow`, `# float: allow`)가 새로 생겼으면 근거를 본다.

## 1. 업무 시각 — SQL `now()` 금지 (rules §6)

| 확인 | 방법 |
|---|---|
| 업무 SQL·SQLAlchemy 표현식에 `now()`, `CURRENT_TIMESTAMP`, `CURRENT_DATE`, `clock_timestamp()` 등이 없다 | **자동**: `python -m chz_crm.devtools.business_time_check` |
| Python에서 `datetime.now()`·`date.today()`·`time.time()`을 쓰지 않는다 | **자동**: ruff TID251 |
| 업무 시각은 요청(또는 Worker 반복)당 한 번 `Clock.now()`로 얻어 바인드 파라미터로 넘긴다. 한 트랜잭션 안에서 시각을 다시 읽지 않는다 | 리뷰 |
| 서버 기본값(`server_default`)에 시각 함수를 쓰지 않는다. 감사 컬럼도 Clock 값 | 리뷰 (자동 검사가 문자열을 잡지만, 마이그레이션 생성 코드도 다시 본다) |
| `# business-time: allow`가 새로 생겼다면 업무 시각이 아닌 이유(예: 운영 관측용)가 주석에 있다 | 리뷰 |

## 2. 공유 잠금 행 갱신 금지 — T-1 (rules §3.2)

| 확인 | 방법 |
|---|---|
| 한 트랜잭션에서 `FOR SHARE`로 잠근 행을 같은 트랜잭션에서 `UPDATE`·`DELETE`하지 않는다 | 리뷰 |
| 갱신할 행은 처음부터 `FOR UPDATE`로 잠근다 | 리뷰 |
| 하위 행 생성 시 상위 행을 `FOR SHARE`로 잠그는 경로에서 상위 행의 파생 값(예: 열린 기회 수)을 갱신하는 설계가 없다 | 리뷰 |
| 동기 훅 구현 안에서도 위 규칙을 지킨다(훅은 호출한 쪽과 같은 트랜잭션) | 리뷰 |

## 3. 잠금 순서 (rules §3.1)

```
company_membership → lead → account → opportunity → quotation → quotation_revision → integration_request → number_sequence
```

| 확인 | 방법 |
|---|---|
| 한 트랜잭션이 위 순서대로만 잠근다. 역순이 필요하면 설계를 다시 본다(Architect) | 리뷰 (상위 행 잠금 헬퍼의 순서 위반 검출은 F-02-6) |
| 같은 종류의 행 여러 개는 `id` 오름차순으로 잠근다 | 리뷰 |
| 채번(`number_sequence`)은 항상 마지막. 여러 번호는 고객 → 기회 → 견적 순서 | 리뷰 |
| 동기 훅이 잠그는 행도 호출한 쪽의 잠금 다음 순서다 | 리뷰 |
| 규칙별 잠금표(rules §3.2)의 "변경하는 쪽 / 경쟁하는 쪽" 잠금을 그대로 따른다 | 리뷰 |
| 묶음 삭제·점유에 `DELETE/UPDATE … IN (SELECT … LIMIT … FOR UPDATE SKIP LOCKED)` 한 문장 형태를 쓰지 않는다 — 통계 상태에 따라 LIMIT를 넘긴다. 대상 키를 먼저 골라 잠근 뒤 그 키로 처리한다(근거: login_throttle 정리 결함) | 리뷰 |

## 4. float 금지 (ADR-008, data-model §1.2·§1.4)

| 확인 | 방법 |
|---|---|
| 금액·수량·율에 `float`, 부동소수점 리터럴, `Float`/`Double`/`REAL` 컬럼, SQL `double precision`/`float8`을 쓰지 않는다 | **자동**: `python -m chz_crm.devtools.float_check` (모듈·shared·마이그레이션. 운영 설정 `shared/config.py`는 제외) |
| `Decimal`은 문자열에서 만든다(`Decimal("0.1")`). JSON은 문자열로 주고받는다 | 리뷰 (리터럴은 자동) |
| 반올림 위치·모드가 data-model §1.2~§1.3의 규칙과 같다. 계산 모듈은 전용 Decimal 컨텍스트(ADR-008 v1.0.2)를 쓴다 | 리뷰 |
| `# float: allow`가 새로 생겼다면 업무 값이 아닌 이유가 주석에 있다 | 리뷰 |

## 5. 모듈 경계·동기 훅 (architecture §4.2~§4.3, rules §4)

| 확인 | 방법 |
|---|---|
| 다른 모듈은 `<module>.public`만 import, 의존은 §4.3 그래프 방향만, 순환 없음, 레이어 방향 | **자동**: `lint-imports` (계약: `backend/.importlinter`) |
| `importlib`·문자열 import·패키지 속성 접근(`import chz_crm.modules.x as m; m.domain`)으로 계약을 우회하지 않는다 | 리뷰 (정적 검사로 못 잡는다) |
| 상류가 하류를 같은 트랜잭션에서 확인해야 하면 import 대신 동기 훅: 상류 `public.py`에 `@runtime_checkable` Protocol + `HookPoint`, 하류 구현, `chz_crm.composition`에 선언·등록 | 리뷰 |
| 훅 구현은 넘겨받은 세션(UoW)만 쓴다. 새 커넥션·트랜잭션을 열거나 커밋·롤백하지 않는다 | 리뷰 |
| 상류 테이블이 하류 행을 가리키는 컬럼은 FK 없는 ID 참조다(§4.3 규칙 3) | 리뷰 |
| `.importlinter`의 그래프를 바꿨다면 architecture §4.3이 먼저 바뀌었고 Architect 검토가 있다 | 리뷰 |

## 6. API·마이그레이션

| 확인 | 방법 |
|---|---|
| OpenAPI가 바뀌었으면 기준 스냅샷(`backend/openapi/openapi.json`)을 같은 커밋에서 갱신했고, 바뀐 내용이 의도한 것이다 | **자동** 검출: `python -m chz_crm.devtools.openapi_check` / 리뷰: diff 내용 |
| 마이그레이션은 forward-only이고, 빈 DB 전체 적용과 모델·스키마 일치 검사를 통과한다 | **자동**: `python -m chz_crm.devtools.migrations_check` |
| 파괴적 스키마 변경은 오너 승인이 있다(architecture §7) | 리뷰 |

## 7. 설계 이탈 표기

| 확인 | 방법 |
|---|---|
| 설계 문서와 다르게 구현한 부분이 커밋 메시지·보고에 **"설계 이탈"** 로 적혀 있고 사유가 있다 | 리뷰 |
| 설계 이탈은 Architect 검토를 받는다(실행 계획 "브랜치·병합 규칙") | 리뷰 |
| 설계 문서 자체는 그 문서의 담당이 고친다. 구현 브랜치에서 설계 문서를 몰래 고치지 않는다 | 리뷰 |

## 8. 공통

- 테스트는 실제 PostgreSQL에서 돈다(SQLite 금지). 인수 조건마다 자동 테스트나 실행 기록이 있다.
- 비밀값·실제 개인정보가 저장소에 없다(설정은 환경 변수, 예시는 `.env.example`).
- `bash scripts/ci.sh`가 통과한다(실행 결과를 보고에 첨부).
