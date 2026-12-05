/**
 * 고객사·담당자 가짜 응답 계층 — **개발 전용**(V1-FE, V1-FE-b). `fetch` 대역으로 `/api/v1/accounts*`·`/contacts*`·`/lookups/{assignable-members,code-sets}*`를 계약(backend/openapi/openapi.json, 379156b)대로 흉내 낸다.
 * V1-FE-b 추가: 구성원·분류 코드값 조회(없는 코드셋 404), 등록의 `ownerUserId`·`classificationCode`, 목록 `classificationCode` 필터,
 * 담당자 `deactivate`·`reactivate`(사유 필수 422 REASON_REQUIRED, 대표 담당자 해제 시 고객 version 증가), 비활성 담당자 수정 409 INVALID_STATE_TRANSITION, 이관의 409 INACTIVE_ASSIGNEE.
 * 실제 백엔드 핸들러는 이 시점에 구현 전이라 화면 개발·테스트·브라우저 확인은 이 서버로 한다. 실서버 대조는 Backend 구현이 끝난 뒤(`tests/live-backend.test.ts` 확장).
 *
 * 흉내 내는 것: 접근 수준(FULL/SUMMARY — 영업 담당자는 자기 소유만 FULL, 남의 활성 고객은 요약, 남의 보관 고객은 안 보임), `availableActions`,
 * 강한 ETag·If-Match(412 `VERSION_CONFLICT`), 멱등 키(같은 키·같은 본문 = 같은 응답), 입력 검증 422, 중복 판정(확정 키·약한 후보·접근 제한 → 409),
 * 보관 차단 409 `ACCOUNT_HAS_OPEN_WORK`(+`related[]`), `CONTACT_NOT_IN_ACCOUNT`, `ACCOUNT_ARCHIVED`, 목록 필터·정렬·페이지.
 * 가상 데이터만 쓴다.
 */
import type {
  AccountDetail,
  AccountItem,
  AccountSummary,
  AddressOut,
  AvailableAction,
  ContactDetail,
  ContactItem,
  ContactSummary,
  DuplicateCandidate,
} from '../../api/generated';

export type ViewerRole = 'rep' | 'manager' | 'admin';

export const ME = { id: 'u-eunsol', name: '지은솔' };
export const OTHER = { id: 'u-minjae', name: '한민재' };
export const MGR = { id: 'u-manager', name: '한도윤' };
export const ADM = { id: 'u-admin', name: '윤서진' };

/** 구성원 조회 응답(같은 기업의 활성 구성원, 표시 이름 순) — 가상 데이터 */
export const MEMBERS = [
  { userId: ME.id, displayName: ME.name, roles: [{ code: 'SALES_REP', name: '영업 담당자' }] },
  { userId: MGR.id, displayName: MGR.name, roles: [{ code: 'SALES_MANAGER', name: '영업 관리자' }] },
  { userId: OTHER.id, displayName: OTHER.name, roles: [{ code: 'SALES_REP', name: '영업 담당자' }] },
  { userId: ADM.id, displayName: ADM.name, roles: [{ code: 'ADMIN', name: '운영 관리자' }] },
];

export interface FakeAccount {
  id: string;
  accountNumber: string;
  name: string;
  status: 'ACTIVE' | 'ARCHIVED';
  owner: { id: string; name: string };
  classification: { id: string; code: string; label: string } | null;
  jurisdiction: 'KR' | null;
  registrationType: 'BRN' | null;
  registrationNo: string | null;
  websiteDomain: string | null;
  phone: string | null;
  addresses: AddressOut[];
  primaryContactId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  /** 보관을 막는 거래(있으면 archive → 409) */
  openWork: { type: string; id: string; label: string }[];
}

export interface FakeContact {
  id: string;
  accountId: string;
  name: string;
  jobTitle: string | null;
  businessEmail: string | null;
  businessPhone: string | null;
  owner: { id: string; name: string };
  status: 'ACTIVE' | 'INACTIVE';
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

export interface FakeCustomerServer {
  fetch: typeof fetch;
  accounts: FakeAccount[];
  contacts: FakeContact[];
  /** 받은 요청 기록 */
  log: Recorded[];
  setRole: (r: ViewerRole) => void;
  role: () => ViewerRole;
  /** 다른 사용자가 먼저 수정한 상황 — 버전을 올리고 값을 바꾼다 */
  concurrentEdit: (resource: 'accounts' | 'contacts', id: string, patch: Record<string, unknown>) => void;
  /** 다음 N개 요청(조건에 맞는)을 이 상태로 실패시킨다. 예: `{ match: /duplicate-candidates/, status: 500 }` */
  failNext: (f: { match: RegExp; status: number; code?: string; times?: number; errors?: { field: string; code: string }[] }) => void;
  /** 응답 지연(ms). 테스트는 0 */
  setLatency: (ms: number) => void;
  /** 영업 담당자도 이관할 수 있게(계약은 영업 관리자만 — 이관 뒤 SUMMARY 전환을 시험하려고 연다) */
  setRepCanTransfer: (on: boolean) => void;
}

const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const TS = '2026-11-20T01:00:00Z';

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/\s+/g, '');

const CLS = { 제조: { id: 'c1', code: 'MFG', label: '제조' }, 유통: { id: 'c2', code: 'DIST', label: '유통' }, 서비스: { id: 'c3', code: 'SVC', label: '서비스' } };
/** 분류 코드셋 `ACCOUNT_CLASS`의 활성 코드값(정렬 순서 순). `기타`는 `requiresNote` — 계약에 비고를 보낼 필드가 없어 화면은 선택만 받는다 */
export const CLASS_VALUES = [
  { ...CLS.제조, sortOrder: 10, requiresNote: false },
  { ...CLS.유통, sortOrder: 20, requiresNote: false },
  { ...CLS.서비스, sortOrder: 30, requiresNote: false },
  { id: 'c4', code: 'ETC', label: '기타', sortOrder: 90, requiresNote: true },
];
const ALL_CLS = [...Object.values(CLS), { id: 'c4', code: 'ETC', label: '기타' }];

function seed(): { accounts: FakeAccount[]; contacts: FakeContact[] } {
  const accounts: FakeAccount[] = [];
  const contacts: FakeContact[] = [];
  const add = (a: Partial<FakeAccount> & { id: string; accountNumber: string; name: string }) => {
    accounts.push({
      status: 'ACTIVE',
      owner: ME,
      classification: CLS.제조,
      jurisdiction: null,
      registrationType: null,
      registrationNo: null,
      websiteDomain: null,
      phone: null,
      addresses: [],
      primaryContactId: null,
      version: 1,
      createdAt: TS,
      updatedAt: TS,
      archivedAt: null,
      openWork: [],
      ...a,
    });
  };
  add({
    id: 'a-0031',
    accountNumber: 'A-0031',
    name: '세림전자',
    jurisdiction: 'KR',
    registrationType: 'BRN',
    registrationNo: '123-45-67890',
    websiteDomain: 'serim.example.com',
    phone: '02-555-0131',
    primaryContactId: 'c-0001',
    addresses: [
      { id: 'ad-1', type: 'BILLING', line1: '서울특별시 강남구 테헤란로 1', line2: '5층', city: '서울', postalCode: '06100', country: 'KR', isDefault: true },
      { id: 'ad-2', type: 'SHIPPING', line1: '경기도 화성시 동탄산단 7', line2: null, city: '화성', postalCode: '18487', country: 'KR', isDefault: false },
    ],
    openWork: [
      { type: 'OPPORTUNITY', id: 'op-0412', label: 'OP-0412 라인 증설 (협상)' },
      { type: 'QUOTATION', id: 'q-0107', label: 'Q-0107 견적 (발송됨)' },
    ],
  });
  add({ id: 'a-0102', accountNumber: 'A-0102', name: '대성기계(주)', owner: OTHER, jurisdiction: 'KR', registrationType: 'BRN', registrationNo: '220-81-11111', phone: '031-555-0102' });
  add({ id: 'a-0077', accountNumber: 'A-0077', name: '우진어패럴', classification: CLS.유통, websiteDomain: 'woojin.example.com' });
  add({ id: 'a-0200', accountNumber: 'A-0200', name: '한빛정밀(보관)', status: 'ARCHIVED', archivedAt: '2026-10-01T01:00:00Z', jurisdiction: 'KR', registrationType: 'BRN', registrationNo: '330-12-34567' });
  // 다른 담당자의 보관 고객 — 영업 담당자에게는 보이지 않는다(접근 제한 중복)
  add({ id: 'a-0300', accountNumber: 'A-0300', name: '비공개상사', owner: OTHER, status: 'ARCHIVED', archivedAt: '2026-09-01T01:00:00Z', jurisdiction: 'KR', registrationType: 'BRN', registrationNo: '440-55-99999' });
  for (let i = 1; i <= 120; i += 1) {
    const n = String(1000 + i);
    add({
      id: `a-${n}`,
      accountNumber: `A-${n}`,
      name: `샘플고객 ${String(i).padStart(3, '0')}`,
      owner: i % 3 === 0 ? OTHER : ME,
      classification: i % 2 ? CLS.제조 : CLS.서비스,
      updatedAt: `2026-11-${String((i % 27) + 1).padStart(2, '0')}T01:00:00Z`,
    });
  }
  const c = (id: string, accountId: string, name: string, extra: Partial<FakeContact> = {}) =>
    contacts.push({ id, accountId, name, jobTitle: null, businessEmail: null, businessPhone: null, owner: ME, status: 'ACTIVE', version: 1, createdAt: TS, updatedAt: TS, ...extra });
  c('c-0001', 'a-0031', '김서연', { jobTitle: '구매팀장', businessEmail: 'sy.kim@serim.example.com', businessPhone: '02-555-0132' });
  c('c-0002', 'a-0031', '박도현', { jobTitle: '생산관리', businessEmail: 'dh.park@serim.example.com', businessPhone: '02-555-0133' });
  c('c-0003', 'a-0102', '이주원', { owner: OTHER, jobTitle: '영업', businessEmail: 'jw.lee@daesung.example.com', businessPhone: '031-555-0103' });
  c('c-0004', 'a-0077', '최민아', { businessEmail: 'min@woojin.example.com' });
  c('c-0005', 'a-0200', '정하늘', { businessEmail: 'sky@hanbit.example.com', status: 'INACTIVE' });
  return { accounts, contacts };
}

interface Cached {
  fingerprint: string;
  status: number;
  body: string;
  headers: Record<string, string>;
}

/** 확장 처리기가 쓰는 도구 — Lead 가짜 응답 계층(V2-FE)이 같은 멱등·CSRF·기록·실패 주입·고객 데이터를 그대로 쓰게 한다 */
export interface FakeExtendCtx {
  role: () => ViewerRole;
  accounts: FakeAccount[];
  contacts: FakeContact[];
  json: (status: number, body: unknown, headers?: Record<string, string>) => Response;
  problem: (status: number, code: string, extra?: Record<string, unknown>, headers?: Record<string, string>) => Response;
  validation: (errors: { field: string; code: string; message?: string }[]) => Response;
  notFound: () => Response;
  etag: (v: number) => Record<string, string>;
  ifMatch: (h: Headers, version: number) => Response | null;
  page: <T>(rows: T[], q: URLSearchParams) => { items: T[]; page: number; pageSize: number; total: number };
  sortRows: <T>(rows: T[], sort: string | null, allowed: string[], get: (r: T, k: string) => string) => T[];
  memberRef: (id: unknown) => { id: string; name: string } | null;
  /** 기본 처리기(고객사·담당자·조회)를 직접 부른다 — 멱등·기록을 거치지 않는다(내부 호출) */
  call: (method: string, path: string, q: URLSearchParams, headers: Headers, body: unknown) => Promise<Response>;
}
export type FakeExtraHandler = (method: string, path: string, q: URLSearchParams, headers: Headers, body: unknown) => Response | null | Promise<Response | null>;

export function createFakeCustomerServer(opts: { role?: ViewerRole; latencyMs?: number; /** 분류 코드값 목록(기본 CLASS_VALUES — `[]`이면 빈 목록 응답) */ classValues?: typeof CLASS_VALUES; extend?: (ctx: FakeExtendCtx) => FakeExtraHandler } = {}): FakeCustomerServer {
  const { accounts, contacts } = seed();
  let role: ViewerRole = opts.role ?? 'rep';
  let latency = opts.latencyMs ?? 0;
  let repCanTransfer = false;
  const canTransfer = () => role === 'manager' || repCanTransfer;
  let seq = 5000;
  const log: Recorded[] = [];
  const idem = new Map<string, Cached>();
  const failures: { match: RegExp; status: number; code?: string; times: number; errors?: { field: string; code: string }[] }[] = [];

  const mine = (owner: { id: string }) => owner.id === ME.id;
  const full = (owner: { id: string }) => role !== 'rep' || mine(owner);

  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': TRACE, ...headers } });
  const problem = (status: number, code: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
    new Response(
      JSON.stringify({ type: `https://chz-crm.invalid/problems/${code.toLowerCase()}`, title: code, status, code, detail: null, traceId: TRACE, errors: [], nextAction: null, related: [], ...extra }),
      { status, headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': TRACE, ...headers } },
    );
  const MESSAGES: Record<string, string> = { REGISTRATION_NO_INVALID_CHAR: '이 유형에서 쓸 수 없는 문자가 있습니다.', REQUIRED: '필수 항목입니다.', REASON_REQUIRED: '사유를 입력해주세요.' };
  const validation = (errors: { field: string; code: string; message?: string }[]) => problem(422, 'VALIDATION_ERROR', { errors: errors.map((e) => ({ message: MESSAGES[e.code] ?? e.code, ...e })), nextAction: 'FIX_FIELDS' });
  const notFound = () => problem(404, 'NOT_FOUND');

  // ---------------------------------------------------------------- 표현
  const actionsOfAccount = (a: FakeAccount): AvailableAction[] => {
    const archived = a.status === 'ARCHIVED';
    const out: AvailableAction[] = [];
    const add = (action: string, perm: boolean, blocked: string | null) => {
      if (perm) out.push({ action, enabled: blocked === null, reasonCode: blocked });
    };
    const own = full(a.owner);
    add('update', own, archived ? 'ACCOUNT_ARCHIVED' : null);
    add('archive', own, archived ? 'INVALID_STATE_TRANSITION' : null);
    add('reactivate', role === 'admin', archived ? null : 'INVALID_STATE_TRANSITION');
    add('transfer', canTransfer(), archived ? 'ACCOUNT_ARCHIVED' : null);
    out.push({ action: 'add-contact', enabled: !archived, reasonCode: archived ? 'ACCOUNT_ARCHIVED' : null });
    return out;
  };
  const accountSummary = (a: FakeAccount): AccountSummary => ({ accessLevel: 'SUMMARY', id: a.id, accountNumber: a.accountNumber, name: a.name, status: a.status });
  const accountItem = (a: FakeAccount): AccountItem => ({
    accessLevel: 'FULL',
    id: a.id,
    accountNumber: a.accountNumber,
    name: a.name,
    status: a.status,
    owner: a.owner,
    classification: a.classification,
    phone: a.phone,
    websiteDomain: a.websiteDomain,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    archivedAt: a.archivedAt,
    version: a.version,
  });
  const contactsOf = (accountId: string) => contacts.filter((c) => c.accountId === accountId && contactVisible(c));
  const accountDetail = (a: FakeAccount): AccountDetail => {
    const pc = contacts.find((c) => c.id === a.primaryContactId);
    return {
      ...accountItem(a),
      accessLevel: 'FULL',
      jurisdiction: a.jurisdiction,
      registrationType: a.registrationType,
      registrationNo: a.registrationNo,
      registrationNoNormalized: a.registrationNo ? digits(a.registrationNo) : null,
      addresses: a.addresses,
      primaryContact: pc ? { id: pc.id, name: pc.name } : null,
      relatedCounts: { activities: null, contacts: contactsOf(a.id).length, openOpportunities: null, openTasks: null, quotations: null },
      availableActions: actionsOfAccount(a),
    };
  };
  const accountVisible = (a: FakeAccount) => role !== 'rep' || mine(a.owner) || a.status === 'ACTIVE';
  const accountView = (a: FakeAccount) => (full(a.owner) ? accountItem(a) : accountSummary(a));

  const contactVisible = (c: FakeContact) => {
    const a = accounts.find((x) => x.id === c.accountId);
    return !!a && (role !== 'rep' || mine(c.owner) || c.status === 'ACTIVE') && accountVisible(a);
  };
  const contactSummary = (c: FakeContact): ContactSummary => ({ accessLevel: 'SUMMARY', id: c.id, name: c.name, businessEmail: c.businessEmail, businessPhone: c.businessPhone });
  const contactItem = (c: FakeContact): ContactItem => {
    const a = accounts.find((x) => x.id === c.accountId)!;
    return {
      accessLevel: 'FULL',
      id: c.id,
      name: c.name,
      account: { id: a.id, name: a.name, accountNumber: a.accountNumber },
      jobTitle: c.jobTitle,
      businessEmail: c.businessEmail,
      businessPhone: c.businessPhone,
      owner: c.owner,
      status: c.status,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      version: c.version,
    };
  };
  const contactView = (c: FakeContact) => (full(c.owner) ? contactItem(c) : contactSummary(c));
  const contactDetail = (c: FakeContact): ContactDetail => {
    const a = accounts.find((x) => x.id === c.accountId)!;
    const archived = a.status !== 'ACTIVE';
    const actions: AvailableAction[] = [];
    const inactive = c.status !== 'ACTIVE';
    const add = (action: string, reasonCode: string | null) => actions.push({ action, enabled: reasonCode === null, reasonCode });
    // 서버와 같은 규칙: 보관 고객이면 ACCOUNT_ARCHIVED, 상태가 맞지 않으면 INVALID_STATE_TRANSITION
    const blockedBy = (stateWrong: boolean) => (archived ? 'ACCOUNT_ARCHIVED' : stateWrong ? 'INVALID_STATE_TRANSITION' : null);
    if (full(c.owner)) add('update', blockedBy(inactive));
    if (canTransfer()) add('transfer', archived ? 'ACCOUNT_ARCHIVED' : null);
    if (role !== 'admin' && full(c.owner)) add('deactivate', blockedBy(inactive)); // 영업 담당자: 자기 소유, 영업 관리자: 기업 전체(운영 관리자 제외)
    if (role === 'manager') add('reactivate', blockedBy(!inactive)); // 영업 관리자만(실서버 대조: 운영 관리자 ADMIN은 비활성화·재활성 권한 없음)
    return { ...contactItem(c), relatedCounts: { activities: null }, availableActions: actions };
  };

  // ---------------------------------------------------------------- 목록
  function page<T>(rows: T[], q: URLSearchParams): { items: T[]; page: number; pageSize: number; total: number } {
    const pageNo = Math.max(1, Number(q.get('page') ?? 1));
    const pageSize = Number(q.get('pageSize') ?? 50);
    return { items: rows.slice((pageNo - 1) * pageSize, pageNo * pageSize), page: pageNo, pageSize, total: rows.length };
  }
  function sortRows<T>(rows: T[], sort: string | null, allowed: string[], get: (r: T, k: string) => string) {
    const keys = (sort ?? '').split(',').filter(Boolean);
    for (const k of keys) if (!allowed.includes(k.replace(/^-/, ''))) throw problem(400, 'INVALID_SORT');
    return [...rows].sort((a, b) => {
      for (const k of keys) {
        const f = k.replace(/^-/, '');
        const c = get(a, f).localeCompare(get(b, f), 'ko');
        if (c) return k.startsWith('-') ? -c : c;
      }
      return 0;
    });
  }

  // ---------------------------------------------------------------- 중복
  interface Assess {
    firm: FakeAccount[];
    weak: FakeAccount[];
    firmRestricted: boolean;
    weakRestricted: boolean;
  }
  function assess(i: { name?: string | null; registrationNo?: string | null; websiteDomain?: string | null; phone?: string | null; excludeId?: string | null }): Assess {
    const out: Assess = { firm: [], weak: [], firmRestricted: false, weakRestricted: false };
    for (const a of accounts) {
      if (a.id === i.excludeId) continue;
      const firm = !!i.registrationNo && !!a.registrationNo && digits(a.registrationNo) === digits(i.registrationNo);
      const weak =
        (!!i.name && norm(a.name) === norm(i.name)) ||
        (!!i.websiteDomain && !!a.websiteDomain && norm(a.websiteDomain) === norm(i.websiteDomain)) ||
        (!!i.phone && !!a.phone && digits(a.phone) === digits(i.phone));
      if (!firm && !weak) continue;
      const visible = role !== 'rep' || mine(a.owner) || a.status === 'ACTIVE';
      if (firm) (visible ? out.firm : []).push(a);
      if (firm && !visible) out.firmRestricted = true;
      if (!firm && weak) {
        if (visible) out.weak.push(a);
        else out.weakRestricted = true;
      }
    }
    return out;
  }
  const signalsOf = (a: FakeAccount, i: Parameters<typeof assess>[0]): DuplicateCandidate['signals'] => {
    const s: DuplicateCandidate['signals'] = [];
    if (i.registrationNo && a.registrationNo && digits(a.registrationNo) === digits(i.registrationNo)) s.push('REGISTRATION_NO');
    if (i.name && norm(a.name) === norm(i.name)) s.push('NAME');
    if (i.websiteDomain && a.websiteDomain && norm(a.websiteDomain) === norm(i.websiteDomain)) s.push('WEBSITE_DOMAIN');
    if (i.phone && a.phone && digits(a.phone) === digits(i.phone)) s.push('PHONE');
    return s;
  };
  const candidateOf = (a: FakeAccount, i: Parameters<typeof assess>[0]): DuplicateCandidate => ({ id: a.id, name: a.name, accountNumber: a.accountNumber, active: a.status === 'ACTIVE', signals: signalsOf(a, i) });

  // ---------------------------------------------------------------- 검증
  function checkRegistration(b: Record<string, unknown>, errors: { field: string; code: string }[]) {
    const no = b.registrationNo as string | null | undefined;
    if (no && !/^[0-9-]+$/.test(no)) errors.push({ field: 'registrationNo', code: 'REGISTRATION_NO_INVALID_CHAR' });
    if (no && (!b.jurisdiction || !b.registrationType)) errors.push({ field: 'registrationType', code: 'REQUIRED' });
  }
  function checkAddresses(list: unknown, errors: { field: string; code: string }[]) {
    if (!Array.isArray(list)) return;
    const defaults = new Map<string, number>();
    list.forEach((x: Record<string, unknown>, i) => {
      if (!x.line1 || !String(x.line1).trim()) errors.push({ field: `addresses[${i}].line1`, code: 'REQUIRED' });
      if (!/^[A-Z]{2}$/.test(String(x.country ?? ''))) errors.push({ field: `addresses[${i}].country`, code: 'INVALID_FORMAT' });
      if (x.isDefault) {
        defaults.set(String(x.type), (defaults.get(String(x.type)) ?? 0) + 1);
        if ((defaults.get(String(x.type)) ?? 0) > 1) errors.push({ field: `addresses[${i}].isDefault`, code: 'INVALID_VALUE' });
      }
    });
  }
  const toAddresses = (list: Record<string, unknown>[]): AddressOut[] =>
    list.map((x, i) => ({
      id: `ad-${++seq}-${i}`,
      type: x.type as AddressOut['type'],
      line1: String(x.line1).trim(),
      line2: (x.line2 as string | null) ?? null,
      city: (x.city as string | null) ?? null,
      postalCode: (x.postalCode as string | null) ?? null,
      country: String(x.country),
      isDefault: !!x.isDefault,
    }));

  /** 소유자 후보(활성 구성원)에서 `UserRef`로. 없으면(비활성·다른 기업) null */
  const memberRef = (id: unknown): { id: string; name: string } | null => {
    const m = MEMBERS.find((x) => x.userId === id);
    return m ? { id: m.userId, name: m.displayName } : null;
  };
  const etag = (v: number) => ({ ETag: `"${v}"` });
  const ifMatch = (h: Headers, version: number): Response | null => {
    const v = h.get('If-Match');
    if (!v) return problem(428, 'PRECONDITION_REQUIRED');
    if (v !== `"${version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: version });
    return null;
  };

  // ---------------------------------------------------------------- 라우터
  let extension: FakeExtraHandler | null = null;
  async function handle(method: string, path: string, q: URLSearchParams, headers: Headers, body: unknown): Promise<Response> {
    let m: RegExpExecArray | null;
    if (extension) {
      const r = await extension(method, path, q, headers, body);
      if (r) return r;
    }

    // ---- 고객사
    if (method === 'GET' && path === '/accounts') {
      const status = q.getAll('status');
      const term = norm(q.get('q'));
      const cls = q.getAll('classificationCode');
      let rows = accounts.filter(accountVisible);
      if (status.length) rows = rows.filter((a) => status.includes(a.status));
      if (cls.length) rows = rows.filter((a) => !!a.classification && cls.includes(a.classification.id));
      if (term) rows = rows.filter((a) => norm(a.name).includes(term) || norm(a.accountNumber).includes(term) || norm(a.websiteDomain).includes(term));
      rows = sortRows(rows, q.get('sort') ?? 'name', ['accountNumber', 'createdAt', 'name', 'updatedAt'], (a, k) => String((a as unknown as Record<string, unknown>)[k] ?? ''));
      const p = page(rows, q);
      return json(200, { ...p, items: p.items.map(accountView) });
    }
    if (method === 'GET' && path === '/accounts/duplicate-candidates') {
      const input = { name: q.get('name'), registrationNo: q.get('registrationNo'), websiteDomain: q.get('websiteDomain'), phone: q.get('phone'), excludeId: q.get('excludeAccountId') };
      const r = assess(input);
      const restricted = r.firmRestricted || r.weakRestricted;
      return json(200, {
        candidates: [...r.firm, ...r.weak].map((a) => candidateOf(a, input)),
        firmKeyConflict: r.firm.length > 0,
        overrideReasonRequired: r.weak.length > 0 && r.firm.length === 0,
        registrationNoNormalized: input.registrationNo ? digits(input.registrationNo) : null,
        restrictedMatch: restricted,
        restrictedMessage: restricted ? '확인이 필요한 유사 고객이 있을 수 있습니다. 운영 관리자에게 확인을 요청하세요.' : null,
      });
    }
    if (method === 'POST' && path === '/accounts') {
      const b = body as Record<string, unknown>;
      const errors: { field: string; code: string }[] = [];
      if (!b.name || !String(b.name).trim()) errors.push({ field: 'name', code: 'REQUIRED' });
      checkRegistration(b, errors);
      checkAddresses(b.addresses, errors);
      if (errors.length) return validation(errors);
      const input = { name: String(b.name), registrationNo: (b.registrationNo as string) ?? null, websiteDomain: (b.websiteDomain as string) ?? null, phone: (b.phone as string) ?? null };
      const r = assess(input);
      if (r.firm.length) return problem(409, 'DUPLICATE_ACCOUNT', { candidates: r.firm.map((a) => candidateOf(a, input)), nextAction: 'SELECT_EXISTING' });
      if (r.firmRestricted || r.weakRestricted) return problem(409, 'DUPLICATE_REQUIRES_ADMIN', { nextAction: 'CONTACT_ADMIN' });
      if (r.weak.length && !String(b.duplicateOverrideReason ?? '').trim()) return validation([{ field: 'duplicateOverrideReason', code: 'REASON_REQUIRED' }]);
      const n = ++seq;
      const a: FakeAccount = {
        id: `a-${n}`,
        accountNumber: `A-${n}`,
        name: String(b.name).trim(),
        status: 'ACTIVE',
        owner: memberRef(b.ownerUserId) ?? ME,
        classification: ALL_CLS.find((c) => c.id === b.classificationCode) ?? null,
        jurisdiction: (b.jurisdiction as 'KR') ?? null,
        registrationType: (b.registrationType as 'BRN') ?? null,
        registrationNo: (b.registrationNo as string) ?? null,
        websiteDomain: (b.websiteDomain as string) ?? null,
        phone: (b.phone as string) ?? null,
        addresses: toAddresses((b.addresses as Record<string, unknown>[]) ?? []),
        primaryContactId: null,
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        archivedAt: null,
        openWork: [],
      };
      accounts.unshift(a);
      return json(201, accountDetail(a), { ...etag(a.version), Location: `/api/v1/accounts/${a.id}` });
    }
    if ((m = /^\/accounts\/([^/]+)$/.exec(path))) {
      const a = accounts.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!a || !accountVisible(a)) return notFound();
      if (method === 'GET') return full(a.owner) ? json(200, accountDetail(a), etag(a.version)) : json(200, accountSummary(a));
      if (method === 'PATCH') {
        if (!full(a.owner)) return notFound();
        const pre = ifMatch(headers, a.version);
        if (pre) return pre;
        const b = body as Record<string, unknown>;
        const errors: { field: string; code: string }[] = [];
        if ('name' in b && (!b.name || !String(b.name).trim())) errors.push({ field: 'name', code: 'REQUIRED' });
        checkRegistration(b, errors);
        checkAddresses(b.addresses, errors);
        if (errors.length) return validation(errors);
        if (a.status === 'ARCHIVED') return problem(409, 'ACCOUNT_ARCHIVED');
        if ('primaryContactId' in b && b.primaryContactId) {
          const pc = contacts.find((c) => c.id === b.primaryContactId);
          if (!pc || pc.accountId !== a.id || pc.status !== 'ACTIVE') return problem(409, 'CONTACT_NOT_IN_ACCOUNT');
        }
        if (b.registrationNo) {
          const r = assess({ registrationNo: b.registrationNo as string, excludeId: a.id });
          if (r.firm.length) return problem(409, 'DUPLICATE_ACCOUNT', { candidates: r.firm.map((x) => candidateOf(x, { registrationNo: b.registrationNo as string })), nextAction: 'SELECT_EXISTING' });
          if (r.firmRestricted) return problem(409, 'DUPLICATE_REQUIRES_ADMIN', { nextAction: 'CONTACT_ADMIN' });
        }
        for (const k of ['name', 'jurisdiction', 'registrationType', 'registrationNo', 'websiteDomain', 'phone'] as const) if (k in b) (a as unknown as Record<string, unknown>)[k] = b[k] ?? null;
        if ('classificationCode' in b) a.classification = ALL_CLS.find((c) => c.id === b.classificationCode) ?? null;
        if ('primaryContactId' in b) a.primaryContactId = (b.primaryContactId as string | null) ?? null;
        if (Array.isArray(b.addresses)) a.addresses = toAddresses(b.addresses as Record<string, unknown>[]);
        a.version += 1;
        a.updatedAt = new Date().toISOString();
        return json(200, accountDetail(a), etag(a.version));
      }
    }
    if ((m = /^\/accounts\/([^/]+)\/actions\/(archive|reactivate|transfer)$/.exec(path)) && method === 'POST') {
      const a = accounts.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!a || !accountVisible(a)) return notFound();
      const verb = m[2];
      const allowed = verb === 'reactivate' ? role === 'admin' : verb === 'transfer' ? canTransfer() : full(a.owner);
      if (!allowed) return problem(403, 'FORBIDDEN');
      const pre = ifMatch(headers, a.version);
      if (pre) return pre;
      if (verb === 'archive') {
        if (a.status === 'ARCHIVED') return problem(409, 'INVALID_STATE_TRANSITION');
        if (a.openWork.length) return problem(409, 'ACCOUNT_HAS_OPEN_WORK', { related: a.openWork, nextAction: 'RESOLVE_OPEN_WORK' });
        a.status = 'ARCHIVED';
        a.archivedAt = new Date().toISOString();
      } else if (verb === 'reactivate') {
        if (a.status === 'ACTIVE') return problem(409, 'INVALID_STATE_TRANSITION');
        a.status = 'ACTIVE';
        a.archivedAt = null;
      } else {
        const next = memberRef((body as { ownerUserId: string }).ownerUserId);
        if (!next) return problem(409, 'INACTIVE_ASSIGNEE');
        a.owner = next;
      }
      a.version += 1;
      a.updatedAt = new Date().toISOString();
      return json(200, accountDetail(a), etag(a.version));
    }

    // ---- 담당자
    if (method === 'GET' && path === '/contacts') {
      const status = q.getAll('status');
      const accountIds = q.getAll('accountId');
      const term = norm(q.get('q'));
      let rows = contacts.filter(contactVisible);
      if (status.length) rows = rows.filter((c) => status.includes(c.status));
      if (accountIds.length) rows = rows.filter((c) => accountIds.includes(c.accountId));
      if (term) rows = rows.filter((c) => norm(c.name).includes(term) || norm(c.businessEmail).includes(term));
      rows = sortRows(rows, q.get('sort') ?? 'name', ['createdAt', 'name', 'updatedAt'], (c, k) => String((c as unknown as Record<string, unknown>)[k] ?? ''));
      const p = page(rows, q);
      return json(200, { ...p, items: p.items.map(contactView) });
    }
    if (method === 'GET' && path === '/contacts/duplicate-candidates') {
      const email = norm(q.get('businessEmail'));
      const acc = q.get('accountId');
      if (!acc || !email) return validation([{ field: !acc ? 'accountId' : 'businessEmail', code: 'REQUIRED' }]);
      const list = contacts.filter((c) => c.accountId === acc && c.id !== q.get('excludeContactId') && norm(c.businessEmail) === email);
      return json(200, { candidates: list.map((c) => ({ id: c.id, name: c.name, businessEmail: c.businessEmail })) });
    }
    if (method === 'POST' && path === '/contacts') {
      const b = body as Record<string, unknown>;
      const errors: { field: string; code: string }[] = [];
      if (!b.name || !String(b.name).trim()) errors.push({ field: 'name', code: 'REQUIRED' });
      if (!b.accountId) errors.push({ field: 'accountId', code: 'REQUIRED' });
      if (errors.length) return validation(errors);
      const a = accounts.find((x) => x.id === b.accountId);
      if (!a || !accountVisible(a)) return notFound();
      if (a.status !== 'ACTIVE') return problem(409, 'ACCOUNT_ARCHIVED');
      const n = ++seq;
      const c: FakeContact = {
        id: `c-${n}`,
        accountId: a.id,
        name: String(b.name).trim(),
        jobTitle: (b.jobTitle as string) ?? null,
        businessEmail: (b.businessEmail as string) ?? null,
        businessPhone: (b.businessPhone as string) ?? null,
        owner: memberRef(b.ownerUserId) ?? ME,
        status: 'ACTIVE',
        version: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      contacts.unshift(c);
      return json(201, contactDetail(c), { ...etag(c.version), Location: `/api/v1/contacts/${c.id}` });
    }
    if ((m = /^\/contacts\/([^/]+)$/.exec(path))) {
      const c = contacts.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!c || !contactVisible(c)) return notFound();
      if (method === 'GET') return full(c.owner) ? json(200, contactDetail(c), etag(c.version)) : json(200, contactSummary(c));
      if (method === 'PATCH') {
        if (!full(c.owner)) return notFound();
        const pre = ifMatch(headers, c.version);
        if (pre) return pre;
        const b = body as Record<string, unknown>;
        if ('name' in b && (!b.name || !String(b.name).trim())) return validation([{ field: 'name', code: 'REQUIRED' }]);
        if (accounts.find((x) => x.id === c.accountId)?.status !== 'ACTIVE') return problem(409, 'ACCOUNT_ARCHIVED');
        if (c.status !== 'ACTIVE') return problem(409, 'INVALID_STATE_TRANSITION', { detail: '비활성 담당자는 수정할 수 없습니다. 영업 관리자에게 재활성을 요청해 주세요.' });
        for (const k of ['name', 'jobTitle', 'businessEmail', 'businessPhone'] as const) if (k in b) (c as unknown as Record<string, unknown>)[k] = b[k] ?? null;
        c.version += 1;
        c.updatedAt = new Date().toISOString();
        return json(200, contactDetail(c), etag(c.version));
      }
    }
    if ((m = /^\/contacts\/([^/]+)\/actions\/transfer$/.exec(path)) && method === 'POST') {
      const c = contacts.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!c || !contactVisible(c)) return notFound();
      if (!canTransfer()) return problem(403, 'FORBIDDEN');
      const pre = ifMatch(headers, c.version);
      if (pre) return pre;
      const next = memberRef((body as { ownerUserId: string }).ownerUserId);
      if (!next) return problem(409, 'INACTIVE_ASSIGNEE');
      c.owner = next;
      c.version += 1;
      return json(200, contactDetail(c), etag(c.version));
    }
    if ((m = /^\/contacts\/([^/]+)\/actions\/(deactivate|reactivate)$/.exec(path)) && method === 'POST') {
      const c = contacts.find((x) => x.id === decodeURIComponent(m![1]!));
      if (!c || !contactVisible(c)) return notFound();
      const verb = m[2];
      if (verb === 'deactivate' ? role === 'admin' || !full(c.owner) : role !== 'manager') return problem(403, 'FORBIDDEN');
      const pre = ifMatch(headers, c.version);
      if (pre) return pre;
      const reason = String((body as { reason?: string } | undefined)?.reason ?? '').trim();
      if (!reason) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
      const account = accounts.find((x) => x.id === c.accountId)!;
      if (account.status !== 'ACTIVE') return problem(409, 'ACCOUNT_ARCHIVED');
      if (verb === 'deactivate') {
        if (c.status !== 'ACTIVE') return problem(409, 'INVALID_STATE_TRANSITION');
        c.status = 'INACTIVE';
        if (account.primaryContactId === c.id) {
          account.primaryContactId = null; // 대표 담당자였다면 같은 트랜잭션에서 지정 해제(고객 version 증가)
          account.version += 1;
        }
      } else {
        if (c.status !== 'INACTIVE') return problem(409, 'INVALID_STATE_TRANSITION');
        c.status = 'ACTIVE';
      }
      c.version += 1;
      c.updatedAt = new Date().toISOString();
      return json(200, contactDetail(c), etag(c.version));
    }

    // ---- 조회(lookups)
    if (method === 'GET' && path === '/lookups/assignable-members') return json(200, { items: MEMBERS });
    if ((m = /^\/lookups\/code-sets\/([^/]+)\/values$/.exec(path)) && method === 'GET') {
      if (decodeURIComponent(m[1]!) !== 'ACCOUNT_CLASS') return notFound();
      return json(200, { items: opts.classValues ?? CLASS_VALUES });
    }
    return problem(404, 'NOT_FOUND', { detail: `fake: ${method} ${path}` });
  }

  if (opts.extend) {
    extension = opts.extend({
      role: () => role,
      accounts,
      contacts,
      json,
      problem,
      validation,
      notFound,
      etag,
      ifMatch,
      page,
      sortRows,
      memberRef,
      call: async (method, path, q, headers, body) => {
        const saved = extension;
        extension = null; // 내부 호출이 확장 처리기로 되돌아가지 않게
        try {
          return await handle(method, path, q, headers, body);
        } finally {
          extension = saved;
        }
      },
    });
  }

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://fake.invalid');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, '');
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

    // 멱등 키: 같은 키·같은 본문 = 같은 응답, 같은 키·다른 본문 = 422 IDEMPOTENCY_KEY_REUSED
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
    accounts,
    contacts,
    log,
    setRole: (r) => {
      role = r;
    },
    role: () => role,
    concurrentEdit: (resource, id, patch) => {
      const row = (resource === 'accounts' ? accounts : contacts).find((x) => x.id === id) as unknown as Record<string, unknown> | undefined;
      if (!row) throw new Error(`없는 ${resource} ${id}`);
      Object.assign(row, patch);
      row.version = (row.version as number) + 1;
    },
    failNext: (f) => {
      failures.push({ match: f.match, status: f.status, code: f.code, errors: f.errors, times: f.times ?? 1 });
    },
    setRepCanTransfer: (on) => {
      repCanTransfer = on;
    },
    setLatency: (ms) => {
      latency = ms;
    },
  };
}
