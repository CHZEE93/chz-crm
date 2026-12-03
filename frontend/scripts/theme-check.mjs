// FE-05 테마 확인 — 다크 보충·3선택지 전환·720 이하 진입점·인쇄 라이트 고정·입력 유지를 실제 브라우저(Playwright Chromium)로 확인한다.
//
// 사용: npm run theme-check        (개발 전용 예시가 필요해 devtools 모드로 .compare-tmp/dist-theme 에 따로 빌드 — 운영 dist는 건드리지 않는다)
// 결과: docs/theme-check/summary.md · contrast.md, 스크린샷 docs/screenshots/theme-*.png
//
// 확인하는 것
//  1. 다크 보충(fe-02-build-check §5 미덮임 4곳): 입력 포커스 글로우·돋보기 아이콘(mask-image)·세그먼트 눌림·토스트 글자/링크가 --c-* 값으로 그려지는지 — 라이트·다크 계산값.
//     보충 전후 스크린샷: "전"은 같은 페이지에 스킬 원본 규칙을 되살린 스타일을 덧씌워 찍는다.
//  2. 3선택지: 저장·복원(새로고침), 시스템 선택일 때 OS 설정 변경 반영, 라이트·다크 고정일 때는 OS 변경을 무시, 첫 그리기 전(DOMContentLoaded) 적용.
//  3. 720 이하 진입점: 아바타가 숨겨진 폭에서 상단 가로 메뉴 끝의 `환경설정` → /settings 의 테마 세그먼트로 바꿀 수 있다.
//  4. 인쇄: print 미디어·beforeprint 에서 라이트, 끝나면 선택대로 복귀. 저장값은 그대로.
//  5. 전환 시 입력 중인 내용 유지(아바타 메뉴로 바꿀 때, 시스템 선택에서 OS 설정이 바뀔 때 — 열린 모달 입력 포함).
//  6. 새 화면(/settings)·아바타 메뉴·토스트의 그려진 값 기준 대비 전수 검사(승인 예외만 남는지) — 두 테마.
//  7. 차트 팔레트·리소스 색 --c-* 가 두 테마에 정의되고 다크 값이 라이트와 다르다(대비는 npm run check:contrast).
// 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/theme-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const THEMES = ['light', 'dark'];
const KEY = 'chz-crm-theme';
const failures = [];
const fail = (m) => failures.push(m);
const consoleMsgs = [];
const rows = []; // { section, check, result, ok }
const contrast = [];

function record(section, check, result, ok) {
  rows.push({ section, check, result: String(result), ok });
  if (!ok) fail(`${section} — ${check}: ${result}`);
}

async function newPage(browser, theme, width, label, extra = {}) {
  const { noAuth, ...ctxOpts } = extra;
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: theme, ...ctxOpts });
  const state = noAuth ? null : await mockAuth(ctx); // FE-04: 셸 경로는 /auth/me 가 필요하다(대역)
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (/Failed to load resource: the server responded with a status of 401/.test(m.text())) return; // 미인증 대역의 의도한 401
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`${label} [pageerror] ${e.message}`));
  void state;
  return { ctx, page };
}

const scan = async (page, theme, screen) => {
  const rs = await page.evaluate(contrastInPage);
  for (const r of rs) contrast.push({ theme, screen, ...r });
};
const shot = (page, name, theme, opts = {}) => page.screenshot({ path: path.join(SHOTS, `theme-${name}-${theme}.png`), ...opts });
const attr = (page) => page.evaluate(() => ({ theme: document.documentElement.dataset.theme, pref: document.documentElement.dataset.themePref, scheme: document.documentElement.style.colorScheme }));
const stored = (page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const radio = (page, name) => page.getByRole('radiogroup', { name: /테마/ }).first().getByRole('radio', { name, exact: true });

/** var(--x)를 계산한 값으로 바꿔 돌려준다(속성 이름을 주면 그 속성으로 해석) */
const resolveVar = (page, prop, value) =>
  page.evaluate(
    ([p, v]) => {
      const probe = document.createElement('i');
      probe.style.setProperty(p, v);
      document.body.appendChild(probe);
      const out = getComputedStyle(probe).getPropertyValue(p);
      probe.remove();
      return out;
    },
    [prop, value],
  );

// 스킬 원본 규칙(보충 전) — "전" 스크린샷용으로 덧씌운다
const BEFORE_CSS = `
.p-app .p-input:focus, .p-app .p-select:focus { box-shadow: 0 0 0 2px rgba(90, 157, 252, .25) !important; }
.p-app .p-seg button[aria-pressed="true"] { box-shadow: 0 1px 2px rgba(30, 40, 70, .12) !important; }
.p-app .p-toast { color: #fff !important; } .p-app .p-toast button { color: #9CC4FF !important; }
.p-app .p-input.under.c-search { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23A0A7B4' stroke-width='2'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m20 20-3.5-3.5'/%3E%3C/svg%3E") !important; background-repeat: no-repeat !important; background-position: 4px center !important; background-size: 14px !important; }
.c-search-under::before { display: none !important; }
`;

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-theme');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4797, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const palette = {};
  try {
    // ---------------------------------------------------------------- 1. 다크 보충
    for (const theme of THEMES) {
      const S = `1. 보충 ${theme}`;
      const { ctx, page } = await newPage(browser, theme, 1440, S, { bypassCSP: true });
      await page.goto(`${base}/dev/list/opportunities`, { waitUntil: 'networkidle' });
      await page.waitForSelector('.c-search-under');
      const input = page.locator('.c-search-under > input').first();
      // 포커스 글로우
      await input.focus();
      const glow = await input.evaluate((el) => getComputedStyle(el).boxShadow);
      const wantGlow = await resolveVar(page, 'box-shadow', '0 0 0 2px var(--c-focus-glow)');
      record(S, '입력 포커스 글로우 = --c-focus-glow', `${glow}`, glow === wantGlow && glow !== 'none');
      if (theme === 'dark') record(S, '다크 글로우가 라이트 primary(rgba(90,157,252,.25))가 아니다', glow, !glow.includes('90, 157, 252'));
      // 돋보기
      const icon = await page.locator('.c-search-under').first().evaluate((el) => {
        const b = getComputedStyle(el, '::before');
        const i = el.querySelector('input');
        return { bg: b.backgroundColor, mask: (b.maskImage || b.webkitMaskImage || '').slice(0, 40), inputBg: getComputedStyle(i).backgroundImage, w: b.width };
      });
      const wantIcon = await resolveVar(page, 'color', 'var(--c-search-icon)');
      record(S, '돋보기 = mask-image + --c-search-icon', `${icon.bg} / ${icon.mask}… / 입력 배경이미지 ${icon.inputBg}`, icon.bg === wantIcon && icon.mask.startsWith('url(') && icon.inputBg === 'none' && icon.w === '14px');
      // 세그먼트 눌림 — 앱 화면은 라디오형(aria-checked)이라 스킬의 aria-pressed 세그먼트를 .p-app 안에 직접 만들어 잰다
      await page.evaluate(() => {
        const d = document.createElement('div');
        d.className = 'p-seg';
        d.innerHTML = '<button type="button" aria-pressed="true">눌림</button><button type="button" aria-pressed="false">안 눌림</button>';
        document.querySelector('.c-filters').append(d);
      });
      const seg = await page.locator('.p-seg button[aria-pressed="true"]').first().evaluate((el) => getComputedStyle(el).boxShadow).catch(() => null);
      if (seg === null) record(S, '세그먼트 눌림 그림자', '(눌린 세그먼트 없음)', false);
      else {
        const wantSeg = await resolveVar(page, 'box-shadow', theme === 'dark' ? '0 0 0 1px var(--c-seg-shadow)' : '0 1px 2px var(--c-seg-shadow)');
        record(S, '세그먼트 눌림 그림자 = --c-seg-shadow', seg, seg === wantSeg);
      }
      // 보충 전후 스크린샷(툴바 영역): 후 → 전
      const bar = page.locator('.c-filters').first();
      const clip = async () => {
        const r = await bar.boundingBox();
        return r ? { x: Math.max(0, r.x - 8), y: Math.max(0, r.y - 8), width: Math.min(900, r.width + 16), height: r.height + 16 } : undefined;
      };
      await shot(page, 'supp-after', theme, { clip: await clip() });
      await page.addStyleTag({ content: BEFORE_CSS });
      await shot(page, 'supp-before', theme, { clip: await clip() });
      await ctx.close();
    }
    // 토스트: 활동 기록 저장 → 토스트
    for (const theme of THEMES) {
      const S = `1. 보충 ${theme}`;
      const { ctx, page } = await newPage(browser, theme, 1440, S + ' toast', { bypassCSP: true });
      await page.goto(`${base}/dev/forms`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-dev-forms]');
      await page.getByRole('button', { name: '활동 기록', exact: true }).click();
      await page.waitForSelector('.p-modal');
      await page.getByLabel('제목', { exact: true }).fill('요구 사양 확인');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.p-toast:not([hidden])', { timeout: 5000 });
      const t = await page.evaluate(() => ({ color: getComputedStyle(document.querySelector('.p-toast')).color, action: document.querySelector('.p-toast button') ? getComputedStyle(document.querySelector('.p-toast button')).color : null }));
      const wantText = await resolveVar(page, 'color', 'var(--c-toast-text)');
      const wantAction = await resolveVar(page, 'color', 'var(--c-toast-action)');
      record(S, '토스트 글자 = --c-toast-text', t.color, t.color === wantText);
      if (t.action) record(S, '토스트 링크 = --c-toast-action', t.action, t.action === wantAction);
      await shot(page, 'toast-after', theme, { clip: undefined });
      await scan(page, theme, '토스트');
      // 보충 전 스크린샷
      await page.addStyleTag({ content: BEFORE_CSS });
      await shot(page, 'toast-before', theme);
      await ctx.close();
    }

    // ---------------------------------------------------------------- 2. 3선택지
    {
      const S = '2. 3선택지';
      const { ctx, page } = await newPage(browser, 'light', 1440, S);
      await page.addInitScript(() => {
        document.addEventListener('DOMContentLoaded', () => (window.__atDcl = document.documentElement.dataset.theme));
      });
      await page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
      let a = await attr(page);
      record(S, '처음(저장값 없음) = 시스템(OS 라이트) → light, pref=system', JSON.stringify(a), a.theme === 'light' && a.pref === 'system' && (await stored(page)) === null);
      record(S, '세그먼트 선택지 3개·순서', await page.getByRole('radiogroup', { name: /테마/ }).first().locator('[role=radio]').allInnerTexts(), JSON.stringify(await page.getByRole('radiogroup', { name: /테마/ }).first().locator('[role=radio]').allInnerTexts()) === JSON.stringify(['시스템 설정 따름', '라이트', '다크']));
      await radio(page, '다크').click();
      a = await attr(page);
      record(S, '다크 선택 → data-theme=dark, color-scheme=dark, 저장 dark', `${JSON.stringify(a)} 저장=${await stored(page)}`, a.theme === 'dark' && a.scheme === 'dark' && (await stored(page)) === 'dark');
      await shot(page, 'settings', 'dark');
      await scan(page, 'dark', '/settings');
      await page.reload({ waitUntil: 'networkidle' });
      a = await attr(page);
      record(S, '새로고침 후 복원(다크)', `${JSON.stringify(a)} · DOMContentLoaded 시점 data-theme=${await page.evaluate(() => window.__atDcl)}`, a.theme === 'dark' && a.pref === 'dark' && (await page.evaluate(() => window.__atDcl)) === 'dark' && (await radio(page, '다크').getAttribute('aria-checked')) === 'true');
      // 고정일 때 OS 변경은 무시
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(100);
      await page.emulateMedia({ colorScheme: 'light' });
      await page.waitForTimeout(100);
      a = await attr(page);
      record(S, '다크 고정 + OS 변경 → 그대로 dark', JSON.stringify(a), a.theme === 'dark');
      await radio(page, '라이트').click();
      a = await attr(page);
      record(S, '라이트 선택 → light', JSON.stringify(a), a.theme === 'light' && (await stored(page)) === 'light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(100);
      a = await attr(page);
      record(S, '라이트 고정 + OS 다크 → 그대로 light', JSON.stringify(a), a.theme === 'light');
      // 시스템 선택 → OS 따라감
      await radio(page, '시스템 설정 따름').click();
      a = await attr(page);
      record(S, '시스템 선택(OS 다크) → dark, 저장 system', `${JSON.stringify(a)} 저장=${await stored(page)}`, a.theme === 'dark' && a.pref === 'system' && (await stored(page)) === 'system');
      await page.emulateMedia({ colorScheme: 'light' });
      await page.waitForTimeout(100);
      await page.waitForTimeout(100);
      a = await attr(page);
      record(S, '시스템 + OS 변경(→라이트) → 즉시 light, color-scheme도', JSON.stringify(a), a.theme === 'light' && a.scheme === 'light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForTimeout(100);
      await page.waitForTimeout(100);
      a = await attr(page);
      record(S, '시스템 + OS 변경(→다크) → dark', JSON.stringify(a), a.theme === 'dark');
      // 아바타 메뉴 세그먼트와 설정 화면 세그먼트가 같은 선택을 본다
      await page.getByRole('button', { name: /사용자 메뉴/ }).click();
      const menuChecked = await page.getByRole('dialog', { name: '사용자 메뉴' }).getByRole('radio', { checked: true }).innerText();
      record(S, '아바타 메뉴 세그먼트가 같은 선택을 보여 준다', menuChecked, menuChecked === '시스템 설정 따름');
      await page.getByRole('dialog', { name: '사용자 메뉴' }).getByRole('radio', { name: '라이트', exact: true }).click();
      await page.keyboard.press('Escape');
      record(S, '아바타 메뉴에서 바꾸면 설정 화면 세그먼트도 따라온다', await radio(page, '라이트').getAttribute('aria-checked'), (await radio(page, '라이트').getAttribute('aria-checked')) === 'true' && (await stored(page)) === 'light');
      await ctx.close();
    }
    // 저장값이 올바르지 않으면 시스템으로 / 저장소 접근이 막힌 환경
    {
      const S = '2. 3선택지(저장소)';
      const { ctx, page } = await newPage(browser, 'dark', 1440, S);
      await page.addInitScript((k) => localStorage.setItem(k, 'purple'), KEY);
      await page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
      const a = await attr(page);
      record(S, '잘못된 저장값(purple) 무시 → 시스템(OS 다크) → dark', JSON.stringify(a), a.theme === 'dark' && a.pref === 'system');
      await ctx.close();
      const blocked = await newPage(browser, 'dark', 1440, S + ' 차단');
      await blocked.page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', {
          configurable: true,
          get() {
            throw new DOMException('denied', 'SecurityError');
          },
        });
      });
      await blocked.page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
      let b = await attr(blocked.page);
      record(S, '저장소 접근 차단 — 페이지가 뜨고 시스템 설정을 따른다', JSON.stringify(b), b.theme === 'dark' && b.pref === 'system');
      await radio(blocked.page, '라이트').click();
      b = await attr(blocked.page);
      record(S, '저장소 차단 상태에서도 이번 화면에는 전환된다', JSON.stringify(b), b.theme === 'light' && b.pref === 'light');
      await blocked.ctx.close();
    }

    // ---------------------------------------------------------------- 3. 720 이하 진입점
    for (const theme of THEMES) {
      for (const width of [720, 390]) {
        const S = `3. 720 이하 진입점 ${theme}/${width}`;
        const { ctx, page } = await newPage(browser, theme, width, S);
        await page.goto(`${base}/accounts`, { waitUntil: 'networkidle' });
        const avatarVisible = await page.evaluate(() => !!document.querySelector('.c-avatar-btn')?.getClientRects().length);
        record(S, '아바타 버튼은 숨겨져 있다(문제 재현)', String(avatarVisible), avatarVisible === false);
        const link = page.locator('.p-nav .c-nav-bottom a[aria-label="환경설정"]');
        const vis = await link.evaluate((el) => !!el.getClientRects().length);
        record(S, '상단 가로 메뉴 끝 `환경설정` 항목이 보인다(가로 스크롤 메뉴 안)', String(vis), vis);
        await shot(page, `nav-${width}`, theme);
        // 키보드로 닿는다: 메뉴를 Tab으로 돌아 환경설정에 초점이 간다
        const gear = page.locator('.p-top a.c-settings-link');
        const gearVis = await gear.evaluate((el) => !!el.getClientRects().length && el.getBoundingClientRect().right <= window.innerWidth);
        record(S, '상단바 톱니(개인 환경설정) 아이콘이 화면 안에 보인다', String(gearVis), gearVis);
        await link.focus();
        const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
        record(S, '환경설정 항목에 키보드 초점', String(focused), focused === '환경설정');
        await gear.click();
        await page.waitForURL(/\/settings$/);
        await radio(page, theme === 'dark' ? '라이트' : '다크').waitFor();
        const radioVisible = await radio(page, theme === 'dark' ? '라이트' : '다크').isVisible();
        record(S, '/settings 에 테마 세그먼트가 보인다', String(radioVisible), radioVisible);
        await radio(page, theme === 'dark' ? '라이트' : '다크').click();
        const a = await attr(page);
        record(S, '이 폭에서 테마를 바꿀 수 있다', JSON.stringify(a), a.theme === (theme === 'dark' ? 'light' : 'dark'));
        const hs = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        record(S, '페이지 가로 스크롤 없음', String(hs), hs === false);
        await shot(page, `settings-${width}`, a.theme);
        if (width === 720) {
          await scan(page, a.theme, `/settings 720`);
          await page.goto(`${base}/accounts`, { waitUntil: 'networkidle' });
          await scan(page, a.theme, `상단 가로 메뉴 720`);
        }
        await ctx.close();
      }
    }

    // ---------------------------------------------------------------- 4. 인쇄 라이트 고정
    for (const pref of ['dark', 'system']) {
      const S = `4. 인쇄 (선택=${pref}, OS 다크)`;
      const { ctx, page } = await newPage(browser, 'dark', 1440, S);
      await page.goto(`${base}/accounts`, { waitUntil: 'networkidle' });
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, pref]);
      await page.reload({ waitUntil: 'networkidle' });
      let a = await attr(page);
      record(S, '화면은 다크', JSON.stringify(a), a.theme === 'dark');
      await page.emulateMedia({ media: 'print' });
      await page.waitForTimeout(100);
      a = await attr(page);
      const bg = await page.evaluate(() => getComputedStyle(document.querySelector('.p-body, body')).backgroundColor);
      const surface = await resolveVar(page, 'background-color', '#FFFFFF');
      record(S, 'print 미디어 → data-theme=light, color-scheme=light', `${JSON.stringify(a)} 배경 ${bg}`, a.theme === 'light' && a.scheme === 'light');
      record(S, '인쇄 중 저장값은 그대로', String(await stored(page)), (await stored(page)) === pref);
      await page.emulateMedia({ media: 'screen' });
      await page.waitForTimeout(100);
      a = await attr(page);
      record(S, '인쇄 끝 → 선택대로 다크 복귀', JSON.stringify(a), a.theme === 'dark');
      // beforeprint / afterprint 이벤트(브라우저 인쇄 대화상자 경로)
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      a = await attr(page);
      record(S, 'beforeprint → light', JSON.stringify(a), a.theme === 'light');
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      a = await attr(page);
      record(S, 'afterprint → 다크 복귀', JSON.stringify(a), a.theme === 'dark');
      void surface;
      await ctx.close();
    }

    // ---------------------------------------------------------------- 5. 전환 중 입력 유지
    {
      const S = '5. 전환 중 입력 유지';
      const { ctx, page } = await newPage(browser, 'light', 1440, S);
      await page.goto(`${base}/dev/list/opportunities`, { waitUntil: 'networkidle' });
      const search = page.locator('.c-search-under > input').first();
      await search.fill('설비');
      await page.waitForTimeout(500);
      await page.getByRole('button', { name: /사용자 메뉴/ }).click();
      await page.getByRole('dialog', { name: '사용자 메뉴' }).getByRole('radio', { name: '다크', exact: true }).click();
      const a = await attr(page);
      const v = await search.inputValue();
      record(S, '아바타 메뉴로 다크 전환 후 검색 입력값 유지', `${a.theme} / "${v}"`, a.theme === 'dark' && v === '설비');
      await page.keyboard.press('Escape');
      await ctx.close();
      // 모달 입력 + OS 설정 변경(시스템 선택)
      const m = await newPage(browser, 'light', 1440, S + ' 모달');
      await m.page.goto(`${base}/dev/forms`, { waitUntil: 'networkidle' });
      await m.page.getByRole('button', { name: '활동 기록', exact: true }).click();
      await m.page.waitForSelector('.p-modal');
      const title = m.page.getByLabel('제목', { exact: true });
      await title.fill('요구 사양');
      await title.focus();
      await m.page.emulateMedia({ colorScheme: 'dark' });
      await m.page.waitForTimeout(100);
      const a2 = await attr(m.page);
      const still = await title.inputValue();
      const modalOpen = await m.page.locator('.p-modal').isVisible();
      const focusedOk = await title.evaluate((el) => el === document.activeElement);
      record(S, '시스템 선택 + OS 다크 전환 — 열린 모달·입력값·초점 유지', `${a2.theme} / "${still}" / 모달 ${modalOpen} / 초점 ${focusedOk}`, a2.theme === 'dark' && still === '요구 사양' && modalOpen && focusedOk);
      await shot(m.page, 'modal-switched', 'dark');
      await scan(m.page, 'dark', '모달(전환 직후)');
      await m.ctx.close();
    }

    // ---------------------------------------------------------------- 6. 아바타 메뉴 대비
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, `6. 대비 ${theme}`);
      await page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
      await scan(page, theme, '/settings 1440');
      await shot(page, 'settings-1440', theme);
      await page.getByRole('button', { name: /사용자 메뉴/ }).click();
      await scan(page, theme, '아바타 메뉴');
      await shot(page, 'avatar-menu', theme);
      await ctx.close();
    }

    // ---------------------------------------------------------------- 6b. 로그인 화면(FE-05 → FE-04 연결)
    for (const theme of THEMES) {
      const S = `6b. 로그인 화면 ${theme}`;
      const { ctx, page } = await newPage(browser, theme, 1440, S, { noAuth: true });
      const st = await mockAuth(ctx);
      st.authenticated = false;
      await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-slot="login-form"]');
      const grp = page.getByRole('radiogroup', { name: '화면 테마' });
      record(S, '로그인 화면에 3선택지가 있다', JSON.stringify(await grp.locator('[role=radio]').allInnerTexts()), (await grp.locator('[role=radio]').count()) === 3);
      await grp.getByRole('radio', { name: theme === 'dark' ? '라이트' : '다크', exact: true }).click();
      const a = await attr(page);
      record(S, '로그인 전에도 바꾸면 저장·반영', JSON.stringify(a) + ' 저장=' + (await stored(page)), a.theme === (theme === 'dark' ? 'light' : 'dark') && (await stored(page)) === a.theme);
      await scan(page, a.theme, '로그인 화면(테마 전환 뒤)');
      await shot(page, 'login', a.theme);
      await ctx.close();
    }

    // ---------------------------------------------------------------- 7. 차트·리소스 팔레트 정의
    {
      const S = '7. 팔레트 정의';
      const names = [...Array.from({ length: 7 }, (_, i) => `--c-chart-${i + 1}`), '--c-chart-alt', ...['green', 'violet', 'amber'].flatMap((n) => ['fill', 'chip', 'ink'].map((k) => `--c-res-${n}-${k}`))];
      for (const theme of THEMES) {
        const { ctx, page } = await newPage(browser, theme, 1440, S, { bypassCSP: true });
        await page.goto(`${base}/settings`, { waitUntil: 'networkidle' });
        palette[theme] = await page.evaluate((ns) => Object.fromEntries(ns.map((n) => [n, getComputedStyle(document.documentElement).getPropertyValue(n).trim()])), names);
        await ctx.close();
      }
      const missing = names.filter((n) => !palette.light[n] || !palette.dark[n]);
      record(S, `${names.length}개 변수가 두 테마에 정의됨`, missing.join(', ') || '모두 있음', missing.length === 0);
      const same = names.filter((n) => palette.light[n] === palette.dark[n]);
      // 시안(chart-4)·노랑(chart-7)은 다크에서도 충분히 밝아 같은 값을 쓴다(의도) — 나머지는 달라야 한다
      const unexpected = same.filter((n) => !['--c-chart-4', '--c-chart-7'].includes(n));
      record(S, '다크 값이 라이트와 다르다(시안·노랑 제외)', unexpected.join(', ') || '모두 다름', unexpected.length === 0);
    }
  } finally {
    await browser.close();
    await server.close();
  }

  if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건`);
  const contrastFail = contrast.filter((c) => (c.ratio === null || c.ratio < c.need) && !c.exception);
  if (contrastFail.length || !contrast.length) fail(`대비 미달(예외 아님) ${contrastFail.length}건`);

  const failed = failures.length > 0;
  const L = [
    '# FE-05 테마 확인 (자동 생성 — scripts/theme-check.mjs)',
    '',
    `- 생성: ${new Date().toISOString()} · devtools 모드 빌드(.compare-tmp/dist-theme) · Chromium ${browser.version?.() ?? ''}`,
    `- 판정: ${failed ? '실패 있음' : '모두 통과'} · 확인 ${rows.length}건 · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 측정 ${contrast.length}건(예외 아닌 미달 ${contrastFail.length})`,
    ...(failed ? ['', '## 실패', '', ...failures.map((f) => `- ${f}`)] : []),
    ...(consoleMsgs.length ? ['', '## 콘솔', '', ...consoleMsgs.map((c) => `- ${c}`)] : []),
    '',
    '## 확인 결과',
    '',
    '| 구분 | 확인 | 결과 | 통과 |',
    '|---|---|---|---|',
    ...rows.map((r) => `| ${r.section} | ${r.check} | ${r.result.replace(/\|/g, '\\|')} | ${r.ok ? '✓' : '✗'} |`),
    '',
    '## 차트 팔레트·리소스 색 (--c-*)',
    '',
    '| 변수 | 라이트 | 다크 |',
    '|---|---|---|',
    ...Object.keys(palette.light ?? {}).map((n) => `| ${n} | ${palette.light[n]} | ${palette.dark[n]} |`),
    '',
    '스크린샷: docs/screenshots/theme-*.png (supp-before/after = 보충 전후, toast-before/after, nav-720/390, settings-*, avatar-menu, modal-switched).',
  ];
  writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

  const C = [
    '# FE-05 테마 확인 — 그려진 값 기준 대비 (자동 생성)',
    '',
    `측정 ${contrast.length}건. 예외 아닌 미달 ${contrastFail.length}건. 예외 이름은 승인 예외(frontend/docs/contrast-exceptions.md).`,
    '',
    '| 테마 | 화면 | 글자 | 위치 | 글자색 | 배경 | 대비 | 기준 | 예외 |',
    '|---|---|---|---|---|---|---|---|---|',
    ...contrast.filter((c) => c.ratio === null || c.ratio < c.need).map((c) => `| ${c.theme} | ${c.screen} | ${String(c.text).replace(/\|/g, '\\|')} | ${c.where} | ${c.fg} | ${c.bg} | ${c.ratio} | ${c.need} | ${c.exception || '**없음**'} |`),
  ];
  writeFileSync(path.join(OUT, 'contrast.md'), C.join('\n') + '\n');

  for (const r of rows) console.log(`${r.ok ? '✓' : '✗'} ${r.section} — ${r.check}`);
  console.log(`\n${failed ? '실패' : '통과'}: 확인 ${rows.length}건, 대비 ${contrast.length}건(예외 아닌 미달 ${contrastFail.length}), 콘솔 ${consoleMsgs.length}건`);
  if (failed) for (const f of failures) console.error('✗ ' + f);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
