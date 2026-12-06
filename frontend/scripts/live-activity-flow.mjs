/* global document -- page.evaluate 안의 브라우저 코드가 쓴다 */
// V4-FE 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 활동·Task 흐름을 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 사용자, CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5199"]')
//   CRM_DEV_API=http://127.0.0.1:18471 CRM_LIVE_REP_EMAIL=… CRM_LIVE_USER_PASSWORD=… npm run live-activity-flow
//
// 흐름: 영업 담당자 로그인(UI) → 고객사 상세에서 활동 기록(통화) → 메모 기록 → 타임라인·탭 건수 → 열린 Task 패널에서 Task 등록 → Task 목록의 내 할 일에서 완료
//       → 다른 Task `Task 취소`(사유) → 전환 완료 Lead 상세: 활동 기록은 되고 `＋ Task`는 막힘 → 종결된 Lead의 Task를 완료하며 후속 Task → 409 → 연결 바꾸기.
// 결과: docs/activity-check/live-flow.md, 스크린샷 docs/screenshots/v4fe-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(FRONTEND_DIR, 'docs/activity-check');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const REP = process.env.CRM_LIVE_REP_EMAIL;
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5199);
if (!REP || !PASS) throw new Error('CRM_LIVE_REP_EMAIL·CRM_LIVE_USER_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const httpErrors = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));

const tag = Date.now().toString(36);
const NAME = `활동흐름 ${tag}`;

async function login(page, base, email) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(PASS);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** 같은 출처 fetch(세션 쿠키·CSRF) — 시드용. 행위는 현재 버전을 읽어 If-Match로 보낸다 */
const call = (page, method, p, body, ifMatchFrom) =>
  page.evaluate(
    async ([method, p, body, ifMatchFrom]) => {
      const me = await (await fetch('/api/v1/auth/me')).json();
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken, 'Idempotency-Key': crypto.randomUUID() };
      if (ifMatchFrom) {
        const cur = await fetch(`/api/v1${ifMatchFrom}`);
        headers['If-Match'] = cur.headers.get('ETag');
      }
      const res = await fetch(`/api/v1${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    [method, p, body, ifMatchFrom],
  );

/** 9자리 무작위 + 끝 0 → 사업자등록번호 */
function regNo() {
  const n = String(Math.floor(Math.random() * 9e8) + 1e8);
  return `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5, 9)}0`;
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `v4fe-live-${name}.png`) });
}
async function waitToast(page, re) {
  await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-state-region="toast"]')?.textContent ?? ''), re.source, { timeout: 8000 });
}

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) httpErrors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));
  try {
    await login(page, base, REP);
    ok('영업 담당자 로그인(UI) 성공');

    // ------------------------------------------------------------ 시드(API): 고객·담당자, 전환 완료 Lead, 종결 직전 Lead의 Task
    const acc = await call(page, 'POST', '/accounts', { name: `${NAME} 고객` });
    check(acc.status === 201, '대조용 고객 시드(API 201)');
    const ct = await call(page, 'POST', '/contacts', { accountId: acc.body.id, name: `${NAME} 담당자` });
    check(ct.status === 201, '대조용 담당자 시드(API 201)');
    const me = await page.evaluate(async () => (await (await fetch('/api/v1/auth/me')).json()).user.id);
    async function qualifiedLead(name) {
      const l = await call(page, 'POST', '/leads', { companyName: name, contactName: '송하준' });
      await call(page, 'POST', `/leads/${l.body.id}/actions/start-contact`, undefined, `/leads/${l.body.id}`);
      await call(page, 'POST', `/leads/${l.body.id}/actions/qualify`, undefined, `/leads/${l.body.id}`);
      return l.body;
    }
    const convert = (id, n) =>
      call(
        page,
        'POST',
        `/leads/${id}/actions/convert`,
        {
          account: { mode: 'NEW', name: `${NAME} 전환고객${n}`, registrationNo: regNo(), registrationType: 'BRN', jurisdiction: 'KR' },
          contact: { mode: 'NEW', name: '송하준', businessEmail: `hj${tag}${n}@example.invalid` },
          opportunity: { name: `${NAME} 전환기회${n}`, ownerUserId: me, expectedAmount: { amount: '1000000', currency: 'KRW' } },
        },
        `/leads/${id}`,
      );
    const conv1 = await qualifiedLead(`${NAME} 전환Lead`);
    const c1 = await convert(conv1.id, 1);
    check(c1.status === 200 && c1.body.status === 'CONVERTED', `전환 완료 Lead 시드(API 200, ${c1.status})`);
    const conv2 = await qualifiedLead(`${NAME} 후속Lead`);
    const t2 = await call(page, 'POST', '/tasks', { title: `${NAME} 종결될 Lead의 Task`, dueDate: '2099-01-01', leadId: conv2.id });
    check(t2.status === 201, 'Lead에 연결된 Task 시드(API 201)');
    const c2 = await convert(conv2.id, 2);
    check(c2.status === 200, '그 Lead를 전환(종결 — 이제 새 Task를 붙일 수 없다)');

    // ------------------------------------------------------------ 고객사 상세: 활동 기록(통화) → 메모
    await page.goto(`${base}/accounts/${acc.body.id}`, { waitUntil: 'networkidle' });
    await page.getByRole('tab', { name: /^활동/ }).click();
    await page.waitForSelector('[data-state-region="activity-timeline"][data-state="empty"]');
    ok('고객사 상세 → 활동 탭: 기록이 없으면 `기록된 활동이 없습니다.`');
    await page.getByRole('button', { name: '＋ 활동 기록' }).click();
    const dlg = page.getByRole('dialog', { name: '활동을 기록합니다.' });
    await dlg.getByLabel('담당자').selectOption({ label: `${NAME} 담당자` });
    await dlg.getByLabel(/제목/).fill(`${NAME} 첫 통화`);
    await dlg.getByLabel('내용').fill('견적 일정 협의');
    await dlg.getByRole('button', { name: '기록' }).click();
    await dlg.waitFor({ state: 'detached' });
    await waitToast(page, /활동을 기록했습니다/);
    await page.waitForSelector('[data-activity-id]');
    ok('활동 기록(통화, 담당자 선택) → 실서버 POST 201 → 토스트 `활동을 기록했습니다.` → 타임라인 맨 위에 반영');
    await page.getByRole('tab', { name: /^활동 1$/ }).waitFor();
    ok('탭 건수 `활동 1`(relatedCounts.activities)');

    await page.getByRole('button', { name: '＋ 활동 기록' }).click();
    const dlg2 = page.getByRole('dialog', { name: '활동을 기록합니다.' });
    await dlg2.getByRole('radio', { name: '메모' }).click();
    const noteBtn = dlg2.getByRole('button', { name: '기록' });
    check(await noteBtn.isDisabled(), '메모: 내용이 비면 기록 불가(내용 필수)');
    await dlg2.getByLabel(/내용/).fill('구두로 합의한 납기 조건');
    await noteBtn.click();
    await dlg2.waitFor({ state: 'detached' });
    await page.getByRole('tab', { name: /^활동 2$/ }).waitFor();
    const order = await page.locator('[data-activity-id]').evaluateAll((els) => els.map((e) => e.getAttribute('data-type')));
    check(order[0] === 'NOTE' && order[1] === 'CALL', `타임라인 최신순: ${order.join(' → ')} · 탭 건수 활동 2`);
    await shot(page, 'account-activities-light-1440');

    // ------------------------------------------------------------ 열린 Task 패널에서 Task 등록
    const panel = page.locator('[data-section="r-tasks"]');
    await panel.waitFor();
    await panel.getByRole('button', { name: '＋ Task' }).click();
    const tdlg = page.getByRole('dialog', { name: 'Task를 등록합니다.' });
    const linkVal = await tdlg.getByRole('combobox', { name: /연결할 고객사/ }).inputValue();
    check(linkVal === `${NAME} 고객`, `Task 등록 폼: 이 고객사가 연결로 미리 채워진다(값: ${linkVal})`);
    await tdlg.getByLabel('제목').fill(`${NAME} 견적서 발송`);
    await tdlg.getByLabel('기한', { exact: true }).fill('2099-12-04');
    await shot(page, 'task-form-light-1440');
    await tdlg.getByRole('button', { name: '등록' }).click();
    await tdlg.waitFor({ state: 'detached' });
    await panel.getByText(`${NAME} 견적서 발송`).waitFor();
    check((await panel.locator('.p-count').textContent()) === '1', '패널 건수 1(relatedCounts.openTasks) + 목록에 새 Task');
    await shot(page, 'account-open-tasks-light-1440');
    await panel.getByRole('button', { name: '＋ Task' }).click();
    const tdlg2 = page.getByRole('dialog', { name: 'Task를 등록합니다.' });
    await tdlg2.getByLabel('제목').fill(`${NAME} 취소할 Task`);
    await tdlg2.getByLabel('기한', { exact: true }).fill('2099-12-05');
    await tdlg2.getByRole('button', { name: '등록' }).click();
    await tdlg2.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.querySelector('[data-section="r-tasks"] .p-count')?.textContent === '2');
    ok('두 번째 Task 등록 → 패널 건수 2');

    // ------------------------------------------------------------ 전체 보기 → Task 목록: 완료 · 취소
    await panel.getByRole('link', { name: '전체 보기' }).click();
    await page.waitForSelector('[data-slot="record-filter"]');
    await page.waitForFunction(() => document.querySelectorAll('tr[data-row-id]').length === 2);
    ok('전체 보기 → Task 목록에 고객사 연결 필터(해제 가능)가 걸려 2건');
    await page.getByRole('button', { name: `완료 처리: ${NAME} 견적서 발송` }).click();
    const done = page.getByRole('dialog', { name: /완료 처리합니다/ });
    await done.getByRole('button', { name: '완료 처리' }).click();
    await waitToast(page, /완료 처리했습니다/);
    await page.waitForFunction(() => document.querySelectorAll('tr[data-row-id]').length === 1);
    ok('내 할 일에서 완료 → 실서버 complete 200 → 열린 목록에서 빠짐');
    await page.getByRole('link', { name: `${NAME} 취소할 Task` }).click();
    await page.getByRole('button', { name: 'Task 취소', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Task 취소', exact: true }).click();
    const cd = page.getByRole('dialog', { name: /Task를 취소합니다/ });
    const confirmCancel = cd.getByRole('button', { name: 'Task 취소' });
    check(await confirmCancel.isDisabled(), 'Task 취소: 사유가 비면 확인 불가');
    await shot(page, 'task-cancel-light-1440');
    await cd.getByLabel('취소 사유').fill('고객 요청으로 중단');
    await confirmCancel.click();
    await waitToast(page, /Task를 취소했습니다/);
    ok('Task 취소(사유) → 실서버 cancel 200 → 토스트 `… Task를 취소했습니다.`');

    // ------------------------------------------------------------ 전환 완료 Lead: 활동은 되고 Task 등록은 막힘
    await page.goto(`${base}/leads/${conv1.id}`, { waitUntil: 'networkidle' });
    const lp = page.locator('[data-section="r-tasks"]');
    await lp.waitFor();
    const add = lp.getByRole('button', { name: '＋ Task' });
    check((await add.getAttribute('aria-disabled')) === 'true', '전환 완료 Lead: `＋ Task` 비활성');
    check((await lp.locator('[data-slot="add-blocked"]').textContent()).includes('종결된 대상에는 새 Task를 만들 수 없습니다.'), '사유 안내: 종결된 대상에는 새 Task를 만들 수 없습니다.');
    await shot(page, 'converted-lead-blocked-light-1440');
    await page.getByRole('tab', { name: /^활동/ }).click();
    const la = page.getByRole('button', { name: '＋ 활동 기록' });
    check((await la.getAttribute('aria-disabled')) === null, '전환 완료 Lead: `＋ 활동 기록`은 활성');
    await la.click();
    const ld = page.getByRole('dialog', { name: '활동을 기록합니다.' });
    await ld.getByLabel(/제목/).fill(`${NAME} 전환 뒤 확인 통화`);
    await ld.getByRole('button', { name: '기록' }).click();
    await ld.waitFor({ state: 'detached' });
    await page.waitForSelector('[data-activity-id]');
    ok('전환 완료 Lead에 활동 기록 → 실서버 201 → 타임라인 반영(종결 대상에도 기록 허용)');
    await shot(page, 'converted-lead-activity-light-1440');

    // ------------------------------------------------------------ 종결된 Lead의 Task를 완료하며 후속 Task → 409 → 연결 바꾸기
    await page.goto(`${base}/tasks`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: `완료 처리: ${NAME} 종결될 Lead의 Task` }).click();
    const d3 = page.getByRole('dialog', { name: /완료 처리합니다/ });
    await d3.getByLabel('후속 Task 만들기').check();
    await d3.getByRole('button', { name: '완료 처리' }).click();
    const fdlg = page.getByRole('dialog', { name: '후속 Task를 등록합니다.' });
    await fdlg.waitFor();
    await fdlg.getByLabel('제목').fill(`${NAME} 후속 확인`);
    await fdlg.getByLabel('기한', { exact: true }).fill('2099-12-10');
    await fdlg.getByRole('button', { name: '등록' }).click();
    await fdlg.locator('[data-slot="closed-target"]').waitFor();
    check((await fdlg.textContent()).includes('종결된 대상에는 새 Task를 만들 수 없습니다.'), '후속 Task: 연결 Lead가 종결 → 실서버 409 TASK_TARGET_CLOSED → 연결 칸 안내');
    const swap = fdlg.getByRole('button', { name: /으\)로 연결 바꾸기/ });
    check((await swap.count()) === 1 && (await swap.textContent()).includes(`${NAME} 전환기회2`), `related[]의 진행 중 영업기회로 연결 바꾸기 버튼: ${await swap.textContent()}`);
    await shot(page, 'follow-up-closed-target-light-1440');
    await swap.click();
    await fdlg.getByRole('button', { name: '등록' }).click();
    await fdlg.waitFor({ state: 'detached' });
    await waitToast(page, /후속 Task를 등록했습니다/);
    ok('연결 바꾸기 → 다시 저장 → 실서버 201 → 토스트 `후속 Task를 등록했습니다.`');
    await shot(page, 'task-list-light-1440');

    // ------------------------------------------------------------ 보관 고객: 두 버튼 모두 비활성 + 사유(서버 availableActions의 ACCOUNT_ARCHIVED)
    const arch = await call(page, 'POST', '/accounts', { name: `${NAME} 보관고객` });
    await call(page, 'POST', `/accounts/${arch.body.id}/actions/archive`, undefined, `/accounts/${arch.body.id}`);
    await page.goto(`${base}/accounts/${arch.body.id}?tab=activity`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-slot="create-blocked"]');
    const la2 = page.getByRole('button', { name: '＋ 활동 기록' });
    check((await la2.getAttribute('aria-disabled')) === 'true' && (await page.locator('[data-slot="create-blocked"]').textContent()) === '보관된 고객입니다.', '보관 고객: `＋ 활동 기록` 비활성 + 사유 `보관된 고객입니다.`');
    const ap = page.locator('[data-section="r-tasks"]');
    await ap.locator('[data-slot="add-blocked"]').waitFor();
    check((await ap.getByRole('button', { name: '＋ Task' }).getAttribute('aria-disabled')) === 'true' && (await ap.locator('[data-slot="add-blocked"]').textContent()) === '보관된 고객입니다.', '보관 고객: `＋ Task` 비활성 + 사유 `보관된 고객입니다.`');
    await shot(page, 'archived-account-blocked-light-1440');
  } catch (e) {
    bad(`중단: ${String(e.message).split('\n')[0]}`);
    try {
      await shot(page, 'failure');
    } catch {
      /* 무시 */
    }
  } finally {
    await browser.close();
    await server.close();
  }
  const real = httpErrors;
  const failed = steps.filter((s) => !s.ok);
  const L = ['# V4-FE 실서버 브라우저 대조 (활동·Task)', '', `- 실행: \`npm run live-activity-flow\` (개발 서버 /api 프록시 → 실제 백엔드 ${API}, Playwright Chromium 1440)`, `- 결과: ${failed.length ? `**실패 ${failed.length}건**` : '**통과**'} · 단계 ${steps.length}개 · 콘솔 오류·경고 ${consoleMsgs.length}건`, '', '## 단계', ''];
  for (const s of steps) L.push(`- ${s.ok ? '✓' : '**✗**'} ${s.text}`);
  L.push('', '## 응답 4xx(의도한 것 포함)', '', real.length ? real.map((e) => `- ${e}`).join('\n') : '- 없음', '', '## 콘솔(브라우저가 4xx 응답을 자원 오류로 적는다 — 위 401 `/auth/me`(로그인 전 확인)·409(의도한 TASK_TARGET_CLOSED)만이면 정상)', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${c}`).join('\n') : '- 오류·경고 0건');
  writeFileSync(path.join(OUT, 'live-flow.md'), `${L.join('\n')}\n`);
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
