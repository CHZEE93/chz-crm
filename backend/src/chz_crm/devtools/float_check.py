"""업무 코드의 부동소수점 사용을 잡는 자동 검사 (ADR-008, data-model §1.2·§1.4, F-09 리뷰 체크리스트).

금액·수량·율은 `Decimal`과 DB `NUMERIC`만 쓴다. ruff에는 내장 `float`를 막는 규칙이 없어 AST로 검사한다.

검사 대상: `src/chz_crm/modules/**`, `src/chz_crm/shared/**`(설정 제외), `migrations/**`
- 이름 `float` (주석·호출 등. 단 `isinstance`·`issubclass`의 형 인자는 float 입력을 거부하는 검사라 허용)
- 부동소수점 리터럴 (`1.5`, `1e3`)
- SQLAlchemy 부동소수점 타입: `Float`, `Double`, `REAL`, `DOUBLE`, `DOUBLE_PRECISION`, `FLOAT`
- SQL 문자열 안의 `double precision`, `float4`, `float8`, `::float`, `::real`

제외: `shared/config.py`(시간 제한 등 운영 설정 값, 업무 값 아님). 예외가 꼭 필요한 줄은 `# float: allow`를 붙이고
리뷰에서 근거를 남긴다.

실행: `python -m chz_crm.devtools.float_check [경로...]` (위반이 있으면 종료 코드 1)
"""

from __future__ import annotations

import ast
import re
import sys
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

ALLOW_PRAGMA = "float: allow"
SQLALCHEMY_FLOAT_TYPES = frozenset(
    {"Float", "Double", "REAL", "DOUBLE", "DOUBLE_PRECISION", "FLOAT"}
)
_SQL_FLOAT = re.compile(
    r"\bdouble\s+precision\b|\bfloat[48]\b|::\s*(?:float|real)\b", re.IGNORECASE
)

BACKEND_ROOT = Path(__file__).resolve().parents[3]
_SRC = BACKEND_ROOT / "src" / "chz_crm"
DEFAULT_ROOTS = (_SRC / "modules", _SRC / "shared", BACKEND_ROOT / "migrations")
EXCLUDED = frozenset({(_SRC / "shared" / "config.py").resolve()})


@dataclass(frozen=True)
class Violation:
    path: Path
    line: int
    snippet: str
    reason: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: {self.reason}: {self.snippet}"


def _docstring_ids(tree: ast.AST) -> set[int]:
    ids: set[int] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef)
            and node.body
        ):
            first = node.body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
                ids.add(id(first.value))
    return ids


def _type_test_name_ids(tree: ast.AST) -> set[int]:
    """`isinstance`/`issubclass` 두 번째 인자(튜플·`|` 결합 포함) 안의 이름 노드.

    `isinstance(value, int | float)`처럼 float 입력을 **거부**하려는 형 검사는 float 사용이 아니다.
    """
    ids: set[int] = set()
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Name)
            and node.func.id in {"isinstance", "issubclass"}
            and len(node.args) == 2
        ):
            ids.update(id(n) for n in ast.walk(node.args[1]) if isinstance(n, ast.Name))
    return ids


def check_python_source(source: str, path: Path) -> list[Violation]:
    tree = ast.parse(source, filename=str(path))
    lines = source.splitlines()
    docstrings = _docstring_ids(tree)
    found: list[Violation] = []

    def report(node: ast.expr, snippet: str, reason: str) -> None:
        lineno = node.lineno
        if 0 < lineno <= len(lines) and ALLOW_PRAGMA in lines[lineno - 1]:
            return
        found.append(Violation(path, lineno, snippet, reason))

    type_tests = _type_test_name_ids(tree)
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and node.id == "float":
            if id(node) in type_tests:
                continue  # isinstance(v, float): float 입력을 거부하는 검사는 허용

            report(node, "float", "float 사용 (Decimal 사용)")
        elif isinstance(node, ast.Constant) and isinstance(node.value, float):
            report(node, repr(node.value), "부동소수점 리터럴 (Decimal('...') 사용)")
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            if id(node) in docstrings:
                continue
            for match in _SQL_FLOAT.finditer(node.value):
                report(node, match.group(0), "SQL 부동소수점 타입 (NUMERIC 사용)")
        elif isinstance(node, ast.Attribute) and node.attr in SQLALCHEMY_FLOAT_TYPES:
            report(node, ast.unparse(node), "SQLAlchemy 부동소수점 타입 (Numeric 사용)")
        elif isinstance(node, ast.Name) and node.id in SQLALCHEMY_FLOAT_TYPES:
            report(node, node.id, "SQLAlchemy 부동소수점 타입 (Numeric 사용)")
    # `from sqlalchemy import Float`처럼 이름만 가져오고 쓰지 않아도 잡는다
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            for alias in node.names:
                if (
                    alias.name in SQLALCHEMY_FLOAT_TYPES
                    and ALLOW_PRAGMA not in lines[node.lineno - 1]
                ):
                    found.append(
                        Violation(
                            path, node.lineno, alias.name, "SQLAlchemy 부동소수점 타입 import"
                        )
                    )
    return sorted(found, key=lambda v: v.line)


def check_sql_source(source: str, path: Path) -> list[Violation]:
    found: list[Violation] = []
    for lineno, line in enumerate(source.splitlines(), start=1):
        if ALLOW_PRAGMA in line:
            continue
        code = line.split("--", 1)[0]
        for match in _SQL_FLOAT.finditer(code):
            found.append(Violation(path, lineno, match.group(0), "SQL 부동소수점 타입"))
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
    print(f"float check: {len(violations)} violation(s)")
    return 1 if violations else 0


if __name__ == "__main__":
    raise SystemExit(main())
