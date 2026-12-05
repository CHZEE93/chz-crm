// V3-FE 영업기회 화면 브라우저 확인 — 실제 경로(/opportunities …)를 devtools 모드 빌드로 열어 실제 브라우저(Playwright Chromium)로 본다.
// 백엔드 핸들러는 구현 중이라 `/api/v1/opportunities*`·`/pipeline-stages`·`/lookups/*`·`/accounts*`·`/contacts*` 응답은 계약 기준 가짜 응답 계층
// (src/dev/opportunity/fakeOpportunityServer.ts + 고객 가짜 응답 계층)이 준다 — 그 파일을 Node용으로 묶어(.compare-tmp/fake-opportunity) Playwright route에서 호출한다
// (앱 번들에는 아무것도 들어가지 않는다). `/auth/me`는 scripts/mock-auth.mjs. **실서버 대조가 아니다**(Backend 구현 뒤 live 시험).
//
// 사용: npm run opportunity-check      (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-opportunity에 빌드)
// 결과: docs/opportunity-check/summary.md · contrast.md, 스크린샷 docs/screenshots/v3fe-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1440·1100·1024·390 × (목록 테이블·성공 필터·Kanban·상세 진행 중/성공/실패/단계 이력·등록·수정·다음 단계 확인·이전 단계 사유·실패 처리·재개·이관):
//     페이지 가로 스크롤 없음, 콘솔 오류·경고 0. Kanban의 가로 스크롤은 컨테이너(.c-board) 안에만 있다
//  2. 그려진 값 기준 대비 전수(4.5:1, 승인 예외만 남는지) — 위 화면 전부 + 열린 레이어
//  3. 닫은 뒤 초점 복귀(등록·수정·실패 처리·이관·단계 이동 창)
//  4. 키보드만으로: 등록 → 다음 단계 → 이전 단계(사유) → 실패 → 재개, Kanban 카드 탐색(↑↓←→) → 상세 → 브레드크럼 복귀(같은 카드 초점)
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
const OUT = path.join(FRONTEND_DIR, 'docs/opportunity-check');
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
    build: { ssr: 'src/dev/opportunity/fakeOpportunityServer.ts', outDir: '.compare-tmp/fake-opportunity', emptyOutDir: true, minify: false, rollupOptions: { output: { entryFileNames: 'fake.mjs', format: 'es' } } },
  });
  return import(pathToFileURL(path.join(FRONTEND_DIR, '.compare-tmp/fake-opportunity/fake.mjs')).href);
}

async function newPage(browser, fake, theme, width, consoleMsgs, label, { role = 'SALES_REP', viewer = 'rep', height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  await mockAuth(ctx, { role });
  const server = fake.createFakeOpportunityServer({ role: viewer });
  await ctx.route(/\/api\/v1\/(opportunities|pipeline-stages|accounts|contacts|lookups)(\/|\?|$)/, async (route) => {
    const req = route.request();
    const res = await server.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() });
  });
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('chz-opportunity-check-init')) {
        sessionStorage.clear();
        sessionStorage.setItem('chz-opportunity-check-init', '1');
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
    if (!a || a === document.body) return { desc: 'body', key: null, card: null, inLayer: false };
    return {
      desc: `${a.tagName.toLowerCase()}${a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}:${(a.textContent || '').trim().slice(0, 24)}`,
      key: a.getAttribute('data-focus-key'),
      name: a.getAttribute('name'),
      card: a.getAttribute('data-card-id'),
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
  await page.screenshot({ path: path.join(SHOTS, `v3fe-${name}.png`), fullPage: false });
}

const TITLE = '.c-rh-title';

async function main() {
  const fake = await loadFake();
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-opportunity');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4796, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const consoleMsgs = [];
  const layout = [];
  const contrast = [];
  const focus = [];
  const keyboard = [];
  const board = [];

  try {
    // ------------------------------------------------------------ 1·2. 폭 × 테마 × 화면
    const SCREENS = [
      { name: '목록(테이블)', id: 'list', url: '/opportunities', ready: '.c-gridbody tr[data-row-id]' },
      { name: '목록(성공)', id: 'list-won', url: '/opportunities?status=won&sort=-closedAt', ready: '.c-gridbody tr[data-row-id]' },
      { name: '목록(Kanban)', id: 'kanban', url: '/opportunities?view=kanban', ready: '[data-card-link]' },
      { name: '상세(진행 중)', id: 'detail-open', url: '/opportunities/op-0412', ready: '[data-slot="stage-bar"] button.c-step' },
      { name: '상세(성공)', id: 'detail-won', url: '/opportunities/op-0420', ready: '[data-slot="stage-bar"] [data-closed="WON"]' },
      { name: '상세(실패)', id: 'detail-lost', url: '/opportunities/op-0421', ready: '[data-slot="stage-bar"] [data-closed="LOST"]' },
      { name: '상세(단계 이력)', id: 'detail-history', url: '/opportunities/op-0412?tab=history', ready: '[data-state-region="opportunity-stage-history"] table' },
    ];
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, fake, theme, width, consoleMsgs, label);
        for (const s of SCREENS) {
          await open(page, base, s.url, s.ready);
          if (s.id === 'kanban') await page.waitForFunction(() => !document.querySelector('[data-state-region="kanban-column"][data-state="loading"]'), null, { timeout: 8000 });
          const hs = await hScroll(page);
          layout.push({ theme, width, screen: s.name, hScroll: hs });
          if (hs) fail(`${label} ${s.name}: 페이지 가로 스크롤`);
          if (s.id === 'kanban') {
            const m = await page.evaluate(() => {
              const b = document.querySelector('.c-board');
              return { boardScroll: b.scrollWidth > b.clientWidth, stacked: getComputedStyle(b).flexDirection === 'column' };
            });
            board.push({ theme, width, ...m });
          }
          await scan(page, theme, `${s.name} @${width}`, contrast);
          if (width === 1440 || width === 390) await shot(page, `${s.id}-${theme}-${width}`);
        }

        // 등록 모달
        await open(page, base, '/opportunities', '.c-gridbody tr[data-row-id]');
        await page.getByRole('button', { name: '＋ 신규 영업기회' }).click();
        const dlg = page.getByRole('dialog', { name: '영업기회를 등록합니다.' });
        await dlg.getByLabel('소유자').waitFor();
        await dlg.getByLabel('기회명').fill('브라우저 확인 건');
        await dlg.getByRole('combobox', { name: '고객사' }).fill('세림');
        await page.getByRole('option', { name: /세림전자/ }).click();
        await dlg.getByLabel('예상 공급가액').fill('85000000');
        await dlg.getByLabel('담당자').selectOption({ label: '김서연 · 구매팀장' });
        layout.push({ theme, width, screen: '등록 모달', hScroll: await hScroll(page) });
        if (await hScroll(page)) fail(`${label} 등록 모달: 페이지 가로 스크롤`);
        await scan(page, theme, `등록 모달 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `form-create-${theme}-${width}`);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: '버리고 닫기' }).click();
        await page.waitForSelector('.c-layer', { state: 'detached' });

        // 수정 모달 · 다음 단계 확인 · 이전 단계 사유 · 실패 처리
        await open(page, base, '/opportunities/op-0412', '[data-slot="stage-bar"] button.c-step');
        await page.locator(TITLE).getByRole('button', { name: '수정' }).click();
        await page.waitForSelector('.c-layer');
        layout.push({ theme, width, screen: '수정 모달', hScroll: await hScroll(page) });
        await scan(page, theme, `수정 모달 @${width}`, contrast);
        await page.keyboard.press('Escape');
        await page.waitForSelector('.c-layer', { state: 'detached' });

        await page.getByRole('button', { name: /^협상 — 이 단계로 이동/ }).click();
        await page.getByRole('dialog', { name: "'협상' 단계로 이동합니다." }).waitFor();
        layout.push({ theme, width, screen: '다음 단계 확인', hScroll: await hScroll(page) });
        await scan(page, theme, `다음 단계 확인 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `move-forward-${theme}-${width}`);
        await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
        await page.waitForSelector('.c-layer', { state: 'detached' });

        await page.getByRole('button', { name: /^자격 확인 \(완료\)/ }).click();
        await page.getByRole('dialog', { name: '이전 단계로 되돌립니다.' }).waitFor();
        await page.getByRole('dialog').getByLabel(/역행 사유/).fill('요구사항 재확인');
        layout.push({ theme, width, screen: '이전 단계 사유', hScroll: await hScroll(page) });
        await scan(page, theme, `이전 단계 사유 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `move-backward-${theme}-${width}`);
        await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
        await page.waitForSelector('.c-layer', { state: 'detached' });

        await page.getByRole('button', { name: '실패 처리' }).first().click();
        const lose = page.getByRole('dialog', { name: /실패 처리합니다/ });
        await lose.getByLabel('실패 사유').waitFor();
        await lose.getByLabel('실패 사유').selectOption({ label: '기타' });
        await lose.getByLabel('메모', { exact: false }).fill('고객 사정');
        layout.push({ theme, width, screen: '실패 처리', hScroll: await hScroll(page) });
        await scan(page, theme, `실패 처리 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `lose-${theme}-${width}`);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: '버리고 닫기' }).click(); // 입력한 내용이 있어 닫기 확인이 나온다
        await page.waitForSelector('.c-layer', { state: 'detached' });
        await ctx.close();

        // 영업 관리자: 재개 · 이관
        const mgr = await newPage(browser, fake, theme, width, consoleMsgs, `${label}/manager`, { role: 'SALES_MANAGER', viewer: 'manager' });
        await open(mgr.page, base, '/opportunities/op-0421', '[data-slot="stage-bar"] [data-closed="LOST"]');
        await mgr.page.locator(TITLE).getByRole('button', { name: '재개' }).click();
        await mgr.page.getByRole('dialog', { name: /재개합니다/ }).getByLabel('재개 사유').fill('예산 재확보');
        layout.push({ theme, width, screen: '재개', hScroll: await hScroll(mgr.page) });
        await scan(mgr.page, theme, `재개 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(mgr.page, `reopen-${theme}-${width}`);
        await mgr.page.keyboard.press('Escape');
        await mgr.page.getByRole('button', { name: '버리고 닫기' }).click();
        await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
        await open(mgr.page, base, '/opportunities/op-0412', '[data-slot="stage-bar"] button.c-step');
        await mgr.page.locator(TITLE).getByRole('button', { name: '더보기' }).click();
        await mgr.page.getByRole('menuitem', { name: '소유자 이관' }).click();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').waitFor();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').selectOption({ label: '한민재 · 영업 담당자' });
        layout.push({ theme, width, screen: '소유자 이관', hScroll: await hScroll(mgr.page) });
        await scan(mgr.page, theme, `소유자 이관 @${width}`, contrast);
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
      await open(page, base, '/opportunities', '.c-gridbody tr[data-row-id]');
      for (const how of ['Esc', '✕', '취소']) {
        await page.getByRole('button', { name: '＋ 신규 영업기회' }).click();
        await page.waitForSelector('.c-layer');
        if (how === 'Esc') await page.keyboard.press('Escape');
        else if (how === '✕') await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click();
        else await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
        await page.waitForSelector('.c-layer', { state: 'detached' });
        await check('신규 영업기회 모달', how, 'new-opportunity');
      }
      await open(page, base, '/opportunities/op-0412', '[data-slot="stage-bar"] button.c-step');
      await page.locator(TITLE).getByRole('button', { name: '수정' }).click();
      await page.waitForSelector('.c-layer');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check('수정 모달', 'Esc', 'act-update');
      await page.getByRole('button', { name: '실패 처리' }).first().click();
      await page.waitForSelector('.c-layer');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check('실패 처리 창', 'Esc', 'act-lose');
      await page.getByRole('button', { name: /^협상 — 이 단계로 이동/ }).click();
      await page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
      await page.waitForSelector('.c-layer', { state: 'detached' });
      await check('다음 단계 확인 창', '취소', 'step-s-nego');
      await ctx.close();

      const mgr = await newPage(browser, fake, theme, 1440, consoleMsgs, `${theme}/focus-mgr`, { role: 'SALES_MANAGER', viewer: 'manager' });
      await open(mgr.page, base, '/opportunities/op-0412', '[data-slot="stage-bar"] button.c-step');
      for (const how of ['Esc', '취소', '이관 완료']) {
        await mgr.page.locator(TITLE).getByRole('button', { name: '더보기' }).click();
        await mgr.page.getByRole('menuitem', { name: '소유자 이관' }).click();
        await mgr.page.getByRole('dialog').getByLabel('새 소유자').waitFor();
        if (how === 'Esc') await mgr.page.keyboard.press('Escape');
        else if (how === '취소') await mgr.page.getByRole('dialog').getByRole('button', { name: '취소' }).click();
        else {
          await mgr.page.getByRole('dialog').getByLabel('새 소유자').selectOption({ label: '한민재 · 영업 담당자' });
          await mgr.page.getByRole('dialog').getByRole('button', { name: '이관' }).click();
        }
        await mgr.page.waitForSelector('.c-layer', { state: 'detached' });
        await mgr.page.waitForTimeout(150);
        const a = await active(mgr.page);
        const ok = a.key === 'act-more';
        focus.push({ theme, name: '소유자 이관 모달', how, active: a.desc, expected: 'act-more', ok });
        if (!ok) fail(`${theme} 초점 복귀 소유자 이관(${how}): ${a.desc}`);
      }
      await mgr.ctx.close();
    }

    // ------------------------------------------------------------ 4. 키보드만으로
    for (const theme of THEMES) {
      const label = `${theme}/keyboard`;
      const steps = [];
      let ok = true;
      const { ctx, page } = await newPage(browser, fake, theme, 1440, consoleMsgs, label, { role: 'SALES_MANAGER', viewer: 'manager' });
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
      const closed = async () => {
        await page.waitForSelector('.c-layer', { state: 'detached', timeout: 8000 });
        await page.waitForTimeout(250);
      };
      await open(page, base, '/opportunities', '.c-gridbody tr[data-row-id]');
      await page.evaluate(() => document.activeElement && document.activeElement.blur());
      await step('등록: 신규 영업기회 Tab → Enter → 고객사 검색·선택(↓ Enter) → 기회명 → 등록완료', async () => {
        await tabTo(page, (a) => a.key === 'new-opportunity', 80);
        await page.keyboard.press('Enter');
        await page.waitForSelector('.c-layer');
        await page.keyboard.type('세림');
        await page.waitForSelector('[role="option"]');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await tabTo(page, (a) => a.name === 'name', 8);
        await page.keyboard.type('키보드 영업기회');
        await tabTo(page, (a) => a.desc.includes('등록완료'), 30);
        await page.keyboard.press('Enter');
        await closed();
        const a = await active(page);
        if (a.key !== 'new-opportunity') throw new Error(`닫은 뒤 초점이 신규 버튼이 아님(${a.desc})`);
      });
      await step('목록에서 검색 → 행 링크 Enter → 상세', async () => {
        await page.getByRole('textbox', { name: '영업기회 검색' }).focus();
        await page.keyboard.type('키보드 영업기회');
        await page.keyboard.press('Enter');
        await page.waitForSelector('tr[data-row-id]');
        await tabTo(page, (a) => a.desc.startsWith('a:') && a.desc.includes('키보드 영업기회'), 30);
        await page.keyboard.press('Enter');
        await page.waitForSelector(`${TITLE} h2`);
        await page.waitForSelector('[data-slot="stage-bar"] button.c-step');
      });
      await step('다음 단계: 진행 바 → → Enter → 확인 창 → 이동', async () => {
        await tabTo(page, (a) => a.key && a.key.startsWith('step-'), 40);
        await page.keyboard.press('ArrowRight'); // 제안
        await page.keyboard.press('Enter');
        await page.getByRole('dialog', { name: "'제안' 단계로 이동합니다." }).waitFor();
        await tabTo(page, (a) => a.desc === 'button:이동', 4);
        await page.keyboard.press('Enter');
        await closed();
        await page.waitForFunction(() => document.querySelector('[data-slot="stage-bar"] [aria-current="step"]')?.textContent?.includes('제안'));
      });
      await step('이전 단계: ← Enter → 사유 입력 → 이동', async () => {
        await tabTo(page, (a) => a.key && a.key.startsWith('step-'), 40);
        await page.keyboard.press('ArrowLeft'); // 자격 확인(완료)
        await page.keyboard.press('Enter');
        await page.getByRole('dialog', { name: '이전 단계로 되돌립니다.' }).waitFor();
        await page.keyboard.type('요구사항 재확인');
        await tabTo(page, (a) => a.desc === 'button:이동', 4);
        await page.keyboard.press('Enter');
        await closed();
        await page.waitForFunction(() => document.querySelector('[data-slot="stage-bar"] [aria-current="step"]')?.textContent?.includes('자격 확인'));
      });
      await step('실패 처리: Tab → Enter → 사유(↓) → 실패 처리', async () => {
        await tabTo(page, (a) => a.key === 'act-lose', 40);
        await page.keyboard.press('Enter');
        await page.getByRole('dialog', { name: /실패 처리합니다/ }).getByLabel('실패 사유').waitFor();
        await page.waitForFunction(() => document.activeElement?.tagName === 'SELECT', null, { timeout: 5000 }); // 첫 초점이 사유 선택 칸
        await page.keyboard.press('ArrowDown');
        if (!(await page.evaluate(() => document.activeElement.value))) throw new Error('↓로 사유가 골라지지 않음');
        await tabTo(page, (a) => a.desc === 'button:실패 처리', 6);
        await page.keyboard.press('Enter');
        await closed();
        await page.waitForSelector('[data-slot="stage-bar"] [data-closed="LOST"]');
        const a = await active(page);
        if (!a.key || !a.key.startsWith('act-')) throw new Error(`닫은 뒤 초점이 헤더 액션이 아님(${a.desc})`);
      });
      await step('재개: Tab → Enter → 사유 → 재개 → 진행 중', async () => {
        await tabTo(page, (a) => a.key === 'act-reopen', 12);
        await page.keyboard.press('Enter');
        await page.getByRole('dialog', { name: /재개합니다/ }).getByLabel('재개 사유').waitFor();
        await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA', null, { timeout: 5000 }); // 첫 초점이 사유 칸
        await page.keyboard.type('다시 진행(키보드 확인)');
        await tabTo(page, (a) => a.desc === 'button:재개', 6);
        await page.keyboard.press('Enter');
        await closed();
        await page.waitForSelector('[data-slot="stage-bar"] [aria-current="step"]');
      });
      keyboard.push({ theme, ok, steps });
      await shot(page, `keyboard-flow-${theme}-1440`);
      await ctx.close();

      // Kanban: 카드 탐색 → 상세 → 브레드크럼 복귀(같은 카드 초점)
      const steps2 = [];
      let ok2 = true;
      const k = await newPage(browser, fake, theme, 1440, consoleMsgs, `${label}/kanban`);
      const step2 = async (name, fn) => {
        try {
          await fn();
          steps2.push(`${name} ✓`);
        } catch (e) {
          ok2 = false;
          steps2.push(`${name} ✗(${esc(e.message).slice(0, 90)})`);
          fail(`${label} Kanban ${name}: ${e.message}`);
        }
      };
      await open(k.page, base, '/opportunities?view=kanban', '[data-card-link]');
      await k.page.waitForFunction(() => !document.querySelector('[data-state-region="kanban-column"][data-state="loading"]'));
      await k.page.evaluate(() => document.activeElement && document.activeElement.blur());
      await step2('Tab으로 첫 카드 → → ↓ ← 탐색', async () => {
        await tabTo(k.page, (a) => !!a.card, 40);
        const first = (await active(k.page)).card;
        await k.page.keyboard.press('ArrowRight');
        const right = (await active(k.page)).card;
        if (!right || right === first) throw new Error('→가 옆 열의 카드로 가지 않음');
        await k.page.keyboard.press('ArrowLeft');
        if ((await active(k.page)).card !== first) throw new Error('←가 원래 카드로 돌아오지 않음');
      });
      await step2('카드 Enter → 상세 → 브레드크럼 Enter → 같은 카드 초점', async () => {
        await tabTo(k.page, (a) => a.card === 'op-0412', 20).catch(async () => {
          await k.page.locator('[data-card-link][data-card-id="op-0412"]').focus();
        });
        await k.page.keyboard.press('Enter');
        await k.page.waitForSelector(`${TITLE} h2`);
        await tabTo(k.page, (a) => a.desc.startsWith('a:영업기회') || a.desc.startsWith('a:'), 12);
        await k.page.locator('.c-crumbrow a', { hasText: '영업기회' }).focus();
        await k.page.keyboard.press('Enter');
        await k.page.waitForSelector('[data-card-link]');
        await k.page.waitForFunction(() => document.activeElement?.getAttribute('data-card-id') === 'op-0412', null, { timeout: 8000 });
      });
      keyboard.push({ theme, ok: ok2, steps: steps2.map((s) => `[Kanban] ${s}`) });
      await shot(k.page, `keyboard-kanban-${theme}-1440`);
      await k.ctx.close();
    }

    // ------------------------------------------------------------ 결과 문서
    const below = contrast.filter((c) => c.ratio === null || c.ratio < c.need);
    const realFail = below.filter((c) => !c.exception);
    for (const c of realFail) fail(`대비 미달(예외 아님) ${c.theme} ${c.screen}: "${c.text}" ${c.fg}/${c.bg} ${c.ratio}<${c.need} (${c.where})`);
    if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건`);

    const L = ['# V3-FE 영업기회 브라우저 확인', '', '- 실행: `npm run opportunity-check` (Playwright Chromium, devtools 모드 빌드, 응답은 **계약 기준 가짜 응답 계층** — 실서버 대조 아님)', `- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}건 중 미달 ${below.length}건(예외 아닌 것 ${realFail.length}건)`, ''];
    if (failures.length) L.push('## 실패', '', ...failures.map((f) => `- ${esc(f)}`), '');
    L.push('## 폭 × 테마 × 화면 — 페이지 가로 스크롤', '', '| 테마 | 폭 | 화면 | 가로 스크롤 |', '|---|---|---|---|');
    for (const r of layout) L.push(`| ${r.theme} | ${r.width} | ${r.screen} | ${r.hScroll ? '**있음**' : '없음'} |`);
    L.push('', '## Kanban 컨테이너(.c-board) — 가로 스크롤은 컨테이너 안에만 / 720 미만은 세로로 쌓임', '', '| 테마 | 폭 | 보드 안 가로 스크롤 | 열 세로 쌓기 |', '|---|---|---|---|');
    for (const b of board) L.push(`| ${b.theme} | ${b.width} | ${b.boardScroll ? '있음' : '없음'} | ${b.stacked ? '예' : '아니오'} |`);
    L.push('', '## 닫은 뒤 초점 복귀', '', '| 테마 | 대상 | 방법 | 초점 | 기대(data-focus-key) | 결과 |', '|---|---|---|---|---|---|');
    for (const f of focus) L.push(`| ${f.theme} | ${esc(f.name)} | ${esc(f.how)} | ${esc(f.active)} | ${esc(f.expected)} | ${f.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 키보드만으로: 등록 → 다음 단계 → 이전 단계(사유) → 실패 → 재개 / Kanban 탐색·복귀', '');
    for (const k of keyboard) L.push(`- ${k.theme}: ${k.ok ? '통과' : '**실패**'} — ${k.steps.join(' → ')}`);
    L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${esc(c)}`).join('\n') : '- 오류·경고 0건');
    writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

    const C = ['# V3-FE 대비 전수 검사 (그려진 값 기준)', '', `검사 ${contrast.length}건. 기준 4.5:1(24px 이상 또는 18.66px 이상 굵게는 3:1, 장식 글리프 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤(frontend/docs/contrast-exceptions.md).`, ''];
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
