# ADR-007: 설정 가능한 단계·상태 — 고정 키·범주는 코드, 표시명·순서는 설정

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29

## 맥락
- [사실] master-prompt §2-3 영업 단계·상태 설정화, 핵심 로직은 명시적.
- `[DE B3·B5]`: 단일 파이프라인, 공통 상태 식별자, 관리자는 진행 단계 표시명·순서만 수정, 참조 단계 삭제·종결 의미 변경 차단. 견적 발송은 제안·협상 단계에서만.
- Backend R6/C-3: 설정형 단계와 고정 상태의 강제 방식 분리, 서비스 강제 + 조건부 갱신.

## 결정
- **영업기회**: `pipeline_stage`에 고정 `stage_key`(QUALIFICATION, PROPOSAL, NEGOTIATION, WON, LOST)와 `category`(OPEN/WON/LOST), 설정 가능한 `label`·`sort_order`, 규칙 플래그 `allows_quote_send`. 로직(필수 사유, 집계, 견적 발송 조건)은 **category·플래그**에 건다 — 표시명에 걸지 않는다.
  MVP는 단계 추가·삭제 불가. P2(복수 파이프라인·단계 추가)에서도 category·플래그 구조 그대로 확장.
- **Lead, 견적 버전, Task, 연동 요청**: 상태 집합과 전이표를 **코드에 고정**(설정 불가). 각 모듈 `domain/`에 전이표 하나.
- 모든 전이: 전이 전용 엔드포인트 + 조건부 갱신(`WHERE status=? AND version=?`) + 이력 테이블 + Audit. 상태 필드 PATCH 금지.
- DB는 값 유효성(CHECK enum)까지만, 전이 규칙은 서비스.

## 대안
- 단계·전이 규칙 모두 설정(워크플로 엔진): No-Code 엔진 금지 원칙 위반, 테스트 폭발.
- 단계 완전 고정: 설정 요구 불충족.

## 결과
- (+) 표시명 변경이 로직을 깨지 않음, 테스트 가능한 고정 전이표.
- (−) 기업별로 단계 수가 다른 요구는 P2까지 수용 불가.

## v0.3 변경
- `(stage_id, status) → pipeline_stage(id, category)` 복합 FK로 상태·범주 일치를 DB가 강제(V-20).
- Lost 재개는 영업 관리자, 기본 복귀 단계 = 직전 진행 단계(`last_open_stage_id`), 비활성이면 관리자가 지정.
- 견적 작성·개정·승인 요청은 모든 활성 진행 단계에서, 발송만 `allows_quote_send` 단계에서(DE 화면 규칙 4).
- Lead: NEW → QUALIFIED 직접 이동 차단(DE 화면 규칙 3). 견적 전이표는 DE 인수 기준 D 단일본(DRAFT·PENDING_APPROVAL 철회 포함, data-model §3.3).
- 손실 사유 등 메모 필수 코드는 `code_value.requires_note`로 표시(표시명과 무관).
- 화면용 `availableActions`는 같은 전이표·규칙 함수에서 만든다(api-conventions §3.1) — 규칙은 서버 한 곳에만.
