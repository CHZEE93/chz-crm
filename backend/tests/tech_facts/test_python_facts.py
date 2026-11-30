"""Python·SQLAlchemy·FastAPI 동작 확인 (dm §1.4, rules §11, api §1·§4 [미확인] 항목)."""

from __future__ import annotations

import decimal
import importlib.metadata as md
import platform
import uuid
from typing import Annotated, Any

import pytest
from fastapi import FastAPI, Query, Request
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Index, Integer, String, create_engine, event, text
from sqlalchemy.engine import URL
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column
from sqlalchemy.orm.exc import StaleDataError

from chz_crm.devtools.migrations_check import admin_url
from tests.tech_facts.conftest import FactLog


def test_py0_versions(fact_log: FactLog) -> None:
    fact = "PY-0 설치 버전 (컨테이너)"
    fact_log.add(fact, f"python {platform.python_version()}")
    for pkg in [
        "fastapi",
        "starlette",
        "uvicorn",
        "sqlalchemy",
        "psycopg",
        "psycopg-binary",
        "alembic",
        "pydantic",
        "pydantic-core",
        "pydantic-settings",
        "pytest",
        "ruff",
        "mypy",
    ]:
        fact_log.add(fact, f"{pkg} {md.version(pkg)}")


def test_py1_decimal_default_context(fact_log: FactLog) -> None:
    fact = "PY-1 Python Decimal 기본 컨텍스트"
    ctx = decimal.getcontext()
    traps = sorted(k.__name__ for k, v in ctx.traps.items() if v)
    fact_log.add(fact, f"prec={ctx.prec} rounding={ctx.rounding} Emax={ctx.Emax} traps={traps}")
    assert ctx.prec == 28
    assert ctx.rounding == decimal.ROUND_HALF_EVEN
    assert {"DivisionByZero", "InvalidOperation", "Overflow"} <= set(traps)
    r = decimal.Decimal(1) / decimal.Decimal(3)
    fact_log.add(fact, f"Decimal(1)/Decimal(3) = {r} (유효 자릿수 {len(r.as_tuple().digits)})")
    fact_log.add(fact, f"Inexact trap 기본값 = {ctx.traps[decimal.Inexact]}")
    assert ctx.traps[decimal.Inexact] is False


def test_py2_uuid7_stdlib(fact_log: FactLog) -> None:
    fact = "PY-2 UUIDv7 (Python 표준 라이브러리)"
    assert hasattr(uuid, "uuid7")
    ids = [uuid.uuid7() for _ in range(10000)]
    fact_log.add(fact, f"uuid.uuid7() 예: {ids[0]} version={ids[0].version}")
    fact_log.add(
        fact,
        f"10000개 생성 순서 == 정렬 순서: {ids == sorted(ids)}; 중복 없음: {len(set(ids)) == 10000}",
    )
    assert all(u.version == 7 for u in ids)
    assert ids == sorted(ids) and len(set(ids)) == 10000


# ------------------------------------------------------------------ SQLAlchemy


class _B(DeclarativeBase):
    pass


class Rev(_B):
    __tablename__ = "tf_rev"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    lineage: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20))
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    __mapper_args__ = {"version_id_col": version}  # noqa: RUF012
    __table_args__ = (
        Index("uq_tf_rev_draft", "lineage", unique=True, postgresql_where=text("status = 'DRAFT'")),
    )


@pytest.fixture
def sa_engine(test_db_url: URL) -> Any:
    engine = create_engine(admin_url(test_db_url.database))
    _B.metadata.create_all(engine)
    yield engine
    _B.metadata.drop_all(engine)
    engine.dispose()


def test_py3_sqlalchemy_version_id_col(sa_engine: Any, fact_log: FactLog) -> None:
    fact = "PY-3 SQLAlchemy version_id_col (낙관적 잠금)"
    stmts: list[str] = []
    event.listen(
        sa_engine,
        "before_cursor_execute",
        lambda c, cu, st, p, ctx, em: stmts.append(" ".join(st.split())),
    )
    with Session(sa_engine) as s:
        s.add(Rev(id=1, lineage=1, status="DRAFT"))
        s.commit()
    with Session(sa_engine) as s1, Session(sa_engine) as s2:
        r1, r2 = s1.get(Rev, 1), s2.get(Rev, 1)
        assert r1 and r2 and r1.version == 1
        r1.status = "SUBMITTED"
        s1.commit()
        r2.status = "WITHDRAWN"
        with pytest.raises(StaleDataError) as ei:
            s2.commit()
    upd = [x for x in stmts if x.startswith("UPDATE")]
    fact_log.add(fact, f"INSERT 시 version 초기값 = 1, UPDATE SQL: {upd[0]}")
    fact_log.add(
        fact,
        f"동시 수정(두 세션이 version=1을 읽고 각각 갱신) → 두 번째: {type(ei.value).__name__}: {ei.value}",
    )


def test_py4_sqlalchemy_flush_order_partial_unique(sa_engine: Any, fact_log: FactLog) -> None:
    fact = "PY-4 SQLAlchemy flush 순서 (같은 매퍼: UPDATE와 INSERT를 한 flush에)"
    stmts: list[str] = []
    event.listen(
        sa_engine,
        "before_cursor_execute",
        lambda c, cu, st, p, ctx, em: stmts.append(" ".join(st.split())[:80]),
    )
    with Session(sa_engine) as s:
        s.add(Rev(id=10, lineage=7, status="DRAFT"))
        s.commit()
        stmts.clear()
        old = s.get(Rev, 10)
        assert old is not None
        s.add(Rev(id=11, lineage=7, status="DRAFT"))  # add를 먼저 호출
        old.status = "WITHDRAWN"  # 그다음 기존 행 수정
        s.flush()
        s.commit()
    dml = [x for x in stmts if x.startswith(("INSERT", "UPDATE"))]
    for x in dml:
        fact_log.add(fact, x)
    fact_log.add(
        fact, "결과: 부분 유일 인덱스 위반 없이 성공 (이 버전에서는 UPDATE가 INSERT보다 먼저 나감)"
    )
    assert dml[0].startswith("UPDATE") and dml[1].startswith("INSERT")


# ------------------------------------------------------------------ FastAPI


class Filters(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    amount_gte: str | None = Field(default=None, alias="amount[gte]")
    status_in: str | None = Field(default=None, alias="status[in]")


def test_py5_fastapi_bracket_query_params(fact_log: FactLog) -> None:
    fact = "PY-5 FastAPI 쿼리 파라미터 `field[op]=` 선언"
    app = FastAPI()

    @app.get("/alias")
    def by_alias(
        amount_gte: Annotated[str | None, Query(alias="amount[gte]")] = None,
    ) -> dict[str, Any]:
        return {"amount_gte": amount_gte}

    @app.get("/model")
    def by_model(f: Annotated[Filters, Query()]) -> dict[str, Any]:
        return f.model_dump()

    @app.get("/raw")
    def raw(request: Request) -> dict[str, Any]:
        return {k: request.query_params.getlist(k) for k in request.query_params}

    c = TestClient(app)
    r1 = c.get("/alias", params={"amount[gte]": "100"}).json()
    r2 = c.get("/model", params={"amount[gte]": "100", "status[in]": "OPEN,WON"})
    r3 = c.get("/model", params={"name[like]": "x"})
    r4 = c.get("/raw", params=[("name[like]", "x"), ("owner[eq]", "a"), ("owner[eq]", "b")]).json()
    spec = c.get("/openapi.json").json()
    names_alias = [p["name"] for p in spec["paths"]["/alias"]["get"]["parameters"]]
    names_model = [p["name"] for p in spec["paths"]["/model"]["get"]["parameters"]]
    names_raw = spec["paths"]["/raw"]["get"].get("parameters", [])
    fact_log.add(fact, f"Query(alias='amount[gte]') → {r1}; OpenAPI 파라미터 {names_alias}")
    fact_log.add(
        fact,
        f"Pydantic 모델 Query(), alias 포함 → {r2.status_code} {r2.json()}; OpenAPI {names_model}",
    )
    fact_log.add(
        fact,
        f"모델 extra='forbid' + 선언 밖 키 name[like] → {r3.status_code} {r3.json()['detail'][0]['type']}",
    )
    fact_log.add(
        fact, f"Request.query_params(동적 키, 반복 키) → {r4}; OpenAPI 파라미터 {names_raw}"
    )
    assert r1 == {"amount_gte": "100"}
    assert r2.status_code == 200 and r2.json()["amount_gte"] == "100"
    assert r3.status_code == 422
    assert r4 == {"name[like]": ["x"], "owner[eq]": ["a", "b"]}
    assert names_raw == []
