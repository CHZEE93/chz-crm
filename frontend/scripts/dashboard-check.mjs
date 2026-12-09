/* global document */
// V8-FE 대시보드 브라우저 확인 — 개발 모드(devtools)로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드는 없다: `/auth/me`는 mock-auth(영업 관리자), `/api/v1/reports/*`는 이 스크립트의 가짜 응답(Playwright route, 계약 2333c5c 기준, 고정 데이터).
// 시각은 고정한다(브라우저 시계 2026-12-09 12:00 KST) — 기본 기간 '이번 달'이 현재 날짜에 의존하지 않는다. 실서버 대조 아님(live-dashboard-flow가 한다).
//
// 사용: npm run dashboard-check            결과: docs/dashboard-check/summary.md, 스크린샷 docs/screenshots/dashboard-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 정상 화면(네 영역 모두 success) / 영역별 상태(오류·권한 없음·없음 — 한 영역 실패가 나머지를 막지 않음)
//       각각 가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       키보드만으로: 기간 필터(라디오 → 방향키로 분기별, 이전 기간 버튼 Enter) 변경 → URL·조회 파라미터 반영.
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
const OUT = path.join(FRONTEND_DIR, 'docs/dashboard-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const FIXED_NOW = new Date('2026-12-09T03:00:00.000Z');
const ASOF = '2026-12-09T05:05:00.000Z';
const REGIONS = ['dashboard-pipeline', 'dashboard-close', 'dashboard-owners', 'dashboard-quotations'];

const PIPELINE = {
  asOf: ASOF,
  definition: '접근 가능한 열린 기회의 고유 건수와 예상 공급가액 합. 기준일은 예상 수주일.',
  periodFrom: '2026-12-01',
  periodTo: '2026-12-31',
  stages: [
    { stageId: 's1', stageKey: 'QUALIFY', label: '자격 확인', sortOrder: 10, count: 4, amounts: [{ currency: 'KRW', amount: '100000000' }] },
    { stageId: 's2', stageKey: 'PROPOSAL', label: '제안', sortOrder: 20, count: 5, amounts: [{ currency: 'KRW', amount: '200000000' }, { currency: 'USD', amount: '1200.50' }] },
    { stageId: 's3', stageKey: 'NEGOTIATION', label: '협상', sortOrder: 30, count: 2, amounts: [{ currency: 'KRW', amount: '81000000' }] },
  ],
  totalCount: 11,
  totalAmounts: [{ currency: 'KRW', amount: '381000000' }, { currency: 'USD', amount: '1200.50' }],
};
const CLOSE = {
  asOf: ASOF,
  definition: '기간 내 종료 시각 기준. 금액은 수락 견적의 공급가액. 재개된 실패는 제외.',
  periodFrom: '2026-12-01',
  periodTo: '2026-12-31',
  won: { count: 1, amounts: [{ currency: 'KRW', amount: '200000' }] },
  lost: { count: 1, amounts: [] },
  successRate: '0.5000',
  lostReasons: [{ codeId: 'c-1', code: 'PRICE', label: '가격', count: 1 }],
};
const OWNERS = {
  asOf: ASOF,
  definition: '종료 시 담당자 기준.',
  periodFrom: '2026-12-01',
  periodTo: '2026-12-31',
  owners: [
    { user: { id: 'u-1', name: '지은솔' }, wonCount: 3, wonAmounts: [{ currency: 'KRW', amount: '900000' }], openCount: 2 },
    { user: { id: 'u-2', name: '한민재' }, wonCount: 1, wonAmounts: [{ currency: 'KRW', amount: '100000' }], openCount: 0 },
  ],
};
const QUOTES = {
  asOf: ASOF,
  definition: '계보별 최신 개정의 상태별 건수(현재 시점, 기간 필터 적용 안 함).',
  statuses: [
    { status: 'DRAFT', count: 2 },
    { status: 'PENDING_APPROVAL', count: 1 },
    { status: 'APPROVED', count: 0 },
    { status: 'SENT', count: 3 },
    { status: 'ACCEPTED', count: 1 },
  ],
  totalCount: 7,
};
const BODIES = { 'pipeline-summary': PIPELINE, 'close-performance': CLOSE, 'owner-performance': OWNERS, 'quotation-summary': QUOTES };
const probl = (status, code) => ({ type: 'x', title: 'T', status, code, detail: null, traceId: TRACE, errors: [], related: [], nextAction: null });

/** scenario: ok | mixed(파이프라인 500·담당자 403·성공실패 없음) */
function reportsApi(scenario, log) {
  return async (route) => {
    const url = new URL(route.request().url());
    const key = url.pathname.split('/').pop();
    if (!(key in BODIES) || route.request().method() !== 'GET') return route.fallback();
    log?.push(`${key}?${url.searchParams.toString()}`);
    const reply = (status, body) => route.fulfill({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', headers: { 'X-Trace-Id': TRACE }, body: JSON.stringify(body) });
    if (scenario === 'mixed') {
      if (key === 'pipeline-summary') return reply(500, probl(500, 'INTERNAL_ERROR'));
      if (key === 'owner-performance') return reply(403, probl(403, 'FORBIDDEN'));
      if (key === 'close-performance') return reply(200, { ...CLOSE, won: { count: 0, amounts: [] }, lost: { count: 0, amounts: [] }, successRate: null, lostReasons: [] });
    }
    return reply(200, BODIES[key]);
  };
}

async function newPage(browser, theme, width, msgs, label, scenario = 'ok', log) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, locale: 'en-US' });
  await ctx.clock.setFixedTime(FIXED_NOW);
  await mockAuth(ctx, { role: 'SALES_MANAGER' });
  await ctx.route('**/api/v1/reports/**', reportsApi(scenario, log));
  await ctx.addInitScript(() => {
    try {
      sessionStorage.clear();
    } catch {
      /* 무시 */
    }
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    // 의도한 500·403 응답(영역별 상태 시나리오)이 브라우저가 남기는 '리소스 로드 실패' 줄은 제외 — 그 밖의 오류·경고는 모두 실패
    if (label.endsWith('mixed') && /Failed to load resource: the server responded with a status of (500|403)/.test(m.text())) return;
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

async function settled(page, want) {
  await page.waitForFunction(
    ([names, w]) => names.every((n) => document.querySelector(`[data-state-region="${n}"]`)?.getAttribute('data-state') === w[n]),
    [REGIONS, want],
  );
}

/** Tab으로 조건을 만족하는 요소에 닿을 때까지(최대 80번) */
async function tabTo(page, predicate) {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(predicate)) return true;
  }
  return false;
}

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-dashboard');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4811, strictPort: false, open: false }, logLevel: 'silent' });
  const base = `http://localhost:${server.config.preview.port}`;
  const browser = await chromium.launch();
  const msgs = [];
  const steps = [];
  const ALL_OK = Object.fromEntries(REGIONS.map((r) => [r, 'success']));
  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, theme, width, msgs, label);
        await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle' });
        await settled(page, ALL_OK);
        await page.mouse.move(2, 2);
        const h1 = await hscroll(page, `${label} 정상`);
        const n1 = await scan(page, `${label} 정상`);
        await page.screenshot({ path: path.join(SHOTS, `dashboard-${theme}-${width}.png`), fullPage: true });
        // 영역별 상태: 오류·권한 없음·없음이 섞여도 견적 현황은 그려진다
        await ctx.close();
        const m = await newPage(browser, theme, width, msgs, `${label} mixed`, 'mixed');
        await m.page.goto(`${base}/dashboard`, { waitUntil: 'networkidle' });
        await settled(m.page, { 'dashboard-pipeline': 'error', 'dashboard-close': 'empty', 'dashboard-owners': 'error', 'dashboard-quotations': 'success' });
        await m.page.mouse.move(2, 2);
        const h2 = await hscroll(m.page, `${label} 영역별 상태`);
        const n2 = await scan(m.page, `${label} 영역별 상태`);
        if (width === 1440 || width === 390) await m.page.screenshot({ path: path.join(SHOTS, `dashboard-states-${theme}-${width}.png`), fullPage: true });
        await m.ctx.close();
        rows.push(`| ${theme} | ${width} | ${h1 || h2 ? '있음' : '없음'} | ${n1}/${n2} |`);
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440)
    {
      const log = [];
      const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard', 'ok', log);
      await page.goto(`${base}/dashboard`, { waitUntil: 'networkidle' });
      await settled(page, ALL_OK);
      const first = log.filter((l) => l.startsWith('pipeline-summary')).at(-1);
      steps.push(`기본 조회(고정 시각 2026-12-09): ${first}`);
      if (!first?.includes('from=2026-12-01') || !first.includes('to=2026-12-31')) fail(`기본 기간이 이번 달이 아님: ${first}`);
      // 1. 이전 기간 버튼 — Tab + Enter
      const reachedPrev = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'period-prev');
      steps.push(`Tab으로 이전 기간 버튼 도달: ${reachedPrev}`);
      if (!reachedPrev) fail('키보드: 이전 기간 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-slot="period-label"]')?.textContent === '2026년 11월');
      await settled(page, ALL_OK);
      steps.push(`Enter → ${new URL(page.url()).search} / ${await page.locator('[data-slot="period-label"]').textContent()}`);
      const prev = log.filter((l) => l.startsWith('pipeline-summary')).at(-1);
      if (!prev?.includes('from=2026-11-01') || !prev.includes('to=2026-11-30')) fail(`이전 달 조회 파라미터 불일치: ${prev}`);
      const quoteCalls = log.filter((l) => l.startsWith('quotation-summary'));
      if (quoteCalls.some((l) => l.includes('from='))) fail('견적 현황 조회에 기간이 붙음');
      // 2. 기간 종류 라디오 — 방향키로 분기별
      await page.focus('[data-filter="period"] [role="radio"][aria-checked="true"]');
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.querySelector('[data-slot="period-label"]')?.textContent === '2026년 Q4분기' || document.querySelector('[data-slot="period-label"]')?.textContent?.includes('분기'));
      await settled(page, ALL_OK);
      const q = log.filter((l) => l.startsWith('close-performance')).at(-1);
      steps.push(`방향키 → ${new URL(page.url()).search} / ${await page.locator('[data-slot="period-label"]').textContent()} / ${q}`);
      if (!q?.includes('from=2026-10-01') || !q.includes('to=2026-12-31')) fail(`분기 조회 파라미터 불일치: ${q}`);
      // 3. 전체 → 단계 링크 생김
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.querySelector('[data-filter="period"] [aria-checked="true"]')?.textContent === '직접 입력');
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => document.querySelector('[data-filter="period"] [aria-checked="true"]')?.textContent === '전체');
      await settled(page, ALL_OK);
      const link = await page.locator('[data-slot="pipeline-stages"] a').first().getAttribute('href');
      steps.push(`전체 기간: 단계 링크 ${link}`);
      if (link !== '/opportunities?stage=s1') fail(`단계 링크 불일치: ${link}`);
      await page.screenshot({ path: path.join(SHOTS, 'dashboard-all-light-1440.png'), fullPage: true });
      await ctx.close();
    }

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# 대시보드 브라우저 확인 (V8-FE)', '', `실행 ${new Date().toISOString()}`, '', '가짜 응답(계약 2333c5c 기준, 고정 데이터·고정 시각) — 실서버 대조 아님.', '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(정상/영역별 상태) |', '|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    for (const m of msgs) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[dashboard-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[dashboard-check] 통과 — ${rows.length}개 조합, 결과 docs/dashboard-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
