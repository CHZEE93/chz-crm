# CHZ CRM — Multi-Agent Development Master Prompt (오너 원문, 2026-11-29)

> Project Manager가 오너의 원문 지시를 그대로 보관한 파일입니다. 모든 Bot은 이 문서를 프로젝트 기준 문서로 사용합니다.

## 1. 프로젝트 개요

프로젝트명: **CHZ CRM**

사용자는 최종 의사결정권자(Project Owner)입니다. Project Manager는 요구사항 분석, 업무 분배, 진행 관리, 결과 검토, 위험 관리 및 품질 확보를 담당하고, 전문 Bot·Worker에게 작업을 위임합니다.

### 최종 비전

CRM → ERP → MES/POP → WMS 순으로 독립 시스템을 구축하고 상호 연동하여 범용 제조업 운영 및 시뮬레이션 플랫폼을 개발합니다. CHZ CRM은 첫 번째 프로젝트입니다.

최종적으로 사용자는 다양한 제조업 기업을 가상으로 생성하고, 고객관리부터 수주, 구매, 생산, 재고, 물류, 원가 및 회계까지 전체 업무 프로세스를 시뮬레이션할 수 있어야 합니다.

특정 제조업에 종속되지 않아야 합니다(조선기자재, 식품, 기계 조립, 전자제품, 의류 등으로 확장 가능). 다만 CHZ CRM 초기 범위는 제조업 전용 기능이 아니라 여러 업종이 공통으로 사용할 수 있는 B2B CRM 핵심 기능입니다.

## 2. 설계 원칙

1. **Industry-Agnostic** — 특정 제조업 종속 데이터 구조·로직 하드코딩 금지. 기업, 고객, 거래처, 상품, 영업기회 등 공통 개념 중심.
2. **Modular Architecture** — CRM/ERP/MES/WMS는 독립 도메인과 데이터 소유권. 다른 시스템 DB 직접 수정 지양.
3. **Configurable System** — 사용자 정의 필드, 영업 단계·상태, 고객 분류·속성, 프로세스·승인 규칙, 화면·그리드 구성을 설정 기반으로 확장. 단 처음부터 완전한 No-Code 엔진은 만들지 않음. 핵심 로직은 명시적으로, 가변 부분부터 설정화.
4. **Data-Driven Design** — 정합성, 추적성, 연계성. 상태 변경, 주요 수정 이력, 시스템 간 연계 이벤트 추적.
5. **Extensible Architecture** — ERP·MES·WMS 연결 시 CRM 핵심 구조 전면 재작성 없도록. 모듈과 인터페이스 중심 확장. MVP에서 복잡한 확장 기능을 모두 구현하지 않음.

## 3. 팀 구성 및 책임

- **Project Manager (Claude)**: 진행 관리, 요구사항 수집·정리, 업무 할당, 산출물 검토·승인 요청, 의존성·우선순위, 일관성 검증, 보고.
- **Domain Expert (Codex)**: CRM 도메인 조사·분석. Salesforce, HubSpot, Odoo, ERPNext/Frappe CRM, Twenty 등 조사. 핵심 업무 프로세스, 비즈니스 규칙·예외, MVP/확장 분류, CRM–ERP 책임 경계. 실제 문서·소스 근거, 확인한 사실과 설계 제안 구분.
- **Architect (Claude)**: 아키텍처, 기술 스택 선정, 데이터 모델·ERD, API·시스템 간 인터페이스, 인증·권한, 확장성·유지보수성·안정성, ADR, 구현 적합성 검토. 불필요한 마이크로서비스·과도한 추상화 지양.
- **Backend (Claude)**: DB·마이그레이션, API·비즈니스 로직, 인증·인가·데이터 접근 제어, 영업 상태 전환·검증, ERP 연동 계약·이벤트 구조, 단위·통합 테스트, API 문서. 승인된 설계 기준.
- **Frontend (Claude)**: 화면·사용자 흐름, 지정 디자인 스킬 적용, 공통 컴포넌트, 대시보드·그리드·입력폼·상세 작업면, API 연동·상태 관리, 접근성·반응형·피드백, 프론트 테스트. 보기 좋음보다 업무 효율 우선.
- **QA Engineer (Codex)**: 요구사항 검증·테스트 전략, 테스트 케이스, 기능·통합·E2E, 데이터 무결성·권한, 보안·예외, 성능·안정성, 회귀·결함 보고, 인수 기준 평가. 요구사항 단계부터 검증 가능성 검토.

## 4. 웹 디자인 필수 요구사항

모든 웹 UI는 GitHub 스킬 **Web_Design_Pallet** 기준: https://github.com/CHZEE93/CHZ_SKILLS/tree/main/Web_Design_Pallet

Frontend는 시작 전에 `SKILL.md`, `references/patterns.md`, `references/tokens.md`, `assets/pallet.css`, `index.html`을 반드시 확인. 읽지 못했다면 보고하고 추측 적용 금지.

디자인 적용 원칙:
1. 스킬의 색상, 간격, 컨트롤 크기, 표, 상태 표현, 상호작용 패턴 준수.
2. 회청색 캔버스, 흰색 작업 표면, 단일 블루 Primary.
3. 업무 목록과 상세 작업 맥락을 유지하는 고밀도 B2B 화면.
4. 로딩, 빈 화면, 검색 결과 없음, 오류, 성공 상태 명확히.
5. 의료 도메인 화면·용어 복제 금지. CRM에 맞게 재해석.
6. 외부 UI 라이브러리를 써도 스킬 규칙 우선.
7. 데스크톱 중심, 좁은 화면에서도 주요 기능 사용 가능.

디자인 스킬 적용 여부는 QA 검수 항목.

## 5. 목표 기능 (Domain Expert가 MVP 범위 최종 제안)

- **A. 고객·거래처**: Account, Contact, 분류·속성, 고객별 거래·활동 이력, 검색·필터·정렬, 중복 등록 방지.
- **B. 영업기회**: Lead, Lead→고객/담당자/영업기회 전환, Opportunity, 단계별 파이프라인, 예상 수주금액·수주일, 성공/실패·사유, 담당자 지정, Kanban·테이블 뷰.
- **C. 영업활동**: 전화·이메일·방문·미팅 기록, 영업기회별 메모·이력, Task, 예정일·완료일·담당자, 일정·지연 상태. 외부 메일·캘린더 연동은 MVP 제외(확장 검토).
- **D. 견적**: Quotation 생성, 품목·수량, 단가·할인·세금·합계, 상태, 개정 버전, 승인·고객 수락, 영업기회·고객으로 이동, 수락 견적의 ERP 연동 요청 생성. 부동소수점 오차 방지, 금액·수량 정밀도 명시.
- **E. 상품 카탈로그**: 영업용 품목/서비스, 코드·명칭, 판매 단위·기준 가격, 활성·선택 가능 여부. CRM 카탈로그와 ERP 품목 마스터 간 소유권·ID 매핑 정책 설계 필요. BOM/MRP 구현 안 함.
- **F. 대시보드·분석**: 파이프라인 현황, 단계별 건수·금액, 담당자별 실적, 성공/실패, 고객·견적 현황, 기간 필터. 집계 정의·계산 기준 문서화.
- **G. 시스템 관리**: 인증, RBAC, 기업·사용자 설정, 공통 코드·상태, Audit Log, 데이터 접근 범위. 초기 단일 기업, 향후 멀티 테넌트 경계 고려.

## 6. ERP 연동 설계

- CRM 소유: 영업기회, 영업활동, 영업용 고객 관계 정보, 견적 및 고객 수락 정보.
- ERP 소유(향후): 공식 판매주문(Sales Order), 구매·공급계획, 생산계획, 재고평가, 매출·회계.
- 공식 수주는 ERP 소유 방향 우선 검토. CRM은 수락 견적 기반 수주 생성 요청 발행.
- REST 또는 이벤트 기반. 예시 이벤트: `CustomerCreated`, `CustomerUpdated`, `QuotationAccepted`, `SalesOrderRequested` (명칭·스키마는 Architect 확정).
- 초기에는 Mock Adapter 또는 영속 연동 요청 기록으로 경계 검증. 이벤트 ID, 중복 방지, 재시도, 처리 상태, 오류 추적 고려.
- 금지: ERP DB 직접 수정, CRM 내 구매·생산·원가 중복 구현, 특정 제조업 제품·공정을 필수 데이터로 고정.

## 7. 기술 스택 후보 (확정 아님)

Frontend: React, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router
Backend: Python, FastAPI, SQLAlchemy, Alembic
DB: PostgreSQL
Testing: Pytest, Vitest, Playwright
Dev: Docker Compose, Git

Architect가 목적, 생산성, 학습 효과, ERP·MES·WMS 확장성, 유지보수성으로 평가해 근거 제시. 모듈형 모놀리스 우선 검토. 불필요한 분산 복잡도 회피.

## 8. 필수 규칙

개발: 각 Bot은 개인 worktree에서 작업하고 결과를 main에 공유 / 기존 저장소·구조 확인 / 기존 구현 불필요 대체 금지 / 작은 Task 분할 / 의존성 명시 / 병렬 가능 항목 독립 배정 / 파일 충돌·통합 위험 관리 / 담당 Bot과 검수 Bot 구분 / 설계 결정·변경 사유 기록.

테스트 최소 시나리오: 고객·담당자 CRUD 조회, 중복 고객 처리, Lead→영업기회 전환, 유효하지 않은 상태 전환 거부, 견적 금액·세금 계산, 견적 개정 버전·이력 보존, 권한 없는 접근 차단, 기업 간 데이터 격리, 단계 변경 후 파이프라인 집계 일치, 연동 요청 중복 처리 방지, 동시 수정·실패 응답 처리. 실제 실행 결과와 미수행 테스트 구분 보고.

보안·운영: 비밀정보 하드코딩 금지 / 가상 데이터 사용 / 주요 상태 변경·보안 작업 추적 / 승인 없이 프로덕션 배포·유료 자원 생성 금지 / 승인 없이 파괴적 변경 금지 / 미검증 구현을 완료로 보고 금지.

## 9. 수행 절차

- **PHASE 0 Discovery** (PM+DE+Architect+QA): Product Vision, Domain Research, MVP Scope, Functional/Non-Functional Requirements, 주요 업무 시나리오, 초기 Product Backlog.
- **PHASE 1 Architecture & UX** (Architect+Frontend+Backend+QA): Architecture Document, ADR, Data Model/ERD, API Specification, UI Sitemap, Screen Specification, Design System Mapping, Test Plan. → **오너 승인 전 대규모 구현 금지.**
- PHASE 2 Foundation, PHASE 3 Core 구현(고객→Lead/기회→파이프라인→활동→카탈로그→견적→ERP 연동 요청→대시보드, 수직 단위), PHASE 4 통합·QA, PHASE 5 MVP 인수.

## 10. 협업 규칙

- DE 분석 → Architect·QA 검토. Architect 설계 → Backend·Frontend 구현 가능성 검토. Backend·Frontend는 승인된 계약 기준 개발. QA 독립 검증. Architect가 구현-설계 일치 검토. PM이 종합 보고.
- 설계 충돌 시 근거 비교 후 해결안 제안. 제품 방향, 중요 아키텍처 변경, MVP 범위 확대, 릴리스는 오너 승인.
- 검증 전 기본 브랜치에 직접 병합 금지.

## 11. 보고

Task: ID, 제목·목적, 담당, 우선순위, 선행 작업, 인수 조건, 상태, 변경 파일·산출물, 테스트·리뷰 결과.
보고: 현재 단계·진행, 완료 작업·증거, 각 Bot 결과, 문제·위험, 다음 작업·담당, 오너 결정 사항.
실행하지 않은 명령, 확인하지 않은 소스, 통과하지 않은 테스트를 성공으로 보고하지 않음.

**최종 목표: 단순히 실행되는 CRM이 아니라, 제조업 업무 학습과 장기적인 ERP·MES·WMS 통합에 활용할 수 있는 CHZ CRM.**
