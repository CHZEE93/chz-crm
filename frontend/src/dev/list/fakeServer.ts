/**
 * 개발 전용 가짜 응답 계층 (FE-03c) — FE-03b와 같은 방식(**fetch 대역**을 `createApiClient({ fetch })`에 넣는다).
 * 요청 가로채기 도구(MSW 등)는 쓰지 않는다. 테스트(tests/list-*.test.tsx)와 예시 화면(/dev/list)이 함께 쓴다.
 *
 * 흉내 내는 것(api-conventions §4·§6·§7·§8):
 *   GET  /api/v1/opportunities · /api/v1/accounts — `page`·`pageSize`(1~200, 넘으면 400 PAGE_SIZE_EXCEEDED)·`sort`(`-field`, 동률 id ASC)·
 *        `q`·`scope=mine|all`·`status`(반복 = IN)·`category` → `{ items, page, pageSize, total }`, 항목에 `version`
 *   GET  /api/v1/opportunities/:id — 상세(FE-03d): 단계 목록·`availableActions`·활동·Task·견적 요약·변경 이력, `ETag`
 *   POST /api/v1/opportunities/:id/actions/move-stage — `If-Match` 강한 형식 비교(다르면 412), `Idempotency-Key` 필수(없으면 400),
 *        이전 단계로는 `reason` 필수(없으면 422)
 * 시나리오(예시 화면 위 선택 상자): 지연·빈 결과·검색 0건·500·네트워크 오류·느린 재조회.
 */
import { buildOpportunityDetail, PIPELINE, TODAY, type LogEntry } from './detailFixtures';
import { ME, makeAccounts, makeOpportunities, type AccountItem, type OpportunityItem } from './fixtures';

export type Scenario = 'normal' | 'slow' | 'empty' | 'zero-search' | 'error500' | 'network' | 'slow-refetch';

export const SCENARIOS: readonly { value: Scenario; label: string }[] = [
  { value: 'normal', label: '정상 (지연 0.2초)' },
  { value: 'slow', label: '지연 (모든 응답 1.5초)' },
  { value: 'empty', label: '빈 결과 (데이터 0건)' },
  { value: 'zero-search', label: '검색 0건 (검색어가 있으면 0건)' },
  { value: 'error500', label: '오류 500 (INTERNAL_ERROR)' },
  { value: 'network', label: '네트워크 오류 (응답 없음)' },
  { value: 'slow-refetch', label: '느린 재조회 (첫 조회 뒤 2.5초)' },
];

export interface FakeServerOptions {
  /** 처음 시나리오(바꿀 때는 setScenario — 매 요청마다 읽는다) */
  initialScenario?: Scenario;
  /** 기본 지연(ms). 테스트는 0 */
  baseDelay?: number;
  slowDelay?: number;
  refetchDelay?: number;
  /** 응답 직전에 기다릴 약속(테스트가 재조회 중 상태를 붙잡아 볼 때) */
  gate?: (req: RecordedRequest) => Promise<void> | void;
}

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: string | undefined;
}

const TRACE_CHARS = '0123456789abcdef';
let traceSeq = 0;
function traceId(): string {
  traceSeq += 1;
  let s = '';
  let x = (traceSeq * 2654435761) >>> 0;
  for (let i = 0; i < 32; i++) {
    s += TRACE_CHARS[(x + i * 7) % 16];
    x = (x * 1103515245 + 12345) >>> 0;
  }
  return s;
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': traceId(), ...headers } });
}

function problem(status: number, code: string, detail: string | null, extra: Record<string, unknown> = {}): Response {
  const id = traceId();
  const body = {
    type: `https://chz-crm.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`,
    title: code,
    status,
    code,
    detail,
    traceId: id,
    errors: [],
    nextAction: null,
    related: [],
    ...extra,
  };
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': id } });
}

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('aborted', 'AbortError'));
    });
  });
}

type Row = Record<string, unknown> & { id: string; version: number };

interface ResourceDef<T extends Row> {
  rows: () => T[];
  sorts: Record<string, (row: T) => string | number | null>;
  search: (row: T) => string;
  filters: Record<string, (row: T, values: string[]) => boolean>;
}

const collator = new Intl.Collator('ko');

function compare(a: string | number | null, b: string | number | null): number {
  if (a === b) return 0;
  if (a === null) return 1; // null은 뒤로(오름차순 기준)
  if (b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

/** 금액 문자열 정렬용(가짜 서버 안에서만 — 화면 코드는 Decimal을 숫자로 바꾸지 않는다) */
const decimalKey = (v: string | null) => (v === null ? null : Number(v));

export function createFakeListServer(options: FakeServerOptions = {}) {
  const accounts = makeAccounts();
  const opportunities = makeOpportunities(accounts);
  const requests: RecordedRequest[] = [];
  const seenKeys = new Set<string>();
  /** 상세의 변경 이력에 보태지는 이번 세션의 변경(단계 이동) */
  const logs = new Map<string, LogEntry[]>();
  let current: Scenario = options.initialScenario ?? 'normal';
  const scenario = () => current;
  const baseDelay = options.baseDelay ?? 200;

  const resources: Record<string, ResourceDef<Row>> = {
    opportunities: {
      rows: () => opportunities as unknown as Row[],
      sorts: {
        name: (o) => (o as unknown as OpportunityItem).name,
        expectedAmount: (o) => decimalKey((o as unknown as OpportunityItem).expectedAmount),
        expectedCloseDate: (o) => (o as unknown as OpportunityItem).expectedCloseDate,
        lastActivityAt: (o) => (o as unknown as OpportunityItem).lastActivityAt,
        acceptedAmount: (o) => decimalKey((o as unknown as OpportunityItem).acceptedAmount),
        closedAt: (o) => (o as unknown as OpportunityItem).closedAt,
      },
      search: (o) => {
        const x = o as unknown as OpportunityItem;
        return `${x.name} ${x.account.name} ${x.number}`;
      },
      filters: {
        status: (o, v) => v.includes((o as unknown as OpportunityItem).status),
        ownerId: (o, v) => v.includes((o as unknown as OpportunityItem).owner.id),
      },
    },
    accounts: {
      rows: () => accounts as unknown as Row[],
      sorts: {
        name: (a) => (a as unknown as AccountItem).name,
        lastActivityAt: (a) => (a as unknown as AccountItem).lastActivityAt,
      },
      search: (a) => {
        const x = a as unknown as AccountItem;
        return `${x.accountNumber} ${x.name} ${x.domain}`;
      },
      filters: {
        status: (a, v) => v.includes((a as unknown as AccountItem).status),
        category: (a, v) => v.includes((a as unknown as AccountItem).category),
      },
    },
  };

  function list(resource: string, def: ResourceDef<Row>, query: URLSearchParams): Response {
    const page = Number(query.get('page') ?? '1');
    const pageSize = Number(query.get('pageSize') ?? '50');
    if (!Number.isInteger(pageSize) || pageSize < 1) return problem(400, 'INVALID_FILTER', 'pageSize가 올바르지 않습니다.');
    if (pageSize > 200) return problem(400, 'PAGE_SIZE_EXCEEDED', '한 번에 200건까지 조회할 수 있습니다.');
    let rows = def.rows();
    if (scenario() === 'empty') rows = [];
    const q = (query.get('q') ?? '').trim();
    if (q) rows = scenario() === 'zero-search' ? [] : rows.filter((r) => def.search(r).includes(q));
    if (query.get('scope') === 'mine') rows = rows.filter((r) => (r.owner as { id: string }).id === ME.id);
    for (const [key, fn] of Object.entries(def.filters)) {
      const values = query.getAll(key);
      if (values.length) rows = rows.filter((r) => fn(r, values));
    }
    const sort = (query.get('sort') ?? '').split(',').filter(Boolean);
    for (const s of sort) {
      const k = s.replace(/^-/, '');
      if (!def.sorts[k]) return problem(400, 'INVALID_SORT', `정렬할 수 없는 필드입니다: ${k}`);
    }
    rows = [...rows].sort((a, b) => {
      for (const s of sort) {
        const desc = s.startsWith('-');
        const get = def.sorts[s.replace(/^-/, '')]!;
        const c = compare(get(a), get(b));
        if (c !== 0) return desc ? -c : c;
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; // 동률 id ASC(api §4)
    });
    const total = rows.length;
    const items = rows.slice((page - 1) * pageSize, page * pageSize);
    void resource;
    return json({ items, page, pageSize, total });
  }

  function moveStage(id: string, req: RecordedRequest): Response {
    const opp = opportunities.find((o) => o.id === id);
    if (!opp) return problem(404, 'NOT_FOUND', null);
    if (!req.headers.get('Idempotency-Key')) return problem(400, 'IDEMPOTENCY_KEY_REQUIRED', null);
    const ifMatch = req.headers.get('If-Match');
    if (!ifMatch) return problem(428, 'PRECONDITION_REQUIRED', null, { nextAction: 'RELOAD' });
    if (ifMatch !== `"${opp.version}"`) return problem(412, 'VERSION_CONFLICT', null, { currentVersion: opp.version });
    let body: { stageId?: string; reason?: string } = {};
    try {
      body = JSON.parse(req.body ?? '{}') as { stageId?: string; reason?: string };
    } catch {
      /* 아래에서 409 */
    }
    const stage = PIPELINE.find((s) => s.id === body.stageId && s.category === 'OPEN');
    if (!stage || opp.status !== 'OPEN') return problem(409, 'INVALID_STATE_TRANSITION', null, { nextAction: 'RELOAD' });
    const from = PIPELINE.find((s) => s.id === opp.stage.id);
    const backward = !!from && stage.sortOrder < from.sortOrder;
    // 이전 단계로는 사유가 필요하다(screen-spec §5)
    if (backward && !body.reason?.trim()) {
      return problem(422, 'VALIDATION_ERROR', null, { errors: [{ field: 'reason', code: 'REASON_REQUIRED', message: '역행 사유를 입력해주세요.' }] });
    }
    const log = logs.get(opp.id) ?? [];
    log.unshift([`${TODAY} 15:30`, `단계 ${from?.label ?? opp.stage.name} → ${stage.label}${backward ? ` — 사유: ${body.reason!.trim()}` : ''}`, ME.name]);
    logs.set(opp.id, log);
    opp.stage = { id: stage.id, name: stage.label };
    opp.version += 1;
    return json(opp, 200, { ETag: `"${opp.version}"` });
  }

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://fake.invalid');
    const req: RecordedRequest = {
      method: init?.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    requests.push(req);
    const sc = scenario();
    const key = `${req.method} ${url.pathname}`;
    const first = !seenKeys.has(key);
    seenKeys.add(key);
    let delay = baseDelay;
    if (sc === 'slow') delay = options.slowDelay ?? 1500;
    if (sc === 'slow-refetch' && !first) delay = options.refetchDelay ?? 2500;
    await wait(delay, init?.signal);
    await options.gate?.(req);
    if (sc === 'network') throw new TypeError('Failed to fetch');
    if (sc === 'error500') return problem(500, 'INTERNAL_ERROR', null);

    const one = /^\/api\/v1\/opportunities\/([^/]+)$/.exec(url.pathname);
    if (one && req.method === 'GET') {
      const id = decodeURIComponent(one[1]!);
      const index = opportunities.findIndex((o) => o.id === id);
      if (index < 0) return problem(404, 'NOT_FOUND', null);
      const opp = opportunities[index]!;
      return json(buildOpportunityDetail(opp, accounts, index, logs.get(id) ?? []), 200, { ETag: `"${opp.version}"` });
    }

    const m = /^\/api\/v1\/([a-z-]+)(?:\/([^/]+)\/actions\/([a-z-]+))?$/.exec(url.pathname);
    const def = m ? resources[m[1]!] : undefined;
    if (!m || !def) return problem(404, 'NOT_FOUND', null);
    if (req.method === 'GET' && !m[2]) return list(m[1]!, def, url.searchParams);
    if (req.method === 'POST' && m[1] === 'opportunities' && m[3] === 'move-stage') return moveStage(decodeURIComponent(m[2]!), req);
    return problem(405, 'METHOD_NOT_ALLOWED', null);
  }) as typeof fetch;

  return {
    fetch: fetchImpl,
    requests,
    accounts,
    opportunities,
    setScenario: (s: Scenario) => {
      current = s;
    },
  };
}

export type FakeListServer = ReturnType<typeof createFakeListServer>;
