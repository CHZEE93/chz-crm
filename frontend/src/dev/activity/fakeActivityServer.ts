/**
 * 활동 가짜 응답 계층 — **개발 전용**(V4-FE-a). 다른 가짜 응답 계층(고객·Lead·영업기회)의 `fetch`를 감싸서 `/api/v1/activities*`를
 * 계약(backend/openapi/openapi.json, 계약 커밋 de45e33)대로 흉내 내고, 그 계층의 단건 응답(고객사·담당자·Lead·영업기회 상세)의
 * `relatedCounts.activities`를 활동 건수로 채운다. 그 밖의 경로는 감싼 계층이 그대로 답한다.
 * Backend 핸들러는 이 시점에 구현 중이라 화면 개발·테스트·브라우저 확인은 이 서버로 한다. **실서버 대조는 하지 않았다**.
 *
 * 흉내 내는 것: cursor 목록(limit·cursor → nextCursor, 정렬 `-occurredAt, id`), 필터(accountId·contactId·leadId·opportunityId(원본 Lead 활동 포함 → fromLead)·
 * activityType·ownerUserId·occurredAt[gte|lt]·q), 연결 자동 채움(영업기회 → 고객, 담당자 → 고객), 강한 ETag·If-Match(428·412), 멱등 키,
 * 422(연결 없음 REQUIRED(field accountId)·제목·내용 필수), 409(CONTACT_NOT_IN_ACCOUNT·ACCOUNT_ARCHIVED), 단건 `availableActions [update]`(작성자 또는 영업 관리자).
 * **시각은 고정**이다(`NOW`) — 날짜가 바뀌어도 테스트가 깨지지 않는다. 가상 데이터만 쓴다.
 */
import type { ActivityDetail, ActivityItem } from '../../api/generated';

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
/** 서버 현재 시각(고정) */
export const NOW = '2026-12-01T05:00:00Z';

export type ActivityRole = 'rep' | 'manager';
const ME = { id: 'u-eunsol', name: '지은솔' };
const MGR = { id: 'u-manager', name: '한도윤' };
const OTHER = { id: 'u-minjae', name: '한민재' };
export const ACTIVITY_USERS = { ME, MGR, OTHER };

type Type = ActivityItem['activityType'];

export interface FakeActivity {
  id: string;
  activityType: Type;
  subject: string | null;
  body: string | null;
  durationMin: number | null;
  occurredAt: string;
  author: { id: string; name: string };
  account: { id: string; accountNumber: string; name: string } | null;
  contact: { id: string; name: string } | null;
  lead: { id: string; companyName: string } | null;
  opportunity: { id: string; name: string; opportunityNumber: string } | null;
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

export interface FakeActivityServer {
  fetch: typeof fetch;
  activities: FakeActivity[];
  /** 받은 활동 요청 기록 */
  log: Recorded[];
  /** 영업기회 → 원본 Lead(그 Lead의 활동이 영업기회 타임라인에 `fromLead`로 섞여 나온다) */
  originLead: Record<string, string>;
  setRole: (r: ActivityRole) => void;
  /** 다른 사용자가 먼저 수정한 상황 — 버전을 올리고 값을 바꾼다 */
  concurrentEdit: (id: string, patch: Partial<FakeActivity>) => void;
  /** 다음 N개 요청(조건에 맞는)을 이 상태로 실패시킨다 */
  failNext: (f: { match: RegExp; status: number; code?: string; times?: number; errors?: { field: string; code: string }[]; method?: string }) => void;
}

const SEED_BASE = { durationMin: null, version: 1, createdAt: '2026-11-20T01:00:00Z', updatedAt: '2026-11-20T01:00:00Z' };
const ACC31 = { id: 'a-0031', accountNumber: 'A-0031', name: '세림전자' };
const ACC77 = { id: 'a-0077', accountNumber: 'A-0077', name: '우진어패럴' };
const OPP412 = { id: 'op-0412', name: '라인 증설', opportunityNumber: 'OP-0412' };

/** 가상 활동(고정 시각). 세림전자·영업기회 OP-0412·Lead l-0231에 걸려 있다 */
export function seedActivities(): FakeActivity[] {
  const a = (x: Partial<FakeActivity> & Pick<FakeActivity, 'id' | 'activityType' | 'occurredAt'>): FakeActivity => ({
    ...SEED_BASE,
    subject: null,
    body: null,
    author: ME,
    account: null,
    contact: null,
    lead: null,
    opportunity: null,
    ...x,
  });
  return [
    a({ id: 'ac-01', activityType: 'MEETING', occurredAt: '2026-11-30T05:30:00Z', subject: '사양 협의 미팅', body: '라인 증설 사양을 협의했다. 다음 주까지 견적 초안을 보내기로 함.', account: ACC31, opportunity: OPP412, contact: { id: 'c-0001', name: '김서연' } }),
    a({ id: 'ac-02', activityType: 'CALL', occurredAt: '2026-11-30T01:10:00Z', subject: '일정 확인 전화', body: '현장 방문 일정 조율', account: ACC31, opportunity: OPP412 }),
    a({ id: 'ac-03', activityType: 'NOTE', occurredAt: '2026-11-26T08:00:00Z', body: '구매 담당이 11월 말 예산 확정이라고 말함. 제안서에 납기 옵션을 추가할 것.', account: ACC31, opportunity: OPP412 }),
    a({ id: 'ac-04', activityType: 'CALL', occurredAt: '2026-11-26T02:00:00Z', subject: '최초 문의 통화', body: '설비 증설 관련 문의 접수', lead: { id: 'l-0231', companyName: '대성기계(주)' }, author: OTHER }),
    a({ id: 'ac-05', activityType: 'EMAIL', occurredAt: '2026-11-20T03:00:00Z', subject: '자료 송부', body: '회사 소개서와 사례집 송부', account: ACC31, contact: { id: 'c-0001', name: '김서연' } }),
    a({ id: 'ac-06', activityType: 'VISIT', occurredAt: '2026-11-18T06:00:00Z', subject: '공장 방문', body: null, account: ACC77 }),
  ];
}

interface Cached {
  fingerprint: string;
  status: number;
  body: string;
  headers: Record<string, string>;
}

const PAGE_MAX = 200;
const enc = (n: number) => `cur:${n}`;
const dec = (c: string | null): number | null => (c && /^cur:\d+$/.test(c) ? Number(c.slice(4)) : null);

export function createFakeActivityServer(base: { fetch: typeof fetch }, opts: { role?: ActivityRole; activities?: FakeActivity[]; originLead?: Record<string, string> } = {}): FakeActivityServer {
  let role: ActivityRole = opts.role ?? 'rep';
  const activities = opts.activities ?? seedActivities();
  const originLead = opts.originLead ?? { 'op-0412': 'l-0231' };
  const log: Recorded[] = [];
  const idem = new Map<string, Cached>();
  const failures: { match: RegExp; status: number; code?: string; times: number; errors?: { field: string; code: string }[]; method?: string }[] = [];
  let seq = 900;
  const me = () => (role === 'manager' ? MGR : ME);

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': TRACE, ...headers } });
  const problem = (status: number, code: string, extra: Record<string, unknown> = {}) =>
    new Response(JSON.stringify({ type: `https://chz-crm.invalid/problems/${code.toLowerCase()}`, title: code, status, code, detail: null, traceId: TRACE, errors: [], nextAction: null, related: [], ...extra }), {
      status,
      headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': TRACE },
    });
  // 실서버 대조(2a1fedd): 연결 없음의 문구
  const MESSAGES: Record<string, string> = { REQUIRED: '필수 항목입니다.' };
  const LINK_REQUIRED = '연결할 고객·담당자·Lead·영업기회를 하나 이상 선택해 주세요.';
  const validation = (errors: { field: string; code: string; message?: string }[]) =>
    problem(422, 'VALIDATION_ERROR', { errors: errors.map((e) => ({ message: MESSAGES[e.code] ?? e.code, ...e })), nextAction: 'FIX_FIELDS' });
  const etag = (v: number) => ({ ETag: `"${v}"` });

  const canUpdate = (a: FakeActivity) => role === 'manager' || a.author.id === ME.id;
  const item = (a: FakeActivity, fromLead = false): ActivityItem => ({
    id: a.id,
    activityType: a.activityType,
    subject: a.subject,
    body: a.body,
    durationMin: a.durationMin,
    occurredAt: a.occurredAt,
    author: a.author,
    account: a.account,
    contact: a.contact,
    lead: a.lead,
    opportunity: a.opportunity,
    fromLead,
    version: a.version,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  });
  const detail = (a: FakeActivity): ActivityDetail => ({ ...item(a), availableActions: canUpdate(a) ? [{ action: 'update', enabled: true, reasonCode: null }] : [] });

  /** 이 활동이 어떤 레코드에 걸렸는지(건수·필터) — 영업기회 필터는 원본 Lead의 활동도 포함 */
  const matches = (a: FakeActivity, key: 'accountId' | 'contactId' | 'leadId' | 'opportunityId', id: string): { hit: boolean; fromLead: boolean } => {
    if (key === 'accountId') return { hit: a.account?.id === id, fromLead: false };
    if (key === 'contactId') return { hit: a.contact?.id === id, fromLead: false };
    if (key === 'leadId') return { hit: a.lead?.id === id, fromLead: false };
    if (a.opportunity?.id === id) return { hit: true, fromLead: false };
    const lead = originLead[id];
    return lead && a.lead?.id === lead ? { hit: true, fromLead: true } : { hit: false, fromLead: false };
  };
  const countFor = (key: 'accountId' | 'contactId' | 'leadId' | 'opportunityId', id: string) => activities.filter((a) => matches(a, key, id).hit).length;

  const list = (q: URLSearchParams): Response => {
    const limit = Number(q.get('limit') ?? 50);
    if (limit > PAGE_MAX) return problem(400, 'PAGE_SIZE_EXCEEDED');
    const start = q.get('cursor') ? dec(q.get('cursor')) : 0;
    if (start === null) return problem(400, 'INVALID_CURSOR');
    const link = (['accountId', 'contactId', 'leadId', 'opportunityId'] as const).find((k) => q.get(k));
    const types = [...q.getAll('activityType'), ...(q.get('activityType[in]') ?? '').split(',').filter(Boolean)];
    const owners = q.getAll('ownerUserId');
    const from = q.get('occurredAt[gte]');
    const to = q.get('occurredAt[lt]');
    const term = (q.get('q') ?? '').trim().toLowerCase();
    let rows: { a: FakeActivity; fromLead: boolean }[] = activities.map((a) => ({ a, fromLead: false }));
    if (link) rows = activities.map((a) => ({ a, ...matches(a, link, q.get(link)!) })).filter((r) => r.hit).map((r) => ({ a: r.a, fromLead: r.fromLead }));
    if (types.length) rows = rows.filter((r) => types.includes(r.a.activityType));
    if (owners.length) rows = rows.filter((r) => owners.includes(r.a.author.id));
    if (from) rows = rows.filter((r) => r.a.occurredAt >= from);
    if (to) rows = rows.filter((r) => r.a.occurredAt < to);
    if (term) rows = rows.filter((r) => `${r.a.subject ?? ''} ${r.a.body ?? ''}`.toLowerCase().includes(term));
    rows.sort((x, y) => (x.a.occurredAt === y.a.occurredAt ? (x.a.id < y.a.id ? -1 : 1) : x.a.occurredAt < y.a.occurredAt ? 1 : -1));
    const slice = rows.slice(start, start + limit);
    return json(200, { items: slice.map((r) => item(r.a, r.fromLead)), nextCursor: start + limit < rows.length ? enc(start + limit) : null });
  };

  // ---- 연결 대상 확인(감싼 계층의 조회로)
  const peek = async (path: string): Promise<Record<string, unknown> | null> => {
    const res = await base.fetch(`/api/v1${path}`, { method: 'GET' });
    return res.ok ? ((await res.json()) as Record<string, unknown>) : null;
  };

  const create = async (b: Record<string, unknown>): Promise<Response> => {
    const type = b.activityType as Type | undefined;
    const errors: { field: string; code: string; message?: string }[] = [];
    if (!type || !['CALL', 'EMAIL', 'VISIT', 'MEETING', 'NOTE'].includes(type)) errors.push({ field: 'activityType', code: 'REQUIRED' });
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    if (type !== 'NOTE' && !str(b.subject)) errors.push({ field: 'subject', code: 'REQUIRED' });
    if (type === 'NOTE' && !str(b.body)) errors.push({ field: 'body', code: 'REQUIRED' });
    if (!b.accountId && !b.contactId && !b.leadId && !b.opportunityId) errors.push({ field: 'accountId', code: 'REQUIRED', message: LINK_REQUIRED });
    if (errors.length) return validation(errors);

    let account: Record<string, unknown> | null = null;
    let contact: Record<string, unknown> | null = null;
    let lead: Record<string, unknown> | null = null;
    let opp: Record<string, unknown> | null = null;
    if (b.opportunityId) {
      opp = await peek(`/opportunities/${String(b.opportunityId)}`);
      if (!opp) return problem(404, 'NOT_FOUND');
    }
    if (b.leadId) {
      lead = await peek(`/leads/${String(b.leadId)}`);
      if (!lead) return problem(404, 'NOT_FOUND');
    }
    if (b.contactId) {
      contact = await peek(`/contacts/${String(b.contactId)}`);
      if (!contact) return problem(404, 'NOT_FOUND');
    }
    const accountId = (b.accountId as string | undefined) ?? ((opp?.account as { id: string } | undefined)?.id ?? (contact?.account as { id: string } | undefined)?.id);
    if (accountId) {
      account = await peek(`/accounts/${accountId}`);
      if (!account) return problem(404, 'NOT_FOUND');
    }
    if (contact && accountId && (contact.account as { id: string }).id !== accountId) return problem(409, 'CONTACT_NOT_IN_ACCOUNT', { detail: '선택한 담당자는 이 고객의 활성 담당자가 아닙니다.', nextAction: 'CHOOSE_CONTACT' });
    if (contact && contact.status === 'INACTIVE') return problem(409, 'CONTACT_NOT_IN_ACCOUNT', { detail: '선택한 담당자는 이 고객의 활성 담당자가 아닙니다.', nextAction: 'CHOOSE_CONTACT' });
    if (account && account.status === 'ARCHIVED') return problem(409, 'ACCOUNT_ARCHIVED');

    const a: FakeActivity = {
      id: `ac-${++seq}`,
      activityType: type!,
      subject: str(b.subject),
      body: str(b.body),
      durationMin: (b.durationMin as number | null | undefined) ?? null,
      occurredAt: (b.occurredAt as string | undefined) ?? NOW,
      author: me(),
      account: account ? { id: String(account.id), accountNumber: String(account.accountNumber), name: String(account.name) } : null,
      contact: contact ? { id: String(contact.id), name: String(contact.name) } : null,
      lead: lead ? { id: String(lead.id), companyName: String(lead.companyName) } : null,
      opportunity: opp ? { id: String(opp.id), name: String(opp.name), opportunityNumber: String(opp.opportunityNumber) } : null,
      version: 1,
      createdAt: NOW,
      updatedAt: NOW,
    };
    activities.push(a);
    return json(201, detail(a), { ...etag(1), Location: `/api/v1/activities/${a.id}` });
  };

  const patch = (a: FakeActivity, headers: Headers, b: Record<string, unknown>): Response => {
    if (!canUpdate(a)) return problem(403, 'FORBIDDEN');
    const v = headers.get('If-Match');
    if (!v) return problem(428, 'PRECONDITION_REQUIRED');
    if (v !== `"${a.version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: a.version });
    const next = { ...a };
    if ('subject' in b) next.subject = typeof b.subject === 'string' && b.subject.trim() ? b.subject.trim() : null;
    if ('body' in b) next.body = typeof b.body === 'string' && b.body.trim() ? b.body.trim() : null;
    if ('occurredAt' in b && typeof b.occurredAt === 'string') next.occurredAt = b.occurredAt;
    if ('durationMin' in b) next.durationMin = (b.durationMin as number | null) ?? null;
    const errors: { field: string; code: string }[] = [];
    if (next.activityType !== 'NOTE' && !next.subject) errors.push({ field: 'subject', code: 'REQUIRED' });
    if (next.activityType === 'NOTE' && !next.body) errors.push({ field: 'body', code: 'REQUIRED' });
    if (errors.length) return validation(errors);
    Object.assign(a, next, { version: a.version + 1, updatedAt: NOW });
    return json(200, detail(a), etag(a.version));
  };

  async function handle(method: string, path: string, q: URLSearchParams, headers: Headers, body: unknown): Promise<Response> {
    let m: RegExpExecArray | null;
    if (method === 'GET' && path === '/activities') return list(q);
    if (method === 'POST' && path === '/activities') return create((body ?? {}) as Record<string, unknown>);
    if ((m = /^\/activities\/([^/]+)$/.exec(path))) {
      const a = activities.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!a) return problem(404, 'NOT_FOUND');
      if (method === 'GET') return json(200, detail(a), etag(a.version));
      if (method === 'PATCH') return patch(a, headers, (body ?? {}) as Record<string, unknown>);
    }
    return problem(404, 'NOT_FOUND', { detail: `fake: ${method} ${path}` });
  }

  const COUNTED: [RegExp, 'accountId' | 'contactId' | 'leadId' | 'opportunityId'][] = [
    [/^\/accounts\/([^/]+)$/, 'accountId'],
    [/^\/contacts\/([^/]+)$/, 'contactId'],
    [/^\/leads\/([^/]+)$/, 'leadId'],
    [/^\/opportunities\/([^/]+)$/, 'opportunityId'],
  ];

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://fake.invalid');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, '');
    if (!/^\/activities(\/|$)/.test(path)) {
      const res = await base.fetch(input, init);
      const hit = method === 'GET' && res.ok ? COUNTED.find(([re]) => re.test(path)) : undefined;
      if (!hit) return res;
      const text = await res.text();
      try {
        const data = JSON.parse(text) as { relatedCounts?: { activities?: number | null } };
        if (data.relatedCounts && 'activities' in data.relatedCounts) {
          data.relatedCounts.activities = countFor(hit[1], decodeURIComponent(hit[0].exec(path)![1]!));
          return new Response(JSON.stringify(data), { status: res.status, headers: res.headers });
        }
      } catch {
        /* 본문이 JSON이 아니면 그대로 */
      }
      return new Response(text, { status: res.status, headers: res.headers });
    }
    const headers = new Headers(init?.headers);
    let body: unknown;
    if (typeof init?.body === 'string' && init.body) body = JSON.parse(init.body);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const rec: Recorded = { method, path, query: url.searchParams, headers, body, status: 0 };
    log.push(rec);

    const f = failures.find((x) => x.times > 0 && x.match.test(path) && (!x.method || x.method === method));
    if (f) {
      f.times -= 1;
      const res = f.errors ? validation(f.errors) : problem(f.status, f.code ?? 'INTERNAL_ERROR');
      rec.status = res.status;
      return res;
    }

    // 멱등 키: 같은 키 + 같은 본문 = 처음 응답을 되돌린다(쓰기만)
    const key = headers.get('Idempotency-Key');
    const fingerprint = `${method} ${path} ${JSON.stringify(body ?? null)}`;
    if (key && method === 'POST') {
      const hit = idem.get(key);
      if (hit) {
        rec.status = hit.status;
        return hit.fingerprint === fingerprint ? new Response(hit.body, { status: hit.status, headers: hit.headers }) : problem(422, 'IDEMPOTENCY_KEY_REUSED');
      }
    }
    const res = await handle(method, path, url.searchParams, headers, body);
    rec.status = res.status;
    if (key && method === 'POST' && res.status < 500) {
      idem.set(key, { fingerprint, status: res.status, body: await res.clone().text(), headers: Object.fromEntries(res.headers.entries()) });
    }
    return res;
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    activities,
    log,
    originLead,
    setRole: (r) => {
      role = r;
    },
    concurrentEdit: (id, patchValues) => {
      const a = activities.find((x) => x.id === id);
      if (!a) throw new Error(`활동 ${id} 없음`);
      Object.assign(a, patchValues, { version: a.version + 1 });
    },
    failNext: (f) => failures.push({ times: 1, ...f }),
  };
}
