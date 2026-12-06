/* global document -- page.evaluate 안의 브라우저 코드가 쓴다 */
// V3-FE-d 실서버 브라우저 대조 — 영업기회 테이블 행 `⋯` 단계 이동 + 보관 고객의 빈 활동 탭 문구. 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙는다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 사용자, CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5198"]')
//   CRM_DEV_API=http://127.0.0.1:18193 CRM_LIVE_REP_EMAIL=… CRM_LIVE_USER_PASSWORD=… CRM_FLOW_PORT=5198 npm run live-row-move-flow
//
// 흐름: 영업 담당자 로그인(UI) → 고객·영업기회 4건을 API로 시드 → 테이블(`?q=<표식>`)에서
//   ① 행 ⋯ → 다음 단계 → 토스트 · 단계 칸 · 서버 단계  ② 행 ⋯ → 역행 → 사유 → 이동(단계 이력에 사유)
//   ③ 행 ⋯ → 실패 처리 → 진행 중 목록에서 행이 빠지고 초점이 다음 행의 ⋯  ④ 보관 고객 상세의 빈 활동 탭 문구
// 결과: docs/opportunity-check/live-row-move.md, 스크린샷 docs/screenshots/v3fed-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(FRONTEND_DIR, 'docs/opportunity-check');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

process.env.CRM_DEV_API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
const REP = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5198);
if (!PASS) throw new Error('CRM_LIVE_USER_PASSWORD가 필요하다(환경 변수로만 받는다)');

const steps = [];
const consoleMsgs = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));
let loggedIn = false;
const tag = Date.now().toString(36);
const N = (s) => `${s} ${tag}`;

const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `v3fed-live-${name}.png`) });
const api = (page, method, p, body, headers = {}) =>
  page.evaluate(
    async ([method, p, body, headers]) => {
      const me = await (await fetch('/api/v1/auth/me')).json();
      const res = await fetch(`/api/v1${p}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken, 'Idempotency-Key': crypto.randomUUID(), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, etag: res.headers.get('etag'), body: await res.json().catch(() => null) };
    },
    [method, p, body, headers],
  );

async function srv(page, id) {
  const r = await api(page, 'GET', `/opportunities/${id}`);
  return { status: r.body.status, stage: r.body.stage?.label, version: r.body.version, body: r.body };
}
const focusKey = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-focus-key') ?? null);
const menuReady = (page) => page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => !x.disabled));

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (!loggedIn) return; // 로그인 전 /auth/me 401은 정상
      if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
    });
    page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));

    await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
    await page.getByLabel('이메일').fill(REP);
    await page.getByLabel('비밀번호').fill(PASS);
    await page.getByRole('button', { name: '로그인' }).click();
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    loggedIn = true;
    ok('영업 담당자 로그인(UI) 성공');

    // ---- 시드(API)
    const stagesRes = await api(page, 'GET', '/pipeline-stages');
    const stages = [...stagesRes.body.items].sort((a, b) => a.sortOrder - b.sortOrder);
    const open = stages.filter((s) => s.category === 'OPEN' && s.isActive);
    ok(`단계(서버): ${stages.map((s) => `${s.label}(${s.category})`).join(' → ')}`);
    const acc = await api(page, 'POST', '/accounts', { name: N('행 메뉴 대조 고객') });
    check(acc.status === 201, '대조용 고객 시드(201)');
    const mk = async (name, amount) => {
      const r = await api(page, 'POST', '/opportunities', { name: N(name), accountId: acc.body.id, expectedAmount: { currency: 'KRW', amount } });
      if (r.status !== 201) throw new Error(`영업기회 시드 실패 ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
      return r.body;
    };
    // 목록은 수정일 최신순 — 나중에 만든 것이 위. 실패 처리할 행(E)의 "다음 행"이 남은 행(F)이 되도록 F를 먼저 만든다
    await mk('행 다음', '10000000');
    const E = await mk('행 실패', '40000000');
    const C = await mk('행 역행', '30000000');
    const A = await mk('행 전진', '20000000');
    const mv = await api(page, 'POST', `/opportunities/${C.id}/actions/change-stage`, { stageId: open[1].id }, { 'If-Match': `"${C.version}"` });
    check(mv.status === 200, `시드: '행 역행'을 '${open[1].label}'로(API ${mv.status})`);

    await page.goto(`${base}/opportunities?q=${encodeURIComponent(tag)}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('tr[data-row-id]');
    const ids = await page.evaluate(() => [...document.querySelectorAll('tr[data-row-id]')].map((r) => r.dataset.rowId));
    check(ids.length === 4, `표식 검색: 행 ${ids.length}건`);
    const menuBtn = (name) => page.locator(`button[aria-label="${N(name)} 이동 메뉴"]`);

    // ① 전진
    await menuBtn('행 전진').click();
    await menuReady(page);
    const items = (await page.getByRole('menuitem').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
    ok(`① 메뉴 항목: ${items.join(' | ')}`);
    await shot(page, '1-row-menu');
    await page.getByRole('menuitem', { name: new RegExp(`'${open[1].label}'.으.로 이동`) }).click();
    await page.waitForSelector('.p-toast');
    const t1 = await page.locator('.p-toast').first().textContent();
    check(t1.includes(`'${N('행 전진')}' 기회를 '${open[1].label}' 단계로 이동했습니다.`), `① 전진: 토스트 "${t1}"`);
    await page.waitForFunction(([id, label]) => document.querySelector(`tr[data-row-id="${id}"]`)?.textContent?.includes(label), [A.id, open[1].label]);
    const s1 = await srv(page, A.id);
    check(s1.stage === open[1].label, `① 서버 단계 = ${s1.stage}, 단계 칸 = 서버 값`);
    check((await focusKey(page)) === `more-${A.id}`, `① 초점 = 그 행의 ⋯ (${await focusKey(page)})`);

    // ② 역행
    await menuBtn('행 역행').click();
    await menuReady(page);
    await page.getByRole('menuitem', { name: new RegExp(`'${open[0].label}'.으.로 이동`) }).click();
    const dlg = page.getByRole('dialog', { name: '이전 단계로 되돌립니다.' });
    await dlg.waitFor();
    await dlg.getByRole('button', { name: '취소' }).click();
    await dlg.waitFor({ state: 'detached' });
    const c0 = await srv(page, C.id);
    check(c0.stage === open[1].label && (await focusKey(page)) === `more-${C.id}`, `② 취소: 서버 단계 그대로 '${c0.stage}', 초점 ${await focusKey(page)}`);
    await menuBtn('행 역행').click();
    await menuReady(page);
    await page.getByRole('menuitem', { name: new RegExp(`'${open[0].label}'.으.로 이동`) }).click();
    await dlg.waitFor();
    await dlg.getByLabel(/역행 사유/).fill('고객 요구 재확인(행 메뉴 실서버 대조)');
    await dlg.getByRole('button', { name: '이동' }).click();
    await dlg.waitFor({ state: 'detached' });
    await page.waitForFunction(([id, label]) => document.querySelector(`tr[data-row-id="${id}"]`)?.textContent?.includes(label), [C.id, open[0].label]);
    const c1 = await srv(page, C.id);
    check(c1.stage === open[0].label, `② 확인: 서버 단계 '${c1.stage}'`);
    const hist = await api(page, 'GET', `/opportunities/${C.id}/stage-history`);
    check(hist.body.items.some((h) => h.reason === '고객 요구 재확인(행 메뉴 실서버 대조)'), '② 단계 이력에 역행 사유가 남음');
    await page.waitForFunction((k) => document.activeElement?.getAttribute('data-focus-key') === k, `more-${C.id}`).catch(() => {});
    check((await focusKey(page)) === `more-${C.id}`, `② 초점 = 그 행의 ⋯ (${await focusKey(page)})`);

    // ③ 실패 처리
    const orderBefore = await page.evaluate(() => [...document.querySelectorAll('tr[data-row-id]')].map((r) => r.dataset.rowId));
    const nextId = orderBefore[orderBefore.indexOf(E.id) + 1] ?? null;
    await menuBtn('행 실패').click();
    await menuReady(page);
    await page.getByRole('menuitem', { name: '실패 처리' }).click();
    const lose = page.getByRole('dialog', { name: /실패 처리합니다/ });
    await lose.getByLabel('실패 사유').waitFor();
    await page.waitForFunction(() => (document.querySelector('select[name="lossReasonCode"]')?.options.length ?? 0) > 1);
    await lose.getByLabel('실패 사유').selectOption({ index: 1 });
    if (await lose.getByRole('button', { name: '실패 처리' }).isDisabled()) await lose.getByLabel('메모').fill('대조 메모');
    await lose.getByRole('button', { name: '실패 처리' }).click();
    await lose.waitFor({ state: 'detached' });
    await page.waitForFunction((i) => !document.querySelector(`tr[data-row-id="${i}"]`), E.id);
    const e1 = await srv(page, E.id);
    check(e1.status === 'LOST', `③ 실패 처리: 서버 status=${e1.status}, 진행 중 목록에서 행이 빠짐`);
    if (nextId) await page.waitForFunction((k) => document.activeElement?.getAttribute('data-focus-key') === k, `more-${nextId}`, { timeout: 3000 }).catch(() => {});
    check(!!nextId && (await focusKey(page)) === `more-${nextId}`, `③ 초점 = 다음 행의 ⋯ (기대 more-${nextId}, 실제 ${await focusKey(page)})`);
    await shot(page, '2-lose-focus-next-row');

    // ④ 보관 고객의 빈 활동 탭
    const acc2 = await api(page, 'POST', '/accounts', { name: N('보관 대조 고객') });
    const cur = await api(page, 'GET', `/accounts/${acc2.body.id}`);
    const ar2 = await api(page, 'POST', `/accounts/${acc2.body.id}/actions/archive`, {}, { 'If-Match': `"${cur.body.version}"` });
    check(ar2.status === 200, `④ 보관 고객 시드(archive ${ar2.status})`);
    await page.goto(`${base}/accounts/${acc2.body.id}?tab=activity`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-state-region="activity-timeline"][data-state="empty"]');
    const body = await page.locator('[data-state-region="activity-timeline"]').textContent();
    const btnDisabled = await page.getByRole('button', { name: '＋ 활동 기록' }).getAttribute('aria-disabled');
    const reason = await page.locator('[data-slot="activity-card"]').getByText('보관된 고객입니다.').count();
    check(body.includes('기록된 활동이 없습니다.') && !body.includes('남겨보세요'), `④ 빈 활동 탭 문구: "${body.trim()}" (권유 없음)`);
    check(btnDisabled === 'true' && reason === 1, `④ ＋ 활동 기록 비활성(aria-disabled=${btnDisabled}), 사유 표시 ${reason}회`);
    await shot(page, '3-archived-empty-activity');

    // 활성 고객은 권유가 있다
    await page.goto(`${base}/accounts/${acc.body.id}?tab=activity`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-state-region="activity-timeline"]');
    const live = await page.locator('[data-state-region="activity-timeline"]').textContent();
    check(live.includes('남겨보세요'), `④ 기록 가능한 고객(빈 활동): 권유 문구 유지 — "${live.trim()}"`);

    await ctx.close();
  } finally {
    await browser.close();
    await server.close();
  }

  const failed = steps.filter((s) => !s.ok);
  const L = ['# V3-FE-d 테이블 행 `⋯` 단계 이동 + 보관 고객 빈 활동 탭 — 실서버 브라우저 확인', '', '- 실행: `npm run live-row-move-flow` (개발 서버 프록시 → 실제 백엔드, Playwright). 비밀번호는 환경 변수로만 받는다.', `- 결과: ${failed.length ? `**실패 ${failed.length}건**` : '**통과**'} · 단계 ${steps.length}개 · 콘솔 오류·경고 ${consoleMsgs.length}건`, '', '## 단계', ''];
  for (const s of steps) L.push(`- ${s.ok ? '✓' : '**✗**'} ${s.text.replace(/\n/g, ' ')}`);
  L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${c.replace(/\n/g, ' ')}`).join('\n') : '- 오류·경고 0건');
  writeFileSync(path.join(OUT, 'live-row-move.md'), L.join('\n') + '\n');
  console.log(L.slice(0, 4).join('\n'));
  if (failed.length || consoleMsgs.length) {
    console.error([...failed.map((f) => f.text), ...consoleMsgs].join('\n'));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
