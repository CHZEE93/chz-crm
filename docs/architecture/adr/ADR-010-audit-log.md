# ADR-010: 앱 계층 Audit Log (append-only, 같은 트랜잭션)

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29
- v1.0.8 · 2026-12-02 · PHASE 2 검수 판단 일괄 반영(DOC-P2) — `security_event` 추가 전용·컬럼·이메일 원문 미저장, 기록 위치(iam 선언·audit 구현 훅), 기록 실패 처리, 감사 행위 등록 목록, 거부+커밋 행 단위 좁힘. 근거: F-06, F-06b.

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

## v1.0.8 변경 (F-06·F-06b 검수 판단, DOC-P2)
- 위 "결정"의 "보안 이벤트도 같은 테이블(`audit_log`), `action` 접두 `security.`"는 v0.3에서 `security_event` 분리로 대체되었다. 아래가 현재 규칙이다.
- **`security_event`도 추가 전용**: 런타임 역할의 UPDATE·DELETE 권한 회수. 컬럼 `outcome`·`trace_id` 추가.
- **이메일 원문 저장 안 함**: 계정이 있으면 `user_id`, 입력 이메일은 `login_throttle`과 같은 HMAC(`email_hmac`)과 마스킹(`email_masked`, 예 `ab***@example.com`). v1.0 `email_attempted`를 대체(data-model §3.4, 근거 `docs/project/tasks/F-06b.md`).
- **기록 위치**: iam → audit import 금지(F-09)이므로 `security_event` 기록은 **iam이 선언하고 audit가 구현하는 훅**(`SECURITY_EVENT_RECORDER`, 또는 shared 헬퍼)으로 한다. audit 모듈은 다른 모듈에 **조회만** 내놓는다. `audit_log` 쓰기는 v1.0.5대로 shared 감사 헬퍼.
- **기록 실패 처리**(rules §5): 로그인 실패 횟수 기록 실패 = 요청 실패(보안 통제는 닫힌 쪽). 그 밖의 보안 이벤트 기록 실패 = 오류 로그(`traceId`·이벤트 유형)를 남기고 진행, 연속 실패는 운영 경보 대상.
- **감사 행위 목록은 shared 한 곳의 등록 목록**(항목마다 소유 모듈 표기)이고 PHASE 3 모듈이 자기 행위를 추가한다. 위 "결과"의 기록 누락 위험은 **상태 전이 명령의 감사 누락을 잡는 공통 테스트**로 막는다(권고).
- 거부+커밋(rules §5 방식 A)에서 커밋되는 감사는 만료 이력의 감사뿐이며, Unit of Work 검사는 행 단위로 좁히는 훅으로 이를 확인한다.
