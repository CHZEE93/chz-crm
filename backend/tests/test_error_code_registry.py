"""F-07b: 오류 코드 열거값은 등록 목록(error_codes)에서만 OpenAPI로 나간다. 등록 밖 코드는 생성 시 실패."""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest
from pydantic import ValidationError

from chz_crm.devtools import openapi_check as oc
from chz_crm.shared.error_codes import FIELD_CODES, NEXT_ACTIONS, PROBLEM_CODES
from chz_crm.shared.errors import ApiError, FieldError, problem_body


@pytest.mark.registry_baseline
def test_openapi_enums_equal_registries() -> None:
    schemas = oc.current_schema()["components"]["schemas"]
    problem = schemas["Problem"]["properties"]
    assert problem["code"]["enum"] == sorted(PROBLEM_CODES)
    assert schemas["FieldError"]["properties"]["code"]["enum"] == sorted(FIELD_CODES)
    assert problem["nextAction"]["anyOf"][0]["enum"] == sorted(NEXT_ACTIONS)
    assert "traceId" in schemas["Problem"]["required"]
    assert problem["traceId"] == {"type": "string", "title": "Traceid"}


@pytest.mark.registry_baseline
def test_baseline_has_no_test_only_codes() -> None:
    assert "SAMPLE_REJECTED" not in PROBLEM_CODES
    enum = oc.current_schema()["components"]["schemas"]["Problem"]["properties"]["code"]["enum"]
    assert "SAMPLE_REJECTED" not in enum


def test_unregistered_top_level_code_fails() -> None:
    with pytest.raises(ValueError, match="등록되지 않은 오류 코드"):
        ApiError(409, "NOT_REGISTERED_CODE", "Conflict")
    with pytest.raises(ValueError, match="등록되지 않은 오류 코드"):
        problem_body(409, "NOT_REGISTERED_CODE", "Conflict")


def test_unregistered_next_action_fails() -> None:
    with pytest.raises(ValueError, match="nextAction"):
        ApiError(409, "VERSION_CONFLICT", "Conflict", next_action="DANCE")


def test_unregistered_field_code_fails() -> None:
    with pytest.raises(ValidationError):
        FieldError(field="a", code="NOT_REGISTERED", message="x")


# ------------------------------------------------------------------ 문서(api-conventions §6)와 등록 목록 일치

DOC = Path(__file__).resolve().parents[2] / "docs" / "architecture" / "api-conventions.md"
TOKEN = re.compile(r"`([A-Z][A-Z0-9_]+)`")
#: 구현에는 있으나 문서에 아직 없는 값(문서 갱신은 Architect 소관). 늘리지 않는다.
CODE_ONLY_PROBLEM = {"HTTP_ERROR"}
CODE_ONLY_NEXT_ACTIONS = {"LOGIN"}


def _section(text: str, start: str, end: str) -> str:
    a = text.index(start)
    return text[a : text.index(end, a)]


def _column(block: str, col: int) -> set[str]:
    out: set[str] = set()
    for line in block.splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if line.startswith("|") and len(cells) > col and not set(cells[col]) <= set("-: "):
            out |= set(TOKEN.findall(cells[col]))
    return out


@pytest.mark.registry_baseline  # 테스트 전용 샘플 코드를 빼고 제품 코드의 등록 목록만 문서와 대조한다
def test_registry_matches_api_conventions_section_6() -> None:
    if not DOC.is_file():
        if os.environ.get("CRM_REQUIRE_REPO_FILES") == "1":
            pytest.fail(f"CI 에서는 문서가 있어야 한다(건너뛰지 않는다): {DOC}")
        pytest.skip("docs/ 가 없는 로컬 단독 실행")
    text = DOC.read_text(encoding="utf-8")
    s61 = _section(text, "### 6.1", "### 6.2")
    s62 = _section(text, "### 6.2", "**422 업무 세부 코드")
    s63 = _section(text, "### 6.3", "## 7.")
    top_tbl, field_tbl = s63.split("**`errors[].code` (필드 단위)**")
    detail = _section(text, "**422 업무 세부 코드", "공통 입력 검증 코드")

    doc_top = _column(s61, 1) | _column(s62, 0) | _column(top_tbl, 0)
    doc_actions = _column(s62, 2) | {"FIX_FIELDS"}  # FIX_FIELDS는 §6 본문 JSON 예시
    doc_fields = _column(field_tbl, 0) | set(TOKEN.findall(detail))

    assert doc_top == PROBLEM_CODES - CODE_ONLY_PROBLEM
    assert doc_actions == NEXT_ACTIONS - CODE_ONLY_NEXT_ACTIONS
    assert doc_fields == FIELD_CODES
