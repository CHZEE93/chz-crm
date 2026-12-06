/* global document -- page.evaluate 안의 브라우저 코드가 쓴다 */
// V6-FE-a 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 견적 흐름을 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 사용자, CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5199"]')
//   CRM_DEV_API=http://127.0.0.1:18671 CRM_LIVE_REP_EMAIL=… CRM_LIVE_USER_PASSWORD=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… npm run live-quotation-flow
//
// 흐름: 영업 담당자 로그인(UI) → 영업기회 상세 `＋ 견적 작성` → 품목 검색으로 2행 추가(수량·단가·할인 입력, 서버 계산값이 화면과 같다) → 카탈로그 서랍으로 1행 추가
//       → 잘못된 수량(0)으로 칸 오류·합계 `—` → 고쳐서 `임시 저장` → 행 삭제·되돌리기 → 조건 수정 → 같은 영업기회에서 두 번째 견적 시도(막힘 + 기존 견적 열기).
// 결과: docs/quotation-check/live-flow.md, 스크린샷 docs/screenshots/quotation-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(FRONTEND_DIR, 'docs/quotation-check');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const REP = process.env.CRM_LIVE_REP_EMAIL;
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
const ADMIN = process.env.CRM_LIVE_ADMIN_EMAIL;
const ADMIN_PASS = process.env.CRM_LIVE_ADMIN_PASSWORD;
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5199);
if (!REP || !PASS || !ADMIN || !ADMIN_PASS) throw new Error('CRM_LIVE_REP_EMAIL·CRM_LIVE_USER_PASSWORD·CRM_LIVE_ADMIN_EMAIL·CRM_LIVE_ADMIN_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));

const tag = Date.now().toString(36);

async function login(page, base, email, password) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** 같은 출처 fetch(세션 쿠키·CSRF) — 시드·대조용. 행위는 현재 버전을 읽어 If-Match로 보낸다 */
const call = (page, method, p, body, ifMatchFrom) =>
  page.evaluate(
    async ([method, p, body, ifMatchFrom]) => {
      const me = await (await fetch('/api/v1/auth/me')).json();
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken };
      if (method === 'POST' && !p.endsWith('/calculate')) headers['Idempotency-Key'] = crypto.randomUUID();
      if (ifMatchFrom) headers['If-Match'] = (await fetch(`/api/v1${ifMatchFrom}`)).headers.get('ETag');
      const res = await fetch(`/api/v1${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    [method, p, body, ifMatchFrom],
  );

async function shot(page, name, opts = {}) {
  await page.screenshot({ path: path.join(SHOTS, `quotation-live-${name}.png`), ...opts });
}
async function waitToast(page, text) {
  await page.waitForFunction((t) => (document.querySelector('[data-state-region="toast"]')?.textContent ?? '').includes(t), text, { timeout: 10000 });
}
/** 계산이 끝나 표시가 서버 값이 될 때까지(`계산 중…`·흐림이 없다) */
async function calcSettled(page) {
  await page.waitForFunction(() => !document.querySelector('[data-slot="calc-status"]') && !document.querySelector('.p-dl.c-stale'), null, { timeout: 15000 });
}
async function searchAdd(page, text, code) {
  await page.getByRole('combobox', { name: '품목 검색' }).focus();
  await page.keyboard.type(text);
  await page.waitForSelector(`[role="option"][data-product="${code}"]`);
  await page.waitForFunction(() => !document.querySelector('[data-slot="searching"]'));
  await page.screenshot({ path: path.join(SHOTS, 'quotation-live-2-search-popover.png') }).catch(() => {});
  await page.keyboard.press('Enter');
}
const rowCount = (page) => page.locator('[data-slot="lines-edit"] tbody tr[data-line-key]').count();
const cellText = async (page, rowIdx, col) => (await page.locator('[data-slot="lines-edit"] tbody tr[data-line-key]').nth(rowIdx).locator(`td[data-col="${col}"]`).textContent())?.trim();
const totalText = async (page, id) => (await page.locator(`[data-total="${id}"] .amt`).textContent())?.replace(/\s|원/g, '');

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  try {
    // ---------------------------------------------------------------- 시드(운영 관리자: 상품, 영업 담당자: 고객·담당자·영업기회)
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    await login(adminPage, base, ADMIN, ADMIN_PASS);
    const uom = (await call(adminPage, 'GET', '/lookups/units-of-measure')).body.items[0].id;
    const mk = async (suffix, type, price, name) => {
      const r = await call(adminPage, 'POST', '/products', { code: `LF${tag}${suffix}`, name, type, uomId: uom, basePrice: price, isSellable: true });
      if (r.status !== 201) throw new Error(`상품 ${suffix} 만들기 실패 ${r.status}`);
      return r.body;
    };
    const G = await mk('G', 'GOODS', '1000', `흐름 모터 ${tag}`);
    const S = await mk('S', 'SERVICE', '2000', `흐름 설치 ${tag}`);
    await mk('P', 'GOODS', '500', `흐름 부품 ${tag}`);
    await adminCtx.close();

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
    });
    page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));
    await login(page, base, REP, PASS);
    consoleMsgs.length = 0; // 로그인 화면의 로그아웃 상태 /auth/me 401은 정상 — 로그인 뒤부터 센다
    check(true, '영업 담당자 로그인(UI)');
    const acc = (await call(page, 'POST', '/accounts', { name: `견적흐름 고객 ${tag}` })).body;
    const contact = (await call(page, 'POST', '/contacts', { accountId: acc.id, name: `견적담당 ${tag}` })).body;
    const opp = (await call(page, 'POST', '/opportunities', { name: `견적흐름 기회 ${tag}`, accountId: acc.id, primaryContactId: contact.id })).body;

    // ---------------------------------------------------------------- 1. 영업기회 상세 → 신규 견적
    await page.goto(`${base}/opportunities/${opp.id}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-slot="record-actions"]');
    await page.getByRole('button', { name: '더보기' }).click();
    const createItem = page.getByRole('menuitem', { name: '＋ 견적 작성' });
    check(await createItem.isEnabled(), '영업기회 `⋯`에 `＋ 견적 작성`이 활성(서버 create-quotation enabled)');
    await createItem.click();
    await page.waitForSelector('[role="dialog"] [data-state-region="contact-select"][data-state="ready"]');
    const contactVal = await page.getByRole('dialog').getByLabel('고객 담당자').inputValue();
    check(contactVal === contact.id, '모달의 고객 담당자 기본값 = 영업기회의 고객 담당자');
    await page.getByRole('dialog').getByLabel(/유효 기한/).fill('2099-12-31');
    await shot(page, '1-create-modal');
    await page.getByRole('dialog').getByRole('button', { name: '작성', exact: true }).click();
    await page.waitForURL(/\/quotes\/[0-9a-f-]+$/);
    const qid = new URL(page.url()).pathname.split('/').pop();
    await page.waitForSelector('[data-slot="lines-edit"]');
    ok(`견적 문서 화면으로 이동(${qid})`);
    check((await page.locator('.c-rh-title [data-chip="status"]').textContent()) === '작성중', '상태 칩 작성중, 개정 1');
    check((await page.locator('[data-slot="lines-empty"]').textContent()) === '품목을 1개 이상 추가해주세요.', '품목 0건 placeholder');

    // ---------------------------------------------------------------- 2. 검색으로 2행 추가 + 수량·단가·할인
    await searchAdd(page, `LF${tag}G`, `LF${tag}G`);
    check((await rowCount(page)) === 1, '검색 Enter로 1행 추가');
    check((await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === '1행 수량', '초점이 새 행 수량 칸');
    check((await page.getByLabel('1행 단가').inputValue()) === '1,000', '단가 기본값 = 카탈로그 기준가(뒤 0 정리)');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('3');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Control+A');
    await page.keyboard.type('1200'); // 기준가와 다른 단가 → 단가 수정됨
    await page.keyboard.press('Tab');
    await page.keyboard.type('10');
    await searchAdd(page, `LF${tag}S`, `LF${tag}S`);
    check((await rowCount(page)) === 2, '검색 Enter로 2행 추가');
    await calcSettled(page);
    const calc = (await call(page, 'POST', '/quotations/calculate', { lines: [{ productId: G.id, quantity: '3', unitPrice: '1200', discountRate: '10' }, { productId: S.id, quantity: '1', unitPrice: '2000' }] })).body;
    check(calc.errors.length === 0, `서버 calculate 응답에 오류 없음(공급가액 ${calc.subtotal}, 세액 ${calc.taxTotal}, 합계 ${calc.grandTotal})`);
    const fmt = (v) => Number(v).toLocaleString('en-US');
    check((await totalText(page, 'subtotal')) === fmt(calc.subtotal) && (await totalText(page, 'taxTotal')) === fmt(calc.taxTotal) && (await totalText(page, 'grandTotal')) === fmt(calc.grandTotal), '화면 합계 = 서버 계산 값');
    check((await cellText(page, 0, 'lineNet')) === fmt(calc.lines[0].lineNet) && (await cellText(page, 1, 'lineTax')) === fmt(calc.lines[1].lineTax), '화면 행 공급가액·세액 = 서버 계산 값');
    check((await cellText(page, 0, 'taxRate')) === '10', '세율은 서버가 채운 값(읽기 전용)');
    check((await page.locator('[data-slot="price-changed"]').count()) === 1, '기준가와 다른 단가에 `단가 수정됨`');

    // ---------------------------------------------------------------- 3. 서랍으로 1행 추가
    await page.getByRole('button', { name: '카탈로그에서 추가' }).click();
    await page.waitForSelector(`.c-drawer [data-product="LF${tag}P"]`);
    await shot(page, '3-catalog-drawer');
    await page.locator(`.c-drawer [data-product="LF${tag}P"]`).click();
    check((await page.locator('[data-slot="catalog-added"]').textContent()) === '추가한 품목 1개', '서랍 푸터 `추가한 품목 1개`');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.c-drawer', { state: 'detached' });
    check((await rowCount(page)) === 3, '서랍으로 3행 추가');

    // ---------------------------------------------------------------- 4. 잘못된 수량 → 칸 오류·합계 — → 고쳐서 임시 저장
    await page.getByLabel('2행 수량').fill('0');
    await page.waitForSelector('[data-slot="lines-edit"] [data-field-error]');
    await calcSettled(page);
    check((await page.locator('[data-slot="lines-edit"] [data-field-error]').first().textContent())?.length > 0, '칸 아래 서버 오류 문구(수량)');
    check((await totalText(page, 'subtotal')) === '—', '잘못된 행이 있으면 합계 `—`');
    check(((await page.locator('[data-slot="totals-reason"]').textContent()) ?? '').includes('잘못된 행'), '합계 박스 아래 사유');
    await shot(page, '4-invalid-quantity', { fullPage: true });
    await page.getByLabel('2행 수량').fill('1');
    await calcSettled(page);
    check((await page.locator('[data-slot="lines-edit"] [data-field-error]').count()) === 0, '고치면 오류가 걷힌다');
    check(((await page.locator('.c-rh-title [data-slot="unsaved-note"]').textContent()) ?? '').startsWith('저장되지 않은 변경'), '헤더에 `저장되지 않은 변경 n건`');
    await page.getByRole('button', { name: '임시 저장' }).click();
    await waitToast(page, '견적을 저장했습니다.');
    const saved = await call(page, 'GET', `/quotations/${qid}/revisions/1`);
    check(saved.body.lines.length === 3, `PUT 전체 교체 저장(행 ${saved.body.lines.length}건, 개정 version ${saved.body.version})`);
    check(saved.body.lines.every((l) => l.id) && (await rowCount(page)) === 3, '저장 뒤 모든 행이 서버 id를 가진다');
    const savedNet = await cellText(page, 0, 'lineNet');
    check(savedNet === fmt(saved.body.lines[0].lineNet), '저장 뒤 행 금액 = 저장된 값');
    await shot(page, '5-saved-document', { fullPage: true });

    // ---------------------------------------------------------------- 5. 행 삭제·되돌리기
    await page.getByRole('button', { name: '3행 삭제' }).click();
    await waitToast(page, '품목을 삭제했습니다.');
    check((await rowCount(page)) === 2, '✕로 행 삭제');
    await shot(page, '6-delete-toast');
    await page.locator('[data-state-region="toast"]').getByRole('button', { name: '되돌리기' }).click();
    check((await rowCount(page)) === 3, '되돌리기로 원래 위치에 복원');
    check(((await page.locator('[data-slot="lines-edit"] tbody tr').nth(2).locator('.code').textContent()) ?? '') === `LF${tag}P`, '복원된 행이 원래 자리(3행)');
    check((await page.locator('[data-slot="unsaved-note"]').count()) === 0, '지우고 되돌렸으니 저장되지 않은 변경 없음');

    // ---------------------------------------------------------------- 6. 조건 수정
    await page.getByRole('button', { name: '수정', exact: true }).click();
    await page.waitForSelector('.p-modal[role="dialog"]');
    await page.getByRole('dialog').getByLabel('조건 문구').fill('납품 후 30일 현금');
    await page.getByRole('dialog').getByRole('button', { name: '저장', exact: true }).click();
    await waitToast(page, '견적 조건을 저장했습니다.');
    await page.waitForFunction(() => document.body.textContent.includes('납품 후 30일 현금'));
    const rev = await call(page, 'GET', `/quotations/${qid}/revisions/1`);
    check(rev.body.terms === '납품 후 30일 현금', 'PATCH 반영(조건 문구)');
    await shot(page, '7-conditions-edited', { fullPage: true });

    // ---------------------------------------------------------------- 7. 같은 영업기회에서 두 번째 견적 시도
    await page.goto(`${base}/opportunities/${opp.id}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-slot="record-actions"]');
    await page.getByRole('button', { name: '더보기' }).click();
    const blocked = page.getByRole('menuitem', { name: /견적 작성/ });
    check(await blocked.isDisabled(), '`＋ 견적 작성`은 비활성(SECOND_QUOTATION_LINEAGE)');
    check(((await blocked.textContent()) ?? '').includes('이미 견적이 있습니다'), '비활성 사유 문구');
    await page.keyboard.press('Escape');
    await page.getByRole('tab', { name: /견적/ }).click();
    await page.waitForSelector('[data-slot="revision-table"]');
    await shot(page, '8-second-attempt-blocked');
    await page.getByRole('link', { name: '기존 견적 열기' }).click();
    await page.waitForURL(new RegExp(`/quotes/${qid}$`));
    ok('`기존 견적 열기` → 기존 견적');
    // 견적 목록(영업기회 조건으로 들어온 경우): 행·상태 칩·금액이 실제 응답 값
    await page.goto(`${base}/quotes?opportunity=${opp.id}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('tr[data-row-id]');
    const rowText = (await page.locator('tr[data-row-id]').first().textContent()) ?? '';
    const finalDetail = (await call(page, 'GET', `/quotations/${qid}`)).body;
    check(rowText.includes(finalDetail.quoteNumber) && rowText.includes('작성중') && rowText.includes(fmt(finalDetail.latestGrandTotal)), `견적 목록 행: 번호 ${finalDetail.quoteNumber} · 작성중 · 합계 ${fmt(finalDetail.latestGrandTotal)}`);
    check((await page.locator('tr[data-row-id]').count()) === 1, '영업기회 조건(URL ?opportunity=)으로 한 건');
    await shot(page, '8b-quotation-list');
    await page.goto(`${base}/quotes/${qid}`, { waitUntil: 'networkidle' });
    const dup = await call(page, 'POST', '/quotations', { opportunityId: opp.id, validUntil: '2099-12-31' });
    check(dup.status === 409 && dup.body.code === 'SECOND_QUOTATION_LINEAGE' && dup.body.nextAction === 'OPEN_EXISTING', '서버도 두 번째 계보를 409 SECOND_QUOTATION_LINEAGE + OPEN_EXISTING으로 거부');
    await page.waitForSelector('[data-slot="lines-edit"]');
    await shot(page, '9-final-document-1440', { fullPage: true });

    const consoleBad = consoleMsgs.filter((m) => !m.includes('409'));
    check(consoleBad.length === 0, `콘솔 오류·경고 ${consoleBad.length}건${consoleBad.length ? ': ' + consoleBad.join(' | ') : ''}`);
    await ctx.close();
  } finally {
    await browser.close();
    await server.close();
  }
  const failed = steps.filter((s) => !s.ok);
  writeFileSync(
    path.join(OUT, 'live-flow.md'),
    ['# 견적 실서버 브라우저 대조 (V6-FE-a)', '', `실행 ${new Date().toISOString()} · 백엔드 ${API}`, '', ...steps.map((s) => `- ${s.ok ? '✓' : '✗'} ${s.text}`), '', `## 실패: ${failed.length}건`, ''].join('\n'),
  );
  if (failed.length) {
    console.error(`[live-quotation-flow] 실패 ${failed.length}건\n` + failed.map((f) => ' - ' + f.text).join('\n'));
    process.exit(1);
  }
  console.log(`[live-quotation-flow] 통과 — ${steps.length}단계, 결과 docs/quotation-check/live-flow.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
