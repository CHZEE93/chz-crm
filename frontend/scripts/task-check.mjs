// V4-FE-b Task 브라우저 확인 — 운영 빌드를 따로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드는 없다: `/auth/me`는 mock-auth(영업 담당자·영업 관리자), `/api/v1/tasks`·연결 검색·구성원 조회는 이 스크립트의 가짜 응답(Playwright route, 계약 de45e33 기준).
// 가짜 응답의 기한·지연·묶음은 **고정 데이터**다(현재 날짜에 의존하지 않는다) — 화면은 서버 값을 그대로 보여 준다.
// 실서버 대조는 하지 않는다(Backend 구현 병합 뒤 코디네이터가 따로).
//
// 사용: npm run task-check            결과: docs/task-check/summary.md, 스크린샷 docs/screenshots/task-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 목록·서랍(열린·종결)·등록 모달·취소 사유 창·기한 변경 창 각각 가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       키보드만으로: 신규 Task 등록 → (닫은 뒤 초점 복귀) → 완료 체크 → 확인 → 서랍 열기 → 취소(사유) → 서랍 닫기 → 초점 복귀.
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
const OUT = path.join(FRONTEND_DIR, 'docs/task-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

const ME = { id: 'u-eunsol', name: '지은솔' };
const OTHER = { id: 'u-minjae', name: '한민재' };
const MEMBERS = [
  { userId: 'u-eunsol', displayName: '지은솔', roles: [{ code: 'SALES_REP', name: '영업 담당자' }] },
  { userId: 'u-manager', displayName: '한도윤', roles: [{ code: 'SALES_MANAGER', name: '영업 관리자' }] },
  { userId: 'u-minjae', displayName: '한민재', roles: [{ code: 'SALES_REP', name: '영업 담당자' }] },
];
const OPP = { id: 'op-0412', name: '라인 증설', opportunityNumber: 'OP-0412' };
const ACC = { id: 'ac-1', name: '세림전자', accountNumber: 'AC-0001' };

function seed() {
  const base = { description: null, cancelReason: null, completedAt: null, createdAt: '2026-11-20T01:00:00.000Z', updatedAt: '2026-11-28T00:00:00.000Z', reopenedFromTaskId: null, version: 1, lead: null, opportunity: null, account: null };
  return [
    { ...base, id: 't-1', title: '견적 회신 확인', status: 'OPEN', dueAt: '2026-11-27T15:00:00Z', dueDate: '2026-11-27', dueDateOnly: true, isOverdue: true, dueBucket: 'OVERDUE', owner: ME, opportunity: OPP, account: ACC, description: '한빛정밀 견적 회신 확인' },
    { ...base, id: 't-2', title: '계약서 검토', status: 'OPEN', dueAt: '2026-11-28T05:30:00Z', dueDate: null, dueDateOnly: false, isOverdue: false, dueBucket: 'TODAY', owner: ME, lead: { id: 'ld-101', companyName: '한빛정밀' } },
    { ...base, id: 't-3', title: '방문 일정 확정(긴 제목을 가진 Task — 좁은 화면에서 줄바꿈이 되는지 확인)', status: 'OPEN', dueAt: '2026-11-30T15:00:00Z', dueDate: '2026-11-30', dueDateOnly: true, isOverdue: false, dueBucket: 'THIS_WEEK', owner: OTHER, account: { id: 'ac-2', name: '우진어패럴', accountNumber: 'AC-0002' } },
    { ...base, id: 't-4', title: '사양서 발송', status: 'OPEN', dueAt: '2026-12-10T15:00:00Z', dueDate: '2026-12-10', dueDateOnly: true, isOverdue: false, dueBucket: 'LATER', owner: ME, account: ACC },
    { ...base, id: 't-5', title: '샘플 출고 확인', status: 'DONE', dueAt: '2026-11-20T15:00:00Z', dueDate: '2026-11-20', dueDateOnly: true, isOverdue: false, dueBucket: null, owner: ME, completedAt: '2026-11-21T03:00:00.000Z', opportunity: OPP },
    { ...base, id: 't-6', title: '전시회 초대 연락', status: 'CANCELLED', dueAt: '2026-11-22T15:00:00Z', dueDate: '2026-11-22', dueDateOnly: true, isOverdue: false, dueBucket: null, owner: ME, cancelReason: '행사 취소' },
  ];
}

function fakeApi(role) {
  const tasks = seed();
  const me = role === 'SALES_MANAGER' ? { id: 'u-manager', name: '한도윤' } : ME;
  let seq = 100;
  const problemBody = (status, code, extra = {}) => ({ type: 'x', title: 'T', status, code, detail: null, traceId: TRACE, errors: [], related: [], nextAction: null, ...extra });
  const actions = (t) => {
    const closed = t.status !== 'OPEN';
    const a = ['update', 'complete', 'cancel', 'change-due', ...(role === 'SALES_MANAGER' ? ['reassign'] : [])];
    return a.map((action) => ({ action, enabled: !closed, reasonCode: closed ? 'TASK_CLOSED' : null }));
  };
  const detail = (t) => ({ ...t, availableActions: actions(t) });
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace('/api/v1', '');
    const method = req.method();
    const reply = (status, body, headers = {}) => route.fulfill({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', headers: { 'X-Trace-Id': TRACE, ...headers }, body: JSON.stringify(body) });
    if (p === '/lookups/assignable-members') return reply(200, { items: MEMBERS });
    if (p === '/opportunities') return reply(200, { items: [OPP], page: 1, pageSize: 20, total: 1 });
    if (p === '/leads') return reply(200, { items: [{ id: 'ld-101', companyName: '한빛정밀', contactName: '오세진' }], page: 1, pageSize: 20, total: 1 });
    if (p === '/accounts') return reply(200, { items: [ACC], page: 1, pageSize: 20, total: 1 });
    if (p === '/tasks' && method === 'GET') {
      const q = url.searchParams;
      let items = role === 'SALES_MANAGER' ? tasks : tasks.filter((t) => t.owner.id === me.id);
      const st = q.getAll('status');
      if (st.length) items = items.filter((t) => st.includes(t.status));
      const ow = q.getAll('ownerUserId');
      if (ow.length) items = items.filter((t) => ow.includes(t.owner.id));
      if (q.get('dueBucket')) items = items.filter((t) => t.dueBucket === q.get('dueBucket'));
      if (q.get('q')) items = items.filter((t) => t.title.includes(q.get('q')));
      items = [...items].sort((a, b) => (a.dueAt < b.dueAt ? -1 : a.dueAt > b.dueAt ? 1 : a.id < b.id ? -1 : 1));
      return reply(200, { items, page: 1, pageSize: 50, total: items.length });
    }
    if (p === '/tasks' && method === 'POST') {
      const body = JSON.parse(req.postData() ?? '{}');
      const exactlyOne = (body.dueDate ? 1 : 0) + (body.dueAt ? 1 : 0) === 1;
      if (!exactlyOne) return reply(422, problemBody(422, 'VALIDATION_ERROR', { errors: [{ field: 'dueDate', code: 'INVALID_VALUE', message: '기한을 입력해주세요.' }], nextAction: 'FIX_FIELDS' }));
      const t = { ...tasks[0], id: `t-${++seq}`, title: body.title, status: 'OPEN', version: 1, description: body.description ?? null, owner: me, opportunity: null, account: null, lead: null, dueDateOnly: !!body.dueDate, dueDate: body.dueDate ?? null, dueAt: body.dueDate ? `${body.dueDate}T15:00:00Z` : body.dueAt, isOverdue: false, dueBucket: 'LATER' };
      tasks.push(t);
      return reply(201, detail(t), { ETag: '"1"' });
    }
    const m = /^\/tasks\/([^/]+)(?:\/actions\/(complete|cancel|change-due|reassign))?$/.exec(p);
    if (!m) return reply(404, problemBody(404, 'NOT_FOUND'));
    const t = tasks.find((x) => x.id === m[1]);
    if (!t) return reply(404, problemBody(404, 'NOT_FOUND'));
    if (method === 'GET') return reply(200, detail(t), { ETag: `"${t.version}"` });
    if (req.headers()['if-match'] !== `"${t.version}"`) return reply(412, problemBody(412, 'VERSION_CONFLICT', { currentVersion: t.version }));
    if (t.status !== 'OPEN') return reply(409, problemBody(409, 'TASK_CLOSED', { nextAction: 'CREATE_FOLLOW_UP' }));
    const body = JSON.parse(req.postData() ?? '{}');
    if (m[2] === 'complete') Object.assign(t, { status: 'DONE', completedAt: '2026-11-28T06:00:00.000Z', isOverdue: false, dueBucket: null });
    else if (m[2] === 'cancel') {
      if (!String(body.reason ?? '').trim()) return reply(422, problemBody(422, 'VALIDATION_ERROR', { errors: [{ field: 'reason', code: 'REASON_REQUIRED', message: '취소 사유를 입력해주세요.' }] }));
      Object.assign(t, { status: 'CANCELLED', cancelReason: body.reason, isOverdue: false, dueBucket: null });
    } else if (m[2] === 'change-due') Object.assign(t, body.dueDate ? { dueDate: body.dueDate, dueDateOnly: true, dueAt: `${body.dueDate}T15:00:00Z` } : { dueDate: null, dueDateOnly: false, dueAt: body.dueAt });
    else if (m[2] === 'reassign') t.owner = MEMBERS.filter((x) => x.userId === body.ownerUserId).map((x) => ({ id: x.userId, name: x.displayName }))[0] ?? t.owner;
    else Object.assign(t, body);
    t.version += 1;
    return reply(200, detail(t), { ETag: `"${t.version}"` });
  };
}

async function newPage(browser, theme, width, msgs, label, role = 'SALES_REP') {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, locale: 'en-US' });
  await mockAuth(ctx, { role });
  const handler = fakeApi(role);
  const fake = async (route) => {
    try {
      await handler(route);
    } catch (e) {
      console.error('[task-check] 가짜 응답 오류', route.request().url(), e);
      await route.abort();
    }
  };
  await ctx.route('**/api/v1/tasks**', fake);
  await ctx.route('**/api/v1/lookups/**', fake);
  await ctx.route('**/api/v1/opportunities?**', fake);
  await ctx.route('**/api/v1/leads?**', fake);
  await ctx.route('**/api/v1/accounts?**', fake);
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
const noDialog = (page) => page.waitForSelector('[role="dialog"][aria-modal="true"]:not(.c-drawer)', { state: 'detached' });

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-task');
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
        const shot = width === 1440 || width === 390;
        const { ctx, page } = await newPage(browser, theme, width, msgs, label, 'SALES_MANAGER');
        // 목록(전체 범위 — 관리자: 지연·오늘·이번 주·이후가 모두 보인다)
        await page.goto(`${base}/tasks?scope=all`, { waitUntil: 'networkidle' });
        await page.waitForSelector('tr[data-row-id]');
        await page.mouse.move(2, 2);
        const h1 = await hscroll(page, `${label} 목록`);
        const n1 = await scan(page, `${label} 목록`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `task-list-${theme}-${width}.png`) });
        // 서랍(열린 Task)
        await page.goto(`${base}/tasks?scope=all&task=t-1`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.c-drawer [data-slot="due"]');
        await page.mouse.move(2, 2);
        const h2 = await hscroll(page, `${label} 서랍`);
        const n2 = await scan(page, `${label} 서랍`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `task-drawer-${theme}-${width}.png`) });
        // 취소 사유 창
        await page.getByRole('button', { name: 'Task 취소', exact: true }).click();
        await page.waitForSelector('[role="dialog"][aria-modal="true"] textarea');
        const h3 = await hscroll(page, `${label} 취소 창`);
        const n3 = await scan(page, `${label} 취소 창`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `task-cancel-${theme}-${width}.png`) });
        await page.keyboard.press('Escape');
        // 기한 변경 창
        await page.getByRole('button', { name: '기한 변경' }).click();
        await page.waitForSelector('[role="dialog"] input[type="date"], [role="dialog"] input[type="datetime-local"]');
        const h4 = await hscroll(page, `${label} 기한 변경 창`);
        const n4 = await scan(page, `${label} 기한 변경 창`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `task-due-${theme}-${width}.png`) });
        await page.keyboard.press('Escape');
        // 종결 Task 서랍
        await page.goto(`${base}/tasks?scope=all&status=done&task=t-5`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.c-drawer [data-slot="completed-at"]');
        const n5 = await scan(page, `${label} 완료 서랍`);
        if (width === 1440) await page.screenshot({ path: path.join(SHOTS, `task-drawer-done-${theme}-${width}.png`) });
        // 등록 모달
        await page.goto(`${base}/tasks`, { waitUntil: 'networkidle' });
        await page.getByRole('button', { name: /신규 Task/ }).click();
        await page.waitForSelector('[role="dialog"][aria-modal="true"] input');
        await page.waitForTimeout(250);
        const h6 = await hscroll(page, `${label} 등록 모달`);
        const n6 = await scan(page, `${label} 등록 모달`);
        if (shot) await page.screenshot({ path: path.join(SHOTS, `task-create-${theme}-${width}.png`) });
        await ctx.close();
        rows.push(`| ${theme} | ${width} | ${h1 || h2 || h3 || h4 || h6 ? '있음' : '없음'} | ${n1}/${n2}/${n3}/${n4}/${n5}/${n6} |`);
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440): 등록 → 완료 → 취소(사유)
    const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard');
    await page.goto(`${base}/tasks`, { waitUntil: 'networkidle' });
    await page.waitForSelector('tr[data-row-id]');
    steps.push(`열린 Task(내 할 일): ${await page.locator('tr[data-row-id]').count()}건`);
    // 1. 등록
    const reachedNew = await tabTo(page, () => document.activeElement?.textContent?.includes('신규 Task'));
    steps.push(`Tab으로 신규 Task 버튼 도달: ${reachedNew}`);
    if (!reachedNew) fail('키보드: 신규 Task 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"][aria-modal="true"] input');
    steps.push(`등록 창 첫 초점: ${await active(page)}`);
    await page.keyboard.type('키보드로 등록한 Task');
    const reachedDate = await tabTo(page, () => document.activeElement?.getAttribute('type') === 'date');
    if (!reachedDate) fail('키보드: 기한(날짜) 칸에 닿지 못함');
    await page.keyboard.type('12042026');
    const dateValue = await page.evaluate(() => document.activeElement?.value);
    steps.push(`기한 칸 입력값: ${dateValue}`);
    if (dateValue !== '2026-12-04') fail(`키보드: 기한 입력값 ${dateValue}`);
    const reachedSubmit = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'submit');
    if (!reachedSubmit) fail('키보드: 등록 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await noDialog(page);
    await page.waitForSelector('tr[data-row-id="t-101"]');
    const afterCreate = await active(page);
    steps.push(`등록 뒤 초점: ${afterCreate}`);
    if (!afterCreate.includes('신규 Task')) fail(`키보드: 등록 창을 닫은 뒤 초점 복귀 실패(${afterCreate})`);
    // 2. 완료(체크)
    const reachedCheck = await tabTo(page, () => document.activeElement?.getAttribute('aria-label') === '완료 처리: 키보드로 등록한 Task');
    steps.push(`Tab으로 완료 체크 도달: ${reachedCheck}`);
    if (!reachedCheck) fail('키보드: 완료 체크에 닿지 못함');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"][aria-modal="true"]');
    steps.push(`완료 확인 창 첫 초점: ${await active(page)}`);
    await page.screenshot({ path: path.join(SHOTS, 'task-complete-confirm-light-1440.png') });
    const reachedOk = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'complete-confirm');
    if (!reachedOk) fail('키보드: 완료 확인 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await noDialog(page);
    await page.waitForFunction(() => !document.querySelector('tr[data-row-id="t-101"]'));
    const afterComplete = await active(page);
    steps.push(`완료 뒤 초점: ${afterComplete}`);
    if (!afterComplete.startsWith('button:') || afterComplete.includes('body')) fail(`키보드: 완료 뒤 초점이 버튼이 아님(${afterComplete})`);
    // 3. 서랍 열기 → 취소(사유)
    const reachedLink = await tabTo(page, () => document.activeElement?.textContent === '사양서 발송');
    steps.push(`Tab으로 행 링크(사양서 발송) 도달: ${reachedLink}`);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.c-drawer [data-slot="due"]');
    steps.push(`서랍 열림 초점: ${await active(page)}`);
    const reachedCancel = await tabTo(page, () => document.activeElement?.textContent === 'Task 취소' && !!document.activeElement.closest('.c-drawer-f'));
    steps.push(`Tab으로 서랍의 취소 버튼 도달: ${reachedCancel}`);
    if (!reachedCancel) fail('키보드: 서랍의 취소 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"][aria-modal="true"] textarea');
    const reasonFocus = await active(page);
    steps.push(`취소 창 첫 초점: ${reasonFocus}`);
    if (!reasonFocus.startsWith('textarea')) fail(`키보드: 취소 창 첫 초점이 사유 칸이 아님(${reasonFocus})`);
    const disabledBefore = await page.locator('[data-action="cancel-confirm"]').isDisabled();
    steps.push(`사유 입력 전 확인 버튼 비활성: ${disabledBefore}`);
    if (!disabledBefore) fail('키보드: 사유 없이 취소 확인이 활성');
    await page.keyboard.type('고객 요청으로 중단');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const onConfirm = await page.evaluate(() => document.activeElement?.getAttribute('data-action'));
    if (onConfirm !== 'cancel-confirm') fail(`키보드: 취소 확인 버튼 초점 아님(${onConfirm})`);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.c-drawer [data-chip="status"]:has-text("취소")');
    const afterCancel = await active(page);
    steps.push(`취소 뒤 초점(서랍 안): ${afterCancel}`);
    const inDrawer = await page.evaluate(() => !!document.activeElement?.closest('.c-drawer'));
    if (!inDrawer) fail(`키보드: 취소 창을 닫은 뒤 초점이 서랍 안이 아님(${afterCancel})`);
    await page.screenshot({ path: path.join(SHOTS, 'task-cancelled-drawer-light-1440.png') });
    await page.keyboard.press('Escape');
    await page.waitForSelector('.c-drawer', { state: 'detached' });
    await page.waitForTimeout(100);
    const afterClose = await active(page);
    steps.push(`서랍 닫은 뒤 초점: ${afterClose}`);
    if (afterClose.startsWith('body') || afterClose === 'none') fail(`키보드: 서랍을 닫은 뒤 초점 복귀 실패(${afterClose})`);
    await ctx.close();

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# Task 브라우저 확인 (V4-FE-b)', '', `실행 ${new Date().toISOString()}`, '', '가짜 응답(계약 de45e33 기준, 고정 데이터) — 실서버 대조 아님.', '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(목록/서랍/취소 창/기한 변경 창/완료 서랍/등록 모달) |', '|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    for (const m of msgs) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[task-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[task-check] 통과 — ${rows.length}개 조합, 결과 docs/task-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
