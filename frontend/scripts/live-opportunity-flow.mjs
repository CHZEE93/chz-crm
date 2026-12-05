// V3-FE 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 사용자, CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5199"]')
//   CRM_DEV_API=http://127.0.0.1:18091 CRM_LIVE_REP_EMAIL=… CRM_LIVE_MANAGER_EMAIL=… CRM_LIVE_USER_PASSWORD=… npm run live-opportunity-flow
//
// 흐름: 영업 담당자 로그인(UI) → (고객 1개를 API로 시드) → 영업기회 등록(모달) → 목록 검색 → 상세 → 다음 단계(확인 창) → 이전 단계(사유) → 실패 처리
//       → 영업 관리자 로그인(UI) → 재개 → Kanban(열 건수·합계가 stage-summary와 같다) → 소유자 이관 → 영업 담당자 쪽에서는 사라짐.
// 결과: docs/opportunity-check/live-flow.md. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(FRONTEND_DIR, 'docs/opportunity-check');
mkdirSync(OUT, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const REP = process.env.CRM_LIVE_REP_EMAIL;
const MGR = process.env.CRM_LIVE_MANAGER_EMAIL;
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5199);
if (!REP || !MGR || !PASS) throw new Error('CRM_LIVE_REP_EMAIL·CRM_LIVE_MANAGER_EMAIL·CRM_LIVE_USER_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const httpErrors = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));

const tag = Date.now().toString(36);
const NAME = `프록시 대조 ${tag}`;

async function login(page, base, email) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(PASS);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

const api = (page, method, p, body) =>
  page.evaluate(
    async ([method, p, body]) => {
      const me = await (await fetch('/api/v1/auth/me')).json();
      const res = await fetch(`/api/v1${p}`, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken, 'Idempotency-Key': crypto.randomUUID() },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    [method, p, body],
  );

async function newPage(browser, label) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) httpErrors.push(`${label} ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page };
}

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  try {
    // ---------------------------------------------------------------- 영업 담당자
    const rep = await newPage(browser, 'rep');
    const page = rep.page;
    await login(page, base, REP);
    ok('영업 담당자 로그인(UI) 성공');
    const acc = await api(page, 'POST', '/accounts', { name: `${NAME} 고객` });
    check(acc.status === 201, '대조용 고객 시드(API 201)');

    await page.goto(`${base}/opportunities`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-state-region="opportunity-list"]');
    await page.getByRole('button', { name: '＋ 신규 영업기회' }).click();
    const dlg = page.getByRole('dialog', { name: '영업기회를 등록합니다.' });
    await dlg.getByLabel('소유자').waitFor();
    await dlg.getByLabel('기회명').fill(NAME);
    await dlg.getByRole('combobox', { name: '고객사' }).fill(`${NAME} 고객`);
    await page.getByRole('option', { name: new RegExp(`${NAME} 고객`) }).click();
    await dlg.getByLabel('예상 공급가액').fill('50000000');
    await dlg.getByRole('button', { name: '등록완료' }).click();
    await dlg.waitFor({ state: 'detached' });
    ok('영업기회 등록(모달 → 실서버 POST 201) → 모달 닫힘');

    await page.getByRole('textbox', { name: '영업기회 검색' }).fill(NAME);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('tr[data-row-id]').length === 1);
    const row = await page.locator('tr[data-row-id]').textContent();
    check(row.includes(NAME) && row.includes('50,000,000'), `목록: 검색(q) → 1건, 금액 표시 ${row.includes('50,000,000')}`);
    await page.locator('tr[data-row-id] a').first().click();
    await page.waitForSelector('[data-slot="stage-bar"] button.c-step');
    const stageNames = await page.locator('[data-slot="stage-bar"] button.c-step').allTextContents();
    ok(`상세 열림, 진행 막대 단계(서버 표시명): ${stageNames.map((s) => s.replace(/\s+/g, ' ').trim()).join(' | ')}`);
    check(await page.getByRole('button', { name: '실패 처리' }).isVisible(), '영업 담당자: 헤더에 수정·바 끝 실패 처리, 재개·이관 없음');
    check((await page.getByRole('button', { name: '재개' }).count()) === 0 && (await page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).count()) === 0, '영업 담당자에게 재개·소유자 이관(⋯) 없음');

    // 다음 단계(확인 창)
    const nextBtn = page.locator('[data-slot="stage-bar"] button.c-step').nth(1);
    const nextLabel = (await nextBtn.textContent()).replace(/현재|\s/g, '');
    await nextBtn.click();
    await page.getByRole('dialog', { name: new RegExp(`'${nextLabel}' 단계로 이동합니다`) }).getByRole('button', { name: '이동' }).click();
    await page.waitForSelector('[data-slot="stage-bar"] [aria-current="step"]:has-text("현재")');
    await page.waitForFunction((l) => document.querySelector('[data-slot="stage-bar"] [aria-current="step"]')?.textContent?.includes(l), nextLabel);
    ok(`다음 단계: 확인 창 → 실서버 change-stage → 현재 단계 '${nextLabel}'`);

    // 이전 단계(사유)
    await page.locator('[data-slot="stage-bar"] button.c-step').first().click();
    const back = page.getByRole('dialog', { name: '이전 단계로 되돌립니다.' });
    const moveBtn = back.getByRole('button', { name: '이동' });
    check(await moveBtn.isDisabled(), '이전 단계: 사유 없으면 이동 비활성');
    await back.getByLabel(/역행 사유/).fill('요구사항 재확인(대조)');
    await moveBtn.click();
    await back.waitFor({ state: 'detached' });
    ok('이전 단계: 사유 입력 → 실서버 change-stage(reason) 200');
    await page.getByRole('tab', { name: '단계 이력' }).click();
    await page.waitForSelector('[data-state-region="opportunity-stage-history"] tbody tr');
    const hist = await page.locator('[data-state-region="opportunity-stage-history"] tbody tr').allTextContents();
    check(hist.length === 2 && hist[0].includes('요구사항 재확인(대조)'), `단계 이력 2줄(최신이 위, 사유 표시): ${hist.map((h) => h.slice(0, 30)).join(' / ')}`);
    await page.getByRole('tab', { name: '개요' }).click();

    // 실패 처리 — OTHER 메모 필수 → 가격
    await page.getByRole('button', { name: '실패 처리' }).first().click();
    const lose = page.getByRole('dialog', { name: /실패 처리합니다/ });
    const sel = lose.getByLabel('실패 사유');
    await sel.waitFor();
    await page.waitForFunction(() => (document.querySelector('select[name="lossReasonCode"]')?.options.length ?? 0) > 1);
    const labels = await sel.locator('option').allTextContents();
    check(labels.join('|') === '사유 선택|예산/가격|경쟁사|프로젝트 보류·취소|요구 불일치|무응답|기타', `실패 사유 선택지(조회 결과): ${labels.join(', ')}`);
    await sel.selectOption({ label: '기타' });
    const submit = lose.getByRole('button', { name: '실패 처리' });
    check(await submit.isDisabled(), '기타 선택: 메모 없으면 실패 처리 비활성');
    await sel.selectOption({ label: '예산/가격' });
    await submit.click();
    await lose.waitFor({ state: 'detached' });
    await page.waitForSelector('[data-slot="stage-bar"] [data-closed="LOST"]');
    check((await page.locator('.c-rh-title').textContent()).includes('실패'), '실패 처리(실서버 lose 200) → 실패 상태·읽기 전용');
    check((await page.getByRole('button', { name: '재개' }).count()) === 0, '영업 담당자는 재개 버튼이 없다(영업 관리자만)');
    await rep.ctx.close();

    // ---------------------------------------------------------------- 영업 관리자
    const mg = await newPage(browser, 'manager');
    const mp = mg.page;
    await login(mp, base, MGR);
    ok('영업 관리자 로그인(UI) 성공');
    await mp.goto(`${base}/opportunities?q=${encodeURIComponent(NAME)}&status=lost&sort=-closedAt`, { waitUntil: 'networkidle' });
    await mp.waitForSelector('tr[data-row-id]');
    await mp.locator('tr[data-row-id] a').first().click();
    await mp.waitForSelector('[data-slot="stage-bar"] [data-closed="LOST"]');
    await mp.locator('.c-rh-title').getByRole('button', { name: '재개' }).click();
    const reopen = mp.getByRole('dialog', { name: /재개합니다/ });
    const intro = await reopen.locator('[data-slot="reopen-target"]').textContent();
    ok(`재개 창: ${intro}`);
    await reopen.getByLabel('재개 사유').fill('예산 재확보(대조)');
    await reopen.getByRole('button', { name: '재개' }).click();
    await reopen.waitFor({ state: 'detached' });
    await mp.waitForSelector('[data-slot="stage-bar"] [aria-current="step"]');
    ok('재개(실서버 reopen 200) → 진행 중, 직전 단계로 돌아옴');

    await mp.goto(`${base}/opportunities?view=kanban&q=${encodeURIComponent(NAME)}`, { waitUntil: 'networkidle' });
    await mp.waitForSelector('[data-card-link]');
    await mp.waitForFunction(() => !document.querySelector('[data-state-region="kanban-column"][data-state="loading"]'));
    const cols = await mp.evaluate(() => [...document.querySelectorAll('.c-kcol')].map((c) => ({ head: c.querySelector('.c-kcol-h')?.textContent, sum: c.querySelector('[data-slot="column-sum"]')?.textContent, cards: c.querySelectorAll('[data-card-link]').length })));
    const summary = await api(mp, 'GET', `/opportunities/stage-summary?status=OPEN&q=${encodeURIComponent(NAME)}`);
    const want = summary.body.items.filter((i) => i.stage.category === 'OPEN');
    check(cols.length === want.length && cols.every((c, i) => c.cards === want[i].count && c.head.includes(`${want[i].count}건`)), `Kanban: 열 ${cols.length}개, 건수가 stage-summary와 같다(${cols.map((c) => c.cards).join('/')})`);
    check(cols.every((c, i) => c.sum.includes(Number(want[i].expectedAmount.amount).toLocaleString('en-US'))), `Kanban: 열 합계가 stage-summary와 같다(${cols.map((c) => c.sum).join(' / ')})`);

    // 이관
    await mp.locator('[data-card-link]').first().click();
    await mp.waitForSelector('[data-slot="stage-bar"] button.c-step');
    await mp.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
    await mp.getByRole('menuitem', { name: '소유자 이관' }).click();
    const tr = mp.getByRole('dialog');
    const owner = tr.getByLabel('새 소유자');
    await owner.waitFor();
    const opts = await owner.locator('option').allTextContents();
    const target = opts.find((o) => o.includes('영업 관리자'));
    await owner.selectOption({ label: target });
    await tr.getByRole('button', { name: '이관' }).click();
    await tr.waitFor({ state: 'detached' });
    await mp.waitForFunction(() => document.querySelector('[data-slot="record-fields"]')?.textContent?.includes('영업 관리자'));
    ok(`소유자 이관(실서버 transfer 200) → 헤더 담당 '${target}'`);
    await mg.ctx.close();

    // 영업 담당자: 이관된 기회는 안 보인다
    const rep2 = await newPage(browser, 'rep2');
    await login(rep2.page, base, REP);
    await rep2.page.goto(`${base}/opportunities?q=${encodeURIComponent(NAME)}`, { waitUntil: 'networkidle' });
    await rep2.page.waitForSelector('[data-state-region="opportunity-list"]');
    await rep2.page.waitForFunction(() => document.querySelector('[data-state-region="opportunity-list"]')?.getAttribute('data-state') === 'no-results');
    ok('이관 뒤 영업 담당자 목록에서 사라짐(접근 범위)');
    await rep2.ctx.close();

    // 로그인 화면이 열릴 때의 세션 확인(GET /auth/me → 401)은 정상 동작이라 브라우저가 남기는 콘솔 한 줄만 건너뛴다
    const only401Me = httpErrors.every((e) => /401 GET \/api\/v1\/auth\/me$/.test(e));
    const consoleReal = consoleMsgs.filter((m) => !(only401Me && /status of 401/.test(m)));
    check(consoleReal.length === 0, `콘솔 오류·경고 ${consoleReal.length}건(로그인 전 /auth/me 401 제외)${consoleReal.length ? ': ' + consoleReal.join(' / ') : ''}`);
    check(only401Me, `4xx·5xx 응답은 로그인 전 세션 확인 401뿐(${httpErrors.length}건)${only401Me ? '' : ': ' + httpErrors.join(' / ')}`);
  } catch (e) {
    bad(`예외: ${e.message}`);
  } finally {
    await browser.close();
    await server.close();
  }
  const failed = steps.filter((s) => !s.ok);
  writeFileSync(
    path.join(OUT, 'live-flow.md'),
    ['# V3-FE 실서버 브라우저 흐름 (개발 프록시, 수동 실행)', '', `- 결과: ${failed.length ? `**실패 ${failed.length}건**` : '**통과**'} · 단계 ${steps.length}개`, '', ...steps.map((s) => `- ${s.ok ? '✓' : '✗'} ${s.text}`), ''].join('\n'),
  );
  console.log(steps.map((s) => `${s.ok ? '✓' : '✗'} ${s.text}`).join('\n'));
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
