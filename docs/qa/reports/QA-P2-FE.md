# QA-P2-FE VERIFY

## 최종 게이트

- **공식 CI PASS · 실제 브라우저 대비 PASS · QA-BE-01 재검증 PASS.** 고정 SHA의 Foundation 구현 범위 8개 작업 검수 통과. 제품 인수 이관 5건은 전체 종결 0건, 부분 PASS 4건(D01/D04/D05/N01), 미확인 1건(D02)이다. 업무 화면 인수 완료 판정은 보류한다.
- 실행으로 확인한 제품 결함은 Critical 0 / High 0 / Medium 0 / Low 0이다. 아래 미확인 항목과 npm 설치 시의 의존성 감사 신호는 제품 결함 집계와 별도로 기록했다.

## 기준과 환경

- 로컬 `develop`의 `6774e8f55fc6f2dd09d63ee52a352a1ac0324002`에서 `docs/qa-p2-fe` 생성. `git merge-base --is-ancestor 2742546 develop` 종료 0. 검증 후에도 로컬 develop은 같은 SHA였다. 기준은 `AGENTS.md` §3–4, [test-plan.md](../test-plan.md)의 Foundation·화면 폭·디자인·이관표, [Foundation 명세](../../architecture/phase2-foundation-tasks.md) §2, [디자인 매핑](../../ux/design-system-mapping.md) §11–12이다.
- Windows · Node 24.12.0 / npm 11.6.2 · 실제 Playwright Chromium 159.0.8154.6. 앱 브라우저 검증은 기존 스크립트가 지정한 운영 빌드 및 devtools 빌드, 두 테마, 로컬 preview와 가상 fixture를 사용했다. 추가 고객사 검사 1440×900 CSS px. 실제 서버 인증 계약은 별도 격리 CI에서 실행했다.
- WSL2 Linux 6.18.58.1 · Docker Engine 23.0.5 / Compose 2.17.3 · PostgreSQL 18.7 · Python 3.14.10 / pytest 9.2.0. 테스트/라이브 프로젝트 `qa-p2-fe-a0ac5c70798a`, `qa-p2-fe-a0ac5c70798a-live`, 각각 새 기본 네트워크와 비외부 DB 볼륨. 시험 DB 및 라이브 DB/API 포트 59451/59452/18992, 고정 SHA의 `.env.example`과 CI 가상 시드 사용. 작업 전 프로젝트 리소스 부재와 Compose 이름·DB 서비스 확인, 종료 후 두 프로젝트의 컨테이너·볼륨·네트워크 0건 확인. 엔진 재시작이나 운영·공유 데이터 작업 없이 수행했다.
- 원본 증거 디렉터리 `C:/Users/user/AppData/Local/Temp/qa-p2-fe-a0ac5c70798a/` (이하 증거 경로는 해당 디렉터리 기준). 브라우저 생성 요약·계산 대비·목업 비교·PNG는 `browser/`에 복사한 뒤 작업 트리의 생성 변경을 되돌렸다.

## 실행 명령과 결과

| 실행 | 결과와 증거 |
|---|---|
| `wsl -u root bash /mnt/c/Users/user/AppData/Local/Temp/qa-p2-fe-a0ac5c70798a/run-ci.sh` → `CRM_CI_PROJECT=qa-p2-fe-a0ac5c70798a bash scripts/ci.sh` (CI 단계 인수 없음) | **0 · 요약 8/8 PASS.** 백엔드 10개 단계, FE lint/typecheck/test/check:api/check:contrast/build, live-contract 통과. `run-ci.sh`, `isolation.log`, `ci.log`, `ci.exit`, `cleanup.log`. 일반 WSL 사용자의 최초 시도는 Docker Unix 소켓 permission denied로 사전 확인에서 종료 1이었다. 이전 QA의 소켓 경로를 사용하고, WSL root로 재실행해 복구했다. |
| CI pytest / Vitest / live | BE **824 PASS, 24 SKIP, 0 FAIL**. 스킵은 RBAC 비적용 조합 22, 감사 매개변수 빈 조합 2. FE **494 PASS, 9 SKIP, 0 FAIL**. 기본 Vitest의 라이브 8건은 실제 live-contract에서 **8 PASS, 0 SKIP**. FE 오류 문구 대조 1건은 CI 이미지에 screen-spec이 없어 스킵되어 아래 로컬에서 재검사했다. BE Starlette/httpx deprecation 경고 1건. |
| `cd frontend`에서 `npm.cmd ci`, `npm.cmd run contrast-all` | 각각 **0**. shell/list/detail/form/login/theme **6/6 PASS**. 대비 관측 29,475건(각각 288/14,078/6,436/7,761/528/384, 같은 색·요소의 반복 포함), 예외 외 미달 0. list/detail/form 예외 미달 관측 654/116/105. `npm-ci.log`, `contrast.log`, 각 `.exit`, `browser/*-check/{summary,contrast}.md`. |
| `npm.cmd run verify:pallet`, `npm.cmd run check:contrast`, `npm.cmd run test -- tests/error-catalog.test.ts` | 모두 **0**. pallet 21,809 bytes, SHA-256 `df8665cfe84a7b6c6a03eb37c5ea8c0d291cf933dfb20c2c735b7943e4d42741`. 토큰 62쌍×2 = 124회, 일반 PASS 95 / 예외 29 / FAIL 0. 원본 screen-spec 포함 로컬 오류 카탈로그 25 PASS / 0 SKIP. `pallet.log`, `tokens.log`, `catalog.log`. |
| `wsl -u root bash …/registry.sh` → `docker run --rm --network none qa-p2-fe-a0ac5c70798a-backend:test python -m pytest -vv -rs tests/test_error_code_registry.py::test_registry_matches_api_conventions_section_6` | **QA-BE-01 PASS**. 공식 CI에 사용된 test 이미지 `sha256:03c26420c235fb6b6a5cedc67c22f992ae0455c99b7895797e2f87e0158391c7` 안의 `/docs/architecture/api-conventions.md` SHA-256 `8bac0f7ff124b94cc5127aaccb7762431d4d641ccfa54d2bdec4051b12830fa6`와 작업 트리 문서 해시 일치. 기존 `conftest.py` autouse fixture 활성, 현행 `registry_baseline` 마커 그대로. 1 PASS / 0 SKIP / 0 FAIL, 공식 CI에서도 해당 파일 6건 통과. `registry.sh`, `registry.log`, `registry.exit`, `registry-host-hash.txt`. |
| 저장소 루트에서 `node "$o/list-followup.mjs" "$o"` (PowerShell의 `$o`는 증거 디렉터리) | **0**, 양 테마 고객사 D04/D05 보강. 최초 보강 시도는 지원하지 않는 고객 코드 정렬을 입력해 첫 ID 대기 시간 초과. 실제 지원 정렬 `-name` 및 활성 고객사로 교정 후 통과. `list-followup-first.log`, `list-followup.log`, `list-followup.exit`, `pagination-*.png`. |

## Foundation 작업별 판정

| 작업 | 판정과 실행 증거 |
|---|---|
| FE-02 | **PASS**. pallet 무결성, Tailwind 공존, 운영 빌드 레이어·토큰 검사와 개발 화면 번들 제외 검사를 통과했다. 빌드 충돌이 없어 CSS Modules 대안은 적용 조건이 발생하지 않았다. |
| FE-03a | **PASS**. 셸·탐색·경로·양 테마와 셸 스크립트의 반응형/키보드 확인 통과. `shell.test.tsx`, `browser/shell-check/`. |
| FE-03b | **PASS**. OpenAPI 생성물 diff 없음. 쿼리·버전·412·재전송 키·오류 카탈로그·Decimal/calculate 계약은 `api-query`, `api-client`, `api-values`, `api-boundary`, `error-catalog` 테스트 통과. |
| FE-03c | **PASS (Foundation fixture)**. 그리드·필터·정렬·페이지·5종 상태. `list-view`, `list-state`, `browser/list-check/`, 고객사 추가 AX/행 관찰. |
| FE-03d | **PASS (Foundation fixture)**. 영업기회 헤더·단계·탭·관련 패널·Task 서랍과 초점 복귀. `record-detail.test.tsx`, `browser/detail-check/`. |
| FE-03e | **PASS (Foundation fixture)**. 422 필드 경로, 사유·유효성·키보드 흐름과 상세에서 폼 열기/닫기 복귀. 수량 입력 예시는 422 필드 오류 확인에 해당한다. `forms.test.tsx`, `browser/form-check/`. |
| FE-04 | **PASS**. `permissions.test.ts` 권한표 교차 대조, `auth.test.tsx`, 브라우저 가상 인증 20흐름(로그인·로그아웃·세션 만료·보호 경로 포함), 격리 라이브 8건(세션·ADMIN 메뉴 응답·로그아웃 포함). 유휴 정확 경계는 백엔드 고정 시계 테스트로 확인했다. `browser/login-check/`, `ci.log`. 운영 배포 CSP 헤더 실측은 미실행. |
| FE-05 | **PASS**. 보충 토큰·FOUC 방지용 초기 테마·시스템/라이트/다크 전환·저장 경로 테스트, 브라우저 테마 72확인, 토큰 및 렌더링 대비 PASS. `theme*.test.*`, `crm-ext.test.ts`, `fixed-colors.test.ts`, `browser/theme-check/`. 차트·리소스 토큰 정의는 확인했고 해당 PHASE 3 화면 실측은 이관한다. |

## FE-01 이관 항목

| 항목 | 이번 제품 코드 내 구현 범위와 남은 인수 |
|---|---|
| D01 | **부분 PASS.** `/dev/list/opportunities/OP-0412` 양 테마 10폭에서 페이지 가로 스크롤 없음. 1100px에서 관련 패널 오른쪽 320px, 1099px 이하 본문 아래. 390px 본문·패널 374px, 진행 바 내부 스크롤. 헤더·탭·Task 서랍, 활동 폼 및 복귀 초점 증거는 `browser/detail-check/`, `browser/form-check/`. 실제 영업기회/문서형 견적, 좁은 폭의 실제 기록·처리·저장 재조회는 PHASE 3 미확인. |
| D02 | **NOT VERIFIED.** 양 테마 영업기회 견적 탭은 390/1024/1099px 안내 표시, 1100/1280px 미표시. 작성 중 문서형 견적, 390/719/720/1099px 읽기 전용 품목 표, 1100px 권한별 품목 저장·재조회, 카탈로그 서랍 초점 복귀는 인수할 구현 경로가 없다. |
| D04 | **부분 PASS.** 고객사 500→재시도→느린 로딩→50행, 미일치 검색→0행→초기화→50행, 빈 fixture 새로고침→0행. 양 테마 실제 AX에서 error는 alert, loading은 status + aria-busy=true, no-results/empty는 status, 정상 표 복구 뒤 busy 속성 해제. 같은 `data-state-region="account-list"`을 추적했다. `quote-totals`의 합계 재계산과 접근성 상태를 확인할 제품 견적 화면은 미구현. |
| D05 | **부분 PASS.** 양 테마 1,248개 활성 고객사, `sort=-name`, 50건씩. 처음→다음→다음 반복으로 마지막→이전에서 1–50 / 51–100 / 1201–1248 / 1151–1200. 전체 고유 ID 1,248, 24쪽 재방문 순서 일치, 첫/마지막 방향 버튼 비활성. `status=active`는 기본값이라 URL에서 생략된 뒤에도 총건수 유지. 기존 list-check로 별도 분류/페이지 fixture의 상세 복귀 시 스크롤 900→900, A-0801 선택·초점 보존 및 키보드 필터·정렬·열기 확인. 페이지 전체에서 실제 API 네트워크 요청 비교 및 선택 보존은 미확인. 예시는 fetch 대역이며 브라우저 로그는 URL·렌더링 ID·범위를 남긴다. |
| N01 | **부분 PASS.** 고객사 그리드의 목록→상세→브레드크럼 복귀 및 목록 조건·선택·스크롤·초점 복구 확인. 상세에 헤더 이전/다음 컴포넌트가 있고 Foundation 브라우저·단위 증거가 있다. 전체 조건에 따른 실제 업무 레코드 순서·Kanban 카드의 드래그/키보드 이동 서버 거부, 위치·열 집계·토스트·재조회 복원은 미확인. 예시 Kanban 버튼은 비활성이다. |

D01/D02/D04/D05의 기존 목업 FAIL 및 N01 목업 미확인은 유지한다. D03/D06의 목업 수정 SHA 전용 재검수는 이번 범위 밖이다. 제품 공통 요소에서는 Task 서랍 Esc/닫기 버튼과 단계 사유/확인 모달 취소 시 원래 초점 복귀를 확인했다. 카탈로그·ERP 서랍과 Kanban 취소는 해당 제품 화면에서 검증해야 한다.

## 대비 예외와 담당

- 오너 승인 라이트 예외는 Primary 글자, 상태 글자·칩, placeholder. 관측 예로 Primary 흰 글자/파랑 2.74:1, 성공 칩 2.81:1. FE 문서 등록 예외는 비활성 컨트롤, 장식 아이콘, 입력 경계, 라이트 차트·리소스 색이다. 비활성 제외와 비텍스트 예외의 적용 범위는 [FE 대비 예외](../../../frontend/docs/contrast-exceptions.md)에 기록돼 있다.
- **Frontend · 결함 없음.** 폼 스타일 비교 464건 중 라이트 고객 수락 모달 셀렉트 포커스 테두리 1건 차이. 승인된 `--c-focus-ring` 교체에 따른 것으로 앱 rgb(37,107,203), 이전 목업 rgb(90,157,252). 이 차이는 대비 회귀 집계에서 제외했다. `browser/form-check/mockup-compare.md`.
- **Frontend/Backend · 의존성 검토 신호.** `npm ci`가 감사 요약 5건(critical 3, high 2)을 출력했다. 해당 요약의 분류이며 제품 취약점 재현이나 운영 도달 가능성 검증은 미실행. `npm-ci.log`. **Backend · QA-BE-01 확인 완료.** **QA/Frontend 및 해당 PHASE 3 담당 · 이관 미확인**, 위 표의 업무 화면 증거 확보 후 제품 게이트 재판정. PM 회신 담당은 QA다.
