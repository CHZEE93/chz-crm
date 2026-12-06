/* global document */
// V6-FE-b 견적 승인함·전이 다이얼로그 브라우저 확인 — devtools 모드로 따로 빌드해(개발 전용 `/dev/quotation-flow` 포함) 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드는 없다: `/auth/me`는 mock-auth(영업 관리자), 승인함의 `/api/v1/quotations`는 이 스크립트의 가짜 응답(Playwright route, 계약 fc3849c 기준, 고정 데이터),
// 전이 다이얼로그가 있는 `/dev/quotation-flow`는 앱 안의 가짜 응답 계층(src/dev/quotation, 고정 시계)을 쓴다. 현재 날짜에 의존하지 않는다. 실서버 대조 아님.
//
// 사용: npm run approval-check            결과: docs/approval-check/summary.md, 스크린샷 docs/screenshots/approval-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 승인함(목록·결과 없음)·견적 전이 예시(승인대기·승인 확인 창·반려 사유 창·발송 비활성 사유·개정 상태 이력)
//       각각 가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       키보드만으로: 승인함 → 행 링크 → (견적 화면 자리) / 견적 전이 예시에서 반려(사유 입력 → 확인 → 닫힌 뒤 초점이 헤더의 다음 행위), 새로 열어 승인(확인 → 초점).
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
const OUT = path.join(FRONTEND_DIR, 'docs/approval-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

const ACC = { id: 'ac-1', accountNumber: 'AC-0001', name: '세림전자' };
const OPP = (n) => ({ id: `op-${n}`, name: '라인 증설', opportunityNumber: `OP-${n}`, status: 'OPEN' });
const U = { id: 'u-minjae', name: '한민재' };
const item = (id, no, over = {}) => ({ id, quoteNumber: `Q-${no}`, version: 3, account: ACC, opportunity: OPP(no), owner: U, createdAt: '2026-11-20T01:00:00.000Z', createdBy: U, updatedAt: '2026-11-27T01:00:00.000Z', currency: 'KRW', status: 'PENDING_APPROVAL', effectiveStatus: 'PENDING_APPROVAL', validUntil: '2026-12-15', expiresAt: '2026-12-15T14:59:59.000Z', latestRevisionNo: 2, latestSubtotal: '76000000', latestGrandTotal: '83600000', submittedBy: U, submittedAt: '2026-11-27T01:00:00.000Z', ...over });
const INBOX = [
  item('q-1', '0098'),
  item('q-2', '0099', { latestRevisionNo: 1, updatedAt: '2026-11-28T01:00:00.000Z', submittedBy: { id: 'u-manager', name: '한도윤' }, submittedAt: '2026-11-28T01:00:00.000Z', latestSubtotal: '11000000', latestGrandTotal: '12100000' }),
];

function inboxApi() {
  return async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname.replace('/api/v1', '');
    const reply = (status, body) => route.fulfill({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', headers: { 'X-Trace-Id': TRACE }, body: JSON.stringify(body) });
    if (p !== '/quotations' || route.request().method() !== 'GET') return route.fallback();
    const q = url.searchParams.get('q');
    if (url.searchParams.get('effectiveStatus') !== 'PENDING_APPROVAL') return reply(400, { type: 'x', title: 'T', status: 400, code: 'INVALID_FILTER', detail: null, traceId: TRACE, errors: [], related: [], nextAction: null });
    const items = q ? INBOX.filter((x) => x.quoteNumber.includes(q)) : INBOX;
    return reply(200, { items, page: 1, pageSize: 50, total: items.length });
  };
}

async function newPage(browser, theme, width, msgs, label) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, locale: 'en-US' });
  await mockAuth(ctx, { role: 'SALES_MANAGER' });
  await ctx.route('**/api/v1/quotations**', inboxApi());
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

const active = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a ? `${a.tagName.toLowerCase()}:${(a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 30)}` : 'none';
  });

/** Tab으로 조건을 만족하는 요소에 닿을 때까지(최대 80번) */
async function tabTo(page, predicate) {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(predicate)) return true;
  }
  return false;
}
const noDialog = (page) => page.waitForSelector('[role="dialog"][aria-modal="true"]', { state: 'detached' });
const dev = (base, q, role = 'manager') => `${base}/dev/quotation-flow?role=${role}&q=${q}`;

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-approval');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4799, strictPort: false, open: false }, logLevel: 'silent' });
  const base = `http://localhost:${server.config.preview.port}`;
  const browser = await chromium.launch();
  const msgs = [];
  const steps = [];
  try {
    // ---------------------------------------------------------------- 폭 × 테마
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const shot = width === 1440 || width === 390;
        const { ctx, page } = await newPage(browser, theme, width, msgs, label);
        // 승인함 목록
        await page.goto(`${base}/quotes/approvals`, { waitUntil: 'networkidle' });
        await page.waitForSelector('tr[data-row-id]');
        await page.mouse.move(2, 2);
        const h1 = await hscroll(page, `${label} 승인함`);
        const n1 = await scan(page, `${label} 승인함`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `approval-inbox-${theme}-${width}.png`) });
        // 결과 없음
        await page.goto(`${base}/quotes/approvals?q=없음`, { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-state="no-results"]');
        const h2 = await hscroll(page, `${label} 승인함 결과 없음`);
        const n2 = await scan(page, `${label} 승인함 결과 없음`);
        if (width === 1440) await page.screenshot({ path: path.join(SHOTS, `approval-inbox-empty-${theme}-${width}.png`) });
        // 견적 전이 예시: 승인대기(타인 제출) — 승인·반려
        await page.goto(dev(base, 'q-1'), { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-slot="record-actions"]');
        await page.mouse.move(2, 2);
        const h3 = await hscroll(page, `${label} 전이 예시`);
        const n3 = await scan(page, `${label} 전이 예시`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `approval-flow-${theme}-${width}.png`) });
        // 승인 확인 창
        await page.getByRole('button', { name: '승인', exact: true }).click();
        await page.waitForSelector('[role="dialog"][aria-modal="true"] [data-slot="totals"]');
        const h4 = await hscroll(page, `${label} 승인 확인 창`);
        const n4 = await scan(page, `${label} 승인 확인 창`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `approval-approve-${theme}-${width}.png`) });
        await page.keyboard.press('Escape');
        await noDialog(page);
        // 반려 사유 창
        await page.getByRole('button', { name: '반려', exact: true }).click();
        await page.waitForSelector('[role="dialog"][aria-modal="true"] textarea');
        const h5 = await hscroll(page, `${label} 반려 사유 창`);
        const n5 = await scan(page, `${label} 반려 사유 창`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `approval-reject-${theme}-${width}.png`) });
        await page.keyboard.press('Escape');
        await noDialog(page);
        // 개정·상태 이력(펼침)
        await page.locator('[data-revision="1"]').getByRole('button', { name: '상태 이력 펼치기' }).click();
        await page.waitForSelector('[data-revision="1"] tbody tr');
        const h6 = await hscroll(page, `${label} 상태 이력`);
        const n6 = await scan(page, `${label} 상태 이력`);
        if (width === 1440) await page.screenshot({ path: path.join(SHOTS, `approval-history-${theme}-${width}.png`) });
        // 발송 비활성 사유(영업기회 단계)
        await page.goto(dev(base, 'q-6', 'rep'), { waitUntil: 'networkidle' });
        await page.waitForSelector('[data-slot="action-notice"]');
        const h7 = await hscroll(page, `${label} 발송 비활성`);
        const n7 = await scan(page, `${label} 발송 비활성`);
        if (width === 1440) await page.screenshot({ path: path.join(SHOTS, `approval-send-blocked-${theme}-${width}.png`) });
        // 발송 기록 창
        await page.goto(dev(base, 'q-5', 'rep'), { waitUntil: 'networkidle' });
        await page.getByRole('button', { name: '▶ 발송 기록' }).click();
        await page.waitForSelector('[role="dialog"][aria-modal="true"] input');
        const h8 = await hscroll(page, `${label} 발송 기록 창`);
        const n8 = await scan(page, `${label} 발송 기록 창`);
        if (width === 1440) await page.screenshot({ path: path.join(SHOTS, `approval-send-${theme}-${width}.png`) });
        await ctx.close();
        rows.push(`| ${theme} | ${width} | ${[h1, h2, h3, h4, h5, h6, h7, h8].some(Boolean) ? '있음' : '없음'} | ${[n1, n2, n3, n4, n5, n6, n7, n8].join('/')} |`);
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440)
    {
      const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard');
      // 1. 승인함: Tab으로 견적번호 링크 → Enter → 견적 화면(/quotes/q-1)
      await page.goto(`${base}/quotes/approvals`, { waitUntil: 'networkidle' });
      await page.waitForSelector('tr[data-row-id]');
      const reachedLink = await tabTo(page, () => document.activeElement?.textContent?.startsWith('Q-0098'));
      steps.push(`승인함: Tab으로 행 링크(Q-0098) 도달: ${reachedLink}`);
      if (!reachedLink) fail('키보드: 승인함 행 링크에 닿지 못함');
      await page.keyboard.press('Enter');
      await page.waitForURL('**/quotes/q-1');
      steps.push(`행 링크 Enter → ${new URL(page.url()).pathname}`);

      // 2. 반려(사유)
      await page.goto(dev(base, 'q-1'), { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-slot="record-actions"]');
      const reachedReject = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'reject');
      steps.push(`Tab으로 반려 버튼 도달: ${reachedReject}`);
      if (!reachedReject) fail('키보드: 반려 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"][aria-modal="true"] textarea');
      const rf = await active(page);
      steps.push(`반려 창 첫 초점: ${rf}`);
      if (!rf.startsWith('textarea')) fail(`키보드: 반려 창 첫 초점이 사유 칸이 아님(${rf})`);
      const disabledBefore = await page.locator('[data-action="confirm-reject"]').isDisabled();
      steps.push(`사유 입력 전 확인 버튼 비활성: ${disabledBefore}`);
      if (!disabledBefore) fail('키보드: 사유 없이 반려 확인이 활성');
      await page.keyboard.type('단가 근거를 보완해주세요.');
      const reachedConfirm = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'confirm-reject');
      if (!reachedConfirm) fail('키보드: 반려 확인 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await noDialog(page);
      await page.waitForSelector('[data-slot="quote-title"] ~ [data-chip="quotation-status"]:has-text("반려됨")');
      await page.waitForTimeout(100);
      const afterReject = await active(page);
      steps.push(`반려 뒤 초점(헤더의 다음 행위): ${afterReject}`);
      if (!afterReject.includes('개정 작성')) fail(`키보드: 반려 뒤 초점이 헤더의 다음 행위(개정 작성)가 아님(${afterReject})`);
      await page.screenshot({ path: path.join(SHOTS, 'approval-rejected-light-1440.png') });

      // 3. 승인(새로 열어서)
      await page.goto(dev(base, 'q-1'), { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-slot="record-actions"]');
      const reachedApprove = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'approve');
      steps.push(`Tab으로 승인 버튼 도달: ${reachedApprove}`);
      if (!reachedApprove) fail('키보드: 승인 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"][aria-modal="true"] [data-slot="totals"]');
      const af = await active(page);
      steps.push(`승인 확인 창 첫 초점(취소): ${af}`);
      const reachedOk = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'confirm-approve');
      if (!reachedOk) fail('키보드: 승인 확인 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await noDialog(page);
      await page.waitForSelector('[data-chip="quotation-status"]:has-text("승인됨")');
      await page.waitForTimeout(100);
      const afterApprove = await active(page);
      steps.push(`승인 뒤 초점(헤더의 다음 행위): ${afterApprove}`);
      if (!afterApprove.includes('발송 기록')) fail(`키보드: 승인 뒤 초점이 헤더의 다음 행위(발송 기록)가 아님(${afterApprove})`);
      await page.screenshot({ path: path.join(SHOTS, 'approval-approved-light-1440.png') });
      await ctx.close();
    }

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# 승인함·견적 전이 브라우저 확인 (V6-FE-b)', '', `실행 ${new Date().toISOString()}`, '', '가짜 응답(계약 fc3849c 기준, 고정 데이터·고정 시계) — 실서버 대조 아님.', '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(승인함/결과 없음/전이 예시/승인 창/반려 창/상태 이력/발송 비활성/발송 창) |', '|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    for (const m of msgs) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[approval-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[approval-check] 통과 — ${rows.length}개 조합, 결과 docs/approval-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
