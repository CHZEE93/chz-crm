/* global document */
// V7-FE ERP 연동 요청 브라우저 확인 — 개발 모드(devtools)로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드는 없다: `/auth/me`는 mock-auth(연동 운영자), `/api/v1/integration/requests*`는 가짜 응답 계층(scripts/integration-fake.mjs, 계약 c202731 기준, 고정 데이터).
// 시각은 고정한다(브라우저 시계 2026-12-12 12:00 KST). 실서버 대조 아님(결합 단계에서 한다).
//
// 사용: npm run integration-check            결과: docs/integration-check/summary.md, 스크린샷 docs/screenshots/integration-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 목록 / 서랍(조치 필요 요청) 각각 가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       키보드만으로(라이트 1440): 목록 행 링크 → Enter로 서랍 열기 → 매핑 정정 버튼 → 값 입력·저장 → 초점이 서랍 요약으로 → 재시도 → 사유 입력·확인 → 상태가 대기로 바뀜.
//       서랍을 Esc로 닫으면 초점이 연 행의 링크로 돌아간다.
// 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { createIntegrationFake } from './integration-fake.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/integration-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];
const FIXED_NOW = new Date('2026-12-12T03:00:00.000Z');

async function newPage(browser, theme, width, msgs, label, fake) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, locale: 'en-US' });
  await ctx.clock.setFixedTime(FIXED_NOW);
  await mockAuth(ctx, { role: 'INTEGRATION_OPERATOR' });
  // mock-auth의 빈 연동 응답 위에 가짜 응답 계층을 얹는다(나중에 등록한 route가 먼저 받는다)
  await ctx.route('**/api/v1/integration/**', async (route) => {
    const req = route.request();
    const res = fake.handle({ method: req.method(), url: req.url(), headers: req.headers(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, contentType: res.status >= 400 ? 'application/problem+json' : 'application/json', headers: res.headers, body: res.body });
  });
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

/** 서랍 안 가로 넘침 0 + 행별 매핑 버튼이 서랍 안에 온전히 보인다(문제 문구 포함 표가 잘리지 않음) */
async function drawerFit(page, label) {
  const r = await page.evaluate(() => {
    const body = document.querySelector('.c-drawer-b');
    const box = document.querySelector('.c-drawer-b').getBoundingClientRect();
    const wraps = [...document.querySelectorAll('[data-slot="integration-body"] .c-tablewrap')].map((w) => w.scrollWidth > w.clientWidth + 1);
    const btns = [...document.querySelectorAll('[data-action="map-line"], [data-action="map-customer"]')].map((b) => {
      const x = b.getBoundingClientRect();
      return x.width > 0 && x.left >= box.left - 1 && x.right <= box.right + 1;
    });
    return { body: body.scrollWidth > body.clientWidth + 1, inner: document.querySelector('[data-slot="integration-body"]').scrollWidth > document.querySelector('[data-slot="integration-body"]').clientWidth + 1, wraps, btns };
  });
  if (r.body || r.inner || r.wraps.some(Boolean)) fail(`서랍 안 가로 넘침 ${label}: ${JSON.stringify(r)}`);
  if (r.btns.length < 3 || !r.btns.every(Boolean)) fail(`서랍의 매핑 버튼이 안 보이거나 잘림 ${label}: ${JSON.stringify(r.btns)}`);
  return r.btns.length;
}

const listReady = (page) => page.waitForFunction(() => document.querySelector('[data-state-region="integration-list"]')?.getAttribute('data-state') == null && !!document.querySelector('tr[data-row-id]'));
const drawerReady = (page) => page.waitForSelector('[data-slot="integration-body"]');

/** Tab으로 조건을 만족하는 요소에 닿을 때까지(최대 120번) */
async function tabTo(page, predicate) {
  for (let i = 0; i < 120; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(predicate)) return true;
  }
  return false;
}

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-integration');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4821, strictPort: false, open: false }, logLevel: 'silent' });
  const base = `http://localhost:${server.config.preview.port}`;
  const browser = await chromium.launch();
  const msgs = [];
  const steps = [];
  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, theme, width, msgs, label, createIntegrationFake());
        await page.goto(`${base}/admin/integrations`, { waitUntil: 'networkidle' });
        await listReady(page);
        await page.mouse.move(2, 2);
        const h1 = await hscroll(page, `${label} 목록`);
        const n1 = await scan(page, `${label} 목록`);
        await page.screenshot({ path: path.join(SHOTS, `integration-${theme}-${width}.png`), fullPage: true });
        await page.goto(`${base}/admin/integrations?request=ir-31`, { waitUntil: 'networkidle' });
        await drawerReady(page);
        await page.mouse.move(2, 2);
        const h2 = await hscroll(page, `${label} 서랍`);
        const nb = await drawerFit(page, `${label} 서랍`);

        const n2 = await scan(page, `${label} 서랍`);
        await page.screenshot({ path: path.join(SHOTS, `integration-drawer-${theme}-${width}.png`), fullPage: false });
        await ctx.close();
        rows.push(`| ${theme} | ${width} | ${h1 || h2 ? '있음' : '없음'} | ${n1}/${n2} |`);
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440)
    {
      const fake = createIntegrationFake();
      const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard', fake);
      await page.goto(`${base}/admin/integrations`, { waitUntil: 'networkidle' });
      await listReady(page);
      // 1. 행 링크 → Enter → 서랍
      const reachedRow = await tabTo(page, () => document.activeElement?.closest('tr')?.getAttribute('data-row-id') === 'ir-31');
      steps.push(`Tab으로 ir-31 행 링크 도달: ${reachedRow}`);
      if (!reachedRow) fail('키보드: ir-31 행 링크에 닿지 못함');
      await page.keyboard.press('Enter');
      await drawerReady(page);
      steps.push(`Enter → 서랍 열림 ${new URL(page.url()).search}`);
      // 2. 매핑 정정(행 2의 매핑 등록)
      const reachedMap = await tabTo(page, () => document.activeElement?.getAttribute('data-focus-key') === 'map-line-2');
      steps.push(`Tab으로 행 2 매핑 등록 도달: ${reachedMap}`);
      if (!reachedMap) fail('키보드: 매핑 등록 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"] input');
      const focusedField = await page.evaluate(() => document.activeElement?.closest('.p-field')?.querySelector('label')?.textContent ?? '');
      steps.push(`다이얼로그 첫 초점: ${focusedField}`);
      if (!focusedField.includes('대상 Item')) fail(`매핑 다이얼로그 첫 초점이 대상 Item이 아님: ${focusedField}`);
      await page.keyboard.type('ITM-2');
      await page.keyboard.press('Tab');
      await page.keyboard.type('SET');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"] input'));
      await page.waitForFunction(() => document.activeElement?.id === 'integration-summary');
      steps.push('저장 → 다이얼로그 닫힘, 초점 = 서랍 요약(integration-summary)');
      const put = fake.log.filter((r) => r.method === 'PUT').at(-1);
      steps.push(`PUT 본문 ${JSON.stringify(put?.body)} If-Match ${put?.headers.ifMatch}`);
      if (put?.headers.ifMatch !== '"4"') fail(`매핑 PUT If-Match 불일치: ${put?.headers.ifMatch}`);
      // 3. 재시도
      const reachedRetry = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'retry');
      steps.push(`Tab으로 재시도 도달: ${reachedRetry}`);
      if (!reachedRetry) fail('키보드: 재시도 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"] textarea');
      await page.keyboard.type('ERP 품목 등록 완료');
      await page.screenshot({ path: path.join(SHOTS, 'integration-retry-dialog-light-1440.png') });
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab'); // 취소 → 재시도 확인
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('[role="dialog"] textarea'));
      await page.waitForFunction(() => document.activeElement?.id === 'integration-summary');
      const retry = fake.log.filter((r) => r.method === 'POST').at(-1);
      steps.push(`재시도 POST If-Match ${retry?.headers.ifMatch}, 멱등 키 ${retry?.headers.idempotencyKey ? '있음' : '없음'}, 본문 ${JSON.stringify(retry?.body)}`);
      if (!retry?.headers.idempotencyKey) fail('재시도에 멱등 키가 없음');
      if (retry?.headers.ifMatch !== '"5"') fail(`재시도 If-Match가 매핑 정정 뒤 버전(5)이 아님: ${retry?.headers.ifMatch}`);
      const chip = await page.locator('tr[data-row-id="ir-31"] [data-chip="erp"]').textContent();
      steps.push(`목록 행 상태: ${chip}`);
      if (!chip?.includes('ERP 요청 대기')) fail(`재시도 뒤 목록 행 상태가 대기가 아님: ${chip}`);
      await page.screenshot({ path: path.join(SHOTS, 'integration-after-retry-light-1440.png') });
      // 4. Esc로 서랍 닫기 → 초점이 행 링크로
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-slot="integration-body"]'));
      const back = await page.evaluate(() => document.activeElement?.closest('tr')?.getAttribute('data-row-id') ?? document.activeElement?.tagName);
      steps.push(`Esc → 서랍 닫힘, 초점: ${back}`);
      if (back !== 'ir-31') fail(`서랍을 닫은 뒤 초점이 연 행이 아님: ${back}`);
      await ctx.close();
    }

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# ERP 연동 요청 브라우저 확인 (V7-FE)', '', `실행 ${new Date().toISOString()}`, '', '가짜 응답(계약 c202731 기준, 고정 데이터·고정 시각) — 실서버 대조 아님.', '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(목록/서랍) |', '|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    for (const m of msgs) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[integration-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[integration-check] 통과 — ${rows.length}개 조합, 결과 docs/integration-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
