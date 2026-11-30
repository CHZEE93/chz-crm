# CHZ CRM — PHASE 2 Foundation 실행 계획

- 작성: Project Manager · 2026-11-30 · 상태: 오너 착수 승인(2026-11-30), 실행 대기
- 근거: [phase2-foundation-tasks.md](../architecture/phase2-foundation-tasks.md)(Architect v1.0), [backend-risk-review.md](../backend/backend-risk-review.md) §10(Backend v1.0), [design-system-mapping.md](../ux/design-system-mapping.md) §12(Frontend), [test-plan.md](../qa/test-plan.md)(QA v1.0)

## 목표
PHASE 3 기능을 얹을 수 있는 백엔드·프론트 기반을 만든다: 실행 환경, 공통 모델, 회사 간 격리(RLS 판정), 인증·권한, 감사, API 공통, 기준 정보, 모듈 경계 검사·CI, 프론트 골격·공통 컴포넌트·다크 모드, 정적 목업.

## 범위 밖
업무 기능(고객·Lead·견적 등 PHASE 3), 원격 저장소·배포, 유료 자원.

## 브랜치·병합 규칙
- 저장소: C:/Users/user/orca/projects/chz-crm (원격 없음)
- 각 Task는 담당 Bot이 자기 worktree·브랜치(`task/<ID>-<이름>`)에서 작업.
- 검수(Architect 설계 적합성, QA 인수 조건) 통과 후 PM이 통합 브랜치 `develop`에 병합.
- **main은 PHASE 2 종료 시 오너 승인 후에만 병합.**
- 설계와 다른 결정은 PR 설명(커밋 메시지·보고)에 "설계 이탈"로 적고 Architect 검토.

## Task와 순서 (단위 = PR 1개)

| 파동 | Task | 내용 | 담당 | 검수 | 선행 | 단위 |
|---|---|---|---|---|---|---|
| 0 | P1-06 | 오너 최종 결정 반영본을 docs/에 재동기화 → main 병합(오너 승인 완료) | Worker(PM) | PM | 각 Bot 반영 | — |
| 1 | F-01 | 골격·Compose(api·worker·db)·RFC 9457 오류·Clock 주입·테스트 하네스(PostgreSQL)·보조 풀·Worker 리더 잠금·기술 사실 확인서 | Backend | Architect | P1-06 | 2 |
| 1 | FE-01 | 정적 HTML 목업 3~4화면(라이트·다크) | Frontend | QA(디자인)·오너 확인 | P1-06 | 1 |
| 1 | FE-02 | 프론트 골격, pallet.css + Tailwind 빌드 확인(실패 시 CSS Modules) | Frontend | Architect | P1-06 | 1 |
| 2 | F-02 | 공통 모델·복합 FK·version·자동 필터·DB 역할 3종·런타임 역할 픽스처·큐 테이블·거부+커밋 UoW | Backend | Architect | F-01 | 2 |
| 2 | FE-03a~e | 앱 셸·라우팅 / API 클라이언트·타입 생성(인수는 F-07 뒤) / 그리드·필터·상태 / 큐·작업면 / 폼·모달 | Frontend | QA·Architect | FE-02 | 5 |
| 3 | F-03 | **RLS 스파이크 → 합격/후퇴 판정**(기준 1~9, 최소 시드 포함, 2단위 내) | Backend | Architect·QA | F-02 | 2 |
| 3 | F-04 | 인증·세션(유휴 30분, 절대 12시간)·로그인 잠금(20회·1분)·membership·/auth/me | Backend | QA | F-02 | 2 |
| 3 | F-06 | Audit·security_event | Backend | Architect | F-02 | 1 |
| 3 | F-07 | If-Match/ETag·멱등 저장소·목록 파서(200 초과 거부) | Backend | Architect | F-02 | 2 |
| 3 | F-08 | 기준 정보(세율 10%·통화·단위·채번)·2개 기업 시드 | Backend | QA | F-02 | 2 |
| 3 | F-09 | import-linter 모듈 경계·동기 훅 구조·CI | Backend | Architect | F-01 | 1 |
| 3 | FE-05 | 다크 토큰 보충·테마 전환·대비 검사 | Frontend | QA | FE-02, FE-03a | 1 |
| 4 | F-05 | RBAC 스코프 + 2개 기업 × 역할 교차 테스트(최종 실행은 F-03 판정·F-08 뒤) | Backend | QA | F-04, F-03, F-08 | 2~3 |
| 4 | FE-04 | 로그인·권한 기반 메뉴 | Frontend | QA | F-04, FE-03 | 1 |

합계: Backend 17~18, Frontend 9.

## 병렬·충돌 관리
- Backend 파동 3은 6개 Task가 동시에 가능하지만 같은 파일(모델 베이스, 앱 팩토리, 마이그레이션)에 몰린다. Backend Bot이 Task마다 별도 worker를 쓰더라도 **마이그레이션 번호·앱 등록 지점은 Task 순서(F-03 → F-04 → F-06 → F-07 → F-08 → F-09)대로 develop에 병합**하고, 뒤 Task는 병합 전 develop으로 rebase.
- Frontend와 Backend는 디렉터리가 분리(`backend/`, `frontend/`)되어 충돌이 적다. Compose 파일 변경은 Backend 소유, Frontend는 요청만.

## 관문(Gate)
1. **FE-01 목업**: 오너에게 화면을 보여 디자인 방향 확인(선택).
2. **F-03 RLS 판정**: 합격/후퇴 결과와 근거를 오너에게 보고. 판정 전 PHASE 3 금지.
3. **PHASE 2 종료**: 전 Task 검수 통과, develop → main 병합 승인 요청, PHASE 3 착수 승인 요청.

## 완료 기준
- [test-plan.md](../qa/test-plan.md)의 Foundation 13개 Task 검수 기준 충족(실행 결과로 보고, 미실행은 구분).
- `docker compose up`으로 api·worker·db·web이 뜨고, 로그인 → /auth/me → 권한 메뉴가 동작.
- 2개 기업 × 역할 교차 테스트 통과(RLS 적용 또는 후퇴안 기준).
- CI(로컬 실행 스크립트)에서 백엔드·프론트 테스트, 모듈 경계 검사, 대비 검사 통과.
