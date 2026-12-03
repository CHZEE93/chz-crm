"""F-09 인수 조건 1: 모듈 경계 계약(import-linter)이 지켜지고, 위반하면 검사가 실패한다.

위반 예시는 소스 트리를 임시 디렉터리에 복사한 뒤 그 복사본에만 넣는다(저장소에는 남기지 않는다).
"""

from __future__ import annotations

import configparser
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
CONFIG = BACKEND / ".importlinter"

MODULES = (
    "iam",
    "customer",
    "sales",
    "activity",
    "catalog",
    "quotation",
    "integration",
    "audit",
    "reporting",
)
LAYERS = ("api", "application", "domain", "infrastructure")

#: architecture §4.3 그래프에서 각 모듈이 import해도 되는 모듈(상류의 추이 폐포).
#: .importlinter의 graph-* 계약과 이 표가 다르면 test_graph_contracts_match_architecture가 실패한다.
ALLOWED_DEPENDENCIES: dict[str, frozenset[str]] = {
    "iam": frozenset(),
    "customer": frozenset({"iam"}),
    "catalog": frozenset({"iam"}),
    "sales": frozenset({"customer", "iam"}),
    "activity": frozenset({"customer", "sales", "iam"}),
    "quotation": frozenset({"sales", "customer", "catalog", "iam"}),
    "reporting": frozenset({"customer", "sales", "activity", "quotation", "iam", "catalog"}),
    "integration": frozenset({"customer", "quotation", "catalog", "sales", "iam"}),
    "audit": frozenset({"iam"}),
}

#: architecture §4.3 그림의 직접 화살표 (v1.0.5. 모든 쓰기 모듈 → audit_log의 "shared 감사 헬퍼"는 import가 아니다).
DIRECT_EDGES: dict[str, frozenset[str]] = {
    "iam": frozenset(),
    "customer": frozenset({"iam"}),
    "catalog": frozenset({"iam"}),
    "sales": frozenset({"customer", "iam"}),
    "activity": frozenset({"customer", "sales"}),
    "quotation": frozenset({"sales", "customer", "catalog"}),
    "reporting": frozenset({"customer", "sales", "activity", "quotation"}),
    "integration": frozenset({"customer", "quotation", "catalog"}),
    "audit": frozenset({"iam"}),  # v1.0.5: 조회 권한 확인. 쓰기는 shared 감사 헬퍼
}


def _lines(value: str) -> set[str]:
    return {line.strip() for line in value.splitlines() if line.strip()}


def _contracts() -> dict[str, configparser.SectionProxy]:
    parser = configparser.ConfigParser()
    parser.read(CONFIG, encoding="utf-8")
    prefix = "importlinter:contract:"
    return {s.removeprefix(prefix): parser[s] for s in parser.sections() if s.startswith(prefix)}


def run_lint_imports(
    tmp_path: Path, extra_files: dict[str, str], *contracts: str
) -> subprocess.CompletedProcess[str]:
    """소스 복사본에 `extra_files`(src 기준 경로 → 내용)를 더해 lint-imports를 실행한다."""
    src = tmp_path / "src"
    shutil.copytree(
        BACKEND / "src" / "chz_crm",
        src / "chz_crm",
        ignore=shutil.ignore_patterns("__pycache__"),
    )
    for rel, content in extra_files.items():
        target = src / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            content = target.read_text(encoding="utf-8") + "\n" + content
        target.write_text(content, encoding="utf-8")
    shutil.copy(CONFIG, tmp_path / ".importlinter")
    env = {**os.environ, "PYTHONPATH": str(src)}
    args = [
        sys.executable,
        "-c",
        "import sys; from importlinter.cli import lint_imports_command; "
        "sys.exit(lint_imports_command())",
        "--no-cache",
        "--no-logo",
    ]
    for contract in contracts:
        args += ["--contract", contract]
    return subprocess.run(
        args, cwd=tmp_path, env=env, capture_output=True, text=True, timeout=120, check=False
    )


# ------------------------------------------------------------------ 계약 정의 자체


def test_graph_contracts_match_architecture() -> None:
    contracts = _contracts()
    all_modules = set(MODULES)
    for module in MODULES:
        contract = contracts[f"graph-{module}"]
        assert contract["type"] == "forbidden"
        assert _lines(contract["source_modules"]) == {f"chz_crm.modules.{module}"}
        expected = all_modules - {module} - ALLOWED_DEPENDENCIES[module]
        assert _lines(contract["forbidden_modules"]) == {
            f"chz_crm.modules.{m}" for m in expected
        }, module


def test_allowed_dependencies_are_upstream_closure_of_architecture_graph() -> None:
    def closure(module: str) -> set[str]:
        seen: set[str] = set()
        stack = list(DIRECT_EDGES[module])
        while stack:
            m = stack.pop()
            if m not in seen:
                seen.add(m)
                stack.extend(DIRECT_EDGES[m])
        return seen

    for module in MODULES:
        assert ALLOWED_DEPENDENCIES[module] == closure(module), module
        assert module not in closure(module), f"순환: {module}"


def test_every_module_internal_layer_is_protected() -> None:
    contracts = _contracts()
    for module in MODULES:
        contract = contracts[f"internals-{module}"]
        assert contract["type"] == "protected"
        assert _lines(contract["protected_modules"]) == {
            f"chz_crm.modules.{module}.{layer}" for layer in LAYERS
        }
        assert f"chz_crm.modules.{module}" in _lines(contract["allowed_importers"])
    # 모든 모듈이 표에 있는지 (새 모듈을 추가하면 계약도 추가해야 한다)
    on_disk = {
        p.name
        for p in (BACKEND / "src" / "chz_crm" / "modules").iterdir()
        if p.is_dir() and (p / "public.py").exists()
    }
    assert on_disk == set(MODULES)


# ------------------------------------------------------------------ 실제 트리


def test_repository_keeps_all_contracts(tmp_path: Path) -> None:
    result = run_lint_imports(tmp_path, {})
    assert result.returncode == 0, result.stdout + result.stderr
    assert "0 broken" in result.stdout


# ------------------------------------------------------------------ 위반 예시

VIOLATIONS = [
    pytest.param(
        {"chz_crm/modules/sales/application/bad.py": "import chz_crm.modules.customer.domain\n"},
        "internals-customer",
        id="다른 모듈의 domain을 import",
    ),
    pytest.param(
        {
            "chz_crm/modules/quotation/api/bad.py": (
                "from chz_crm.modules.catalog.infrastructure import something  # noqa\n"
            )
        },
        "internals-catalog",
        id="다른 모듈의 infrastructure를 import",
    ),
    pytest.param(
        {"chz_crm/modules/activity/domain/bad.py": "import chz_crm.modules.sales.application\n"},
        "internals-sales",
        id="다른 모듈의 application을 import",
    ),
    pytest.param(
        {"chz_crm/modules/integration/public.py": "import chz_crm.modules.quotation.api\n"},
        "internals-quotation",
        id="다른 모듈의 api를 public에서 import",
    ),
    pytest.param(
        {"chz_crm/modules/customer/application/bad.py": "import chz_crm.modules.sales.public\n"},
        "graph-customer",
        id="상류(customer)가 하류(sales) public을 import",
    ),
    pytest.param(
        {"chz_crm/modules/iam/public.py": "import chz_crm.modules.customer.public\n"},
        "graph-iam",
        id="최상류(iam)가 하류를 import",
    ),
    pytest.param(
        {"chz_crm/modules/sales/public.py": "import chz_crm.modules.catalog.public\n"},
        "graph-sales",
        id="그래프에 없는 옆 방향(sales→catalog)",
    ),
    pytest.param(
        {"chz_crm/modules/quotation/public.py": "import chz_crm.modules.integration.public\n"},
        "graph-quotation",
        id="quotation이 integration을 import",
    ),
    pytest.param(
        {
            "chz_crm/modules/customer/application/bad.py": (
                "import chz_crm.modules.integration.public\n"
            )
        },
        "graph-customer",
        id="customer가 integration을 import(고객 이벤트는 훅으로)",
    ),
    pytest.param(
        {"chz_crm/modules/sales/application/bad.py": "import chz_crm.modules.audit.public\n"},
        "graph-sales",
        id="쓰기 모듈이 audit를 import(감사 쓰기는 shared 헬퍼)",
    ),
    pytest.param(
        {"chz_crm/modules/iam/application/bad.py": "import chz_crm.modules.audit.public\n"},
        "graph-iam",
        id="iam이 audit를 import",
    ),
    pytest.param(
        {"chz_crm/modules/audit/application/bad.py": "import chz_crm.modules.customer.public\n"},
        "graph-audit",
        id="audit가 iam 밖의 모듈을 import",
    ),
    pytest.param(
        {"chz_crm/modules/audit/application/bad.py": "import chz_crm.modules.iam.application\n"},
        "internals-iam",
        id="audit가 iam 내부를 import",
    ),
    pytest.param(
        {"chz_crm/shared/bad.py": "import chz_crm.modules.customer.public\n"},
        "shared-kernel",
        id="shared가 모듈을 import",
    ),
    pytest.param(
        {"chz_crm/modules/sales/domain/bad.py": "import chz_crm.main\n"},
        "modules-no-entrypoints",
        id="모듈이 진입점을 import",
    ),
    pytest.param(
        {"chz_crm/modules/sales/domain/bad.py": "import chz_crm.modules.sales.application\n"},
        "layers",
        id="domain이 같은 모듈의 application을 import",
    ),
    pytest.param(
        {"chz_crm/modules/sales/infrastructure/bad.py": "import chz_crm.modules.sales.api\n"},
        "layers",
        id="infrastructure가 같은 모듈의 api를 import",
    ),
    pytest.param(
        {
            "chz_crm/modules/sales/domain/bad.py": "import chz_crm.modules.sales.public\n",
            "chz_crm/modules/sales/public.py": "import chz_crm.modules.sales.application\n",
        },
        "layers",
        id="domain이 facade를 거쳐 application에 닿음(간접)",
    ),
    pytest.param(
        {"chz_crm/modules/sales/api/bad.py": "import chz_crm.modules.sales.infrastructure\n"},
        "api-not-infrastructure",
        id="api가 같은 모듈의 infrastructure를 직접 import",
    ),
    pytest.param(
        {"chz_crm/modules/customer/domain/bad.py": "from fastapi import HTTPException  # noqa\n"},
        "domain-no-http",
        id="domain이 FastAPI를 import",
    ),
    pytest.param(
        {
            "chz_crm/modules/customer/public.py": "import chz_crm.modules.sales.public\n",
            "chz_crm/modules/sales/public.py": "import chz_crm.modules.customer.public\n",
        },
        "modules-acyclic",
        id="모듈 순환",
    ),
]


@pytest.mark.parametrize(("files", "contract"), VIOLATIONS)
def test_violation_breaks_contract(tmp_path: Path, files: dict[str, str], contract: str) -> None:
    result = run_lint_imports(tmp_path, files, contract)
    output = result.stdout + result.stderr
    assert result.returncode != 0, output
    assert "BROKEN" in output, output
    # 원본 저장소에는 위반 코드가 생기지 않는다
    for rel in files:
        original = BACKEND / "src" / rel
        if original.exists():
            assert "bad" not in original.name
            assert files[rel] not in original.read_text(encoding="utf-8")


def test_audit_may_import_iam_public(tmp_path: Path) -> None:
    """Architect 결정(architecture §4.3 v1.0.5): audit → iam.public은 허용."""
    files = {"chz_crm/modules/audit/application/perm.py": "import chz_crm.modules.iam.public\n"}
    result = run_lint_imports(tmp_path, files)
    assert result.returncode == 0, result.stdout + result.stderr


def test_violation_fails_whole_run(tmp_path: Path) -> None:
    """CI와 같은 방식(계약 전체)으로 돌려도 위반 하나로 실패한다."""
    files = {"chz_crm/modules/sales/application/bad.py": "import chz_crm.modules.customer.domain\n"}
    result = run_lint_imports(tmp_path, files)
    assert result.returncode != 0
    assert "1 broken" in result.stdout, result.stdout
