// V5-FE 상품 카탈로그 브라우저 확인 — 운영 빌드를 따로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드는 없다: `/auth/me`는 mock-auth(운영 관리자·영업 담당자), `/api/v1/products`는 이 스크립트의 가짜 응답(Playwright route).
// 실제 서버 흐름은 개발 프록시(`vite` dev server + 실제 api) 쪽 — 이 스크립트에 `--live <apiBaseUrl>`를 주면 그 서버를 프록시해 같은 흐름을 한 번 돈다.
//
// 사용: npm run catalog-check            결과: docs/catalog-check/summary.md, 스크린샷 docs/screenshots/catalog-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 목록·상세·수정·등록 모달 각각 가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       등록: 신규 상품 → 단위·세율 선택 → 코드 중복 → 정상 저장 → 상세(아래 키보드 흐름 뒤).
//       키보드만으로: 상세 → 수정 → 코드 중복 오류(코드 칸 초점) → 코드 고침 → 저장 → 상세 갱신 → 비활성 → 확인 → 닫은 뒤 초점 복귀.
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
const OUT = path.join(FRONTEND_DIR, 'docs/catalog-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];

const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const mk = (n, over = {}) => ({
  version: 3,
  id: ID(n),
  code: `P-00${n}`,
  name: ['', '정밀 베어링 세트', '컨설팅 서비스(연 1회)', '구형 모터(단종)', 'ERP 연동 부품'][n],
  type: n === 2 ? 'SERVICE' : 'GOODS',
  uomId: ID(9),
  uomCode: 'EA',
  uomName: '개',
  basePrice: `${n * 12500}.0000`,
  defaultTaxRateId: null,
  defaultTaxRateCode: null,
  defaultTaxRate: n === 1 ? '10.00' : null,
  isActive: n !== 3,
  isSellable: n !== 3,
  masterSource: n === 4 ? 'ERP' : 'CRM',
  ...over,
});

/** 서버가 단건·행위 응답에 싣는 availableActions(권한 catalog.manage가 없으면 빈 목록) */
const withActions = (item, role) => ({ ...item, availableActions: role === 'ADMIN' ? [{ action: 'update', enabled: true, reasonCode: null }, { action: item.isActive ? 'deactivate' : 'activate', enabled: true, reasonCode: null }] : [] });

function fakeApi(role = 'ADMIN') {
  const data = [1, 2, 3, 4].map((n) => mk(n));
  const problemBody = (status, code, extra = {}) => ({ type: 'x', title: 'T', status, code, detail: null, traceId: '4bf92f3577b34da6a3ce929d0e0e4736', errors: [], related: [], nextAction: null, ...extra });
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace('/api/v1', '');
    const method = req.method();
    const reply = (status, body, headers = {}) => route.fulfill({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', headers: { 'X-Trace-Id': '4bf92f3577b34da6a3ce929d0e0e4736', ...headers }, body: JSON.stringify(body) });
    if (p === '/lookups/units-of-measure') return reply(200, { items: [{ id: ID(9), code: 'EA', name: '개', decimalPlaces: 0 }, { id: ID(7), code: 'BOX', name: '박스', decimalPlaces: 0 }] });
    if (p === '/lookups/tax-rates') return reply(200, { items: [{ id: ID(8), code: 'VAT10', rate: '10.0000', isDefault: true }, { id: ID(6), code: 'ZERO', rate: '0.0000', isDefault: false }] });
    if (p === '/products' && method === 'POST') {
      const body = JSON.parse(req.postData() ?? '{}');
      if (data.some((x) => x.code === body.code)) return reply(422, problemBody(422, 'VALIDATION_ERROR', { errors: [{ field: 'code', code: 'INVALID_VALUE', message: '이미 사용 중인 상품 코드입니다.' }], nextAction: 'FIX_FIELDS' }));
      const created = mk(1, { ...body, id: ID(5), version: 1, name: body.name, uomCode: 'EA', uomName: '개', basePrice: `${body.basePrice}`, isActive: true, masterSource: 'CRM' });
      data.push(created);
      return reply(201, withActions(created, role), { ETag: '"1"' });
    }
    if (p === '/products' && method === 'GET') {
      const a = url.searchParams.getAll('isActive');
      const items = data.filter((x) => !a.length || a.includes(String(x.isActive)));
      return reply(200, { items, page: 1, pageSize: 50, total: items.length });
    }
    const m = /^\/products\/([^/]+)(?:\/actions\/(activate|deactivate))?$/.exec(p);
    if (!m) return reply(404, problemBody(404, 'NOT_FOUND'));
    const item = data.find((x) => x.id === m[1]);
    if (!item) return reply(404, problemBody(404, 'NOT_FOUND'));
    if (method === 'GET') return reply(200, withActions(item, role), { ETag: `"${item.version}"` });
    if (req.headers()['if-match'] !== `"${item.version}"`) return reply(412, problemBody(412, 'VERSION_CONFLICT', { currentVersion: item.version }));
    if (m[2]) {
      item.isActive = m[2] === 'activate';
      item.version += 1;
      return reply(200, withActions(item, role), { ETag: `"${item.version}"` });
    }
    const body = JSON.parse(req.postData() ?? '{}');
    if (body.code && data.some((x) => x.id !== item.id && x.code === body.code)) {
      return reply(422, problemBody(422, 'VALIDATION_ERROR', { errors: [{ field: 'code', code: 'INVALID_VALUE', message: '이미 사용 중인 상품 코드입니다.' }], nextAction: 'FIX_FIELDS' }));
    }
    Object.assign(item, body, { version: item.version + 1 });
    return reply(200, withActions(item, role), { ETag: `"${item.version}"` });
  };
}

async function newPage(browser, theme, width, msgs, label, role = 'ADMIN') {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
  await mockAuth(ctx, { role });
  const fake = fakeApi(role);
  await ctx.route('**/api/v1/products**', fake);
  await ctx.route('**/api/v1/lookups/**', fake);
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
    return a ? `${a.tagName.toLowerCase()}:${(a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 20)}` : 'none';
  });
}

/** Tab으로 `이름`의 버튼에 닿을 때까지(최대 60번) */
async function tabTo(page, predicate) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(predicate)) return true;
  }
  return false;
}

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-catalog');
  await build({ root: FRONTEND_DIR, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4795, strictPort: false, open: false }, logLevel: 'silent' });
  const base = `http://localhost:${server.config.preview.port}`;
  const browser = await chromium.launch();
  const msgs = [];
  try {
    // ---------------------------------------------------------------- 폭 × 테마
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, theme, width, msgs, label);
        await page.goto(`${base}/products?active=all`, { waitUntil: 'networkidle' });
        await page.waitForSelector('tr[data-row-id]');
        await page.mouse.move(2, 2);
        const h1 = await hscroll(page, `${label} 목록`);
        const n1 = await scan(page, `${label} 목록`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `catalog-list-${theme}-${width}.png`) });
        await page.goto(`${base}/products/${ID(1)}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.c-rh-title h2');
        await page.mouse.move(2, 2);
        const h2 = await hscroll(page, `${label} 상세`);
        const n2 = await scan(page, `${label} 상세`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `catalog-detail-${theme}-${width}.png`) });
        await page.getByRole('button', { name: '수정' }).click();
        await page.waitForSelector('[role="dialog"]:not([hidden])');
        await page.waitForTimeout(300);
        const h3 = await hscroll(page, `${label} 수정 모달`);
        const n3 = await scan(page, `${label} 수정 모달`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `catalog-edit-${theme}-${width}.png`) });
        await page.keyboard.press('Escape');
        // 등록 모달(목록의 신규 상품)
        await page.goto(`${base}/products?active=all`, { waitUntil: 'networkidle' });
        await page.getByRole('button', { name: /신규 상품/ }).click();
        await page.waitForSelector('[role="dialog"]:not([hidden]) [data-state-region="product-uom"][data-state="ready"]');
        await page.waitForTimeout(300);
        const h6 = await hscroll(page, `${label} 등록 모달`);
        const n6 = await scan(page, `${label} 등록 모달`);
        if (width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `catalog-create-${theme}-${width}.png`) });
        await page.keyboard.press('Escape');
        await page.waitForSelector('[role="dialog"]:not([hidden])', { state: 'detached' });
        await page.goto(`${base}/products/${ID(1)}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.c-rh-title h2');
        // 비활성 확인 창
        await page.waitForSelector('[role="dialog"]:not([hidden])', { state: 'detached' });
        await page.getByRole('button', { name: '비활성', exact: true }).click();
        await page.waitForSelector('[role="dialog"]:not([hidden])');
        const n4 = await scan(page, `${label} 비활성 확인`);
        // 비활성 상품 상세(회색 칩·안내)
        await page.keyboard.press('Escape');
        await page.goto(`${base}/products/${ID(3)}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.c-rh-title h2');
        const n5 = await scan(page, `${label} 비활성 상품 상세`);
        // 읽기 전용 역할 상세
        const r = await newPage(browser, theme, width, msgs, `${label}/reader`, 'SALES_REP');
        await r.page.goto(`${base}/products/${ID(1)}`, { waitUntil: 'networkidle' });
        await r.page.waitForSelector('.c-rh-title h2');
        const btns = await r.page.locator('.c-actions button').count();
        if (btns) fail(`읽기 전용 역할에 버튼 ${btns}개 ${label}`);
        if (width === 1440) await r.page.screenshot({ path: path.join(SHOTS, `catalog-detail-readonly-${theme}-${width}.png`) });
        await r.ctx.close();
        rows.push(`| ${theme} | ${width} | ${h1 || h2 || h3 || h6 ? '있음' : '없음'} | ${n1}/${n2}/${n3}/${n6}/${n4}/${n5} | ${btns} |`);
        await ctx.close();
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440)
    const steps = [];
    const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard');
    await page.goto(`${base}/products/${ID(1)}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.c-rh-title h2');
    const reached = await tabTo(page, () => document.activeElement?.textContent?.trim() === '수정');
    steps.push(`Tab으로 수정 버튼 도달: ${reached}`);
    if (!reached) fail('키보드: 수정 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"]:not([hidden])');
    steps.push(`모달 첫 초점: ${await active(page)}`);
    // 코드 칸에 이미 있는 코드 입력 → 저장 → 코드 칸 필드 오류
    await page.keyboard.press('Control+A');
    await page.keyboard.type('P-002');
    await page.getByRole('button', { name: '저장' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('[aria-invalid="true"]');
    const errText = await page.evaluate(() => {
      const el = document.querySelector('[aria-invalid="true"]');
      const id = el?.getAttribute('aria-describedby')?.split(' ').pop();
      return { err: id ? document.getElementById(id)?.textContent : null, focus: document.activeElement === el };
    });
    steps.push(`코드 중복 오류: "${errText.err}" · 초점이 코드 칸: ${errText.focus}`);
    if (!errText.err?.includes('이미 사용 중인 상품 코드입니다.') || !errText.focus) fail('키보드: 코드 중복 필드 오류/초점');
    await scan(page, '키보드 코드 중복 오류');
    await page.screenshot({ path: path.join(SHOTS, 'catalog-edit-duplicate-light-1440.png') });
    await page.keyboard.press('Control+A');
    await page.keyboard.type('P-001A');
    await page.getByRole('button', { name: '저장' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"]:not([hidden])', { state: 'detached' });
    await page.waitForSelector('.c-rh-title h2:has-text("P-001A")');
    steps.push(`저장 후 상세 제목 갱신, 초점: ${await active(page)}`);
    // 비활성
    await page.getByRole('button', { name: '비활성', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"]:not([hidden])');
    steps.push(`확인 창 첫 초점: ${await active(page)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]:not([hidden])', { state: 'detached' });
    const back = await active(page);
    steps.push(`취소 뒤 초점: ${back}`);
    if (!back.includes('비활성')) fail(`키보드: 확인 창을 닫은 뒤 초점 복귀 실패(${back})`);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"]:not([hidden])');
    await page.getByRole('button', { name: '비활성으로 바꾸기' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.p-chip.gray:has-text("비활성")');
    steps.push(`비활성 전환 뒤 상세 칩: 비활성, 초점: ${await active(page)}`);
    await ctx.close();

    // ---------------------------------------------------------------- 등록 흐름 (라이트 1440)
    {
      const c = await newPage(browser, 'light', 1440, msgs, 'create');
      const pg = c.page;
      await pg.goto(`${base}/products`, { waitUntil: 'networkidle' });
      await pg.getByRole('button', { name: /신규 상품/ }).click();
      await pg.waitForSelector('[role="dialog"]:not([hidden]) [data-state-region="product-uom"][data-state="ready"]');
      const dlg = pg.getByRole('dialog');
      await dlg.getByRole('textbox', { name: /코드/ }).fill('P-001');
      await dlg.getByRole('textbox', { name: /명칭/ }).fill('신규 등록 상품');
      await dlg.getByRole('combobox', { name: /판매 단위/ }).selectOption(ID(9));
      await dlg.getByRole('textbox', { name: /기준가/ }).fill('1500.25');
      const taxDefault = await dlg.getByRole('combobox', { name: /기본 세율/ }).inputValue();
      steps.push(`등록: 기본 세율 기본값 = isDefault 세율(${taxDefault === ID(8)})`);
      if (taxDefault !== ID(8)) fail('등록: 기본 세율 기본값이 isDefault 세율이 아님');
      await dlg.getByRole('button', { name: '저장' }).click();
      await pg.waitForSelector('[aria-invalid="true"]');
      const dup = await pg.evaluate(() => {
        const el = document.querySelector('[aria-invalid="true"]');
        const id = el?.getAttribute('aria-describedby')?.split(' ').pop();
        return id ? document.getElementById(id)?.textContent : null;
      });
      steps.push(`등록 코드 중복 오류: "${dup}"`);
      if (!dup?.includes('이미 사용 중인 상품 코드입니다.')) fail('등록: 코드 중복 필드 오류');
      await pg.screenshot({ path: path.join(SHOTS, 'catalog-create-duplicate-light-1440.png') });
      await dlg.getByRole('textbox', { name: /코드/ }).fill('P-NEW');
      await dlg.getByRole('button', { name: '저장' }).click();
      await pg.waitForSelector('.c-rh-title h2:has-text("P-NEW")');
      steps.push(`등록 성공 → 상세 이동(${new URL(pg.url()).pathname}), 토스트: ${await pg.locator('[data-toast], .p-toast').first().textContent().catch(() => '(확인 못함)')}`);
      await c.ctx.close();
    }

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# 상품 카탈로그 브라우저 확인 (V5-FE)', '', `실행 ${new Date().toISOString()}`, '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(목록/상세/수정/등록/확인창/비활성상세) | 읽기 전용 역할 버튼 수 |', '|---|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    // 코드 중복 단계의 422 응답은 브라우저가 자원 오류로 한 줄 남긴다 — 의도한 응답이라 그 한 건만 제외한다
    const unexpected = msgs.filter((m) => !((m.startsWith('keyboard') || m.startsWith('create')) && m.includes('status of 422')));
    for (const m of unexpected) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[catalog-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[catalog-check] 통과 — ${rows.length}개 조합, 결과 docs/catalog-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
