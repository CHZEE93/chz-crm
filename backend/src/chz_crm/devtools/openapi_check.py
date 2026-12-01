"""OpenAPI 변경 검출 (architecture §7 CI, F-09 인수 조건 3).

현재 앱의 OpenAPI 문서를 산출해 저장소의 기준 스냅샷(`backend/openapi/openapi.json`)과 비교한다.
다르면 unified diff를 보여 주고 종료 코드 1. API를 일부러 바꿨다면 기준을 갱신해 같은 커밋에 넣는다.

- 비교:   `python -m chz_crm.devtools.openapi_check`
- 갱신:   `python -m chz_crm.devtools.openapi_check --update`
- 다른 기준 파일: `--snapshot <경로>`
- 컨테이너에서 산출해 저장소 파일로 받기(bash, 저장소 루트):
  `docker compose --profile test run --rm -T test python -m chz_crm.devtools.openapi_check --print
  > backend/openapi/openapi.json`

DB에 접속하지 않는다(엔진만 만들고 연결하지 않음). 접속 정보 자리에는 쓰이지 않는 값을 넣는다.
"""

from __future__ import annotations

import argparse
import difflib
import json
import sys
from pathlib import Path
from typing import Any

from pydantic import SecretStr

from chz_crm.main import create_app
from chz_crm.shared.config import Settings

BACKEND_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_SNAPSHOT = BACKEND_ROOT / "openapi" / "openapi.json"


def current_schema() -> dict[str, Any]:
    settings = Settings(
        env="test",
        db_host="openapi-export.invalid",
        db_name="unused",
        db_user="unused",
        db_password=SecretStr("unused-not-a-secret"),
        # 스키마 생성 전용 자리표시(로그인 실패 제한 키는 API 시작 조건, F-04). 실제 키 아님
        login_throttle_key=SecretStr("openapi-export-placeholder-not-a-secret-0000"),
    )
    app = create_app(settings, configure_logs=False)
    try:
        return app.openapi()
    finally:
        app.state.database.dispose()


def render(schema: dict[str, Any]) -> str:
    """키 정렬·들여쓰기 고정. 줄 단위 diff가 읽히게 한다."""
    return json.dumps(schema, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def diff(expected: str, actual: str, snapshot: Path) -> list[str]:
    return list(
        difflib.unified_diff(
            expected.splitlines(keepends=True),
            actual.splitlines(keepends=True),
            fromfile=f"{snapshot} (기준)",
            tofile="현재 앱",
        )
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m chz_crm.devtools.openapi_check")
    parser.add_argument("--update", action="store_true", help="기준 스냅샷을 현재 스키마로 갱신")
    parser.add_argument("--snapshot", type=Path, default=DEFAULT_SNAPSHOT)
    parser.add_argument(
        "--print",
        action="store_true",
        help="현재 스키마를 표준 출력으로 (컨테이너 밖 파일로 받을 때)",
    )
    args = parser.parse_args(argv)
    snapshot: Path = args.snapshot
    actual = render(current_schema())

    if args.print:
        sys.stdout.write(actual)
        return 0

    if args.update:
        snapshot.parent.mkdir(parents=True, exist_ok=True)
        snapshot.write_text(actual, encoding="utf-8", newline="\n")
        print(f"openapi check: 기준 갱신 → {snapshot}")
        return 0

    if not snapshot.exists():
        print(f"openapi check: 기준 스냅샷 없음: {snapshot}")
        print("  갱신: python -m chz_crm.devtools.openapi_check --update")
        return 1
    expected = snapshot.read_text(encoding="utf-8")
    lines = diff(expected, actual, snapshot)
    if lines:
        sys.stdout.writelines(lines)
        print("openapi check: OpenAPI가 기준과 다르다.")
        print("  의도한 변경이면: python -m chz_crm.devtools.openapi_check --update 후 함께 커밋")
        return 1
    print("openapi check: 기준과 같음")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
