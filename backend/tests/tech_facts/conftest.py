"""기술 사실 확인 (phase2-foundation-tasks §3, P-10).

각 테스트는 실제 PostgreSQL에서 SQL을 실행해 동작을 확인하고, 실행한 SQL과 결과를 기록한다.
`CRM_FACTS_TRANSCRIPT=<경로>`를 주면 세션 끝에 Markdown 기록을 쓴다
(docs/backend/tech-facts-verification.md 부록의 원본).

관리자(슈퍼유저) 접속으로 실행한다. 역할 동작은 확인용 임시 역할에 `SET ROLE`로 전환해 본다.
임시 역할·스키마는 테스트가 끝나면 지운다.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Iterator
from dataclasses import dataclass, field
from typing import Any

import psycopg
import pytest
from sqlalchemy.engine import URL

from chz_crm.devtools.migrations_check import admin_url


@dataclass
class FactLog:
    sections: dict[str, list[str]] = field(default_factory=dict)
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def add(self, fact: str, line: str) -> None:
        with self._lock:
            self.sections.setdefault(fact, []).append(line)

    def render(self) -> str:
        out = ["# 기술 사실 확인 실행 기록 (자동 생성)", ""]
        for fact, lines in self.sections.items():
            out += [f"## {fact}", "", "```text", *lines, "```", ""]
        return "\n".join(out)


_LOG = FactLog()


@pytest.fixture(scope="session")
def fact_log() -> Iterator[FactLog]:
    yield _LOG
    path = os.environ.get("CRM_FACTS_TRANSCRIPT")
    if path:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(_LOG.render())


def _fmt(value: Any) -> str:
    return repr(value)


class Sess:
    """기록하는 psycopg 세션. autocommit 모드이며 트랜잭션은 BEGIN/COMMIT를 SQL로 직접 쓴다."""

    def __init__(self, name: str, conninfo: str, log: FactLog, fact: str) -> None:
        self.name = name
        self.log = log
        self.fact = fact
        self.conn = psycopg.connect(conninfo, autocommit=True)
        self.notices: list[str] = []
        self.conn.add_notice_handler(self._notice)
        self.pid: int = self.conn.execute("SELECT pg_backend_pid()").fetchone()[0]  # type: ignore[index]

    def _notice(self, diag: psycopg.errors.Diagnostic) -> None:
        msg = f"{diag.severity}: {diag.message_primary}"
        self.notices.append(msg)
        self.log.add(self.fact, f"[{self.name}]   ({msg})")

    def run(self, sql: str, params: Any = None) -> list[tuple[Any, ...]] | psycopg.Error:
        try:
            cur = self.conn.execute(sql, params)  # type: ignore[arg-type]
            rows = cur.fetchall() if cur.description else []
            shown = rows if cur.description else f"{cur.statusmessage}"
            self.log.add(self.fact, f"[{self.name}] {sql}  →  {_fmt(shown)}")
            return rows
        except psycopg.Error as exc:
            self.log.add(
                self.fact,
                f"[{self.name}] {sql}  →  ERROR {exc.sqlstate}: {exc.diag.message_primary}",
            )
            return exc

    def one(self, sql: str, params: Any = None) -> Any:
        res = self.run(sql, params)
        assert not isinstance(res, psycopg.Error), res
        return res[0][0]

    def error(self, sql: str, params: Any = None) -> psycopg.Error:
        res = self.run(sql, params)
        assert isinstance(res, psycopg.Error), f"expected error, got {res}"
        return res

    def note(self, text: str) -> None:
        self.log.add(self.fact, f"# {text}")

    def close(self) -> None:
        self.conn.close()


def conninfo(url: URL) -> str:
    return url.render_as_string(hide_password=False).replace("postgresql+psycopg", "postgresql")


@pytest.fixture
def pg_conninfo(test_db_url: URL) -> str:
    return conninfo(admin_url(test_db_url.database))


@pytest.fixture
def sessions(pg_conninfo: str, fact_log: FactLog) -> Iterator[Any]:
    opened: list[Sess] = []

    def factory(fact: str, name: str) -> Sess:
        s = Sess(name, pg_conninfo, fact_log, fact)
        opened.append(s)
        return s

    yield factory
    for s in opened:
        s.close()
