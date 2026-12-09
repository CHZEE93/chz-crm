# CHZ CRM — Architecture Document

- **버전 1.0 · 2026-11-30 · 오너 결정 반영** (작성: Architect, 초안 2026-11-29)
- v1.0.14 · 2026-12-09 · 문서 묶음 p3-batch-2 — §6.3(활동 조회 근거에 조회자가 보는 영업기회의 원본 Lead 활동 추가, 목록·상세·`relatedCounts`가 같은 스코프 함수). 근거: V4-BE 설계 이탈 수용(계약 de45e33).
- v1.0.8 · 2026-12-02 · PHASE 2 검수 판단 일괄 반영(DOC-P2) — §4.3(`security_event` 기록 = iam 선언·audit 구현 훅, audit는 조회만), §6.1(로그인 실패 제한·CSRF·요청마다 활성 재확인), §6.2(`role_permission.access_level`), §7(live-contract CI 필수, 운영 문서 경로 비활성). 근거: F-04, F-05, F-06.
- v1.0.5 · 2026-11-30 · F-09 검수 판단 반영 — §4.2(레이어 규칙: application → infrastructure 허용, api → infrastructure 금지, domain의 FastAPI·Starlette 금지), §4.3(의존 허용 = 상류 전체, audit → iam 허용, Integration은 동기 훅 구독, 훅 등록 지점 `composition.py`), §7(CI 프론트엔드 단계, 이미지 접두사). 근거: F-09 (05398a6).
- v1.0.4 · 2026-11-30 · 권한 목록 확정(FE-03a 검수)
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — §4.3 import-linter 문서 확인, §7 Compose `migrate`·`test` 서비스와 고정 버전, §8.4 변경 이력, §11 미확인 정리. 근거: tech-facts-verification.md (8362723), F-01 구현 be72aac.
- 상태: **확정** — 오너가 D-1~D-12·업무 정책·UI 결정을 승인(owner-decisions.md). v0.3까지: Backend 2차 검토(V-01~V-26, P-1~P-10), DE 인수 기준·v0.2 검토 의견·Frontend 화면 규칙 7건, Frontend 구현성 검토, PM 조정안 반영. v1.0: Backend 3차(RLS 기준·T-1~T-5), DE 동의 2건, Frontend `calculate` 조건, 다크 모드 MVP 포함, Backend 미정 수치 권장 기본값.
- 표기: 아래 본문의 [제안]은 v1.0에서 오너 승인된 설계로 읽는다. [미확인]은 여전히 확인 전 기술 사실이다.
- 기준 문서: [`master-prompt.md`](../project/master-prompt.md) (PM 보관 원문, 2026-11-29).
- v0.3에서 읽은 문서: [`backend-risk-review.md`](../backend/backend-risk-review.md) 2차 §3·§4·§6·§7 (§1·§2·§5 작업 단위 재추정은 읽지 않음) · [`functional-requirements.md`](../requirements/functional-requirements.md) 의 QA 인수 기준 보완·v0.2 검토 의견 (PM 메시지로 요지를 받은 "Frontend 화면 규칙과 인수 기준" 절은 **본문을 읽지 않고 PM 요약으로 반영**) · [`architect-review-v0.2.md`](../ux/architect-review-v0.2.md) (§1~§4, §6 전문, §5는 표 첫 행만). DE product-vision·backlog-draft, QA test-plan·test-scenarios·rtm-template은 계속 읽지 않음.
- 관련 문서: [owner-decisions.md](owner-decisions.md) · [data-model.md](data-model.md) · [transaction-and-consistency-rules.md](transaction-and-consistency-rules.md) · [integration-contract.md](integration-contract.md) · [api-conventions.md](api-conventions.md) · [phase2-foundation-tasks.md](phase2-foundation-tasks.md) (v1.0 신규) · [adr/](adr/)

## 0. 표기 규칙

| 표기 | 의미 |
|---|---|
| **[사실]** | 문서·원문에서 확인한 내용 (출처 명시) |
| **[제안]** | Architect의 설계 제안. 승인 전까지 확정 아님 |
| **[가정]** | DE·오너 확인 전 임시로 둔 전제 |
| **[미확인]** | 기억에 근거하거나 이번 작업에서 출처를 직접 열어보지 않은 기술 정보 |

이번 작업에서 **외부 웹 문서는 열람하지 않았다.** 프레임워크 기능·버전에 대한 서술은 모두 [미확인]이며, PHASE 2 착수 시 공식 문서로 재확인해야 한다(§11).

## 1. 목표와 품질 속성

[사실] 최종 비전은 CRM → ERP → MES/POP → WMS를 **독립 시스템**으로 만들고 연동하는 것이며, 업종 비종속·설정 기반·데이터 추적성·확장성이 원칙이다 (master-prompt §1, §2).

이 원칙을 아키텍처 품질 속성으로 옮기면 우선순위는 다음과 같다 **[제안]**.

1. **정합성·추적성** — 금액·상태·이력이 틀리지 않고, 누가 언제 무엇을 바꿨는지 남는다.
2. **경계의 명확성** — 이후 ERP가 붙을 때 CRM 핵심을 다시 쓰지 않는다. 모듈 경계와 연동 계약이 이를 보장한다.
3. **유지보수성·학습 용이성** — 오너가 제조업 업무와 시스템 구조를 학습하는 용도도 있으므로, 구조가 읽히는 것이 중요하다.
4. **설정 가능성** — 가변 부분(필드, 단계, 코드)만 설정화한다. 핵심 로직은 코드에 명시한다.
5. 성능·확장성 — MVP 규모(단일 기업, 수십 명 사용자, 수만 건 레코드 수준 [가정])에서는 단일 PostgreSQL과 단일 앱 프로세스로 충분하다. 수평 확장은 무상태 API로 열어 두기만 한다.

**비목표 (MVP)**: 마이크로서비스, 메시지 브로커(Kafka 등), 완전한 No-Code 엔진, 외부 메일·캘린더 연동, 다중 통화 환산, 필드 단위 보안.

## 2. 시스템 컨텍스트

```mermaid
flowchart LR
  user([영업 담당자 / 관리자]) -->|HTTPS, 브라우저| spa[CHZ CRM Web SPA]
  spa -->|REST /api/v1, 세션 쿠키| api[CHZ CRM API<br/>모듈형 모놀리스]
  api --> db[(PostgreSQL<br/>crm DB)]
  worker[CRM Worker 1개<br/>수주 요청·outbox 전달·재시도·정리] --> db
  worker -->|ErpPort| mock[Mock ERP Adapter<br/>MVP]
  worker -.->|향후 동일 Port| erp[CHZ ERP<br/>별도 시스템·별도 DB]
  erp -.->|향후 이벤트/콜백| api
```

- CRM은 **자기 DB만** 소유한다. ERP DB를 읽거나 쓰지 않는다 ([사실] master-prompt §6 금지 사항).
- ERP와의 경계는 `Integration` 모듈의 **Port(ErpPort)** 하나로 모인다. MVP에서는 Mock Adapter가 이 Port를 구현한다.
- Worker는 같은 코드베이스의 **별도 프로세스**다(같은 이미지, 다른 진입점). 별도 서비스가 아니다.

## 3. 아키텍처 스타일: 모듈형 모놀리스 ([ADR-001](adr/ADR-001-modular-monolith.md))

**[제안]** 하나의 배포 단위(API + Worker 프로세스), 하나의 DB, 그 안에서 **도메인 모듈별로 코드·테이블 소유권을 분리**한다.

선정 이유 요약: MVP 규모에서 마이크로서비스의 분산 트랜잭션·배포·관측 비용은 이득보다 크다. 반면 CRM/ERP/MES/WMS는 **시스템 단위로는 분리**되어야 하므로(§2 원칙), "시스템 간에는 독립 배포, 시스템 내부는 모듈형 모놀리스"가 두 요구를 모두 만족한다. CRM 내부 모듈 하나를 나중에 떼어낼 필요가 생겨도, 모듈 경계 규칙(§4.3)을 지켰다면 비용이 제한된다.

## 4. 모듈 구조

### 4.1 모듈 목록과 책임

| 모듈 | 책임 (소유 데이터) | 주요 엔터티 | 기능 매핑 |
|---|---|---|---|
| **IAM / Admin** | 기업(테넌트), 사용자, 팀, 역할·권한, 기업 설정, 공통 코드, 사용자 정의 필드 정의, 채번 | Company, User, Team, Role, Permission, CodeSet/CodeValue, CustomFieldDefinition, NumberSequence, Currency, TaxRate, UnitOfMeasure | G |
| **Customer** | 고객사·담당자, 분류·속성, 주소, 중복 검사 | Account, Contact, AccountAddress | A |
| **Sales** | Lead, 전환, 파이프라인·단계, 영업기회, 단계 이력, 성공/실패 | Lead, Pipeline, PipelineStage, Opportunity, OpportunityStageHistory, OpportunityContact | B |
| **Activity** | 영업활동(전화·이메일·방문·미팅·메모), Task, 지연 상태 | Activity, Task | C |
| **Catalog** | 영업용 품목·서비스, 판매 단위, 기준 가격, 활성/선택 가능 | Product | E |
| **Quotation** | 견적, 개정 버전, 품목 라인, 금액·세금 계산, 승인·고객 수락 | Quotation, QuotationRevision, QuotationLine, QuotationStatusHistory | D |
| **Integration** | Outbox/Inbox, 외부 연동 요청 추적, 외부 ID 매핑, ERP Port·Adapter | OutboxEvent, IntegrationRequest, IntegrationAttempt, ExternalRef, InboxMessage(향후) | §6 |
| **Audit** | 변경 이력(append-only), 보안 이벤트 기록 | AuditLog, SecurityEvent | G |
| **Reporting** (읽기 전용) | 대시보드 집계 쿼리. 테이블을 소유하지 않음 | — (뷰/쿼리) | F |

`Reporting`은 요청 목록에 없던 모듈이다. 집계 쿼리가 여러 모듈 테이블을 가로질러 읽어야 하므로, 이를 각 모듈에 흩뿌리지 않고 **읽기 전용 모듈 하나**에 모은다. 쓰기 권한은 없다 (→ 쟁점 §9-8).

공유 커널 `shared/` (모듈 아님): Money/Decimal 유틸, ID 생성, 테넌트·사용자 컨텍스트, 오류 타입, 도메인 이벤트 기반 클래스, 페이지네이션, 감사 훅. 비즈니스 규칙은 넣지 않는다.

### 4.2 레이어 구조 (모듈 내부)

```
modules/<module>/
  api/            # FastAPI router, 요청·응답 스키마(Pydantic). HTTP 관심사만.
  application/    # 유스케이스(서비스). 트랜잭션 경계, 권한 검사, 이벤트 발행.
  domain/         # 엔터티 규칙, 상태 전이, 계산(순수 Python, 프레임워크 의존 최소)
  infrastructure/ # SQLAlchemy 모델·리포지토리, 외부 어댑터
  public.py       # 다른 모듈에 공개하는 유일한 진입점 (facade + DTO + 이벤트 타입)
```

**[제안]** 의존 방향: `api → application → domain`, `infrastructure → domain`(리포지토리 구현). `domain`은 FastAPI·HTTP를 모른다. 단, 과도한 추상화를 피하기 위해 **SQLAlchemy 모델과 도메인 엔터티를 분리하지 않는다**(ORM 모델이 곧 엔터티, 계산·전이 규칙은 `domain/`의 순수 함수/메서드). 순수 DDD의 이중 모델은 MVP 규모에서 비용 대비 이득이 작다.

**레이어 규칙 (v1.0.5, F-09 (05398a6) 검수 판단)** — `backend/.importlinter`의 `layers`·`api-not-infrastructure`·`domain-no-http` 계약으로 강제한다.
- `application → infrastructure` **허용**: ORM 모델이 곧 엔터티이므로 application이 모델·리포지토리를 직접 쓴다. 리포지토리 포트(인터페이스) 추상화는 두지 않는다. 레이어 순서는 `api → application → infrastructure → domain`(위가 아래를 import, 아래는 위를 import하지 않음).
- `api → infrastructure` **금지**: api는 같은 모듈의 `application`과 다른 모듈의 `public`만 쓴다(HTTP 계층이 ORM·리포지토리를 직접 쓰지 않는다).
- `domain`은 FastAPI·Starlette를 import하지 않는다(자동 검사). `domain`은 DB 세션을 직접 쓰지 않는다 — 세션은 application이 다룬다(리뷰 체크, `docs/backend/review-checklist.md`).
- `public.py`는 레이어 밖(모듈의 facade)이라 레이어 계약의 대상이 아니다.

트랜잭션: 하나의 HTTP 요청 = 하나의 DB 트랜잭션(Unit of Work). 상태 변경, Audit Log, Outbox 이벤트가 **같은 트랜잭션**에 기록된다. 이것이 Outbox 패턴의 전제다. 예외 두 가지(거부하되 만료 기록은 커밋, 보안 이벤트는 독립 트랜잭션)와 잠금 순서·멱등·업무 시각 주입은 [transaction-and-consistency-rules.md](transaction-and-consistency-rules.md)에 정한다.

### 4.3 모듈 간 의존 규칙

```mermaid
flowchart TD
  IAM[IAM/Admin]
  Customer --> IAM
  Catalog --> IAM
  Sales --> Customer
  Sales --> IAM
  Activity --> Customer
  Activity --> Sales
  Quotation --> Sales
  Quotation --> Customer
  Quotation --> Catalog
  Reporting -.읽기.-> Customer & Sales & Activity & Quotation
  Integration -.동기 훅 구독(같은 트랜잭션).-> Customer & Quotation & Catalog
  Audit --> IAM
  all((모든 쓰기 모듈)) -.shared 감사 헬퍼.-> AuditLog[(audit_log)]
```

- **Integration의 구독** (v1.0.5, F-09 (05398a6)): Integration은 비동기 이벤트 버스로 구독하지 않는다. Customer·Quotation이 `public.py`에 선언한 **동기 훅을 Integration이 구현**해, 업무 변경과 **같은 트랜잭션**에서 `integration_request`·`outbox_event`를 기록한다(rules §4 표의 `QuotationAcceptedHandler`·`CustomerChangedHandler`). 상류(Quotation·Customer)는 Integration을 import하지 않는다.
- **Audit** (v1.0.5, F-09 (05398a6)): 감사 기록 **쓰기**는 모든 모듈이 `shared`의 감사 헬퍼로 하고 audit 모듈을 import하지 않는다. audit 모듈 자신은 조회 API의 권한 확인을 위해 **`iam.public` import를 허용**한다(audit는 IAM의 하류). 그 밖의 모듈 import는 금지.
  - (v1.0.8, F-06) **`security_event` 기록**: iam은 audit를 import할 수 없으므로 **iam이 `public.py`에 훅(`SECURITY_EVENT_RECORDER`)을 선언하고 audit가 구현**해 `composition.py`에서 등록한다(또는 shared 헬퍼). audit 모듈이 다른 모듈에 내놓는 것은 **조회뿐**이다. 기록 실패 처리는 rules §5.

규칙 **[제안]**:

1. 다른 모듈의 `infrastructure`·`domain`을 import하지 않는다. **`<module>.public`만** import한다.
2. 의존은 위 그래프 방향(하류 → 상류)으로만. **순환 금지**. (v1.0.5, F-09 (05398a6)) 허용 범위는 그래프의 **직접 화살표뿐 아니라 그 상류 전체**(추이 폐포)다 — 예: Activity·Quotation → IAM은 직접 화살표가 없어도 상류의 상류이므로 허용. 이때도 항상 `<module>.public`만 import하고, 순환은 import-linter `acyclic_siblings` 계약으로 막는다. 상류가 하류의 정보를 비동기로 알면 되면 이벤트를 구독하거나 Reporting에서 조회한다. **같은 트랜잭션 안에서 하류를 확인·거부·기록해야 하면 동기 훅**을 쓴다: 상류가 `public.py`에 훅 인터페이스를 선언하고, 하류가 구현을 앱 시작 시 등록한다(예: 고객 보관 가드, 기회 Lost 훅, 기회 담당 변경 훅, 견적 수락 훅). 목록은 transaction-and-consistency-rules §4 (V-03). **훅 구현의 등록 지점은 composition root `chz_crm/composition.py` 하나**이고, 다른 곳(모듈 내부·`main` 등)에서 등록하지 않는다(v1.0.5).
3. **DB FK는 같은 방향으로만 허용**한다 (예: `opportunity.account_id → account.id` 허용). 상류가 하류 행을 가리키는 컬럼(예: `opportunity.won_quotation_revision_id`)은 **FK 없는 ID 참조**로 두고, 그 값을 쓰는 단일 트랜잭션이 무결성을 보장한다.
4. 모든 쓰기 모듈은 연동이 필요한 사실을 **도메인 이벤트**로 발행한다. Integration 모듈이 이를 Outbox로 옮긴다. 쓰기 모듈은 ERP를 모른다. (v1.0.5) "발행"은 상류 `public.py`가 선언한 동기 훅 호출이고, Integration의 훅 구현이 같은 트랜잭션에서 `integration_request`·`outbox_event`를 기록한다(규칙 2, rules §4).
5. 강제 수단: `import-linter`(Python 패키지 의존 계약 검사 도구)를 CI에 넣는다. F-01에서 문서로 확인됨 [사실]: 계약 종류 Forbidden·Layers·Independence·Protected 등으로 "`public`만 import"(Forbidden/Protected), 의존 방향(Layers/Forbidden), 순환 금지(Independence·Layers)를 표현할 수 있다(근거: tech-facts-verification.md §3.15 (8362723)). (v1.0.5) F-09 (05398a6)에서 실행 확인 [사실]: 계약 파일 `backend/.importlinter` — 모듈별 `protected`(규칙 1), 모듈별 `forbidden`(규칙 2, 상류 전체 허용), `acyclic_siblings`(순환), `layers`·`api-not-infrastructure`·`domain-no-http`(§4.2). 그래프를 바꾸려면 이 절을 먼저 고친다(Architect 검토).

## 5. 횡단 관심사 요약

| 관심사 | 결정 방향 | 상세 |
|---|---|---|
| 테넌트 격리 | 공유 스키마 + 모든 업무 테이블 `company_id` + 앱 계층 강제 필터 + PostgreSQL RLS 이중 방어 | [ADR-005](adr/ADR-005-tenancy.md), data-model §2 |
| 식별자 | UUIDv7 PK + 기업별 업무 번호(예: `Q-2026-000123`) | [ADR-014](adr/ADR-014-identifiers.md) |
| 사용자 정의 필드 | 엔터티별 `custom_fields JSONB` + 정의 테이블(검증) | [ADR-006](adr/ADR-006-custom-fields.md) |
| 설정 가능한 단계·상태 | 단계는 설정, 단계의 **의미 범주(OPEN/WON/LOST)** 와 상태 머신은 코드 고정 | [ADR-007](adr/ADR-007-configurable-stages.md) |
| 금액·수량 | `NUMERIC` + Python `Decimal`, JSON은 문자열, 서버가 계산 권위 | [ADR-008](adr/ADR-008-money-precision.md) |
| 동시 수정 | `version` 컬럼 낙관적 잠금 + ETag/If-Match | [ADR-009](adr/ADR-009-optimistic-locking.md) |
| 감사 | 앱 계층 append-only Audit Log, 같은 트랜잭션 | [ADR-010](adr/ADR-010-audit-log.md) |
| ERP 연동 | Transactional Outbox + DB 폴링 Worker + Mock Adapter | [ADR-011](adr/ADR-011-integration-outbox.md), integration-contract.md |
| 인증 | 서버 세션 쿠키(HttpOnly) + CSRF 토큰, 향후 OIDC | [ADR-012](adr/ADR-012-authentication.md) |
| 권한 | RBAC(권한 = 리소스.행위) × 데이터 범위(OWN/TEAM/COMPANY) | [ADR-013](adr/ADR-013-rbac-data-scope.md), §6 |
| 카탈로그 소유권 | MVP는 CRM 소유, ERP 도입 시 ERP 품목 마스터로 이관 + ID 매핑 | [ADR-015](adr/ADR-015-catalog-ownership.md) |
| 수주 소유권 | 공식 Sales Order는 ERP 소유, CRM은 요청만 발행 | [ADR-016](adr/ADR-016-sales-order-ownership.md) |
| 백그라운드 작업 | 브로커 없이 DB 기반 (`FOR UPDATE SKIP LOCKED`) | ADR-011 |
| 관측성 | 구조화 JSON 로그 + 요청별 `traceId`(응답 헤더·오류 본문에 포함), 헬스 체크. OpenTelemetry는 확장 | §7 |

## 6. 인증·RBAC·데이터 접근 범위 (설계 방향)

### 6.1 인증
- **[제안]** 이메일+비밀번호 로컬 인증, 비밀번호는 Argon2id 해시. 로그인 시 서버 세션 생성, `HttpOnly; Secure; SameSite=Lax` 쿠키. SPA와 API는 같은 출처(리버스 프록시)로 제공.
- 상태 변경 요청(POST/PUT/PATCH/DELETE)은 CSRF 토큰 헤더(`X-CSRF-Token`) 필수.
- 로그인 실패 횟수 제한, 로그인/로그아웃/권한 변경은 Audit(보안 이벤트)로 기록.
  - (v1.0.8, F-04) 실패 제한은 **정규화 입력 이메일 기준 `login_throttle`**(24시간 창 안 연속 20회 실패 → 1분 잠금, 없는 계정도 같은 응답), IP당 분당 제한은 프로세스 메모리. CSRF 토큰은 세션 토큰에서 단방향 유도, 로그인 요청은 CSRF 대신 `Origin`(없으면 `Referer`) 확인. 요청마다 사용자·membership 활성 재확인. 상세는 [ADR-012](adr/ADR-012-authentication.md) v1.0.8, api-conventions §9.
- JWT를 택하지 않는 이유: 같은 출처 SPA에서는 쿠키 세션이 단순하고 즉시 폐기(로그아웃·권한 회수)가 쉽다. ERP·MES와 SSO가 필요해지면 **OIDC(IdP 도입)** 로 옮기며, 앱 내부의 "현재 사용자 컨텍스트" 인터페이스는 그대로 둔다 → [ADR-012](adr/ADR-012-authentication.md), 오너 결정 D-6.

### 6.2 RBAC
- 권한 문자열: `<resource>.<action>` — 예: `account.read`, `account.update`, `opportunity.change_stage`, `quotation.approve`, `quotation.accept`, `admin.user.manage`.
- `role_permission(role_id, permission, scope)` — 같은 권한이라도 역할별로 범위가 다르다. (v1.0.8, F-05) 접근 수준 `access_level`(`FULL|SUMMARY`)을 함께 저장하고, scope CHECK는 `OWN`·`COMPANY`만(TEAM은 P1). 런타임 역할은 `role`·`role_permission`을 쓰지 않고 `membership_role`(역할 배정)만 쓴다([ADR-013](adr/ADR-013-rbac-data-scope.md) v1.0.8).
- 기본 역할(시드, MVP는 고정 세트 — 사용자 정의 역할 편집 UI는 P2) `[DE G1]`:

| 역할 | 핵심 권한 | 기본 범위 |
|---|---|---|
| `ADMIN` 운영 관리자 | 사용자·역할·설정·**상품 카탈로그 관리(`catalog.manage`)**·코드, 보관 고객 재활성화, 중복 후보 확인, 감사 요약 조회 | 설정·계정·고객 관리: COMPANY. **견적 본문·수락 증빙·영업 거래는 영업 역할을 따로 받았을 때만** (PM 조정 4, DE 인수 기준 G) |
| `SALES_MANAGER` 영업 관리자 | 기업 영업 데이터 조회, **견적 승인·반려**, 이관(Account·Contact·Lead·기회·Task 재배정), Lead·Lost 재개, 해당 견적 증빙 조회 | COMPANY |
| `SALES_REP` 영업 담당자 | 본인 소유 영업 레코드 생성·수정·전환, 견적 제출·발송·수락 기록, 본인 담당 열린 Task 기한 변경 | Lead/기회/견적/활동/Task: OWN. Account/Contact: 요약 조회·연결 COMPANY, 편집 OWN (D-11 A-1안) |
| `INTEGRATION_OPERATOR` 연동 운영 | 연동 요청 조회·재시도, 매핑 등록·정정 | 연동 요청·매핑: COMPANY. 증빙 전체·영업 메모 접근 불가 |

  전체 권한 목록과 역할별 범위는 [api-conventions §3.2](api-conventions.md#32-권한-목록과-기본-역할).

  한 사용자가 여러 역할을 가질 수 있다(예: 관리자 겸 연동 운영). 견적 자기 승인 금지는 역할이 아니라 규칙으로 강제 `[DE D2]`.

### 6.3 데이터 접근 범위

| scope | 의미 | 쿼리 조건 (company_id 필터는 항상 선행) |
|---|---|---|
| `OWN` | 본인 소유 | `owner_user_id = :me` |
| `TEAM` (**P1**, 오너 결정 B-4) | 내가 속한 팀 소유 + 본인 | `owner_team_id IN (:my_teams) OR owner_user_id = :me` |
| `COMPANY` | 기업 전체 | 추가 조건 없음 |

- 소유 개념을 갖는 엔터티: Account, Contact, Lead, Opportunity, Activity, Task, Quotation. 각자 `owner_user_id`(→ `company_membership` 복합 FK), `owner_team_id`(P1). 소유자 변경은 `transfer` 행위로만(영업 관리자, V-26).
- 스코프 함수는 행 조건과 함께 **접근 수준**(FULL / SUMMARY / NONE)을 돌려준다. 다른 담당자의 활성 고객·연락처는 SUMMARY(코드·표시명·활성, 담당자 이름·업무 이메일·업무 전화)로만 나간다. 보관 고객은 소유자·관리 권한자만 본다 `[DE A-1, 인수 기준 G]`.
- 하위 레코드 규칙: Quotation은 기회의 소유자를 **항상 따라간다**(동기 훅). Activity는 ① 자기 소유 ② **OWN 범위로 볼 수 있는 기회·Lead에 연결된 것**만 조회한다. 공유 조회(SUMMARY)로만 보이는 Account는 근거가 되지 않는다 — v0.2 규칙은 Account COMPANY 조회와 합쳐져 사실상 전사 공개가 되었기에 수정(V-06). 정책은 리소스별 단일 스코프 함수 한 곳에 둔다.
  - (v1.0.14, V4-BE) 활동 조회 근거 ③: **조회자가 OWN(영업 관리자는 COMPANY) 범위로 보는 영업기회의 `source_lead_id`에 연결된 활동**(원본 Lead 활동). 기회 타임라인이 원본 Lead 활동을 포함하므로 같은 근거로 본다. 공유 고객(SUMMARY)을 거쳐서는 여전히 노출되지 않는다. 기회가 이관되면 근거는 새 소유자를 따른다(이전 소유자는 ①·② 근거가 없으면 더 보지 못함). 활동 목록·단건 상세·각 단건의 `relatedCounts` 활동 건수는 모두 이 같은 스코프 함수를 쓴다(건수 = 같은 조회자가 관련 패널 표준 필터로 부른 목록 건수).
- 스코프 함수는 목록·상세·검색·집계·중복 후보·연동 상태 조회 **모두**가 거친다. 2개 기업 + 역할별 사용자 fixture로 교차 호출하는 공통 권한 테스트를 둔다 `[DE S10·S11]`.
- TEAM 범위와 팀 계층은 P1. 테이블·컬럼만 둔다. P1에서 "여러 팀 소속 사용자의 레코드에 어느 팀을 기록하는가(주 팀), 팀 이동 시 기존 레코드는 그대로"를 정한다.
- 적용 위치: application 서비스가 `AccessPolicy`로 범위 조건을 만들어 리포지토리 쿼리에 주입. 단건 조회·수정도 동일 조건으로 조회해 **권한 없는 레코드는 404**(존재 노출 방지). 권한(행위) 자체가 없으면 403.
- 관리 기능은 범위가 아니라 권한으로만 통제.

## 7. 배포·개발 환경 (MVP)

- Docker Compose: `web`(Vite 빌드 정적 파일 + 리버스 프록시), `api`, `worker`, `db`(PostgreSQL). Redis 등 추가 인프라 없음.
  - v1.0.2 추가(F-01 구현 be72aac, 설계 이탈 수용): **`migrate`** — `alembic upgrade head`를 한 번 실행하고 끝나는 일회성 서비스. `db` 헬스 뒤 실행하고, `api`·`worker`는 `migrate`가 성공적으로 끝난 뒤 시작한다(앱 프로세스가 마이그레이션을 하지 않음). **`test`** — `test` 프로필에서만 뜨는 테스트 실행 서비스(실제 PostgreSQL에 붙어 pytest 실행). 기본 `docker compose up`에는 포함되지 않는다.
- 고정 버전(F-01, 근거: tech-facts-verification.md §2 (8362723)): Python 3.14, PostgreSQL 18.7, FastAPI 0.165.0, SQLAlchemy 2.1.9, psycopg 3.3.9, Alembic 1.20.1, Pydantic 2.14.4, 패키지 관리 uv 0.13.10. 최신(Python 3.15, PostgreSQL 19) 대신 고른 근거는 [ADR-002](adr/ADR-002-backend-stack.md) "v1.0.2".
- 설정: 환경 변수(12-factor), 비밀은 `.env`(커밋 금지) — master-prompt §8.
- DB 마이그레이션: Alembic, 마이그레이션은 forward-only 원칙, 파괴적 변경은 오너 승인.
- CI(저장소 생성 후): lint(ruff, eslint), 타입(mypy/pyright, tsc), 테스트(pytest, vitest), import-linter, OpenAPI diff, Playwright(핵심 시나리오).
  - v1.0.5 (F-09 (05398a6)): 원격 CI가 없어 **`scripts/ci.sh` 한 명령이 CI 역할**을 한다 — 백엔드 9단계(ruff, ruff format 검사, mypy, import-linter, 업무 시각 검사, float 검사, OpenAPI 변경 검출, 마이그레이션 검사, pytest(실제 PostgreSQL)) + 프론트엔드 lint·typecheck·test·build. 한 단계라도 실패하면 실패.
  - v1.0.8 (F-05): **실제 백엔드 대조 테스트(live-contract)** — `api`+`db`를 띄워 프론트 대조 테스트를 실행하는 단계 — 가 `ci.sh`의 **필수 단계**이고 PHASE 3 수직 단위의 병합 조건이다(api-conventions §1).
- v1.0.8 (F-05): `/docs`·`/redoc`·`/openapi.json`은 **운영에서 비활성**(설정으로 개발·CI만). 계약 원천은 저장소 스냅샷 `backend/openapi/openapi.json`(api-conventions §1).
  - v1.0.5: 이미지는 **고정 태그**를 유지하고(`<접두사>-backend:test`, `<접두사>-frontend:check`), 스크립트는 프로젝트별 이미지 이름 접두사 `CRM_IMAGE_PREFIX`(기본: Compose 프로젝트 이름)를 써서 여러 체크아웃이 이미지를 덮어쓰지 않게 한다.
- 테스트 DB는 SQLite가 아니라 **실제 PostgreSQL**(컨테이너)로 — RLS, JSONB, NUMERIC 동작을 그대로 검증해야 한다.

## 8. 변경 이력 (v0.3 · v1.0)

### 8.1 Backend 2차 검토 (V-01~V-26) 처리

| ID | 처리 | 위치 |
|---|---|---|
| V-01 | 하위 테이블 전부 `company_id` 추가(v0.2의 누락), outbox 유일 제약에 `company_id` | rules §1, data-model §1.1 |
| V-02 | RLS 제외 테이블 목록, DB 역할 3종(owner/app/worker), Worker는 큐 점유 정책 + 건별 기업 컨텍스트, 스파이크 합격 기준 5개·후퇴 조건 | rules §1~§2 |
| V-03 | 전역 잠금 순서 + 규칙별 잠금표, 상류→하류 동기 훅, 역방향 참조는 FK 없음 | rules §3~§4, §4.3 |
| V-04 | "거부 결과 + 커밋"(만료 기록)과 독립 트랜잭션(보안 이벤트) 두 방식만, `security_event` 분리 | rules §5 |
| V-05 | 강한 ETag, `W/` 수용, 목록 항목 `version`, 라인 일괄 저장 시 개정 version +1 | api §7 |
| V-06 | 활동 조회 근거를 OWN 범위 기회·Lead로 한정 | §6.3, data-model §3.2 |
| V-07 | D-11에 노출 필드 포함, 접근 수준 FULL/SUMMARY 응답 | §6.3, api §5, owner-decisions |
| V-08 | 제한 후보는 행·건수 없음(`DUPLICATE_REQUIRES_ADMIN`), 세이브포인트 + 제약명→코드 매핑 | data-model §3.2, api §6.2 |
| V-09 | 견적 전이표 DE 기준 단일본(DRAFT·PENDING_APPROVAL 철회 추가), 자기 결정 금지는 승인·반려 모두 | data-model §3.3 |
| V-10 | `expires_at` 저장, 유효 상태 한 줄 비교, 첫 변경 명령에서 1회 기록, 업무 시각은 앱 주입 | data-model §3.3, rules §6 |
| V-11 | 실제 수락 시각 + 서버 기록 시각 2컬럼, 판정·집계는 기록 시각 | data-model §3.3 |
| V-12 | 증빙은 참조 문자열(MVP), 파일 업로드는 오너 결정 B-2 | owner-decisions |
| V-13 | 업무 멱등(입력 해시) + 전송 멱등(키) 2층, `idempotency_record`, 검사 순서 | rules §7, api §8 |
| V-14 | Decimal 정밀도 명시 설정 + 부정확 연산 오류, DE 한도 입력 검증 | data-model §1.2~1.3 |
| V-15 | Decimal 직렬화 고정 규칙, 해시 정규화, `QuotationTaxLine` 삭제 | data-model §1.4 |
| V-16 | 수주 요청 전달은 `integration_request` 하나, Outbox에서 제외, `event_id` 고정 | integration §2·§5 |
| V-17 | 상업 스냅샷(불변·해시) / 매핑(전달 시점 조회) 분리 | integration §3.2 |
| V-18 | 점유 만료 → RETRYABLE_FAILURE 회수, 재시도 3회 | integration §5.0 |
| V-19 | MVP Worker 단일 인스턴스 + 발생 순 처리, 주소 변경 시 Account version 증가 | integration §2, rules §9 |
| V-20 | `(stage_id, status)` 복합 FK, 사본 원본은 생성 후 변경 불가 | rules §10, data-model |
| V-21 | 견적만 결번 없음, 채번 순서 고정, `year=0` | rules §8 |
| V-22 | `user_session`, `idempotency_record`, `mock_erp_order`, 시스템 사용자, 기본 membership 추가 | data-model §3 |
| V-23 | 필터 파서 공통 모듈, `cf.*`는 P2 표기 | api §1·§2 |
| V-24 | forward-only 검증 방식 수용, 부분 유일 인덱스 연속 변경은 flush 분리 | rules §11 |
| V-25 | TEAM 범위 P1 (컬럼만 예약) | §6.3, owner-decisions B-4 |
| V-26 | `transfer` 행위, 소유자 → membership 복합 FK | §6.3, api §3 |

### 8.2 DE·Frontend·PM 입력 처리

- DE v0.2 검토: A-1(조회 COMPANY·편집 OWN, Contact 자체 소유권) 반영, A-3(수락 전용 Won) MVP 유지, A-4(Lost 시 유효 DRAFT만 자동 WITHDRAWN, 나머지는 명시 철회) 반영, A-5(1계보, 두 번째 생성 거부) 반영, A-7(효력 시각과 기록 시각 구분) 반영.
- DE 화면 규칙 7건: ① 기회 화면 수락 바로가기(`availableActions`) ② 철회 + Lost 한 명령(`withdrawQuotation`) ③ Lead NEW→QUALIFIED 차단 ④ 활성 진행 단계에서 작성·개정·승인 요청, 발송만 제안·협상 ⑤ 행 세율 읽기 전용 ⑥ 담당자는 본인 열린 Task 기한만, 재배정·이관은 영업 관리자 ⑦ 연동 요청 상세에서 매핑 등록·정정 + 같은 요청 재시도(P0), 전체 매핑 화면 P1.
- Frontend: `availableActions`, 목록 `version`·`effectiveStatus`, 강한 ETag, 집계 API = 목록 필터, 멱등 키 규칙(성공 응답만 키에 묶임), 자릿수 4자리 통일, 견적·기회 응답에 연동 요약, Task `isOverdue`·`dueBucket`, 라인 일괄 저장, `/auth/me` 통화 자릿수·시간대, `related[]` 형식, 추가 오류 코드, `requires_note`, Lost 재개 `targetStageId`, 보관 차단 응답에 거래 목록, Kanban은 단계별 목록 호출. Tailwind 결론은 ADR-004에 반영.
- PM 조정안 7건 전부 반영(owner-decisions §3). QA B-5(반올림 기준)는 DE D5·ADR-008로 통일되어 해소.


### 8.3 v1.0 변경 (2026-11-30)

| 입력 | 반영 | 위치 |
|---|---|---|
| 오너 결정 D-1~D-12, 업무 정책(D-9·D-9a·세율 10%·A-4·B-2~B-5·DE-1·DE-2), D-11 A-1안 | 결정됨 표기, ADR 전부 Accepted | owner-decisions.md, adr/ |
| 오너 결정 U-3 **다크 모드 MVP 포함** (권장안과 다름) | 테마 전환 경로 하나(`data-theme`), 모든 색 `var(--p-*)`, Tailwind `dark:` 금지, 확장 색 `--c-*` 두 벌, OS 설정 기본 + localStorage, 차트 색 변수 참조, 대비 검사 두 테마. 백엔드 영향 없음 | ADR-004 v1.0 절 |
| Backend 3차: RLS 기준 6~9, 기준 5 p95 2초, 후퇴 시점 | 반영 | rules §2 |
| Backend T-1~T-4 | 공유 잠금 행 갱신 금지, 보조 풀, 멱등 경합·거부+커밋 처리, Worker advisory lock | rules §3·§5·§7·§9, ADR-011 |
| Backend T-5 + DE 동의 | DRAFT→EXPIRED 없음, 유효일 지난 DRAFT는 수정, 제출 시 422 `VALID_UNTIL_PASSED` | dm §3.3, api §6.2 |
| DE 동의 | 수락 집계 = 서버 기록 시각 확정 | dm §3.3 |
| Frontend `calculate` 조건 | 항상 200, `errors[]`는 저장 422와 동일, 잘못된 행 있으면 합계 null | api §3 |
| 매핑 정정 권한 | 기본 역할 중 연동 운영자만 | api §3, ic §5.3 |
| Backend 미정 수치 | 오너 결정(세션 절대 12시간, 로그인 연속 20회 실패 시 1분 잠금, 페이지 상한 초과 400, 보존 = 최소 1년·자동 삭제 없음) — 오너 확인 대상 | owner-decisions §6 |
| PHASE 2 Task 검토 | 선행 조정 제안 5건(F-03·F-05·F-07·FE-02·FE-03), Task별 설계 인수 조건 | phase2-foundation-tasks.md |

### 8.4 v1.0.2 변경 (2026-11-30, F-01 기술 사실 확인 반영)

근거: tech-facts-verification.md (8362723), F-01 구현 be72aac 커밋 메시지의 설계 이탈 8건.

| 입력 | 반영 | 위치 |
|---|---|---|
| D-1 `current_setting` 미설정 동작(42704 / 재사용 커넥션 22P02) | 정책 식 형태 고정(감싸기 금지), 기준 9 문구, `SET LOCAL`은 트랜잭션 시작 뒤 | rules §2, tasks F-02·F-03 |
| D-2 B 행 UPDATE·DELETE는 0행 | 기준 6 문구 "오류 또는 영향 0행 + 대상 불변" | rules §2 |
| D-3 RFC 9110 If-Match 강한 비교 | `W/` 수용 유지, RFC 이탈로 명시 | ADR-009, api §7, tasks F-07 |
| D-4 CloudEvents 명칭 | "CloudEvents 1.0 참고 자체 형식" + 대응표 | ic §3.1 |
| UUIDv7 단조성은 프로세스 안에서만 | Outbox 처리 순서를 `aggregate_version`·`(occurred_at, id)`로 | rules §9, ic §2, ADR-014 |
| `lock_timeout` 뒤 트랜잭션 중단(25P02), flush 순서 문서 근거 없음, Decimal 기본 컨텍스트 | T-3 롤백 동반, flush 분리 유지, C-07 전용 컨텍스트 | rules §7·§11, dm §1.3 |
| 설계 이탈 8건(Compose `migrate`·`test`, 상태 코드 5개, 오류 필드 항상 포함, 422 임시 코드, `traceId` 32 hex·요청 헤더 무시, 리더 잠금 쿨다운, 고정 버전, 헬스 엔드포인트) | 수용 | §7, api §2·§6·§9, rules §9, ADR-002, tasks F-07 |

## 9. 쟁점

설계 쟁점은 모두 해소되었다. v0.3의 남은 쟁점 4건은 DE 동의(만료 DRAFT, 수락 집계 시각), Backend 3차 기준 보강(RLS 스파이크), Frontend 조건부 동의(`calculate`)로 닫혔다. D-11·D-12는 오너가 결정했다.

결정을 바꾸지 않는 확인 사항만 남는다(owner-decisions §5): RLS 도입 여부(F-03 결과), Tailwind 공존(FE-02 결과), 다크 토큰 대비 조정 범위(FE-01·FE-03 결과), (권장 기본값 4건은 오너 결정으로 종결).

## 10. 오너 결정

[owner-decisions.md](owner-decisions.md) — 전 항목 결정됨(2026-11-30). §6 운영 수치·라이트 색 글자 대비·PHASE 2 착수(F-03 판정 전 PHASE 3 금지)도 결정됨(오너 최종 결정 2026-11-30).

## 11. 미확인 사항 / 다음 단계

- 기술 사실은 F-01에서 확인됨(v1.0.2) — 결과 요약은 phase2-foundation-tasks.md §3, 원문은 tech-facts-verification.md (8362723). 남은 [미확인]: SQLAlchemy flush 순서 보장 문구(규칙으로 회피), 사용자 정의 GUC가 `''`로 남는 동작의 문서 근거(실행으로 확인), import-linter 실행(F-09), 런타임 역할 직접 접속 RLS 검증(F-03).
- [미확인] 한국 부가세 실무와 라인 반올림 정책의 일치(정책은 오너 확정), 보존 기간의 관할 요건, 다크 토큰의 실제 대비(스킬이 측정값 아님으로 표기).
- [미확인] Architect는 Web_Design_Pallet 스킬 파일을 직접 읽지 않았다 — 다크 테마 구조는 Frontend [`design-system-mapping.md`](../ux/design-system-mapping.md)의 기술에 근거한다.
- 읽지 않은 문서: Backend 리뷰 §10 본문(PM 요약으로 반영), DE "Frontend 화면 규칙과 인수 기준" 본문, DE product-vision·backlog-draft, QA test-plan·test-scenarios·rtm-template.
- 다음: PM이 산출물을 저장소 `docs/`로 이관(P1-05) → PHASE 2 착수 승인 → Architect는 F-01·F-02·F-03·F-06·F-07·F-09·FE-02 검수(코멘트 리뷰).
