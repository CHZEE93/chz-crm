/* global document */
// V9-FE 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드**에 붙어 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드를 띄워 둔다: compose api + 시드 관리자·영업 담당자, CRM_AUTH_ALLOWED_ORIGINS=["http://localhost:5799"])
//   CRM_DEV_API=http://127.0.0.1:19713 CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npm run live-admin-flow
//
// 흐름: 운영 관리자 로그인(UI) → 사용자 등록(가상 사용자, 비밀번호는 가려진 칸) → 역할 변경(세션 폐기 안내) → 비활성 → 재활성
//       → 공통 코드 값 추가 → 사용 안 함 → 기업 설정 이름 수정(원래대로) → Audit Log에서 방금 조작 확인
//       → 영업 담당자: 관리 메뉴 없음·주소 직접 접근은 권한 없음.
// 비밀번호는 실행마다 만든 무작위 값이며 URL·저장소·콘솔에 남지 않는지 확인한다(값은 출력하지 않는다). 결과: docs/admin-check/live-flow.md. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(FRONTEND_DIR, 'docs/admin-check');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const ADMIN = process.env.CRM_LIVE_ADMIN_EMAIL;
const ADMIN_PW = process.env.CRM_LIVE_ADMIN_PASSWORD;
const REP = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const DEV_PW = process.env.CRM_LIVE_DEV_PASSWORD;
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5799);
if (!ADMIN || !ADMIN_PW || !DEV_PW) throw new Error('CRM_LIVE_ADMIN_EMAIL·CRM_LIVE_ADMIN_PASSWORD·CRM_LIVE_DEV_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const urls = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));

const tag = Date.now().toString(36);
const NEW_PW = randomBytes(12).toString('hex');
const NEW_EMAIL = `flow-${tag}@example.invalid`;
const NEW_NAME = `흐름 사용자 ${tag}`;
const CODE = `FL${tag}`.toUpperCase().slice(0, 12);
const CODE_LABEL = `흐름 분류 ${tag}`;

async function login(page, base, email, password) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

const dialog = (page) => page.locator('[role="dialog"]:not([hidden])').last();

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
    });
    page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));
    page.on('framenavigated', (f) => urls.push(f.url()));
    page.on('response', (r) => {
      if (r.status() >= 400) consoleMsgs.push(`[http ${r.status()}] ${r.request().method()} ${new URL(r.url()).pathname}`);
    });
    await login(page, base, ADMIN, ADMIN_PW);
    ok('운영 관리자 로그인');

    // ---------------------------------------------------------------- 사용자 등록
    await page.goto(`${base}/admin/users`, { waitUntil: 'networkidle' });
    await page.waitForSelector('tr[data-row-id]');
    const total0 = await page.locator('tr[data-row-id]').count();
    ok(`사용자 목록 ${total0}건`);
    await page.getByRole('button', { name: /사용자 등록/ }).click();
    const dlg = dialog(page);
    await dlg.locator('[data-role]').first().waitFor();
    await dlg.getByLabel(/이메일/).fill(NEW_EMAIL);
    await dlg.getByLabel(/표시명/).fill(NEW_NAME);
    await dlg.getByLabel(/초기 비밀번호/).fill(NEW_PW);
    check((await dlg.getByLabel(/초기 비밀번호/).getAttribute('type')) === 'password', '비밀번호 칸이 가려져 있다(type=password)');
    await dlg.getByRole('checkbox', { name: '영업 담당자' }).check();
    await page.screenshot({ path: path.join(SHOTS, 'live-admin-user-create-light-1440.png') });
    // 중복 이메일 → 이메일 칸 아래(시드 사용자 이메일)
    await dlg.getByLabel(/이메일/).fill(REP);
    await dlg.getByRole('button', { name: '등록', exact: true }).click();
    await page.waitForSelector('[data-field="email"] [data-field-error]');
    const dupText = await page.locator('[data-field="email"] [data-field-error]').textContent();
    check(dupText?.includes('이미 등록된 이메일') && (await dlg.isVisible()), `중복 이메일(409)이 이메일 칸 아래에 "${dupText}" — 모달 유지`);
    check((await dlg.getByLabel(/초기 비밀번호/).inputValue()) === '', '제출 뒤 비밀번호 칸이 비워졌다');
    await dlg.getByLabel(/이메일/).fill(NEW_EMAIL);
    await dlg.getByLabel(/초기 비밀번호/).fill(NEW_PW);
    await dlg.getByRole('button', { name: '등록', exact: true }).click();
    await page.waitForSelector('.c-drawer [data-slot="email"]');
    check((await page.locator('.c-drawer [data-slot="email"]').textContent()) === NEW_EMAIL, '등록 성공 → 서랍에 새 사용자');
    check((await page.locator('input[type="password"]').count()) === 0 || (await page.locator('input[type="password"]').evaluateAll((els) => els.every((e) => e.value === ''))), '등록 뒤 화면에 비밀번호 값이 남지 않음');

    // ---------------------------------------------------------------- 역할 변경(세션 폐기 안내)
    await page.getByRole('button', { name: '역할 변경' }).click();
    const rdlg = dialog(page);
    await rdlg.locator('[data-role]').first().waitFor();
    const notice = await rdlg.locator('[data-slot="roles-session-notice"]').textContent();
    check(Boolean(notice?.includes('세션이 모두 종료')), `역할 변경 창의 세션 폐기 안내: "${notice}"`);
    await rdlg.getByRole('checkbox', { name: '영업 관리자' }).check();
    await page.screenshot({ path: path.join(SHOTS, 'live-admin-user-roles-light-1440.png') });
    await rdlg.getByRole('button', { name: '역할 변경' }).click();
    await page.waitForSelector('.c-drawer [data-slot="roles"]:has-text("영업 관리자")');
    ok('역할 변경 성공 → 서랍에 영업 담당자, 영업 관리자');

    // ---------------------------------------------------------------- 비활성 → 재활성
    await page.getByRole('button', { name: '비활성', exact: true }).click();
    await dialog(page).getByRole('button', { name: '비활성으로 바꾸기' }).click();
    await page.waitForSelector('.c-drawer .p-chip.gray:has-text("비활성")');
    await page.screenshot({ path: path.join(SHOTS, 'live-admin-user-inactive-light-1440.png') });
    ok('비활성 전환 → 서랍 칩 비활성');
    // 비활성 사용자의 로그인 거부(다른 브라우저 컨텍스트)
    {
      const dctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const dp = await dctx.newPage();
      await dp.goto(`${base}/login`, { waitUntil: 'networkidle' });
      await dp.getByLabel('이메일').fill(NEW_EMAIL);
      await dp.getByLabel('비밀번호').fill(NEW_PW);
      await dp.getByRole('button', { name: '로그인' }).click();
      await dp.waitForSelector('[role="alert"], .p-hint.err, [data-state="error"]');
      check(new URL(dp.url()).pathname.startsWith('/login'), '비활성 사용자의 로그인은 거부되어 로그인 화면에 머문다');
      await dctx.close();
    }
    await page.getByRole('button', { name: '재활성' }).click();
    await dialog(page).getByRole('button', { name: '활성으로 바꾸기' }).click();
    await page.waitForSelector('.c-drawer .p-chip.success:has-text("활성")');
    ok('재활성 → 서랍 칩 활성');
    // 본인 서랍: 막힌 버튼 + 사유
    await page.goto(`${base}/admin/users?q=ci-admin`, { waitUntil: 'networkidle' });
    await page.locator('tr[data-row-id] [data-row-link]').first().click();
    await page.waitForSelector('.c-drawer [data-slot="email"]');
    const selfRoles = page.getByRole('button', { name: '역할 변경' });
    check((await selfRoles.getAttribute('aria-disabled')) === 'true' && Boolean(await selfRoles.getAttribute('title')), `본인 서랍: 역할 변경 막힘 + 사유 "${await selfRoles.getAttribute('title')}"`);
    await page.screenshot({ path: path.join(SHOTS, 'live-admin-user-self-light-1440.png') });

    // ---------------------------------------------------------------- 공통 코드
    await page.goto(`${base}/admin/codes?set=ACCOUNT_CLASS`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-state-region="code-values"] tr[data-row-id]');
    await page.getByRole('button', { name: /코드 추가/ }).click();
    const cdlg = dialog(page);
    await cdlg.getByLabel(/^코드/).fill(CODE);
    await cdlg.getByLabel(/표시명/).fill(CODE_LABEL);
    await cdlg.getByLabel(/순서/).fill('90');
    await cdlg.getByRole('button', { name: '저장' }).click();
    await page.waitForSelector(`tr:has-text("${CODE_LABEL}")`);
    ok(`코드 값 추가: ${CODE}`);
    await page.getByRole('button', { name: `코드 편집: ${CODE_LABEL}` }).click();
    const edlg = dialog(page);
    await edlg.getByRole('button', { name: '사용 안 함으로 바꾸기' }).click();
    await dialog(page).getByRole('button', { name: '사용 안 함으로 바꾸기' }).click();
    await page.waitForSelector(`tr:has-text("${CODE_LABEL}") .p-chip.gray`);
    await page.screenshot({ path: path.join(SHOTS, 'live-admin-codes-light-1440.png') });
    ok('코드 값 사용 안 함 → 표 칩 사용 안 함');

    // ---------------------------------------------------------------- 기업 설정
    await page.goto(`${base}/admin/company`, { waitUntil: 'networkidle' });
    const nameBox = page.getByLabel('기업명');
    const orig = await nameBox.inputValue();
    await nameBox.fill(`${orig} ${tag}`);
    await page.getByRole('button', { name: '변경사항 저장' }).click();
    await page.waitForSelector('[data-toast], .p-toast');
    await page.screenshot({ path: path.join(SHOTS, 'live-admin-company-light-1440.png') });
    ok('기업명 수정 저장');
    await nameBox.fill(orig);
    await page.getByRole('button', { name: '변경사항 저장' }).click();
    await page.waitForFunction((v) => document.querySelector('input[name="name"]')?.value === v, orig);
    ok('기업명 원래대로');

    // ---------------------------------------------------------------- Audit Log
    await page.goto(`${base}/admin/audit-log?type=company_membership`, { waitUntil: 'networkidle' });
    await page.waitForSelector('tr[data-row-id]');
    const text = await page.locator('[data-state-region="audit-list"]').innerText();
    for (const want of ['사용자 등록', '역할 변경', '사용자 비활성', '사용자 재활성']) check(text.includes(want), `감사 기록에 "${want}"`);
    check(text.includes('역할: 영업 담당자 → 영업 담당자, 영업 관리자') || text.includes('영업 관리자'), '역할 변경 요약이 이름으로 읽힌다');
    check(!text.includes('복합 값'), '요약에 (복합 값) 표기 없음');
    check(!text.includes(NEW_PW), '감사 기록 화면에 비밀번호 없음');
    await page.screenshot({ path: path.join(SHOTS, 'live-admin-audit-light-1440.png') });
    await page.goto(`${base}/admin/audit-log`, { waitUntil: 'networkidle' });
    const rows = await page.locator('tr[data-row-id]').count();
    check(rows > 0, `Audit Log 전체 ${rows}행(더 보기: ${await page.getByRole('button', { name: '더 보기' }).count()})`);

    // ---------------------------------------------------------------- 비밀번호가 남지 않았는지
    const store = await page.evaluate(() => JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage } }));
    check(!store.includes(NEW_PW), '로컬·세션 저장소에 비밀번호 없음');
    check(!urls.some((u) => u.includes(NEW_PW)), 'URL 이동 기록에 비밀번호 없음');
    check(!consoleMsgs.some((m) => m.includes(NEW_PW)), '콘솔 메시지에 비밀번호 없음');
    await ctx.close();

    // ---------------------------------------------------------------- 영업 담당자
    const rctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const rp = await rctx.newPage();
    rp.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`rep [${m.type()}] ${m.text()}`);
    });
    await login(rp, base, REP, DEV_PW);
    await rp.goto(`${base}/dashboard`, { waitUntil: 'networkidle' });
    check((await rp.getByRole('link', { name: '사용자', exact: true }).count()) === 0 && (await rp.getByRole('link', { name: 'Audit Log' }).count()) === 0, '영업 담당자: 관리 메뉴가 보이지 않음');
    await rp.goto(`${base}/admin/users`, { waitUntil: 'networkidle' });
    check((await rp.getByText('이 화면을 볼 권한이 없습니다.').count()) > 0, '영업 담당자: 주소 직접 접근은 권한 없음');
    await rp.screenshot({ path: path.join(SHOTS, 'live-admin-forbidden-light-1440.png') });
    await rctx.close();
  } finally {
    await browser.close();
    await server.close();
  }
  // 허용하는 4xx: 의도한 409(중복 이메일 한 건)와 로그인 전 `/auth/me` 401(로그인 화면이 열릴 때마다 1번). 그 밖은 실패
  const unexpected = consoleMsgs.filter((m) => !(m.includes('409') || m.includes('401')));
  for (const m of unexpected) bad(`콘솔·HTTP: ${m}`);
  const failed = steps.filter((s) => !s.ok);
  writeFileSync(
    path.join(OUT, 'live-flow.md'),
    ['# 시스템 관리 실서버 브라우저 흐름 (V9-FE)', '', `실행 ${new Date().toISOString()} · API ${API}`, '', ...steps.map((s) => `- ${s.ok ? '확인' : '실패'}: ${s.text}`), '', `## 콘솔·HTTP 메시지: ${consoleMsgs.length}건`, ...consoleMsgs.map((m) => `- ${m}`), ''].join('\n'),
  );
  if (failed.length) {
    console.error(`[live-admin-flow] 실패 ${failed.length}건\n` + failed.map((s) => ' - ' + s.text).join('\n'));
    process.exit(1);
  }
  console.log(`[live-admin-flow] 통과 — ${steps.length}단계, 결과 docs/admin-check/live-flow.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
