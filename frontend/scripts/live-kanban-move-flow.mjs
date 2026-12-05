// V3-FE-b 실서버 브라우저 대조 — Kanban 단계 이동(드래그·`⋯` 메뉴). 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙는다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 사용자, CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5199"]')
//   CRM_DEV_API=http://127.0.0.1:18193 CRM_LIVE_REP_EMAIL=… CRM_LIVE_USER_PASSWORD=… npm run live-kanban-move-flow
//
// 흐름: 영업 담당자 로그인(UI) → 고객·영업기회 4건을 API로 시드 → Kanban(?view=kanban)에서 **실제 마우스 드래그**
//   ① 전진 → 이동·토스트·열 머리 건수·합계가 stage-summary와 같다  ② 단계 건너뛰기(서버 동작을 그대로 기록)
//   ③ 역행 → 사유 다이얼로그 → 취소(원위치) / 확인(이동, 단계 이력에 사유)  ④ 성공으로는 옮길 수 없음(열 없음)
//   ⑤ 메뉴(키보드)의 실패 처리 → 사유 모달 → 실패  ⑥ 390폭 메뉴 이동
// 결과: docs/opportunity-check/live-kanban-move.md, 스크린샷 docs/screenshots/v3feb-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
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
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5199);
if (!PASS) throw new Error('CRM_LIVE_USER_PASSWORD가 필요하다(환경 변수로만 받는다)');

const steps = [];
const consoleMsgs = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));
let loggedIn = false;
const tag = Date.now().toString(36);
const N = (s) => `${s} ${tag}`;

const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `v3feb-live-${name}.png`) });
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

async function stageOf(page, id) {
  const r = await api(page, 'GET', `/opportunities/${id}`);
  return { status: r.body.status, stage: r.body.stage?.label, version: r.body.version, body: r.body };
}
const colOf = (page, id) => page.evaluate((i) => document.querySelector(`.c-kcard[data-card-id="${i}"]`)?.closest('.c-kcol')?.querySelector('.c-kl1')?.textContent?.replace(/\s*\d+건\s*$/, '').trim() ?? null, id);
const headers = (page) => page.evaluate(() => [...document.querySelectorAll('.c-kcol')].map((c) => ({ stage: c.querySelector('.c-kl1').childNodes[0].textContent.trim(), count: c.querySelector('.c-kn').textContent, sum: c.querySelector('.c-ksum').textContent })));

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
      if (/status of 412/.test(m.text())) return; // 412 시험이 일부러 낸 것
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

    // ---- 시드(API): 단계 목록·고객·영업기회 4건
    const stagesRes = await api(page, 'GET', '/pipeline-stages');
    const stages = [...stagesRes.body.items].sort((a, b) => a.sortOrder - b.sortOrder);
    const open = stages.filter((s) => s.category === 'OPEN' && s.isActive);
    ok(`단계(서버): ${stages.map((s) => `${s.label}(${s.category})`).join(' → ')}`);
    const acc = await api(page, 'POST', '/accounts', { name: N('Kanban 대조 고객') });
    check(acc.status === 201, '대조용 고객 시드(201)');
    const mk = async (name, amount) => {
      const r = await api(page, 'POST', '/opportunities', { name: N(name), accountId: acc.body.id, expectedAmount: { currency: 'KRW', amount } });
      if (r.status !== 201) throw new Error(`영업기회 시드 실패 ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
      return r.body;
    };
    const A = await mk('드래그 전진', '10000000');
    const B = await mk('드래그 건너뛰기', '20000000');
    const C = await mk('드래그 역행', '30000000');
    const D = await mk('메뉴 실패', '40000000');
    // C를 둘째 단계로 미리 옮겨 둔다(역행 시험용)
    const mv = await api(page, 'POST', `/opportunities/${C.id}/actions/change-stage`, { stageId: open[1].id }, { 'If-Match': C.version ? `"${C.version}"` : undefined });
    check(mv.status === 200, `시드: '드래그 역행'을 '${open[1].label}'로(API ${mv.status})`);

    await page.goto(`${base}/opportunities?view=kanban`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-card-link]');
    await page.waitForFunction(() => !document.querySelector('[data-state-region="kanban-column"][data-state="loading"]'));
    const cols = await headers(page);
    check(cols.length === open.length && cols.every((c) => !c.stage.includes('성공') && !c.stage.includes('실패')), `열 = 진행 단계만 ${cols.map((c) => c.stage).join(' | ')} — 성공·실패 열 없음`);
    const bw = await page.evaluate(() => {
      const b = document.querySelector('.c-board').getBoundingClientRect();
      const l = [...document.querySelectorAll('.c-kcol')].pop().getBoundingClientRect();
      return { gap: Math.round(b.right - l.right), hs: document.documentElement.scrollWidth > document.documentElement.clientWidth };
    });
    check(bw.gap <= 2 && !bw.hs, `열이 폭을 채움(오른쪽 여백 ${bw.gap}px, 페이지 가로 스크롤 ${bw.hs ? '있음' : '없음'})`);
    await shot(page, '1-board-1440');

    const card = (id) => page.locator(`.c-kcard[data-card-id="${id}"]`);
    const col = (label) => page.locator('.c-kcol').filter({ has: page.locator('.c-kl1', { hasText: label }) });

    // ① 전진 드래그(실제 마우스)
    const before = await headers(page);
    await card(A.id).hover();
    await page.mouse.down();
    const tb = await col(open[1].label).boundingBox();
    await page.mouse.move(tb.x + tb.width / 2, tb.y + 220, { steps: 10 });
    await shot(page, '2-dragging');
    await page.mouse.up();
    await page.waitForSelector('.p-toast');
    const toast1 = await page.locator('.p-toast').first().textContent();
    check(toast1.includes(`'${N('드래그 전진')}' 기회를 '${open[1].label}' 단계로 이동했습니다.`), `① 전진 드래그: 토스트 "${toast1}"`);
    await page.waitForFunction(([id, label]) => document.querySelector(`.c-kcard[data-card-id="${id}"]`)?.closest('.c-kcol')?.querySelector('.c-kl1')?.textContent?.startsWith(label), [A.id, open[1].label]);
    const srv1 = await stageOf(page, A.id);
    check(srv1.stage === open[1].label, `① 서버 단계 = ${srv1.stage}`);
    await page.waitForTimeout(800);
    const after = await headers(page);
    const summary = await api(page, 'GET', '/opportunities/stage-summary?status=OPEN');
    const sumOk = summary.body.items.filter((it) => it.stage.category === 'OPEN' || it.count > 0).every((it) => after.find((h) => h.stage === it.stage.label)?.count === `${it.count}건`);
    check(sumOk, `① 열 머리 건수가 서버 stage-summary와 같다: ${after.map((h) => `${h.stage} ${h.count}`).join(', ')} (전: ${before.map((h) => `${h.stage} ${h.count}`).join(', ')})`);
    await shot(page, '3-forward-done');

    // ② 단계 건너뛰기: 첫 단계 → 마지막 진행 단계
    if (open.length >= 3) {
      const last = open[open.length - 1];
      await card(B.id).dragTo(col(last.label));
      await page.waitForTimeout(1500);
      const srv2 = await stageOf(page, B.id);
      const toastTxt = (await page.locator('.p-toast').first().textContent().catch(() => '')) ?? '';
      const moved = srv2.stage === last.label;
      const uiCol = await colOf(page, B.id);
      check(uiCol === srv2.stage, `② 건너뛰기('${open[0].label}' → '${last.label}'): 서버 ${moved ? '허용' : '거부'} · 서버 단계 '${srv2.stage}' = 화면 열 '${uiCol}' · 토스트 "${toastTxt}"`);
      await shot(page, '4-skip');
    } else {
      ok('② 건너뛰기: 진행 단계가 2개뿐이라 해당 없음');
    }

    // ③ 역행: 취소 → 원위치, 확인 → 이동
    const cBefore = await stageOf(page, C.id);
    await card(C.id).dragTo(col(open[0].label));
    const dlg = page.getByRole('dialog', { name: '이전 단계로 되돌립니다.' });
    await dlg.waitFor();
    await shot(page, '5-backward-dialog');
    check(await dlg.getByRole('button', { name: '이동' }).isDisabled(), '③ 역행: 사유 없으면 이동 비활성');
    await dlg.getByRole('button', { name: '취소' }).click();
    await dlg.waitFor({ state: 'detached' });
    const cAfterCancel = await stageOf(page, C.id);
    check((await colOf(page, C.id)) === cBefore.stage && cAfterCancel.version === cBefore.version, `③ 취소: 카드 원위치('${await colOf(page, C.id)}'), 서버 version 그대로 ${cAfterCancel.version}`);
    check(await page.evaluate((i) => document.activeElement?.getAttribute('data-focus-key') === `card-menu-${i}`, C.id), '③ 취소 뒤 초점 = 그 카드의 메뉴 버튼');
    await card(C.id).dragTo(col(open[0].label));
    await dlg.waitFor();
    await dlg.getByLabel(/역행 사유/).fill('고객 요구 재확인(실서버 대조)');
    await dlg.getByRole('button', { name: '이동' }).click();
    await dlg.waitFor({ state: 'detached' });
    await page.waitForFunction(([id, label]) => document.querySelector(`.c-kcard[data-card-id="${id}"]`)?.closest('.c-kcol')?.querySelector('.c-kl1')?.textContent?.startsWith(label), [C.id, open[0].label]);
    const cAfter = await stageOf(page, C.id);
    check(cAfter.stage === open[0].label, `③ 확인: 서버 단계 '${cAfter.stage}'`);
    const hist = await api(page, 'GET', `/opportunities/${C.id}/stage-history`);
    check(hist.body.items.some((h) => h.reason === '고객 요구 재확인(실서버 대조)'), '③ 단계 이력에 역행 사유가 남음');
    await shot(page, '6-backward-done');

    // ④ 성공으로는 옮길 수 없음 — 열이 없다
    const labels = await page.locator('.c-kcol-h .c-kl1').allTextContents();
    check(labels.every((l) => !/성공|수주|실패|실주/.test(l)), `④ 성공·실패 열이 없어 놓을 곳이 없다: ${labels.map((l) => l.replace(/\s+/g, ' ').trim()).join(' | ')}`);
    await card(D.id).hover();
    await page.mouse.down();
    const bb = await page.locator('.c-board').boundingBox();
    await page.mouse.move(bb.x + bb.width + 40, bb.y + 200, { steps: 6 }); // 보드 밖(성공 영역 없음)
    await shot(page, '7-no-won-target');
    await page.mouse.up();
    await page.waitForTimeout(600);
    check((await stageOf(page, D.id)).status === 'OPEN', '④ 보드 밖에 놓아도 변화 없음(서버 OPEN)');

    // ⑤ 메뉴(키보드): 실패 처리
    await page.locator(`button[aria-label="${N('메뉴 실패')} 이동 메뉴"]`).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitem' && !document.activeElement.disabled);
    const items = await page.getByRole('menuitem').allTextContents();
    ok(`⑤ 메뉴 항목: ${items.map((t) => t.replace(/\s+/g, ' ').trim()).join(' | ')}`);
    await shot(page, '8-menu');
    await page.getByRole('menuitem', { name: '실패 처리' }).focus();
    await page.keyboard.press('Enter');
    const lose = page.getByRole('dialog', { name: /실패 처리합니다/ });
    await lose.getByLabel('실패 사유').waitFor();
    await page.waitForFunction(() => (document.querySelector('select[name="lossReasonCode"]')?.options.length ?? 0) > 1);
    const opts = await lose.getByLabel('실패 사유').locator('option').allTextContents();
    await lose.getByLabel('실패 사유').selectOption({ index: 1 });
    await shot(page, '9-lose-dialog');
    const needsNote = await lose.getByRole('button', { name: '실패 처리' }).isDisabled();
    if (needsNote) await lose.getByLabel('메모').fill('대조 메모');
    await lose.getByRole('button', { name: '실패 처리' }).click();
    await lose.waitFor({ state: 'detached' });
    await page.waitForFunction((i) => !document.querySelector(`.c-kcard[data-card-id="${i}"]`), D.id);
    const dSrv = await stageOf(page, D.id);
    check(dSrv.status === 'LOST', `⑤ 실패 처리: 서버 status=${dSrv.status}, 사유 ${dSrv.body.lossReason?.label} (선택지 ${opts.length - 1}개)`);
    await shot(page, '10-lost-done');

    // 서버 거부(412): 다른 사용자가 먼저 고친 상황 — 상세 캐시 뒤에 PATCH로 version을 올린다
    await page.locator(`.c-kcard[data-card-id="${A.id}"] button.c-kmenu`).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'menuitem' && !document.activeElement.disabled);
    await page.keyboard.press('Escape');
    const cur = await stageOf(page, A.id);
    const patch = await api(page, 'PATCH', `/opportunities/${A.id}`, { name: `${N('드래그 전진')} (수정)` }, { 'If-Match': cur.version != null ? `"${cur.version}"` : '' });
    ok(`412 시험 준비: 다른 곳에서 먼저 수정(PATCH ${patch.status})`);
    await card(A.id).dragTo(col(open[open.length - 1].label));
    await page.waitForTimeout(1200);
    const errToast = await page.locator('.p-toast[data-tone="error"]').first().textContent().catch(() => null);
    const aCol = await colOf(page, A.id);
    const aSrv = await stageOf(page, A.id);
    check(aCol === aSrv.stage, `412 시험: 화면 열 '${aCol}' = 서버 단계 '${aSrv.stage}' · 오류 토스트 ${errToast ? `"${errToast}"` : '없음(서버가 허용)'}`);
    if (errToast) await shot(page, '11-error-toast');

    // ⑥ 390폭 메뉴 이동
    await page.setViewportSize({ width: 390, height: 900 });
    await page.waitForTimeout(300);
    const first = open[0].label;
    const target = await page.evaluate(() => [...document.querySelectorAll('.c-kcard')].map((c) => ({ id: c.dataset.cardId, name: c.querySelector('a').textContent })).filter((c) => c.name.startsWith('드래그 역행'))[0]);
    await page.locator(`.c-kcard[data-card-id="${target.id}"] button.c-kmenu`).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[role="menuitem"]')].some((x) => !x.disabled));
    await shot(page, '12-menu-390');
    await page.getByRole('menuitem', { name: new RegExp(`'${open[1].label}'.으.로 이동`) }).click();
    await page.waitForFunction(([id, label]) => document.querySelector(`.c-kcard[data-card-id="${id}"]`)?.closest('.c-kcol')?.querySelector('.c-kl1')?.textContent?.startsWith(label), [target.id, open[1].label]);
    const t390 = await stageOf(page, target.id);
    check(t390.stage === open[1].label && !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)), `⑥ 390폭 메뉴 이동: 서버 '${t390.stage}', 페이지 가로 스크롤 없음 (시작 단계 '${first}')`);
    await shot(page, '13-390-done');

    await ctx.close();
  } finally {
    await browser.close();
    await server.close();
  }

  const failed = steps.filter((s) => !s.ok);
  const L = ['# V3-FE-b Kanban 단계 이동 — 실서버 브라우저 확인', '', '- 실행: `npm run live-kanban-move-flow` (개발 서버 프록시 → 실제 백엔드, Playwright 실제 마우스 드래그·키보드). 비밀번호는 환경 변수로만 받는다.', `- 결과: ${failed.length ? `**실패 ${failed.length}건**` : '**통과**'} · 단계 ${steps.length}개 · 콘솔 오류·경고 ${consoleMsgs.length}건`, '', '## 단계', ''];
  for (const s of steps) L.push(`- ${s.ok ? '✓' : '**✗**'} ${s.text.replace(/\n/g, ' ')}`);
  L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${c.replace(/\n/g, ' ')}`).join('\n') : '- 오류·경고 0건');
  writeFileSync(path.join(OUT, 'live-kanban-move.md'), L.join('\n') + '\n');
  console.log(L.slice(0, 4).join('\n'));
  if (failed.length) {
    console.error(failed.map((f) => f.text).join('\n'));
    process.exitCode = 1;
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
