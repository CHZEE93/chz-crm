# CHZ CRM — PHASE 2 Foundation Task 선행·인수 조건 (Architect 검토)

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect). 마감 조정: Backend 최종 대조 §10.5 M-1~M-4·선택 반영, Frontend FE-03 5분할·FE-05 반영.
- v1.0.1 · 2026-11-30 · FE-02 빌드 확인 반영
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
- Compose: `web`(나중), `api`, `worker`, `db`. Worker는 같은 이미지, 다른 진입점.
- 오류 형식 RFC 9457 + `code`·`traceId`·`errors[]`·`nextAction`·`related[]` (api §6). `X-Trace-Id` 헤더.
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
- **"거부+커밋" Unit of Work 결과 타입**(rules §5 방식 A: 커밋 후 409 변환, 멱등 `IN_PROGRESS` 행 삭제 T-3) — M-2, 트랜잭션 경계 기능이므로 F-02 소속(PM 결정).
- forward-only 마이그레이션, "빈 DB 전체 적용 + 모델·스키마 일치 검사" (rules §11).

### F-03 RLS 스파이크 → 판정
- **2개 기업·사용자 최소 시드를 이 Task 안에서 만든다**(F-08과 독립).
- rules §2 기준 1~9 각각 테스트로 증명(런타임 역할 접속). 기준 4는 **`crm_worker` 역할 트랜잭션 2개를 테스트가 직접 열어** 서로 다른 기업 요청을 동시에 처리하게 하고 교차 노출이 없음을 확인(M-4). 기준 5: DE-2 부하에서 RLS 적용 p95 2초(잠정).
- 2단위 안에 미해결 항목이 남으면 후퇴 판단 → 오너 보고(PM 경유). 판정 결과와 근거를 `docs/`에 기록, **Architect·QA 검수**.
- 후퇴해도 역할 분리는 유지, 격리 교차 테스트는 필수 게이트로.
- **F-03 판정 전에는 PHASE 3 착수 금지**(오너 결정 2026-11-30).

### F-04 인증·membership·/auth/me
- 세션 쿠키(HttpOnly·Secure·SameSite=Lax), `user_session` 토큰·CSRF 해시 저장, 유휴 30분·절대 12시간(결정됨) (ADR-012).
- 로그인 실패 **연속 20회 → 1분 잠금**(결정됨), IP 분당 20회 초과 429(권장 기본값), `security_event` 독립 트랜잭션 기록.
- 로그인 시 `is_default` membership의 기업 컨텍스트. 비활성 membership으로 로그인 불가.
- `/auth/me`: 사용자, 현재 기업, 권한·범위, `{baseCurrency, currencyMinorUnit, timezone, locale}`, 단계 목록, CSRF 토큰 (api §9). 테마 값은 넣지 않음.

### F-05 RBAC 스코프·교차 테스트
- 리소스별 단일 스코프 함수가 행 조건 + 접근 수준(FULL/SUMMARY/NONE) 반환 (ADR-013).
- 기본 역할 4종 시드(권한표 architecture §6.2). TEAM 범위는 구현하지 않음(P1).
- 교차 테스트: 2개 기업 × 4역할 × (목록·상세·검색·집계 자리) — 없는 레코드와 범위 밖 레코드의 404 본문이 같은지, SUMMARY 응답에 다른 필드가 섞이지 않는지까지 확인. PHASE 3 각 수직 단위가 이 스위트에 엔드포인트를 등록하는 구조로.

### F-06 Audit·security_event
- `audit_log` append-only(`crm_app`에 UPDATE/DELETE 권한 없음), 같은 트랜잭션 기록, 변경 필드만 diff (ADR-010).
- `security_event`는 보조 풀(F-01) 독립 트랜잭션, `company_id` NULL 허용, RLS 제외 (rules §5).
- 보존: 최소 1년, 자동 삭제 없음(기본 가정).

### F-07 If-Match/ETag·멱등·목록 파서 (선행: F-02)
- 강한 ETag `"<version>"`, `W/` 수용, 정수 비교, 428/412 (api §7, ADR-009).
- `idempotency_record` + 검사 순서(인증 → CSRF → 재생 → 권한 → 범위 → 업무 멱등 → If-Match → 규칙), 성공 응답만 키에 묶음, 경합 대기 상한 → 409 `IDEMPOTENCY_IN_PROGRESS` (rules §7 T-3). `lock_timeout`은 멱등 행 삽입 구간에만 적용(M-3).
- 목록 파서: `field[op]=`, 화이트리스트 밖 400, `pageSize` 상한 200 초과 400(결정됨), 정렬 마지막 `id ASC`, OpenAPI 수동 보강.
- Decimal 직렬화 고정 규칙 공통 유틸 (dm §1.4).

### F-08 기준 정보·채번·시드
- 기업 생성 시 시드 복사: 코드셋(`requires_note` 포함), 단계 5개(고정 키·`allows_quote_send`), 기본 세율 10%, 단위, 역할 4종 (dm §3.1).
- 채번: 견적만 결번 없음(업무 트랜잭션 `FOR UPDATE`), 고객·기회는 보조 풀 사전 할당, `year=0`, 연도 첫 행 `ON CONFLICT` (rules §8).
- 테스트 시드: 기업 2개, 역할별 사용자, 시스템 사용자.

### F-09 모듈 경계·CI
- import-linter 계약: `<module>.public`만 import, 의존 그래프(architecture §4.3), 순환 금지.
- 동기 훅 등록 구조(상류 Protocol 선언, composition root 등록) — 예시 훅 1개로 동작 증명.
- CI: lint, 타입, pytest(PostgreSQL), import-linter, OpenAPI diff 산출.
- 리뷰 체크리스트: 업무 SQL `now()` 금지, `FOR SHARE` 행 갱신 금지(T-1), 잠금 순서(rules §3.1), float 금지.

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
| FE-03b API 클라이언트·타입 생성 | OpenAPI 타입 생성(필터 파라미터 수동 보강분 반영). 공통 클라이언트: `version` 보관 → `If-Match`, 412 재조회 흐름, 전송마다 새 `Idempotency-Key`(응답 유실 재전송만 같은 키), 오류 `code`·`nextAction`·`related`·`traceId` 처리, Decimal 문자열 그대로 표시, `calculate` 200 + `errors[]` 처리 | FE-02, **F-07**(F-07 선행은 F-02) |
| FE-03c 그리드·필터·상태 | TanStack Table 그리드, `field[op]=`·`sort`·`page/pageSize`(≤200) 생성, 목록 `version` 사용, 상태 5종(로딩·빈 화면·결과 없음·오류·성공) | FE-03b |
| FE-03d 큐·작업면 | 232px 큐(행 클릭 = 이동 메뉴), 작업면, `availableActions`로 버튼 활성·비활성·사유 표시 | FE-03c |
| FE-03e 폼·모달 | 422 `errors[]` 필드 경로 매핑, 사유 입력 모달(역행·Lost·철회), 키보드 조작 | FE-03b |
- 공통: 두 테마 시각 회귀 + 대비 자동 검사(도구는 Frontend 선정).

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
