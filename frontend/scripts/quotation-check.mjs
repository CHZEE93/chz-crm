/* global document */
// V6-FE-a 견적 브라우저 확인 — 운영 빌드를 따로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드는 없다: `/auth/me`는 mock-auth(영업 담당자), `/api/v1/quotations`·`/products`·`/contacts`·`/opportunities`는 이 스크립트의 가짜 응답(Playwright route, 계약 64158ac 기준).
// 금액 계산은 가짜 서버가 한다(화면은 하지 않는다). 날짜는 먼 미래 고정값이라 현재 날짜에 의존하지 않는다. **실서버 대조는 하지 않는다**(Backend 최종 HEAD 뒤 별도 단위).
//
// 사용: npm run quotation-check          결과: docs/quotation-check/summary.md, 스크린샷 docs/screenshots/quotation-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 견적 목록·문서 화면(편집 가능·읽기 전용)·영업기회 상세의 견적 묶음 각각 가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       폭: 1100에서는 편집 표(입력 있음), 1024·390에서는 읽기 전용 + `품목 편집은 더 넓은 화면에서 할 수 있습니다.` 안내(편집 입력 0).
//       키보드만으로(라이트 1440): 행 추가 → 품목 선택 → 수량·단가·할인 입력(서버 계산 반영) → 저장 → (서버에서 반려된 개정) 개정 만들기 → 닫은 뒤 초점.
// 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/quotation-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];

const ID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const QID = ID(1);
const OPP = 'op-0412';
const USER = { id: 'u-eunsol', name: '지은솔' };
const ACCOUNT = { id: ID(3), name: '세림전자', accountNumber: 'A-0031' };
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const PRODUCTS = [
  { id: ID(11), code: 'P-1001', name: '모터 A', uomCode: 'EA', type: 'GOODS', basePrice: '5200000.0000', isActive: true, isSellable: true },
  { id: ID(12), code: 'P-1010', name: '감속기 B', uomCode: 'EA', type: 'GOODS', basePrice: '2400000.0000', isActive: true, isSellable: true },
  { id: ID(13), code: 'S-2001', name: '설치 서비스', uomCode: '식', type: 'SERVICE', basePrice: '2600000.0000', isActive: true, isSellable: true },
  { id: ID(14), code: 'P-9000', name: '단종 부품', uomCode: 'EA', type: 'GOODS', basePrice: '100000.0000', isActive: false, isSellable: false },
];
const rnd = (n) => String(Math.round(n));
const fx = (n, d) => Number(n).toFixed(d);
const money = (q, p, d, t) => {
  const net = Number(q) * Number(p) * (1 - Number(d || '0') / 100);
  const tax = (Math.round(net) * Number(t)) / 100;
  return { lineNet: rnd(net), lineTax: rnd(tax), lineTotal: rnd(Math.round(net) + Math.round(tax)) };
};
const line = (n, over = {}) => {
  const p = PRODUCTS[(n - 1) % 3];
  const base = { quantity: '10.0000', unitPrice: p.basePrice, discountRate: '0.00', taxRate: '10.00' };
  return {
    id: ID(40 + n),
    lineNo: n,
    productId: p.id,
    productCode: p.code,
    productName: p.name,
    description: null,
    uomCode: p.uomCode,
    ...base,
    ...money(base.quantity, base.unitPrice, base.discountRate, base.taxRate),
    product: { id: p.id, type: p.type, isActive: p.isActive, isSellable: p.isSellable, basePrice: p.basePrice },
    ...over,
  };
};

/** 가짜 서버 — 개정·행·계보 version을 가진 견적 한 건. 상태는 스크립트가 바꿀 수 있다(`state`) */
function createState() {
  const rev = (no, status, lines) => ({ no, status, lines, version: 2, validUntil: '2099-12-31', terms: '납품 후 30일' });
  return { lineageVersion: 3, contact: { id: ID(60), name: '김도윤' }, revisions: [rev(1, 'DRAFT', [line(1), line(2)])], seq: 0, oppHasQuote: true };
}

function fakeApi(state) {
  const latestNo = () => Math.max(...state.revisions.map((r) => r.no));
  const totals = (lines) => {
    const sub = lines.reduce((a, l) => a + Number(l.lineNet), 0);
    const tax = lines.reduce((a, l) => a + Number(l.lineTax), 0);
    return { subtotal: rnd(sub), taxTotal: rnd(tax), grandTotal: rnd(sub + tax) };
  };
  const actionsOf = (r) => {
    const isLatest = r.no === latestNo();
    const reason = !isLatest ? 'NOT_LATEST_REVISION' : r.status !== 'DRAFT' ? 'QUOTATION_NOT_EDITABLE' : null;
    const out = [
      { action: 'update', enabled: reason === null, reasonCode: reason },
      { action: 'save-lines', enabled: reason === null, reasonCode: reason },
    ];
    if (isLatest && ['REJECTED', 'WITHDRAWN', 'DECLINED', 'EXPIRED'].includes(r.status)) out.push({ action: 'revise', enabled: true, reasonCode: null });
    return out;
  };
  const revOut = (r) => ({
    id: ID(30 + r.no),
    quotationId: QID,
    quoteNumber: 'Q-0098',
    revisionNo: r.no,
    copiedFromRevisionNo: r.no > 1 ? r.no - 1 : null,
    status: r.status,
    effectiveStatus: r.status,
    isLatest: r.no === latestNo(),
    validUntil: r.validUntil,
    expiresAt: `${r.validUntil}T14:59:59Z`,
    terms: r.terms,
    currency: 'KRW',
    ...totals(r.lines),
    roundingMode: 'HALF_UP',
    taxCalcMode: 'LINE',
    lines: r.lines,
    statusHistory: [{ id: ID(70 + r.no), actor: USER, effectiveAt: '2099-01-01T00:00:00Z', fromStatus: null, toStatus: 'DRAFT', reason: null, recordedAt: '2099-01-01T00:00:00Z' }],
    availableActions: actionsOf(r),
    version: r.version,
    createdAt: `2099-01-0${r.no}T00:00:00Z`,
    createdBy: USER,
    updatedAt: '2099-01-02T00:00:00Z',
    updatedBy: USER,
    closeReason: null,
    decidedAt: null,
    decidedBy: null,
    decisionReason: null,
    sentAt: null,
    submittedAt: null,
    submittedBy: null,
  });
  const summary = (r) => {
    const o = revOut(r);
    return { id: o.id, revisionNo: o.revisionNo, status: o.status, effectiveStatus: o.effectiveStatus, isLatest: o.isLatest, validUntil: o.validUntil, expiresAt: o.expiresAt, subtotal: o.subtotal, grandTotal: o.grandTotal, createdAt: o.createdAt, createdBy: o.createdBy, version: o.version };
  };
  const detail = () => {
    const l = revOut(state.revisions.find((r) => r.no === latestNo()));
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
      opportunity: { id: OPP, opportunityNumber: 'OP-0412', name: '라인 증설', status: 'OPEN' },
      owner: USER,
      createdBy: USER,
      createdAt: '2099-01-01T00:00:00Z',
      updatedAt: '2099-01-02T00:00:00Z',
      version: state.lineageVersion,
      contact: state.contact,
      acceptedRevisionId: null,
      latestRevision: l,
      revisions: [...state.revisions].sort((a, b) => b.no - a.no).map(summary),
      availableActions: l.availableActions,
    };
  };
  const item = () => {
    const { contact, acceptedRevisionId, latestRevision, revisions, availableActions, ...rest } = detail();
    void contact; void acceptedRevisionId; void latestRevision; void revisions; void availableActions;
    return rest;
  };
  const process = (lines, revNo) => {
    const base = state.revisions.find((r) => r.no === revNo);
    const errors = [];
    const out = lines.map((l, i) => {
      const prod = PRODUCTS.find((p) => p.id === l.productId);
      const existing = base?.lines.find((x) => x.id === l.id);
      if (!(Number(l.quantity) > 0)) errors.push({ field: `lines[${i}].quantity`, code: 'OUT_OF_RANGE', message: '수량은 0보다 커야 합니다.' });
      const taxRate = existing && existing.productId === l.productId ? existing.taxRate : '10.00';
      const bad = errors.some((e) => e.field.startsWith(`lines[${i}]`));
      return { prod, existing, taxRate, l, amounts: bad ? { lineNet: null, lineTax: null, lineTotal: null } : money(l.quantity, l.unitPrice, l.discountRate ?? '0', taxRate) };
    });
    return { out, errors };
  };

  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace('/api/v1', '');
    const method = req.method();
    // 이 스크립트가 답하는 경로만 — 나머지(`/auth`·`/tasks`·그 밖의 목록)는 mock-auth의 기본 응답으로 넘긴다
    const mine = ['/products', '/contacts', '/lookups/assignable-members', '/pipeline-stages', '/quotations'].some((x) => p === x || p.startsWith(`${x}/`)) || p === `/opportunities/${OPP}`;
    if (!mine) return route.fallback();
    const reply = (status, body, headers = {}) =>
      route.fulfill({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', headers: { 'X-Trace-Id': TRACE, ...headers }, body: JSON.stringify(body) });
    const problem = (status, code, extra = {}) => reply(status, { type: 'x', title: 'T', status, code, detail: null, traceId: TRACE, errors: [], related: [], nextAction: null, ...extra });
    const body = req.postData() ? JSON.parse(req.postData()) : {};
    const etag = (v) => ({ ETag: `"${v}"` });

    if (p === '/products') return reply(200, { items: PRODUCTS.filter((x) => x.isActive && (!url.searchParams.get('q') || x.code.toLowerCase().includes(url.searchParams.get('q').toLowerCase()) || x.name.includes(url.searchParams.get('q')))).map((x) => ({ version: 1, id: x.id, code: x.code, name: x.name, type: x.type, uomId: ID(90), uomCode: x.uomCode, uomName: x.uomCode, basePrice: x.basePrice, defaultTaxRateId: null, defaultTaxRateCode: null, defaultTaxRate: null, isActive: x.isActive, isSellable: x.isSellable, masterSource: 'CRM' })), page: 1, pageSize: 30, total: 3 });
    if (p === '/contacts') return reply(200, { items: [{ id: ID(60), name: '김도윤', jobTitle: '부장', accessLevel: 'FULL' }, { id: ID(61), name: '박서연', jobTitle: '대리', accessLevel: 'FULL' }], page: 1, pageSize: 100, total: 2 });
    if (p === '/lookups/assignable-members') return reply(200, { items: [{ userId: 'u-eunsol', displayName: '지은솔', email: 'x@example.invalid', roles: [] }] });
    if (p === '/pipeline-stages') return reply(200, { items: [{ id: 's-prop', pipelineId: 'pl-1', stageKey: 'PROPOSAL', label: '제안', category: 'OPEN', sortOrder: 20, isActive: true }] });
    if (p === `/opportunities/${OPP}`)
      return reply(
        200,
        {
          id: OPP,
          opportunityNumber: 'OP-0412',
          name: '라인 증설',
          status: 'OPEN',
          stage: { id: 's-prop', label: '제안', category: 'OPEN', stageKey: 'PROPOSAL' },
          account: ACCOUNT,
          owner: USER,
          expectedAmount: { currency: 'KRW', amount: '85000000' },
          expectedCloseDate: '2099-12-20',
          wonAmount: null,
          lossReason: null,
          closeNote: null,
          closedAt: null,
          closedOwner: null,
          lastOpenStage: null,
          pipelineId: 'pl-1',
          primaryContact: { id: ID(60), name: '김도윤' },
          relatedCounts: { activities: null, openTasks: null, quotations: state.oppHasQuote ? 1 : 0 },
          sourceLeadId: null,
          wonQuotationRevisionId: null,
          createdAt: '2099-01-01T00:00:00Z',
          updatedAt: '2099-01-02T00:00:00Z',
          version: 3,
          availableActions: [
            { action: 'update', enabled: true, reasonCode: null },
            { action: 'change-stage', enabled: true, reasonCode: null },
            { action: 'lose', enabled: true, reasonCode: null },
            { action: 'create-quotation', enabled: !state.oppHasQuote, reasonCode: state.oppHasQuote ? 'SECOND_QUOTATION_LINEAGE' : null },
          ],
        },
        etag(3),
      );

    if (p === '/quotations/calculate') {
      const { out, errors } = process(body.lines ?? [], body.revisionNo ?? null);
      const ok = errors.length === 0;
      const sub = out.reduce((a, x) => a + Number(x.amounts.lineNet ?? 0), 0);
      const tax = out.reduce((a, x) => a + Number(x.amounts.lineTax ?? 0), 0);
      return reply(200, {
        currency: 'KRW',
        roundingMode: 'HALF_UP',
        taxCalcMode: 'LINE',
        errors,
        lines: out.map((x) => ({ productId: x.prod?.id ?? null, quantity: fx(x.l.quantity, 4), unitPrice: fx(x.l.unitPrice, 4), discountRate: fx(x.l.discountRate ?? 0, 2), taxRate: x.taxRate, ...x.amounts })),
        subtotal: ok ? rnd(sub) : null,
        taxTotal: ok ? rnd(tax) : null,
        grandTotal: ok ? rnd(sub + tax) : null,
      });
    }
    if (p === '/quotations' && method === 'GET') {
      const it = item();
      const st = url.searchParams.getAll('status');
      const opp = url.searchParams.get('opportunityId');
      const items = (!st.length || st.includes(it.status)) && (!opp || opp === OPP) ? [it] : [];
      return reply(200, { items, page: 1, pageSize: 50, total: items.length });
    }
    const m = /^\/quotations\/([^/]+)(?:\/(actions\/revise|revisions(?:\/(\d+)(?:\/(lines))?)?))?$/.exec(p);
    if (!m) return problem(404, 'NOT_FOUND');
    if (m[1] !== QID) return problem(404, 'NOT_FOUND');
    const sub = m[2];
    if (!sub && method === 'GET') return reply(200, detail(), etag(state.lineageVersion));
    if (sub === 'revisions' && method === 'GET') return reply(200, { currency: 'KRW', items: [...state.revisions].sort((a, b) => b.no - a.no).map(summary) });
    const headers = req.headers();
    if (m[3]) {
      const cur = state.revisions.find((r) => r.no === Number(m[3]));
      if (!cur) return problem(404, 'NOT_FOUND');
      if (method === 'GET') return reply(200, revOut(cur), etag(cur.version));
      if (headers['if-match'] !== `"${cur.version}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: cur.version });
      if (method === 'PATCH') {
        if ('validUntil' in body) cur.validUntil = body.validUntil;
        if ('terms' in body) cur.terms = body.terms;
        cur.version += 1;
        state.lineageVersion += 1;
        return reply(200, revOut(cur), etag(cur.version));
      }
      if (m[4] && method === 'PUT') {
        const { out, errors } = process(body.lines ?? [], cur.no);
        if (errors.length) return problem(422, 'VALIDATION_ERROR', { errors, nextAction: 'FIX_FIELDS' });
        cur.lines = out.map((x, i) => {
          state.seq += 1;
          return {
            id: x.l.id ?? ID(200 + state.seq),
            lineNo: i + 1,
            productId: x.prod.id,
            productCode: x.existing && x.existing.productId === x.prod.id ? x.existing.productCode : x.prod.code,
            productName: x.existing && x.existing.productId === x.prod.id ? x.existing.productName : x.prod.name,
            description: x.l.description ?? null,
            uomCode: x.prod.uomCode,
            quantity: fx(x.l.quantity, 4),
            unitPrice: fx(x.l.unitPrice, 4),
            discountRate: fx(x.l.discountRate ?? 0, 2),
            taxRate: x.taxRate,
            ...x.amounts,
            product: { id: x.prod.id, type: x.prod.type, isActive: x.prod.isActive, isSellable: x.prod.isSellable, basePrice: x.prod.basePrice },
          };
        });
        cur.version += 1;
        state.lineageVersion += 1;
        return reply(200, revOut(cur), etag(cur.version));
      }
    }
    if (sub === 'actions/revise' && method === 'POST') {
      if (headers['if-match'] !== `"${state.lineageVersion}"`) return problem(412, 'VERSION_CONFLICT', { currentVersion: state.lineageVersion });
      if (!String(body.reason ?? '').trim()) return problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'reason', code: 'REASON_REQUIRED', message: '사유를 입력해주세요.' }], nextAction: 'FIX_FIELDS' });
      const from = state.revisions.find((r) => r.no === body.fromRevisionNo);
      state.revisions.push({ no: latestNo() + 1, status: 'DRAFT', lines: from.lines.map((l) => ({ ...l })), version: 1, validUntil: from.validUntil, terms: from.terms });
      state.lineageVersion += 1;
      return reply(200, detail(), etag(state.lineageVersion));
    }
    return problem(404, 'NOT_FOUND');
  };
}

async function newPage(browser, theme, width, msgs, label, state) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
  await mockAuth(ctx, { role: 'SALES_REP' });
  await ctx.route('**/api/v1/**', fakeApi(state));
  await ctx.addInitScript(() => {
    try {
      sessionStorage.clear();
    } catch {
      /* 무시 */
    }
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') msgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => msgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page };
}

async function scan(page, label) {
  const rs = await page.evaluate(contrastInPage);
  const bad = rs.filter((r) => r.ratio !== null && r.ratio < r.need && !r.exception);
  for (const b of bad) fail(`대비 미달 ${label}: "${b.text}" ${b.fg} on ${b.bg} = ${b.ratio} (< ${b.need})`);
  return rs.length;
}

async function hscroll(page, label) {
  const h = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  if (h) fail(`가로 스크롤 ${label}`);
  return h;
}

async function active(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    return a ? `${a.tagName.toLowerCase()}:${(a.getAttribute('aria-label') || a.labels?.[0]?.textContent || a.textContent || '').trim().slice(0, 24)}` : 'none';
  });
}

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-quotation');
  await build({ root: FRONTEND_DIR, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4797, strictPort: false, open: false }, logLevel: 'silent' });
  const base = `http://localhost:${server.config.preview.port}`;
  const browser = await chromium.launch();
  const msgs = [];
  const steps = [];
  try {
    // ---------------------------------------------------------------- 폭 × 테마
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, theme, width, msgs, label, createState());
        // 목록
        await page.goto(`${base}/quotes`, { waitUntil: 'networkidle' });
        await page.waitForSelector('tr[data-row-id]');
        await page.mouse.move(2, 2);
        const h1 = await hscroll(page, `${label} 목록`);
        const n1 = await scan(page, `${label} 목록`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `quotation-list-${theme}-${width}.png`) });
        // 문서 화면(작성중 — 편집 가능)
        await page.goto(`${base}/quotes/${QID}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-slot="quotation-document"]');
        await page.mouse.move(2, 2);
        const edit = await page.locator('[data-slot="lines-edit"]').count();
        const inputs = await page.locator('[data-slot="quotation-document"] input').count();
        const note = await page.locator('[data-slot="narrow-note"]').isVisible().catch(() => false);
        if (width >= 1100 && (!edit || !inputs)) fail(`편집 표가 없음 ${label}`);
        if (width < 1100 && (edit || inputs)) fail(`좁은 폭에 편집 입력 ${label} (표 ${edit}, 입력 ${inputs})`);
        if (width < 1100 && !note) fail(`좁은 폭 안내 없음 ${label}`);
        const h2 = await hscroll(page, `${label} 문서(편집)`);
        const n2 = await scan(page, `${label} 문서(편집)`);
        if (width === 1440 || width === 1100 || width === 390) await page.screenshot({ path: path.join(SHOTS, `quotation-document-${theme}-${width}.png`), fullPage: true });
        // 계산 오류 표시 상태(1440·1100): 수량 0
        let n3 = 0;
        let h3 = false;
        if (width >= 1100) {
          const qty = page.getByLabel('2행 수량');
          await qty.fill('0');
          await page.waitForSelector('[data-slot="lines-edit"] [data-field-error]');
          h3 = await hscroll(page, `${label} 문서(오류)`);
          n3 = await scan(page, `${label} 문서(오류)`);
          if (width === 1440) await page.screenshot({ path: path.join(SHOTS, `quotation-document-error-${theme}-${width}.png`), fullPage: true });
        }
        // 읽기 전용(반려된 개정) + 개정 이력 탭
        const s2 = createState();
        s2.revisions[0].status = 'REJECTED';
        await ctx.unroute('**/api/v1/**');
        await ctx.route('**/api/v1/**', fakeApi(s2));
        await page.goto(`${base}/quotes/${QID}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-slot="lines-readonly"]');
        await page.mouse.move(2, 2);
        const h4 = await hscroll(page, `${label} 문서(읽기 전용)`);
        const n4 = await scan(page, `${label} 문서(읽기 전용)`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `quotation-document-readonly-${theme}-${width}.png`), fullPage: true });
        await page.goto(`${base}/quotes/${QID}?tab=history`, { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-slot="revision-history"]');
        const h5 = await hscroll(page, `${label} 개정 이력`);
        const n5 = await scan(page, `${label} 개정 이력`);
        // 영업기회 상세의 견적 묶음
        await page.goto(`${base}/opportunities/${OPP}?tab=quotation`, { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-slot="revision-table"]');
        await page.waitForSelector('[data-slot="related-quotation-link"]');
        await page.mouse.move(2, 2);
        const h6 = await hscroll(page, `${label} 영업기회 견적`);
        const n6 = await scan(page, `${label} 영업기회 견적`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `quotation-opportunity-${theme}-${width}.png`) });
        // 신규 견적 모달(견적이 없는 영업기회)
        const s3 = createState();
        s3.oppHasQuote = false;
        await ctx.unroute('**/api/v1/**');
        await ctx.route('**/api/v1/**', fakeApi(s3));
        await page.goto(`${base}/opportunities/${OPP}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-slot="record-actions"]');
        await page.getByRole('button', { name: '더보기' }).click();
        await page.getByRole('menuitem', { name: '＋ 견적 작성' }).click();
        await page.waitForSelector('[role="dialog"]:not([hidden]) [data-state-region="contact-select"][data-state="ready"]');
        await page.waitForTimeout(300);
        const h7 = await hscroll(page, `${label} 신규 견적 모달`);
        const n7 = await scan(page, `${label} 신규 견적 모달`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `quotation-create-${theme}-${width}.png`) });
        rows.push(`| ${theme} | ${width} | ${[h1, h2, h3, h4, h5, h6, h7].some(Boolean) ? '있음' : '없음'} | ${n1}/${n2}/${n3}/${n4}/${n5}/${n6}/${n7} | ${edit ? '편집' : '읽기 전용'} (입력 ${inputs}) |`);
        await ctx.close();
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440)
    {
      const state = createState();
      const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard', state);
      await page.goto(`${base}/quotes/${QID}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-slot="lines-edit"]');
      const searched = async (text, code) => {
        await page.getByRole('combobox', { name: '품목 검색' }).focus();
        await page.keyboard.type(text);
        await page.waitForSelector(`[role="option"][data-product="${code}"]`);
        await page.waitForFunction(() => !document.querySelector('[data-slot="searching"]'));
      };
      // 1) 표 위 검색으로 추가: 입력 → 후보 → Enter → 초점이 새 행 수량 칸
      await searched('S-2001', 'S-2001');
      await page.screenshot({ path: path.join(SHOTS, 'quotation-search-popover-light-1440.png') });
      await page.keyboard.press('Enter');
      const afterAdd = await active(page);
      steps.push(`검색 입력 + Enter 뒤 초점: ${afterAdd}`);
      if (!afterAdd.includes('3행 수량')) fail(`키보드: 검색으로 추가한 뒤 초점이 새 행 수량 칸이 아님(${afterAdd})`);
      const price = await page.getByLabel('3행 단가').inputValue();
      steps.push(`품목 선택 후 단가 기본값: ${price}`);
      if (price !== '2,600,000') fail(`키보드: 단가 기본값이 기준가가 아님(${price})`);
      // 2) 수량 → 단가 → 할인
      await page.keyboard.press('Control+A');
      await page.keyboard.type('3');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Control+A');
      await page.keyboard.type('2500000');
      await page.keyboard.press('Tab');
      steps.push(`수량 → 단가 → 할인 순서 뒤 초점: ${await active(page)}`);
      await page.keyboard.type('5');
      // 서버 계산 반영: 3 × 2,500,000 × 0.95 = 7,125,000
      await page.waitForFunction(() => document.querySelectorAll('[data-slot="lines-edit"] tbody tr')[2]?.querySelector('td[data-col="lineNet"]')?.textContent?.trim() === '7,125,000');
      steps.push('서버 계산 반영: 3행 공급가액 7,125,000');
      steps.push(`저장 전 표시(헤더): ${await page.locator('.c-rh-title [data-slot="unsaved-note"]').textContent()}`);
      await page.screenshot({ path: path.join(SHOTS, 'quotation-lines-edited-light-1440.png'), fullPage: true });
      // 3) 카탈로그 서랍으로 추가(키보드)
      await page.getByRole('button', { name: '카탈로그에서 추가' }).focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"] [data-product="P-1010"]');
      steps.push(`서랍 첫 초점: ${await active(page)}`);
      await page.locator('[role="dialog"] [data-product="P-1010"]').focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('[data-slot="lines-edit"] tbody tr').length === 4);
      steps.push(`서랍 푸터: ${await page.locator('[data-slot="catalog-added"]').textContent()}`);
      await page.screenshot({ path: path.join(SHOTS, 'quotation-catalog-drawer-light-1440.png') });
      await page.keyboard.press('Escape');
      await page.waitForSelector('.c-drawer', { state: 'detached' });
      const afterDrawer = await active(page);
      steps.push(`서랍을 닫은 뒤 초점: ${afterDrawer}`);
      if (!afterDrawer.includes('카탈로그에서 추가')) fail(`키보드: 서랍을 닫은 뒤 초점이 버튼으로 돌아오지 않음(${afterDrawer})`);
      // 4) 임시 저장(헤더)
      await page.getByRole('button', { name: '임시 저장' }).focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('[data-slot="unsaved-note"]', { state: 'detached' });
      steps.push(`저장 후 변경 표시 없음, 3행 id: ${await page.locator('[data-slot="lines-edit"] tbody tr').nth(2).getAttribute('data-line-id')}`);
      if (!(await page.locator('.p-toast', { hasText: '견적을 저장했습니다.' }).count())) fail('키보드: 저장 토스트 없음');
      // 5) 행 삭제 → 되돌리기(토스트 버튼)
      await page.getByRole('button', { name: '4행 삭제' }).focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('[data-slot="lines-edit"] tbody tr').length === 3);
      steps.push(`삭제 뒤 초점: ${await active(page)}`);
      await page.screenshot({ path: path.join(SHOTS, 'quotation-delete-undo-light-1440.png') });
      await page.getByRole('button', { name: '되돌리기' }).focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('[data-slot="lines-edit"] tbody tr').length === 4);
      steps.push(`되돌린 뒤 초점: ${await active(page)} · 행 수 4(원래 위치)`);
      // 서버에서 반려된 개정(전이는 이번 단위에 없다 — 스크립트가 서버 상태를 바꾼다) → 개정 작성
      state.revisions[0].status = 'REJECTED';
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForSelector('[data-slot="lines-readonly"]');
      await page.getByRole('button', { name: /개정 작성/ }).first().focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"]:not([hidden])');
      steps.push(`개정 작성 창 첫 초점: ${await active(page)}`);
      await page.keyboard.type('단가 재협의');
      await page.getByRole('dialog').getByRole('button', { name: '개정 작성', exact: true }).focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"]:not([hidden])', { state: 'detached' });
      await page.waitForSelector('button:has-text("개정 2")');
      const back = await active(page);
      steps.push(`개정 작성 뒤 상태 칩: ${await page.locator('.c-rh-title [data-chip="status"]').textContent()}, 초점: ${back}`);
      if (back === 'body:' || back === 'none') fail(`키보드: 개정 작성을 닫은 뒤 초점을 잃음(${back})`);
      await page.waitForSelector('[data-slot="lines-edit"]');
      steps.push('새 개정(작성중)은 다시 편집 표');
      await page.screenshot({ path: path.join(SHOTS, 'quotation-revised-light-1440.png'), fullPage: true });
      await ctx.close();
    }

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# 견적 브라우저 확인 (V6-FE-a)', '', `실행 ${new Date().toISOString()}`, '', '실서버 대조는 하지 않았다(가짜 응답, 계약 64158ac 기준).', '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(목록/문서편집/문서오류/읽기전용/이력/영업기회/신규 견적 모달) | 문서 화면 품목 표 |', '|---|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    for (const m of msgs) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[quotation-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[quotation-check] 통과 — ${rows.length}개 조합 + 키보드 흐름, 결과 docs/quotation-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
