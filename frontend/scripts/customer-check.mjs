// V1-FE·V1-FE-b 고객사·담당자 화면 브라우저 확인 — 실제 경로(/accounts …)를 devtools 모드 빌드로 열어 실제 브라우저(Playwright Chromium)로 본다.
// 백엔드 핸들러는 구현 전이라 `/api/v1/accounts*`·`/contacts*`·`/lookups/*` 응답은 계약 기준 가짜 응답 계층(src/dev/customer/fakeCustomerServer.ts)이 준다 —
// 그 파일을 Node용으로 묶어(.compare-tmp/fake-customer) Playwright route에서 호출한다(앱 번들에는 아무것도 들어가지 않는다).
// `/auth/me`는 scripts/mock-auth.mjs. **실서버 대조가 아니다**(Backend 구현 뒤 live 시험).
//
// 사용: npm run customer-check      (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-customer에 빌드)
// 결과: docs/customer-check/summary.md · contrast.md, 스크린샷 docs/screenshots/v1fe-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1440·1100·1024·390 × (고객사 목록·상세 전체/요약/보관·담당자 목록·상세·등록 모달(중복 경고)·수정 모달·보관 확인·보관 차단): 페이지 가로 스크롤 없음, 콘솔 오류·경고 0
//  2. 그려진 값 기준 대비 전수(4.5:1, 승인 예외만 남는지) — 위 화면 전부 + 열린 레이어
//  3. 키보드만으로: 등록 → 중복 경고 → (사유) → 등록완료 → 목록 → 상세 → 수정(중복 해소) → 저장 → 보관, 닫은 뒤 초점 복귀(등록·수정·보관 확인·Esc·✕·취소)
//  4. V1-FE-b: 분류 필터 메뉴·소유자·분류 선택 폼·소유자 이관 모달(영업 관리자)·담당자 비활성화 창·비활성 담당자 화면 — 폭 × 테마 × 대비 전수, 이관·비활성화 키보드 흐름, 닫은 뒤 초점 복귀
// 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/customer-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const failures = [];
const fail = (m) => failures.push(m);
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

async function loadFake() {
  await build({
    root: FRONTEND_DIR,
    configFile: false,
    logLevel: 'warn',
    build: { ssr: 'src/dev/customer/fakeCustomerServer.ts', outDir: '.compare-tmp/fake-customer', emptyOutDir: true, minify: false, rollupOptions: { output: { entryFileNames: 'fake.mjs', format: 'es' } } },
  });
  return import(pathToFileURL(path.join(FRONTEND_DIR, '.compare-tmp/fake-customer/fake.mjs')).href);
}

async function newPage(browser, fake, theme, width, consoleMsgs, label, { role = 'SALES_REP', viewer = 'rep', height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  await mockAuth(ctx, { role });
  const server = fake.createFakeCustomerServer({ role: viewer });
  await ctx.route(/\/api\/v1\/(accounts|contacts|lookups)(\/|\?|$)/, async (route) => {
    const req = route.request();
    const res = await server.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() });
  });
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('chz-customer-check-init')) {
        sessionStorage.clear();
        sessionStorage.setItem('chz-customer-check-init', '1');
      }
    } catch {
      /* 무시 */
    }
  });
  const page = await ctx.newPage();
  // 의도한 409(보관 차단 시나리오)는 브라우저가 `Failed to load resource`로 한 줄 남긴다 — 그 한 건만 건너뛴다(앱 오류가 아니다)
  const allow = { n409: 0 };
  page.on('console', (m) => {
    if (/status of 409/.test(m.text()) && allow.n409 > 0) {
      allow.n409 -= 1;
      return;
    }
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page, server, allow };
}

async function open(page, base, url, ready) {
  await page.goto(base + url, { waitUntil: 'networkidle' });
  await page.waitForSelector(ready, { timeout: 15000 });
  await page.mouse.move(2, 2);
}

const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
async function scan(page, theme, screen, contrast) {
  const rs = await page.evaluate(contrastInPage);
  for (const r of rs) contrast.push({ theme, screen, ...r });
}
const active = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return { desc: 'body', key: null, inLayer: false };
    return {
      desc: `${a.tagName.toLowerCase()}${a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}:${(a.textContent || '').trim().slice(0, 24)}`,
      key: a.getAttribute('data-focus-key'),
      name: a.getAttribute('name'),
      inLayer: !!a.closest('.c-layer'),
    };
  });

/** Tab으로 `pred(active)`가 될 때까지(최대 n번) — 키보드만으로 도달 */
async function tabTo(page, pred, n = 60, shift = false) {
  for (let i = 0; i < n; i += 1) {
    const a = await active(page);
    if (pred(a)) return a;
    await page.keyboard.press(shift ? 'Shift+Tab' : 'Tab');
  }
  const a = await active(page);
  if (pred(a)) return a;
  throw new Error(`Tab ${n}번 안에 도달하지 못함 (마지막 초점 ${a.desc})`);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `v1fe-${name}.png`), fullPage: false });
}

async function main() {
  const fake = await loadFake();
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-customer');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4795, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const consoleMsgs = [];
  const layout = [];
  const contrast = [];
  const focus = [];
  const keyboard = [];

  try {
    // ------------------------------------------------------------ 1·2. 폭 × 테마 × 화면
    const SCREENS = [
      { name: '고객사 목록', id: 'accounts-list', url: '/accounts', ready: '.c-gridbody tr[data-row-id]' },
      { name: '고객사 상세(전체)', id: 'account-detail-full', url: '/accounts/a-0031', ready: '.c-rh-title h2', wait: '[data-slot="primary-contact"]' },
      { name: '고객사 상세(담당자 탭)', id: 'account-detail-contacts', url: '/accounts/a-0031?tab=contacts', ready: '[data-state-region="account-contacts"] table' },
      { name: '고객사 상세(요약)', id: 'account-detail-summary', url: '/accounts/a-0102', ready: '[data-slot="summary-note"]' },
      { name: '고객사 상세(보관)', id: 'account-detail-archived', url: '/accounts/a-0200', ready: '.c-rh-title h2' },
      { name: '담당자 목록', id: 'contacts-list', url: '/contacts', ready: '.c-gridbody tr[data-row-id]' },
      { name: '담당자 상세', id: 'contact-detail', url: '/contacts/c-0001', ready: '.c-rh-title h2' },
    ];
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page, allow } = await newPage(browser, fake, theme, width, consoleMsgs, label);
        for (const s of SCREENS) {
          await open(page, base, s.url, s.ready);
          if (s.wait) await page.waitForSelector(s.wait, { timeout: 8000 });
          const hs = await hScroll(page);
          layout.push({ theme, width, screen: s.name, hScroll: hs });
          if (hs) fail(`${label} ${s.name}: 페이지 가로 스크롤`);
          await scan(page, theme, `${s.name} @${width}`, contrast);
          if (width === 1440 || width === 390) await shot(page, `${s.id}-${theme}-${width}`);
        }

        // 등록 모달 + 중복 경고(약한 후보·확정 키)
        await open(page, base, '/accounts', '.c-gridbody tr[data-row-id]');
        await page.getByRole('button', { name: '＋ 신규 고객사' }).click();
        const dlg = page.getByRole('dialog', { name: '고객사를 등록합니다.' });
        await dlg.getByLabel('표시명').fill('우진어패럴');
        await dlg.getByLabel('등록번호').fill('1234567890');
        await page.waitForSelector('[data-dup="weak"]', { timeout: 6000 });
        await page.waitForSelector('[data-dup="firm-active"]', { timeout: 6000 });
        await dlg.getByRole('button', { name: '＋ 주소 추가' }).click();
        layout.push({ theme, width, screen: '등록 모달(중복 경고)', hScroll: await hScroll(page) });
        if (await hScroll(page)) fail(`${label} 등록 모달: 페이지 가로 스크롤`);
        await scan(page, theme, `등록 모달(중복 경고) @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `account-form-duplicates-${theme}-${width}`);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: '버리고 닫기' }).click();

        // 수정 모달
        await open(page, base, '/accounts/a-0031', '.c-rh-title h2');
        await page.locator('.c-rh-title').getByRole('button', { name: '수정' }).click();
        await page.waitForSelector('.c-layer');
        layout.push({ theme, width, screen: '수정 모달', hScroll: await hScroll(page) });
        await scan(page, theme, `수정 모달 @${width}`, contrast);
        await page.keyboard.press('Escape');

        // V1-FE-b: 분류 필터 메뉴 · 필터 적용 목록
        await open(page, base, '/accounts', '.c-gridbody tr[data-row-id]');
        await page.getByRole('button', { name: /^분류/ }).click();
        await page.waitForSelector('[role="menu"]');
        layout.push({ theme, width, screen: '분류 필터 메뉴', hScroll: await hScroll(page) });
        await scan(page, theme, `분류 필터 메뉴 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `classification-filter-${theme}-${width}`);
        await page.getByRole('menuitemradio', { name: '유통' }).click();
        await page.waitForSelector('button:has-text("분류: 유통")');
        await page.waitForTimeout(150);
        layout.push({ theme, width, screen: '분류 필터 적용', hScroll: await hScroll(page) });
        await scan(page, theme, `분류 필터 적용 @${width}`, contrast);

        // V1-FE-b: 등록 모달(소유자·분류 선택)
        await open(page, base, '/accounts', '.c-gridbody tr[data-row-id]');
        await page.getByRole('button', { name: '＋ 신규 고객사' }).click();
        const dlg2 = page.getByRole('dialog', { name: '고객사를 등록합니다.' });
        await dlg2.getByLabel('소유자').waitFor();
        await dlg2.getByLabel('분류').selectOption({ label: '서비스' });
        layout.push({ theme, width, screen: '등록 모달(소유자·분류)', hScroll: await hScroll(page) });
        await scan(page, theme, `등록 모달(소유자·분류) @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `account-form-owner-class-${theme}-${width}`);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: '버리고 닫기' }).click(); // 분류를 골랐으므로 닫기 확인이 나온다
        await page.waitForSelector('.c-layer', { state: 'detached' });

        // V1-FE-b: 담당자 비활성화 창 → 비활성 담당자 화면
        await open(page, base, '/contacts/c-0002', '.c-rh-title h2');
        await page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
        await page.getByRole('menuitem', { name: '비활성화' }).click();
        await page.getByRole('dialog').getByLabel('사유').fill('퇴사(브라우저 확인)');
        layout.push({ theme, width, screen: '담당자 비활성화 창', hScroll: await hScroll(page) });
        await scan(page, theme, `담당자 비활성화 창 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `contact-deactivate-${theme}-${width}`);
        await page.getByRole('dialog').getByRole('button', { name: '비활성화' }).click();
        await page.waitForSelector('.c-layer', { state: 'detached' });
        await page.waitForSelector('.c-rh-title .p-chip.gray');
        await page.waitForTimeout(150);
        layout.push({ theme, width, screen: '담당자 상세(비활성)', hScroll: await hScroll(page) });
        if (await hScroll(page)) fail(`${label} 담당자 상세(비활성): 페이지 가로 스크롤`);
        await scan(page, theme, `담당자 상세(비활성) @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `contact-inactive-${theme}-${width}`);

        // 보관 확인 + 차단(열린 거래 링크)
        await open(page, base, '/accounts/a-0031', '.c-rh-title h2');
        await page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
        await page.getByRole('menuitem', { name: '보관' }).click();
        await page.waitForSelector('.c-layer');
        await scan(page, theme, `보관 확인 @${width}`, contrast);
        allow.n409 = 1;
        await page.getByRole('dialog').getByRole('button', { name: '보관' }).click();
        await page.waitForSelector('[data-slot="open-work"]');
        layout.push({ theme, width, screen: '보관 차단', hScroll: await hScroll(page) });
        await scan(page, theme, `보관 차단 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `archive-blocked-${theme}-${width}`);
        await ctx.close();

        // V1-FE-b: 소유자 이관 모달(영업 관리자)
        const mgr = await newPage(browser, fake, theme, width, consoleMsgs, `${label}/manager`, { role: 'SALES_MANAGER', viewer: 'manager' });
        await open(mgr.page, base, '/accounts/a-0031', '.c-rh-title h2');
        await mgr.page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
        await mgr.page.getByRole('menuitem', { name: '소유자 이관' }).click();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').waitFor();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').selectOption({ label: '한민재 · 영업 담당자' });
        layout.push({ theme, width, screen: '소유자 이관 모달', hScroll: await hScroll(mgr.page) });
        if (await hScroll(mgr.page)) fail(`${label} 소유자 이관 모달: 페이지 가로 스크롤`);
        await scan(mgr.page, theme, `소유자 이관 모달 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(mgr.page, `transfer-modal-${theme}-${width}`);
        await mgr.ctx.close();
      }
    }

    // ------------------------------------------------------------ 3. 닫은 뒤 초점 복귀
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, fake, theme, 1440, consoleMsgs, `${theme}/focus`);
      const check = async (name, how, expectedKey) => {
        await page.waitForTimeout(150);
        const a = await active(page);
        const ok = a.key === expectedKey;
        focus.push({ theme, name, how, active: a.desc, expected: expectedKey, ok });
        if (!ok) fail(`${theme} 초점 복귀 ${name}(${how}): ${a.desc} (기대 ${expectedKey})`);
      };
      await open(page, base, '/accounts', '.c-gridbody tr[data-row-id]');
      for (const how of ['Esc', '✕', '취소']) {
        await page.getByRole('button', { name: '＋ 신규 고객사' }).click();
        await page.waitForSelector('.c-layer');
        if (how === 'Esc') await page.keyboard.press('Escape');
        else if (how === '✕') await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
        else await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
        await page.waitForSelector('.c-layer', { state: 'detached' });
        await check('신규 고객사 모달', how, 'new-account');
      }
      await open(page, base, '/accounts/a-0077', '.c-rh-title h2');
      await page.locator('.c-rh-title').getByRole('button', { name: '수정' }).click();
      await page.waitForSelector('.c-layer');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check('수정 모달', 'Esc', 'act-update');
      await page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
      await page.getByRole('menuitem', { name: '보관' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check('보관 확인 창', '취소', 'act-more');
      await ctx.close();

      // V1-FE-b: 이관 모달(영업 관리자) Esc·취소·완료, 비활성화 창 취소·완료 — 닫은 뒤 초점
      const mgr = await newPage(browser, fake, theme, 1440, consoleMsgs, `${theme}/focus-mgr`, { role: 'SALES_MANAGER', viewer: 'manager' });
      const checkM = async (name, how, expectedKey) => {
        await mgr.page.waitForTimeout(150);
        const a = await active(mgr.page);
        const ok = a.key === expectedKey;
        focus.push({ theme, name, how, active: a.desc, expected: expectedKey, ok });
        if (!ok) fail(`${theme} 초점 복귀 ${name}(${how}): ${a.desc} (기대 ${expectedKey})`);
      };
      await open(mgr.page, base, '/accounts/a-0031', '.c-rh-title h2');
      const openTransfer = async () => {
        await mgr.page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
        await mgr.page.getByRole('menuitem', { name: '소유자 이관' }).click();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').waitFor();
      };
      await openTransfer();
      await mgr.page.keyboard.press('Escape');
      await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
      await checkM('소유자 이관 모달', 'Esc', 'act-more');
      await openTransfer();
      await mgr.page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
      await checkM('소유자 이관 모달', '취소', 'act-more');
      await openTransfer();
      await mgr.page.getByRole('dialog').getByLabel('새 소유자').selectOption({ label: '한민재 · 영업 담당자' });
      await mgr.page.getByRole('dialog').getByRole('button', { name: '이관' }).click();
      await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
      await checkM('소유자 이관 모달', '이관 완료', 'act-more');
      await mgr.ctx.close();

      const rep = await newPage(browser, fake, theme, 1440, consoleMsgs, `${theme}/focus-deact`);
      await open(rep.page, base, '/contacts/c-0001', '.c-rh-title h2');
      await rep.page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
      await rep.page.getByRole('menuitem', { name: '비활성화' }).click();
      await rep.page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await rep.page.waitForSelector('.c-layer', { state: 'detached' });
      await rep.page.waitForTimeout(150);
      {
        const a = await active(rep.page);
        const ok = a.key === 'act-more';
        focus.push({ theme, name: '담당자 비활성화 창', how: '취소', active: a.desc, expected: 'act-more', ok });
        if (!ok) fail(`${theme} 초점 복귀 담당자 비활성화 창(취소): ${a.desc}`);
      }
      await rep.page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
      await rep.page.getByRole('menuitem', { name: '비활성화' }).click();
      await rep.page.getByRole('dialog').getByLabel('사유').fill('퇴사');
      await rep.page.getByRole('dialog').getByRole('button', { name: '비활성화' }).click();
      await rep.page.waitForSelector('.c-layer', { state: 'detached' });
      await rep.page.waitForTimeout(300);
      {
        // 영업 담당자는 비활성화 뒤 남는 행위가 없어 `⋯`가 사라진다 — 같은 헤더 액션 영역의 첫 요소(수정)로
        const a = await active(rep.page);
        const ok = a.key === 'act-update';
        focus.push({ theme, name: '담당자 비활성화 창', how: '비활성화 완료(⋯ 사라짐)', active: a.desc, expected: 'act-update', ok });
        if (!ok) fail(`${theme} 초점 복귀 담당자 비활성화 창(완료): ${a.desc}`);
      }
      await rep.ctx.close();
    }

    // ------------------------------------------------------------ 3. 키보드만으로 한 번에
    for (const theme of THEMES) {
      const label = `${theme}/keyboard`;
      const { ctx, page } = await newPage(browser, fake, theme, 1440, consoleMsgs, label);
      const steps = [];
      let ok = true;
      const step = async (name, fn) => {
        try {
          await fn();
          steps.push(`${name} ✓`);
        } catch (e) {
          ok = false;
          steps.push(`${name} ✗(${esc(e.message).slice(0, 90)})`);
          fail(`${label} ${name}: ${e.message}`);
        }
      };
      await open(page, base, '/accounts', '.c-gridbody tr[data-row-id]');
      await page.mouse.click(2, 2); // 초점을 문서 처음으로 — 이후 키보드만
      await page.evaluate(() => document.activeElement && document.activeElement.blur());
      await step('신규 고객사 버튼까지 Tab → Enter', async () => {
        await tabTo(page, (a) => a.key === 'new-account', 80);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        const a = await active(page);
        if (a.name !== 'name') throw new Error(`첫 초점이 표시명이 아님(${a.desc})`);
      });
      await step('표시명·전화 입력 → 중복 경고(약한 후보)', async () => {
        await page.keyboard.type('키보드고객');
        await tabTo(page, (a) => a.name === 'phone', 12);
        await page.keyboard.type('02-555-0131'); // 세림전자 전화와 같다
        await page.waitForSelector('[data-dup="weak"]', { timeout: 6000 });
      });
      await step('신규 생성 사유 입력 → 등록완료 Enter', async () => {
        await tabTo(page, (a) => a.name === 'duplicateOverrideReason', 12);
        await page.keyboard.type('다른 지점(키보드 확인)');
        await tabTo(page, (a) => a.desc.includes('등록완료'), 40);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForTimeout(200);
        const a = await active(page);
        if (a.key !== 'new-account') throw new Error(`닫은 뒤 초점이 신규 고객사 버튼이 아님(${a.desc})`);
      });
      await step('검색 입력 → 행 링크 Enter → 상세', async () => {
        await tabTo(page, (a) => a.desc.startsWith('input') && a.desc.includes('고객사 검색'), 10, false).catch(async () => {
          await page.getByRole('textbox', { name: '고객사 검색' }).focus();
        });
        await page.keyboard.type('키보드고객');
        await page.keyboard.press('Enter');
        await page.waitForSelector('tr[data-row-id]');
        await tabTo(page, (a) => a.desc.startsWith('a:') && a.desc.includes('키보드고객'), 30);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-rh-title h2');
        if ((await page.locator('.c-rh-title h2').textContent()) !== '키보드고객') throw new Error('상세 제목이 다름');
      });
      await step('수정 Enter → 전화 고치기(중복 해소) → 저장 Enter → 초점 수정', async () => {
        await tabTo(page, (a) => a.key === 'act-update', 40);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        await tabTo(page, (a) => a.name === 'phone', 20);
        await page.keyboard.press('Control+A');
        await page.keyboard.type('02-777-0000');
        await page.waitForFunction(() => !document.querySelector('[data-dup="weak"]'), null, { timeout: 6000 });
        await tabTo(page, (a) => a.desc.includes('저장'), 40);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForTimeout(200);
        const a = await active(page);
        if (a.key !== 'act-update') throw new Error(`닫은 뒤 초점이 수정 버튼이 아님(${a.desc})`);
        if (!(await page.locator('.c-fields').textContent()).includes('02-777-0000')) throw new Error('저장한 전화가 상세에 없음');
      });
      await step('더보기 → 보관 → 확인 → 보관 칩, 초점 더보기', async () => {
        await tabTo(page, (a) => a.key === 'act-more', 20);
        await page.keyboard.press('Enter');
        await page.waitForSelector('[role="menu"]');
        await page.keyboard.press('ArrowDown');
        let a = await active(page);
        for (let i = 0; i < 4 && !a.desc.includes('보관'); i += 1) {
          await page.keyboard.press('ArrowDown');
          a = await active(page);
        }
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        await tabTo(page, (x) => x.desc === 'button:보관', 6);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForSelector('.c-rh-title .p-chip.gray');
        await page.waitForTimeout(250);
        const b = await active(page);
        if (b.key !== 'act-more') throw new Error(`닫은 뒤 초점이 더보기가 아님(${b.desc})`);
      });
      keyboard.push({ theme, ok, steps });
      await shot(page, `keyboard-archived-${theme}-1440`);
      await ctx.close();
    }

    // ------------------------------------------------------------ 4. V1-FE-b 키보드만으로: 이관(영업 관리자)·비활성화(영업 담당자)
    for (const theme of THEMES) {
      const label = `${theme}/keyboard-b`;
      const steps = [];
      let ok = true;
      const mk = () => async (name, fn) => {
        try {
          await fn();
          steps.push(`${name} ✓`);
        } catch (e) {
          ok = false;
          steps.push(`${name} ✗(${esc(e.message).slice(0, 90)})`);
          fail(`${label} ${name}: ${e.message}`);
        }
      };
      const mgr = await newPage(browser, fake, theme, 1440, consoleMsgs, label, { role: 'SALES_MANAGER', viewer: 'manager' });
      const step = mk();
      await open(mgr.page, base, '/accounts/a-0031', '.c-rh-title h2');
      await mgr.page.evaluate(() => document.activeElement && document.activeElement.blur());
      await step('더보기 → 소유자 이관 Enter', async () => {
        await tabTo(mgr.page, (a) => a.key === 'act-more', 30);
        await mgr.page.keyboard.press('Enter');
        await mgr.page.waitForSelector('[role="menu"]');
        let a = await active(mgr.page);
        for (let i = 0; i < 6 && !a.desc.includes('소유자 이관'); i += 1) {
          await mgr.page.keyboard.press('ArrowDown');
          a = await active(mgr.page);
        }
        await mgr.page.keyboard.press('Enter');
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').waitFor();
      });
      await step('새 소유자 선택(↓) → 이관 Enter → 닫힘·초점 더보기·소유자 갱신', async () => {
        await tabTo(mgr.page, (a) => a.name === 'ownerUserId', 6);
        await mgr.page.keyboard.press('ArrowDown');
        await mgr.page.keyboard.press('ArrowDown');
        await tabTo(mgr.page, (a) => a.desc.includes('이관') && a.desc.startsWith('button'), 8);
        await mgr.page.keyboard.press('Enter');
        await mgr.page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await mgr.page.waitForTimeout(250);
        const a = await active(mgr.page);
        if (a.key !== 'act-more') throw new Error(`닫은 뒤 초점이 더보기가 아님(${a.desc})`);
        if (!(await mgr.page.locator('.c-fields').textContent()).includes('한도윤') && !(await mgr.page.locator('.c-fields').textContent()).includes('한민재')) throw new Error('소유자가 바뀌지 않음');
      });
      keyboard.push({ theme, ok, steps: steps.map((s) => `[이관] ${s}`) });
      await shot(mgr.page, `keyboard-transfer-${theme}-1440`);
      await mgr.ctx.close();

      const steps2 = [];
      let ok2 = true;
      const rep = await newPage(browser, fake, theme, 1440, consoleMsgs, label, {});
      const step2 = async (name, fn) => {
        try {
          await fn();
          steps2.push(`${name} ✓`);
        } catch (e) {
          ok2 = false;
          steps2.push(`${name} ✗(${esc(e.message).slice(0, 90)})`);
          fail(`${label} ${name}: ${e.message}`);
        }
      };
      await open(rep.page, base, '/contacts/c-0001', '.c-rh-title h2');
      await rep.page.evaluate(() => document.activeElement && document.activeElement.blur());
      await step2('더보기 → 비활성화 Enter', async () => {
        await tabTo(rep.page, (a) => a.key === 'act-more', 30);
        await rep.page.keyboard.press('Enter');
        await rep.page.waitForSelector('[role="menu"]');
        await rep.page.keyboard.press('Enter');
        await rep.page.getByRole('dialog').getByLabel('사유').waitFor();
      });
      await step2('사유 입력 → 비활성화 Enter → 비활성 칩·초점 수정', async () => {
        await rep.page.keyboard.type('퇴사(키보드 확인)');
        await tabTo(rep.page, (a) => a.desc === 'button:비활성화', 6);
        await rep.page.keyboard.press('Enter');
        await rep.page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await rep.page.waitForSelector('.c-rh-title .p-chip.gray');
        await rep.page.waitForTimeout(300);
        const a = await active(rep.page);
        if (a.key !== 'act-update') throw new Error(`닫은 뒤 초점이 수정 버튼이 아님(${a.desc})`);
      });
      keyboard.push({ theme, ok: ok2, steps: steps2.map((s) => `[비활성화] ${s}`) });
      await shot(rep.page, `keyboard-deactivated-${theme}-1440`);
      await rep.ctx.close();
    }

    // ------------------------------------------------------------ 결과 문서
    const below = contrast.filter((c) => c.ratio === null || c.ratio < c.need);
    const realFail = below.filter((c) => !c.exception);
    for (const c of realFail) fail(`대비 미달(예외 아님) ${c.theme} ${c.screen}: "${c.text}" ${c.fg}/${c.bg} ${c.ratio}<${c.need} (${c.where})`);
    if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건`);

    const L = ['# V1-FE·V1-FE-b 고객사·담당자 브라우저 확인', '', '- 실행: `npm run customer-check` (Playwright Chromium, devtools 모드 빌드, 응답은 **계약 기준 가짜 응답 계층** — 실서버 대조 아님)', `- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}건 중 미달 ${below.length}건(예외 아닌 것 ${realFail.length}건)`, ''];
    if (failures.length) L.push('## 실패', '', ...failures.map((f) => `- ${esc(f)}`), '');
    L.push('## 폭 × 테마 × 화면 — 페이지 가로 스크롤', '', '| 테마 | 폭 | 화면 | 가로 스크롤 |', '|---|---|---|---|');
    for (const r of layout) L.push(`| ${r.theme} | ${r.width} | ${r.screen} | ${r.hScroll ? '**있음**' : '없음'} |`);
    L.push('', '## 닫은 뒤 초점 복귀', '', '| 테마 | 대상 | 방법 | 초점 | 기대(data-focus-key) | 결과 |', '|---|---|---|---|---|---|');
    for (const f of focus) L.push(`| ${f.theme} | ${esc(f.name)} | ${esc(f.how)} | ${esc(f.active)} | ${esc(f.expected)} | ${f.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 키보드만으로: 등록 → 중복 경고 → 수정 → 저장 → 상세 → 보관 / 이관 / 비활성화', '');
    for (const k of keyboard) L.push(`- ${k.theme}: ${k.ok ? '통과' : '**실패**'} — ${k.steps.join(' → ')}`);
    L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${esc(c)}`).join('\n') : '- 오류·경고 0건');
    writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

    const C = ['# V1-FE·V1-FE-b 대비 전수 검사 (그려진 값 기준)', '', `검사 ${contrast.length}건. 기준 4.5:1(24px 이상 또는 18.66px 이상 굵게는 3:1, 장식 글리프 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤(frontend/docs/contrast-exceptions.md).`, ''];
    C.push('## 화면별 요약', '', '| 테마 | 화면 | 검사 | 최소 대비(예외 제외) | 미달 | 예외 아닌 미달 |', '|---|---|---|---|---|---|');
    const keys = [...new Set(contrast.map((c) => `${c.theme}\u0000${c.screen}`))];
    for (const k of keys) {
      const [t, s] = k.split('\u0000');
      const rs = contrast.filter((c) => c.theme === t && c.screen === s);
      const b = rs.filter((c) => c.ratio === null || c.ratio < c.need);
      const min = Math.min(...rs.filter((c) => c.ratio !== null && !c.exception).map((c) => c.ratio));
      C.push(`| ${t} | ${s} | ${rs.length} | ${Number.isFinite(min) ? min : '-'} | ${b.length} | ${b.filter((c) => !c.exception).length} |`);
    }
    C.push('', '## 미달 항목(예외 포함, 같은 글자·색 조합은 한 번만)', '', '| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 크기 | 대비 | 기준 | 판정 |', '|---|---|---|---|---|---|---|---|---|---|');
    const seen = new Set();
    for (const c of below) {
      const key = `${c.theme}|${c.text}|${c.fg}|${c.bg}|${c.exception}`;
      if (seen.has(key)) continue;
      seen.add(key);
      C.push(`| ${c.theme} | ${esc(c.screen)} | ${esc(c.text)} | \`${esc(c.where)}\` | ${c.fg} | ${c.bg} | ${c.size ?? ''} | ${c.ratio} | ${c.need} | ${c.exception ? '예외: ' + c.exception : '**미달**'} |`);
    }
    writeFileSync(path.join(OUT, 'contrast.md'), C.join('\n') + '\n');
    console.log(L.slice(0, 3).join('\n'));
    if (failures.length) {
      console.error(failures.join('\n'));
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await new Promise((r) => server.httpServer.close(r));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
