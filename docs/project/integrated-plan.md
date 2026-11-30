# CHZ CRM — PHASE 0~1 통합 개발 계획 v1

- 작성: Project Manager · 2026-11-29 · 상태: **오너 승인 대기**
- 근거: 6개 Bot 산출물(아래 §2)과 교차 검토 3회. 모든 문서는 **문서 검토 수준**이며 코드·제품 테스트는 아직 없습니다(전 시나리오 NOT VERIFIED).

---

## 1. 목표와 범위 (확정 제안)

**목표**: 업종 중립 B2B CRM MVP. 이후 CHZ ERP·MES·WMS와 이벤트·API로 연결될 경계(수주 요청, 고객 이벤트, 카탈로그 매핑)를 처음부터 갖춘다.

**MVP 포함 (P0)**
- 고객(Account)·담당자(Contact)·주소, 보관/재활성화, 검색, 중복 방지(등록번호 확정 키 차단 + 이름·도메인 후보)
- Lead(신규→접촉중→적격→전환, 부적격 사유), 적격 Lead를 고객·담당자·기회로 한 번에 전환(멱등)
- 영업기회: 고정 키 5단계 + 표시명·순서 설정, 역행 사유, Lost 사유 6종·재개(영업 관리자), 이관, 테이블 뷰
- 영업활동·Task(지연은 기업 시간대 다음 날 00:00부터)
- 영업용 상품 카탈로그(CRM 소유, ERP 도입 시 이관)
- 견적: 기회당 계보 1개, 개정 버전, 상태 9종, 전 견적 단일 승인·자기 승인 금지, 라인별 HALF_UP 계산(서버 정본), 만료
- **고객 수락 기록 = 견적 ACCEPTED + 기회 Won + 수주 요청(integration_request) + 감사**를 한 트랜잭션으로
- 수주 요청 Worker + Mock ERP Adapter(자동 재시도 3회 → 조치 필요, 응답 유실 복구, P0 매핑 정정 후 재시도)
- 대시보드: 파이프라인·단계별 건수·금액, 담당자별 실적, 성공/실패, 견적 현황(집계 정의 문서화)
- 인증(세션 쿠키+CSRF), RBAC 4역할 × OWN/COMPANY 범위, 감사 로그, 공통 코드, **company_id 테넌트 격리(2개 기업으로 테스트)**

**P1 (MVP 직후)**: Kanban 드래그, TEAM 범위, 감사 조회 화면, 전체 매핑 점검 화면
**P2/확장**: 사용자 정의 필드, 규칙·화면 구성 설정, 기회당 다중 견적 계보, 견적 없는 Won, 외부 메일·캘린더, 기업 전환 UI, 수락 증빙 파일 업로드

---

## 2. 산출물 위치 (각 Bot 홈, 저장소 생성 후 `docs/`로 이관)

| 영역 | Bot | 파일 (`docs/` 기준) |
|---|---|---|
| Product Vision·조사·MVP·요구사항·시나리오·Backlog | Domain Expert | [requirements/](../requirements/): [product-vision](../requirements/product-vision.md), [domain-research](../requirements/domain-research.md), [mvp-scope](../requirements/mvp-scope.md), [functional-requirements](../requirements/functional-requirements.md), [business-scenarios](../requirements/business-scenarios.md)(S01~S17), [backlog-draft](../requirements/backlog-draft.md) |
| 아키텍처·ADR·ERD·연동 계약·API 규약·트랜잭션 규칙·결정표 | Architect | [architecture/](../architecture/): [architecture](../architecture/architecture.md)(v0.3), [adr/ADR-001~016](../architecture/adr/README.md), [data-model](../architecture/data-model.md), [integration-contract](../architecture/integration-contract.md), [api-conventions](../architecture/api-conventions.md), [transaction-and-consistency-rules](../architecture/transaction-and-consistency-rules.md), [owner-decisions](../architecture/owner-decisions.md) |
| 디자인 매핑·사이트맵·화면 명세·사용자 흐름 | Frontend | [ux/](../ux/): [design-system-mapping](../ux/design-system-mapping.md), [ui-sitemap](../ux/ui-sitemap.md), [screen-spec-draft](../ux/screen-spec-draft.md)(개정 2), [user-flows](../ux/user-flows.md), [architect-review-v0.2](../ux/architect-review-v0.2.md) |
| 검증 가능성·시나리오·테스트 계획·추적표 | QA Engineer | [qa/](../qa/): [testability-review](../qa/testability-review.md), [test-scenarios](../qa/test-scenarios.md), [test-plan](../qa/test-plan.md), [rtm-template](../qa/rtm-template.md) |
| 구현 위험·작업 단위 | Backend | [backend/](../backend/): [backend-risk-review](../backend/backend-risk-review.md)(2차), [backend-risk-review-round1](../backend/backend-risk-review-round1.md) |

---

## 3. 조정 결과 (Bot 간 충돌 → 결론)

| 충돌 | 결론 | 근거 |
|---|---|---|
| QA 세액 반올림 예시 vs DE D5 | DE D5·ADR-008(라인별 HALF_UP)로 통일 | QA 갱신 완료 |
| 수주 요청 전달 경로 이중(integration_request·outbox) | integration_request 단일, event_id 고정, 상업 스냅샷(불변)·매핑(전달 시 조회) 분리 | Backend V-16/17 → v0.3 |
| 하위 테이블 company_id 누락 | 전 테이블 추가, RLS 제외 5개·DB 역할 3개 | Backend V-01/02 → v0.3 |
| 교차 불변식 동시성 | 전역 잠금 순서 + 동기 훅, 역방향 참조는 FK 없음 | Backend V-03 → v0.3 |
| 활동 전사 공개 위험 | 조회 근거를 본인 범위 기회·Lead로 한정 | Backend V-06 → v0.3 |
| 멱등: 키 기준 vs 입력 기준 | 두 층(업무=입력 해시, 전송=Idempotency-Key), 검사 순서 확정 | Backend V-13 → v0.3 |
| 만료: 조회 시 계산 vs 저장 | expires_at 저장, 첫 변경 명령에서 기록, 업무 시각 앱 주입 | Backend V-10 → v0.3 |
| 재시도 한도 10회 vs 3회 | 3회 후 조치 필요 | DE·Backend안 채택 |
| 버튼 가능 여부를 화면이 판단 | 단건 응답에 availableActions | Frontend → v0.3 |
| 접근 제한 중복 후보 노출 | DE 기준(일반 문구만) | PM 조정 |
| 재개 권한·운영 관리자 조회·수락 시각·견적 철회 범위 | DE 기준 | PM 조정, Architect 수용 |
| Tailwind vs pallet.css | pallet.css 원본 기반 + Tailwind는 배치용, 빌드 실패 시 CSS Modules | Frontend·Architect 합의 |
| 수락과 ERP 요청을 별도 단계로? | 한 번에(DE). 화면은 '고객 수락 기록' 모달 하나 | 마스터 프롬프트 §5-D 문구와 차이 → 오너 확인(아래 U-6) |

**v0.3 소쟁점 처리**
- 해소: 만료된 DRAFT는 유효일 수정으로 재유효(DE 동의), 수락 집계는 서버 기록 시각 기준(DE 동의), calculate는 200 + errors[](Frontend 동의, 조건: 오류 형태는 422와 동일·잘못된 행이 있으면 합계 null → Architect 반영 요청), 본인 제출본은 승인·반려 모두 금지, 화면 범위 세그먼트는 `내 것|전체`(TEAM P1).
- Backend 3차: V-01~V-26 전부 반영 확인, 이견 해소. RLS 스파이크 기준 합의 + 보강 4건(쓰기 격리 등), 구현 규약 T-1~T-5 → Architect v1.0에서 반영.
- v1.0에서 정리: 매핑 정정 권한 역할, DRAFT·승인대기 철회 허용 상태 표기, calculate 조건.

---

## 4. 오너 결정 사항

### 4-1. 아키텍처·기술 (Architect 권장, 이견 없음)
D-1 모듈형 모놀리스(API + Worker 1개) · D-2 FastAPI + SQLAlchemy 2(동기) + Alembic · D-3 React + TS + Vite + TanStack Query·Table + React Router, pallet.css + 배치용 Tailwind · D-4 PostgreSQL · D-5 company_id + 앱 필터 + RLS(스파이크 합격 시) · D-6 세션 쿠키 + CSRF · D-7 판매주문은 ERP 소유 · D-8 카탈로그는 MVP에서 CRM 소유

### 4-2. 업무 정책 (권장안)
D-9 기업별 통화 1개(KRW 기본), 세전 가격, 라인별 HALF_UP, 수량·단가 4자리, 율 2자리 · D-9a 한도(문서당 200행 등 DE 권장값) · D-10 기업 전환 UI 제외 · D-12 Won은 견적 수락으로만 · B-2 수락 증빙은 참조 문자열만(DE 원안은 파일 또는 참조, 파일은 +약 2단위·저장소 필요) · B-3 재시도 3회 · B-4 TEAM 범위 P1 · B-5 견적 번호만 결번 없음 · DE-1 유휴 세션 30분, 감사·증빙 보존 1년 · DE-2 성능 목표(고객 1만·기회 5만·활동 20만, 동시 25명, p95 2초) · 세율: 기업 기본 부가세 10%, 행 세율 읽기 전용, 면세·혼합세는 확장

### 4-3. D-11 공유 고객 범위
- **A-1안(권장)**: 같은 기업의 활성 고객은 누구나 찾고 기회에 연결(요약 필드만), 편집은 소유자만. 공유 설정 기능 불필요, 중복 등록 감소.
- DE 원안: 명시적으로 공유된 고객만. 노출 최소, 공유 설정 기능 필요.

### 4-4. UI (Frontend·QA)
- U-1 목록 행 클릭: 232px 큐는 스킬대로(이동 메뉴), 전체 폭 그리드·Kanban 카드는 클릭=열기 — 권장
- U-2 명도 대비: 스킬 원본 Primary(#5A9DFC 약 2.7:1, #347DEB 약 4.0:1)가 AA(4.5:1) 미달. **권장: 본문 텍스트는 AA 필수, Primary 버튼 색은 스킬 원본 유지 + 예외 기록**. 대안: Primary를 더 진한 블루로 조정(스킬 수정)
- U-3 다크 모드 MVP 제외 — 권장
- U-4 좁은 화면: 조회·활동 기록·Task는 보장, 견적 품목 편집·관리 화면은 1100px 이상 권장 — 권장
- U-5 업무 전이(단계 이동·실패·Task 완료)의 '되돌리기' 제거(스킬 예외) — 권장
- U-6 수락과 ERP 수주 요청을 한 번의 '고객 수락 기록'으로 처리 — 권장
- U-7 화면 구성·열 표시 설정은 MVP 제외(고정 구성) — 권장
- U-8 PHASE 2 초반에 pallet.css로 핵심 3~4개 화면 정적 HTML 목업을 먼저 만들어 확인 — 권장

### 4-5. 저장소 (Item 2)
로컬 새 저장소 `C:/Users/user/orca/projects/chz-crm` 권장(GitHub 비공개 원격은 선택).

---

## 5. WBS (PHASE 1 마감 → PHASE 4)

단위 = Worker 1명이 독립 worktree에서 PR 1개로 끝내는 크기(테스트 포함). Backend 추정 44~52 단위(Foundation 17~18, Core 24~29, QA 3~5; 파일 증빙 채택 시 +2, RLS 후퇴 시 −1~2) + Frontend(추정 전, PHASE 1 마감 때 산정).
모든 PR은 담당 Bot의 worktree → 통합 브랜치 → 검수 후 오너 승인으로만 main Merge.

### PHASE 1 마감 (구현 없음)
| ID | 작업 | 담당 | 검수 | 선행 |
|---|---|---|---|---|
| P1-01 | 오너 결정 반영해 ADR·결정표 확정(v1.0) | Architect | PM | 오너 결정 |
| P1-02 | 요구사항·시나리오 최종본(결정 반영) | Domain Expert | QA | 오너 결정 |
| P1-03 | 화면 명세 최종본 | Frontend | QA·DE | P1-02 |
| P1-04 | 테스트 계획·RTM 최종본 | QA | PM | P1-01~03 |
| P1-05 | 저장소 생성, 산출물 `docs/` 이관, Task 추적 파일 | PM(Worker) | — | Item 2 결정 |

### PHASE 2 Foundation (Backend 16~17 단위 + Frontend)
| ID | 작업 | 담당 | 검수 | 선행 |
|---|---|---|---|---|
| F-01 | 골격·Compose(api·worker·db)·오류 형식·테스트 하네스·시각 주입·버전 확인 | Backend | Architect | P1-05 |
| F-02 | 공통 모델(company_id·복합 FK·version·감사 컬럼)·자동 필터 | Backend | Architect | F-01 |
| F-03 | RLS 스파이크 → 도입/후퇴 판정 | Backend | Architect·QA | F-02 |
| F-04 | 인증·membership·/auth/me | Backend | QA | F-02 |
| F-05 | RBAC 스코프 + 2개 기업 × 역할 교차 테스트 | Backend | QA | F-04 |
| F-06 | Audit·security_event | Backend | Architect | F-02 |
| F-07 | If-Match/ETag·멱등 저장소·목록 파서 | Backend | Architect | F-01 |
| F-08 | 기준 정보·채번·2개 기업 시드 | Backend | QA | F-02 |
| F-09 | 모듈 경계 검사(import-linter)·동기 훅·CI | Backend | Architect | F-01 |
| FE-01 | 정적 HTML 목업 3~4화면(U-8) | Frontend | QA(디자인) | P1-03 |
| FE-02 | 프론트 골격, pallet.css + Tailwind 빌드 확인(실패 시 CSS Modules) | Frontend | Architect | F-01 |
| FE-03 | 앱 셸·공통 컴포넌트(그리드·필터바·작업면·폼·상태 5종)·OpenAPI 타입 생성 | Frontend | QA | FE-02 |
| FE-04 | 로그인·권한 기반 메뉴 | Frontend | QA | F-04, FE-03 |

병렬: F-01 이후 F-02/F-07/F-09 병렬, FE-01은 P1-03 직후 독립. C-07(금액 계산)은 DB 없이 조기 착수 가능.

### PHASE 3 Core (수직 단위: API + UI + 테스트, Backend 24~29 단위)
| 순서 | 수직 단위 | Backend | Frontend | 선행 |
|---|---|---|---|---|
| 1 | 고객·담당자·중복 | C-01, C-02 | 고객 그리드·작업면·중복 후보 | F-05, F-07, FE-03 |
| 2 | Lead·전환 | C-03 | Lead 큐·전환 흐름 | 1 |
| 3 | 영업기회·파이프라인 | C-04 | 테이블 뷰·작업면(Kanban 보기) | 1, F-08 |
| 4 | 영업활동·Task | C-05 | 타임라인·Task 큐 | 3 |
| 5 | 카탈로그 | C-06 | 카탈로그 그리드 | F-08 |
| 6 | 견적·개정·승인·수락 | C-07~C-10 | 견적 편집 표·전이·수락 모달 | 3, 5 |
| 7 | ERP 수주 요청·Mock·매핑 정정 | C-11, C-12 | 연동 요청 상세·매핑 정정 | 6 |
| 8 | 대시보드 | C-13 | 대시보드 카드 | 3, 6 |
| — | 관리(사용자·역할·단계 표시명) | C-14 | 관리 화면 | F-05 |

각 단위: QA가 해당 시나리오(S01~S17, Q01~Q05) 실행 결과로 검수, Architect가 설계 적합성 검토.

### PHASE 4 Integration & QA (Backend 3~5 단위 + QA)
동시성·멱등·교차 불변식 통합 테스트, E2E(Playwright), 권한·보안, 디자인 스킬 준수(기본/확장 검수표), 성능(DE-2 부하), 회귀.

### PHASE 5 MVP 인수
요구사항 추적표, 알려진 제약, ERP 연동 준비 점검, 다음 단계 백로그.

---

## 6. 주요 위험

| 위험 | 영향 | 대응 |
|---|---|---|
| RLS·잠금·멱등 등 기술 사실 다수가 기억 기반 [미확인] | 설계 변경 | F-01·F-03에서 공식 문서·스파이크로 확인, 불합격 시 후퇴 조건(앱 필터 단독) |
| 한국 부가세 실무와 라인 반올림 정책 일치 미확인 | 금액 차이 | 오너 확인 또는 확장 시 문서 단위 반올림 옵션 |
| 작업량 증가(Backend 32~36 → 43~51 단위 + Frontend) | 일정 | P1 연기 후보: 고객 이벤트 단순화, 감사 조회 API, TEAM 범위 |
| 디자인 스킬에 없는 패턴(Kanban·드래그·되돌리기 제외) | 검수 기준 모호 | QA 확장 검수표 분리 완료 |
| 다수 Bot 병렬 작업의 파일 충돌 | 통합 비용 | 모듈 경계·수직 단위·통합 브랜치, PM이 Task 의존성 관리 |
