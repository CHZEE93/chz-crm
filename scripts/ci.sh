#!/usr/bin/env bash
# 한 명령 전체 검증 (F-09, architecture §7, 실행 계획 완료 기준). 원격 CI가 없어서 이 스크립트가 CI 역할을 한다.
#
#   bash scripts/ci.sh                     # 전체
#   bash scripts/ci.sh mypy pytest         # 백엔드 일부 단계만 (backend/scripts/check-all.sh 의 단계 이름)
#   bash scripts/ci.sh frontend            # 프론트엔드만
#
# 백엔드 (backend/scripts/check-all.sh): ruff, ruff format --check, mypy, import-linter, 업무 시각 검사,
#   float 검사, OpenAPI 변경 검출, 마이그레이션 검사, pytest(실제 PostgreSQL).
#   작업 트리로 test 이미지를 빌드 → 격리된 Compose 프로젝트에서 db를 띄우고 test 컨테이너에서 실행 → 정리.
# 프론트엔드: node 이미지에서 npm ci 후 FRONTEND_STEPS(lint, typecheck, test, check:api, build) 실행.
#   이미지에는 frontend/ 와 함께 계약 원천을 저장소와 같은 상대 경로로 넣는다(FE-03b):
#   /backend/openapi/openapi.json (check:api — 생성 타입 diff), /backend/src·/docs/architecture/api-conventions.md
#   (tests/error-catalog.test.ts — 오류 코드 매핑표 동기화). BuildKit 이름 있는 빌드 컨텍스트(--build-context).
#   대비 검사(FE-05)가 npm 스크립트로 생기면 FRONTEND_STEPS에 추가한다.
#
# 한 단계라도 실패하면 종료 코드 1. 실패해도 나머지 단계(백엔드 → 프론트엔드)는 끝까지 돈다.
#
# 환경 변수:
#   CRM_CI_PROJECT       Compose 프로젝트 이름 (기본 chz-crm-ci). 동시에 돌리려면 서로 다르게.
#   CRM_IMAGE_PREFIX     이미지 이름 접두사 (기본: 프로젝트 이름) → <접두사>-backend:test, <접두사>-frontend:check
#   CRM_CI_DB_HOST_PORT  db가 게시할 호스트 포트 (기본 55439). 검증 자체는 호스트 포트를 쓰지 않는다.
#   CRM_CI_NODE_IMAGE    프론트엔드 검사 이미지 (기본 node:24.12.0-slim, frontend/README의 확인 버전)
#   CRM_ENV_FILE         접속 정보 파일 (기본 .env, 없으면 .env.example)
#   CRM_KEEP=1           끝나도 컨테이너·볼륨을 남긴다(디버깅)
#   DOCKER_HOST          Docker 엔진 주소(필요한 환경만)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="${CRM_CI_PROJECT:-chz-crm-ci}"
NODE_IMAGE="${CRM_CI_NODE_IMAGE:-node:24.12.0-slim}"
FRONTEND_STEPS=(lint typecheck test check:api build)
# shellcheck source=lib/compose.sh
source "$ROOT/scripts/lib/compose.sh"
compose_init
export CRM_DB_HOST_PORT="${CRM_CI_DB_HOST_PORT:-55439}"
trap compose_cleanup EXIT

run_backend=1
run_frontend=1
backend_args=()
if [ "$#" -gt 0 ]; then
  run_backend=0
  run_frontend=0
  for a in "$@"; do
    if [ "$a" = "frontend" ]; then run_frontend=1; else backend_args+=("$a"); run_backend=1; fi
  done
fi

declare -a SUMMARY=()
failed=0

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
  echo "[ci] 프론트엔드 · $NODE_IMAGE 에서 npm ci"
  image="${CRM_IMAGE_PREFIX:-$PROJECT}-frontend:check"
  set +e
  printf '%s\n' \
    "FROM $NODE_IMAGE" \
    'WORKDIR /app' \
    'COPY package.json package-lock.json ./' \
    'RUN npm ci --no-audit --no-fund' \
    'COPY . .' \
    'COPY --from=backend_openapi openapi.json /backend/openapi/openapi.json' \
    'COPY --from=backend_src . /backend/src' \
    'COPY --from=api_docs api-conventions.md /docs/architecture/api-conventions.md' |
    docker build -t "$image" \
      --build-context backend_openapi="$ROOT/backend/openapi" \
      --build-context backend_src="$ROOT/backend/src" \
      --build-context api_docs="$ROOT/docs/architecture" \
      -f - "$ROOT/frontend"
  rc=$?
  set -e
  if [ "$rc" -ne 0 ]; then
    SUMMARY+=("FAIL  frontend: 이미지 빌드(npm ci) (exit $rc)")
    failed=1
  else
    for step in "${FRONTEND_STEPS[@]}"; do
      echo
      echo "=================================================================== [frontend:$step] npm run $step"
      set +e
      docker run --rm "$image" npm run "$step"
      rc=$?
      set -e
      if [ "$rc" -eq 0 ]; then SUMMARY+=("PASS  frontend:$step"); else SUMMARY+=("FAIL  frontend:$step (exit $rc)"); failed=1; fi
    done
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
