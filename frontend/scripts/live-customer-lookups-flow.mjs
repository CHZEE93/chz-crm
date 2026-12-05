// V1-FE-b 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: 저장소 compose api + 같은 기업의 SALES_REP·SALES_MANAGER 사용자, CRM_AUTH_ALLOWED_ORIGINS에 http://localhost:5173)
//   CRM_DEV_API=http://127.0.0.1:18111 CRM_LIVE_REP_EMAIL=… CRM_LIVE_MANAGER_EMAIL=… CRM_LIVE_USER_PASSWORD=… npm run live-customer-lookups-flow
//
// 흐름: 영업 담당자 로그인(UI) → 고객사 등록(소유자 기본값·분류 선택) → 목록 분류 필터 → 담당자 추가 → 담당자 비활성화(사유)
//   → 영업 관리자 로그인 → 재활성(사유) → 고객사 소유자 이관 → 영업 담당자가 다시 열면 요약 보기.
// (운영 관리자 ADMIN은 담당자 비활성화·재활성 권한이 없다 — RBAC 표 — 그래서 관리자 역할은 영업 관리자로 한다.)
// 결과: docs/customer-check/live-flow-b.md, 스크린샷 docs/screenshots/v1fe-live-b-*.png. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/customer-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const REP = process.env.CRM_LIVE_REP_EMAIL;
const MANAGER = process.env.CRM_LIVE_MANAGER_EMAIL;
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
if (!REP || !MANAGER || !PASS) throw new Error('CRM_LIVE_REP_EMAIL·CRM_LIVE_MANAGER_EMAIL·CRM_LIVE_USER_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const fail = (m) => steps.push({ ok: false, text: m });
const ok = (m) => steps.push({ ok: true, text: m });
const n = String(Math.floor(Math.random() * 9e8) + 1e8);
const NAME = `브라우저대조b${n.slice(0, 5)}`;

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
      if (/status of 401/.test(m.text())) return; // 로그인 전 세션 확인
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
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `v1fe-live-b-${name}.png`) });
  const header = (page) => page.locator('.c-rh-title');

  let accountUrl = '';
  let contactUrl = '';
  try {
    const rep = await mk();
    const page = rep.page;
    await step('영업 담당자 로그인(UI)', async () => {
      await login(page, base, REP);
      await page.getByRole('navigation', { name: '주 메뉴' }).waitFor();
    });
    let className = '';
    await step('고객사 등록: 소유자 기본값 = 나, 소유자 선택지 이름 · 역할, 분류 선택지(실제 코드값 label) → 등록', async () => {
      await page.goto(`${base}/accounts`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: '＋ 신규 고객사' }).click();
      const d = page.getByRole('dialog', { name: '고객사를 등록합니다.' });
      await d.locator('[data-state-region="owner-select"][data-state="ready"]').waitFor({ timeout: 10000 });
      const owner = d.getByLabel('소유자');
      const opts = await owner.locator('option').allTextContents();
      if (!opts.some((t) => /영업 담당자/.test(t)) || !opts.some((t) => /영업 관리자/.test(t))) throw new Error(`소유자 선택지: ${opts.join(' | ')}`);
      const sel = await owner.evaluate((el) => el.options[el.selectedIndex].textContent);
      if (!/영업 담당자/.test(sel ?? '')) throw new Error(`기본값이 로그인 사용자가 아님: ${sel}`);
      const cls = d.getByLabel('분류');
      const copts = (await cls.locator('option').allTextContents()).filter((t) => t !== '선택 안 함');
      if (!copts.length) throw new Error('분류 선택지 없음');
      className = copts[0];
      await cls.selectOption({ label: className });
      await d.getByLabel('표시명').fill(NAME);
      await shot(page, 'form-owner-class');
      await d.getByRole('button', { name: '등록완료' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
    });
    await step('목록 분류 필터: 분류 메뉴 → URL ?classification= → 등록한 고객 표시, label 열', async () => {
      await page.getByRole('button', { name: /^분류/ }).click();
      await page.getByRole('menuitemradio', { name: className }).click();
      await page.waitForURL(/classification=/);
      await page.getByRole('textbox', { name: '고객사 검색' }).fill(NAME);
      await page.getByRole('textbox', { name: '고객사 검색' }).press('Enter');
      const row = page.locator('tr[data-row-id]', { hasText: NAME });
      await row.waitFor({ timeout: 8000 });
      if (!(await row.textContent()).includes(className)) throw new Error('분류 label이 행에 없음');
      const others = await page.locator('tr[data-row-id]').evaluateAll((rs, name) => rs.filter((r) => !r.textContent.includes(name)).length, className);
      void others;
      await shot(page, 'list-filter');
      await row.getByRole('link', { name: NAME, exact: true }).click();
      await page.waitForURL(/\/accounts\/[0-9a-f-]+$/);
      accountUrl = page.url();
      await header(page).locator('[data-chip="classification"]', { hasText: className }).waitFor();
    });
    await step('담당자 추가 → 담당자 상세', async () => {
      await header(page).getByRole('button', { name: '더보기' }).click();
      await page.getByRole('menuitem', { name: '＋ 담당자 추가' }).click();
      const d = page.getByRole('dialog', { name: '담당자를 등록합니다.' });
      await d.getByLabel('이름').fill('브라우저비활성');
      await d.getByRole('button', { name: '등록완료' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
      await page.getByRole('tab', { name: /담당자/ }).click();
      await page.locator('[data-state-region="account-contacts"]').getByRole('link', { name: '브라우저비활성' }).click();
      await page.waitForURL(/\/contacts\/[0-9a-f-]+$/);
      contactUrl = page.url();
      await header(page).locator('h2', { hasText: '브라우저비활성' }).waitFor();
    });
    await step('담당자 비활성화: ⋯ → 사유 필수(빈 사유 비활성) → 비활성 칩·수정 비활성(사유 문구)·초점', async () => {
      await header(page).getByRole('button', { name: '더보기' }).click();
      const menu = await page.getByRole('menuitem').allTextContents();
      if (menu.join('|') !== '소유자 이관|비활성화' && menu.join('|') !== '비활성화') throw new Error(`메뉴: ${menu.join('|')}`);
      await page.getByRole('menuitem', { name: '비활성화' }).click();
      const d = page.getByRole('dialog', { name: /비활성화합니다/ });
      if (!(await d.getByRole('button', { name: '비활성화' }).isDisabled())) throw new Error('사유 없이 활성');
      await shot(page, 'deactivate-dialog');
      await d.getByLabel('사유').fill('브라우저 대조 퇴사');
      await d.getByRole('button', { name: '비활성화' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
      await header(page).locator('.p-chip.gray', { hasText: '비활성' }).waitFor({ timeout: 8000 });
      const t = await header(page).getByRole('button', { name: '수정' }).getAttribute('title');
      if (t !== '비활성 담당자는 수정할 수 없습니다.') throw new Error(`수정 비활성 사유: ${t}`);
      await shot(page, 'contact-inactive');
    });
    await rep.ctx.close();

    const mgr = await mk();
    const mp = mgr.page;
    await step('영업 관리자 로그인 → 비활성 담당자 → 재활성(사유) → 활성 칩', async () => {
      await login(mp, base, MANAGER);
      await mp.goto(contactUrl, { waitUntil: 'networkidle' });
      await header(mp).locator('.p-chip.gray', { hasText: '비활성' }).waitFor();
      await header(mp).getByRole('button', { name: '더보기' }).click();
      const menu = await mp.getByRole('menuitem').allTextContents();
      if (menu.includes('비활성화')) throw new Error(`비활성 담당자에 비활성화가 보임: ${menu.join('|')}`);
      await mp.getByRole('menuitem', { name: '재활성' }).click();
      const d = mp.getByRole('dialog', { name: /재활성합니다/ });
      await d.getByLabel('사유').fill('브라우저 대조 복직');
      await d.getByRole('button', { name: '재활성' }).click();
      await mp.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
      await header(mp).locator('.p-st', { hasText: '활성' }).waitFor({ timeout: 8000 });
      await shot(mp, 'contact-reactivated');
    });
    await step('고객사 소유자 이관: ⋯ → 소유자 이관 → 현재 소유자는 선택지에 없음 → 영업 관리자 선택 → 이관 → 소유자 갱신', async () => {
      await mp.goto(accountUrl, { waitUntil: 'networkidle' });
      await header(mp).locator('h2', { hasText: NAME }).waitFor();
      await header(mp).getByRole('button', { name: '더보기' }).click();
      await mp.getByRole('menuitem', { name: '소유자 이관' }).click();
      const d = mp.getByRole('dialog', { name: /소유자를 이관합니다/ });
      await d.locator('[data-state-region="owner-select"][data-state="ready"]').waitFor({ timeout: 10000 });
      const sel = d.getByLabel('새 소유자');
      const opts = await sel.locator('option').allTextContents();
      // 개발 시드 사용자는 표시 이름이 같아 이름으로는 현재 소유자를 가릴 수 없다 — 구성원 조회의 수보다 정확히 1 적은지로 본다
      const total = await mp.evaluate(async () => (await (await fetch('/api/v1/lookups/assignable-members')).json()).items.length);
      if (opts.length - 1 !== total - 1) throw new Error(`선택지 ${opts.length - 1}개, 구성원 ${total}명(현재 소유자 제외 기대)`);
      const target = opts.find((t) => /영업 관리자/.test(t));
      if (!target) throw new Error(`영업 관리자 선택지 없음: ${opts.join(' | ')}`);
      await sel.selectOption({ label: target });
      await shot(mp, 'transfer-dialog');
      await d.getByRole('button', { name: '이관' }).click();
      await mp.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
      await mp.locator('.c-fields', { hasText: target.split(' · ')[0] }).waitFor({ timeout: 8000 });
    });
    await mgr.ctx.close();

    const rep2 = await mk();
    await step('이관 뒤 영업 담당자가 다시 열면 요약 보기(FULL → SUMMARY)', async () => {
      await login(rep2.page, base, REP);
      await rep2.page.goto(accountUrl, { waitUntil: 'networkidle' });
      await rep2.page.locator('[data-access-level="SUMMARY"]').waitFor({ timeout: 8000 });
      await header(rep2.page).locator('[data-chip="summary"]').waitFor();
      await shot(rep2.page, 'summary-after-transfer');
    });
    await rep2.ctx.close();
  } catch {
    /* 실패는 steps에 기록 */
  } finally {
    await browser.close();
    await server.close();
  }
  if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건: ${consoleMsgs.slice(0, 5).join(' | ')}`);
  else ok('콘솔 오류·경고 0건');
  const failed = steps.filter((s) => !s.ok);
  const L = ['# V1-FE-b 실서버 브라우저 대조 (개발 프록시 → 실제 백엔드)', '', `- 실행: \`npm run live-customer-lookups-flow\` · 백엔드 ${API} · 결과: ${failed.length ? `**실패 ${failed.length}건**` : '**통과**'}`, '', ...steps.map((s) => `- ${s.ok ? '✓' : '✗'} ${s.text}`)];
  writeFileSync(path.join(OUT, 'live-flow-b.md'), L.join('\n') + '\n');
  console.log(L.join('\n'));
  if (failed.length) process.exitCode = 1;
}

main();
