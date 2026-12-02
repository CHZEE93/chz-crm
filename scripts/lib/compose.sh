# shellcheck shell=bash
# scripts/ci.sh · scripts/compose-smoke.sh 공통: 프로젝트 이름별로 격리된 docker compose 호출.
#
# - compose.yaml의 이미지 이름(chz-crm-backend:dev/test)은 고정이라 여러 실행이 같은 이미지를 덮어쓴다.
#   실행마다 덮어쓰기 파일을 만들어 이미지 이름을 `<접두사>-backend:dev/test`로 바꾼다(compose.yaml은 그대로).
#   접두사는 CRM_IMAGE_PREFIX, 없으면 Compose 프로젝트 이름. `chz-crm`(compose.yaml 기본 태그와 겹침)은 거부한다.
# - 접속 정보는 CRM_ENV_FILE(기본 .env). 없으면 .env.example(로컬 자리표시자)을 쓴다.
# - DOCKER_HOST 등 Docker 접속 설정은 환경에서 받는다(하드코딩하지 않는다).
#
# 사용: ROOT, PROJECT를 정한 뒤 `compose_init`, 이후 `compose_cmd <docker compose 인자...>`.

: "${ROOT:?ROOT must be set}"
: "${PROJECT:?PROJECT must be set}"

compose_init() {
  if [[ ! "$PROJECT" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
    echo "프로젝트 이름은 소문자·숫자·-·_ 만: $PROJECT" >&2
    return 2
  fi
  case "$PROJECT" in
    chz-crm | chz-crm-f02)
      echo "다른 작업이 쓰는 프로젝트 이름이다: $PROJECT (다른 이름을 지정한다)" >&2
      return 2
      ;;
  esac
  if [ "${CRM_IMAGE_PREFIX:-$PROJECT}" = "chz-crm" ] || [[ ! "${CRM_IMAGE_PREFIX:-$PROJECT}" =~ ^[a-z0-9][a-z0-9_.-]*$ ]]; then
    echo "이미지 접두사로 쓸 수 없다: ${CRM_IMAGE_PREFIX:-$PROJECT}" >&2
    return 2
  fi
  ENV_FILE="${CRM_ENV_FILE:-$ROOT/.env}"
  if [ ! -f "$ENV_FILE" ]; then
    echo "[compose] $ENV_FILE 없음 → $ROOT/.env.example(로컬 자리표시자) 사용"
    ENV_FILE="$ROOT/.env.example"
  fi
  OVERRIDE_FILE="$(mktemp "${TMPDIR:-/tmp}/${PROJECT}-compose.XXXXXX")"
  local image="${CRM_IMAGE_PREFIX:-$PROJECT}-backend"
  {
    echo "services:"
    echo "  migrate: { image: \"${image}:dev\" }"
    echo "  api: { image: \"${image}:dev\" }"
    echo "  worker: { image: \"${image}:dev\" }"
    echo "  test: { image: \"${image}:test\" }"
  } >"$OVERRIDE_FILE"
  export ENV_FILE OVERRIDE_FILE
}

compose_cmd() {
  compose_cmd_for "$PROJECT" "$@"
}

# compose_cmd_for <프로젝트> <docker compose 인자...>: 같은 이미지 이름·접속 정보로 다른 Compose 프로젝트
# (격리된 컨테이너·네트워크·볼륨)를 다룬다. scripts/ci.sh의 실서버 대조 단계가 쓴다.
compose_cmd_for() {
  local project="$1"
  shift
  docker compose -p "$project" --project-directory "$ROOT" \
    -f "$ROOT/compose.yaml" -f "$OVERRIDE_FILE" --env-file "$ENV_FILE" "$@"
}

compose_cleanup() {
  if [ "${CRM_KEEP:-0}" = "1" ]; then
    echo "[compose] CRM_KEEP=1 → 정리 생략. 정리: docker compose -p $PROJECT down -v --remove-orphans"
  else
    echo "[compose] 정리: 프로젝트 $PROJECT 의 컨테이너·네트워크·볼륨 삭제"
    compose_cmd --profile test down -v --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -f "$OVERRIDE_FILE"
}
