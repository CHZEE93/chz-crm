"""F-07b: 오류 코드 열거값은 등록 목록(error_codes)에서만 OpenAPI로 나간다. 등록 밖 코드는 생성 시 실패."""

from __future__ import annotations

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
