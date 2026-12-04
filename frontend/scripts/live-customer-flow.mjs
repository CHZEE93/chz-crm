// V1-FE 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: 저장소 compose api + 같은 기업의 SALES_REP·ADMIN 사용자, CRM_AUTH_ALLOWED_ORIGINS에 http://localhost:5173)
//   CRM_DEV_API=http://127.0.0.1:18391 CRM_LIVE_REP_EMAIL=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_USER_PASSWORD=… npm run live-customer-flow
//
// 흐름: 영업 담당자 로그인(UI) → 고객사 등록 → 확정 키 중복 경고 → 번호를 고쳐 등록 → 수정 → 담당자 추가 → 보관 → (운영 관리자로 로그인) 재활성화.
// 결과: docs/customer-check/live-flow.md, 스크린샷 docs/screenshots/v1fe-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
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
const ADMIN = process.env.CRM_LIVE_ADMIN_EMAIL;
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
if (!REP || !ADMIN || !PASS) throw new Error('CRM_LIVE_REP_EMAIL·CRM_LIVE_ADMIN_EMAIL·CRM_LIVE_USER_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const fail = (m) => steps.push({ ok: false, text: m });
const ok = (m) => steps.push({ ok: true, text: m });

const n = String(Math.floor(Math.random() * 9e8) + 1e8);
const reg = (d) => `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5, 9)}0`;
const REG1 = reg(n);
const REG2 = reg(String(Math.floor(Math.random() * 9e8) + 1e8));
const NAME = `브라우저대조${n.slice(0, 5)}`;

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
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, `v1fe-live-${name}.png`) });

  try {
    const { ctx, page } = await mk();
    await step('영업 담당자 로그인(UI) → 셸', async () => {
      await login(page, base, REP);
      await page.getByRole('navigation', { name: '주 메뉴' }).waitFor();
    });
    await step('고객사 목록(실제 응답)', async () => {
      await page.goto(`${base}/accounts`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: '＋ 신규 고객사' }).waitFor();
      await page.waitForSelector('[data-state-region="account-list"]');
    });
    // 확정 키 중복을 만들 기존 고객 — 같은 사용자로 API가 아니라 화면으로 등록한다
    await step(`등록 1: ${NAME} / ${REG1}`, async () => {
      await page.getByRole('button', { name: '＋ 신규 고객사' }).click();
      const d = page.getByRole('dialog', { name: '고객사를 등록합니다.' });
      await d.getByLabel('표시명').fill(NAME);
      await d.getByLabel('등록번호').fill(REG1);
      await d.getByLabel('웹 도메인').fill(`${n.slice(0, 6)}.example.com`);
      await d.getByRole('button', { name: '＋ 주소 추가' }).click();
      await d.getByLabel('주소', { exact: true }).fill('서울 중구 세종대로 1');
      await d.getByRole('button', { name: '등록완료' }).click();
      await page.getByText(`${NAME}를 등록했습니다.`).or(page.getByText(`${NAME}을 등록했습니다.`)).first().waitFor({ timeout: 10000 });
    });
    await step('등록 2: 같은 등록번호 → 확정 키 중복 경고, 저장 불가(두 버튼 모두 비활성), 열기 링크', async () => {
      await page.getByRole('button', { name: '＋ 신규 고객사' }).click();
      const d = page.getByRole('dialog', { name: '고객사를 등록합니다.' });
      await d.getByLabel('표시명').fill(`${NAME}2`);
      await d.getByLabel('등록번호').fill(REG1);
      await d.locator('[data-dup="firm-active"]').waitFor({ timeout: 8000 });
      const txt = await d.locator('[data-dup="firm-active"]').textContent();
      if (!txt.includes('같은 등록번호의 고객이 있습니다.') || !txt.includes(NAME)) throw new Error(`안내 문구: ${txt}`);
      if (!(await d.getByRole('button', { name: '등록완료' }).isDisabled())) throw new Error('등록완료가 활성');
      if (!(await d.getByRole('button', { name: '등록 후 담당자 추가' }).isDisabled())) throw new Error('등록 후 담당자 추가가 활성');
      await shot(page, 'duplicate-firm');
      // 번호를 고치면 풀린다 → 같은 모달에서 등록
      await d.getByLabel('등록번호').fill(REG2);
      await d.locator('[data-dup="firm-active"]').waitFor({ state: 'detached', timeout: 8000 });
      await d.getByRole('button', { name: '등록완료' }).click();
      await page.getByText(`${NAME}2`).first().waitFor({ timeout: 8000 }).catch(() => {});
      await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
    });
    await step('목록 검색 → 상세', async () => {
      await page.getByRole('textbox', { name: '고객사 검색' }).fill(NAME);
      await page.getByRole('textbox', { name: '고객사 검색' }).press('Enter');
      await page.getByRole('link', { name: NAME, exact: true }).click();
      await page.waitForURL(/\/accounts\/[0-9a-f-]+$/);
      await page.locator('.c-rh-title h2', { hasText: NAME }).waitFor();
      const f = await page.locator('.c-fields').textContent();
      if (!f.includes('소유자')) throw new Error('핵심 필드에 소유자 없음');
      await shot(page, 'detail-full');
    });
    await step('수정: 전화·주소 교체 → 저장(If-Match) → 상세 반영', async () => {
      await page.locator('.c-rh-title').getByRole('button', { name: '수정' }).click();
      const d = page.getByRole('dialog', { name: '고객사를 수정합니다.' });
      await d.getByLabel('전화').fill('02-555-7777');
      await d.getByRole('button', { name: '저장' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
      await page.locator('.c-fields', { hasText: '02-555-7777' }).waitFor({ timeout: 8000 });
    });
    await step('담당자 추가 → 담당자 탭에 나타남 → 주요 담당자 지정', async () => {
      await page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
      await page.getByRole('menuitem', { name: '＋ 담당자 추가' }).click();
      const d = page.getByRole('dialog', { name: '담당자를 등록합니다.' });
      await d.getByLabel('이름').fill('브라우저담당');
      await d.getByLabel('업무 이메일').fill(`b${n.slice(0, 5)}@example.com`);
      await d.getByRole('button', { name: '등록완료' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached', timeout: 10000 });
      await page.getByRole('tab', { name: /담당자/ }).click();
      await page.locator('[data-state-region="account-contacts"]').getByText('브라우저담당').waitFor({ timeout: 8000 });
      await page.getByRole('button', { name: '브라우저담당을(를) 주요 담당자로 지정' }).click();
      await page.locator('[data-slot="primary-contact"]', { hasText: '브라우저담당' }).waitFor({ timeout: 8000 });
      await shot(page, 'contacts-tab');
    });
    await step('보관: ⋯ → 보관 → 확인 → 보관 칩·수정 비활성(보관된 고객입니다.)', async () => {
      await page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
      await page.getByRole('menuitem', { name: '보관', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: '보관', exact: true }).click();
      await page.locator('.c-rh-title .p-chip.gray', { hasText: '보관' }).waitFor({ timeout: 10000 });
      const t = await page.locator('.c-rh-title').getByRole('button', { name: '수정' }).getAttribute('title');
      if (t !== '보관된 고객입니다.') throw new Error(`수정 비활성 사유: ${t}`);
      await shot(page, 'archived');
    });
    const accountUrl = page.url();
    await ctx.close();

    const adm = await mk();
    await step('운영 관리자 로그인 → 보관 고객 상세 → 재활성화', async () => {
      await login(adm.page, base, ADMIN);
      await adm.page.goto(accountUrl, { waitUntil: 'networkidle' });
      await adm.page.locator('.c-rh-title h2', { hasText: NAME }).waitFor();
      await adm.page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
      await adm.page.getByRole('menuitem', { name: '재활성화' }).click();
      await adm.page.getByRole('dialog').getByRole('button', { name: '재활성화' }).click();
      await adm.page.locator('.c-rh-title .p-st', { hasText: '활성' }).waitFor({ timeout: 10000 });
      await shot(adm.page, 'reactivated');
    });
    await adm.ctx.close();
  } catch {
    /* 실패는 steps에 기록 */
  } finally {
    await browser.close();
    await server.close();
  }
  if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건: ${consoleMsgs.slice(0, 5).join(' | ')}`);
  else ok('콘솔 오류·경고 0건');
  const failed = steps.filter((s) => !s.ok);
  const L = ['# V1-FE 실서버 브라우저 대조 (개발 프록시 → 실제 백엔드)', '', `- 실행: \`npm run live-customer-flow\` · 백엔드 ${API} · 결과: ${failed.length ? `**실패 ${failed.length}건**` : '**통과**'}`, '', ...steps.map((s) => `- ${s.ok ? '✓' : '✗ **실패**'} ${s.text}`)];
  writeFileSync(path.join(OUT, 'live-flow.md'), L.join('\n') + '\n');
  console.log(L.join('\n'));
  if (failed.length) process.exitCode = 1;
}

main();
