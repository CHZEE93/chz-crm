# ADR-009: 낙관적 잠금 — version 컬럼 + 강한 ETag/If-Match

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 (v0.3 개정: 강한 ETag, 목록 version, 멱등과의 검사 순서)
- v1.0.2 · 2026-11-30 · F-01 기술 사실 확인 반영 — `W/` 수용을 RFC 9110 §13.1.1 이탈로 명시(D-3), version 컬럼 동작 확인. 아래 "v1.0.2" 절.
- v1.0.6 · 2026-12-01 · F-03 RLS 판정·F-07 검수 판단 반영 — `If-Match` `*`·여러 태그·형식 오류 = 400 확정, 412 `currentVersion`. 아래 "v1.0.6" 절. 근거: F-07 (733627d).

## 맥락
- [사실] master-prompt §8 동시 수정·실패 응답 처리 테스트. `[DE G3]` 버전 충돌 표시·최신 데이터 확인. `[DE S08·S11]` 동시 수락/철회, 동시 이름 수정.
- Frontend: If-Match 단일안 동의, 목록 항목에도 `version` 요청. Backend V-05: `If-Match`는 강한 비교라 약한 ETag는 일치하지 않음 — F-01에서 확인됨 [사실], RFC와 일치(근거: tech-facts-verification.md §3.8 (8362723)). 이 ADR의 `W/` 수용은 의도적 이탈이다(아래 "v1.0.2").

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

## v1.0.2 (2026-11-30, F-01 기술 사실 확인 반영)

**D-3 결정: `W/` 수용을 유지하고, RFC 9110 §13.1.1(If-Match는 강한 비교) 이탈로 명시한다.**
- [사실] RFC 9110 §13.1.1: "An origin server MUST use the strong comparison function when comparing entity tags for If-Match". §8.8.3.2 비교 표에서 강한 비교 시 `W/"1"`은 어떤 태그와도 일치하지 않는다. 문법은 `If-Match = "*" / #entity-tag`(근거: tech-facts-verification.md §1 D-3·§3.8 (8362723)).
- 이탈 근거: 이 ETag는 바이트 표현 검증자가 아니라 리소스 `version` 값을 실은 **낙관적 잠금 토큰**이다. 서버는 태그 문자열이 아니라 정수 버전만 비교한다. 압축 프록시가 `W/`를 붙여도 리소스 버전은 같으므로 동시성 판단은 바뀌지 않는다. RFC대로 412를 내면 프록시를 거친 정상 요청이 충돌로 오인된다.
- 발급은 계속 강한 형태 `ETag: "<version>"`로 한다. `If-None-Match`(캐시 검증)는 MVP에서 쓰지 않는다 — 캐시 검증에 이 토큰을 쓰게 되면 이 이탈을 다시 검토한다.
- `If-Match` 처리: `"3"`·`W/"3"` 모두 버전 3과 일치로 본다. 그 밖의 형식, `*`, 여러 태그 목록은 받지 않고 412/400으로 처리한다(api-conventions.md §7). (→ v1.0.6: 모두 400 `BAD_REQUEST`로 확정)
- F-07 인수 조건: "`"3"`·`W/"3"` 모두 일치로, 그 밖의 형식·`*`·목록은 412/400 처리" 테스트(phase2-foundation-tasks.md F-07).
- version 컬럼: [사실] SQLAlchemy `version_id_col`은 INSERT 시 1, UPDATE에 `WHERE id = ? AND version = ?`·`version = version + 1`을 내고, 경쟁에서 진 쪽은 `StaleDataError`를 받는다(근거: tech-facts-verification.md §3.10 (8362723), PY-3). 위 결정과 일치.

## v1.0.6 (2026-12-01, F-07 검수 판단 반영)

**잠정값 확정: `If-Match`의 `*`·여러 태그 목록·형식 오류는 모두 400 `BAD_REQUEST`다** (F-07 (733627d)). v1.0.2의 "412/400"을 400으로 정했다.
- `*`는 "현재 표현이 있으면 일치"라는 뜻이라 버전 검사를 건너뛴다 — 낙관적 잠금을 우회하므로 받지 않는다. 여러 태그 목록도 하나의 기대 버전으로 해석할 수 없어 같은 400이다.
- 412 `VERSION_CONFLICT` 본문의 `currentVersion`과 현재 `ETag`는 설계와 같다(F-07 확인). flush 시점 경합(`StaleDataError`)처럼 현재 버전을 알 수 없으면 `currentVersion: null`.
- 멱등 재생 응답은 저장한 `ETag`·`Location`만 헤더로 복원한다(api-conventions.md §8, transaction-and-consistency-rules §7).
- 반영: api-conventions.md §6.3·§7, phase2-foundation-tasks.md F-07.
