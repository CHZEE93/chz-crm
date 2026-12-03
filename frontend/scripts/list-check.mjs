// FE-03c 목록 뷰 확인 — 개발 전용 예시(/dev/list)를 devtools 모드로 따로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
//
// 사용: npm run list-check            (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-list에 빌드)
// 결과: docs/list-check/summary.md · contrast.md · mockup-compare.md, 스크린샷 docs/screenshots/list-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1920·1440·1280·1024·768·390: 영업기회·고객사 목록과 상세(레코드 헤더 첫 줄) — 페이지 가로 스크롤 없음,
//     콘솔 오류·경고 0, 720 미만 열 숨김 + 카드 안 가로 스크롤
//  2. 그려진 값 기준 대비 전수 검사(4.5:1, 승인 예외만 남는지) — 목록·상세·상태 5종·⋯ 메뉴·셀렉트형 필터 메뉴
//  3. 메뉴를 닫은 뒤 초점 복귀(⋯: Esc·항목 선택·바깥 클릭, 분류: Esc)
//  4. 키보드만으로 필터 → 정렬 → 행 열기 → 브레드크럼 복귀(초점·URL 복원)
//  5. 스크롤 위치 복원(그리드 영역을 내린 뒤 행 열기 → 복귀)
//  6. 목업(mockups/opportunities.html)과 목록 머리·필터 줄·표·페이지네이션 계산 스타일 대조
// 실패(가로 스크롤·콘솔 오류·예외 아닌 대비 미달·초점·키보드·복원 실패)가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCKUPS = path.resolve(FRONTEND_DIR, '../mockups');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/list-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1920, 1440, 1280, 1024, 768, 390];
const THEMES = ['light', 'dark'];
const OPP = '/dev/list/opportunities';
const ACCT = '/dev/list/accounts';

const failures = [];
const fail = (msg) => failures.push(msg);

async function newPage(browser, theme, width, consoleMsgs, label) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
  await mockAuth(ctx);
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('chz-list-check-init')) {
        sessionStorage.clear();
        sessionStorage.setItem('chz-list-check-init', '1');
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
  return { ctx, page };
}

async function rows(page) {
  await page.waitForSelector('tr[data-row-id]', { timeout: 15000 });
  // 재조회(이전 결과를 보이며 aria-busy)가 끝날 때까지
  await page.waitForFunction(() => !document.querySelector('.c-gridbody[aria-busy="true"]'), null, { timeout: 15000 });
}

function measureList() {
  const de = document.documentElement;
  const grid = document.querySelector('.c-gridbody');
  const card = document.querySelector('.c-gridcard');
  const ths = [...document.querySelectorAll('.c-gridbody thead th')].filter((th) => th.getClientRects().length > 0);
  const firstTd = document.querySelector('tr[data-row-id] td');
  const r = card?.getBoundingClientRect();
  return {
    pageHScroll: de.scrollWidth > de.clientWidth,
    gridHScroll: grid ? grid.scrollWidth > grid.clientWidth : null,
    cardX: r ? Math.round(r.x) : null,
    cardW: r ? Math.round(r.width) : null,
    visibleCols: ths.map((th) => th.textContent.replace(/[↑↓↕]/g, '').trim()).filter(Boolean).join('|'),
    firstColSticky: firstTd ? getComputedStyle(firstTd).position : null,
  };
}

async function scan(page, theme, screen, contrast) {
  const rs = await page.evaluate(contrastInPage);
  for (const r of rs) contrast.push({ theme, screen, ...r });
}

async function setScenario(page, value) {
  await page.selectOption('.c-devpanel select', value);
}

async function activeInfo(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    if (!a) return null;
    return {
      label: a.getAttribute('aria-label') ?? a.textContent.trim().slice(0, 30),
      role: a.getAttribute('role'),
      cls: a.className,
      rowId: a.closest('tr')?.dataset.rowId ?? null,
      inCrumb: !!a.closest('nav[aria-label="위치"]'),
    };
  });
}

// ---------------------------------------------------------------- 목업 대조
const COMPARE = [
  ['목록 머리', '.c-listhead', ['display', 'padding-top', 'padding-left', 'min-height', 'gap', 'align-items']],
  ['목록 머리 제목', '.c-listhead h1, .c-listhead h2', ['font-size', 'font-weight', 'color', 'line-height']],
  ['건수', '.c-listhead .c-count', ['font-size', 'font-weight', 'color']],
  ['보기 전환', '.c-segnav', ['background-color', 'border-radius', 'padding-top']],
  ['보기 전환 현재', '.c-segnav a[aria-current="page"]', ['height', 'background-color', 'color', 'font-weight', 'box-shadow']],
  ['주 버튼', '.c-listhead .p-btn.primary', ['height', 'background-color', 'color', 'font-size', 'font-weight', 'border-radius']],
  ['필터 줄', '.c-filters', ['padding-left', 'padding-bottom', 'gap']],
  ['세그먼트 선택', '.c-filters .p-seg button[aria-checked="true"]', ['height', 'color', 'background-color', 'font-weight']],
  ['세그먼트 기타', '.c-filters .p-seg button[aria-checked="false"]', ['height', 'color', 'background-color']],
  ['검색 입력', '.c-filters .c-search', ['width', 'height', 'border-bottom-color', 'font-size']],
  ['셀렉트형 필터(담당자)', '.c-filters .c-dropbtn', ['height', 'color', 'background-color', 'border-top-color']],
  ['새로고침', '.c-filters .p-btn.icon', ['width', 'height', 'color']],
  ['표 영역', '.c-gridbody', ['border-top-color', 'border-top-width', 'overflow-y']],
  ['머리 칸', '.c-gridbody thead th', ['height', 'font-size', 'font-weight', 'color', 'background-color', 'padding-left', 'position']],
  ['정렬 버튼', '.c-gridbody th .c-sortbtn', ['height', 'font-size', 'color']],
  ['정렬 표시', '.c-gridbody th .c-sort', ['font-size', 'color']],
  ['셀', '.c-gridbody tbody tr:first-child td', ['height', 'font-size', 'color', 'padding-left']],
  ['금액 셀', '.c-gridbody tbody tr:first-child td.num', ['text-align']],
  ['행 이름 링크', '.c-gridbody tbody tr:first-child a.c-rowlink', ['font-weight', 'color', 'text-decoration-line']],
  ['행 번호(보조)', '.c-gridbody tbody tr:first-child .p-hint', ['font-size', 'color']],
  ['단계 글자', '.c-gridbody tbody .p-st.doing', ['font-size', 'font-weight', 'color', 'background-color']],
  ['⋯ 버튼', '.c-gridbody tbody tr:first-child .c-iconbtn', ['width', 'height', 'color']],
  ['행 hover 없음 배경', '.c-gridbody tbody tr:first-child', ['background-color', 'cursor']],
  ['페이지네이션', '.c-pager', ['height', 'font-size', 'color', 'padding-left', 'border-top-color']],
  ['페이지네이션 강조', '.c-pager b', ['color', 'font-weight']],
  ['페이지 버튼', '.c-pager .p-btn.icon', ['width', 'height']],
];

function measureStyles(spec) {
  const out = {};
  for (const [name, sel, props] of spec) {
    const el = document.querySelector(sel);
    if (!el) {
      out[name] = null;
      continue;
    }
    const cs = getComputedStyle(el);
    out[name] = Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
  }
  return out;
}

function staticServer(dir) {
  return new Promise((resolve) => {
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
    const server = createServer((req, res) => {
      const p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (!p.startsWith(dir) || !existsSync(p)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': types[path.extname(p)] ?? 'application/octet-stream' });
      res.end(readFileSync(p));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ---------------------------------------------------------------- main
async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-list');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4793, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const consoleMsgs = [];
  const layout = [];
  const contrast = [];
  const focus = [];
  const keyboard = [];
  const restore = [];
  const states = [];
  try {
    // 1·2. 폭 × 테마
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const { ctx, page } = await newPage(browser, theme, width, consoleMsgs, `${theme}/${width}`);
        for (const [name, url] of [
          ['영업기회 목록', OPP],
          ['고객사 목록', ACCT],
        ]) {
          await page.goto(base + url, { waitUntil: 'networkidle' });
          await rows(page);
          const m = await page.evaluate(measureList);
          layout.push({ theme, width, screen: name, ...m });
          if (m.pageHScroll) fail(`${theme}/${width} ${name}: 페이지 가로 스크롤`);
          if (width < 720 && /예상 수주일|최근 활동일|소유자/.test(m.visibleCols)) fail(`${theme}/${width} ${name}: 720 미만인데 우선순위 낮은 열이 보임`);
          await scan(page, theme, `${name} ${width}`, contrast);
          const short = name.startsWith('영업') ? 'opps' : 'accts';
          if (short === 'opps' || width === 1440 || width === 390) await page.screenshot({ path: path.join(SHOTS, `list-${short}-${width}-${theme}.png`) });
        }
        // 상세(레코드 헤더 첫 줄) — 목록에서 연다
        await page.goto(base + OPP, { waitUntil: 'networkidle' });
        await rows(page);
        await page.locator('tr[data-row-id] a.c-rowlink').first().click();
        await page.waitForSelector('nav[aria-label="위치"]');
        await page.waitForFunction(() => document.querySelector('.c-recnav b'));
        const d = await page.evaluate(() => {
          const row = document.querySelector('[data-slot="crumbs"]');
          const r = row.getBoundingClientRect();
          return {
            pageHScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
            inHeader: !!row.closest('.c-rec') && row.classList.contains('c-rh') && row.classList.contains('c-first'),
            bg: getComputedStyle(row).backgroundColor,
            x: Math.round(r.x),
            w: Math.round(r.width),
            h: Math.round(r.height),
            nav: document.querySelector('.c-recnav').textContent,
          };
        });
        layout.push({ theme, width, screen: '상세(레코드 헤더 첫 줄)', pageHScroll: d.pageHScroll, cardX: d.x, cardW: d.w, visibleCols: `높이 ${d.h} · ${d.nav} · 헤더 안 ${d.inHeader}`, gridHScroll: null, firstColSticky: null });
        if (d.pageHScroll) fail(`${theme}/${width} 상세: 페이지 가로 스크롤`);
        if (!d.inHeader) fail(`${theme}/${width} 상세: 브레드크럼이 레코드 헤더 첫 줄에 없음`);
        await scan(page, theme, `상세 ${width}`, contrast);
        if ([1440, 390].includes(width)) await page.screenshot({ path: path.join(SHOTS, `list-detail-${width}-${theme}.png`) });
        await ctx.close();
      }
    }

    // 2·3. 상태 5종·메뉴(1440, 두 테마)
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/states`);
      const shot = (n) => page.screenshot({ path: path.join(SHOTS, `list-state-${n}-${theme}.png`) });
      const stateOf = (region) => page.evaluate((r) => {
        const el = document.querySelector(`[data-state-region="${r}"]`);
        return el ? { dataState: el.getAttribute('data-state'), role: el.getAttribute('role'), busy: el.getAttribute('aria-busy') } : null;
      }, region);

      await page.goto(base + ACCT, { waitUntil: 'networkidle' });
      await rows(page);
      // 로딩: 느린 응답에서 새로고침
      await setScenario(page, 'slow');
      await page.click('button[aria-label="새로고침"]');
      await page.waitForFunction(() => document.querySelector('[data-state-region="account-list"]')?.getAttribute('aria-busy') === 'true');
      states.push({ theme, label: '재조회(이전 결과 유지)', ...(await stateOf('account-list')), rows: await page.locator('tr[data-row-id]').count() });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelector('[data-state-region="account-list"]')?.getAttribute('data-state') === 'loading');
      states.push({ theme, label: '로딩', ...(await stateOf('account-list')) });
      await scan(page, theme, '상태: 로딩', contrast);
      await shot('loading');
      await rows(page);
      states.push({ theme, label: '로딩 완료', ...(await stateOf('account-list')) });
      await setScenario(page, 'normal');
      // 빈 화면
      await page.goto(base + OPP, { waitUntil: 'networkidle' });
      await rows(page);
      await setScenario(page, 'empty');
      await page.click('button[aria-label="새로고침"]');
      await page.waitForFunction(() => document.querySelector('[data-state-region="opportunity-list"]')?.getAttribute('data-state') === 'empty');
      states.push({ theme, label: '빈 화면', ...(await stateOf('opportunity-list')) });
      await scan(page, theme, '상태: 빈 화면', contrast);
      await shot('empty');
      // 오류 500
      await setScenario(page, 'error500');
      await page.click('button[aria-label="새로고침"]');
      await page.waitForFunction(() => document.querySelector('[data-state-region="opportunity-list"]')?.getAttribute('data-state') === 'error');
      states.push({ theme, label: '오류(500)', ...(await stateOf('opportunity-list')) });
      await scan(page, theme, '상태: 오류', contrast);
      await shot('error');
      // 다시 시도 → 로딩 → 행 복구
      await setScenario(page, 'slow');
      await page.click('[data-action="retry"]');
      await page.waitForFunction(() => document.querySelector('[data-state-region="opportunity-list"]')?.getAttribute('data-state') === 'loading');
      states.push({ theme, label: '다시 시도 → 로딩', ...(await stateOf('opportunity-list')) });
      await rows(page);
      states.push({ theme, label: '다시 시도 → 성공', ...(await stateOf('opportunity-list')), rows: await page.locator('tr[data-row-id]').count() });
      await setScenario(page, 'normal');
      // 검색 결과 없음
      await page.goto(base + ACCT + '?q=' + encodeURIComponent('없는회사이름'), { waitUntil: 'networkidle' });
      await page.waitForFunction(() => document.querySelector('[data-state-region="account-list"]')?.getAttribute('data-state') === 'no-results');
      states.push({ theme, label: '검색 결과 없음', ...(await stateOf('account-list')) });
      await scan(page, theme, '상태: 결과 없음', contrast);
      await shot('no-results');
      await page.click('[data-action="reset-filters"]');
      await rows(page);
      states.push({ theme, label: '필터 초기화 → 행 복구', ...(await stateOf('account-list')), rows: await page.locator('tr[data-row-id]').count() });
      // 성공 토스트
      await page.click('text=성공 토스트 보기');
      await page.waitForSelector('[data-state-region="toast"][data-state="success"] .p-toast');
      states.push({ theme, label: '성공 토스트', ...(await stateOf('toast')) });
      await scan(page, theme, '상태: 성공 토스트', contrast);
      await shot('toast');

      // ⋯ 메뉴: 대비·초점 복귀
      await page.goto(base + OPP, { waitUntil: 'networkidle' });
      await rows(page);
      const more = page.locator('tr[data-row-id] .c-iconbtn').first();
      const moreName = await more.getAttribute('aria-label');
      const addFocus = async (menu, how, expected, extra = true) => {
        const a = await activeInfo(page);
        const open = await page.locator('[role="menu"]').count();
        const ok = a?.label === expected && open === 0 && extra;
        focus.push({ theme, menu, how, active: a?.label, expected, ok });
        if (!ok) fail(`${theme} ${menu} ${how}: 초점 ${a?.label} (기대 ${expected}), 열린 메뉴 ${open}`);
      };
      await more.click();
      await page.waitForSelector('[role="menu"]');
      await scan(page, theme, '⋯ 메뉴', contrast);
      await shot('row-menu');
      await page.keyboard.press('Escape');
      await addFocus('⋯ 빠른 행위', 'Esc', moreName);
      await more.focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="menu"]');
      await page.mouse.click(700, 140); // 목록 머리의 빈 곳(초점을 받지 않는 곳)
      await page.waitForTimeout(50);
      await addFocus('⋯ 빠른 행위', '바깥 클릭(빈 곳)', moreName);
      await more.click();
      await page.locator('[role="menu"] [role="menuitem"]').first().click();
      await page.waitForSelector('[data-state-region="toast"][data-state="success"] .p-toast');
      await addFocus('⋯ 빠른 행위', '항목 선택(단계 이동)', moreName);
      // 셀렉트형 필터(담당자)
      const drop = page.locator('.c-filters .c-dropbtn').first();
      await drop.click();
      await page.waitForSelector('[role="menu"]');
      await scan(page, theme, '셀렉트형 필터 메뉴', contrast);
      await page.keyboard.press('Escape');
      await addFocus('담당자(셀렉트형 필터)', 'Esc', (await drop.textContent()).trim());
      await drop.click();
      await page.locator('[role="menu"] [role="menuitemradio"]').nth(1).click();
      await page.waitForURL(/owner=u-eunsol/);
      await page.waitForFunction(() => document.querySelector('.c-filters .c-dropbtn')?.textContent.trim() === '담당자: 지은솔');
      await addFocus('담당자(셀렉트형 필터)', '항목 선택', '담당자: 지은솔');
      await ctx.close();
    }

    // 4. 키보드만으로 필터 → 정렬 → 행 열기 → 복귀 (두 테마)
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/keyboard`);
      await page.goto(base + OPP, { waitUntil: 'networkidle' });
      await rows(page);
      const steps = [];
      const tabTo = async (pred, label, max = 60) => {
        for (let i = 1; i <= max; i++) {
          await page.keyboard.press('Tab');
          const a = await activeInfo(page);
          if (pred(a)) {
            steps.push(`${label}: Tab ${i}회`);
            return a;
          }
        }
        throw new Error(`${label}에 Tab으로 닿지 못함`);
      };
      try {
        await page.locator('body').focus();
        await tabTo((a) => a?.role === 'radio' && a.label === '진행중', '상태 세그먼트');
        await page.keyboard.press('ArrowRight');
        await page.waitForURL(/status=won/);
        await page.waitForFunction(() => document.querySelector('th[aria-sort="descending"]')?.textContent.includes('종료일'));
        await rows(page);
        steps.push('→ 성공(URL status=won&sort=-closedAt)');
        await tabTo((a) => a?.cls === 'c-sortbtn' && a.label.startsWith('수락 공급가액'), '정렬 버튼(수락 공급가액)');
        await page.keyboard.press('Enter');
        await page.waitForURL(/sort=-acceptedAmount/);
        // URL이 바뀐 뒤 React가 새 조건으로 그릴 때까지(헤더 aria-sort가 따라오고 재조회가 끝날 때까지)
        await page.waitForFunction(() => document.querySelector('th[aria-sort="descending"]')?.textContent.includes('수락 공급가액'));
        await rows(page);
        const sortState = await page.evaluate(() => document.querySelector('th[aria-sort="descending"]')?.textContent);
        steps.push(`Enter → aria-sort=descending: ${sortState}`);
        const link = await tabTo((a) => a?.cls === 'c-rowlink', '첫 행 링크');
        const listUrl = page.url();
        await page.keyboard.press('Enter');
        await page.waitForSelector('nav[aria-label="위치"]');
        steps.push(`Enter → 상세 ${new URL(page.url()).pathname}`);
        await tabTo((a) => a?.inCrumb && a.label === '영업기회', '브레드크럼 목록 링크');
        await page.keyboard.press('Enter');
        await page.waitForURL((u) => u.pathname === OPP);
        await rows(page);
        await page.waitForFunction((id) => document.activeElement?.closest('tr')?.dataset.rowId === id, link.rowId, { timeout: 5000 });
        const back = new URL(page.url());
        const sameQuery = back.search === new URL(listUrl).search;
        steps.push(`Enter → 목록 복귀: 조건 같음 ${sameQuery}, 초점 = 연 행(${link.rowId}) 링크`);
        keyboard.push({ theme, ok: sameQuery, steps });
        if (!sameQuery) fail(`${theme} 키보드 흐름: 복귀 URL 조건이 다름 ${back.search} vs ${new URL(listUrl).search}`);
      } catch (e) {
        keyboard.push({ theme, ok: false, steps: [...steps, `실패: ${e.message}`] });
        fail(`${theme} 키보드 흐름: ${e.message}`);
      }
      await ctx.close();
    }

    // 5. 스크롤 위치·행 초점 복원
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/restore`);
      await page.goto(base + ACCT + '?category=' + encodeURIComponent('제조') + '&page=2', { waitUntil: 'networkidle' });
      await rows(page);
      await page.evaluate(() => (document.querySelector('.c-gridbody').scrollTop = 900));
      await page.waitForTimeout(100);
      const picked = await page.evaluate(() => {
        const box = document.querySelector('.c-gridbody').getBoundingClientRect();
        const tr = [...document.querySelectorAll('tr[data-row-id]')].find((t) => t.getBoundingClientRect().top > box.top + 200);
        return { id: tr.dataset.rowId, scrollTop: document.querySelector('.c-gridbody').scrollTop };
      });
      await page.locator(`tr[data-row-id="${picked.id}"] a.c-rowlink`).click();
      await page.waitForSelector('nav[aria-label="위치"]');
      await page.locator('nav[aria-label="위치"] a').click();
      await rows(page);
      await page.waitForFunction((id) => document.activeElement?.closest('tr')?.dataset.rowId === id, picked.id, { timeout: 5000 }).catch(() => {});
      const after = await page.evaluate(() => ({
        scrollTop: document.querySelector('.c-gridbody').scrollTop,
        focused: document.activeElement?.closest('tr')?.dataset.rowId ?? null,
        selected: document.querySelector('tr[aria-selected="true"]')?.dataset.rowId ?? null,
        search: location.search,
      }));
      const ok = Math.abs(after.scrollTop - picked.scrollTop) <= 2 && after.focused === picked.id && after.selected === picked.id;
      restore.push({ theme, before: picked.scrollTop, after: after.scrollTop, id: picked.id, focused: after.focused, selected: after.selected, search: decodeURIComponent(after.search), ok });
      if (!ok) fail(`${theme} 복원: ${JSON.stringify(after)} (기대 scrollTop ${picked.scrollTop}, 행 ${picked.id})`);
      await page.screenshot({ path: path.join(SHOTS, `list-restore-${theme}.png`) });
      await ctx.close();
    }

    // 6. 목업 대조(1440)
    const mock = await staticServer(MOCKUPS);
    const mockBase = `http://127.0.0.1:${mock.address().port}`;
    const compare = [];
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/compare-app`);
      await page.goto(base + OPP, { waitUntil: 'networkidle' });
      await rows(page);
      await page.mouse.move(5, 5);
      const app = await page.evaluate(measureStyles, COMPARE);
      await ctx.close();
      const m = await newPage(browser, theme, 1440, [], `${theme}/compare-mock`);
      await m.page.goto(`${mockBase}/opportunities.html`, { waitUntil: 'networkidle' });
      await m.page.mouse.move(5, 5);
      const mk = await m.page.evaluate(measureStyles, COMPARE);
      await m.ctx.close();
      for (const [name, , props] of COMPARE) {
        for (const p of props) {
          const a = app[name]?.[p] ?? '(없음)';
          const b = mk[name]?.[p] ?? '(없음)';
          compare.push({ theme, name, prop: p, app: a, mock: b, same: a === b });
        }
      }
    }
    mock.close();

    // ---------------------------------------------------------------- 결과
    const below = contrast.filter((c) => c.ratio === null || c.ratio < c.need);
    const realFail = below.filter((c) => !c.exception);
    for (const c of realFail) fail(`대비 미달 ${c.theme} ${c.screen}: "${c.text}" ${c.fg}/${c.bg} ${c.ratio}`);
    if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건`);
    const WANT = {
      '재조회(이전 결과 유지)': ['loading', null, 'true'],
      로딩: ['loading', 'status', 'true'],
      '로딩 완료': [null, null, null],
      '빈 화면': ['empty', 'status', null],
      '오류(500)': ['error', 'alert', null],
      '다시 시도 → 로딩': ['loading', 'status', 'true'],
      '다시 시도 → 성공': [null, null, null],
      '검색 결과 없음': ['no-results', 'status', null],
      '필터 초기화 → 행 복구': [null, null, null],
      '성공 토스트': ['success', 'status', null],
    };
    for (const st of states) {
      const w = WANT[st.label];
      st.ok = !!w && w[0] === st.dataState && w[1] === st.role && w[2] === st.busy && (st.rows === undefined || st.rows > 0);
      if (!st.ok) fail(`${st.theme} 상태 ${st.label}: data-state=${st.dataState} role=${st.role} aria-busy=${st.busy} rows=${st.rows}`);
    }
    const esc = (t) => String(t).replace(/\|/g, '\\|');
    const L = [];
    L.push('# FE-03c 목록 뷰 브라우저 확인', '');
    L.push(`- 실행: \`npm run list-check\` (devtools 모드 빌드 \`.compare-tmp/dist-list\`, vite preview, Playwright Chromium ${browser.version()})`);
    L.push(`- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}건 중 4.5(큰 글자 3) 미달 ${below.length}건(예외 아닌 것 ${realFail.length}건)`, '');
    if (failures.length) L.push('## 실패', '', ...failures.map((f) => `- ${esc(f)}`), '');
    L.push('## 폭 × 테마 (페이지 가로 스크롤 · 카드 안 가로 스크롤 · 보이는 열)', '');
    L.push('| 테마 | 폭 | 화면 | 페이지 가로 스크롤 | 카드 안 가로 스크롤 | 카드 x·폭 | 첫 열 position | 보이는 열 |', '|---|---|---|---|---|---|---|---|');
    for (const r of layout) L.push(`| ${r.theme} | ${r.width} | ${r.screen} | ${r.pageHScroll} | ${r.gridHScroll ?? '-'} | ${r.cardX}·${r.cardW} | ${r.firstColSticky ?? '-'} | ${esc(r.visibleCols)} |`);
    L.push('', '## 상태 5종 — 영역 속성 (1440)', '');
    L.push('| 테마 | 상태 | data-state | role | aria-busy | 행 수 | 결과 |', '|---|---|---|---|---|---|---|');
    for (const st of states) L.push(`| ${st.theme} | ${st.label} | ${st.dataState ?? '(없음)'} | ${st.role ?? '—'} | ${st.busy ?? '—'} | ${st.rows ?? ''} | ${st.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 메뉴를 닫은 뒤 초점', '');
    L.push('| 테마 | 메뉴 | 닫는 방법 | 초점 | 기대 | 결과 |', '|---|---|---|---|---|---|');
    for (const f of focus) L.push(`| ${f.theme} | ${f.menu} | ${f.how} | ${esc(f.active)} | ${esc(f.expected)} | ${f.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 키보드만으로 필터 → 정렬 → 행 열기 → 복귀', '');
    for (const k of keyboard) L.push(`- ${k.theme}: ${k.ok ? '통과' : '**실패**'} — ${k.steps.join(' → ')}`);
    L.push('', '## 스크롤 위치·행 초점·선택 복원 (고객사 `?category=제조&page=2`, 그리드 영역 scrollTop 900)', '');
    L.push('| 테마 | 연 행 | scrollTop 전 → 후 | 초점 행 | 선택 행 | 복귀 URL 조건 | 결과 |', '|---|---|---|---|---|---|---|');
    for (const r of restore) L.push(`| ${r.theme} | ${r.id} | ${r.before} → ${r.after} | ${r.focused} | ${r.selected} | \`${r.search}\` | ${r.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${esc(c)}`).join('\n') : '- 오류·경고 0건');
    writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

    const C = ['# FE-03c 대비 전수 검사 (그려진 값 기준)', '', `검사 ${contrast.length}건. 기준 4.5:1(24px 이상 또는 18.66px 이상 굵게는 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤(design-system-mapping §11.2).`, ''];
    C.push('## 화면별 요약', '', '| 테마 | 화면 | 검사 | 최소 대비 | 미달 | 예외 아닌 미달 |', '|---|---|---|---|---|---|');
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

    const M = ['# FE-03c 목업 대조 — 계산 스타일', '', '앱 `/dev/list/opportunities`(devtools 빌드)와 승인 목업 `mockups/opportunities.html`을 1440×900, 두 테마에서 열어 같은 요소의 계산 스타일을 비교했다(첫 번째 일치 요소, 마우스는 화면 밖).', ''];
    const diffs = compare.filter((c) => !c.same);
    M.push(`비교 ${compare.length}건 중 다름 ${diffs.length}건.`, '', '| 테마 | 요소 | 속성 | 앱 | 목업 |', '|---|---|---|---|---|');
    for (const d of diffs) M.push(`| ${d.theme} | ${d.name} | ${d.prop} | ${esc(d.app)} | ${esc(d.mock)} |`);
    M.push('', '## 같은 항목', '', [...new Set(compare.filter((c) => c.same).map((c) => `${c.name}.${c.prop}`))].join(' · '));
    writeFileSync(path.join(OUT, 'mockup-compare.md'), M.join('\n') + '\n');
    console.log(L.slice(0, 4).join('\n'));
    console.log(`목업 대조: ${compare.length}건 중 다름 ${diffs.length}건 → docs/list-check/mockup-compare.md`);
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
