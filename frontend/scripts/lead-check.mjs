// V2-FE Lead 화면 브라우저 확인 — 실제 경로(/leads …)를 devtools 모드 빌드로 열어 실제 브라우저(Playwright Chromium)로 본다.
// 백엔드 핸들러는 구현 전이라 `/api/v1/leads*`·`/accounts*`·`/contacts*`·`/lookups/*` 응답은 계약 기준 가짜 응답 계층(src/dev/lead/fakeLeadServer.ts)이 준다 —
// 그 파일을 Node용으로 묶어(.compare-tmp/fake-lead) Playwright route에서 호출한다(앱 번들에는 아무것도 들어가지 않는다).
// `/auth/me`는 scripts/mock-auth.mjs. **실서버 대조가 아니다**(Backend 최종 HEAD 뒤 코디네이터가 따로 지시).
//
// 사용: npm run lead-check      (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-lead에 빌드)
// 결과: docs/lead-check/summary.md · contrast.md, 스크린샷 docs/screenshots/v2fe-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1440·1100·1024·390 × (Lead 목록·상세 5상태·등록·수정·이동 확인·부적격·전환 모달·재개·이관): 페이지 가로 스크롤 없음, 콘솔 오류·경고 0
//  2. 그려진 값 기준 대비 전수(4.5:1, 승인 예외만 남는지) — 위 화면 전부 + 열린 레이어
//  3. 키보드만으로: 등록 → 접촉 시작 → 적격 → 전환, 닫은 뒤 초점 복귀(등록·수정·이동 확인·부적격·전환·재개·이관)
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
const OUT = path.join(FRONTEND_DIR, 'docs/lead-check');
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
    build: { ssr: 'src/dev/lead/fakeLeadServer.ts', outDir: '.compare-tmp/fake-lead', emptyOutDir: true, minify: false, rollupOptions: { output: { entryFileNames: 'fake.mjs', format: 'es' } } },
  });
  return import(pathToFileURL(path.join(FRONTEND_DIR, '.compare-tmp/fake-lead/fake.mjs')).href);
}

async function newPage(browser, fake, theme, width, consoleMsgs, label, { role = 'SALES_REP', viewer = 'rep', height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  await mockAuth(ctx, { role });
  const server = fake.createFakeLeadServer({ role: viewer });
  await ctx.route(/\/api\/v1\/(leads|accounts|contacts|lookups)(\/|\?|$)/, async (route) => {
    const req = route.request();
    const res = await server.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() });
  });
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('chz-lead-check-init')) {
        sessionStorage.clear();
        sessionStorage.setItem('chz-lead-check-init', '1');
      }
    } catch {
      /* 무시 */
    }
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page, server };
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
  await page.screenshot({ path: path.join(SHOTS, `v2fe-${name}.png`), fullPage: false });
}

const HEAD = '.c-rh-title h2';
const bar = (page) => page.locator('[data-slot="stage-bar"]');
const header = (page) => page.locator('.c-rh-title');

async function main() {
  const fake = await loadFake();
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-lead');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4797, strictPort: false, open: false }, logLevel: 'silent' });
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
      { name: 'Lead 목록', id: 'list', url: '/leads', ready: '.c-gridbody tr[data-row-id]' },
      { name: 'Lead 목록(전환 필터)', id: 'list-converted', url: '/leads?status=converted', ready: '.c-gridbody tr[data-row-id]' },
      { name: 'Lead 상세(신규)', id: 'detail-new', url: '/leads/l-0232', ready: HEAD },
      { name: 'Lead 상세(접촉중)', id: 'detail-contacting', url: '/leads/l-0233', ready: HEAD },
      { name: 'Lead 상세(적격)', id: 'detail-qualified', url: '/leads/l-0231', ready: HEAD },
      { name: 'Lead 상세(부적격)', id: 'detail-disqualified', url: '/leads/l-0234', ready: '[data-slot="disqualified-info"]' },
      { name: 'Lead 상세(전환)', id: 'detail-converted', url: '/leads/l-0235', ready: '[data-state-region="lead-conversion"]' },
    ];
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, fake, theme, width, consoleMsgs, label);
        for (const s of SCREENS) {
          await open(page, base, s.url, s.ready);
          const hs = await hScroll(page);
          layout.push({ theme, width, screen: s.name, hScroll: hs });
          if (hs) fail(`${label} ${s.name}: 페이지 가로 스크롤`);
          await scan(page, theme, `${s.name} @${width}`, contrast);
          if (width === 1440 || width === 390) await shot(page, `${s.id}-${theme}-${width}`);
        }

        const modalScene = async (screenName, shotId, openIt, closeIt) => {
          await openIt();
          await page.waitForSelector('.c-layer');
          await page.waitForTimeout(150);
          const hs = await hScroll(page);
          layout.push({ theme, width, screen: screenName, hScroll: hs });
          if (hs) fail(`${label} ${screenName}: 페이지 가로 스크롤`);
          await scan(page, theme, `${screenName} @${width}`, contrast);
          if (width === 1440 || width === 390) await shot(page, `${shotId}-${theme}-${width}`);
          await closeIt();
          await page.waitForSelector('.c-layer', { state: 'detached' });
        };
        const esc2 = async () => {
          await page.keyboard.press('Escape');
          const discard = page.getByRole('button', { name: '버리고 닫기' });
          if (await discard.isVisible().catch(() => false)) await discard.click();
        };

        // 등록 모달(입력 있음 → 닫기 확인)
        await open(page, base, '/leads', '.c-gridbody tr[data-row-id]');
        await modalScene(
          '등록 모달',
          'form-new',
          async () => {
            await page.getByRole('button', { name: '＋ 신규 Lead' }).click();
            const d = page.getByRole('dialog', { name: 'Lead를 등록합니다.' });
            await d.getByLabel('소유자').waitFor();
            await d.getByLabel('회사').fill('브라우저확인상사');
            await d.getByLabel('출처').selectOption({ label: '소개' });
          },
          esc2,
        );

        // 수정 모달
        await open(page, base, '/leads/l-0233', HEAD);
        await modalScene('수정 모달', 'form-edit', () => header(page).getByRole('button', { name: '수정' }).click(), esc2);

        // 이동 확인 창(신규 → 접촉중)
        await open(page, base, '/leads/l-0232', HEAD);
        await modalScene('이동 확인 창', 'move-confirm', () => bar(page).locator('[data-stage-id="CONTACTING"]').click(), async () => page.getByRole('dialog').getByRole('button', { name: '취소' }).click());

        // 부적격 처리(기타 → 비고 필수)
        await open(page, base, '/leads/l-0233', HEAD);
        await modalScene(
          '부적격 처리 모달',
          'disqualify',
          async () => {
            await bar(page).getByRole('button', { name: '부적격 처리' }).click();
            const d = page.getByRole('dialog');
            await d.getByLabel('사유').selectOption({ label: '기타' });
          },
          async () => page.getByRole('dialog').getByRole('button', { name: '취소' }).click().then(() => page.getByRole('button', { name: '버리고 닫기' }).click()),
        );

        // 전환 모달(약한 중복 후보 → 기존 고객 연결)
        await open(page, base, '/leads/l-0231', HEAD);
        await modalScene(
          '전환 모달(중복 후보)',
          'convert-dup',
          async () => {
            await header(page).getByRole('button', { name: '▶ 전환' }).click();
            await page.waitForSelector('[data-dup="weak"]', { timeout: 6000 });
          },
          async () => {
            const d = page.getByRole('dialog');
            await d.getByRole('button', { name: /이 고객에 연결/ }).first().click();
            await d.getByRole('radio', { name: '기존 담당자' }).click();
            await d.getByLabel('연결할 담당자').waitFor();
            layout.push({ theme, width, screen: '전환 모달(기존 고객·기존 담당자)', hScroll: await hScroll(page) });
            if (await hScroll(page)) fail(`${label} 전환 모달(기존 고객·기존 담당자): 페이지 가로 스크롤`);
            await scan(page, theme, `전환 모달(기존 고객·기존 담당자) @${width}`, contrast);
            if (width === 1440 || width === 390) await shot(page, `convert-existing-${theme}-${width}`);
            await esc2();
          },
        );
        await ctx.close();

        // 영업 관리자: 재개 · 이관
        const mgr = await newPage(browser, fake, theme, width, consoleMsgs, `${label}/manager`, { role: 'SALES_MANAGER', viewer: 'manager' });
        await open(mgr.page, base, '/leads/l-0234', HEAD);
        await mgr.page.waitForSelector('.c-rh-title button:has-text("재개")');
        layout.push({ theme, width, screen: 'Lead 상세(부적격, 관리자)', hScroll: await hScroll(mgr.page) });
        await scan(mgr.page, theme, `Lead 상세(부적격, 관리자) @${width}`, contrast);
        await mgr.page.locator('.c-rh-title').getByRole('button', { name: '재개' }).click();
        await mgr.page.waitForSelector('.c-layer');
        layout.push({ theme, width, screen: '재개 모달', hScroll: await hScroll(mgr.page) });
        await scan(mgr.page, theme, `재개 모달 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(mgr.page, `reopen-${theme}-${width}`);
        await mgr.page.keyboard.press('Escape');
        await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
        await open(mgr.page, base, '/leads/l-0233', HEAD);
        await mgr.page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
        await mgr.page.getByRole('menuitem', { name: '소유자 이관' }).click();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').waitFor();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').selectOption({ label: '한민재 · 영업 담당자' });
        layout.push({ theme, width, screen: '이관 모달', hScroll: await hScroll(mgr.page) });
        await scan(mgr.page, theme, `이관 모달 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(mgr.page, `transfer-${theme}-${width}`);
        await mgr.ctx.close();
      }
    }

    // ------------------------------------------------------------ 3. 닫은 뒤 초점 복귀
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, fake, theme, 1440, consoleMsgs, `${theme}/focus`);
      const check = async (p, name, how, expectedKey) => {
        await p.waitForTimeout(150);
        const a = await active(p);
        const ok = a.key === expectedKey;
        focus.push({ theme, name, how, active: a.desc, expected: expectedKey, ok });
        if (!ok) fail(`${theme} 초점 복귀 ${name}(${how}): ${a.desc} (기대 ${expectedKey})`);
      };
      await open(page, base, '/leads', '.c-gridbody tr[data-row-id]');
      for (const how of ['Esc', '✕', '취소']) {
        await page.getByRole('button', { name: '＋ 신규 Lead' }).click();
        await page.waitForSelector('.c-layer');
        if (how === 'Esc') await page.keyboard.press('Escape');
        else if (how === '✕') await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
        else await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
        await page.waitForSelector('.c-layer', { state: 'detached' });
        await check(page, '신규 Lead 모달', how, 'new-lead');
      }
      await open(page, base, '/leads/l-0233', HEAD);
      await header(page).getByRole('button', { name: '수정' }).click();
      await page.waitForSelector('.c-layer');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check(page, '수정 모달', 'Esc', 'act-update');
      await bar(page).locator('[data-stage-id="QUALIFIED"]').click();
      await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check(page, '이동 확인 창', '취소', 'step-QUALIFIED');
      await bar(page).getByRole('button', { name: '부적격 처리' }).click();
      await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check(page, '부적격 처리 모달', '취소', 'act-disqualify');
      await open(page, base, '/leads/l-0231', HEAD);
      await header(page).getByRole('button', { name: '▶ 전환' }).click();
      await page.waitForSelector('.c-layer');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check(page, '전환 모달', 'Esc', 'act-convert');
      await bar(page).locator('[data-stage-id="CONVERTED"]').click();
      await page.waitForSelector('.c-layer');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check(page, '전환 모달(진행 바에서 연 경우)', 'Esc', 'step-CONVERTED');
      await ctx.close();

      const mgr = await newPage(browser, fake, theme, 1440, consoleMsgs, `${theme}/focus-mgr`, { role: 'SALES_MANAGER', viewer: 'manager' });
      await open(mgr.page, base, '/leads/l-0233', HEAD);
      await mgr.page.locator('.c-rh-title').getByRole('button', { name: '더보기' }).click();
      await mgr.page.getByRole('menuitem', { name: '소유자 이관' }).click();
      await mgr.page.getByRole('dialog').getByLabel('새 소유자').waitFor();
      await mgr.page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
      await check(mgr.page, '소유자 이관 모달', '취소', 'act-more');
      await open(mgr.page, base, '/leads/l-0234', HEAD);
      await mgr.page.locator('.c-rh-title').getByRole('button', { name: '재개' }).click();
      await mgr.page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
      await check(mgr.page, '재개 모달', '취소', 'act-reopen');
      await mgr.ctx.close();
    }

    // ------------------------------------------------------------ 3. 키보드만으로: 등록 → 접촉 시작 → 적격 → 전환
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
      await open(page, base, '/leads', '.c-gridbody tr[data-row-id]');
      await page.mouse.click(2, 2);
      await page.evaluate(() => document.activeElement && document.activeElement.blur());
      await step('신규 Lead 버튼까지 Tab → Enter', async () => {
        await tabTo(page, (a) => a.key === 'new-lead', 80);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        const a = await active(page);
        if (a.name !== 'companyName') throw new Error(`첫 초점이 회사가 아님(${a.desc})`);
      });
      await step('회사 입력 → 등록완료 Enter → 초점 신규 Lead 버튼', async () => {
        await page.keyboard.type('키보드리드상사');
        await page.keyboard.press('Tab');
        await page.keyboard.type('김키보드'); // 전환의 새 담당자 이름(필수)이 된다
        await tabTo(page, (a) => a.desc.includes('등록완료'), 40);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForTimeout(200);
        const a = await active(page);
        if (a.key !== 'new-lead') throw new Error(`닫은 뒤 초점이 신규 Lead 버튼이 아님(${a.desc})`);
      });
      await step('검색 → 행 링크 Enter → 상세(신규)', async () => {
        await page.getByRole('textbox', { name: 'Lead 검색' }).focus();
        await page.keyboard.type('키보드리드');
        await page.keyboard.press('Enter');
        await page.waitForSelector('tr[data-row-id]');
        await tabTo(page, (a) => a.desc.startsWith('a:') && a.desc.includes('키보드리드'), 30);
        await page.keyboard.press('Enter');
        await page.waitForSelector(HEAD);
        if ((await page.locator(HEAD).textContent()) !== '키보드리드상사') throw new Error('상세 제목이 다름');
      });
      await step('진행 바 Tab → → → Enter → 이동(접촉중)', async () => {
        await tabTo(page, (a) => a.key === 'step-NEW', 40);
        await page.keyboard.press('ArrowRight');
        const a = await active(page);
        if (a.key !== 'step-CONTACTING') throw new Error(`→ 뒤 초점이 접촉중이 아님(${a.desc})`);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        await tabTo(page, (x) => x.desc === 'button:이동', 6);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForSelector('.c-rh-title .p-st.doing:has-text("접촉중")');
        await page.waitForTimeout(200);
        const b = await active(page);
        if (b.key !== 'step-CONTACTING') throw new Error(`닫은 뒤 초점이 접촉중 단계가 아님(${b.desc})`);
      });
      await step('→ Enter → 이동(적격)', async () => {
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        await tabTo(page, (x) => x.desc === 'button:이동', 6);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForSelector('.c-rh-title .p-st.doing:has-text("적격")');
        await page.waitForTimeout(200);
      });
      await step('▶ 전환 Enter → 전환 Enter → 전환 칩·결과·초점', async () => {
        await tabTo(page, (a) => a.key === 'act-convert', 40);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        await tabTo(page, (a) => a.inLayer && a.desc.startsWith('button') && a.desc.includes('전환'), 80);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForSelector('[data-state-region="lead-conversion"]');
        await page.waitForTimeout(300);
        const a = await active(page);
        if (a.desc === 'body') throw new Error('닫은 뒤 초점이 body로 풀림');
      });
      keyboard.push({ theme, ok, steps });
      await shot(page, `keyboard-converted-${theme}-1440`);
      await ctx.close();
    }

    // ------------------------------------------------------------ 결과 문서
    const below = contrast.filter((c) => c.ratio === null || c.ratio < c.need);
    const realFail = below.filter((c) => !c.exception);
    for (const c of realFail) fail(`대비 미달(예외 아님) ${c.theme} ${c.screen}: "${c.text}" ${c.fg}/${c.bg} ${c.ratio}<${c.need} (${c.where})`);
    if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건`);

    const L = ['# V2-FE Lead 화면 브라우저 확인', '', '- 실행: `npm run lead-check` (Playwright Chromium, devtools 모드 빌드, 응답은 **계약 기준 가짜 응답 계층** — 실서버 대조 아님)', `- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}건 중 미달 ${below.length}건(예외 아닌 것 ${realFail.length}건)`, ''];
    if (failures.length) L.push('## 실패', '', ...failures.map((f) => `- ${esc(f)}`), '');
    L.push('## 폭 × 테마 × 화면 — 페이지 가로 스크롤', '', '| 테마 | 폭 | 화면 | 가로 스크롤 |', '|---|---|---|---|');
    for (const r of layout) L.push(`| ${r.theme} | ${r.width} | ${r.screen} | ${r.hScroll ? '**있음**' : '없음'} |`);
    L.push('', '## 닫은 뒤 초점 복귀', '', '| 테마 | 대상 | 방법 | 초점 | 기대(data-focus-key) | 결과 |', '|---|---|---|---|---|---|');
    for (const f of focus) L.push(`| ${f.theme} | ${esc(f.name)} | ${esc(f.how)} | ${esc(f.active)} | ${esc(f.expected)} | ${f.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 키보드만으로: 등록 → 접촉 시작 → 적격 → 전환', '');
    for (const k of keyboard) L.push(`- ${k.theme}: ${k.ok ? '통과' : '**실패**'} — ${k.steps.join(' → ')}`);
    L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${esc(c)}`).join('\n') : '- 오류·경고 0건');
    writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

    const C = ['# V2-FE 대비 전수 검사 (그려진 값 기준)', '', `검사 ${contrast.length}건. 기준 4.5:1(24px 이상 또는 18.66px 이상 굵게는 3:1, 장식 글리프 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤(frontend/docs/contrast-exceptions.md).`, ''];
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
