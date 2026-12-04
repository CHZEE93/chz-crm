# CHZ CRM — PHASE 3 Core CRM 실행 계획

- 작성: Project Manager · 2026-12-05 · 상태: **오너 승인 대기**
- 근거: docs/project/integrated-plan.md §5(PHASE 3 순서), docs/backend/backend-risk-review.md §10.2(C-01~C-14 추정), docs/ux/design-system-mapping.md §12(FE 단위), docs/qa/test-plan.md, docs/qa/reports/QA-P2-FE.md(이관 5건)
- 운영 규칙: AGENTS.md(yaml 지시, 설계 이탈 시에만 Architect 검수, 병합은 PM, main은 오너 승인)

## 목표
MVP 업무 기능을 수직 단위(API + 화면 + 테스트)로 완성해 실제 영업 흐름(고객 → Lead → 기회 → 활동 → 견적 → 수락 → ERP 수주 요청 → 대시보드)을 처음부터 끝까지 쓸 수 있게 한다.

## 범위 밖
P1·확장(사용자 정의 필드, Kanban 드래그 외 고급 기능, TEAM 범위, 다중 견적 계보, 파일 증빙, 외부 메일·캘린더), 실제 ERP 연동(Mock만), 운영 배포.

## 단계와 작업

| 단계 | ID | 작업 | 담당(모델/effort) | 선행 |
|---|---|---|---|---|
| 0 준비 | P3-0a | 문서 묶음: 상세 패널 API 6건(api·data-model), ADR-004 예외 9건 | Architect | — |
| 0 준비 | P3-0b | 잠금/IP 오류 코드 분리, 역할별 시드 사용자 3종, 관리자 비밀번호 재설정 명령 | Backend (sonnet/medium) | — |
| 1 | V1 고객 | Account·Contact·주소, 보관/재활성, 중복 확인, primary_contact, 목록·상세·폼 | BE C-01·C-02(opus/high) + FE 2단위(sonnet/medium) | P3-0a |
| 2 | V2 Lead | Lead 상태 머신, 전환(멱등·전체 롤백) | BE C-03(opus/high) + FE 2 | V1 |
| 3 | V3 영업기회 | 단계 전이·이력, Lost·재개, 이관, 테이블·Kanban | BE C-04(opus/high) + FE 2 | V1, F-08 |
| 4 | V4 활동·Task | 활동 타임라인, Task·지연 | BE C-05(sonnet/medium) + FE 2 | V3 |
| 5 | V5 카탈로그 | 상품·단위·가격 | BE C-06(sonnet/low) + FE 1 | — (V1과 병행 가능) |
| 6 | V6 견적 | 금액 계산 모듈, 계보·개정·라인, 전이(제출~만료), 수락 트랜잭션 | BE C-07~C-10(opus/high) + FE 4 | V3, V5 |
| 7 | V7 ERP 요청 | 수주 요청 큐·Worker·Mock·재개·매핑 정정, 고객 이벤트 | BE C-11·C-12(opus/high) + FE 1 | V6 |
| 8 | V8 대시보드 | 집계(파이프라인·실적·견적 현황) | BE C-13(sonnet/medium) + FE 1 | V3, V6 |
| 병행 | V9 관리 | 사용자·역할 배정, 단계 표시명·순서 | BE C-14(sonnet/medium) + FE 2 | V1 |

추정: Backend 24~29단위, Frontend 17단위(±20%). 단위 = PR 1개.

## 병렬화
- 동시에 최대 3개 수직 단위. 1차: V1 + V5 + V9, 2차: V2 + V3, 3차: V4 + V6, 4차: V7 + V8.
- 같은 수직 단위 안에서 BE가 API 계약(OpenAPI)을 먼저 병합 → FE는 생성 타입으로 이어서 구현.

## 각 수직 단위의 완료 기준
1. 명세(phase2-foundation-tasks §4 착수 조건, functional-requirements 해당 절, screen-spec 해당 절) 인수 조건 충족.
2. `ci.sh` 전체 0(live-contract 포함), 새 엔드포인트는 RBAC 교차 스위트·감사 행위 등록·Idempotency-Key 선언.
3. 해당 화면의 QA 이관 항목(D01·D02·D04·D05·N01) 재검증.
4. 설계 이탈이 있으면 Architect 검수.

## 관문
- V1 완료 시: 오너에게 실제 화면 확인(고객 등록~상세).
- V6 완료 시: 견적 금액·개정 흐름 오너 확인.
- 전체 완료: QA 일괄 검수 → develop → main 병합 승인 요청 → PHASE 4.

## 위험
| 위험 | 대응 |
|---|---|
| 견적·수락·연동은 동시성·금액 정밀도·원자성이 핵심 | opus/high, 수락 훅·Outbox 규칙(rules §4) 준수, QA 경계값 우선 |
| 병렬 수직 단위 간 마이그레이션 번호·OpenAPI 충돌 | 병합 순서 고정, 뒤 브랜치 rebase + 생성 타입 갱신(AGENTS.md §4) |
| 토큰 사용량 | 수직 단위 단위로 중간 보고, 오너 지시 시 진행 중 작업만 마무리 |
