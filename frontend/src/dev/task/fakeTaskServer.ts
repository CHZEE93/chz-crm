/**
 * Task 가짜 응답 계층 — **개발 전용**(V4-FE-b). `fetch` 대역으로 `/api/v1/tasks*`와 연결 검색(`/opportunities`·`/leads`·`/accounts`)·구성원 조회를
 * 계약(backend/openapi/openapi.json, Backend 계약 커밋 de45e33)대로 흉내 낸다. 실서버 대조 아님 — Backend 구현 병합 뒤 따로 한다.
 *
 * **현재 날짜에 의존하지 않는다**: 데이터는 고정 시각이고 `isOverdue`·`dueBucket`은 데이터에 박은 서버 값이다(화면이 날짜를 비교하면 시험이 잡는다).
 * 흉내 내는 것: 영업 담당자는 자기 담당 Task만 보임(`rep`), 영업 관리자는 전체(`manager`) · availableActions(종결이면 enabled=false + TASK_CLOSED, 재배정은 관리자만) ·
 * 강한 ETag·If-Match(412·428) · 기한 정확히 하나(422) · 영업 담당자의 타인 배정 403 · 비활성 담당자 409 INACTIVE_ASSIGNEE · 보관 고객 409 ACCOUNT_ARCHIVED ·
 * 종결 후 PATCH·행위 409 TASK_CLOSED(nextAction CREATE_FOLLOW_UP) · 취소 사유 필수 422 REASON_REQUIRED · 목록 필터(status·ownerUserId·dueBucket·q)·정렬·페이지.
 * 가상 데이터만 쓴다.
 */
import type { AvailableAction, TaskDetail, TaskItem } from '../../api/generated';

export type TaskViewerRole = 'rep' | 'manager';

export const ME = { id: 'u-eunsol', name: '지은솔' };
export const OTHER = { id: 'u-minjae', name: '한민재' };
export const MGR = { id: 'u-manager', name: '한도윤' };
export const INACTIVE = { id: 'u-inactive', name: '퇴사자' };

export const MEMBERS = [
  { userId: ME.id, displayName: ME.name, roles: [{ code: 'SALES_REP', name: '영업 담당자' }] },
  { userId: MGR.id, displayName: MGR.name, roles: [{ code: 'SALES_MANAGER', name: '영업 관리자' }] },
  { userId: OTHER.id, displayName: OTHER.name, roles: [{ code: 'SALES_REP', name: '영업 담당자' }] },
  // 서버는 비활성 구성원을 조회에 내지 않는다. 시험이 일부러 고르게 하려면 failNext로 409를 만든다
];

const OPPS = [
  { id: 'op-0412', name: '라인 증설', opportunityNumber: 'OP-0412', status: 'OPEN' },
  { id: 'op-0413', name: '공조 설비 개선', opportunityNumber: 'OP-0413', status: 'OPEN' },
  { id: 'op-0420', name: '수주 완료 건', opportunityNumber: 'OP-0420', status: 'WON' },
  // 활동·Task 결합 화면(고객·Lead·영업기회 가짜 응답의 같은 id)
  { id: 'op-0421', name: '실패한 건', opportunityNumber: 'OP-0421', status: 'LOST' },
];
const LEADS = [
  { id: 'ld-101', companyName: '한빛정밀', contactName: '오세진', status: 'QUALIFIED' },
  { id: 'ld-conv', companyName: '전환된 상사', contactName: null, status: 'CONVERTED' },
  { id: 'ld-dq', companyName: '부적격 상사', contactName: null, status: 'DISQUALIFIED' },
  { id: 'l-0231', companyName: '대성기계(주)', contactName: '박서연', status: 'QUALIFIED' },
  { id: 'l-0234', companyName: '남산정밀', contactName: '최민아', status: 'DISQUALIFIED' },
  { id: 'l-0235', companyName: '우진어패럴', contactName: '최민아', status: 'CONVERTED' },
];
const ACCOUNTS = [
  { id: 'ac-1', name: '세림전자', accountNumber: 'AC-0001' },
  { id: 'ac-2', name: '우진어패럴', accountNumber: 'AC-0002' },
  { id: 'ac-archived', name: '폐업상사', accountNumber: 'AC-0009' },
  { id: 'a-0031', name: '세림전자', accountNumber: 'A-0031' },
  { id: 'a-0200', name: '한빛정밀(보관)', accountNumber: 'A-0200' },
];

type FakeTask = TaskItem;

const NOW = '2026-11-28T00:00:00.000Z';

/** 고정 데이터 — 서버가 준 값으로 isOverdue·dueBucket을 박아 둔다 */
export function seedTasks(): FakeTask[] {
  const base = { description: null, cancelReason: null, completedAt: null, createdAt: '2026-11-20T01:00:00.000Z', updatedAt: NOW, reopenedFromTaskId: null, version: 1, lead: null, opportunity: null, account: null };
  return [
    { ...base, id: 't-1', title: '견적 회신 확인', status: 'OPEN', dueAt: '2026-11-27T15:00:00Z', dueDate: '2026-11-27', dueDateOnly: true, isOverdue: true, dueBucket: 'OVERDUE', owner: ME, opportunity: OPPS[0]!, account: ACCOUNTS[0]!, description: '한빛정밀 견적 회신 확인' },
    { ...base, id: 't-2', title: '계약서 검토', status: 'OPEN', dueAt: '2026-11-28T05:30:00Z', dueDate: null, dueDateOnly: false, isOverdue: false, dueBucket: 'TODAY', owner: ME, lead: { id: LEADS[0]!.id, companyName: LEADS[0]!.companyName } },
    { ...base, id: 't-3', title: '방문 일정 확정', status: 'OPEN', dueAt: '2026-11-30T15:00:00Z', dueDate: '2026-11-30', dueDateOnly: true, isOverdue: false, dueBucket: 'THIS_WEEK', owner: OTHER, account: ACCOUNTS[1]! },
    { ...base, id: 't-4', title: '사양서 발송', status: 'OPEN', dueAt: '2026-12-10T15:00:00Z', dueDate: '2026-12-10', dueDateOnly: true, isOverdue: false, dueBucket: 'LATER', owner: ME, account: ACCOUNTS[0]! },
    { ...base, id: 't-5', title: '샘플 출고 확인', status: 'DONE', dueAt: '2026-11-20T15:00:00Z', dueDate: '2026-11-20', dueDateOnly: true, isOverdue: false, dueBucket: null, owner: ME, completedAt: '2026-11-21T03:00:00.000Z', opportunity: OPPS[1]! },
    { ...base, id: 't-6', title: '전시회 초대 연락', status: 'CANCELLED', dueAt: '2026-11-22T15:00:00Z', dueDate: '2026-11-22', dueDateOnly: true, isOverdue: false, dueBucket: null, owner: ME, cancelReason: '행사 취소' },
  ];
}

type Body = Record<string, string | null | undefined>;

export interface Recorded {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  status: number;
}

export interface Failure {
  /** `METHOD /path?query`에 맞는 요청 */
  match: RegExp;
  status: number;
  code?: string;
  nextAction?: string;
  errors?: { field: string; code: string; message?: string }[];
  times?: number;
}

export interface FakeTaskServer {
  fetch: typeof fetch;
  tasks: FakeTask[];
  log: Recorded[];
  failNext: (f: Failure) => void;
  /** 다른 사용자가 먼저 바꾼 것처럼 version을 올린다 */
  concurrentEdit: (id: string, patch: Partial<FakeTask>) => void;
  setLatency: (ms: number) => void;
}

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

function problem(status: number, code: string, extra: Record<string, unknown> = {}): Response {
  const body = { type: `https://chz-crm.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`, title: 'T', status, code, detail: null, traceId: TRACE, errors: [], nextAction: null, related: [], ...extra };
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': TRACE } });
}
const json = (status: number, body: unknown, etag?: string) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': TRACE, ...(etag ? { ETag: etag } : {}) } });

export function createFakeTaskServer({ role = 'rep', tasks = seedTasks() }: { role?: TaskViewerRole; tasks?: FakeTask[] } = {}): FakeTaskServer {
  const log: Recorded[] = [];
  const failures: (Failure & { times: number })[] = [];
  let latency = 0;
  let seq = 100;
  const me = role === 'manager' ? MGR : ME;
  const visible = () => (role === 'manager' ? tasks : tasks.filter((t) => t.owner.id === me.id));
  const etag = (v: number) => `"${v}"`;

  const actionsOf = (t: FakeTask): AvailableAction[] => {
    const closed = t.status !== 'OPEN';
    const reason = closed ? 'TASK_CLOSED' : null;
    const out: AvailableAction[] = [
      { action: 'update', enabled: !closed, reasonCode: reason },
      { action: 'complete', enabled: !closed, reasonCode: reason },
      { action: 'cancel', enabled: !closed, reasonCode: reason },
      { action: 'change-due', enabled: !closed, reasonCode: reason },
    ];
    if (role === 'manager') out.push({ action: 'reassign', enabled: !closed, reasonCode: reason });
    return out;
  };
  const detail = (t: FakeTask): TaskDetail => ({ ...t, availableActions: actionsOf(t) });
  const bump = (t: FakeTask) => {
    t.version += 1;
    t.updatedAt = NOW;
  };
  const validation = (errors: { field: string; code: string; message?: string }[]) =>
    problem(422, 'VALIDATION_ERROR', { errors: errors.map((e) => ({ message: e.code, ...e })), nextAction: 'FIX_FIELDS' });
  const closedErr = () => problem(409, 'TASK_CLOSED', { nextAction: 'CREATE_FOLLOW_UP' });
  const precondition = (t: FakeTask, headers: Headers): Response | null => {
    const v = headers.get('If-Match');
    if (!v) return problem(428, 'PRECONDITION_REQUIRED');
    if (v !== etag(t.version)) return problem(412, 'VERSION_CONFLICT', { currentVersion: t.version });
    return null;
  };
  const dueError = (b: { dueDate?: string | null; dueAt?: string | null }) => {
    const n = (b.dueDate ? 1 : 0) + (b.dueAt ? 1 : 0);
    return n === 1 ? null : validation([{ field: b.dueDate || b.dueAt ? 'dueAt' : 'dueDate', code: 'INVALID_VALUE', message: '기한은 날짜 또는 시각 중 하나만 입력해주세요.' }]);
  };
  const setDue = (t: FakeTask, b: { dueDate?: string | null; dueAt?: string | null }) => {
    if (b.dueDate) {
      t.dueDate = b.dueDate;
      t.dueDateOnly = true;
      t.dueAt = `${b.dueDate}T15:00:00Z`;
    } else {
      t.dueDate = null;
      t.dueDateOnly = false;
      t.dueAt = b.dueAt!;
    }
    // 서버가 다시 판정한 값 — 고정 규칙: 2026-11-28 이전 기한 = 지연, 같은 날 = 오늘, 12-05까지 = 이번 주, 그 뒤 = 이후
    const day = (t.dueDate ?? t.dueAt.slice(0, 10)) as string;
    t.isOverdue = day < '2026-11-28';
    t.dueBucket = day < '2026-11-28' ? 'OVERDUE' : day === '2026-11-28' ? 'TODAY' : day <= '2026-12-05' ? 'THIS_WEEK' : 'LATER';
  };

  function list(q: URLSearchParams): Response {
    const pageSize = Number(q.get('pageSize') ?? 50);
    if (pageSize > 200) return problem(400, 'PAGE_SIZE_EXCEEDED');
    const sort = q.get('sort') ?? 'dueAt';
    for (const k of sort.split(',')) if (!['createdAt', 'dueAt', 'title'].includes(k.replace(/^-/, ''))) return problem(400, 'INVALID_SORT');
    // Backend 4a2ff3a: dueBucket은 열린 Task로 한정한다 — status를 OPEN이 아닌 값과 함께 주면 400 INVALID_FILTER, status 없이 주면 열린 Task만
    if (q.get('dueBucket') && q.getAll('status').some((s) => s !== 'OPEN')) return problem(400, 'INVALID_FILTER', { detail: 'dueBucket은 열린 Task에만 쓸 수 있습니다.' });
    let rows = visible();
    const st = q.getAll('status');
    if (st.length) rows = rows.filter((t) => st.includes(t.status));
    const ow = q.getAll('ownerUserId');
    if (ow.length) rows = rows.filter((t) => ow.includes(t.owner.id));
    for (const [param, pick] of [['opportunityId', (t: FakeTask) => t.opportunity?.id], ['leadId', (t: FakeTask) => t.lead?.id], ['accountId', (t: FakeTask) => t.account?.id]] as const) {
      const want = q.get(param);
      if (want) rows = rows.filter((t) => pick(t) === want);
    }
    const bucket = q.get('dueBucket');
    if (bucket) rows = rows.filter((t) => t.status === 'OPEN' && t.dueBucket === bucket);
    const text = q.get('q')?.trim();
    if (text) rows = rows.filter((t) => t.title.includes(text));
    const key = sort.replace(/^-/, '') as 'createdAt' | 'dueAt' | 'title';
    const dir = sort.startsWith('-') ? -1 : 1;
    rows = [...rows].sort((a, b) => (a[key] < b[key] ? -dir : a[key] > b[key] ? dir : a.id < b.id ? -1 : 1));
    const page = Number(q.get('page') ?? 1);
    return json(200, { items: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: rows.length });
  }

  async function handle(method: string, path: string, q: URLSearchParams, headers: Headers, body: Body): Promise<Response> {
    if (path === '/lookups/assignable-members') return json(200, { items: MEMBERS });
    if (method === 'GET' && path === '/opportunities') return json(200, { items: OPPS.filter((o) => !q.get('q') || o.name.includes(q.get('q')!)), page: 1, pageSize: 20, total: OPPS.length });
    if (method === 'GET' && path === '/leads') return json(200, { items: LEADS.filter((l) => !q.get('q') || l.companyName.includes(q.get('q')!)), page: 1, pageSize: 20, total: LEADS.length });
    if (method === 'GET' && path === '/accounts') return json(200, { items: ACCOUNTS.filter((a) => a.id !== 'ac-archived' && !a.id.startsWith('a-0') && (!q.get('q') || a.name.includes(q.get('q')!))), page: 1, pageSize: 20, total: ACCOUNTS.length });

    if (path === '/tasks' && method === 'GET') return list(q);
    if (path === '/tasks' && method === 'POST') {
      const errors: { field: string; code: string; message?: string }[] = [];
      if (!String(body.title ?? '').trim()) errors.push({ field: 'title', code: 'REQUIRED' });
      const d = dueError(body);
      if (d) return d;
      if (errors.length) return validation(errors);
      if (role === 'rep' && body.ownerUserId && body.ownerUserId !== me.id) return problem(403, 'FORBIDDEN');
      if (body.ownerUserId === INACTIVE.id) return problem(409, 'INACTIVE_ASSIGNEE');
      if (body.accountId === 'ac-archived' || body.accountId === 'a-0200') return problem(409, 'ACCOUNT_ARCHIVED');
      // 종결 대상(전환 완료·부적격 Lead, 성공·실패 영업기회)에는 새 Task 불가 — 연결 대상 중 하나라도 종결이면 거부. 전환된 Lead면 연결된 진행 중 영업기회를 related로
      const lead = LEADS.find((l) => l.id === body.leadId);
      const opp = OPPS.find((o) => o.id === body.opportunityId);
      if ((lead && (lead.status === 'CONVERTED' || lead.status === 'DISQUALIFIED')) || (opp && opp.status !== 'OPEN')) {
        const related = lead?.status === 'CONVERTED' ? [{ type: 'opportunity', id: OPPS[0]!.id, label: OPPS[0]!.name }] : [];
        return problem(409, 'TASK_TARGET_CLOSED', { nextAction: 'CHOOSE_OPEN_TARGET', related });
      }
      const owner = MEMBERS.find((m) => m.userId === (body.ownerUserId ?? me.id));
      const t: FakeTask = {
        id: `t-${++seq}`,
        title: String(body.title).trim(),
        description: body.description ?? null,
        status: 'OPEN',
        cancelReason: null,
        completedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        reopenedFromTaskId: body.reopenedFromTaskId ?? null,
        version: 1,
        owner: { id: owner!.userId, name: owner!.displayName },
        opportunity: OPPS.find((o) => o.id === body.opportunityId) ?? null,
        lead: body.leadId ? { id: body.leadId, companyName: LEADS.find((l) => l.id === body.leadId)?.companyName ?? '' } : null,
        account: ACCOUNTS.find((a) => a.id === body.accountId) ?? null,
        dueAt: '',
        dueDate: null,
        dueDateOnly: true,
        isOverdue: false,
        dueBucket: 'LATER',
      };
      setDue(t, body);
      tasks.push(t);
      return json(201, detail(t), etag(t.version));
    }
    const m = /^\/tasks\/([^/]+)(?:\/actions\/(complete|cancel|change-due|reassign))?$/.exec(path);
    if (!m) return problem(404, 'NOT_FOUND', { detail: `fake: ${method} ${path}` });
    const t = visible().find((x) => x.id === m[1]);
    if (!t) return problem(404, 'NOT_FOUND');
    if (method === 'GET') return json(200, detail(t), etag(t.version));
    const pre = precondition(t, headers);
    if (pre) return pre;
    if (t.status !== 'OPEN') return closedErr();
    if (!m[2]) {
      if ('title' in body && !String(body.title ?? '').trim()) return validation([{ field: 'title', code: 'REQUIRED' }]);
      if (body.title != null) t.title = String(body.title).trim();
      if ('description' in body) t.description = body.description ?? null;
      bump(t);
      return json(200, detail(t), etag(t.version));
    }
    switch (m[2]) {
      case 'complete':
        t.status = 'DONE';
        t.completedAt = '2026-11-28T06:00:00.000Z';
        t.isOverdue = false;
        t.dueBucket = null;
        break;
      case 'cancel':
        if (!String(body?.reason ?? '').trim()) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]); // Backend 4a2ff3a: 키 없음·null·빈 문자열·공백 모두 REASON_REQUIRED
        t.status = 'CANCELLED';
        t.cancelReason = String(body.reason).trim();
        t.isOverdue = false;
        t.dueBucket = null;
        break;
      case 'change-due': {
        const d = dueError(body);
        if (d) return d;
        setDue(t, body);
        break;
      }
      case 'reassign': {
        if (role !== 'manager') return problem(403, 'FORBIDDEN');
        if (body.ownerUserId === INACTIVE.id) return problem(409, 'INACTIVE_ASSIGNEE');
        const o = MEMBERS.find((x) => x.userId === body.ownerUserId);
        if (!o) return validation([{ field: 'ownerUserId', code: 'INVALID_VALUE' }]);
        t.owner = { id: o.userId, name: o.displayName };
        break;
      }
    }
    bump(t);
    return json(200, detail(t), etag(t.version));
  }

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://fake.invalid');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const headers = new Headers(init?.headers);
    const body: Body = typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : {};
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (latency > 0) await new Promise((r) => setTimeout(r, latency));
    const rec: Recorded = { method, path, query: url.searchParams, headers, body, status: 0 };
    log.push(rec);
    const fi = failures.findIndex((f) => f.match.test(`${method} ${path}${url.search}`));
    if (fi >= 0) {
      const f = failures[fi]!;
      if (--f.times <= 0) failures.splice(fi, 1);
      rec.status = f.status;
      if (f.errors) return validation(f.errors);
      return problem(f.status, f.code ?? 'BAD_REQUEST', { nextAction: f.nextAction ?? null, currentVersion: f.status === 412 ? 99 : undefined });
    }
    const res = await handle(method, path, url.searchParams, headers, body);
    rec.status = res.status;
    return res;
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    tasks,
    log,
    failNext: (f) => failures.push({ ...f, times: f.times ?? 1 }),
    concurrentEdit: (id, patch) => {
      const t = tasks.find((x) => x.id === id);
      if (!t) throw new Error(`없는 Task ${id}`);
      Object.assign(t, patch);
      bump(t);
    },
    setLatency: (ms) => {
      latency = ms;
    },
  };
}
