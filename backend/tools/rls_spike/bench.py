"""RLS 스파이크 기준 5: 대표 목록·집계 쿼리의 RLS 적용 전후 실행 계획과 p50·p95 (rules §2 기준 5).

**스파이크 환경 측정 도구다. 일반 테스트(pytest)에 포함되지 않는다.** 최종 성능 검증은 PHASE 4.

부하(오너 결정 DE-2): 기업당 고객 1만·기회 5만·활동 20만, 기업 2개, 동시 25.
테이블은 스파이크 전용 샘플(`spike_account`·`spike_opportunity`·`spike_activity`)이며 업무 스키마가 아니다.

측정 모드
- `rls_off`: 세 테이블의 RLS를 끈 상태(앱 자동 필터의 `company_id = :c` 조건만) — "적용 전"
- `rls_on`: `enable_tenant_rls()`와 같은 정책 + FORCE — "적용 후" (앱 조건 + 정책 식)
- `rls_only`: RLS 적용 + 쿼리에 `company_id` 조건 없음(정책 식만으로 거르는 경우, 참고값)

요청 1건 = `BEGIN; set_config('app.company_id', …, true); 쿼리…; COMMIT` (crm_app 접속, 요청마다 기업 무작위).

실행(저장소 루트, compose test 서비스 안):
    docker compose --profile test run --rm test python tools/rls_spike/bench.py --out /app/tools/rls_spike/out

결과: `<out>/result.json`, `<out>/plans.md`(모드별 EXPLAIN ANALYZE). 임시 DB는 끝나면 지운다.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import statistics
import threading
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.pool import NullPool

from chz_crm.devtools.migrations_check import temporary_database, upgrade_head
from chz_crm.shared.db_roles import APP_ROLE, OWNER_ROLE, PASSWORD_ENV
from chz_crm.shared.migration_ops import create_company, enable_tenant_rls
from chz_crm.shared.model import new_id

TABLES = ("spike_account", "spike_opportunity", "spike_activity")
STAGES = ("QUALIFY", "DISCOVER", "PROPOSE", "NEGOTIATE", "CLOSING")
USERS_PER_COMPANY = 20
SINCE = datetime(2026, 9, 1, tzinfo=UTC)  # 집계 기준 시각(바인드, SQL now() 미사용)

DDL = [
    """
    CREATE TABLE spike_account (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES company(id),
      name varchar(200) NOT NULL, owner_user_id uuid NOT NULL, status varchar(16) NOT NULL,
      created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
      UNIQUE (company_id, id))
    """,
    """
    CREATE TABLE spike_opportunity (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES company(id),
      account_id uuid NOT NULL, name varchar(200) NOT NULL, owner_user_id uuid NOT NULL,
      stage varchar(16) NOT NULL, status varchar(8) NOT NULL, amount numeric(18, 2) NOT NULL,
      expected_close_date date NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
      UNIQUE (company_id, id),
      FOREIGN KEY (company_id, account_id) REFERENCES spike_account (company_id, id))
    """,
    """
    CREATE TABLE spike_activity (
      id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES company(id),
      opportunity_id uuid NOT NULL, activity_type varchar(16) NOT NULL, subject varchar(200) NOT NULL,
      owner_user_id uuid NOT NULL, occurred_at timestamptz NOT NULL, created_at timestamptz NOT NULL,
      UNIQUE (company_id, id),
      FOREIGN KEY (company_id, opportunity_id) REFERENCES spike_opportunity (company_id, id))
    """,
    # 목록 정렬·필터용 (기업 선두 — data-model §1.1 "주요 인덱스의 선두")
    "CREATE INDEX ix_spike_opp_list ON spike_opportunity (company_id, status, updated_at DESC, id DESC)",
    "CREATE INDEX ix_spike_opp_owner ON spike_opportunity (company_id, owner_user_id, status)",
    "CREATE INDEX ix_spike_opp_account ON spike_opportunity (company_id, account_id)",
    "CREATE INDEX ix_spike_act_opp ON spike_activity (company_id, opportunity_id)",
    "CREATE INDEX ix_spike_act_time ON spike_activity (company_id, occurred_at)",
    "CREATE INDEX ix_spike_account_name ON spike_account (company_id, name)",
]


def load_statements(accounts: int, opps: int, activities: int) -> list[str]:
    """현재 트랜잭션의 기업 컨텍스트(`app.company_id`)로 데이터를 만든다. 결정적 난수(setseed)."""
    c = "current_setting('app.company_id')::uuid"
    users = f"(SELECT array_agg(uuidv7()) FROM generate_series(1, {USERS_PER_COMPANY}))"
    return [
        "SELECT setseed(0.42)",
        f"CREATE TEMP TABLE spike_users ON COMMIT DROP AS SELECT {users} AS u",
        f"""
        INSERT INTO spike_account (id, company_id, name, owner_user_id, status, created_at, updated_at)
        SELECT uuidv7(), {c}, 'account-' || g, (SELECT u[1 + (g % {USERS_PER_COMPANY})] FROM spike_users),
               CASE WHEN g % 20 = 0 THEN 'ARCHIVED' ELSE 'ACTIVE' END,
               timestamptz '2025-01-01' + (g || ' minutes')::interval,
               timestamptz '2026-01-01' + ((g * 7) % 300000 || ' minutes')::interval
        FROM generate_series(1, {accounts}) g
        """,
        f"""
        CREATE TEMP TABLE spike_acc_ids ON COMMIT DROP AS
          SELECT row_number() OVER (ORDER BY id) AS n, id FROM spike_account WHERE company_id = {c}
        """,
        f"""
        INSERT INTO spike_opportunity (id, company_id, account_id, name, owner_user_id, stage, status,
                                       amount, expected_close_date, created_at, updated_at)
        SELECT uuidv7(), {c}, a.id, 'opp-' || g,
               (SELECT u[1 + ((g * 3) % {USERS_PER_COMPANY})] FROM spike_users),
               (ARRAY{list(STAGES)!r})[1 + (g % 5)],
               CASE WHEN g % 10 < 6 THEN 'OPEN' WHEN g % 10 < 8 THEN 'WON' ELSE 'LOST' END,
               round((random() * 100000000)::numeric, 2),
               date '2026-01-01' + (g % 540),
               timestamptz '2025-06-01' + (g || ' minutes')::interval,
               timestamptz '2026-01-01' + ((g * 13) % 400000 || ' minutes')::interval
        FROM generate_series(1, {opps}) g
        JOIN spike_acc_ids a ON a.n = 1 + (g % {accounts})
        """,
        f"""
        CREATE TEMP TABLE spike_opp_ids ON COMMIT DROP AS
          SELECT row_number() OVER (ORDER BY id) AS n, id FROM spike_opportunity WHERE company_id = {c}
        """,
        f"""
        INSERT INTO spike_activity (id, company_id, opportunity_id, activity_type, subject,
                                    owner_user_id, occurred_at, created_at)
        SELECT uuidv7(), {c}, o.id, (ARRAY['CALL','MEETING','EMAIL','NOTE'])[1 + (g % 4)], 'act-' || g,
               (SELECT u[1 + ((g * 7) % {USERS_PER_COMPANY})] FROM spike_users),
               timestamptz '2026-01-01' + ((g * 17) % 480000 || ' minutes')::interval,
               timestamptz '2026-01-01' + ((g * 17) % 480000 || ' minutes')::interval
        FROM generate_series(1, {activities}) g
        JOIN spike_opp_ids o ON o.n = 1 + (g % {opps})
        """,
    ]


@dataclass(frozen=True)
class Query:
    key: str
    title: str
    #: (sql, params 생성 함수) 목록 — 한 요청에서 차례로 실행
    statements: list[str]


def queries(with_company_predicate: bool) -> list[Query]:
    """`with_company_predicate`: 앱 자동 필터가 붙이는 `company_id = :c` 조건을 넣는다."""
    co = "o.company_id = %(c)s AND " if with_company_predicate else ""
    ac = "a.company_id = %(c)s AND " if with_company_predicate else ""
    return [
        Query(
            "opp_list",
            "기회 목록: 상태·담당자 필터 + 고객명 조인, updated_at DESC·id DESC 정렬, 50건 페이지 + 총건수",
            [
                f"""SELECT o.id, o.name, o.stage, o.amount, o.updated_at, acc.name AS account_name
                    FROM spike_opportunity o
                    JOIN spike_account acc ON acc.company_id = o.company_id AND acc.id = o.account_id
                    WHERE {co}o.status = 'OPEN' AND o.owner_user_id = ANY(%(owners)s)
                    ORDER BY o.updated_at DESC, o.id DESC LIMIT 50 OFFSET %(offset)s""",
                f"""SELECT count(*) FROM spike_opportunity o
                    WHERE {co}o.status = 'OPEN' AND o.owner_user_id = ANY(%(owners)s)""",
            ],
        ),
        Query(
            "opp_list_all",
            "기회 목록(필터 없음): updated_at DESC·id DESC, 50건 페이지 + 총건수",
            [
                f"""SELECT o.id, o.name, o.stage, o.amount, o.updated_at FROM spike_opportunity o
                    WHERE {co}true ORDER BY o.updated_at DESC, o.id DESC LIMIT 50 OFFSET %(offset)s""",
                f"SELECT count(*) FROM spike_opportunity o WHERE {co}true",
            ],
        ),
        Query(
            "pipeline_agg",
            "파이프라인 집계: 열린 기회의 단계별 건수·금액 합계",
            [
                f"""SELECT o.stage, count(*), sum(o.amount) FROM spike_opportunity o
                    WHERE {co}o.status = 'OPEN' GROUP BY o.stage ORDER BY o.stage"""
            ],
        ),
        Query(
            "activity_agg",
            "활동 집계: 기준 시각 이후 활동의 기회 담당자별·유형별 건수 (활동 20만 ⋈ 기회 5만)",
            [
                f"""SELECT o.owner_user_id, a.activity_type, count(*)
                    FROM spike_activity a
                    JOIN spike_opportunity o ON o.company_id = a.company_id AND o.id = a.opportunity_id
                    WHERE {ac}a.occurred_at >= %(since)s
                    GROUP BY o.owner_user_id, a.activity_type"""
            ],
        ),
    ]


def role_conninfo(url: URL, role: str) -> str:
    return (
        f"host={url.host} port={url.port} dbname={url.database} user={role} "
        f"password={os.environ[PASSWORD_ENV[role]]} application_name=crm-rls-bench"
    )


def setup(url: URL, args: argparse.Namespace) -> list[UUID]:
    engine = create_engine(url, poolclass=NullPool)
    companies: list[UUID] = []
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        for ddl in DDL:
            conn.execute(text(ddl))
    for i in range(2):
        t0 = time.perf_counter()
        with engine.begin() as conn:
            conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
            cid = new_id()
            create_company(conn, company_id=cid, name=f"스파이크 가상기업 {i + 1}")
            # RLS가 아직 없는 샘플 테이블이지만 컨텍스트로 기업을 넣는다
            for stmt in load_statements(args.accounts, args.opps, args.activities):
                conn.execute(text(stmt))
        companies.append(cid)
        print(f"loaded company {i + 1} in {time.perf_counter() - t0:.1f}s", flush=True)
    with engine.connect() as conn:
        conn = conn.execution_options(isolation_level="AUTOCOMMIT")
        conn.execute(text("VACUUM ANALYZE spike_account, spike_opportunity, spike_activity"))
    engine.dispose()
    return companies


def set_rls(url: URL, enabled: bool) -> None:
    engine = create_engine(url, poolclass=NullPool)
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL ROLE {OWNER_ROLE}"))
        for t in TABLES:
            if enabled:
                exists = conn.execute(
                    text("SELECT count(*) FROM pg_policies WHERE tablename = :t"), {"t": t}
                ).scalar_one()
                if exists:
                    conn.execute(text(f"ALTER TABLE {t} ENABLE ROW LEVEL SECURITY"))
                    conn.execute(text(f"ALTER TABLE {t} FORCE ROW LEVEL SECURITY"))
                else:
                    enable_tenant_rls(t, conn)
            else:
                conn.execute(text(f"ALTER TABLE {t} NO FORCE ROW LEVEL SECURITY"))
                conn.execute(text(f"ALTER TABLE {t} DISABLE ROW LEVEL SECURITY"))
    engine.dispose()


def params_for(rng: random.Random, owners: dict[UUID, list[UUID]], company: UUID) -> dict[str, Any]:
    return {
        "c": company,
        "owners": rng.sample(owners[company], 5),
        "offset": 50 * rng.randrange(0, 20),
        "since": SINCE,
    }


def load_owners(conninfo: str, companies: list[UUID]) -> dict[UUID, list[UUID]]:
    out: dict[UUID, list[UUID]] = {}
    with psycopg.connect(conninfo) as conn:
        for c in companies:
            with conn.transaction():
                conn.execute("SELECT set_config('app.company_id', %s, true)", (str(c),))
                rows = conn.execute(
                    "SELECT DISTINCT owner_user_id FROM spike_opportunity WHERE company_id = %s",
                    (c,),
                ).fetchall()
                out[c] = [r[0] for r in rows]
    return out


def explain(conninfo: str, qs: list[Query], params: dict[str, Any]) -> dict[str, list[str]]:
    plans: dict[str, list[str]] = {}
    with psycopg.connect(conninfo) as conn:
        for q in qs:
            out: list[str] = []
            for stmt in q.statements:
                with conn.transaction():
                    conn.execute(
                        "SELECT set_config('app.company_id', %s, true)", (str(params["c"]),)
                    )
                    rows = conn.execute(
                        "EXPLAIN (ANALYZE, BUFFERS, COSTS OFF) " + stmt, params
                    ).fetchall()
                    out.append("\n".join(r[0] for r in rows))
            plans[q.key] = out
    return plans


def run_load(
    conninfo: str,
    qs: list[Query],
    owners: dict[UUID, list[UUID]],
    companies: list[UUID],
    concurrency: int,
    iterations: int,
    seed: int,
) -> dict[str, list[float]]:
    samples: dict[str, list[float]] = defaultdict(list)
    lock = threading.Lock()
    barrier = threading.Barrier(concurrency)
    errors: list[str] = []

    def worker(n: int) -> None:
        rng = random.Random(seed * 1000 + n)
        try:
            with psycopg.connect(conninfo) as conn:
                # 예열 1회
                for q in qs:
                    p = params_for(rng, owners, rng.choice(companies))
                    with conn.transaction():
                        conn.execute(
                            "SELECT set_config('app.company_id', %s, true)", (str(p["c"]),)
                        )
                        for stmt in q.statements:
                            conn.execute(stmt, p).fetchall()
                barrier.wait(timeout=60)
                local: dict[str, list[float]] = defaultdict(list)
                for _ in range(iterations):
                    order = list(qs)
                    rng.shuffle(order)
                    for q in order:
                        p = params_for(rng, owners, rng.choice(companies))
                        t0 = time.perf_counter()
                        with conn.transaction():
                            conn.execute(
                                "SELECT set_config('app.company_id', %s, true)", (str(p["c"]),)
                            )
                            for stmt in q.statements:
                                conn.execute(stmt, p).fetchall()
                        local[q.key].append((time.perf_counter() - t0) * 1000)
                with lock:
                    for k, v in local.items():
                        samples[k].extend(v)
        except Exception as exc:  # pragma: no cover - 측정 도구
            errors.append(repr(exc))

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(concurrency)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if errors:
        raise RuntimeError(errors[:3])
    return samples


def summarize(values: list[float]) -> dict[str, float]:
    v = sorted(values)
    q = statistics.quantiles(v, n=100, method="inclusive")
    return {
        "n": len(v),
        "p50_ms": round(statistics.median(v), 1),
        "p95_ms": round(q[94], 1),
        "max_ms": round(v[-1], 1),
        "mean_ms": round(statistics.fmean(v), 1),
    }


def server_info(url: URL) -> dict[str, str]:
    engine = create_engine(url, poolclass=NullPool)
    keys = (
        "server_version",
        "shared_buffers",
        "work_mem",
        "effective_cache_size",
        "max_parallel_workers_per_gather",
        "random_page_cost",
        "jit",
    )
    with engine.connect() as conn:
        info = {k: str(conn.execute(text(f"SHOW {k}")).scalar_one()) for k in keys}
        for t in TABLES:
            info[f"rows.{t}"] = str(conn.execute(text(f"SELECT count(*) FROM {t}")).scalar_one())
            info[f"size.{t}"] = str(
                conn.execute(
                    text("SELECT pg_size_pretty(pg_total_relation_size(:t))"), {"t": t}
                ).scalar_one()
            )
    engine.dispose()
    info["client_cpu_count"] = str(os.cpu_count())
    return info


def main() -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--accounts", type=int, default=10_000)
    ap.add_argument("--opps", type=int, default=50_000)
    ap.add_argument("--activities", type=int, default=200_000)
    ap.add_argument("--concurrency", type=int, default=25)
    ap.add_argument("--iterations", type=int, default=20, help="스레드당 쿼리 종류별 반복 횟수")
    ap.add_argument(
        "--rounds", type=int, default=2, help="모드 순환 횟수(off→on→only를 반복, 순서 영향 완화)"
    )
    ap.add_argument(
        "--modes",
        default="rls_off,rls_on,rls_only",
        help="측정 순서(쉼표 구분). 순서 영향을 보려면 뒤집어 한 번 더 돌린다",
    )
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--out", type=Path, default=Path("tools/rls_spike/out"))
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    with temporary_database(prefix="crm_rlsbench") as url:
        upgrade_head(url)
        companies = setup(url, args)
        info = server_info(url)
        conninfo = role_conninfo(url, APP_ROLE)
        owners = load_owners(conninfo, companies)
        probe = params_for(random.Random(1), owners, companies[0])
        all_modes = {
            "rls_off": (False, queries(True)),
            "rls_on": (True, queries(True)),
            "rls_only": (True, queries(False)),
        }
        modes = {m: all_modes[m] for m in args.modes.split(",")}
        plans: dict[str, dict[str, list[str]]] = {}
        samples: dict[str, dict[str, list[float]]] = {m: defaultdict(list) for m in modes}
        for rnd in range(args.rounds):
            for mode, (enabled, qs) in modes.items():
                set_rls(url, enabled)
                if rnd == 0:
                    plans[mode] = explain(conninfo, qs, probe)
                t0 = time.perf_counter()
                got = run_load(
                    conninfo,
                    qs,
                    owners,
                    companies,
                    args.concurrency,
                    args.iterations,
                    args.seed + rnd,
                )
                for k, v in got.items():
                    samples[mode][k].extend(v)
                print(f"round {rnd + 1} {mode}: {time.perf_counter() - t0:.1f}s", flush=True)
        result = {
            "config": {k: (str(v) if isinstance(v, Path) else v) for k, v in vars(args).items()},
            "server": info,
            "summary": {m: {k: summarize(v) for k, v in s.items()} for m, s in samples.items()},
        }
        (args.out / "result.json").write_text(
            json.dumps(result, ensure_ascii=False, indent=2), "utf-8"
        )
        lines = ["# RLS 스파이크 실행 계획 (EXPLAIN ANALYZE, BUFFERS, COSTS OFF)", ""]
        for mode, by_q in plans.items():
            lines += [f"## {mode}", ""]
            for key, stmts in by_q.items():
                for i, plan in enumerate(stmts):
                    lines += [f"### {mode} / {key} / 문장 {i + 1}", "", "```text", plan, "```", ""]
        (args.out / "plans.md").write_text("\n".join(lines), "utf-8")
        print(json.dumps(result["summary"], ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
