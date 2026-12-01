#!/usr/bin/env bash
# 백엔드 전체 검증 (F-09, architecture §7 CI). backend/ 의 의존성이 설치된 환경에서 실행한다.
#
#   bash scripts/check-all.sh              # 전체
#   bash scripts/check-all.sh ruff mypy    # 일부 단계만
#
# 단계: ruff, ruff-format, mypy, import-linter, business-time, raw-sql, float, openapi, migrations, pytest
# (migrations는 F-02 기업 테이블 규약·F-03 RLS 메타 검사(rls_check)를 함께 돈다)
# migrations·pytest는 실제 PostgreSQL이 필요하다(CRM_TEST_DB_HOST/PORT/ADMIN_USER/ADMIN_PASSWORD/ADMIN_DB).
# 한 단계가 실패해도 나머지를 끝까지 돌리고 요약을 낸 뒤, 하나라도 실패했으면 종료 코드 1.
# 호스트에서 Compose로 한 번에 돌리려면 저장소 루트의 scripts/ci.sh.
set -uo pipefail
cd "$(dirname "$0")/.."

ALL_STEPS=(ruff ruff-format mypy import-linter business-time raw-sql float openapi migrations pytest)

step_command() {
  case "$1" in
    ruff)          echo "ruff check ." ;;
    ruff-format)   echo "ruff format --check ." ;;
    mypy)          echo "mypy" ;;
    import-linter) echo "lint-imports --no-cache --no-logo" ;;
    business-time) echo "python -m chz_crm.devtools.business_time_check" ;;
    raw-sql)       echo "python -m chz_crm.devtools.raw_sql_check" ;;
    float)         echo "python -m chz_crm.devtools.float_check" ;;
    openapi)       echo "python -m chz_crm.devtools.openapi_check" ;;
    migrations)    echo "python -m chz_crm.devtools.migrations_check" ;;
    pytest)        echo "pytest -p no:cacheprovider" ;;
    *)             return 1 ;;
  esac
}

if [ "$#" -gt 0 ]; then STEPS=("$@"); else STEPS=("${ALL_STEPS[@]}"); fi
for s in "${STEPS[@]}"; do
  if ! step_command "$s" >/dev/null; then
    echo "알 수 없는 단계: $s (가능: ${ALL_STEPS[*]})" >&2
    exit 2
  fi
done

declare -a SUMMARY=()
failed=0
for s in "${STEPS[@]}"; do
  cmd=$(step_command "$s")
  echo
  echo "=================================================================== [$s] $cmd"
  start=$SECONDS
  # shellcheck disable=SC2086  # 명령 문자열을 단어로 나눠 실행한다(고정 문자열)
  $cmd
  rc=$?
  took=$((SECONDS - start))
  if [ "$rc" -eq 0 ]; then
    SUMMARY+=("PASS  ${s} (${took}s)")
  else
    SUMMARY+=("FAIL  ${s} (exit ${rc}, ${took}s)")
    failed=1
  fi
done

echo
echo "=================================================================== 요약"
printf '%s\n' "${SUMMARY[@]}"
if [ "$failed" -ne 0 ]; then
  echo "결과: 실패"
  exit 1
fi
echo "결과: 통과"
