/**
 * Lead 가짜 응답 계층 — **개발 전용**(V2-FE). 고객사·담당자 가짜 서버(`createFakeCustomerServer`)의 확장 처리기로 `/api/v1/leads*`와
 * Lead 코드셋 조회(`LEAD_SOURCE`·`DISQUALIFY_REASON`)를 계약(backend/openapi/openapi.json, 9bb136f)대로 흉내 낸다.
 * 멱등 키·CSRF·요청 기록·실패 주입·고객·담당자 데이터·중복 판정은 고객 가짜 서버의 것을 그대로 쓴다(전환의 새 고객·새 담당자는 그 처리기를 내부 호출한다).
 *
 * 흉내 내는 것: 상태 머신(NEW → CONTACTING → QUALIFIED → CONVERTED, 열린 상태 → DISQUALIFIED → 재개 시 CONTACTING), `availableActions`
 * (권한 없는 행위는 목록에서 빠지고, 상태 때문에 못 하면 enabled:false + INVALID_STATE_TRANSITION · LEAD_STEP_SKIPPED), 강한 ETag·If-Match(412),
 * 영업 담당자는 자기 소유 Lead만, 이관은 영업 관리자·운영 관리자만, 전환의 Idempotency-Key 필수(400)·같은 입력 재요청은 첫 결과·다른 입력은 409 ALREADY_CONVERTED,
 * 사유·비고 검증(422 `REASON_REQUIRED`·`NOTE_REQUIRED`). 가상 데이터만 쓴다.
 * 영업기회는 `OP-<번호>` 참조(OpportunityRefOut)만 만든다 — 조회 권한 밖이면 null.
 */
import type { AvailableAction, CodeValueOut, LeadDetail, LeadItem } from '../../api/generated';
import { createFakeCustomerServer, type FakeCustomerServer, type FakeExtendCtx, type FakeExtraHandler, type ViewerRole } from '../customer/fakeCustomerServer';
import { ME, MGR, OTHER } from '../customer/fakeCustomerServer';

export type { ViewerRole };

type Status = LeadDetail['status'];

export interface FakeLead {
  id: string;
  companyName: string;
  contactName: string | null;
  email: string | null;
  phone: string | null;
  source: { id: string; code: string; label: string } | null;
  owner: { id: string; name: string };
  status: Status;
  disqualifyReason: { id: string; code: string; label: string } | null;
  disqualifyNote: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  conversion: { convertedAt: string; accountId: string; contactId: string; opportunity: { id: string; name: string; opportunityNumber: string } | null; fingerprint: string } | null;
}

export interface FakeLeadServer extends FakeCustomerServer {
  leads: FakeLead[];
  /** 다른 사용자가 먼저 Lead를 바꾼 상황 — 버전을 올린다 */
  concurrentLeadEdit: (id: string, patch: Partial<FakeLead>) => void;
}

export const SOURCE_VALUES: CodeValueOut[] = [
  { id: 's1', code: 'WEB', label: '웹 문의', sortOrder: 10, requiresNote: false },
  { id: 's2', code: 'REFERRAL', label: '소개', sortOrder: 20, requiresNote: false },
  { id: 's3', code: 'EXPO', label: '전시회', sortOrder: 30, requiresNote: false },
];
export const DISQUALIFY_VALUES: CodeValueOut[] = [
  { id: 'd1', code: 'NO_BUDGET', label: '예산 없음', sortOrder: 10, requiresNote: false },
  { id: 'd2', code: 'NO_NEED', label: '필요 없음', sortOrder: 20, requiresNote: false },
  { id: 'd3', code: 'ETC', label: '기타', sortOrder: 90, requiresNote: true },
];
const codeRef = (v: CodeValueOut) => ({ id: v.id, code: v.code, label: v.label });

const TS = '2026-11-20T01:00:00Z';

function seed(): FakeLead[] {
  const leads: FakeLead[] = [];
  const add = (l: Partial<FakeLead> & { id: string; companyName: string }) =>
    leads.push({
      contactName: null,
      email: null,
      phone: null,
      source: codeRef(SOURCE_VALUES[0]!),
      owner: ME,
      status: 'NEW',
      disqualifyReason: null,
      disqualifyNote: null,
      version: 1,
      createdAt: TS,
      updatedAt: TS,
      conversion: null,
      ...l,
    });
  add({ id: 'l-0231', companyName: '대성기계(주)', contactName: '박서연', email: 'sy.park@daesung.example.com', phone: '010-0000-0000', status: 'QUALIFIED', createdAt: '2026-11-24T01:00:00Z' });
  add({ id: 'l-0232', companyName: '새빛산업', contactName: '이도윤', phone: '02-111-2222', status: 'NEW', source: codeRef(SOURCE_VALUES[1]!), createdAt: '2026-11-26T01:00:00Z' });
  add({ id: 'l-0233', companyName: '한울테크', contactName: '정하늘', status: 'CONTACTING', source: codeRef(SOURCE_VALUES[2]!), createdAt: '2026-11-25T01:00:00Z' });
  add({ id: 'l-0234', companyName: '남산정밀', contactName: '최민아', status: 'DISQUALIFIED', disqualifyReason: codeRef(DISQUALIFY_VALUES[0]!), disqualifyNote: '올해 예산 소진', createdAt: '2026-11-22T01:00:00Z' });
  add({
    id: 'l-0235',
    companyName: '우진어패럴',
    contactName: '최민아',
    status: 'CONVERTED',
    createdAt: '2026-11-21T01:00:00Z',
    conversion: { convertedAt: '2026-11-28T01:00:00Z', accountId: 'a-0077', contactId: 'c-0004', opportunity: { id: 'op-0501', name: '우진어패럴 라인 증설', opportunityNumber: 'OP-0501' }, fingerprint: 'seed' },
  });
  add({ id: 'l-0236', companyName: '다른담당 상사', contactName: '김지훈', owner: OTHER, status: 'NEW', createdAt: '2026-11-27T01:00:00Z' });
  add({ id: 'l-0237', companyName: '관리자소유 산업', contactName: '오세라', owner: MGR, status: 'CONTACTING', createdAt: '2026-11-23T01:00:00Z' });
  for (let i = 1; i <= 60; i += 1) {
    const n = String(300 + i);
    add({ id: `l-${n}`, companyName: `샘플 Lead ${String(i).padStart(3, '0')}`, status: (['NEW', 'CONTACTING', 'QUALIFIED'] as const)[i % 3]!, createdAt: `2026-10-${String((i % 27) + 1).padStart(2, '0')}T01:00:00Z` });
  }
  return leads;
}

const OPEN: Status[] = ['NEW', 'CONTACTING', 'QUALIFIED'];
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, '');

export function createFakeLeadServer(opts: { role?: ViewerRole; latencyMs?: number } = {}): FakeLeadServer {
  const leads = seed();
  let seq = 8000;
  let ctx!: FakeExtendCtx;

  const manager = () => ctx.role() !== 'rep';
  const mine = (l: FakeLead) => l.owner.id === ME.id;
  const visible = (l: FakeLead) => manager() || mine(l);

  const actionsOf = (l: FakeLead): AvailableAction[] => {
    const out: AvailableAction[] = [];
    const open = OPEN.includes(l.status);
    const add = (action: string, reasonCode: string | null) => out.push({ action, enabled: reasonCode === null, reasonCode });
    add('update', open ? null : 'INVALID_STATE_TRANSITION');
    add('start-contact', l.status === 'NEW' ? null : 'INVALID_STATE_TRANSITION');
    add('qualify', l.status === 'CONTACTING' ? null : l.status === 'NEW' ? 'LEAD_STEP_SKIPPED' : 'INVALID_STATE_TRANSITION');
    add('disqualify', open ? null : 'INVALID_STATE_TRANSITION');
    add('convert', l.status === 'QUALIFIED' ? null : 'INVALID_STATE_TRANSITION');
    if (manager()) {
      add('reopen', l.status === 'DISQUALIFIED' ? null : 'INVALID_STATE_TRANSITION');
      add('transfer', open ? null : 'INVALID_STATE_TRANSITION');
    }
    return out;
  };

  const item = (l: FakeLead): LeadItem => ({
    id: l.id,
    companyName: l.companyName,
    contactName: l.contactName,
    email: l.email,
    phone: l.phone,
    source: l.source,
    owner: l.owner,
    status: l.status,
    createdAt: l.createdAt,
    updatedAt: l.updatedAt,
    version: l.version,
  });

  const detail = (l: FakeLead): LeadDetail => {
    let conversion: LeadDetail['conversion'] = null;
    if (l.conversion) {
      const a = ctx.accounts.find((x) => x.id === l.conversion!.accountId);
      const c = ctx.contacts.find((x) => x.id === l.conversion!.contactId);
      // 권한 범위 밖 결과는 null(존재 노출 방지) — 영업 담당자는 남의 보관 고객 등을 못 본다
      const aVisible = !!a && (manager() || a.owner.id === ME.id || a.status === 'ACTIVE');
      conversion = {
        convertedAt: l.conversion.convertedAt,
        account: aVisible ? { id: a!.id, name: a!.name, accountNumber: a!.accountNumber } : null,
        contact: aVisible && c ? { id: c.id, name: c.name } : null,
        opportunity: l.conversion.opportunity,
      };
    }
    return {
      ...item(l),
      disqualifyReason: l.disqualifyReason,
      disqualifyNote: l.disqualifyNote,
      conversion,
      relatedCounts: { activities: null, openTasks: null },
      availableActions: actionsOf(l),
    };
  };

  /** If-Match 검사 — 412·428 모두 `nextAction: RELOAD`(api-conventions §6.2 — 상세 헤더 오류 줄의 `최신 내용 불러오기`가 이 값으로 정해진다) */
  const ifMatch = (h: Headers, version: number): Response | null => {
    const v = h.get('If-Match');
    if (!v) return ctx.problem(428, 'PRECONDITION_REQUIRED', { nextAction: 'RELOAD' });
    if (v !== `"${version}"`) return ctx.problem(412, 'VERSION_CONFLICT', { currentVersion: version, nextAction: 'RELOAD' });
    return null;
  };

  const touch = (l: FakeLead) => {
    l.version += 1;
    l.updatedAt = new Date().toISOString();
  };

  const handler: FakeExtraHandler = async (method, path, q, headers, body) => {
    let m: RegExpExecArray | null;

    if (method === 'GET' && (m = /^\/lookups\/code-sets\/(LEAD_SOURCE|DISQUALIFY_REASON)\/values$/.exec(path))) {
      return ctx.json(200, { items: m[1] === 'LEAD_SOURCE' ? SOURCE_VALUES : DISQUALIFY_VALUES });
    }

    if (method === 'GET' && path === '/leads') {
      const status = q.getAll('status');
      const owners = q.getAll('ownerUserId');
      const sources = q.getAll('sourceCode');
      const term = norm(q.get('q'));
      let rows = leads.filter(visible);
      if (status.length) rows = rows.filter((l) => status.includes(l.status));
      if (owners.length) rows = rows.filter((l) => owners.includes(l.owner.id));
      if (sources.length) rows = rows.filter((l) => !!l.source && sources.includes(l.source.id));
      if (term) rows = rows.filter((l) => norm(l.companyName).includes(term) || norm(l.contactName).includes(term) || norm(l.email).includes(term));
      rows = ctx.sortRows(rows, q.get('sort') ?? '-createdAt', ['companyName', 'createdAt', 'updatedAt'], (l, k) => String((l as unknown as Record<string, unknown>)[k] ?? ''));
      const p = ctx.page(rows, q);
      return ctx.json(200, { ...p, items: p.items.map(item) });
    }

    if (method === 'POST' && path === '/leads') {
      const b = body as Record<string, unknown>;
      const errors: { field: string; code: string }[] = [];
      if (!b.companyName || !String(b.companyName).trim()) errors.push({ field: 'companyName', code: 'REQUIRED' });
      if (b.email && !/^[^@\s]+@[^@\s]+$/.test(String(b.email))) errors.push({ field: 'email', code: 'INVALID_FORMAT' });
      if (errors.length) return ctx.validation(errors);
      const owner = b.ownerUserId ? ctx.memberRef(b.ownerUserId) : { id: ME.id, name: ME.name };
      if (!owner) return ctx.problem(409, 'INACTIVE_ASSIGNEE');
      const src = SOURCE_VALUES.find((s) => s.id === b.sourceCode);
      const now = new Date().toISOString();
      const l: FakeLead = {
        id: `l-${++seq}`,
        companyName: String(b.companyName).trim(),
        contactName: (b.contactName as string) ?? null,
        email: (b.email as string) ?? null,
        phone: (b.phone as string) ?? null,
        source: src ? codeRef(src) : null,
        owner,
        status: 'NEW',
        disqualifyReason: null,
        disqualifyNote: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
        conversion: null,
      };
      leads.unshift(l);
      return ctx.json(201, detail(l), { ...ctx.etag(l.version), Location: `/api/v1/leads/${l.id}` });
    }

    if ((m = /^\/leads\/([^/]+)$/.exec(path))) {
      const l = leads.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!l || !visible(l)) return ctx.notFound();
      if (method === 'GET') return ctx.json(200, detail(l), ctx.etag(l.version));
      if (method === 'PATCH') {
        const pre = ifMatch(headers, l.version);
        if (pre) return pre;
        const b = body as Record<string, unknown>;
        const errors: { field: string; code: string }[] = [];
        if ('companyName' in b && (!b.companyName || !String(b.companyName).trim())) errors.push({ field: 'companyName', code: 'REQUIRED' });
        if (b.email && !/^[^@\s]+@[^@\s]+$/.test(String(b.email))) errors.push({ field: 'email', code: 'INVALID_FORMAT' });
        if (errors.length) return ctx.validation(errors);
        if (!OPEN.includes(l.status)) return ctx.problem(409, 'INVALID_STATE_TRANSITION');
        for (const k of ['companyName', 'contactName', 'email', 'phone'] as const) if (k in b) (l as unknown as Record<string, unknown>)[k] = b[k] ?? null;
        if ('sourceCode' in b) {
          const src = SOURCE_VALUES.find((s) => s.id === b.sourceCode);
          l.source = src ? codeRef(src) : null;
        }
        touch(l);
        return ctx.json(200, detail(l), ctx.etag(l.version));
      }
    }

    if (method === 'POST' && (m = /^\/leads\/([^/]+)\/actions\/(start-contact|qualify|disqualify|reopen|convert|transfer)$/.exec(path))) {
      const l = leads.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!l || !visible(l)) return ctx.notFound();
      const verb = m[2]!;
      if ((verb === 'reopen' || verb === 'transfer') && !manager()) return ctx.problem(403, 'FORBIDDEN');
      if (verb === 'convert' && !headers.get('Idempotency-Key')) return ctx.problem(400, 'IDEMPOTENCY_KEY_REQUIRED');
      const pre = ifMatch(headers, l.version);
      if (pre) return pre;
      const b = (body ?? {}) as Record<string, unknown>;

      if (verb === 'start-contact') {
        if (l.status !== 'NEW') return ctx.problem(409, 'INVALID_STATE_TRANSITION');
        l.status = 'CONTACTING';
      } else if (verb === 'qualify') {
        if (l.status === 'NEW') return ctx.problem(409, 'LEAD_STEP_SKIPPED');
        if (l.status !== 'CONTACTING') return ctx.problem(409, 'INVALID_STATE_TRANSITION');
        l.status = 'QUALIFIED';
      } else if (verb === 'disqualify') {
        const reason = DISQUALIFY_VALUES.find((v) => v.id === b.reasonCode);
        const errors: { field: string; code: string }[] = [];
        if (!reason) errors.push({ field: 'reasonCode', code: b.reasonCode ? 'INVALID_CHOICE' : 'REQUIRED' });
        else if (reason.requiresNote && !String(b.note ?? '').trim()) errors.push({ field: 'note', code: 'NOTE_REQUIRED' });
        if (errors.length) return ctx.validation(errors);
        if (!OPEN.includes(l.status)) return ctx.problem(409, 'INVALID_STATE_TRANSITION');
        l.status = 'DISQUALIFIED';
        l.disqualifyReason = codeRef(reason!);
        l.disqualifyNote = (b.note as string) ?? null;
      } else if (verb === 'reopen') {
        if (!String(b.reason ?? '').trim()) return ctx.validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
        if (l.status !== 'DISQUALIFIED') return ctx.problem(409, 'INVALID_STATE_TRANSITION');
        l.status = 'CONTACTING';
        l.disqualifyReason = null;
        l.disqualifyNote = null;
      } else if (verb === 'transfer') {
        const next = ctx.memberRef(b.ownerUserId);
        if (!next) return ctx.problem(409, 'INACTIVE_ASSIGNEE');
        if (!OPEN.includes(l.status)) return ctx.problem(409, 'INVALID_STATE_TRANSITION');
        l.owner = next;
      } else {
        return convert(l, b, headers);
      }
      touch(l);
      return ctx.json(200, detail(l), ctx.etag(l.version));
    }
    return null;
  };

  /** 내부 호출한 고객·담당자 등록의 422 필드 경로에 전환 본문의 위치(`account.`·`contact.`)를 붙인다 — 실제 서버처럼 판별 태그(NEW)는 경로에 넣지 않는다 */
  async function prefixed(res: Response, prefix: string): Promise<Response> {
    if (res.status !== 422) return res;
    const body = (await res.json()) as { errors: { field: string }[] };
    body.errors = body.errors.map((e) => ({ ...e, field: `${prefix}.${e.field}` }));
    return new Response(JSON.stringify(body), { status: 422, headers: res.headers });
  }

  /** 전환 — 새 고객·새 담당자는 고객 가짜 서버의 처리기를 내부 호출한다(중복 판정·검증 그대로). 한 단계라도 실패하면 만든 것을 되돌린다 */
  async function convert(l: FakeLead, b: Record<string, unknown>, headers: Headers): Promise<Response> {
    const fingerprint = JSON.stringify(b);
    if (l.status === 'CONVERTED') {
      if (l.conversion?.fingerprint === fingerprint) return ctx.json(200, detail(l), ctx.etag(l.version));
      return ctx.problem(409, 'ALREADY_CONVERTED', { related: [{ type: 'ACCOUNT', id: l.conversion!.accountId, label: '전환 결과' }], nextAction: 'OPEN_RESULT' });
    }
    if (l.status !== 'QUALIFIED') return ctx.problem(409, 'INVALID_STATE_TRANSITION');
    const account = (b.account ?? {}) as Record<string, unknown>;
    const contact = (b.contact ?? {}) as Record<string, unknown>;
    const opp = (b.opportunity ?? {}) as Record<string, unknown>;
    const errors: { field: string; code: string }[] = [];
    if (account.mode === 'NEW' && !String(account.name ?? '').trim()) errors.push({ field: 'account.name', code: 'REQUIRED' });
    if (contact.mode === 'NEW' && !String(contact.name ?? '').trim()) errors.push({ field: 'contact.name', code: 'REQUIRED' });
    if (!String(opp.name ?? '').trim()) errors.push({ field: 'opportunity.name', code: 'REQUIRED' });
    if (errors.length) return ctx.validation(errors);

    const created = { account: null as string | null, contact: null as string | null };
    const rollback = () => {
      if (created.contact) ctx.contacts.splice(ctx.contacts.findIndex((c) => c.id === created.contact), 1);
      if (created.account) ctx.accounts.splice(ctx.accounts.findIndex((a) => a.id === created.account), 1);
    };
    const call = (method: string, path: string, body: unknown) => ctx.call(method, path, new URLSearchParams(), headers, body);

    let accountId: string;
    if (account.mode === 'EXISTING') {
      const a = ctx.accounts.find((x) => x.id === account.accountId);
      if (!a || (!manager() && a.owner.id !== ME.id && a.status !== 'ACTIVE')) return ctx.notFound();
      if (a.status !== 'ACTIVE') return ctx.problem(409, 'ACCOUNT_ARCHIVED');
      accountId = a.id;
    } else {
      const { mode: _m, ...fields } = account;
      void _m;
      const res = await call('POST', '/accounts', fields);
      if (res.status !== 201) return prefixed(res, 'account');
      accountId = ((await res.json()) as { id: string }).id;
      created.account = accountId;
    }

    let contactId: string;
    if (contact.mode === 'EXISTING') {
      const c = ctx.contacts.find((x) => x.id === contact.contactId);
      if (!c || c.accountId !== accountId || c.status !== 'ACTIVE') {
        rollback();
        return ctx.problem(409, 'CONTACT_NOT_IN_ACCOUNT');
      }
      contactId = c.id;
    } else {
      const { mode: _m, ...fields } = contact;
      void _m;
      const res = await call('POST', '/contacts', { ...fields, accountId });
      if (res.status !== 201) {
        rollback();
        return prefixed(res, 'contact');
      }
      contactId = ((await res.json()) as { id: string }).id;
      created.contact = contactId;
    }

    const n = String(++seq).padStart(4, '0');
    l.status = 'CONVERTED';
    l.conversion = { convertedAt: new Date().toISOString(), accountId, contactId, opportunity: { id: `op-${n}`, name: String(opp.name).trim(), opportunityNumber: `OP-${n}` }, fingerprint };
    touch(l);
    return ctx.json(200, detail(l), ctx.etag(l.version));
  }

  const server = createFakeCustomerServer({
    ...opts,
    extend: (c) => {
      ctx = c;
      return handler;
    },
  });
  return {
    ...server,
    leads,
    concurrentLeadEdit: (id, patch) => {
      const l = leads.find((x) => x.id === id);
      if (!l) throw new Error(`없는 Lead ${id}`);
      Object.assign(l, patch);
      l.version += 1;
    },
  };
}
