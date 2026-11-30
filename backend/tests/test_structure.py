"""architecture §4.1·§4.2 모듈·레이어 디렉터리 구조."""

from __future__ import annotations

import importlib

import pytest

MODULES = [
    "iam",
    "customer",
    "sales",
    "activity",
    "catalog",
    "quotation",
    "integration",
    "audit",
    "reporting",
]
LAYERS = ["api", "application", "domain", "infrastructure"]


@pytest.mark.parametrize("module", MODULES)
def test_module_layers_and_public_entry(module: str) -> None:
    importlib.import_module(f"chz_crm.modules.{module}.public")
    for layer in LAYERS:
        importlib.import_module(f"chz_crm.modules.{module}.{layer}")


def test_shared_kernel_and_entrypoints_import() -> None:
    for name in [
        "chz_crm.main",
        "chz_crm.worker.__main__",
        "chz_crm.shared.clock",
        "chz_crm.shared.db",
        "chz_crm.shared.errors",
    ]:
        importlib.import_module(name)
