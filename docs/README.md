# CHZ CRM 설계 문서

**버전 1.0 · 2026-11-30** · PHASE 0~1 설계 산출물(5개 Bot + PM)을 한 곳에 모은 문서 세트입니다.

## 오너 결정 출처

설계 문서끼리 다르게 적혀 있으면 아래 두 문서의 오너 결정이 우선합니다.

- [architecture/owner-decisions.md](architecture/owner-decisions.md): 오너 결정표
- [project/integrated-plan.md](project/integrated-plan.md) §4 오너 결정 사항

## 문서 지도

### project/: 프로젝트 (Project Manager)

| 파일 | 설명 |
|---|---|
| [master-prompt.md](project/master-prompt.md) | 오너 원문 마스터 프롬프트(2026-11-29) |
| [integrated-plan.md](project/integrated-plan.md) | PHASE 0~1 통합 개발 계획 v1: 범위, Bot 간 조정, 오너 결정(§4), WBS, 위험 |
| [phase2-execution-plan.md](project/phase2-execution-plan.md) | PHASE 2 Foundation 실행 계획: Task·순서·브랜치·병합 규칙·관문 |

### requirements/: 요구사항 (Domain Expert)

| 파일 | 설명 |
|---|---|
| [product-vision.md](requirements/product-vision.md) | 제품 비전 |
| [domain-research.md](requirements/domain-research.md) | 도메인 조사(Salesforce·Odoo·ERPNext·Twenty 비교) |
| [mvp-scope.md](requirements/mvp-scope.md) | MVP 범위 |
| [functional-requirements.md](requirements/functional-requirements.md) | 기능·비기능 요구사항 |
| [business-scenarios.md](requirements/business-scenarios.md) | 주요 업무 시나리오(S01~S17) |
| [backlog-draft.md](requirements/backlog-draft.md) | Epic·Story 백로그 초안 |

### architecture/: 아키텍처 (Architect)

| 파일 | 설명 |
|---|---|
| [architecture.md](architecture/architecture.md) | 아키텍처 문서(전체 구조와 문서 색인) |
| [owner-decisions.md](architecture/owner-decisions.md) | 오너 결정표 |
| [data-model.md](architecture/data-model.md) | 데이터 모델·ERD |
| [transaction-and-consistency-rules.md](architecture/transaction-and-consistency-rules.md) | 트랜잭션·정합성·격리 공통 규칙 |
| [integration-contract.md](architecture/integration-contract.md) | ERP 연동 계약 |
| [api-conventions.md](architecture/api-conventions.md) | API 규약 |
| [phase2-foundation-tasks.md](architecture/phase2-foundation-tasks.md) | PHASE 2 Foundation Task 선행·인수 조건 |
| [adr/](architecture/adr/README.md) | ADR-001~016 (목록: adr/README.md) |

### ux/: 화면·UX (Frontend)

| 파일 | 설명 |
|---|---|
| [design-system-mapping.md](ux/design-system-mapping.md) | 디자인 시스템(Web_Design_Pallet) → CRM 매핑 |
| [ui-sitemap.md](ux/ui-sitemap.md) | UI 사이트맵·정보 구조 |
| [screen-spec-draft.md](ux/screen-spec-draft.md) | 화면 명세(개정 2) |
| [user-flows.md](ux/user-flows.md) | 핵심 사용자 흐름 |
| [architect-review-v0.2.md](ux/architect-review-v0.2.md) | Architect 초안 v0.2 구현 가능성 검토 |

### qa/: 검증 (QA Engineer)

| 파일 | 설명 |
|---|---|
| [testability-review.md](qa/testability-review.md) | 검증 가능성 검토 |
| [test-scenarios.md](qa/test-scenarios.md) | 업무 인수 시나리오 |
| [test-plan.md](qa/test-plan.md) | MVP 검증 계획 |
| [rtm-template.md](qa/rtm-template.md) | 요구사항 추적표(RTM) |

### backend/: 구현 위험 (Backend)

| 파일 | 설명 |
|---|---|
| [backend-risk-review.md](backend/backend-risk-review.md) | Backend 구현 쟁점 검토(2차·3차, §10 오너 결정 반영 결과가 최종) |
| [backend-risk-review-round1.md](backend/backend-risk-review-round1.md) | 1차 사전 검토 전문(R1~R17 선택지·트레이드오프). 원래 파일명은 backend-risk-review-v1.md |

## 이관 메모

- 원본은 각 Bot 홈(`deliverables/chz-crm/`)과 PM 메모리에 있었고, 2026-11-30에 내용 변경 없이 옮겼습니다. 바뀐 것은 경로와 링크뿐입니다.
- 문서 안의 절대 경로와 다른 Bot 문서를 가리키는 참조는 `docs/` 기준 상대 링크로 바꿨습니다.
