# ADR-010: 앱 계층 Audit Log (append-only, 같은 트랜잭션)

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29

## 맥락
- [사실] master-prompt §2-4 상태 변경·주요 수정·연계 이벤트 추적, §8 주요 상태 변경·보안 작업 추적.
- `[DE G2]`: 주요 수정·전이·승인·수락·권한 변경·연동 재시도에 행위자·시각·대상·변경 요약·사유·요청 참조. 일반 사용자 수정 금지.
- Backend C-10: 감사 / 전이 이력 / 활동 타임라인 3분리.

## 결정
- `audit_log` 테이블: actor(USER/SYSTEM/INTEGRATION), action, entity, `changes`(변경 필드만 `{field:[old,new]}`), `context`(사유, 요청 참조, IP 등), `trace_id`. 업무 변경과 **같은 트랜잭션**에 기록.
- 기록 방식: application 서비스의 명시적 호출 + 공통 헬퍼(ORM 변경 감지로 diff 생성). 대상 액션 목록을 코드에 명시(전부 기록하지 않음 — 성능·노이즈).
- 보안 이벤트(로그인 성공/실패, 권한·역할 변경, 연동 재개)도 같은 테이블, `action` 접두 `security.`.
- 앱 DB 역할에 audit_log UPDATE/DELETE 권한 미부여.
- 전이 이력(`opportunity_stage_history`, `quotation_status_history`)은 업무 조회·집계용으로 별도 유지, 활동은 `activity`.
- 조회 API·화면: P1 `[DE mvp-scope G]`, 권한 `audit.read`.

## 대안
- DB 트리거 감사: 행위자·사유·요청 참조 같은 앱 맥락을 얻기 어려움.
- 이벤트 소싱: 학습·구현 비용 과다, MVP 불필요.

## 결과
- (+) 업무 맥락이 담긴 감사, 트랜잭션 정합.
- (−) 서비스가 기록을 빠뜨릴 위험 → 대상 액션별 테스트로 검증. 보존 기간·파티셔닝은 운영 모델 확정 후.

## v0.3 변경 (Backend V-04)
- 보안 이벤트(로그인 실패 등)는 `audit_log`가 아니라 별도 `security_event`에 **독립 트랜잭션**으로 기록(업무 롤백과 무관, `company_id` NULL 허용, RLS 제외). `audit_log`는 `company_id NOT NULL` 유지.
- 만료처럼 "업무 전이는 거부하되 사실 기록은 남기는" 경우는 Unit of Work가 커밋 후 409를 반환하는 단일 방식(transaction-and-consistency-rules §5).
- 감사 조회: 운영 관리자, 민감 증빙 본문·연락처·범위 밖 세부는 표시하지 않음(DE 인수 기준 G). 보존 기간은 오너 결정 DE-1(권장 1년).
