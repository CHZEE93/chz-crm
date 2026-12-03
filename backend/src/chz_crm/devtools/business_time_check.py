"""업무 코드에서 SQL 현재 시각 함수를 잡는 자동 검사 (rules §6, F-01 인수 조건 5).

검사 대상: `src/chz_crm/**.py`, `migrations/**.py`, `**.sql`
- Python 문자열 상수(SQL 텍스트) 안의 `now()`, `CURRENT_TIMESTAMP`, `CURRENT_DATE`, `CURRENT_TIME`,
  `LOCALTIMESTAMP`, `LOCALTIME`, `clock_timestamp()`, `statement_timestamp()`,
  `transaction_timestamp()`, `timeofday()`
- SQLAlchemy `func.now()`, `func.current_timestamp()` 등 같은 함수의 표현식 생성
- `.sql` 파일 본문

문서 문자열은 검사하지 않는다. 예외가 꼭 필요한 줄에는 `# business-time: allow`를 붙이고 리뷰에서 근거를 남긴다.
Python의 `datetime.now()` 등은 ruff banned-api(TID251)가 잡는다.

실행: `python -m chz_crm.devtools.business_time_check [경로...]` (위반이 있으면 종료 코드 1)
"""

from __future__ import annotations

import ast
import re
import sys
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

SQL_TIME_FUNCTIONS = (
    "now",
    "current_timestamp",
    "current_date",
    "current_time",
    "localtimestamp",
    "localtime",
    "clock_timestamp",
    "statement_timestamp",
    "transaction_timestamp",
    "timeofday",
)

_SQL_PATTERN = re.compile(
    r"\b(?:now|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday)\s*\("
    r"|\b(?:current_timestamp|current_date|current_time|localtimestamp|localtime)\b",
    re.IGNORECASE,
)
ALLOW_PRAGMA = "business-time: allow"

BACKEND_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ROOTS = (BACKEND_ROOT / "src" / "chz_crm", BACKEND_ROOT / "migrations")
#: 검사기 자신과 Clock 구현은 제외한다.
EXCLUDED = frozenset({Path(__file__).resolve()})


@dataclass(frozen=True)
class Violation:
    path: Path
    line: int
    snippet: str
    reason: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: {self.reason}: {self.snippet}"


def _docstring_nodes(tree: ast.AST) -> set[int]:
    ids: set[int] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef)
            and node.body
        ):
            first = node.body[0]
            if (
                isinstance(first, ast.Expr)
                and isinstance(first.value, ast.Constant)
                and isinstance(first.value.value, str)
            ):
                ids.add(id(first.value))
    return ids


def _is_func_chain(node: ast.expr) -> bool:
    """`func`, `sa.func`, `sqlalchemy.func`, `functions` 등으로 끝나는 표현식인가."""
    if isinstance(node, ast.Name):
        return node.id in {"func", "functions"}
    if isinstance(node, ast.Attribute):
        return node.attr in {"func", "functions"}
    return False


def check_python_source(source: str, path: Path) -> list[Violation]:
    tree = ast.parse(source, filename=str(path))
    lines = source.splitlines()
    docstrings = _docstring_nodes(tree)
    found: list[Violation] = []

    def allowed(lineno: int) -> bool:
        return 0 < lineno <= len(lines) and ALLOW_PRAGMA in lines[lineno - 1]

    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            if id(node) in docstrings:
                continue
            for match in _SQL_PATTERN.finditer(node.value):
                lineno = node.lineno + node.value[: match.start()].count("\n")
                if not allowed(lineno) and not allowed(node.lineno):
                    found.append(
                        Violation(path, lineno, match.group(0), "SQL 현재 시각 함수 (Clock 사용)")
                    )
        elif (
            isinstance(node, ast.Attribute)
            and node.attr.lower() in SQL_TIME_FUNCTIONS
            and _is_func_chain(node.value)
            and not allowed(node.lineno)
        ):
            found.append(
                Violation(path, node.lineno, ast.unparse(node), "SQLAlchemy 현재 시각 함수")
            )
    return found


def check_sql_source(source: str, path: Path) -> list[Violation]:
    found: list[Violation] = []
    for lineno, line in enumerate(source.splitlines(), start=1):
        if ALLOW_PRAGMA in line:
            continue
        code = line.split("--", 1)[0]
        for match in _SQL_PATTERN.finditer(code):
            found.append(Violation(path, lineno, match.group(0), "SQL 현재 시각 함수"))
    return found


def iter_files(roots: Iterable[Path]) -> Iterator[Path]:
    for root in roots:
        if root.is_file():
            yield root
            continue
        for path in sorted(root.rglob("*")):
            if path.suffix in {".py", ".sql"} and path.resolve() not in EXCLUDED:
                yield path


def check_paths(roots: Iterable[Path] = DEFAULT_ROOTS) -> list[Violation]:
    violations: list[Violation] = []
    for path in iter_files(roots):
        source = path.read_text(encoding="utf-8")
        if path.suffix == ".py":
            violations.extend(check_python_source(source, path))
        else:
            violations.extend(check_sql_source(source, path))
    return violations


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    roots = [Path(a) for a in args] if args else list(DEFAULT_ROOTS)
    violations = check_paths(roots)
    for v in violations:
        print(v)
    print(f"business-time check: {len(violations)} violation(s)")
    return 1 if violations else 0


if __name__ == "__main__":
    raise SystemExit(main())
