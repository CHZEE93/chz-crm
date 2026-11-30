#!/usr/bin/env bash
# Compose 기동 스모크 테스트 (F-09). F-01에서 수동으로 확인한 절차(인수 조건 1, T-4)를 자동화한다.
#
#   bash scripts/compose-smoke.sh
#
# 1. 빈 볼륨에서 기동: 같은 프로젝트의 이전 컨테이너·볼륨을 먼저 지우고 db·migrate·api·worker(N개)를 띄운다
# 2. migrate(일회성)가 종료 코드 0으로 끝났고 alembic_version이 기록되었는지
# 3. GET /api/v1/health 가 200 {"status":"ok","database":"ok"} 인지 (api 컨테이너 안에서 호출해 판정,
#    호스트 포트로도 닿으면 참고로 표시)
# 4. Worker 중 리더가 정확히 1개인지 (DB의 리더 잠금 보유 세션 수 + 각 Worker 로그의 리더·대기 표시)
# 5. 정리 (CRM_KEEP=1이면 남긴다)
#
# 환경 변수:
#   CRM_SMOKE_PROJECT   Compose 프로젝트 이름 (기본 chz-crm-smoke)
#   CRM_SMOKE_API_PORT  api 호스트 포트 (기본 18080)
#   CRM_SMOKE_DB_PORT   db 호스트 포트 (기본 55438)
#   CRM_SMOKE_WORKERS   Worker 수 (기본 2. 2 이상이어야 "리더 1개"가 의미 있다)
#   CRM_SMOKE_TIMEOUT   각 대기의 상한 초 (기본 90)
#   CRM_IMAGE_PREFIX    이미지 이름 접두사 (기본: 프로젝트 이름) → <접두사>-backend:dev
#   CRM_ENV_FILE, CRM_KEEP, DOCKER_HOST  — scripts/ci.sh와 같다
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT="${CRM_SMOKE_PROJECT:-chz-crm-smoke}"
WORKERS="${CRM_SMOKE_WORKERS:-2}"
TIMEOUT="${CRM_SMOKE_TIMEOUT:-90}"
# shellcheck source=lib/compose.sh
source "$ROOT/scripts/lib/compose.sh"
compose_init
export CRM_API_HOST_PORT="${CRM_SMOKE_API_PORT:-18080}"
export CRM_DB_HOST_PORT="${CRM_SMOKE_DB_PORT:-55438}"

fail() {
  echo "[smoke] 실패: $*" >&2
  echo "[smoke] ---- 서비스 상태" >&2
  compose_cmd ps -a >&2 || true
  echo "[smoke] ---- 최근 로그" >&2
  compose_cmd logs --tail 30 >&2 || true
  exit 1
}

# wait_until <설명> <명령...>: TIMEOUT초 안에 명령(함수 가능)이 성공할 때까지 1초 간격으로 다시 시도
wait_until() {
  local what="$1"
  shift
  local deadline=$((SECONDS + TIMEOUT))
  until "$@" >/dev/null 2>&1; do
    if [ "$SECONDS" -ge "$deadline" ]; then fail "$what (${TIMEOUT}s 초과)"; fi
    sleep 1
  done
}

psql_db() {
  # shellcheck disable=SC2016  # $POSTGRES_* 는 db 컨테이너 안에서 펼친다
  compose_cmd exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "$1"' _ "$1"
}

migrate_exited() {
  [ "$(docker inspect -f '{{.State.Status}}' "$migrate_id")" = "exited" ]
}

HEALTH_PY='import json, urllib.request as u
r = u.urlopen("http://127.0.0.1:8000/api/v1/health", timeout=3)
b = json.load(r)
print(r.status, json.dumps(b, sort_keys=True))
raise SystemExit(0 if r.status == 200 and b == {"status": "ok", "database": "ok"} else 1)'

health_ok() {
  compose_cmd exec -T api python -c "$HEALTH_PY"
}

LEADER_SQL="SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
 WHERE l.locktype = 'advisory' AND l.granted AND a.application_name = 'crm-worker-leader'"

worker_logs_count() {  # worker_logs_count <이벤트 이름>: 그 이벤트를 로그에 남긴 worker 컨테이너 수
  local n=0 id
  for id in $(compose_cmd ps -q worker); do
    if docker logs "$id" 2>&1 | grep -q "\"$1\""; then n=$((n + 1)); fi
  done
  echo "$n"
}

leader_settled() {
  [ "$(psql_db "$LEADER_SQL")" = "1" ] &&
    [ "$(worker_logs_count worker.leader.standby)" = "$((WORKERS - 1))" ]
}

echo "[smoke] 프로젝트 $PROJECT · 이전 자원 삭제(빈 볼륨에서 시작)"
compose_cmd --profile test down -v --remove-orphans >/dev/null 2>&1 || true
trap compose_cleanup EXIT
if [ -n "$(compose_cmd ps -a -q)" ]; then fail "이전 컨테이너가 남아 있다"; fi
if docker volume inspect "${PROJECT}_db-data" >/dev/null 2>&1; then fail "이전 볼륨이 남아 있다"; fi

echo "[smoke] 1. 빌드·기동 (worker ${WORKERS}개)"
compose_cmd build migrate
if ! compose_cmd up -d --scale "worker=${WORKERS}" db migrate api worker; then
  # migrate가 실패하면 api·worker가 뜨지 않아 up이 실패한다. 원인은 아래 단계에서 판정해 알린다.
  echo "[smoke]    docker compose up 실패 — 원인 확인 계속"
fi

echo "[smoke] 2. 마이그레이션"
migrate_id="$(compose_cmd ps -a -q migrate)"
[ -n "$migrate_id" ] || fail "migrate 컨테이너가 없다"
wait_until "migrate 종료 대기" migrate_exited
migrate_rc="$(docker inspect -f '{{.State.ExitCode}}' "$migrate_id")"
[ "$migrate_rc" = "0" ] || fail "migrate 종료 코드 $migrate_rc"
version="$(psql_db 'SELECT version_num FROM alembic_version')"
[ -n "$version" ] || fail "alembic_version이 비어 있다"
echo "[smoke]    migrate 종료 코드 0, alembic_version=$version"

echo "[smoke] 3. 헬스 체크"
wait_until "api 헬스 200 대기" health_ok
echo "[smoke]    api 컨테이너 안: $(health_ok)"
if command -v curl >/dev/null 2>&1; then
  if host_out="$(curl -sS -m 3 -w ' HTTP %{http_code}' "http://127.0.0.1:${CRM_API_HOST_PORT}/api/v1/health" 2>&1)"; then
    echo "[smoke]    호스트 127.0.0.1:${CRM_API_HOST_PORT}: $host_out"
  else
    echo "[smoke]    호스트 포트로는 닿지 않음(참고, 판정에 쓰지 않음): $host_out"
  fi
fi

echo "[smoke] 4. Worker 리더"
wait_until "리더 1개·대기 $((WORKERS - 1))개 대기" leader_settled
running="$(compose_cmd ps -q worker | wc -l | tr -d ' ')"
leaders_db="$(psql_db "$LEADER_SQL")"
acquired="$(worker_logs_count worker.leader.acquired)"
standby="$(worker_logs_count worker.leader.standby)"
echo "[smoke]    실행 중 worker=$running, DB 리더 잠금 보유 세션=$leaders_db, 로그: 리더=$acquired 대기=$standby"
[ "$running" = "$WORKERS" ] || fail "실행 중 worker가 ${WORKERS}개가 아니다: $running"
[ "$leaders_db" = "1" ] || fail "DB 리더 잠금 보유 세션이 1이 아니다: $leaders_db"
[ "$acquired" = "1" ] || fail "리더 획득 로그를 남긴 worker가 1개가 아니다: $acquired"
[ "$standby" = "$((WORKERS - 1))" ] || fail "대기 로그를 남긴 worker가 $((WORKERS - 1))개가 아니다: $standby"

echo "[smoke] 통과"
