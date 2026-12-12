/* global document */
// V9-FE 시스템 관리 브라우저 확인 — 운영 빌드를 따로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드는 없다: `/auth/me`는 mock-auth(운영 관리자), 관리 API는 이 스크립트의 가짜 응답(Playwright route). 값은 모두 가상.
//
// 사용: npm run admin-check            결과: docs/admin-check/summary.md, 스크린샷 docs/screenshots/admin-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 사용자 목록·서랍·등록 모달·역할 변경 모달·기업 설정·공통 코드(+편집 모달)·Audit Log 각각
//       가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       키보드만으로: 사용자 등록 → 역할 변경 → 비활성, 각 창을 닫은 뒤 초점 복귀.
// 비밀번호 칸이 채워진 장면은 `type=password`로 가려진 상태로만 찍는다(가상 값 — 실제 비밀번호처럼 보이지 않는 자리 표시 문자열).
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
const OUT = path.join(FRONTEND_DIR, 'docs/admin-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
const ID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const PW = 'x'.repeat(12); // 가상 자리 표시 값
const ROLES = [
  { code: 'ADMIN', name: '운영 관리자' },
  { code: 'SALES_MANAGER', name: '영업 관리자' },
  { code: 'SALES_REP', name: '영업 담당자' },
  { code: 'INTEGRATION_OPERATOR', name: '연동 운영자' },
];

const mkUser = (id, n, over = {}) => ({ id, email: `user${n}@example.invalid`, displayName: ['', '서하린', '다른 관리자', '지은솔', '한도윤'][n] ?? `사용자 ${n}`, status: 'ACTIVE', roles: ['SALES_REP'], lastLoginAt: '2026-12-01T01:30:00Z', createdAt: '2026-11-01T00:00:00Z', deactivatedAt: null, version: 1, ...over });
const mkVal = (n, over = {}) => ({ id: ID(30 + n), codeSetId: ID(20), code: `C${n}`, label: ['', '가격 이견', '경쟁사 선택', '예산 부족', '기타'][n] ?? `코드 ${n}`, isActive: n !== 3, isSystem: n === 1, requiresNote: n === 4, sortOrder: n * 10, version: 1, ...over });

function fakeApi() {
  // 로그인한 관리자 본인의 id는 mock-auth의 `u-admin`
  const users = [mkUser('u-admin', 1, { roles: ['ADMIN'] }), mkUser(ID(2), 2, { roles: ['ADMIN'] }), mkUser(ID(3), 3), mkUser(ID(4), 4, { roles: ['SALES_MANAGER'] }), mkUser(ID(5), 5, { status: 'INACTIVE', deactivatedAt: '2026-12-02T00:00:00Z' })];
  const values = [1, 2, 3, 4].map((n) => mkVal(n));
  const company = { id: ID(1), name: '데모 기업(가상)', baseCurrency: 'KRW', baseCurrencyMinorUnit: 0, timezone: 'Asia/Seoul', locale: 'ko-KR', settings: {}, version: 1 };
  const audit = [
    { id: ID(60), occurredAt: '2026-12-05T01:00:00Z', actor: { id: ID(2), name: '다른 관리자' }, actorType: 'USER', action: 'account.update', entityType: 'account', entityId: ID(70), changes: { name: ['가 회사', '나 회사'], businessEmail: ['***', '***'] }, reason: '등록번호 정정', requestRef: 'req-demo-0001', traceId: TRACE },
    { id: ID(61), occurredAt: '2026-12-04T05:20:00Z', actor: { id: 'u-admin', name: '서하린' }, actorType: 'USER', action: 'company_membership.update', entityType: 'company_membership', entityId: ID(71), changes: { roles: [['SALES_REP'], ['SALES_MANAGER']] }, reason: null, requestRef: null, traceId: TRACE },
  ];
  const problemBody = (status, code, extra = {}) => ({ type: 'x', title: 'T', status, code, detail: null, traceId: TRACE, errors: [], related: [], nextAction: null, ...extra });
  const actionsOf = (u) => {
    const self = u.id === 'u-admin';
    const adminCount = users.filter((x) => x.status === 'ACTIVE' && x.roles.includes('ADMIN')).length;
    const last = u.roles.includes('ADMIN') && adminCount <= 1;
    const guard = self ? 'SELF_CHANGE_FORBIDDEN' : last ? 'LAST_ADMIN_REQUIRED' : null;
    const a = (action, reason, ok) => ({ action, enabled: !reason && ok, reasonCode: reason ?? (ok ? null : 'INVALID_STATE_TRANSITION') });
    return [a('update', null, true), a('assign-roles', guard, true), a('deactivate', guard, u.status === 'ACTIVE'), a('reactivate', null, u.status === 'INACTIVE')];
  };
  const userOut = (u) => ({ ...u, availableActions: actionsOf(u) });
  return async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace('/api/v1', '');
    const method = req.method();
    const reply = (status, body, headers = {}) => route.fulfill({ status, contentType: status >= 400 ? 'application/problem+json' : 'application/json', headers: { 'X-Trace-Id': TRACE, ...headers }, body: body === null ? '' : JSON.stringify(body) });
    const body = () => JSON.parse(req.postData() ?? '{}');
    const ifMatch = req.headers()['if-match'];

    if (p === '/admin/roles') return reply(200, { items: ROLES });
    if (p === '/admin/users' && method === 'GET') {
      const st = url.searchParams.get('status');
      const role = url.searchParams.get('role');
      const q = url.searchParams.get('q');
      const items = users.filter((u) => (!st || u.status === st) && (!role || u.roles.includes(role)) && (!q || u.displayName.includes(q) || u.email.includes(q)));
      return reply(200, { items, page: 1, pageSize: Number(url.searchParams.get('pageSize') ?? 50), total: items.length });
    }
    if (p === '/admin/users' && method === 'POST') {
      const b = body();
      if (users.some((u) => u.email === b.email)) return reply(409, problemBody(409, 'EMAIL_ALREADY_REGISTERED'));
      const created = mkUser(ID(9), 9, { email: b.email, displayName: b.displayName, roles: b.roles, lastLoginAt: null });
      users.push(created);
      return reply(201, userOut(created), { ETag: '"1"' });
    }
    const um = /^\/admin\/users\/([^/]+)(\/roles|\/actions\/(deactivate|reactivate))?$/.exec(p);
    if (um) {
      const u = users.find((x) => x.id === um[1]);
      if (!u) return reply(404, problemBody(404, 'NOT_FOUND'));
      if (method === 'GET') return reply(200, userOut(u), { ETag: `"${u.version}"` });
      if (ifMatch !== `"${u.version}"`) return reply(412, problemBody(412, 'VERSION_CONFLICT', { currentVersion: u.version }));
      if (um[3]) u.status = um[3] === 'deactivate' ? 'INACTIVE' : 'ACTIVE';
      else if (um[2] === '/roles') u.roles = body().roles;
      else Object.assign(u, body());
      u.version += 1;
      return reply(200, userOut(u), { ETag: `"${u.version}"` });
    }
    if (p === '/admin/company') {
      const acts = [{ action: 'update', enabled: true, reasonCode: null }];
      if (method === 'GET') return reply(200, { ...company, availableActions: acts }, { ETag: `"${company.version}"` });
      Object.assign(company, body(), { version: company.version + 1 });
      return reply(200, { ...company, availableActions: acts }, { ETag: `"${company.version}"` });
    }
    if (p === '/admin/code-sets') return reply(200, { items: [{ id: ID(20), code: 'LOSS_REASON', name: '실패 사유', isSystem: true, valueCount: values.length }, { id: ID(21), code: 'INDUSTRY', name: '업종', isSystem: false, valueCount: 0 }] });
    const vm = /^\/admin\/code-sets\/([^/]+)\/values(?:\/([^/]+)(?:\/actions\/(activate|deactivate))?)?$/.exec(p);
    if (vm) {
      if (!vm[2]) {
        if (method === 'GET') return reply(200, { items: vm[1] === ID(20) ? values : [] });
        const created = mkVal(9, { ...body(), id: ID(39), codeSetId: vm[1], isSystem: false });
        values.push(created);
        return reply(201, { ...created, availableActions: [] }, { ETag: '"1"' });
      }
      const v = values.find((x) => x.id === vm[2]);
      if (!v) return reply(404, problemBody(404, 'NOT_FOUND'));
      const acts = [
        { action: 'update', enabled: true, reasonCode: null },
        { action: v.isActive ? 'deactivate' : 'activate', enabled: true, reasonCode: null },
        { action: 'delete', enabled: !v.isSystem, reasonCode: v.isSystem ? 'SYSTEM_CODE_PROTECTED' : null },
      ];
      if (method === 'GET') return reply(200, { ...v, availableActions: acts }, { ETag: `"${v.version}"` });
      if (ifMatch !== `"${v.version}"`) return reply(412, problemBody(412, 'VERSION_CONFLICT', { currentVersion: v.version }));
      if (method === 'DELETE') {
        values.splice(values.indexOf(v), 1);
        return route.fulfill({ status: 204 });
      }
      if (vm[3]) v.isActive = vm[3] === 'activate';
      else Object.assign(v, body());
      v.version += 1;
      return reply(200, { ...v, availableActions: acts }, { ETag: `"${v.version}"` });
    }
    if (p === '/audit-logs') {
      const cursor = url.searchParams.get('cursor');
      return reply(200, cursor ? { items: [], nextCursor: null } : { items: audit, nextCursor: 'cur-2' });
    }
    return reply(404, problemBody(404, 'NOT_FOUND'));
  };
}

async function newPage(browser, theme, width, msgs, label) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
  await mockAuth(ctx, { role: 'ADMIN' });
  const fake = fakeApi();
  // mock-auth의 기본 빈 응답보다 뒤에 등록해 이 화면 경로를 이 대역이 답한다
  await ctx.route(/\/api\/v1\/(admin\/(users|roles|company|code-sets)|audit-logs)/, fake);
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
    return a ? `${a.tagName.toLowerCase()}:${(a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 24)}` : 'none';
  });
}

async function tabTo(page, predicate) {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(predicate)) return true;
  }
  return false;
}

const dialogOpen = '[role="dialog"]:not([hidden])';

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-admin');
  await build({ root: FRONTEND_DIR, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4797, strictPort: false, open: false }, logLevel: 'silent' });
  const base = `http://localhost:${server.config.preview.port}`;
  const browser = await chromium.launch();
  const msgs = [];
  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const shot = (page, name) => (width === 1440 || width === 390 ? page.screenshot({ path: path.join(SHOTS, `admin-${name}-${theme}-${width}.png`) }) : null);
        const { ctx, page } = await newPage(browser, theme, width, msgs, label);
        const counts = [];
        let h = false;
        const step = async (name, ready) => {
          if (ready) await ready();
          await page.mouse.move(2, 2);
          h = (await hscroll(page, `${label} ${name}`)) || h;
          counts.push(await scan(page, `${label} ${name}`));
          await shot(page, name);
        };
        // 사용자 목록
        await page.goto(`${base}/admin/users`, { waitUntil: 'networkidle' });
        await step('users', () => page.waitForSelector('tr[data-row-id]'));
        // 서랍(다른 사용자) · 자기 자신(막힌 버튼 + 사유)
        await page.goto(`${base}/admin/users?user=${ID(3)}`, { waitUntil: 'networkidle' });
        await step('user-drawer', () => page.waitForSelector('.c-drawer [data-slot="email"]'));
        await page.goto(`${base}/admin/users?user=u-admin`, { waitUntil: 'networkidle' });
        await step('user-drawer-self', () => page.waitForSelector('.c-drawer [data-slot="email"]'));
        // 역할 변경 모달
        await page.goto(`${base}/admin/users?user=${ID(3)}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('.c-drawer [data-slot="email"]');
        await page.getByRole('button', { name: '역할 변경' }).click();
        await step('user-roles', async () => {
          await page.waitForSelector(`${dialogOpen} [data-role]`);
          await page.waitForTimeout(250);
        });
        // 등록 모달(비밀번호 칸은 가려진 채로 채운다)
        await page.goto(`${base}/admin/users`, { waitUntil: 'networkidle' });
        await page.getByRole('button', { name: /사용자 등록/ }).click();
        await step('user-create', async () => {
          await page.waitForSelector(`${dialogOpen} [data-role]`);
          await page.getByLabel(/이메일/).fill('new.person@example.invalid');
          await page.getByLabel(/표시명/).fill('새 사용자');
          await page.getByLabel(/초기 비밀번호/).fill(PW);
          await page.waitForTimeout(250);
        });
        // 기업 설정
        await page.goto(`${base}/admin/company`, { waitUntil: 'networkidle' });
        await step('company', () => page.waitForSelector('[data-state-region="company-settings"] input'));
        // 공통 코드 + 편집 모달
        await page.goto(`${base}/admin/codes`, { waitUntil: 'networkidle' });
        await step('codes', () => page.waitForSelector('[data-state-region="code-values"] tr[data-row-id]'));
        await page.getByRole('button', { name: '코드 편집: 가격 이견' }).click();
        await step('code-edit', async () => {
          await page.waitForSelector(`${dialogOpen} [data-slot="code-actions"] button`);
          await page.waitForTimeout(250);
        });
        // Audit Log
        await page.goto(`${base}/admin/audit-log`, { waitUntil: 'networkidle' });
        await step('audit', () => page.waitForSelector('tr[data-row-id]'));
        rows.push(`| ${theme} | ${width} | ${h ? '있음' : '없음'} | ${counts.join('/')} |`);
        await ctx.close();
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440): 등록 → 역할 변경 → 비활성
    const steps = [];
    const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard');
    await page.goto(`${base}/admin/users`, { waitUntil: 'networkidle' });
    await page.waitForSelector('tr[data-row-id]');
    const reached = await tabTo(page, () => (document.activeElement?.textContent ?? '').includes('사용자 등록'));
    steps.push(`Tab으로 사용자 등록 도달: ${reached}`);
    if (!reached) fail('키보드: 사용자 등록 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${dialogOpen} [data-role]`);
    steps.push(`등록 모달 첫 초점: ${await active(page)}`);
    await page.keyboard.type('keyboard.person@example.invalid');
    await page.keyboard.press('Tab');
    await page.keyboard.type('키보드 사용자');
    await page.keyboard.press('Tab');
    await page.keyboard.type(PW);
    const masked = await page.evaluate(() => document.activeElement?.getAttribute('type'));
    steps.push(`비밀번호 칸 type=${masked}`);
    if (masked !== 'password') fail('비밀번호 칸이 가려져 있지 않음');
    await page.screenshot({ path: path.join(SHOTS, 'admin-user-create-keyboard-light-1440.png') });
    await page.getByRole('checkbox', { name: '영업 담당자' }).focus();
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: '등록', exact: true }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector(dialogOpen + ' [data-role]', { state: 'detached' });
    await page.waitForSelector('.c-drawer [data-slot="email"]');
    const empty = await page.evaluate(() => [...document.querySelectorAll('input[type="password"]')].every((i) => i.value === ''));
    steps.push(`등록 성공 → 서랍 열림, 남은 비밀번호 입력 칸 비어 있음: ${empty}`);
    // 역할 변경
    const r1 = await tabTo(page, () => (document.activeElement?.textContent ?? '').trim() === '역할 변경');
    steps.push(`Tab으로 역할 변경 도달: ${r1}`);
    if (!r1) fail('키보드: 역할 변경 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${dialogOpen} [data-role]`);
    await page.waitForTimeout(250);
    const notice = await page.locator('[data-slot="roles-session-notice"]').textContent();
    steps.push(`역할 변경 안내: "${notice}"`);
    await page.getByRole('checkbox', { name: '영업 관리자' }).focus();
    await page.keyboard.press('Space');
    await page.getByRole('button', { name: '역할 변경' }).last().focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector(`${dialogOpen} [data-role]`, { state: 'detached' });
    const afterRoles = await active(page);
    steps.push(`역할 변경 뒤 초점: ${afterRoles}`);
    if (!afterRoles.includes('역할 변경')) fail(`키보드: 역할 변경 창을 닫은 뒤 초점 복귀 실패(${afterRoles})`);
    // 비활성
    const r2 = await tabTo(page, () => (document.activeElement?.textContent ?? '').trim() === '비활성');
    if (!r2) fail('키보드: 비활성 버튼에 닿지 못함');
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"][aria-labelledby]:has-text("비활성으로 바꿉니다")');
    steps.push(`비활성 확인 창 첫 초점: ${await active(page)}`);
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]:has-text("비활성으로 바꿉니다")', { state: 'detached' });
    const back = await active(page);
    steps.push(`취소 뒤 초점: ${back}`);
    if (!back.includes('비활성')) fail(`키보드: 확인 창을 닫은 뒤 초점 복귀 실패(${back})`);
    await page.keyboard.press('Enter');
    await page.waitForSelector('[role="dialog"]:has-text("비활성으로 바꿉니다")');
    await page.getByRole('button', { name: '비활성으로 바꾸기' }).focus();
    await page.keyboard.press('Enter');
    await page.waitForSelector('.c-drawer .p-chip.gray:has-text("비활성")');
    await page.waitForTimeout(150);
    const settled = await active(page);
    const inFooter = await page.evaluate(() => !!document.activeElement?.closest('.c-drawer-f'));
    steps.push(`비활성 전환 뒤 초점: ${settled}`);
    if (!inFooter || settled.includes('비활성')) fail(`키보드: 비활성 전환 뒤 초점이 서랍의 다음 행위가 아님(${settled})`);
    await ctx.close();

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# 시스템 관리 브라우저 확인 (V9-FE)', '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(사용자/서랍/본인 서랍/역할/등록/기업/코드/코드편집/Audit) |', '|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    for (const m of msgs) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[admin-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[admin-check] 통과 — ${rows.length}개 조합, 결과 docs/admin-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
