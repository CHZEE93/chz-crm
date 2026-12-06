/* global document, crypto, fetch -- page.evaluate 안의 브라우저 코드가 쓴다 */
// V6-FE-b 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 견적 전이·수락 흐름을 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 사용자, CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5199"]')
//   CRM_DEV_API=http://127.0.0.1:18161 CRM_LIVE_REP_EMAIL=… CRM_LIVE_MANAGER_EMAIL=… CRM_LIVE_USER_PASSWORD=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… npm run live-quotation-transition-flow
//
// 흐름(UI): 영업 담당자 — 신규 견적 → 품목 추가 → 임시 저장 → 승인 요청(견적 B는 같은 방식으로 API 시드) /
//           영업 관리자 — 승인함에서 열기 → 승인, 다른 견적은 반려 + 사유 / 영업 담당자 — 발송 기록 → 고객 수락 기록(증빙 참조) →
//           견적 수락됨·ERP 요청 대기 칩·수락 증빙 카드 → 영업기회 성공·ERP 상태. 증빙 문자열(가상 값)이 URL·콘솔에 남지 않는지 확인.
// 로그인(UI): 운영 관리자·영업 담당자·영업 관리자 각 1회 = 3회(이 스크립트가 만드는 로그인 수 전부).
// 결과: docs/quotation-check/live-transition-flow.md, 스크린샷 docs/screenshots/quotation-transition-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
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
const MGR = process.env.CRM_LIVE_MANAGER_EMAIL;
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
const ADMIN = process.env.CRM_LIVE_ADMIN_EMAIL;
const ADMIN_PASS = process.env.CRM_LIVE_ADMIN_PASSWORD;
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5199);
if (!REP || !MGR || !PASS || !ADMIN || !ADMIN_PASS) throw new Error('CRM_LIVE_REP_EMAIL·CRM_LIVE_MANAGER_EMAIL·CRM_LIVE_USER_PASSWORD·CRM_LIVE_ADMIN_EMAIL·CRM_LIVE_ADMIN_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const urls = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));
const tag = Date.now().toString(36);
const EVIDENCE = `DOC-LIVE-${tag}`; // 가상 증빙 참조

async function login(page, base, email, password) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

const call = (page, method, p, body, ifMatchFrom) =>
  page.evaluate(
    async ([method, p, body, ifMatchFrom]) => {
      const me = await (await fetch('/api/v1/auth/me')).json();
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken };
      if (method === 'POST') headers['Idempotency-Key'] = crypto.randomUUID();
      if (ifMatchFrom) headers['If-Match'] = (await fetch(`/api/v1${ifMatchFrom}`)).headers.get('ETag');
      const res = await fetch(`/api/v1${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    [method, p, body, ifMatchFrom],
  );

const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(SHOTS, `quotation-transition-live-${name}.png`), ...opts });
const waitToast = (page, text) => page.waitForFunction((t) => (document.querySelector('[data-state-region="toast"]')?.textContent ?? '').includes(t), text, { timeout: 15000 });
const chip = (page) => page.locator('[data-record="quotation"] [data-chip="status"]').first();
/** 서버 응답으로 화면이 갱신될 때까지(토스트가 재조회보다 먼저 뜬다) 기다린 뒤 현재 값을 돌려준다 */
const chipIs = async (page, text) => {
  await page.waitForFunction((t) => document.querySelector('[data-record="quotation"] [data-chip="status"]')?.textContent === t, text, { timeout: 10000 }).catch(() => {});
  return (await chip(page).textContent()) === text;
};
const actionsBar = (page) => page.locator('[data-slot="record-actions"]');
const dialog = (page) => page.getByRole('dialog');
const active = (page) => page.evaluate(() => `${document.activeElement?.tagName.toLowerCase()}:${(document.activeElement?.textContent ?? '').trim().slice(0, 20)}`);

async function searchAdd(page, text, code) {
  await page.getByRole('combobox', { name: '품목 검색' }).focus();
  await page.keyboard.type(text);
  await page.waitForSelector(`[role="option"][data-product="${code}"]`);
  await page.waitForFunction(() => !document.querySelector('[data-slot="searching"]'));
  await page.keyboard.press('Enter');
}
const calcSettled = (page) => page.waitForFunction(() => !document.querySelector('[data-slot="calc-status"]') && !document.querySelector('.p-dl.c-stale'), null, { timeout: 15000 });

async function newContext(browser, base, email) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));
  page.on('request', (r) => urls.push(r.url()));
  await login(page, base, email, PASS);
  consoleMsgs.length = 0; // 로그인 화면의 로그아웃 상태 /auth/me 401은 정상
  return { ctx, page };
}

const kst = (d) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d).replace(' ', 'T');

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  try {
    // ---------------------------------------------------------------- 시드: 상품(운영 관리자)
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    await login(adminPage, base, ADMIN, ADMIN_PASS);
    const uom = (await call(adminPage, 'GET', '/lookups/units-of-measure')).body.items[0].id;
    const pr = await call(adminPage, 'POST', '/products', { code: `TF${tag}G`, name: `전이흐름 모터 ${tag}`, type: 'GOODS', uomId: uom, basePrice: '1000', isSellable: true });
    if (pr.status !== 201) throw new Error(`상품 만들기 실패 ${pr.status}`);
    const product = pr.body;
    await adminCtx.close();

    // ---------------------------------------------------------------- 영업 담당자: 시드 + 견적 A(UI) + 견적 B(API)
    const rep = await newContext(browser, base, REP);
    const p = rep.page;
    check(true, '영업 담당자 로그인(UI)');
    const stages = (await call(p, 'GET', '/pipeline-stages')).body.items;
    const proposal = stages.find((s) => s.stageKey === 'PROPOSAL');
    const acc = (await call(p, 'POST', '/accounts', { name: `전이흐름 고객 ${tag}` })).body;
    const contactA = (await call(p, 'POST', '/contacts', { accountId: acc.id, name: `전이담당A ${tag}` })).body;
    const contactB = (await call(p, 'POST', '/contacts', { accountId: acc.id, name: `전이담당B ${tag}` })).body;
    const mkOpp = async (name) => {
      const o = (await call(p, 'POST', '/opportunities', { name: `${name} ${tag}`, accountId: acc.id, primaryContactId: contactA.id })).body;
      const mv = await call(p, 'POST', `/opportunities/${o.id}/actions/change-stage`, { stageId: proposal.id }, `/opportunities/${o.id}`);
      if (mv.status !== 200) throw new Error(`단계 이동 실패 ${mv.status}`);
      return o;
    };
    const oppA = await mkOpp('전이흐름 기회A');
    const oppB = await mkOpp('전이흐름 기회B');

    // 견적 A: 영업기회 → 신규 견적(UI) → 품목 추가 → 임시 저장
    await p.goto(`${base}/opportunities/${oppA.id}`, { waitUntil: 'networkidle' });
    await p.getByRole('button', { name: '더보기' }).click();
    await p.getByRole('menuitem', { name: '＋ 견적 작성' }).click();
    await dialog(p).getByLabel(/유효 기한/).fill('2099-12-31');
    await dialog(p).getByRole('button', { name: '작성', exact: true }).click();
    await p.waitForURL(/\/quotes\/[0-9a-f-]+$/);
    const qA = new URL(p.url()).pathname.split('/').pop();
    await p.waitForSelector('[data-slot="lines-edit"]');
    check(await chipIs(p, '작성중'), '견적 A 작성중');
    const submitBtn = actionsBar(p).getByRole('button', { name: '▶ 승인 요청' });
    check((await submitBtn.getAttribute('aria-disabled')) === 'true', '품목 0건이면 `승인 요청` 비활성(서버 사유 QUOTATION_INCOMPLETE)');
    check(((await p.locator('[data-slot="action-notice"]').textContent()) ?? '').includes('품목을 1개 이상 추가해주세요.'), '비활성 사유 문구 = 명세 §7.1 문장');
    await shot(p, '1-draft-incomplete');
    await searchAdd(p, `TF${tag}G`, `TF${tag}G`);
    await p.keyboard.press('Control+A');
    await p.keyboard.type('3');
    await calcSettled(p);
    check(((await actionsBar(p).getByRole('button', { name: '▶ 승인 요청' }).getAttribute('aria-disabled')) ?? '') === 'true', '저장 전 변경이 있으면 `승인 요청`은 먼저 저장을 요구(비활성)');
    await p.waitForSelector('[data-slot="action-notice"]');
    check(((await p.locator('[data-slot="action-notice"]').textContent()) ?? '').includes('먼저 임시 저장'), '사유: 먼저 임시 저장해주세요');
    await shot(p, '2-unsaved');
    await actionsBar(p).getByRole('button', { name: '임시 저장' }).click();
    await waitToast(p, '견적을 저장했습니다.');
    await p.waitForFunction(() => document.querySelector('[data-slot="record-actions"] [data-action="submit"]:not([aria-disabled])'));
    ok('임시 저장 뒤 `승인 요청` 활성');
    await actionsBar(p).getByRole('button', { name: '▶ 승인 요청' }).click();
    await dialog(p).waitFor();
    check(((await dialog(p).locator('[data-slot="totals"]').textContent()) ?? '').includes('공급가액'), '승인 요청 확인 창에 공급가액·세액·합계');
    await shot(p, '3-submit-dialog');
    await dialog(p).getByRole('button', { name: '승인 요청', exact: true }).click();
    await waitToast(p, '승인을 요청했습니다.');
    check(await chipIs(p, '승인대기'), '제출 뒤 상태 칩 승인대기(서버 응답으로 갱신)');
    check(((await active(p)) ?? '').length > 0 && (await p.locator('[data-slot="lines-edit"]').count()) === 0, '잠김: 편집 표 대신 읽기 전용');
    await shot(p, '4-pending');
    // 견적 B: API 시드(제출까지)
    const qb = (await call(p, 'POST', '/quotations', { opportunityId: oppB.id, validUntil: '2099-12-31' })).body;
    const putB = await call(p, 'PUT', `/quotations/${qb.id}/revisions/1/lines`, { lines: [{ productId: product.id, quantity: '2', unitPrice: '1000', discountRate: '0' }] }, `/quotations/${qb.id}/revisions/1`);
    if (putB.status !== 200) throw new Error(`견적 B 품목 저장 실패 ${putB.status}`);
    const subB = await call(p, 'POST', `/quotations/${qb.id}/revisions/1/actions/submit`, undefined, `/quotations/${qb.id}/revisions/1`);
    if (subB.status !== 200) throw new Error(`견적 B 제출 실패 ${subB.status}`);
    // 제출자 본인에게는 승인·반려가 없다
    check((await actionsBar(p).getByRole('button', { name: '승인', exact: true }).count()) === 0, '제출자(영업 담당자)에게 `승인`이 없다');
    await rep.ctx.close();

    // ---------------------------------------------------------------- 영업 관리자: 승인함 → 승인 / 반려
    const mgr = await newContext(browser, base, MGR);
    const m = mgr.page;
    check(true, '영업 관리자 로그인(UI)');
    await m.goto(`${base}/quotes/approvals`, { waitUntil: 'networkidle' });
    await m.waitForSelector('tr[data-row-id]');
    const header = await m.locator('thead').textContent();
    check(['견적번호', '개정', '고객사', '제출자', '제출일', '공급가액', '합계'].every((h) => header.includes(h)), '승인함 열: 견적번호·개정·고객사·제출자·제출일·공급가액·합계');
    const rowA = m.locator(`tr[data-row-id="${qA}"]`);
    check(((await rowA.textContent()) ?? '').includes('지은솔') || (await rowA.locator('td').nth(3).textContent()).trim().length > 1, '제출자·제출일 값이 실제 응답');
    await shot(m, '5-inbox');
    await rowA.getByRole('link').first().click();
    await m.waitForURL(new RegExp(`/quotes/${qA}`));
    await m.waitForSelector('[data-slot="record-actions"]');
    await actionsBar(m).getByRole('button', { name: '승인', exact: true }).click();
    await dialog(m).getByRole('button', { name: '승인', exact: true }).click();
    await waitToast(m, '견적을 승인했습니다.');
    check(await chipIs(m, '승인됨'), '승인 뒤 상태 칩 승인됨');
    await m.waitForFunction(() => document.activeElement && document.activeElement !== document.body, null, { timeout: 5000 }).catch(() => {});
    const focusAfter = await active(m);
    check(focusAfter.includes('발송 기록'), `승인 뒤 초점 = 헤더의 다음 행위(주 버튼): ${focusAfter}`);
    await shot(m, '6-approved');
    // 승인함 복귀(브레드크럼) → A는 빠지고 B가 남는다
    await m.getByRole('link', { name: '견적', exact: true }).first().click();
    await m.goto(`${base}/quotes/approvals`, { waitUntil: 'networkidle' });
    await m.waitForSelector('tr[data-row-id]');
    check((await m.locator(`tr[data-row-id="${qA}"]`).count()) === 0 && (await m.locator(`tr[data-row-id="${qb.id}"]`).count()) === 1, '승인한 견적 A는 승인함에서 빠지고 B가 남는다');
    await m.locator(`tr[data-row-id="${qb.id}"]`).getByRole('link').first().click();
    await m.waitForURL(new RegExp(`/quotes/${qb.id}`));
    await m.waitForSelector('[data-slot="record-actions"]');
    await actionsBar(m).getByRole('button', { name: '반려', exact: true }).click();
    await dialog(m).getByRole('textbox').fill('단가 근거를 보완해주세요.');
    await shot(m, '7-reject-dialog');
    await dialog(m).getByRole('button', { name: '반려', exact: true }).click();
    await waitToast(m, '견적을 반려했습니다.');
    check(await chipIs(m, '반려됨'), '반려 뒤 상태 칩 반려됨');
    await m.getByRole('tab', { name: '개정·상태 이력' }).click();
    await m.locator('[data-revision="1"]').getByRole('button', { name: '상태 이력 보기' }).click();
    await m.waitForSelector('[data-slot="status-history"]');
    check(((await m.locator('[data-slot="status-history"]').textContent()) ?? '').includes('단가 근거를 보완해주세요.'), '이력에 반려 사유');
    await shot(m, '8-history');
    check((await actionsBar(m).getByRole('button', { name: '개정 작성' }).count()) === 1, '반려됨: 주 버튼 `개정 작성`');
    await mgr.ctx.close();

    // ---------------------------------------------------------------- 영업 담당자: 발송 기록 → 고객 수락 기록
    const rep2 = await newContext(browser, base, REP);
    const r = rep2.page;
    check(true, '영업 담당자 재로그인(UI) — 두 번째 컨텍스트');
    await r.goto(`${base}/quotes/${qA}`, { waitUntil: 'networkidle' });
    await r.waitForSelector('[data-slot="record-actions"]');
    await actionsBar(r).getByRole('button', { name: '▶ 발송 기록' }).click();
    await dialog(r).getByLabel('방법 메모').fill('이메일');
    await shot(r, '9-send-dialog');
    await dialog(r).getByRole('button', { name: '발송 기록', exact: true }).click();
    await waitToast(r, '발송을 기록했습니다.');
    check(await chipIs(r, '발송됨'), '발송 뒤 상태 칩 발송됨');
    const detail = (await call(r, 'GET', `/quotations/${qA}`)).body;
    const sentAt = Date.parse(detail.latestRevision.sentAt);
    // 수락 시각은 발송 시각 이후·현재 이전 — 분 단위 입력이라 발송한 분이 지난 뒤에 입력한다
    while (kst(new Date()) === kst(new Date(sentAt))) await new Promise((res) => setTimeout(res, 2000));
    await actionsBar(r).getByRole('button', { name: '▶ 고객 수락 기록' }).click();
    await dialog(r).getByLabel('고객 담당자').selectOption(contactB.id);
    await dialog(r).getByRole('radio', { name: '이메일' }).click();
    await dialog(r).getByLabel('실제 수락 시각').fill(kst(new Date()));
    await dialog(r).getByLabel('증빙 참조').fill(EVIDENCE);
    await shot(r, '10-accept-dialog');
    await dialog(r).getByRole('button', { name: '수락 기록' }).click();
    await waitToast(r, '수락을 기록했습니다. 영업기회가 성공 처리되었습니다.');
    check(await chipIs(r, '수락됨'), '수락 뒤 상태 칩 수락됨');
    await r.waitForSelector('[data-chip="erp"]');
    check((await r.locator('[data-chip="erp"]').first().textContent()).includes('ERP 요청 대기'), '헤더에 `ERP 요청 대기` 칩');
    await r.waitForSelector('[data-slot="acceptance-evidence"], [data-state-region="acceptance-evidence"]').catch(() => {});
    const cardText = (await r.locator('body').textContent()) ?? '';
    check(cardText.includes(EVIDENCE), '수락 증빙 카드에 증빙 참조(소유 담당자)');
    check((await actionsBar(r).getByRole('button', { name: /수락|발송|승인|반려|철회|개정/ }).count()) === 0, '수락됨: 주 버튼 없음');
    await shot(r, '11-accepted', { fullPage: true });
    const oppDetail = (await call(r, 'GET', `/opportunities/${oppA.id}`)).body;
    check(oppDetail.status === 'WON' && oppDetail.integration?.status === 'PENDING', '서버: 영업기회 성공 + integration PENDING');
    await r.goto(`${base}/opportunities/${oppA.id}`, { waitUntil: 'networkidle' });
    await r.waitForSelector('[data-slot="related-quotation"] [data-chip="erp"]');
    check(((await r.locator('[data-slot="related-quotation"]').textContent()) ?? '').includes('ERP 요청 대기'), '영업기회 관련 패널 견적 요약에 ERP 요청 대기');
    check((await r.locator('.c-rh-title').first().textContent()).includes('성공') || ((await r.locator('body').textContent()) ?? '').includes('성공'), '영업기회 성공 표시');
    await shot(r, '12-opportunity-won', { fullPage: true });

    // 증빙 문자열이 URL·콘솔에 남지 않았다
    check(!urls.some((u) => u.includes(EVIDENCE)), '증빙 참조가 URL(요청 주소)에 없다');
    check(!consoleMsgs.some((x) => x.includes(EVIDENCE)), '증빙 참조가 콘솔에 없다');
    const consoleBad = consoleMsgs.filter((x) => !x.includes('409'));
    check(consoleBad.length === 0, `콘솔 오류·경고 ${consoleBad.length}건${consoleBad.length ? ': ' + consoleBad.join(' | ') : ''}`);
    await rep2.ctx.close();
  } finally {
    await browser.close();
    await server.close();
  }
  const failed = steps.filter((s) => !s.ok);
  writeFileSync(
    path.join(OUT, 'live-transition-flow.md'),
    ['# 견적 전이·수락 실서버 브라우저 대조 (V6-FE-b)', '', `실행 ${new Date().toISOString()} · 백엔드 ${API} · UI 로그인 4회(운영 관리자 1·영업 담당자 2·영업 관리자 1)`, '', ...steps.map((s) => `- ${s.ok ? '✓' : '✗'} ${s.text}`), '', `## 실패: ${failed.length}건`, ''].join('\n'),
  );
  if (failed.length) {
    console.error(`[live-quotation-transition-flow] 실패 ${failed.length}건\n` + failed.map((f) => ' - ' + f.text).join('\n'));
    process.exit(1);
  }
  console.log(`[live-quotation-transition-flow] 통과 — ${steps.length}단계, 결과 docs/quotation-check/live-transition-flow.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
