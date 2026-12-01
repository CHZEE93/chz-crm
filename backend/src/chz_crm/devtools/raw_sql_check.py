"""헬퍼를 거치지 않은 직접 SQL을 잡는 자동 검사 (data-model §2, F-02 인수 조건 8).

ORM 자동 기업 필터는 직접 SQL에 걸리지 않는다. 업무 코드의 직접 SQL은 `chz_crm.shared.sql.tenant_sql`만 쓴다.

검사 대상: `src/chz_crm/**.py` (마이그레이션은 DDL이라 제외). 잡는 것:
- `text(...)`, `sqlalchemy.text(...)`, `sa.text(...)`, `literal_column(...)`, `TextClause(...)`
- `.exec_driver_sql(...)`
- `.execute("…")` / `.execute(f"…")` — 문자열을 바로 실행(DBAPI 커서 등)
- `Model.__table__` 사용(`.name` 조회 제외) — Core 테이블 FROM에는 ORM 자동 필터가 붙지 않는다

예외는 아래 `ALLOWED_FILES`의 명시 목록뿐이다(줄 단위 예외 없음). 목록을 늘리면 리뷰에서 근거를 남긴다.

실행: `python -m chz_crm.devtools.raw_sql_check [경로...]` (위반이 있으면 종료 코드 1)
"""

from __future__ import annotations

import ast
import sys
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parents[1]

#: 패키지 기준 상대 경로 → 허용 근거
ALLOWED_FILES: dict[str, str] = {
    "shared/sql.py": "테넌트 헬퍼 자체",
    "shared/model.py": "version_id_col 매핑(__table__.c.version), 실행 없음",
    "shared/tenancy.py": "DB 기업 컨텍스트 set_config (SET LOCAL)",
    "shared/migration_ops.py": "DB 역할 DDL (마이그레이션 전용)",
    "shared/lock_timeout.py": (
        "멱등 행 삽입 구간 한정 SET LOCAL lock_timeout과 복원 (rules §7 T-3, M-3). 기업 데이터 접근 없음"
    ),
    "worker/idempotency_purge.py": (
        "멱등 기록 만료 정리: sentinel 컨텍스트 + 만료 행 DELETE (rules §7 방식 (a), crm_worker 전용 정책)"
    ),
    "worker/leader.py": "Worker 리더 advisory lock (기업 무관, rules §9 T-4)",
    "ops/health.py": "헬스 체크 SELECT 1 (기업 무관)",
}
#: 패키지 기준 상대 디렉터리 → 허용 근거
ALLOWED_DIRS: dict[str, str] = {
    "devtools/": "개발 도구(검사기·임시 DB)",
}

_TEXT_FUNCS = frozenset({"text", "literal_column", "TextClause"})
_SA_MODULES = frozenset({"sa", "sqlalchemy", "expression", "sql"})


@dataclass(frozen=True)
class Violation:
    path: Path
    line: int
    snippet: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: 헬퍼(tenant_sql)를 거치지 않은 직접 SQL: {self.snippet}"


def _is_raw_sql_call(node: ast.Call) -> bool:
    func = node.func
    if isinstance(func, ast.Name):
        return func.id in _TEXT_FUNCS
    if isinstance(func, ast.Attribute):
        if func.attr == "exec_driver_sql":
            return True
        if (
            func.attr in _TEXT_FUNCS
            and isinstance(func.value, ast.Name)
            and func.value.id in _SA_MODULES
        ):
            return True
        if func.attr == "execute" and node.args:
            first = node.args[0]
            return isinstance(first, ast.JoinedStr) or (
                isinstance(first, ast.Constant) and isinstance(first.value, str)
            )
    return False


def check_python_source(source: str, path: Path) -> list[Violation]:
    tree = ast.parse(source, filename=str(path))
    parents: dict[int, ast.AST] = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parents[id(child)] = node
    found: list[Violation] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and _is_raw_sql_call(node):
            found.append(Violation(path, node.lineno, ast.unparse(node)[:120]))
        elif isinstance(node, ast.Attribute) and node.attr == "__table__":
            parent = parents.get(id(node))
            if isinstance(parent, ast.Attribute) and parent.attr == "name":
                continue  # 테이블 이름 조회만은 허용
            found.append(Violation(path, node.lineno, ast.unparse(parent or node)[:120]))
    return found


def _relative(path: Path) -> str | None:
    try:
        return path.resolve().relative_to(PACKAGE_ROOT).as_posix()
    except ValueError:
        return None


def is_allowed(path: Path) -> bool:
    rel = _relative(path)
    if rel is None:
        return False
    return rel in ALLOWED_FILES or any(rel.startswith(d) for d in ALLOWED_DIRS)


def iter_files(roots: Iterable[Path]) -> Iterator[Path]:
    for root in roots:
        if root.is_file():
            yield root
            continue
        yield from sorted(p for p in root.rglob("*.py") if "__pycache__" not in p.parts)


def check_paths(roots: Iterable[Path] = (PACKAGE_ROOT,)) -> list[Violation]:
    violations: list[Violation] = []
    for path in iter_files(roots):
        if is_allowed(path):
            continue
        violations.extend(check_python_source(path.read_text(encoding="utf-8"), path))
    return violations


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    roots = [Path(a) for a in args] if args else [PACKAGE_ROOT]
    violations = check_paths(roots)
    for v in violations:
        print(v)
    print(f"raw-sql check: {len(violations)} violation(s)")
    return 1 if violations else 0


if __name__ == "__main__":
    raise SystemExit(main())
