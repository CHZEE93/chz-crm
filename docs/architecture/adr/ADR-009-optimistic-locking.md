# ADR-009: 낙관적 잠금 — version 컬럼 + 강한 ETag/If-Match

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 (v0.3 개정: 강한 ETag, 목록 version, 멱등과의 검사 순서)

## 맥락
- [사실] master-prompt §8 동시 수정·실패 응답 처리 테스트. `[DE G3]` 버전 충돌 표시·최신 데이터 확인. `[DE S08·S11]` 동시 수락/철회, 동시 이름 수정.
- Frontend: If-Match 단일안 동의, 목록 항목에도 `version` 요청. Backend V-05: `If-Match`는 강한 비교라 약한 ETag는 일치하지 않음 [미확인: RFC 9110 기억 기반].

## 결정
- 수정 가능한 모든 집계 루트에 `version integer`.
- 단건 응답 `ETag: "<version>"`(**강한 ETag**) + 본문 `version`. **목록 항목에도 `version`**(Kanban 이동·행 액션이 상세 조회 없이 행위 호출).
- PATCH·행위는 `If-Match` 필수: 없으면 428, 불일치 412 `VERSION_CONFLICT`(`currentVersion` 포함). 서버는 `"3"`과 `W/"3"`을 모두 받아 정수만 비교(압축 프록시 대비).
- 상태 전이는 추가로 조건부 갱신(`WHERE status=기대값 AND version=?`). 다른 행을 근거로 판단하는 규칙은 상위 행 잠금(transaction-and-consistency-rules §3).
- 견적 라인은 개정 단위 일괄 교체, 개정 version +1.
- 멱등 재생은 버전 검사보다 먼저 한다(응답 유실 후 재시도는 옛 버전을 들고 오므로).
- 자동 병합·덮어쓰기 없음. 화면은 재조회 후 사용자 확인.

## 대안
- 본문 `version`: Frontend가 원하지 않음.
- 비관적 잠금(편집 중 잠금): 웹 앱에서 잠금 해제 누락 문제.

## 결과
- (+) 조용한 덮어쓰기 방지, 목록에서 바로 행위 가능.
- (−) 모든 수정 요청에 헤더 필요 → 프론트 공통 API 클라이언트에서 처리.
