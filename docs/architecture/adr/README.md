# CHZ CRM — ADR 목록

형식: 상태 / 맥락 / 결정 / 대안 / 결과(트레이드오프). **v0.3 개정**: 004·005·007·008·010·012·014·015·016은 "v0.3 변경" 절 추가, 009·011·013은 본문 개정. 오너 결정 ID는 ../owner-decisions.md 기준. **버전 1.0 · 2026-11-30 · 오너 결정 반영** — 모든 ADR은 Accepted(오너 승인)다. ADR-004에 다크 모드(U-3) 절 추가. 기술 기능·버전 서술은 공식 문서로 재확인 전이므로 [미확인]으로 취급한다.

| ADR | 제목 | 상태 | 오너 결정 ID |
|---|---|---|---|
| [001](ADR-001-modular-monolith.md) | 모듈형 모놀리스 | Accepted | D-1 |
| [002](ADR-002-backend-stack.md) | 백엔드: Python + FastAPI + SQLAlchemy 2(동기) + Alembic | Accepted | D-2 |
| [003](ADR-003-database.md) | PostgreSQL 단일 DB | Accepted | D-4 |
| [004](ADR-004-frontend-stack.md) | 프론트: React + TS + Vite + TanStack | Accepted | D-3 |
| [005](ADR-005-tenancy.md) | 테넌트: 공유 스키마 + company_id + RLS | Accepted | D-5 |
| [006](ADR-006-custom-fields.md) | 사용자 정의 필드: JSONB + 정의 테이블 (P2) | Accepted | — |
| [007](ADR-007-configurable-stages.md) | 설정 가능한 단계: 고정 키·범주 + 표시명 설정 | Accepted | — |
| [008](ADR-008-money-precision.md) | 금액·수량 정밀도와 반올림 | Accepted | D-9, D-9a |
| [009](ADR-009-optimistic-locking.md) | 낙관적 잠금 (version + ETag/If-Match) | Accepted | — |
| [010](ADR-010-audit-log.md) | 앱 계층 Audit Log | Accepted | — |
| [011](ADR-011-integration-outbox.md) | 연동: 수주 요청 큐 + Outbox + 단일 Worker + Mock | Accepted | B-3 |
| [012](ADR-012-authentication.md) | 인증: 서버 세션 쿠키 → 향후 OIDC | Accepted | D-6 |
| [013](ADR-013-rbac-data-scope.md) | RBAC × 데이터 범위 × 접근 수준 | Accepted | D-11, B-4 |
| [014](ADR-014-identifiers.md) | 식별자: UUIDv7 + 업무 번호 | Accepted | B-5 |
| [015](ADR-015-catalog-ownership.md) | 카탈로그 소유권과 ERP 품목 매핑 | Accepted | D-8 |
| [016](ADR-016-sales-order-ownership.md) | 판매주문은 ERP 소유 | Accepted | D-7 |
