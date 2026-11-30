# ADR-006: 사용자 정의 필드 — JSONB 컬럼 + 정의 테이블 (기능은 P2)

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29

## 맥락
- [사실] master-prompt §2-3 사용자 정의 필드는 설정 기반, 단 완전한 No-Code 엔진 금지.
- `[DE mvp-scope]`: 사용자 정의 필드는 Could/P2. Backend C-4: JSONB + 동등 필터까지.

## 결정
- 대상 엔터티에 `custom_fields jsonb NOT NULL DEFAULT '{}'`를 **MVP부터 예약**(기능 없음).
- P2에서 `custom_field_definition`(entity_type, field_key, data_type, required, options, active) + 앱 계층 검증 + GIN 인덱스. 필터는 동등·포함까지, 정렬·범위 검색·집계는 제외(필요 시 표현식 인덱스로 개별 대응).
- 핵심 업무 필드(금액, 상태, 날짜)는 절대 사용자 정의 필드로 두지 않는다.

## 대안
- EAV(엔터티-속성-값 테이블): 타입 안정성·쿼리 복잡도·성능 모두 불리.
- 동적 컬럼 추가(ALTER TABLE): 기업별 스키마 차이 발생, 멀티 테넌트와 충돌.
- 예비 컬럼(custom_text1…): 의미 불명, 개수 제한.

## 결과
- (+) 스키마 변경 없이 확장, 기업별로 다른 필드 가능.
- (−) DB 수준 타입·필수 검증 불가 → 앱 검증 필수. 정렬·집계 제약.
