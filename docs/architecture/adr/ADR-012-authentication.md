# ADR-012: 인증 — 서버 세션 쿠키 (향후 OIDC)

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 · 오너 결정 D-6
- [미확인] 해시 알고리즘·쿠키 속성 권고는 기억 기반, 착수 시 OWASP 등으로 재확인.

## 맥락
- [사실] master-prompt §5-G 인증, §8 비밀정보 하드코딩 금지. `[DE mvp-scope G]` SSO는 P2 이후.
- SPA와 API는 같은 출처로 제공 가능(리버스 프록시). 향후 ERP·MES·WMS와 SSO 필요성.

## 결정
- 이메일 + 비밀번호, Argon2id 해시. 서버 측 세션(DB 테이블 저장, Redis 미도입), `HttpOnly; Secure; SameSite=Lax` 쿠키, 유휴·절대 만료.
- CSRF: 상태 변경 요청에 `X-CSRF-Token` 헤더.
- 세션에 현재 `company_id`(membership) 보관. 로그아웃·비활성화·권한 변경 시 세션 즉시 무효화.
- 로그인 실패 제한, 보안 이벤트 Audit.
- 앱 내부는 `CurrentPrincipal`(user, company, roles, scopes) 인터페이스로만 인증을 소비 → 향후 OIDC(IdP)로 교체 시 이 계층만 변경.

## 대안
- JWT(로컬 스토리지/쿠키): 즉시 폐기 어려움, 토큰 탈취 대응·갱신 로직 추가. 같은 출처 SPA에는 이점 적음.
- 처음부터 Keycloak 등 IdP: 운영 컴포넌트 추가, MVP 과함. ERP 착수 시 재검토.

## 결과
- (+) 단순, 즉시 폐기, 보안 기본값 양호.
- (−) 서버 상태 보유 → 다중 인스턴스 시 DB 세션 저장으로 해결(이미 반영).

## v0.3 변경
- 세션 저장 테이블 `user_session`(토큰·CSRF 토큰 해시, 유휴·절대 만료). 유휴 만료는 오너 결정 DE-1(권장 30분).
- 로그인 시 `company_membership.is_default`의 기업이 현재 기업(기업 전환 UI는 MVP 제외).
- 로그인 실패·잠금은 `security_event`에 독립 트랜잭션으로 기록.
- `/auth/me`에 기업 기준 통화·통화 자릿수·시간대·단계 목록 포함(Frontend 요청).

## v1.0 권장 기본값 (오너 확인 대상, owner-decisions §6)
- 세션: 유휴 30분(DE-1 결정), 절대 12시간(권장).
- 로그인 실패: 계정당 연속 5회 → 15분 잠금, IP당 분당 20회 초과 429(권장). 모두 설정 값.
