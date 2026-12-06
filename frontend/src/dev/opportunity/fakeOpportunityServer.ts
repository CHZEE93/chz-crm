/**
 * 영업기회 가짜 응답 계층 — **개발 전용**(V3-FE). `fetch` 대역으로 `/api/v1/pipeline-stages`·`/opportunities*`·`/lookups/code-sets/LOSS_REASON/values`를
 * 계약(backend/openapi/openapi.json, 71d648d)대로 흉내 낸다. 그 밖의 경로(`/accounts`·`/contacts`·구성원 조회 …)는 고객 가짜 응답 계층(fakeCustomerServer)이 답한다.
 * Backend 핸들러는 이 시점에 구현 중이라 화면 개발·테스트·브라우저 확인은 이 서버로 한다. **실서버 대조는 하지 않았다**.
 *
 * 흉내 내는 것: 접근 범위(영업 담당자 = 자기 소유만, 영업 관리자 = 전체), `availableActions`(서버 `domain/opportunity_rules.py`와 같은 규칙: 상태로 막히면
 * `INVALID_STATE_TRANSITION`, 재개·이관은 영업 관리자만), 강한 ETag·If-Match(428·412), 멱등 키, 422 필드 오류(필수·역행 사유·실패 사유 선택·메모·재개 단계·금액 자릿수),
 * 409(`INVALID_STATE_TRANSITION`·`ACCOUNT_ARCHIVED`·`CONTACT_NOT_IN_ACCOUNT`·`INACTIVE_ASSIGNEE`), 단계 이력, 단계별 요약(`stage-summary`), 목록 필터·정렬·페이지.
 * 가상 데이터만 쓴다. 금액은 Decimal 문자열(KRW는 소수 0자리).
 */
import type { OpportunityDetail, OpportunityItem, PipelineStageOut, StageHistoryEntry, StageRef } from '../../api/generated';
import { createFakeCustomerServer, ME, MEMBERS, OTHER, type FakeCustomerServer, type ViewerRole } from '../customer/fakeCustomerServer';

export type { ViewerRole };
export { ME, MEMBERS, OTHER };

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const TS = '2026-11-20T01:00:00Z';
const CURRENCY = 'KRW';

export const STAGES: PipelineStageOut[] = [
  { id: 's-qual', pipelineId: 'pl-1', stageKey: 'QUALIFICATION', label: '자격 확인', category: 'OPEN', sortOrder: 10, isActive: true, allowsQuoteSend: false },
  { id: 's-prop', pipelineId: 'pl-1', stageKey: 'PROPOSAL', label: '제안', category: 'OPEN', sortOrder: 20, isActive: true, allowsQuoteSend: true },
  { id: 's-nego', pipelineId: 'pl-1', stageKey: 'NEGOTIATION', label: '협상', category: 'OPEN', sortOrder: 30, isActive: true, allowsQuoteSend: true },
  { id: 's-won', pipelineId: 'pl-1', stageKey: 'WON', label: '성공', category: 'WON', sortOrder: 90, isActive: true, allowsQuoteSend: false },
  { id: 's-lost', pipelineId: 'pl-1', stageKey: 'LOST', label: '실패', category: 'LOST', sortOrder: 99, isActive: true, allowsQuoteSend: false },
];

/** 실패 사유 코드셋 `LOSS_REASON`의 활성 코드값 6종(옛 NO_BUDGET·TIMING은 비활성이라 안 나온다). `OTHER`(기타)는 `requiresNote` */
export const LOSS_REASONS = [
  { id: 'lr-price', code: 'PRICE', label: '예산/가격', sortOrder: 10, requiresNote: false },
  { id: 'lr-comp', code: 'COMPETITOR', label: '경쟁사', sortOrder: 20, requiresNote: false },
  { id: 'lr-hold', code: 'HOLD', label: '프로젝트 보류·취소', sortOrder: 30, requiresNote: false },
  { id: 'lr-mismatch', code: 'MISMATCH', label: '요구 불일치', sortOrder: 40, requiresNote: false },
  { id: 'lr-noresp', code: 'NO_RESPONSE', label: '무응답', sortOrder: 50, requiresNote: false },
  { id: 'lr-etc', code: 'OTHER', label: '기타', sortOrder: 90, requiresNote: true },
];

export interface FakeOpportunity {
  id: string;
  opportunityNumber: string;
  name: string;
  accountId: string;
  primaryContactId: string | null;
  owner: { id: string; name: string };
  stageId: string;
  lastOpenStageId: string | null;
  status: 'OPEN' | 'WON' | 'LOST';
  expectedAmount: string | null;
  expectedCloseDate: string | null;
  wonAmount: string | null;
  lossReasonId: string | null;
  closeNote: string | null;
  closedAt: string | null;
  closedOwner: { id: string; name: string } | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Recorded {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  status: number;
}

export interface FakeOpportunityServer {
  fetch: typeof fetch;
  opportunities: FakeOpportunity[];
  /** 고객·담당자·구성원 조회를 답하는 고객 가짜 응답 계층 */
  customers: FakeCustomerServer;
  /** 받은 요청 기록(영업기회·단계·실패 사유 경로) */
  log: Recorded[];
  setRole: (r: ViewerRole) => void;
  role: () => ViewerRole;
  /** 다른 사용자가 먼저 수정한 상황 — 버전을 올리고 값을 바꾼다 */
  concurrentEdit: (id: string, patch: Partial<FakeOpportunity>) => void;
  /** 다음 N개 요청(조건에 맞는)을 이 상태로 실패시킨다 */
  failNext: (f: { match: RegExp; status: number; code?: string; times?: number; errors?: { field: string; code: string }[] }) => void;
  setLatency: (ms: number) => void;
  /** 단계를 쓰지 않게(재개의 `직전 단계 사용 불가` 경우) */
  setStageActive: (stageId: string, active: boolean) => void;
}

const stageRef = (id: string): StageRef => {
  const s = STAGES.find((x) => x.id === id)!;
  return { id: s.id, label: s.label, category: s.category, stageKey: s.stageKey };
};
const money = (amount: string | null) => (amount === null ? null : { currency: CURRENCY, amount });

function seed(): FakeOpportunity[] {
  const base = { primaryContactId: null, owner: ME, lastOpenStageId: null, status: 'OPEN' as const, expectedAmount: null, expectedCloseDate: null, wonAmount: null, lossReasonId: null, closeNote: null, closedAt: null, closedOwner: null, version: 1, createdAt: TS, updatedAt: TS };
  const o = (x: Partial<FakeOpportunity> & Pick<FakeOpportunity, 'id' | 'opportunityNumber' | 'name' | 'accountId' | 'stageId'>): FakeOpportunity => ({ ...base, ...x });
  return [
    o({ id: 'op-0412', opportunityNumber: 'OP-0412', name: '라인 증설', accountId: 'a-0031', stageId: 's-prop', primaryContactId: 'c-0001', expectedAmount: '85000000', expectedCloseDate: '2099-12-20', version: 3, updatedAt: '2026-11-28T01:00:00Z' }),
    o({ id: 'op-0413', opportunityNumber: 'OP-0413', name: '설비 교체 건', accountId: 'a-0031', stageId: 's-qual', expectedAmount: '12000000', expectedCloseDate: '2020-01-15', updatedAt: '2026-11-27T01:00:00Z' }),
    o({ id: 'op-0414', opportunityNumber: 'OP-0414', name: '연간 공급', accountId: 'a-0077', stageId: 's-nego', expectedAmount: '90000000', expectedCloseDate: '2099-12-15', updatedAt: '2026-11-26T01:00:00Z' }),
    o({ id: 'op-0415', opportunityNumber: 'OP-0415', name: '자동화 라인', accountId: 'a-0102', stageId: 's-prop', owner: OTHER, expectedAmount: '30000000', expectedCloseDate: '2099-11-30', updatedAt: '2026-11-25T01:00:00Z' }),
    o({ id: 'op-0416', opportunityNumber: 'OP-0416', name: '파일럿 도입', accountId: 'a-0077', stageId: 's-qual', updatedAt: '2026-11-24T01:00:00Z' }),
    o({ id: 'op-0420', opportunityNumber: 'OP-0420', name: '성공한 건', accountId: 'a-0031', stageId: 's-won', status: 'WON', lastOpenStageId: 's-nego', expectedAmount: '80000000', wonAmount: '76000000', closedAt: '2026-11-18T01:00:00Z', closedOwner: ME, updatedAt: '2026-11-18T01:00:00Z' }),
    o({ id: 'op-0421', opportunityNumber: 'OP-0421', name: '실패한 건', accountId: 'a-0077', stageId: 's-lost', status: 'LOST', lastOpenStageId: 's-prop', lossReasonId: 'lr-price', closeNote: '예산 삭감', closedAt: '2026-11-19T01:00:00Z', closedOwner: ME, expectedAmount: '20000000', updatedAt: '2026-11-19T01:00:00Z' }),
  ];
}

interface Cached {
  fingerprint: string;
  status: number;
  body: string;
  headers: Record<string, string>;
}

const dec = (v: unknown): v is string => typeof v === 'string' && /^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(v);

export function createFakeOpportunityServer(opts: { role?: ViewerRole; latencyMs?: number; customers?: FakeCustomerServer } = {}): FakeOpportunityServer {
  const customers = opts.customers ?? createFakeCustomerServer({ role: opts.role ?? 'rep' });
  const opportunities = seed();
  const stages = STAGES.map((s) => ({ ...s }));
  const history = new Map<string, StageHistoryEntry[]>();
  let role: ViewerRole = opts.role ?? 'rep';
  let latency = opts.latencyMs ?? 0;
  let seq = 600;
  let hseq = 0;
  const log: Recorded[] = [];
  const idem = new Map<string, Cached>();
  const failures: { match: RegExp; status: number; code?: string; times: number; errors?: { field: string; code: string }[] }[] = [];

  history.set('op-0412', [
    { id: 'h-1', transition: 'ADVANCE', fromStage: stageRef('s-qual'), toStage: stageRef('s-prop'), fromStatus: 'OPEN', toStatus: 'OPEN', reason: null, changedBy: ME, changedAt: '2026-11-22T05:30:00Z', owner: ME, lossReason: null, amount: money('85000000') },
  ]);

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': TRACE, ...headers } });
  const problem = (status: number, code: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify({ type: `https://chz-crm.invalid/problems/${code.toLowerCase()}`, title: code, status, code, detail: null, traceId: TRACE, errors: [], nextAction: null, related: [], ...extra }), {
      status,
      headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': TRACE, ...headers },
    });
  const MESSAGES: Record<string, string> = {
    REQUIRED: '필수 항목입니다.',
    REASON_REQUIRED: '이전 단계로 되돌리려면 사유를 입력해 주세요.',
    NOTE_REQUIRED: '선택한 실패 사유는 메모가 필요합니다.',
    INVALID_CHOICE: '선택할 수 없는 값입니다.',
    DECIMAL_SCALE_EXCEEDED: '소수 자릿수가 너무 많습니다.',
    INVALID_DECIMAL: '숫자 형식이 아닙니다.',
  };
  const validation = (errors: { field: string; code: string; message?: string }[]) => problem(422, 'VALIDATION_ERROR', { errors: errors.map((e) => ({ message: MESSAGES[e.code] ?? e.code, ...e })), nextAction: 'FIX_FIELDS' });
  const notFound = () => problem(404, 'NOT_FOUND');
  const etag = (v: number) => ({ ETag: `"${v}"` });
  const ifMatch = (h: Headers, version: number): Response | null => {
    const v = h.get('If-Match');
    if (!v) return problem(428, 'PRECONDITION_REQUIRED');
    if (v !== `"${version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: version });
    return null;
  };

  const isManager = () => role !== 'rep';
  const visible = (o: FakeOpportunity) => isManager() || o.owner.id === ME.id;
  const memberRef = (id: unknown) => {
    const m = MEMBERS.find((x) => x.userId === id);
    return m ? { id: m.userId, name: m.displayName } : null;
  };
  const accountOf = (id: string) => customers.accounts.find((a) => a.id === id);
  const stageOf = (id: string) => stages.find((s) => s.id === id)!;

  const accountRef = (id: string) => {
    const a = accountOf(id);
    return { id, name: a?.name ?? '알 수 없음', accountNumber: a?.accountNumber ?? '—' };
  };
  const item = (o: FakeOpportunity): OpportunityItem => {
    const lr = LOSS_REASONS.find((x) => x.id === o.lossReasonId);
    return {
      id: o.id,
      opportunityNumber: o.opportunityNumber,
      name: o.name,
      account: accountRef(o.accountId),
      owner: o.owner,
      stage: stageRef(o.stageId),
      status: o.status,
      expectedAmount: money(o.expectedAmount),
      expectedCloseDate: o.expectedCloseDate,
      wonAmount: money(o.wonAmount),
      lossReason: lr ? { id: lr.id, code: lr.code, label: lr.label } : null,
      closedAt: o.closedAt,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      version: o.version,
    };
  };
  const actions = (o: FakeOpportunity) => {
    const out: { action: string; enabled: boolean; reasonCode: string | null }[] = [];
    const blocked = (open: boolean) => (open ? (o.status === 'OPEN' ? null : 'INVALID_STATE_TRANSITION') : o.status === 'LOST' ? null : 'INVALID_STATE_TRANSITION');
    for (const a of ['update', 'change-stage', 'lose']) out.push({ action: a, enabled: blocked(true) === null, reasonCode: blocked(true) });
    if (isManager()) {
      out.push({ action: 'reopen', enabled: blocked(false) === null, reasonCode: blocked(false) });
      out.push({ action: 'transfer', enabled: true, reasonCode: null });
    }
    return out;
  };
  const detail = (o: FakeOpportunity): OpportunityDetail => {
    const c = o.primaryContactId ? customers.contacts.find((x) => x.id === o.primaryContactId) : null;
    const last = o.lastOpenStageId ? stageRef(o.lastOpenStageId) : null;
    return {
      ...item(o),
      account: accountRef(o.accountId),
      availableActions: actions(o),
      closeNote: o.closeNote,
      closedOwner: o.closedOwner,
      integration: null, // C-10 계약(ad6bcaa)에서 필수가 된 연동 요약 — 이 가짜 계층은 수락을 흉내 내지 않는다
      lastOpenStage: last,
      pipelineId: 'pl-1',
      primaryContact: c ? { id: c.id, name: c.name } : null,
      relatedCounts: { activities: null, openTasks: null, quotations: null },
      sourceLeadId: null,
      wonQuotationRevisionId: null,
    };
  };

  function page<T>(rows: T[], q: URLSearchParams) {
    const pageNo = Math.max(1, Number(q.get('page') ?? 1));
    const pageSize = Number(q.get('pageSize') ?? 50);
    if (pageSize > 200) throw problem(400, 'PAGE_SIZE_EXCEEDED');
    return { items: rows.slice((pageNo - 1) * pageSize, pageNo * pageSize), page: pageNo, pageSize, total: rows.length };
  }
  const cmpDecimal = (a: string, b: string) => {
    const [ai = '', af = ''] = a.split('.');
    const [bi = '', bf = ''] = b.split('.');
    const x = ai.padStart(20, '0') + af.padEnd(6, '0');
    const y = bi.padStart(20, '0') + bf.padEnd(6, '0');
    return x < y ? -1 : x > y ? 1 : 0;
  };
  function sortRows(rows: FakeOpportunity[], sort: string | null) {
    const keys = (sort ?? '-updatedAt').split(',').filter(Boolean);
    const allowed = ['closedAt', 'createdAt', 'expectedAmount', 'expectedCloseDate', 'name', 'opportunityNumber', 'updatedAt'];
    for (const k of keys) if (!allowed.includes(k.replace(/^-/, ''))) throw problem(400, 'INVALID_SORT');
    return [...rows].sort((a, b) => {
      for (const k of keys) {
        const f = k.replace(/^-/, '') as keyof FakeOpportunity;
        const av = (a[f] as string | null) ?? '';
        const bv = (b[f] as string | null) ?? '';
        const c = f === 'expectedAmount' ? cmpDecimal(av || '0', bv || '0') : av.localeCompare(bv, 'ko');
        if (c) return k.startsWith('-') ? -c : c;
      }
      return a.id.localeCompare(b.id);
    });
  }
  /** 목록과 stage-summary가 같은 필터(검색·상태·소유자·고객)를 쓴다 — `stageId`는 목록만 */
  function filtered(q: URLSearchParams, withStage: boolean) {
    let rows = opportunities.filter(visible);
    const status = q.getAll('status');
    const owner = q.getAll('ownerUserId');
    const account = q.getAll('accountId');
    const stage = q.getAll('stageId');
    const term = (q.get('q') ?? '').trim().toLowerCase();
    if (status.length) rows = rows.filter((o) => status.includes(o.status));
    if (owner.length) rows = rows.filter((o) => owner.includes(o.owner.id));
    if (account.length) rows = rows.filter((o) => account.includes(o.accountId));
    if (withStage && stage.length) rows = rows.filter((o) => stage.includes(o.stageId));
    if (term) rows = rows.filter((o) => o.name.toLowerCase().includes(term) || o.opportunityNumber.toLowerCase().includes(term));
    return rows;
  }
  const sum = (rows: FakeOpportunity[]) => rows.reduce((t, o) => t + BigInt(o.expectedAmount ?? '0'), 0n).toString();

  const now = () => new Date().toISOString();
  function record(o: FakeOpportunity, transition: StageHistoryEntry['transition'], from: { stageId: string | null; status: FakeOpportunity['status'] | null }, reason: string | null, lossReasonId: string | null = null) {
    const list = history.get(o.id) ?? [];
    list.push({
      id: `h-${++hseq + 100}`,
      transition,
      fromStage: from.stageId ? stageRef(from.stageId) : null,
      toStage: stageRef(o.stageId),
      fromStatus: from.status,
      toStatus: o.status,
      reason,
      changedBy: role === 'rep' ? ME : { id: 'u-manager', name: '한도윤' },
      changedAt: now(),
      owner: o.owner,
      lossReason: LOSS_REASONS.find((x) => x.id === lossReasonId) ? { id: lossReasonId!, code: LOSS_REASONS.find((x) => x.id === lossReasonId)!.code, label: LOSS_REASONS.find((x) => x.id === lossReasonId)!.label } : null,
      amount: money(o.expectedAmount),
    });
    history.set(o.id, list);
  }
  const bump = (o: FakeOpportunity) => {
    o.version += 1;
    o.updatedAt = now();
  };
  const checkMoney = (m: unknown, errors: { field: string; code: string }[]): string | null => {
    if (m === null || m === undefined) return null;
    const x = m as { currency?: string; amount?: unknown };
    if (!dec(x.amount)) {
      errors.push({ field: 'expectedAmount.amount', code: 'INVALID_DECIMAL' });
      return null;
    }
    if (x.amount.includes('.')) {
      errors.push({ field: 'expectedAmount.amount', code: 'DECIMAL_SCALE_EXCEEDED' });
      return null;
    }
    return x.amount;
  };
  const checkContact = (accountId: string, contactId: unknown): Response | null => {
    if (!contactId) return null;
    const c = customers.contacts.find((x) => x.id === contactId);
    if (!c || c.accountId !== accountId || c.status !== 'ACTIVE') return problem(409, 'CONTACT_NOT_IN_ACCOUNT');
    return null;
  };

  async function handle(method: string, path: string, q: URLSearchParams, headers: Headers, body: unknown): Promise<Response> {
    let m: RegExpExecArray | null;
    if (method === 'GET' && path === '/pipeline-stages') return json(200, { items: stages });
    if ((m = /^\/lookups\/code-sets\/([^/]+)\/values$/.exec(path)) && method === 'GET' && decodeURIComponent(m[1]!) === 'LOSS_REASON') return json(200, { items: LOSS_REASONS });

    if (method === 'GET' && path === '/opportunities') {
      const rows = sortRows(filtered(q, true), q.get('sort'));
      const p = page(rows, q);
      return json(200, { ...p, items: p.items.map(item) });
    }
    if (method === 'GET' && path === '/opportunities/stage-summary') {
      const rows = filtered(q, false);
      // 서버처럼 상태 필터에 해당하는 범주의 단계만 돌려준다(OPEN이면 진행 단계만)
      const statusFilter = q.getAll('status');
      const items = stages
        .filter((s) => (s.isActive || rows.some((o) => o.stageId === s.id)) && (!statusFilter.length || statusFilter.includes(s.category)))
        .map((s) => {
          const rs = rows.filter((o) => o.stageId === s.id);
          return { stage: stageRef(s.id), sortOrder: s.sortOrder, count: rs.length, expectedAmount: { currency: CURRENCY, amount: sum(rs) } };
        });
      return json(200, { currency: CURRENCY, total: rows.length, items });
    }
    if (method === 'POST' && path === '/opportunities') {
      const b = body as Record<string, unknown>;
      const errors: { field: string; code: string }[] = [];
      if (!b.name || !String(b.name).trim()) errors.push({ field: 'name', code: 'REQUIRED' });
      if (!b.accountId) errors.push({ field: 'accountId', code: 'REQUIRED' });
      const amount = checkMoney(b.expectedAmount, errors);
      if (errors.length) return validation(errors);
      const acc = accountOf(String(b.accountId));
      if (!acc) return validation([{ field: 'accountId', code: 'INVALID_CHOICE' }]);
      if (acc.status !== 'ACTIVE') return problem(409, 'ACCOUNT_ARCHIVED');
      const bad = checkContact(acc.id, b.primaryContactId);
      if (bad) return bad;
      const owner = b.ownerUserId ? memberRef(b.ownerUserId) : ME;
      if (!owner) return problem(409, 'INACTIVE_ASSIGNEE');
      const n = ++seq;
      const o: FakeOpportunity = {
        id: `op-${n}`,
        opportunityNumber: `OP-${n}`,
        name: String(b.name).trim(),
        accountId: acc.id,
        primaryContactId: (b.primaryContactId as string) ?? null,
        owner,
        stageId: 's-qual',
        lastOpenStageId: null,
        status: 'OPEN',
        expectedAmount: amount,
        expectedCloseDate: (b.expectedCloseDate as string) ?? null,
        wonAmount: null,
        lossReasonId: null,
        closeNote: null,
        closedAt: null,
        closedOwner: null,
        version: 1,
        createdAt: now(),
        updatedAt: now(),
      };
      opportunities.unshift(o);
      return json(201, detail(o), { ...etag(o.version), Location: `/api/v1/opportunities/${o.id}` });
    }

    if ((m = /^\/opportunities\/([^/]+)\/stage-history$/.exec(path)) && method === 'GET') {
      const o = opportunities.find((x) => x.id === m![1] && visible(x));
      if (!o) return notFound();
      return json(200, { items: history.get(o.id) ?? [] });
    }
    if ((m = /^\/opportunities\/([^/]+)$/.exec(path))) {
      const o = opportunities.find((x) => x.id === m![1] && visible(x));
      if (!o) return notFound();
      if (method === 'GET') return json(200, detail(o), etag(o.version));
      if (method === 'PATCH') {
        const pre = ifMatch(headers, o.version);
        if (pre) return pre;
        if (o.status !== 'OPEN') return problem(409, 'INVALID_STATE_TRANSITION', { nextAction: 'RELOAD' });
        const b = body as Record<string, unknown>;
        const errors: { field: string; code: string }[] = [];
        if ('name' in b && (!b.name || !String(b.name).trim())) errors.push({ field: 'name', code: 'REQUIRED' });
        const amount = 'expectedAmount' in b ? checkMoney(b.expectedAmount, errors) : o.expectedAmount;
        if (errors.length) return validation(errors);
        if ('primaryContactId' in b) {
          const bad = checkContact(o.accountId, b.primaryContactId);
          if (bad) return bad;
          o.primaryContactId = (b.primaryContactId as string | null) ?? null;
        }
        if ('name' in b) o.name = String(b.name).trim();
        if ('expectedAmount' in b) o.expectedAmount = amount;
        if ('expectedCloseDate' in b) o.expectedCloseDate = (b.expectedCloseDate as string | null) ?? null;
        bump(o);
        return json(200, detail(o), etag(o.version));
      }
    }
    if ((m = /^\/opportunities\/([^/]+)\/actions\/(change-stage|lose|reopen|transfer)$/.exec(path)) && method === 'POST') {
      const o = opportunities.find((x) => x.id === m![1] && visible(x));
      if (!o) return notFound();
      const verb = m[2]!;
      if ((verb === 'reopen' || verb === 'transfer') && !isManager()) return problem(403, 'FORBIDDEN');
      const pre = ifMatch(headers, o.version);
      if (pre) return pre;
      const b = (body ?? {}) as Record<string, unknown>;
      const blocked = () => problem(409, 'INVALID_STATE_TRANSITION', { nextAction: 'RELOAD', detail: o.status === 'WON' ? '수주(성공)한 영업기회는 바꿀 수 없습니다.' : '실패(Lost) 처리된 영업기회입니다.' });

      if (verb === 'change-stage') {
        if (o.status !== 'OPEN') return blocked();
        const target = stages.find((s) => s.id === b.stageId);
        if (!target || target.category !== 'OPEN' || !target.isActive) return validation([{ field: 'stageId', code: 'INVALID_CHOICE' }]);
        if (target.id === o.stageId) return problem(409, 'INVALID_STATE_TRANSITION', { nextAction: 'RELOAD', detail: '이미 그 단계에 있습니다.' });
        const back = target.sortOrder < stageOf(o.stageId).sortOrder;
        const reason = String(b.reason ?? '').trim();
        if (back && !reason) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
        const from = { stageId: o.stageId, status: o.status };
        o.stageId = target.id;
        bump(o);
        record(o, back ? 'REGRESS' : 'ADVANCE', from, reason || null);
        return json(200, detail(o), etag(o.version));
      }
      if (verb === 'lose') {
        if (o.status !== 'OPEN') return blocked();
        const code = LOSS_REASONS.find((x) => x.id === b.lossReasonCode);
        if (!b.lossReasonCode) return validation([{ field: 'lossReasonCode', code: 'REQUIRED' }]);
        if (!code) return validation([{ field: 'lossReasonCode', code: 'INVALID_CHOICE' }]);
        const note = String(b.note ?? '').trim();
        if (code.requiresNote && !note) return validation([{ field: 'note', code: 'NOTE_REQUIRED' }]);
        const from = { stageId: o.stageId, status: o.status };
        o.lastOpenStageId = o.stageId;
        o.stageId = 's-lost';
        o.status = 'LOST';
        o.closedAt = now();
        o.closedOwner = o.owner;
        o.lossReasonId = code.id;
        o.closeNote = note || null;
        bump(o);
        record(o, 'LOSE', from, note || null, code.id);
        return json(200, detail(o), etag(o.version));
      }
      if (verb === 'reopen') {
        if (o.status !== 'LOST') return blocked();
        const reason = String(b.reason ?? '').trim();
        if (!reason) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
        const last = o.lastOpenStageId ? stageOf(o.lastOpenStageId) : null;
        let chosen: string;
        if (last && last.isActive && last.category === 'OPEN') {
          if (b.targetStageId && b.targetStageId !== last.id) return validation([{ field: 'targetStageId', code: 'INVALID_CHOICE' }]);
          chosen = last.id;
        } else {
          const t = stages.find((s) => s.id === b.targetStageId);
          if (!b.targetStageId) return validation([{ field: 'targetStageId', code: 'REQUIRED' }]);
          if (!t || t.category !== 'OPEN' || !t.isActive) return validation([{ field: 'targetStageId', code: 'INVALID_CHOICE' }]);
          chosen = t.id;
        }
        const from = { stageId: o.stageId, status: o.status };
        o.stageId = chosen;
        o.status = 'OPEN';
        o.closedAt = null;
        o.closedOwner = null;
        o.lossReasonId = null;
        o.closeNote = null;
        bump(o);
        record(o, 'REOPEN', from, reason);
        return json(200, detail(o), etag(o.version));
      }
      // transfer
      const owner = memberRef(b.ownerUserId);
      if (!owner) return problem(409, 'INACTIVE_ASSIGNEE');
      if (owner.id !== o.owner.id) {
        const from = { stageId: o.stageId, status: o.status };
        o.owner = owner;
        bump(o);
        record(o, 'TRANSFER', from, null);
      }
      return json(200, detail(o), etag(o.version));
    }
    return problem(404, 'NOT_FOUND', { detail: `fake: ${method} ${path}` });
  }

  const own = (path: string) => path === '/pipeline-stages' || path.startsWith('/opportunities') || /^\/lookups\/code-sets\/LOSS_REASON\/values$/.test(path);

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://fake.invalid');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, '');
    if (!own(path)) return customers.fetch(input, init);
    const headers = new Headers(init?.headers);
    let body: unknown;
    if (typeof init?.body === 'string' && init.body) body = JSON.parse(init.body);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (latency > 0) await new Promise((r) => setTimeout(r, latency));
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');

    const rec: Recorded = { method, path, query: url.searchParams, headers, body, status: 0 };
    log.push(rec);

    const fi = failures.findIndex((f) => f.match.test(`${method} ${path}${url.search}`));
    if (fi >= 0) {
      const f = failures[fi]!;
      if (--f.times <= 0) failures.splice(fi, 1);
      rec.status = f.status;
      if (f.errors) return validation(f.errors);
      return problem(f.status, f.code ?? (f.status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST'));
    }

    const key = headers.get('Idempotency-Key');
    const fingerprint = `${method} ${path} ${init?.body ?? ''}`;
    if (method === 'POST' && key) {
      const hit = idem.get(key);
      if (hit) {
        if (hit.fingerprint !== fingerprint) {
          rec.status = 422;
          return problem(422, 'IDEMPOTENCY_KEY_REUSED');
        }
        rec.status = hit.status;
        return new Response(hit.body, { status: hit.status, headers: hit.headers });
      }
    }
    if (method !== 'GET' && !headers.get('X-CSRF-Token')) {
      rec.status = 403;
      return problem(403, 'CSRF_FAILED');
    }
    let res: Response;
    try {
      res = await handle(method, path, url.searchParams, headers, body);
    } catch (e) {
      if (e instanceof Response) res = e;
      else throw e;
    }
    rec.status = res.status;
    if (method === 'POST' && key && res.status < 500) {
      const text = await res.clone().text();
      idem.set(key, { fingerprint, status: res.status, body: text, headers: Object.fromEntries(res.headers.entries()) });
    }
    return res;
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    opportunities,
    customers,
    log,
    setRole: (r) => {
      role = r;
      customers.setRole(r);
    },
    role: () => role,
    concurrentEdit: (id, patch) => {
      const o = opportunities.find((x) => x.id === id);
      if (!o) throw new Error(`없는 영업기회 ${id}`);
      Object.assign(o, patch);
      bump(o);
    },
    failNext: (f) => {
      failures.push({ match: f.match, status: f.status, code: f.code, errors: f.errors, times: f.times ?? 1 });
    },
    setLatency: (ms) => {
      latency = ms;
      customers.setLatency(ms);
    },
    setStageActive: (id, active) => {
      const s = stages.find((x) => x.id === id);
      if (s) s.isActive = active;
    },
  };
}
