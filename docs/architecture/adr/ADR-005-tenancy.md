# ADR-005: 테넌트 격리 — 공유 스키마 + company_id + 앱 자동 필터 + RLS

- 상태: **Accepted · 2026-11-30 (오너 결정 반영)** · 제안 2026-11-29 · 오너 결정 D-5

## 맥락
- [사실] master-prompt §5-G 초기 단일 기업·향후 멀티 테넌트 고려, §8 "기업 간 데이터 격리" 필수 테스트, §1 다양한 가상 제조 기업 생성·시뮬레이션.
- Backend C-1/C-2, QA G2, `[DE G1]`: 테스트는 2개 기업 fixture로 격리 검증.

## 결정
1. 모든 업무 테이블 `company_id NOT NULL`, 모든 유일 제약·주요 인덱스 선두.
2. 같은 기업 참조 보장: 부모 `UNIQUE(company_id, id)` + 자식 복합 FK `(company_id, parent_id)`.
3. 앱: 요청 컨텍스트의 company를 ORM 세션에 자동 주입(개별 쿼리에 수동 작성 금지). Raw SQL은 헬퍼 경유.
4. DB: RLS 정책 `company_id = current_setting('app.company_id')::uuid`, 트랜잭션마다 `SET LOCAL`. 앱 역할은 RLS 적용, 마이그레이션 역할만 우회. **PHASE 2 Foundation에서 도입**하고 스파이크에서 커넥션 풀·Worker 문제가 풀리지 않으면 앱 필터 단독으로 후퇴(오너 보고).
5. 사용자는 전역 신원 + `company_membership`. 세션은 현재 기업 1개.
6. MVP 운영 1개 기업, 테스트 시드 2개 기업. 기업 생성 UI 제외.

## 대안
| 대안 | 기각 이유 |
|---|---|
| 컬럼만 예약, 필터 없음 | §8 격리 테스트 불충족, 사후 도입 비용 큼 |
| 앱 필터만 | 누락 1건이 곧 데이터 혼입 — 기업 수가 늘어나는 비전에서 위험. (후퇴안으로 유지) |
| 기업별 스키마/DB | 마이그레이션·커넥션 비용, 가상 기업 다수 생성 비전과 부적합 |

## 결과
- (+) 이중 방어, 확장 시 스키마 변경 없음.
- (−) RLS 운영 복잡도(역할 분리, 세션 변수 누수 방지) — Foundation 스파이크로 검증.
- [미확인] RLS·`SET LOCAL` 세부 동작은 PostgreSQL 문서로 확인 필요.

## v0.3 변경 (Backend V-01·V-02)
- 하위 테이블을 포함한 **모든 기업 테이블이 자기 행에 `company_id`**를 가진다(v0.2 ERD 누락 정정). 유일 제약은 예외 없이 `company_id` 포함.
- RLS 제외: `app_user`, `user_session`, `company_membership`, `security_event`, `currency` — 전용 리포지토리만 접근.
- DB 역할: `crm_owner`(마이그레이션·소유), `crm_app`(RLS 적용, 소유자 아님), `crm_worker`(RLS 적용 + 큐 테이블 교차 기업 점유 정책, 건별 `SET LOCAL`). `FORCE ROW LEVEL SECURITY`. 컨텍스트 미설정 쿼리는 오류로 실패.
- 스파이크 합격 기준 5개와 후퇴 조건: transaction-and-consistency-rules §2.
- 소유자 FK는 `(company_id, owner_user_id) → company_membership(company_id, user_id)`.

## v1.0 변경 (오너 결정 D-5, Backend 3차)
- 스파이크 합격 기준 6~9 추가(쓰기 격리, `crm_worker` 큐 밖 접근 차단, 런타임 역할로 테스트, 풀 재사용 커넥션 미설정 오류), 기준 5 잠정 p95 2초, 후퇴 판단 = F-03에서 2단위 안에 미해결 시. 후퇴해도 DB 역할 분리는 유지. 상세: transaction-and-consistency-rules §2.
