#!/usr/bin/env bash
# 한 명령 전체 검증 (F-09, architecture §7, 실행 계획 완료 기준). 원격 CI가 없어서 이 스크립트가 CI 역할을 한다.
#
#   bash scripts/ci.sh                     # 전체 (백엔드 → 프론트엔드 → 실서버 대조)
#   bash scripts/ci.sh mypy pytest         # 백엔드 일부 단계만 (backend/scripts/check-all.sh 의 단계 이름)
#   bash scripts/ci.sh frontend            # 프론트엔드만(화면 점검 포함)
#   bash scripts/ci.sh screen              # 화면 점검(*-check)만
#   bash scripts/ci.sh live                # 실서버 대조만
#
# 백엔드 (backend/scripts/check-all.sh): ruff, ruff format --check, mypy, import-linter, 업무 시각 검사,
#   float 검사, OpenAPI 변경 검출, 마이그레이션 검사, pytest(실제 PostgreSQL).
#   작업 트리로 test 이미지를 빌드 → 격리된 Compose 프로젝트에서 db를 띄우고 test 컨테이너에서 실행 → 정리.
# 프론트엔드: node 이미지에서 npm ci 후 FRONTEND_STEPS(lint, typecheck, test, check:api, check:contrast, build) 실행.
#   이미지에는 frontend/ 와 함께 계약 원천을 저장소와 같은 상대 경로로 넣는다(FE-03b):
#   /backend/openapi/openapi.json (check:api — 생성 타입 diff), /docs/architecture/api-conventions.md
#   (tests/error-catalog.test.ts — 오류 코드 매핑표 동기화). BuildKit 이름 있는 빌드 컨텍스트(--build-context).
#   check:contrast(FE-05) = 토큰 조합 × 두 테마 대비 계산(브라우저 불필요). 그려진 값 기준 전수 검사(npm run contrast-all)는
#   Playwright Chromium이 필요해 CI 이미지(node:slim, 브라우저 없음)에서는 돌리지 않는다 — 로컬 명령(frontend/docs/fe-05-theme.md).
# 화면 점검(frontend:<이름>-check 10종): 위 단계 뒤에 Playwright 공식 이미지(CRM_CI_PLAYWRIGHT_IMAGE)로 따로 빌드한
#   `<접두사>-frontend:screen` 이미지에서 `npm run checks`(frontend/scripts/run-checks.mjs, 점검 목록은 그 파일의 CHECKS 한 곳)를
#   순서대로 돈다. 하나가 실패해도 나머지는 계속 돌고, SUMMARY에 점검별 PASS/FAIL. 이미지에는 목업(`/mockups`, list·detail·form-check의
#   계산 스타일 대조 원천)을 넣는다. 일회용 컨테이너라 docs/·스크린샷 덮어쓰기가 작업 트리에 닿지 않고, 점검의 vite preview 포트도 컨테이너 안이다.
#   CRM_CI_SKIP_SCREEN_CHECKS=1 이면 건너뛰고 SUMMARY에 SKIP으로 남긴다.
# 실서버 대조(live, F-05 — 필수 단계, PHASE 3 병합 조건): 별도 Compose 프로젝트 `<프로젝트>-live`를 **빈 볼륨**으로
#   띄운다(db → migrate(alembic upgrade head) → backend/README "시드 절차" 그대로: `provisioning admin`(기업 + 기준 정보 +
#   역할 + 최초 관리자) → `provisioning dev-users`(역할별 개발 사용자, 재실행 무중복 확인으로 2회) → api 헬스 대기 → 전달 Worker(compose worker 서비스, 모의 ERP ACCEPT) 기동). 그다음 프론트 이미지에서 api 컨테이너 주소로 프론트의 실서버 대조 테스트
#   (`frontend/tests/live-*.test.ts` — 파일 목록은 LIVE_TEST_FILE, 평소에는 CRM_LIVE_API가 없어 건너뛴다)를 돌린다(FE-04: 시드 관리자로 로그인 → /auth/me → 로그아웃 대조 포함). 건너뛴 테스트가 있거나
#   통과 수가 LIVE_MIN_PASSED보다 적으면 실패. 끝나면 그 프로젝트의 컨테이너·네트워크·볼륨을 지운다.
#
# 한 단계라도 실패하면 종료 코드 1. 실패해도 나머지 단계(백엔드 → 프론트엔드 → 실서버 대조)는 끝까지 돈다.
#
# 환경 변수:
#   CRM_CI_PROJECT       Compose 프로젝트 이름 (기본 chz-crm-ci). 동시에 돌리려면 서로 다르게.
#                        실서버 대조는 `<이 이름>-live` 프로젝트를 쓴다.
#   CRM_IMAGE_PREFIX     이미지 이름 접두사 (기본: 프로젝트 이름) → <접두사>-backend:test|dev, <접두사>-frontend:check
#   CRM_CI_DB_HOST_PORT  db가 게시할 호스트 포트 (기본 55439). 검증 자체는 호스트 포트를 쓰지 않는다.
#   CRM_CI_LIVE_DB_PORT  실서버 대조 db 호스트 포트 (기본 55440). 판정에 쓰지 않는다(겹침만 피한다)
#   CRM_CI_LIVE_API_PORT 실서버 대조 api 호스트 포트 (기본 18090). 판정에 쓰지 않는다
#   CRM_CI_LIVE_API_URL  프론트 대조 테스트가 부를 api 주소 (기본 http://api:8000 — Compose 네트워크 안).
#                        실패 확인용으로 바꿀 수 있다(예: http://api:9 → 대조 단계 실패, 종료 코드 1)
#   CRM_CI_LIVE_TIMEOUT  migrate 종료·api 헬스 대기 상한 초 (기본 120)
#   CRM_CI_TEST_WORKERS  프론트 test 단계 Vitest 작업자 수 상한 (기본 3 — frontend/docs/test-load-stability.md)
#   CRM_CI_LIVE_WORKERS  실서버 대조 단계 Vitest 작업자 수 상한 (기본 4 — 한 api 컨테이너·db를 파일들이 동시에 두드리는 정도. 0 = 제한 없음.
#                        측정 근거: frontend/docs/test-load-stability.md)
#   CRM_CI_NODE_IMAGE    프론트엔드 검사 이미지 (기본 node:24.12.0-slim, frontend/README의 확인 버전)
#   CRM_CI_PLAYWRIGHT_IMAGE 화면 점검 이미지 (기본 mcr.microsoft.com/playwright:v1.65.1-noble — 태그는 @playwright/test 버전과 같게)
#   CRM_CI_SKIP_SCREEN_CHECKS 1이면 화면 점검을 건너뛴다(기본 0 = 실행). SUMMARY에 SKIP 표시
#   CRM_ENV_FILE         접속 정보 파일 (기본 .env, 없으면 .env.example)
#   CRM_KEEP=1           끝나도 컨테이너·볼륨을 남긴다(디버깅)
#   DOCKER_HOST          Docker 엔진 주소(필요한 환경만)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="${CRM_CI_PROJECT:-chz-crm-ci}"
LIVE_PROJECT="${PROJECT}-live"
NODE_IMAGE="${CRM_CI_NODE_IMAGE:-node:24.12.0-slim}"
FRONTEND_STEPS=(lint typecheck test check:api check:contrast build)
# 화면 점검(*-check) 목록은 frontend/scripts/run-checks.mjs 의 CHECKS 한 곳에만 있다(새 점검은 거기에만 더한다).
# Playwright 공식 이미지 — 태그는 frontend/package.json 의 @playwright/test 버전과 같게 유지한다(브라우저 리비전이 버전에 묶인다).
PLAYWRIGHT_IMAGE="${CRM_CI_PLAYWRIGHT_IMAGE:-mcr.microsoft.com/playwright:v1.65.1-noble}"
SKIP_SCREEN_CHECKS="${CRM_CI_SKIP_SCREEN_CHECKS:-0}"
LIVE_TEST_FILE="tests/live-backend.test.ts tests/live-customer-lookups.test.ts tests/live-opportunity.test.ts tests/live-lead.test.ts tests/live-activity.test.ts tests/live-task.test.ts tests/live-quotation.test.ts tests/live-quotation-flow.test.ts tests/live-dashboard.test.ts tests/live-admin.test.ts tests/live-integration.test.ts"  # 공백으로 구분한 파일
LIVE_SERIAL_TEST_FILE="tests/live-serial-dashboard.test.ts"  # 순차 그룹(위 파일들이 모두 끝난 뒤 혼자 — 전역 건수·total에 기대는 대조. frontend/docs/test-load-stability.md)
#: 프론트 실서버 대조 테스트 수 (frontend/tests/live-*.test.ts). 줄면 실패한다(늘리는 것은 자유).
LIVE_MIN_PASSED=229  # 128(기존) + 25(V9-FE 시스템 관리·감사, tests/live-admin.test.ts) + 1(상품 정렬 시험 — 전역 상품 수에 기대던 정렬 대조를 q로 좁힌 별도 시험으로) + 59(FE-live-load-stability: 한 시험이 여러 시나리오를 순서대로 하던 것을 시나리오별 시험으로 나눔, 대조 단언은 그대로 — 파일별 전→후: backend 32→37·customer-lookups 11→16·opportunity 11→17·lead 19→26·activity 15→24·task 15→22·quotation 12→22·quotation-flow 10→20·dashboard 3) = 기존 구성: 3(형식) + 5(FE-04 로그인·/auth/me·로그아웃·출처 확인) + 13(V1-FE 고객사·담당자 관리자 시험) + 9(V5-FE 상품 카탈로그) + 11(V1-FE-b 조회·소유자·이관·분류·담당자 비활성화) + 11(V3-FE 영업기회, tests/live-opportunity.test.ts) + 19(V2-FE Lead 상태 머신·전환, tests/live-lead.test.ts) + 2(V5-FE-b 단위·세율 조회, 상품 availableActions — tests/live-backend.test.ts) + 14(V4-FE 활동, tests/live-activity.test.ts) + 14(V4-FE Task, tests/live-task.test.ts) + 2(235b84c 단건 log-activity·add-task — live-activity·live-task 각 1) + 12(V6-FE-a 견적, tests/live-quotation.test.ts) + 10(V6-FE-b 전이·수락·승인함, tests/live-quotation-flow.test.ts) + 3(V8-FE 대시보드 집계, tests/live-dashboard.test.ts) + 16(V7-FE ERP 연동 요청 + 전달 Worker, tests/live-integration.test.ts — Worker 상태 변화 6·매핑 정정·재개 검증 5·매핑 정정→재개→성공 5)
LIVE_API_URL="${CRM_CI_LIVE_API_URL:-http://api:8000}"
LIVE_TIMEOUT="${CRM_CI_LIVE_TIMEOUT:-120}"
LIVE_WORKERS="${CRM_CI_LIVE_WORKERS:-4}"
case "$LIVE_WORKERS" in ''|*[!0-9]*) echo "CRM_CI_LIVE_WORKERS는 0 이상의 정수: $LIVE_WORKERS" >&2; exit 2 ;; esac
# shellcheck source=lib/compose.sh
source "$ROOT/scripts/lib/compose.sh"
compose_init
export CRM_DB_HOST_PORT="${CRM_CI_DB_HOST_PORT:-55439}"
FRONTEND_IMAGE="${CRM_IMAGE_PREFIX:-$PROJECT}-frontend:check"
frontend_image_state=""  # "" = 아직, ok, failed
SCREEN_IMAGE="${CRM_IMAGE_PREFIX:-$PROJECT}-frontend:screen"

live_cmd() {
  CRM_DB_HOST_PORT="${CRM_CI_LIVE_DB_PORT:-55440}" CRM_API_HOST_PORT="${CRM_CI_LIVE_API_PORT:-18090}" \
    compose_cmd_for "$LIVE_PROJECT" "$@"
}

live_cleanup() {
  if [ "${CRM_KEEP:-0}" = "1" ]; then
    echo "[live] CRM_KEEP=1 → 정리 생략. 정리: docker compose -p $LIVE_PROJECT down -v --remove-orphans"
  else
    live_cmd down -v --remove-orphans >/dev/null 2>&1 || true
  fi
}

cleanup() {
  live_cleanup
  compose_cleanup
}
trap cleanup EXIT

run_backend=1
run_frontend=1
run_live=1
run_screen=1
backend_args=()
if [ "$#" -gt 0 ]; then
  run_backend=0
  run_frontend=0
  run_live=0
  run_screen=0
  for a in "$@"; do
    case "$a" in
      frontend) run_frontend=1; run_screen=1 ;;
      screen) run_screen=1 ;;
      live) run_live=1 ;;
      *) backend_args+=("$a"); run_backend=1 ;;
    esac
  done
fi

declare -a SUMMARY=()
failed=0

build_frontend_image() {
  if [ -n "$frontend_image_state" ]; then
    [ "$frontend_image_state" = "ok" ]
    return
  fi
  echo "[ci] 프론트엔드 이미지 · $NODE_IMAGE 에서 npm ci"
  set +e
  printf '%s\n' \
    "FROM $NODE_IMAGE" \
    'WORKDIR /app' \
    'COPY package.json package-lock.json ./' \
    'RUN npm ci --no-audit --no-fund' \
    'COPY . .' \
    'COPY --from=backend_openapi openapi.json /backend/openapi/openapi.json' \
    'COPY --from=api_docs api-conventions.md /docs/architecture/api-conventions.md' |
    docker build -t "$FRONTEND_IMAGE" \
      --build-context backend_openapi="$ROOT/backend/openapi" \
      --build-context api_docs="$ROOT/docs/architecture" \
      -f - "$ROOT/frontend"
  local rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then frontend_image_state=ok; else frontend_image_state=failed; fi
  [ "$rc" -eq 0 ]
}

if [ "$run_backend" -eq 1 ]; then
  echo "[ci] 백엔드 · 프로젝트 $PROJECT · test 이미지 빌드"
  set +e
  compose_cmd --profile test build test &&
    compose_cmd --profile test run --rm test bash scripts/check-all.sh "${backend_args[@]}"
  rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then SUMMARY+=("PASS  backend"); else SUMMARY+=("FAIL  backend (exit $rc)"); failed=1; fi
fi

if [ "$run_frontend" -eq 1 ]; then
  if ! build_frontend_image; then
    SUMMARY+=("FAIL  frontend: 이미지 빌드(npm ci)")
    failed=1
  else
    for step in "${FRONTEND_STEPS[@]}"; do
      echo
      echo "=================================================================== [frontend:$step] npm run $step"
      set +e
      # test 단계만 Vitest 작업자 수에 상한을 둔다(컨테이너는 호스트 코어를 전부 보고 파일마다 작업자를 띄워, 다른 compose 프로젝트가 같이 돌면 CPU가 모자라 5초 제한 근처 테스트가 번갈아 시간 초과였다). 근거·측정표: frontend/docs/test-load-stability.md
      step_args=()
      if [ "$step" = "test" ]; then step_args=(-- "--maxWorkers=${CRM_CI_TEST_WORKERS:-3}"); fi
      docker run --rm "$FRONTEND_IMAGE" npm run "$step" "${step_args[@]}"
      rc=$?
      set -e
      if [ "$rc" -eq 0 ]; then SUMMARY+=("PASS  frontend:$step"); else SUMMARY+=("FAIL  frontend:$step (exit $rc)"); failed=1; fi
    done
  fi
fi

# ------------------------------------------------------------------ 화면 점검 (frontend/scripts/run-checks.mjs)

build_screen_image() {
  echo "[ci] 화면 점검 이미지 · $PLAYWRIGHT_IMAGE 에서 npm ci"
  printf '%s\n' \
    "FROM $PLAYWRIGHT_IMAGE" \
    'WORKDIR /app' \
    'COPY package.json package-lock.json ./' \
    'RUN npm ci --no-audit --no-fund' \
    'COPY . .' \
    'COPY --from=mockups . /mockups' |
    docker build -t "$SCREEN_IMAGE" \
      --build-context mockups="$ROOT/mockups" \
      -f - "$ROOT/frontend"
}

# 점검은 docs/·스크린샷을 덮어쓰지만 일회용 컨테이너(이미지 사본) 안이라 작업 트리는 그대로다. 포트도 컨테이너 안(vite preview 4793~)이라 다른 ci.sh와 겹치지 않는다.
if [ "$run_screen" -eq 1 ]; then
  if [ "$SKIP_SCREEN_CHECKS" = "1" ]; then
    echo
    echo "[ci] 화면 점검 건너뜀 (CRM_CI_SKIP_SCREEN_CHECKS=1)"
    SUMMARY+=("SKIP  frontend:screen-checks (CRM_CI_SKIP_SCREEN_CHECKS=1)")
  else
    echo
    echo "=================================================================== [frontend:screen-checks] npm run checks ($PLAYWRIGHT_IMAGE)"
    screen_log="$(mktemp "${TMPDIR:-/tmp}/${PROJECT}-screen.XXXXXX")"
    screen_start=$SECONDS
    set +e
    build_screen_image
    rc=$?
    if [ "$rc" -ne 0 ]; then
      SUMMARY+=("FAIL  frontend:screen-checks: 이미지 빌드(npm ci)")
      failed=1
    else
      # 결과 줄은 전체 로그에도 그대로 남는다. 출력은 그대로 보이고 파일에도 복사한다.
      docker run --rm --init --shm-size=1g "$SCREEN_IMAGE" npm run checks 2>&1 | tee "$screen_log"
      rc=${PIPESTATUS[0]}
      found=0
      while read -r _ _ verdict name took; do
        found=$((found + 1))
        if [ "$verdict" = "PASS" ]; then SUMMARY+=("PASS  frontend:$name ($took)"); else SUMMARY+=("FAIL  frontend:$name ($took)"); failed=1; fi
      done < <(grep '^\[checks\] RESULT ' "$screen_log")
      if [ "$rc" -ne 0 ]; then
        failed=1
        # 결과 줄이 없거나(시작 전 실패: 점검 목록 불일치·브라우저 없음·build 실패) 종료 코드가 0이 아닌데 FAIL 줄이 없으면 별도로 표시
        if ! grep -q '^\[checks\] RESULT FAIL ' "$screen_log"; then SUMMARY+=("FAIL  frontend:screen-checks (exit $rc, 점검 시작 전 실패)"); fi
      elif [ "$found" -eq 0 ]; then
        SUMMARY+=("FAIL  frontend:screen-checks (결과 줄 없음)")
        failed=1
      fi
      SUMMARY+=("INFO  frontend:screen-checks 소요 $((SECONDS - screen_start))s (이미지 빌드 포함)")
    fi
    set -e
    rm -f "$screen_log"
  fi
fi

# ------------------------------------------------------------------ 실서버 대조 (live)

live_wait() {  # live_wait <설명> <명령...>: LIVE_TIMEOUT초 안에 성공할 때까지 1초 간격 재시도
  local what="$1"
  shift
  local deadline=$((SECONDS + LIVE_TIMEOUT))
  until "$@" >/dev/null 2>&1; do
    if [ "$SECONDS" -ge "$deadline" ]; then
      echo "[live] 시간 초과: $what (${LIVE_TIMEOUT}s)" >&2
      return 1
    fi
    sleep 1
  done
}

live_migrate_exited() {
  [ "$(docker inspect -f '{{.State.Status}}' "$1")" = "exited" ]
}

LIVE_HEALTH_PY='import json, urllib.request as u
r = u.urlopen("http://127.0.0.1:8000/api/v1/health", timeout=3)
raise SystemExit(0 if r.status == 200 and json.load(r) == {"status": "ok", "database": "ok"} else 1)'

live_health_ok() {
  live_cmd exec -T api python -c "$LIVE_HEALTH_PY"
}

# 성공 여부를 판정한다(반환 0 = 통과). 출력은 그대로 보인다.
live_worker_running() {
  [ "$(live_cmd ps -q --status running worker | wc -l)" -ge 1 ]
}

live_stage() {
  echo "[live] 프로젝트 $LIVE_PROJECT · 이전 자원 삭제(빈 볼륨에서 시작)"
  live_cmd down -v --remove-orphans >/dev/null 2>&1 || true
  if docker volume inspect "${LIVE_PROJECT}_db-data" >/dev/null 2>&1; then
    echo "[live] 이전 볼륨이 남아 있다: ${LIVE_PROJECT}_db-data" >&2
    return 1
  fi
  build_frontend_image || { echo "[live] 프론트 이미지 빌드 실패" >&2; return 1; }

  echo "[live] 1. 백엔드 이미지 빌드·db·migrate 기동"
  live_cmd build migrate || return 1
  live_cmd up -d db migrate || return 1
  local migrate_id
  migrate_id="$(live_cmd ps -a -q migrate)"
  [ -n "$migrate_id" ] || { echo "[live] migrate 컨테이너가 없다" >&2; return 1; }
  live_wait "migrate 종료" live_migrate_exited "$migrate_id" || return 1
  local migrate_rc
  migrate_rc="$(docker inspect -f '{{.State.ExitCode}}' "$migrate_id")"
  if [ "$migrate_rc" != "0" ]; then
    echo "[live] migrate 종료 코드 $migrate_rc" >&2
    live_cmd logs --tail 40 migrate >&2 || true
    return 1
  fi

  # backend/README "시드 절차"와 같은 명령·같은 순서(별도 provisioning 단계 없음 — 오너 절차와 달라 결함을 가리지 않게).
  echo "[live] 2. 시드(README 절차): provisioning admin(기업 + 기준 정보 + 역할 + 최초 관리자) → provisioning dev-users"
  local admin_password
  admin_password="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"  # 실행마다 새 값, 출력하지 않는다
  CRM_SEED_ADMIN_PASSWORD="$admin_password" live_cmd run --rm -T \
    -e CRM_SEED_ADMIN_EMAIL=ci-admin@example.invalid -e CRM_SEED_ADMIN_PASSWORD \
    -e CRM_SEED_COMPANY_NAME="CI 가상기업" \
    migrate python -m chz_crm.provisioning admin || return 1
  # 개발·CI 전용 역할별 사용자 3종(SALES_REP·SALES_MANAGER·INTEGRATION_OPERATOR). 두 번 돌려 재실행 무중복도 확인한다.
  local dev_password
  dev_password="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"
  for _ in 1 2; do
    CRM_SEED_DEV_PASSWORD="$dev_password" live_cmd run --rm -T \
      -e CRM_SEED_ADMIN_EMAIL=ci-admin@example.invalid -e CRM_SEED_DEV_PASSWORD \
      migrate python -m chz_crm.provisioning dev-users || return 1
  done

  echo "[live] 3. api 기동·헬스 대기"
  live_cmd up -d --no-deps api || { live_cmd logs --tail 40 api >&2 || true; return 1; }
  live_wait "api 헬스 200" live_health_ok || { live_cmd logs --tail 40 api >&2 || true; return 1; }
  # 전달 Worker(V7): compose의 기존 worker 서비스(같은 이미지, `python -m chz_crm.worker`, crm_worker 역할). 설정은 기본값(CRM_ERP_ADAPTER=mock, 시나리오 ACCEPT).
  # 헬스 엔드포인트가 없어 컨테이너가 떠 있는지로 확인하고, 실제 전달은 tests/live-integration.test.ts가 상태 변화로 확인한다.
  live_cmd up -d --no-deps worker || { live_cmd logs --tail 40 worker >&2 || true; return 1; }
  live_wait "worker 컨테이너 기동" live_worker_running || { live_cmd logs --tail 60 worker >&2 || true; return 1; }

  echo "[live] 4. 프론트 실서버 대조 테스트 ($LIVE_TEST_FILE, CRM_LIVE_API=$LIVE_API_URL)"
  # 건너뛴 테스트·통과 수 부족도 실패: vitest JSON 결과로 판정한다(건너뛰기 조건이 다시 켜지면 잡힌다).
  # shellcheck disable=SC2016  # $… 는 컨테이너 안 sh에서 펼친다
  # FE-04: 시드 관리자로 로그인 대조. 비밀번호는 프로세스 인자에 싣지 않고 환경 변수로만 넘긴다(출력하지 않는다).
  CRM_LIVE_DEV_PASSWORD="$dev_password" CRM_LIVE_ADMIN_PASSWORD="$admin_password" docker run --rm --network "${LIVE_PROJECT}_default" -e CRM_LIVE_API="$LIVE_API_URL" \
    -e CRM_LIVE_ADMIN_EMAIL=ci-admin@example.invalid -e CRM_LIVE_ADMIN_PASSWORD -e CRM_LIVE_DEV_PASSWORD \
    -e LIVE_MIN_PASSED="$LIVE_MIN_PASSED" -e LIVE_WORKERS="$LIVE_WORKERS" -e LIVE_SERIAL_FILES="$LIVE_SERIAL_TEST_FILE" "$FRONTEND_IMAGE" sh -c '
      # 작업자 수 상한: 파일 9개가 한 api·db를 코어 수만큼 동시에 두드려 부하 때 5초 제한을 넘던 것을 막는다(0 = 제한 없음). 직접 vitest를 돌릴 때의 기본값은 그대로
      workers=""
      [ "$LIVE_WORKERS" -gt 0 ] && workers="--maxWorkers=$LIVE_WORKERS"
      npx vitest run "$@" $workers --reporter=default --reporter=json --outputFile.json=/tmp/live.json
      rc=$?
      # 순차 그룹: 같은 실행의 다른 파일이 동시에 데이터를 만들면 어긋나는(전역 건수·total에 기대는) 대조는 위가 모두 끝난 뒤 혼자 돌린다
      npx vitest run $LIVE_SERIAL_FILES --reporter=default --reporter=json --outputFile.json=/tmp/live-serial.json
      rc2=$?
      node -e "
        const rs = [\"/tmp/live.json\", \"/tmp/live-serial.json\"].map((p) => require(p));
        const min = Number(process.env.LIVE_MIN_PASSED);
        const sum = (k) => rs.reduce((t, r) => t + r[k], 0);
        // 재발 때 바로 원인을 보도록 테스트별 소요(본문, 훅 제외)와 파일별 소요(훅 포함)를 남긴다
        const all = [];
        const files = [];
        for (const r of rs) for (const f of r.testResults) {
          files.push(f.name.split(\"/\").pop() + \" \" + Math.round(f.endTime - f.startTime));
          for (const a of f.assertionResults) all.push([Math.round(a.duration || 0), f.name.split(\"/\").pop(), a.title.slice(0, 60)]);
        }
        all.sort((x, y) => y[0] - x[0]);
        console.log(\"[live] 작업자 상한 \" + (process.env.LIVE_WORKERS === \"0\" ? \"없음\" : process.env.LIVE_WORKERS) + \" · 가장 느린 테스트 본문 8개(ms, 제한 5000):\");
        for (const [d, f, t] of all.slice(0, 8)) console.log(\"  \" + d + \" \" + f + \" :: \" + t);
        console.log(\"[live] 파일별 소요(ms, 훅 포함): \" + files.join(\" · \"));
        console.log(\"[live] 통과 \" + sum(\"numPassedTests\") + \" · 실패 \" + sum(\"numFailedTests\") + \" · 건너뜀 \" + (sum(\"numPendingTests\") + sum(\"numTodoTests\")) + \" (최소 통과 \" + min + \")\");
        process.exit(rs.every((r) => r.success) && sum(\"numFailedTests\") === 0 && sum(\"numPendingTests\") === 0 && sum(\"numTodoTests\") === 0 && sum(\"numPassedTests\") >= min ? 0 : 1);
      " || exit 1
      [ "$rc" -ne 0 ] && exit "$rc"
      exit "$rc2"
    ' _ $LIVE_TEST_FILE
}

if [ "$run_live" -eq 1 ]; then
  echo
  echo "=================================================================== [live] 실서버 대조 (api + worker + db)"
  live_start=$SECONDS
  rc=0
  live_stage || rc=$?  # 검사 문맥으로 불러 단계 안의 실패가 스크립트를 끝내지 않게 한다
  live_took=$((SECONDS - live_start))
  if [ "$rc" -ne 0 ]; then
    echo "[live] ---- 서비스 상태" >&2
    live_cmd ps -a >&2 || true
    echo "[live] ---- worker 로그(마지막 60줄)" >&2
    live_cmd logs --tail 60 worker >&2 || true
    echo "[live] ---- api 로그(마지막 40줄)" >&2
    live_cmd logs --tail 40 api >&2 || true
  fi
  live_cleanup
  if [ "$rc" -eq 0 ]; then
    SUMMARY+=("PASS  live-contract (${live_took}s)")
  else
    SUMMARY+=("FAIL  live-contract (exit $rc, ${live_took}s)")
    failed=1
  fi
fi

echo
echo "=================================================================== [ci] 요약"
printf '%s\n' "${SUMMARY[@]}"
if [ "$failed" -ne 0 ]; then
  echo "[ci] 결과: 실패"
  exit 1
fi
echo "[ci] 결과: 통과"
