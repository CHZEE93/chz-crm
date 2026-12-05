// V5-FE 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 관리자·영업 담당자, CRM_AUTH_ALLOWED_ORIGINS에 http://localhost:5199)
//   CRM_DEV_API=http://127.0.0.1:18182 CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_REP_EMAIL=… CRM_LIVE_USER_PASSWORD=… CRM_LIVE_UOM_ID=… npm run live-catalog-flow
//
// 흐름: 운영 관리자 로그인(UI) → (대조용 상품 두 개를 API로 시드 — 등록 화면은 아직 없다) → 상품 목록 → 상세 → 수정(코드 중복 오류 → 정상 저장)
//       → 비활성 → 활성 → 영업 담당자 로그인으로 읽기 전용(편집 버튼 없음). 결과: docs/catalog-check/live-flow.md. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(FRONTEND_DIR, 'docs/catalog-check');
mkdirSync(OUT, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const ADMIN = process.env.CRM_LIVE_ADMIN_EMAIL;
const REP = process.env.CRM_LIVE_REP_EMAIL;
const PASS = process.env.CRM_LIVE_USER_PASSWORD;
const UOM = process.env.CRM_LIVE_UOM_ID;
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5199);
if (!ADMIN || !REP || !PASS || !UOM) throw new Error('CRM_LIVE_ADMIN_EMAIL·CRM_LIVE_REP_EMAIL·CRM_LIVE_USER_PASSWORD·CRM_LIVE_UOM_ID가 필요하다');

const steps = [];
const consoleMsgs = [];
const httpErrors = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));

const tag = Date.now().toString(36);
const CODE_A = `PX-${tag}-A`;
const CODE_B = `PX-${tag}-B`;

async function login(page, base, email) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(PASS);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

/** 로그인된 브라우저 세션으로 상품 시드(등록 화면이 없다). CSRF 토큰은 /auth/me에서 */
async function seed(page, code, name, basePrice) {
  return page.evaluate(
    async ([code, name, basePrice, uom]) => {
      const me = await (await fetch('/api/v1/auth/me')).json();
      const res = await fetch('/api/v1/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken, 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ code, name, type: 'GOODS', uomId: uom, basePrice, isSellable: true }),
      });
      return res.status;
    },
    [code, name, basePrice, UOM],
  );
}

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400) httpErrors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
    });
    page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));

    await login(page, base, ADMIN);
    ok('운영 관리자 로그인(UI) 성공');
    check((await seed(page, CODE_A, '프록시 대조 상품 A', '1000')) === 201 && (await seed(page, CODE_B, '프록시 대조 상품 B', '2000')) === 201, '대조용 상품 2개 시드(API 201)');

    await page.goto(`${base}/products`, { waitUntil: 'networkidle' });
    await page.waitForSelector('tr[data-row-id]');
    await page.getByRole('textbox', { name: '상품 검색' }).fill(`PX-${tag}`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('tr[data-row-id]').length === 2);
    ok('상품 목록: 검색(q) → 시드 2건');
    check((await page.locator('button:has-text("신규 상품")').count()) === 0, '목록에 신규 상품 버튼 없음');

    await page.getByRole('link', { name: CODE_A }).click();
    await page.waitForSelector('.c-rh-title h2');
    check((await page.locator('.c-rh-title h2').textContent()).includes(CODE_A), '상세 열림(실제 단건 응답)');
    check((await page.locator('.c-actions button').allTextContents()).join('|').includes('수정'), '운영 관리자: 수정·비활성 버튼 보임');

    // 수정: 코드 중복 → 필드 오류 → 정상 저장
    await page.getByRole('button', { name: '수정' }).click();
    const dlg = page.locator('[role="dialog"]:not([hidden])');
    await dlg.waitFor();
    const code = dlg.getByRole('textbox', { name: /코드/ });
    await code.fill(CODE_B);
    await dlg.getByRole('button', { name: '저장' }).click();
    await page.waitForSelector('[aria-invalid="true"]');
    const errText = await page.evaluate(() => {
      const el = document.querySelector('[aria-invalid="true"]');
      const id = el?.getAttribute('aria-describedby')?.split(' ').pop();
      return { msg: id ? document.getElementById(id)?.textContent : null, focused: document.activeElement === el };
    });
    check(errText.msg?.includes('이미 사용 중인 상품 코드입니다.') && errText.focused, `코드 중복: 실서버 422 → 코드 칸 아래 "${errText.msg}", 초점 코드 칸 ${errText.focused}`);
    await code.fill(`${CODE_A}-2`);
    const name = dlg.getByRole('textbox', { name: /명칭/ });
    await name.fill('프록시 대조 상품 A(수정)');
    await dlg.getByRole('button', { name: '저장' }).click();
    await dlg.waitFor({ state: 'detached' });
    await page.waitForSelector(`.c-rh-title h2:has-text("${CODE_A}-2")`);
    ok('수정 저장(실서버 PATCH If-Match) → 상세 제목 갱신');

    // 비활성 → 활성
    await page.getByRole('button', { name: '비활성', exact: true }).click();
    await page.locator('[role="dialog"]:not([hidden])').getByRole('button', { name: '비활성으로 바꾸기' }).click();
    await page.waitForSelector('.p-chip.gray:has-text("비활성")');
    ok('비활성 전환(실서버 deactivate) → 회색 칩');
    await page.getByRole('button', { name: '활성으로 전환' }).click();
    await page.locator('[role="dialog"]:not([hidden])').getByRole('button', { name: '활성으로 바꾸기' }).click();
    await page.waitForSelector('.p-chip.success:has-text("활성")');
    ok('활성 전환(실서버 activate) → 초록 칩');
    // 새로고침해도 서버 상태가 유지된다
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.p-chip.success:has-text("활성")');
    ok('새로고침 뒤에도 활성(서버 상태)');

    // 영업 담당자: 읽기 전용
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const rp = await ctx2.newPage();
    rp.on('response', (r) => {
      if (r.status() >= 400) httpErrors.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname} (reader)`);
    });
    rp.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[reader ${m.type()}] ${m.text()}`);
    });
    await login(rp, base, REP);
    await rp.goto(`${base}/products/${page.url().split('/').pop()}`, { waitUntil: 'networkidle' });
    await rp.waitForSelector('.c-rh-title h2');
    const btns = await rp.locator('.c-actions button').count();
    check(btns === 0, `영업 담당자: 상세에 편집 버튼 ${btns}개(0이어야 함)`);
    await rp.goto(`${base}/products`, { waitUntil: 'networkidle' });
    await rp.waitForSelector('tr[data-row-id]');
    ok('영업 담당자: 목록 조회(catalog.read)');
    await ctx2.close();
    await ctx.close();
  } finally {
    await browser.close();
    await server.close();
  }
  // 브라우저가 4xx 응답을 자원 오류로 남긴다 — 의도한 것: 코드 중복 422, 로그인 전 /auth/me 401
  const unexpected = consoleMsgs.filter((m) => !m.includes('status of 422') && !m.includes('status of 401'));
  if (unexpected.length) bad(`콘솔 오류·경고: ${unexpected.join(' / ')}`);
  const failed = steps.filter((s) => !s.ok);
  writeFileSync(
    path.join(OUT, 'live-flow.md'),
    ['# 개발 프록시 실서버 흐름 (V5-FE)', '', `실행 ${new Date().toISOString()} · 개발 서버 → 실제 API(\`CRM_DEV_API\`) · 실제 PostgreSQL`, '', ...steps.map((s) => `- ${s.ok ? '✅' : '❌'} ${s.text}`), '', `콘솔 오류·경고(의도한 422·로그인 전 401 제외): ${unexpected.length}건`, '', '4xx 응답 목록:', ...httpErrors.map((h) => `- ${h}`), ''].join('\n'),
  );
  if (failed.length) {
    console.error(failed.map((f) => ' - ' + f.text).join('\n'));
    process.exit(1);
  }
  console.log(`[live-catalog-flow] 통과 — ${steps.length}단계, docs/catalog-check/live-flow.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
