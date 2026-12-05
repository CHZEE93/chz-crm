// V2-FE 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: 저장소 compose api + 개발용 시드 사용자(영업 담당자·영업 관리자, seed_dev_users))
//   CRM_DEV_API=http://127.0.0.1:18161 CRM_LIVE_DEV_PASSWORD=… npm run live-lead-flow
//
// 흐름: 영업 담당자 로그인(UI) → Lead 등록 → 접촉 시작 → 적격 → 전환(새 고객·새 담당자·영업기회) → 전환 결과의 고객사 링크로 고객사 열기 /
//       다른 Lead 부적격(사유 `기타` + 비고) → (영업 관리자로 로그인) 재개.
// 결과: docs/lead-check/live-flow.md, 스크린샷 docs/screenshots/v2fe-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/lead-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const REP = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const MGR = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';
const PASS = process.env.CRM_LIVE_DEV_PASSWORD;
if (!PASS) throw new Error('CRM_LIVE_DEV_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const fail = (m) => steps.push({ ok: false, text: m });
const ok = (m) => steps.push({ ok: true, text: m });

const tag = Date.now().toString(36);
const COMPANY = `브라우저리드${tag}`;
const COMPANY2 = `브라우저부적격${tag}`;

async function login(page, base, email) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(PASS);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15000 });
}

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, server: { port: 5173, strictPort: true }, logLevel: 'error' });
  await server.listen();
  const base = 'http://localhost:5173';
  const browser = await chromium.launch();
  const mk = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      // 로그인 전 `/auth/me` 401은 정상(세션 확인) — 브라우저가 `Failed to load resource`로 한 줄 남긴다
      if (/status of 401/.test(m.text())) return;
      if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
    });
    page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));
    return { ctx, page };
  };
  const step = async (name, fn) => {
    try {
      await fn();
      ok(name);
    } catch (e) {
      fail(`${name}: ${String(e.message).split('\n')[0]}`);
      throw e;
    }
  };
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `v2fe-live-${name}.png`) });
  const header = (page) => page.locator('.c-rh-title');
  const register = async (page, company, contact) => {
    await page.getByRole('button', { name: '＋ 신규 Lead' }).click();
    const d = page.getByRole('dialog', { name: 'Lead를 등록합니다.' });
    await d.getByLabel('회사').fill(company);
    await d.getByLabel('담당자 이름').fill(contact);
    await d.getByLabel('전화').fill('010-1234-5678');
    await d.getByLabel('이메일').fill(`b${tag}@example.invalid`);
    await d.getByLabel('출처').selectOption({ index: 1 });
    await d.getByRole('button', { name: '등록완료' }).click();
    await page.getByText(`${company} Lead를 등록했습니다.`).waitFor({ timeout: 10000 });
    await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
  };
  const open = async (page, company) => {
    await page.getByRole('textbox', { name: 'Lead 검색' }).fill(company);
    await page.getByRole('textbox', { name: 'Lead 검색' }).press('Enter');
    await page.getByRole('link', { name: company, exact: true }).click();
    await page.waitForURL(/\/leads\/[0-9a-f-]+$/);
    await header(page).locator('h2', { hasText: company }).waitFor();
  };
  const move = async (page, stageId, label) => {
    await page.locator(`[data-slot="stage-bar"] [data-stage-id="${stageId}"]`).click();
    await page.getByRole('dialog', { name: `'${label}' 단계로 이동합니다.` }).getByRole('button', { name: '이동' }).click();
    await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
    await page.locator(`[data-slot="stage-bar"] [data-stage-id="${stageId}"][aria-current="step"]`).waitFor({ timeout: 10000 });
  };

  try {
    const { ctx, page } = await mk();
    await step('영업 담당자 로그인(UI) → 셸', async () => {
      await login(page, base, REP);
      await page.getByRole('navigation', { name: '주 메뉴' }).waitFor();
    });
    await step('Lead 목록(실제 응답)', async () => {
      await page.goto(`${base}/leads`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: '＋ 신규 Lead' }).waitFor();
      await page.waitForSelector('[data-state-region="lead-list"]');
    });
    await step(`등록: ${COMPANY}`, async () => {
      await register(page, COMPANY, '송하준');
      await shot(page, 'list');
    });
    await step('검색 → 상세(신규): `▶ 전환` 비활성 + 사유, 적격 건너뛰기 불가', async () => {
      await open(page, COMPANY);
      const convert = header(page).getByRole('button', { name: '▶ 전환' });
      if ((await convert.getAttribute('aria-disabled')) !== 'true') throw new Error('▶ 전환이 활성');
      if ((await convert.getAttribute('title')) !== '적격 상태에서 전환할 수 있습니다.') throw new Error('전환 비활성 사유가 다름');
      const q = page.locator('[data-slot="stage-bar"] [data-stage-id="QUALIFIED"]');
      if ((await q.getAttribute('aria-disabled')) !== 'true') throw new Error('적격 단계가 눌림');
      await shot(page, 'detail-new');
    });
    await step('접촉 시작 → 적격(진행 바 + 확인 창)', async () => {
      await move(page, 'CONTACTING', '접촉중');
      await move(page, 'QUALIFIED', '적격');
      await header(page).locator('.p-st', { hasText: '적격' }).waitFor();
      await shot(page, 'detail-qualified');
    });
    let accountUrl = '';
    await step('전환: 새 고객·새 담당자·영업기회(예상 금액·기준 통화 고정) → 토스트·전환 칩·읽기 전용', async () => {
      await header(page).getByRole('button', { name: '▶ 전환' }).click();
      const d = page.getByRole('dialog', { name: 'Lead를 고객으로 전환합니다.' });
      await d.getByLabel('예상 금액').fill('1500000');
      const suffix = await d.locator('[data-section="opportunity"]').textContent();
      if (!suffix.includes('KRW')) throw new Error('기준 통화(KRW) 고정 표시가 없음');
      await shot(page, 'convert-modal');
      await d.getByRole('button', { name: '전환', exact: true }).click();
      await page.getByText('송하준 Lead를 전환했습니다.').waitFor({ timeout: 15000 });
      await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
      await header(page).locator('.p-chip', { hasText: '전환' }).waitFor({ timeout: 10000 });
      if ((await header(page).locator('.c-actions button').count()) !== 0) throw new Error('전환된 Lead에 액션이 남음');
      await page.locator('[data-state-region="lead-conversion"]').waitFor();
      await shot(page, 'converted');
    });
    await step('전환 결과: 고객사 링크 → 고객사 상세, 담당자 링크, 영업기회는 텍스트(O-… 번호)', async () => {
      const card = page.locator('[data-state-region="lead-conversion"]');
      const opp = await card.locator('[data-slot="conversion-opportunity"]').textContent();
      if (!/O-\d{4}-\d+/.test(opp)) throw new Error(`영업기회 표시: ${opp}`);
      await card.getByRole('link', { name: new RegExp(COMPANY) }).click();
      await page.waitForURL(/\/accounts\/[0-9a-f-]+$/);
      accountUrl = page.url();
      await page.locator('.c-rh-title h2', { hasText: COMPANY }).waitFor();
      await shot(page, 'account-from-conversion');
      await page.goBack();
      await card.getByRole('link', { name: '송하준' }).click();
      await page.waitForURL(/\/contacts\/[0-9a-f-]+$/);
    });
    await step(`다른 Lead 등록 → 부적격 처리(사유 기타 + 비고)`, async () => {
      await page.goto(`${base}/leads`, { waitUntil: 'networkidle' });
      await register(page, COMPANY2, '정하늘');
      await open(page, COMPANY2);
      await page.locator('[data-slot="stage-bar"]').getByRole('button', { name: '부적격 처리' }).click();
      const d = page.getByRole('dialog', { name: `'${COMPANY2}' Lead를 부적격 처리합니다.` });
      await d.getByLabel('사유').selectOption({ label: '기타' });
      const submit = d.getByRole('button', { name: '부적격 처리' });
      if (!(await submit.isDisabled())) throw new Error('requiresNote인데 비고 없이 활성');
      await d.getByLabel('비고').fill('브라우저 대조');
      await submit.click();
      await header(page).locator('.p-chip', { hasText: '부적격' }).waitFor({ timeout: 10000 });
      await page.locator('[data-slot="disqualified-info"]').getByText('브라우저 대조').waitFor();
      if ((await header(page).getByRole('button', { name: '재개' }).count()) !== 0) throw new Error('영업 담당자에게 재개가 보임');
      await shot(page, 'disqualified');
    });
    const leadUrl = page.url();
    await ctx.close();

    const mgr = await mk();
    await step('영업 관리자 로그인 → 부적격 Lead → 재개(사유) → 접촉중', async () => {
      await login(mgr.page, base, MGR);
      await mgr.page.goto(leadUrl, { waitUntil: 'networkidle' });
      await header(mgr.page).locator('h2', { hasText: COMPANY2 }).waitFor();
      await header(mgr.page).getByRole('button', { name: '재개' }).click();
      const d = mgr.page.getByRole('dialog', { name: `'${COMPANY2}' Lead를 재개합니다.` });
      await d.getByLabel('재개 사유').fill('고객이 다시 문의');
      await d.getByRole('button', { name: '재개', exact: true }).click();
      await header(mgr.page).locator('.p-st', { hasText: '접촉중' }).waitFor({ timeout: 10000 });
      await shot(mgr.page, 'reopened');
    });
    await mgr.ctx.close();
    void accountUrl;
  } catch {
    /* 실패는 steps에 기록 */
  } finally {
    await browser.close();
    await server.close();
  }
  if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건: ${consoleMsgs.slice(0, 5).join(' | ')}`);
  else ok('콘솔 오류·경고 0건');
  const failed = steps.filter((s) => !s.ok);
  const L = ['# V2-FE 실서버 브라우저 대조 (개발 프록시 → 실제 백엔드)', '', `- 실행: \`npm run live-lead-flow\` · 백엔드 ${API} · 결과: ${failed.length ? `**실패 ${failed.length}건**` : '**통과**'}`, '', ...steps.map((s) => `- ${s.ok ? '✓' : '✗ **실패**'} ${s.text}`)];
  writeFileSync(path.join(OUT, 'live-flow.md'), L.join('\n') + '\n');
  console.log(L.join('\n'));
  if (failed.length) process.exitCode = 1;
}

main();
