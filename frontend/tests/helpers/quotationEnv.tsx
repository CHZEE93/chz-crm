// 견적 화면 시험 공통 (V6-FE-a) — 계약(64158ac) 기준의 작은 가짜 서버(fetch 대역)와 렌더 도우미.
// 금액 계산은 **이 가짜 서버**가 한다(화면은 하지 않는다). 시각은 고정(`NOW`) — 현재 날짜에 의존하지 않는다.
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render } from '@testing-library/react';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { vi } from 'vitest';
import { createQueryClient } from '../../src/api/query';
import { buildRoutes } from '../../src/app/routes';
import { FAKE_USERS } from '../../src/auth/fakeUsers';
import type { CurrentUser } from '../../src/auth/user';
import { UserProvider } from '../../src/auth/UserContext';
import { NowContext } from '../../src/quotation/now';
import { ToastProvider } from '../../src/ui/toast';
import type { QuotationDetail, QuotationLineOut, QuotationRevisionDetail } from '../../src/quotation/api';
import { json, problem } from './fakeFetch';

export const NOW = new Date('2026-12-06T03:00:00Z');
export const REP: CurrentUser = { ...FAKE_USERS.SALES_REP, id: 'u-eunsol', name: '지은솔' };
export const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
export const QID = ID(1);
export const OPP_ID = ID(2);
export const ACCOUNT = { id: ID(3), name: '세림전자', accountNumber: 'A-0031' };
export const USER = { id: 'u-eunsol', name: '지은솔' };

type Status = QuotationDetail['status'];
type Action = { action: string; enabled: boolean; reasonCode: string | null };

export interface FakeProduct {
  id: string;
  code: string;
  name: string;
  uomCode: string;
  type: 'GOODS' | 'SERVICE';
  basePrice: string;
  isActive: boolean;
  isSellable: boolean;
}
export const PRODUCTS: FakeProduct[] = [
  { id: ID(11), code: 'P-1001', name: '모터 A', uomCode: 'EA', type: 'GOODS', basePrice: '5200000.0000', isActive: true, isSellable: true },
  { id: ID(12), code: 'P-1010', name: '감속기 B', uomCode: 'EA', type: 'GOODS', basePrice: '2400000.0000', isActive: true, isSellable: true },
  { id: ID(13), code: 'S-2001', name: '설치 서비스', uomCode: '식', type: 'SERVICE', basePrice: '2600000.0000', isActive: true, isSellable: true },
  { id: ID(14), code: 'P-9000', name: '단종 부품', uomCode: 'EA', type: 'GOODS', basePrice: '100000.0000', isActive: false, isSellable: false },
];
const productItem = (p: FakeProduct) => ({
  version: 1,
  id: p.id,
  code: p.code,
  name: p.name,
  type: p.type,
  uomId: ID(90),
  uomCode: p.uomCode,
  uomName: p.uomCode,
  basePrice: p.basePrice,
  defaultTaxRateId: null,
  defaultTaxRateCode: null,
  defaultTaxRate: null,
  isActive: p.isActive,
  isSellable: p.isSellable,
  masterSource: 'CRM',
});

const fx = (n: number, d: number) => n.toFixed(d);
const rnd = (n: number) => String(Math.round(n));

/** 가짜 서버의 금액 계산(정수 원 단위) — 화면이 아니라 서버 쪽 대역이다 */
function computeLine(quantity: string, unitPrice: string, discount: string, taxRate: string) {
  const net = Number(quantity) * Number(unitPrice) * (1 - Number(discount || '0') / 100);
  const tax = (Math.round(net) * Number(taxRate)) / 100;
  return { lineNet: rnd(net), lineTax: rnd(tax), lineTotal: rnd(Math.round(net) + Math.round(tax)) };
}

export function makeLine(n: number, over: Partial<QuotationLineOut> = {}): QuotationLineOut {
  const p = PRODUCTS[(n - 1) % 3]!;
  const base = { quantity: '10.0000', unitPrice: p.basePrice, discountRate: '0.00', taxRate: '10.00' };
  const amounts = computeLine(over.quantity ?? base.quantity, over.unitPrice ?? base.unitPrice, over.discountRate ?? base.discountRate, over.taxRate ?? base.taxRate);
  return {
    id: ID(40 + n),
    lineNo: n,
    productId: p.id,
    productCode: p.code,
    productName: p.name,
    description: null,
    uomCode: p.uomCode,
    ...base,
    ...amounts,
    product: { id: p.id, type: p.type, isActive: p.isActive, isSellable: p.isSellable, basePrice: p.basePrice },
    ...over,
  };
}

export interface RevSpec {
  revisionNo: number;
  status: Status;
  lines: QuotationLineOut[];
  validUntil?: string;
  terms?: string | null;
  version?: number;
}

function totalsOf(lines: QuotationLineOut[]) {
  const sub = lines.reduce((a, l) => a + Number(l.lineNet), 0);
  const tax = lines.reduce((a, l) => a + Number(l.lineTax), 0);
  return { subtotal: rnd(sub), taxTotal: rnd(tax), grandTotal: rnd(sub + tax) };
}

export interface QMode {
  /** 편집·행 저장 가능 여부를 서버가 정한다 — true면 자동 계산(최신 DRAFT + 기회 진행 중), 문자열이면 그 사유로 save-lines 비활성 */
  saveLines?: 'auto' | string;
  /** 권한 없음 — availableActions를 비운다 */
  noActions?: boolean;
  oppStatus?: 'OPEN' | 'WON' | 'LOST';
  calcFail?: boolean;
  /** 계산 응답 지연(ms) — 호출 순서대로 하나씩 꺼낸다 */
  calcDelays?: number[];
  putFail?: null | '412' | '409-latest' | '409-notedit';
  patchFail?: null | '412';
  list?: 'ok' | 'error';
  /** 개정 만들기를 사유 오류(422)로 거부 */
  reviseReasonRequired?: boolean;
}

export function createQuotationServer(revs: RevSpec[] = [{ revisionNo: 1, status: 'DRAFT', lines: [makeLine(1), makeLine(2)] }], mode: QMode = {}) {
  const calls: { method: string; path: string; query: URLSearchParams; headers: Headers; body: unknown }[] = [];
  let lineageVersion = 3;
  let seq = 0;
  let contact: { id: string; name: string } | null = { id: ID(60), name: '김도윤' };
  const revisions: QuotationRevisionDetail[] = revs.map((r) => {
    const t = totalsOf(r.lines);
    return {
      id: ID(30 + r.revisionNo),
      quotationId: QID,
      quoteNumber: 'Q-0098',
      revisionNo: r.revisionNo,
      copiedFromRevisionNo: r.revisionNo > 1 ? r.revisionNo - 1 : null,
      status: r.status,
      effectiveStatus: r.status,
      isLatest: false,
      validUntil: r.validUntil ?? '2026-12-31',
      expiresAt: `${r.validUntil ?? '2026-12-31'}T14:59:59Z`,
      terms: r.terms === undefined ? '납품 후 30일' : r.terms,
      currency: 'KRW',
      ...t,
      roundingMode: 'HALF_UP',
      taxCalcMode: 'LINE',
      lines: r.lines,
      statusHistory: [{ id: ID(70 + r.revisionNo), actor: USER, effectiveAt: '2026-12-01T00:00:00Z', fromStatus: null, toStatus: 'DRAFT', reason: null, recordedAt: '2026-12-01T00:00:00Z' }],
      // C-09·C-10 계약에서 필수가 된 필드(전이·수락 전이라 모두 비어 있다)
      acceptanceChannel: null,
      acceptanceChannelNote: null,
      acceptanceEvidenceRef: null,
      acceptedContact: null,
      acceptedRecordedAt: null,
      acceptedRecordedBy: null,
      customerAcceptedAt: null,
      sentChannel: null,
      sentRecordedBy: null,
      expiredEffectiveAt: null,
      expiredRecordedAt: null,
      availableActions: [],
      version: r.version ?? 2,
      createdAt: `2026-12-0${r.revisionNo}T00:00:00Z`,
      createdBy: USER,
      updatedAt: '2026-12-02T00:00:00Z',
      updatedBy: USER,
      closeReason: null,
      decidedAt: null,
      decidedBy: null,
      decisionReason: null,
      sentAt: null,
      submittedAt: null,
      submittedBy: null,
    } as QuotationRevisionDetail;
  });
  const latestNo = () => Math.max(...revisions.map((r) => r.revisionNo));
  const actionsFor = (r: QuotationRevisionDetail): Action[] => {
    if (mode.noActions) return [];
    const isLatest = r.revisionNo === latestNo();
    const oppOpen = (mode.oppStatus ?? 'OPEN') === 'OPEN';
    let reason: string | null = null;
    if (!isLatest) reason = 'NOT_LATEST_REVISION';
    else if (r.status !== 'DRAFT') reason = 'QUOTATION_NOT_EDITABLE';
    else if (!oppOpen) reason = 'INVALID_STATE_TRANSITION';
    const save = mode.saveLines && mode.saveLines !== 'auto' ? mode.saveLines : reason;
    const out: Action[] = [
      { action: 'update', enabled: reason === null, reasonCode: reason },
      { action: 'save-lines', enabled: save === null, reasonCode: save },
    ];
    // 실서버(0bdddeb)는 최신 개정이면 늘 revise를 준다 — 가능하면 enabled, 아니면 INVALID_STATE_TRANSITION
    if (isLatest) {
      const can = ['REJECTED', 'WITHDRAWN', 'DECLINED', 'EXPIRED'].includes(r.status);
      out.push({ action: 'revise', enabled: can, reasonCode: can ? null : 'INVALID_STATE_TRANSITION' });
    }
    return out;
  };
  const rev = (n: number) => {
    const r = revisions.find((x) => x.revisionNo === n)!;
    return { ...r, isLatest: n === latestNo(), availableActions: actionsFor(r) } as QuotationRevisionDetail;
  };
  const summary = (r: QuotationRevisionDetail) => ({
    id: r.id,
    revisionNo: r.revisionNo,
    status: r.status,
    effectiveStatus: r.effectiveStatus,
    isLatest: r.revisionNo === latestNo(),
    validUntil: r.validUntil,
    expiresAt: r.expiresAt,
    subtotal: r.subtotal,
    grandTotal: r.grandTotal,
    createdAt: r.createdAt,
    createdBy: r.createdBy,
    version: r.version,
  });
  const detail = (): QuotationDetail => {
    const l = rev(latestNo());
    return {
      id: QID,
      quoteNumber: 'Q-0098',
      latestRevisionNo: l.revisionNo,
      status: l.status,
      effectiveStatus: l.effectiveStatus,
      validUntil: l.validUntil,
      expiresAt: l.expiresAt,
      currency: 'KRW',
      latestSubtotal: l.subtotal,
      latestGrandTotal: l.grandTotal,
      account: ACCOUNT,
      opportunity: { id: OPP_ID, opportunityNumber: 'OP-0412', name: '라인 증설', status: mode.oppStatus ?? 'OPEN' },
      owner: USER,
      createdBy: USER,
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-02T00:00:00Z',
      version: lineageVersion,
      contact,
      acceptedRevisionId: null,
      latestRevision: l,
      revisions: [...revisions].sort((a, b) => b.revisionNo - a.revisionNo).map(summary),
      availableActions: l.availableActions,
    } as QuotationDetail;
  };
  const item = () => {
    const d = detail() as unknown as Record<string, unknown>;
    const { contact: _c, acceptedRevisionId: _a, latestRevision: _l, revisions: _r, availableActions: _x, ...rest } = d;
    void _c; void _a; void _l; void _r; void _x;
    return rest;
  };

  /** 행 검증 + 금액 — 계산·저장이 같은 규칙(저장 쪽은 오류가 있으면 422) */
  function process(lines: Record<string, unknown>[], revNo: number | null) {
    const base = revNo ? revisions.find((r) => r.revisionNo === revNo) : undefined;
    const errors: { field: string; code: string; message: string }[] = [];
    const out = lines.map((l, i) => {
      const prod = PRODUCTS.find((p) => p.id === l.productId);
      const existing = base?.lines.find((x) => x.id === l.id);
      if ('taxRate' in l) errors.push({ field: `lines[${i}].taxRate`, code: 'TAX_RATE_READ_ONLY', message: '행 세율은 서버가 정합니다.' });
      // 선언 밖 필드(금액 lineNet·lineTax·lineTotal 등 응답 전용 값)는 서버가 거부한다 — 계약: lines[i].<필드> UNKNOWN_FIELD
      for (const k of Object.keys(l)) if (k !== 'taxRate' && !['id', 'productId', 'quantity', 'unitPrice', 'discountRate', 'description'].includes(k)) errors.push({ field: `lines[${i}].${k}`, code: 'UNKNOWN_FIELD', message: '선언되지 않은 필드입니다.' });
      if (!prod) errors.push({ field: `lines[${i}].productId`, code: 'INVALID_VALUE', message: '품목을 찾을 수 없습니다.' });
      else if (!prod.isActive && !(existing && existing.productId === prod.id)) errors.push({ field: `lines[${i}].productId`, code: 'INACTIVE_PRODUCT', message: '비활성 품목입니다.' });
      const q = Number(l.quantity);
      if (!(q > 0)) errors.push({ field: `lines[${i}].quantity`, code: 'OUT_OF_RANGE', message: '수량은 0보다 커야 합니다.' });
      const taxRate = existing && existing.productId === l.productId ? existing.taxRate : '10.00';
      const amounts = errors.some((e) => e.field.startsWith(`lines[${i}]`)) ? { lineNet: null, lineTax: null, lineTotal: null } : computeLine(String(l.quantity), String(l.unitPrice), String(l.discountRate ?? '0'), taxRate);
      return { prod, existing, taxRate, amounts, l };
    });
    if (out.length > 200) errors.push({ field: 'lines', code: 'LINE_COUNT_EXCEEDED', message: '품목 한도 초과' });
    return { out, errors };
  }

  const fetchFake = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, any>) : undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
    const path = url.pathname.replace('/api/v1', '');
    calls.push({ method, path, query: url.searchParams, headers, body });
    const etag = (v: number) => ({ ETag: `"${v}"` });

    if (path === '/products' && method === 'GET') {
      const q = url.searchParams.get('q')?.toLowerCase();
      const active = url.searchParams.getAll('isActive');
      const items = PRODUCTS.filter((p) => (!q || p.code.toLowerCase().includes(q) || p.name.includes(q)) && (!active.length || active.includes(String(p.isActive)))).map(productItem);
      return json({ items, page: 1, pageSize: 30, total: items.length });
    }
    if (path === '/contacts' && method === 'GET') {
      return json({ items: [{ id: ID(60), name: '김도윤', jobTitle: '부장', accessLevel: 'FULL' }, { id: ID(61), name: '박서연', jobTitle: '대리', accessLevel: 'FULL' }], page: 1, pageSize: 100, total: 2 });
    }
    if (path === '/lookups/assignable-members') return json({ items: [{ userId: 'u-eunsol', displayName: '지은솔', email: 'x@example.invalid', roles: [] }] });

    if (path === '/quotations/calculate' && method === 'POST') {
      if (mode.calcFail) return problem(500, 'INTERNAL_ERROR');
      const delay = mode.calcDelays?.shift() ?? 0;
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const lines = (body!.lines ?? []) as Record<string, unknown>[];
      const { out, errors } = process(lines, (body!.revisionNo as number | null) ?? null);
      const ok = errors.length === 0;
      const sub = out.reduce((a, x) => a + Number(x.amounts.lineNet ?? 0), 0);
      const tax = out.reduce((a, x) => a + Number(x.amounts.lineTax ?? 0), 0);
      return json({
        currency: 'KRW',
        roundingMode: 'HALF_UP',
        taxCalcMode: 'LINE',
        errors,
        lines: out.map((x) => ({ productId: x.prod?.id ?? null, quantity: fx(Number(x.l.quantity), 4), unitPrice: fx(Number(x.l.unitPrice), 4), discountRate: fx(Number(x.l.discountRate ?? 0), 2), taxRate: x.taxRate, ...x.amounts })),
        subtotal: ok ? rnd(sub) : null,
        taxTotal: ok ? rnd(tax) : null,
        grandTotal: ok ? rnd(sub + tax) : null,
      });
    }

    if (path === '/quotations' && method === 'GET') {
      if (mode.list === 'error') return problem(500, 'INTERNAL_ERROR');
      const d = item() as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const opp = url.searchParams.get('opportunityId');
      const st = url.searchParams.getAll('status');
      const q = url.searchParams.get('q');
      const keep = (!opp || opp === OPP_ID) && (!st.length || st.includes(d.status)) && (!q || d.quoteNumber.includes(q));
      const items = keep ? [d] : [];
      return json({ items, page: 1, pageSize: 50, total: items.length });
    }
    if (path === '/quotations' && method === 'POST') {
      // 이 가짜 서버에는 이미 계보가 있다 — 영업기회당 하나
      return problem(409, 'SECOND_QUOTATION_LINEAGE', { nextAction: 'OPEN_EXISTING', related: [{ type: 'quotation', id: QID, label: 'Q-0098' }] });
    }

    const m = /^\/quotations\/([^/]+)(?:\/(actions\/revise|revisions(?:\/(\d+)(?:\/(lines))?)?))?$/.exec(path);
    if (m) {
      if (m[1] !== QID) return problem(404, 'NOT_FOUND');
      const sub = m[2];
      if (!sub && method === 'GET') return json(detail(), 200, etag(lineageVersion));
      if (sub === 'revisions' && method === 'GET') return json({ currency: 'KRW', items: [...revisions].sort((a, b) => b.revisionNo - a.revisionNo).map(summary) });
      if (m[3]) {
        const no = Number(m[3]);
        const cur = revisions.find((r) => r.revisionNo === no);
        if (!cur) return problem(404, 'NOT_FOUND');
        if (method === 'GET') return json(rev(no), 200, etag(cur.version));
        if (headers.get('If-Match') !== `"${cur.version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: cur.version });
        if (method === 'PATCH') {
          if (mode.patchFail === '412') {
            mode.patchFail = null;
            cur.version += 1;
            return problem(412, 'VERSION_CONFLICT', { currentVersion: cur.version });
          }
          if (typeof body!.validUntil === 'string' && body!.validUntil < '2026-12-06') {
            return problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'validUntil', code: 'OUT_OF_RANGE', message: '유효일은 오늘(기업 시간대) 이후여야 합니다.' }], nextAction: 'FIX_FIELDS' });
          }
          if ('validUntil' in body!) cur.validUntil = body!.validUntil as string;
          if ('terms' in body!) cur.terms = body!.terms as string | null;
          if ('contactId' in body!) contact = body!.contactId ? { id: body!.contactId as string, name: '박서연' } : null;
          cur.version += 1;
          lineageVersion += 1;
          return json(rev(no), 200, etag(cur.version));
        }
        if (m[4] && method === 'PUT') {
          if (mode.putFail === '412') {
            mode.putFail = null;
            cur.version += 1;
            return problem(412, 'VERSION_CONFLICT', { currentVersion: cur.version });
          }
          if (mode.putFail === '409-latest') return problem(409, 'NOT_LATEST_REVISION', { nextAction: 'OPEN_LATEST', related: [{ type: 'quotation', id: QID, label: 'Q-0098' }] });
          if (mode.putFail === '409-notedit') return problem(409, 'QUOTATION_NOT_EDITABLE', { nextAction: 'REVISE' });
          const { out, errors } = process((body!.lines ?? []) as Record<string, unknown>[], no);
          if (errors.length) return problem(422, 'VALIDATION_ERROR', { errors, nextAction: 'FIX_FIELDS' });
          cur.lines = out.map((x, i) => {
            seq += 1;
            const prod = x.prod!;
            return {
              id: (x.l.id as string | undefined) ?? ID(200 + seq),
              lineNo: i + 1,
              productId: prod.id,
              productCode: x.existing && x.existing.productId === prod.id ? x.existing.productCode : prod.code,
              productName: x.existing && x.existing.productId === prod.id ? x.existing.productName : prod.name,
              description: (x.l.description as string | undefined) ?? null,
              uomCode: prod.uomCode,
              quantity: fx(Number(x.l.quantity), 4),
              unitPrice: fx(Number(x.l.unitPrice), 4),
              discountRate: fx(Number(x.l.discountRate ?? 0), 2),
              taxRate: x.taxRate,
              lineNet: x.amounts.lineNet!,
              lineTax: x.amounts.lineTax!,
              lineTotal: x.amounts.lineTotal!,
              product: { id: prod.id, type: prod.type, isActive: prod.isActive, isSellable: prod.isSellable, basePrice: prod.basePrice },
            } as QuotationLineOut;
          });
          Object.assign(cur, totalsOf(cur.lines));
          cur.version += 1;
          lineageVersion += 1;
          return json(rev(no), 200, etag(cur.version));
        }
      }
      if (sub === 'actions/revise' && method === 'POST') {
        if (headers.get('If-Match') !== `"${lineageVersion}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: lineageVersion });
        if (mode.reviseReasonRequired || !String(body!.reason ?? '').trim()) return problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'reason', code: 'REASON_REQUIRED', message: '사유를 입력해주세요.' }], nextAction: 'FIX_FIELDS' });
        const from = revisions.find((r) => r.revisionNo === body!.fromRevisionNo)!;
        const no = latestNo() + 1;
        revisions.push({ ...from, id: ID(30 + no), revisionNo: no, status: 'DRAFT', effectiveStatus: 'DRAFT', copiedFromRevisionNo: from.revisionNo, version: 1, createdAt: '2026-12-06T00:00:00Z', statusHistory: [] } as QuotationRevisionDetail);
        lineageVersion += 1;
        return json(detail(), 200, etag(lineageVersion));
      }
    }
    return problem(404, 'NOT_FOUND');
  }) as typeof fetch;

  return {
    fetch: fetchFake,
    calls,
    mode,
    revisions,
    get lineageVersion() {
      return lineageVersion;
    },
    bumpLineage: () => (lineageVersion += 1),
    detail,
  };
}
export type QuotationServer = ReturnType<typeof createQuotationServer>;

export function setupDom(wide = true) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: wide, addEventListener() {}, removeEventListener() {} });
  sessionStorage.clear();
}

export function renderQuotation(server: { fetch: typeof fetch }, path: string, opts: { user?: CurrentUser; wide?: boolean } = {}) {
  setupDom(opts.wide ?? true);
  vi.stubGlobal('fetch', server.fetch);
  const router = createMemoryRouter(buildRoutes([], [], { auth: false }), { initialEntries: [path] });
  const qc = createQueryClient();
  qc.setDefaultOptions({ queries: { retry: false, staleTime: 0 } });
  const utils = render(
    <QueryClientProvider client={qc}>
      <UserProvider initialUser={opts.user ?? REP}>
        <NowContext.Provider value={() => NOW}>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </NowContext.Provider>
      </UserProvider>
    </QueryClientProvider>,
  );
  return { router, qc, ...utils };
}

export function cleanupAll() {
  cleanup();
  vi.unstubAllGlobals();
}

export const callsOf = (s: { calls: QuotationServer['calls'] }, method: string, re: RegExp) => s.calls.filter((c) => c.method === method && re.test(c.path));
export const region = (name: string) => document.querySelector<HTMLElement>(`[data-state-region="${name}"]`);
