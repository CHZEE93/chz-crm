// FE-03d 레코드 상세 확인 — 개발 전용 예시(/dev/list/opportunities/:id)를 devtools 모드로 따로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
//
// 사용: npm run detail-check          (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-detail에 빌드)
// 결과: docs/detail-check/summary.md · contrast.md · mockup-compare.md, 스크린샷 docs/screenshots/detail-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1920·1440·1280·1100·1024·768·390(+경계 1099·721·720): 페이지 가로 스크롤 없음, 콘솔 오류·경고 0,
//     ≥1100 패널 320이 본문 오른쪽 / 720–1099 패널이 본문 아래(묶음 가로) / <720 한 열 + 핵심 필드 줄바꿈 + 진행 바 가로 스크롤 (QA D01)
//  2. 그려진 값 기준 대비 전수 검사(4.5:1, 승인 예외만 남는지) — 개요·활동·견적·변경 이력 탭, `⋯` 메뉴, 서랍, 확인 창, 사유 창, 오류 한 줄, 성공·실패 종결
//  3. 닫은 뒤 초점 복귀(서랍 Esc·✕·닫기·딤, 확인 창 취소·Esc, 사유 창 Esc, `⋯` 메뉴 항목 → 서랍) · 레이어 안 초점 가둠
//  4. 키보드: 탭 ←→Home End + URL, 진행 바 ←→Home End
//  5. 이름 줄 고정(sticky): 스크롤하면 스크롤 영역 맨 위에 붙고 아래 선, 720 이하에서는 고정하지 않음
//  6. 단계 이동 흐름: 확인 창 → 이동 → 단계·토스트, 서버 오류 → 헤더 아래 한 줄
//  7. 목업(mockups/opportunity-detail.html·quotation.html 서랍)과 계산 스타일 대조
// 실패(가로 스크롤·콘솔 오류·예외 아닌 대비 미달·배치·초점·키보드·고정 실패)가 하나라도 있으면 종료 코드 1.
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
const OUT = path.join(FRONTEND_DIR, 'docs/detail-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1920, 1440, 1280, 1100, 1024, 768, 390];
const EDGE_WIDTHS = [1099, 721, 720]; // 경계: 배치만 본다
const THEMES = ['light', 'dark'];
const OPP = '/dev/list/opportunities';
const DETAIL = `${OPP}/OP-0412`;

const failures = [];
const fail = (msg) => failures.push(msg);

async function newPage(browser, theme, width, consoleMsgs, label, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  await mockAuth(ctx);
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('chz-detail-check-init')) {
        sessionStorage.clear();
        sessionStorage.setItem('chz-detail-check-init', '1');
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

async function openDetail(page, base, url = DETAIL) {
  await page.goto(base + url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.c-rh-title h2', { timeout: 15000 });
  await page.mouse.move(2, 2);
}

async function scan(page, theme, screen, contrast) {
  const rs = await page.evaluate(contrastInPage);
  for (const r of rs) contrast.push({ theme, screen, ...r });
}

async function active(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return { desc: 'body', key: null, inLayer: false };
    return {
      desc: `${a.tagName.toLowerCase()}${a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}:${(a.textContent || '').trim().slice(0, 20)}`,
      key: a.getAttribute('data-focus-key'),
      action: a.getAttribute('data-action'),
      role: a.getAttribute('role'),
      inLayer: !!a.closest('.c-layer'),
    };
  });
}

// ---------------------------------------------------------------- 폭별 배치 측정
function measureLayout() {
  const de = document.documentElement;
  const rect = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) };
  };
  const main = rect('.c-rec-main');
  const panel = rect('.c-related');
  const rels = [...document.querySelectorAll('.c-rel')].map((e) => e.getBoundingClientRect());
  const fieldTops = new Set([...document.querySelectorAll('.c-fields > div')].filter((d) => d.getClientRects().length).map((d) => Math.round(d.getBoundingClientRect().top)));
  const path = document.querySelector('.c-path');
  const title = document.querySelector('.c-rh-title');
  const actions = document.querySelector('.c-actions');
  return {
    pageHScroll: de.scrollWidth > de.clientWidth,
    main,
    panel,
    panelRight: !!(main && panel && panel.x >= main.r - 1 && Math.abs(panel.y - main.y) <= 2),
    panelBelow: !!(main && panel && panel.y >= main.b - 1),
    relColumns: new Set(rels.map((r) => Math.round(r.left))).size,
    fieldRows: fieldTops.size,
    visibleFields: [...document.querySelectorAll('.c-fields > div')].filter((d) => d.getClientRects().length).length,
    pathOverflow: path ? path.scrollWidth > path.clientWidth + 1 : null,
    pathOverflowX: path ? getComputedStyle(path).overflowX : null,
    pathOneRow: path ? new Set([...path.querySelectorAll('.c-step')].map((s) => Math.round(s.getBoundingClientRect().top))).size === 1 : null,
    titlePosition: title ? getComputedStyle(title).position : null,
    actionsRect: actions ? (({ x, w }) => ({ x, w }))(rect('.c-actions')) : null,
    bodyX: rect('.c-rec')?.x ?? null,
    bodyW: rect('.c-rec')?.w ?? null,
    consoleHidden: !!document.querySelector('.c-narrow-note'),
  };
}

// ---------------------------------------------------------------- 목업 대조
// [이름, 앱 셀렉터, 목업 셀렉터(없으면 같음), 속성들]
const COMPARE = [
  ['레코드 헤더 첫 줄', '.c-rh.c-first', null, ['padding-left', 'padding-top', 'min-height', 'border-top-width', 'border-top-left-radius', 'background-color', 'display', 'gap']],
  ['이름 줄', '.c-rh-title', null, ['position', 'top', 'z-index', 'min-height', 'padding-top', 'padding-bottom', 'padding-left', 'display', 'gap', 'flex-wrap', 'background-color', 'border-left-width']],
  ['이름', '.c-rh-title h1, .c-rh-title h2', null, ['font-size', 'font-weight', 'color', 'line-height', 'margin-top']],
  ['상태 글자', '.c-rh-title .p-st', null, ['font-size', 'font-weight', 'color', 'background-color', 'padding-left']],
  ['액션 영역', '.c-actions', null, ['display', 'gap', 'justify-content', 'margin-left']],
  ['보조 버튼', '.c-actions .p-btn:not(.primary):not(.icon)', null, ['height', 'font-size', 'font-weight', 'color', 'background-color', 'border-top-color', 'border-top-left-radius', 'padding-left']],
  ['주 버튼', '.c-actions .p-btn.primary', null, ['height', 'font-size', 'font-weight', 'color', 'background-color', 'border-top-color', 'padding-left']],
  ['더보기 버튼', '.c-actions .p-btn.icon', null, ['width', 'height', 'color', 'background-color', 'border-top-color']],
  ['핵심 필드 줄', '.c-fields', null, ['display', 'flex-wrap', 'padding-top', 'padding-bottom', 'row-gap', 'column-gap']],
  ['핵심 필드 항목(둘째)', '.c-fields > div:nth-child(2)', null, ['padding-left', 'padding-right', 'border-left-width', 'border-left-color', 'gap', 'display']],
  ['핵심 필드 항목(첫째)', '.c-fields > div:first-child', null, ['padding-left', 'border-left-width']],
  ['핵심 필드 라벨', '.c-fields dt', null, ['font-size', 'font-weight', 'color']],
  ['핵심 필드 값', '.c-fields dd', null, ['font-weight', 'color', 'margin-left']],
  ['핵심 필드 링크', '.c-fields dd a', null, ['color', 'text-decoration-line', 'font-weight']],
  ['진행 바 줄', '.c-pathrow', null, ['display', 'gap', 'padding-top', 'align-items']],
  ['진행 바 마지막 줄 틀', '.c-rh.c-last', null, ['padding-bottom', 'border-bottom-width', 'border-bottom-left-radius']],
  ['진행 목록', '.c-path', null, ['display', 'gap', 'list-style-type', 'padding-left']],
  ['단계 완료', '.c-step.c-done', '.c-step.is-done', ['height', 'font-size', 'font-weight', 'color', 'background-color', 'border-top-color', 'border-top-style', 'border-top-left-radius', 'padding-left', 'gap', 'justify-content']],
  ['단계 현재', '.c-step[aria-current="step"]', null, ['height', 'font-weight', 'color', 'background-color', 'border-top-color', 'cursor']],
  ['단계 현재 small', '.c-step[aria-current="step"] small', null, ['font-size', 'font-weight', 'color']],
  ['단계 미래', '.c-step.c-future', '.c-step.is-future', ['height', 'font-weight', 'color', 'background-color', 'border-top-color']],
  ['단계 성공(불가)', '.c-step.c-end', '.c-step.is-end', ['height', 'font-weight', 'color', 'background-color', 'border-top-style', 'cursor']],
  ['단계 성공 small', '.c-step.c-end small', '.c-step.is-end small', ['font-size', 'font-weight', 'color']],
  ['단계 구분 ›', '.c-path li:nth-child(2)::before', null, ['content', 'color', 'margin-right']],
  ['실패 처리 버튼', '.c-pathrow > .p-btn.danger', null, ['height', 'color', 'background-color', 'border-top-color', 'font-weight']],
  ['본문 열', '.c-rec-cols', null, ['display', 'grid-template-columns', 'column-gap', 'margin-top', 'align-items']],
  ['탭 본문 카드', '.c-rec-main', null, ['background-color', 'border-top-color', 'border-top-left-radius']],
  ['탭 목록', '.c-tabs', null, ['display', 'column-gap', 'padding-left', 'border-bottom-width', 'border-bottom-color', 'overflow-x']],
  ['탭 선택', '.c-tabs [role="tab"][aria-selected="true"]', null, ['height', 'font-weight', 'color', 'border-bottom-width', 'border-bottom-color']],
  ['탭 기타', '.c-tabs [role="tab"][aria-selected="false"]', null, ['height', 'font-weight', 'color', 'border-bottom-color']],
  ['탭 건수', '.c-tabs .c-tabn', null, ['font-size', 'font-weight', 'color']],
  ['탭 패널', '.c-tabpanel:not([hidden])', null, ['padding-top', 'padding-left', 'row-gap', 'display']],
  ['기본 정보 제목', '#h-basic', null, ['font-size', 'font-weight', 'color']],
  ['라벨-값 목록', '.c-kv.c-cols2', null, ['grid-template-columns', 'row-gap', 'column-gap', 'padding-left', 'padding-bottom']],
  ['라벨', '.c-kv dt', null, ['font-size', 'font-weight', 'color']],
  ['값', '.c-kv dd', null, ['margin-left']],
  ['타임라인', '.c-tl', null, ['display', 'padding-left', 'padding-bottom']],
  ['타임라인 항목', '.c-tl li:nth-child(2)', null, ['display', 'grid-template-columns', 'column-gap', 'row-gap', 'padding-top', 'border-top-width', 'border-top-color']],
  ['타임라인 시각', '.c-tl time', null, ['font-size', 'font-weight', 'color', 'grid-row-start', 'grid-row-end']],
  ['타임라인 머리', '.c-tl .c-tl-h', null, ['display', 'gap', 'flex-wrap']],
  ['타임라인 제목', '.c-tl .c-tl-h b', null, ['font-weight']],
  ['타임라인 요약', '.c-tl p', null, ['font-size', 'color']],
  ['카드 머리 건수', '.p-card-h .p-count', null, ['color', 'font-weight']],
  ['관련 패널', '.c-related', null, ['display', 'background-color', 'border-top-color', 'width']],
  ['관련 묶음', '.c-rel:nth-child(2)', null, ['padding-left', 'padding-bottom', 'padding-top', 'border-top-width', 'border-top-color', 'row-gap']],
  ['관련 묶음 머리', '.c-rel-h', null, ['min-height', 'gap', 'display']],
  ['관련 묶음 제목', '.c-rel-h h2', null, ['font-size', 'font-weight']],
  ['관련 묶음 건수', '.c-rel-h .p-count', null, ['color', 'font-weight']],
  ['관련 열기 링크', '.c-rel-h .p-link', null, ['color', 'font-size']],
  ['관련 Task', '.c-task', null, ['display', 'grid-template-columns', 'padding-top', 'column-gap', 'border-top-width']],
  ['관련 Task 체크', '.c-task .c-check', null, ['width', 'height', 'border-top-color', 'border-top-left-radius']],
  ['관련 Task 부가', '.c-task .c-sub', null, ['font-size', 'color', 'display', 'gap']],
  ['관련 담당자', '.c-person span', null, ['font-size', 'color']],
];

const DRAWER_COMPARE = [
  ['서랍 딤', '.c-drawer-ov', ['position', 'z-index', 'background-color', 'display', 'justify-content']],
  ['서랍', '.c-drawer', ['width', 'height', 'background-color', 'box-shadow', 'border-top-left-radius', 'border-top-right-radius', 'display', 'flex-direction']],
  ['서랍 머리', '.c-drawer-h', ['display', 'gap', 'padding-top', 'padding-left', 'padding-right', 'padding-bottom', 'border-bottom-width', 'border-bottom-color']],
  ['서랍 제목', '.c-drawer-h h2', ['font-size', 'font-weight', 'color']],
  ['서랍 ✕', '.c-drawer-h .p-btn', ['width', 'height', 'color', 'background-color']],
  ['서랍 본문', '.c-drawer-b', ['padding-top', 'padding-left', 'padding-bottom', 'row-gap', 'overflow-y', 'display']],
  ['서랍 푸터', '.c-drawer-f', ['display', 'gap', 'padding-top', 'padding-left', 'padding-bottom', 'border-top-width', 'border-top-color']],
];

function measureStyles(spec) {
  const out = {};
  for (const [name, sel, props] of spec) {
    const pseudo = /::(before|after)$/.exec(sel);
    const el = document.querySelector(pseudo ? sel.replace(/::(before|after)$/, '') : sel);
    if (!el) {
      out[name] = null;
      continue;
    }
    const cs = getComputedStyle(el, pseudo ? `::${pseudo[1]}` : undefined);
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

const sleep = (page, ms = 120) => page.waitForTimeout(ms);

// ---------------------------------------------------------------- main
async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-detail');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4794, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const consoleMsgs = [];
  const layout = [];
  const contrast = [];
  const focus = [];
  const keyboard = [];
  const sticky = [];
  const flows = [];
  try {
    // 1·2. 폭 × 테마 배치 + 개요 대비
    for (const theme of THEMES) {
      for (const width of [...WIDTHS, ...EDGE_WIDTHS]) {
        const { ctx, page } = await newPage(browser, theme, width, consoleMsgs, `${theme}/${width}`);
        await openDetail(page, base);
        const m = await page.evaluate(measureLayout);
        layout.push({ theme, width, ...m });
        const tag = `${theme}/${width}`;
        if (m.pageHScroll) fail(`${tag} 상세: 페이지 가로 스크롤`);
        if (width >= 1100) {
          if (!m.panelRight) fail(`${tag}: 관련 패널이 본문 오른쪽에 있어야 함 ${JSON.stringify({ main: m.main, panel: m.panel })}`);
          if (m.panel?.w !== 320) fail(`${tag}: 관련 패널 폭 ${m.panel?.w} (기대 320)`);
          if (m.pathOneRow !== true) fail(`${tag}: 진행 바가 한 줄이 아님`);
        } else if (width >= 720) {
          if (!m.panelBelow) fail(`${tag}: 관련 패널이 본문 아래에 있어야 함`);
          if (m.pathOneRow !== true) fail(`${tag}: 진행 바가 한 줄이 아님(720 이상은 한 줄 — screen-spec §11)`);
          if (width >= 721 && m.relColumns < 2 && width >= 768) fail(`${tag}: 관련 패널 묶음이 가로로 나란히 놓여야 함(열 ${m.relColumns})`);
        } else {
          if (!m.panelBelow) fail(`${tag}: 관련 패널이 본문 아래에 있어야 함`);
          if (m.relColumns !== 1) fail(`${tag}: 720 미만은 한 열(묶음 열 ${m.relColumns})`);
          if (m.fieldRows < 2) fail(`${tag}: 핵심 필드가 줄바꿈되어야 함(줄 ${m.fieldRows})`);
          if (m.pathOverflowX !== 'auto' || m.pathOverflow !== true) fail(`${tag}: 진행 바 가로 스크롤(overflow-x ${m.pathOverflowX}, 넘침 ${m.pathOverflow})`);
          if (m.titlePosition !== 'static') fail(`${tag}: 720 이하는 이름 줄을 고정하지 않음(position ${m.titlePosition})`);
        }
        if (width > 720 && m.titlePosition !== 'sticky') fail(`${tag}: 이름 줄 position ${m.titlePosition} (기대 sticky)`);
        if (!EDGE_WIDTHS.includes(width)) {
          await scan(page, theme, `개요 ${width}`, contrast);
          await page.screenshot({ path: path.join(SHOTS, `detail-${width}-${theme}.png`), fullPage: false });
        }
        await ctx.close();
      }
    }

    // 2b. 탭별·상태별 대비 + 스크린샷 (1440 · 1024 · 390 일부)
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/tabs`);
      for (const [tab, label] of [
        ['activity', '활동 탭'],
        ['quote', '견적 탭'],
        ['log', '변경 이력 탭'],
      ]) {
        await openDetail(page, base, `${DETAIL}?tab=${tab}`);
        await scan(page, theme, `${label} 1440`, contrast);
        if (tab === 'quote') await page.screenshot({ path: path.join(SHOTS, `detail-tab-quote-1440-${theme}.png`) });
        if (tab === 'activity') await page.screenshot({ path: path.join(SHOTS, `detail-tab-activity-1440-${theme}.png`) });
      }
      // 좁은 화면 안내(견적 탭): 1099 이하에서만 보인다
      for (const w of [1280, 1100, 1099, 1024, 390]) {
        await page.setViewportSize({ width: w, height: 900 });
        await openDetail(page, base, `${DETAIL}?tab=quote`);
        const shown = await page.evaluate(() => getComputedStyle(document.querySelector('.c-narrow-note')).display !== 'none');
        layout.push({ theme, width: w, narrowNote: shown });
        if (shown !== (w <= 1099)) fail(`${theme}/${w} 좁은 화면 안내 표시 ${shown} (기대 ${w <= 1099})`);
        if (w === 1024 || w === 390) {
          await scan(page, theme, `견적 탭 ${w}`, contrast);
          await page.screenshot({ path: path.join(SHOTS, `detail-tab-quote-${w}-${theme}.png`) });
        }
      }
      await ctx.close();
    }

    // 종결 상태(성공·실패)
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/closed`);
      for (const [status, label] of [
        ['won', '성공'],
        ['lost', '실패'],
      ]) {
        await page.goto(`${base}${OPP}?status=${status}`, { waitUntil: 'networkidle' });
        await page.waitForSelector('tr[data-row-id]');
        await page.locator('tr[data-row-id] a.c-rowlink').first().click();
        await page.waitForSelector('.c-rh-title h2');
        await page.waitForSelector('.c-path.c-closed');
        const info = await page.evaluate(() => ({
          steps: [...document.querySelectorAll('.c-path .c-step')].map((s) => s.textContent.replace(/\s+/g, ' ').trim()),
          buttonsInPath: document.querySelectorAll('.c-path button').length,
          danger: !!document.querySelector('.c-pathrow .p-btn.danger'),
          actions: [...document.querySelectorAll('.c-actions .p-btn')].map((b) => b.textContent.trim()),
        }));
        flows.push({ theme, name: `종결(${label})`, detail: JSON.stringify(info) });
        if (info.buttonsInPath !== 0 || info.danger) fail(`${theme} 종결(${label}): 누를 수 있는 단계·실패 처리가 있음`);
        await scan(page, theme, `종결 ${label}`, contrast);
        await page.screenshot({ path: path.join(SHOTS, `detail-closed-${status}-1440-${theme}.png`) });
      }
      await ctx.close();
    }

    // 2c. 오버레이(메뉴·서랍·확인 창·사유 창·오류 한 줄) 대비 + 스크린샷 + 초점
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/overlay`);
      await openDetail(page, base);
      const record = (name, how, after, expected, ok) => {
        focus.push({ theme, name, how, active: after.desc, expected, ok });
        if (!ok) fail(`${theme} 초점 복귀 — ${name} (${how}): ${after.desc} (기대 ${expected})`);
      };

      // `⋯` 메뉴
      await page.click('button[aria-label="더보기"]');
      await page.waitForSelector('.p-pop[role="menu"]');
      await scan(page, theme, '`⋯` 메뉴', contrast);
      await page.screenshot({ path: path.join(SHOTS, `detail-menu-1440-${theme}.png`) });
      await page.keyboard.press('Escape');
      await sleep(page);
      let a = await active(page);
      record('`⋯` 메뉴', 'Esc', a, '`⋯` 버튼', a.key === 'act-more');

      // Task 서랍: 열기 → 대비·스크린샷 → 초점 가둠 → Esc / ✕ / 닫기 / 딤 클릭
      const task = page.locator('.c-tasklink').nth(1);
      await task.click();
      await page.waitForSelector('.c-drawer');
      a = await active(page);
      record('Task 서랍 열림', '클릭', a, '서랍 안', a.inLayer);
      await scan(page, theme, 'Task 서랍', contrast);
      await page.screenshot({ path: path.join(SHOTS, `detail-drawer-1440-${theme}.png`) });
      const drawerRect = await page.evaluate(() => {
        const r = document.querySelector('.c-drawer').getBoundingClientRect();
        return { w: Math.round(r.width), right: Math.round(r.right), vw: innerWidth, h: Math.round(r.height), vh: innerHeight };
      });
      if (drawerRect.w !== 480 || drawerRect.right !== drawerRect.vw || drawerRect.h !== drawerRect.vh) fail(`${theme} 서랍 크기·위치 ${JSON.stringify(drawerRect)} (기대 폭 480, 오른쪽 끝, 전체 높이)`);
      let trapped = true;
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab');
        trapped &&= (await active(page)).inLayer;
      }
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Shift+Tab');
        trapped &&= (await active(page)).inLayer;
      }
      focus.push({ theme, name: 'Task 서랍', how: 'Tab 8회 + Shift+Tab 4회', active: trapped ? '모두 서랍 안' : '서랍 밖으로 나감', expected: '서랍 안', ok: trapped });
      if (!trapped) fail(`${theme} Task 서랍: 초점이 서랍 밖으로 나감`);
      for (const [how, act] of [
        ['Esc', () => page.keyboard.press('Escape')],
        ['✕ 버튼', () => page.click('.c-drawer [data-action="drawer-close"]')],
        ['푸터 닫기', () => page.click('.c-drawer [data-action="drawer-dismiss"]')],
      ]) {
        await act();
        await sleep(page);
        a = await active(page);
        const closed = (await page.locator('.c-drawer').count()) === 0;
        record('Task 서랍', how, a, '연 Task 항목', closed && a.key === 'task-t2');
        await task.click();
        await page.waitForSelector('.c-drawer');
      }
      // 서랍은 딤 클릭으로 닫히지 않는다(입력 유실 방지 — 오너 결정)
      await page.mouse.click(300, 400);
      await sleep(page);
      const stays = (await page.locator('.c-drawer').count()) === 1;
      focus.push({ theme, name: 'Task 서랍', how: '딤 클릭', active: stays ? '열려 있음' : '닫힘', expected: '열려 있음(닫히지 않음)', ok: stays });
      if (!stays) fail(`${theme} 서랍이 딤 클릭으로 닫힘`);
      await page.keyboard.press('Escape');
      await sleep(page);

      // 헤더 `활동 기록` → 활동 기록 모달(FE-03e 폼·모달 공통) → Esc
      const logBtn = page.locator('.c-rh-title .c-actions >> text=활동 기록');
      await logBtn.click();
      await page.waitForSelector('.p-modal');
      await page.keyboard.press('Escape');
      await sleep(page);
      a = await active(page);
      record('헤더 활동 기록 → 모달', 'Esc', a, '`활동 기록` 버튼', a.key === 'act-logActivity');

      // `⋯` → ＋ Task 추가 → 서랍 → Esc (→ `⋯`)
      await page.click('button[aria-label="더보기"]');
      await page.click('.p-pop[role="menu"] >> text=＋ Task 추가');
      await page.waitForSelector('.c-drawer');
      await page.keyboard.press('Escape');
      await sleep(page);
      a = await active(page);
      record('`⋯` 메뉴 항목 → 서랍', 'Esc', a, '`⋯` 버튼', a.key === 'act-more');

      // 확인 창(다음 단계): 열기 → 대비 → 취소 / Esc / 딤
      const step = page.locator('button.c-step[data-stage-id="st-negotiate"]');
      await step.click();
      await page.waitForSelector('.p-modal.confirm');
      await scan(page, theme, '확인 창', contrast);
      await page.screenshot({ path: path.join(SHOTS, `detail-confirm-1440-${theme}.png`) });
      const title = await page.textContent('.p-modal.confirm h2');
      if (title !== "'협상' 단계로 이동합니다.") fail(`${theme} 확인 창 제목: ${title}`);
      const btns = await page.$$eval('.p-modal.confirm .p-modal-f button', (bs) => bs.map((b) => b.textContent.trim()));
      if (btns.join('|') !== '취소|이동') fail(`${theme} 확인 창 버튼: ${btns.join('|')}`);
      for (const [how, act] of [
        ['취소', () => page.click('[data-action="move-cancel"]')],
        ['Esc', () => page.keyboard.press('Escape')],
        ['딤 클릭', () => page.mouse.click(40, 450)],
      ]) {
        await act();
        await sleep(page);
        a = await active(page);
        const gone = (await page.locator('.p-modal').count()) === 0;
        const stageStill = await page.textContent('.c-path [aria-current="step"]');
        record('확인 창(다음 단계)', how, a, '누른 단계 `협상`', gone && a.key === 'step-st-negotiate' && stageStill.includes('제안'));
        await step.click();
        await page.waitForSelector('.p-modal.confirm');
      }
      await page.keyboard.press('Escape');
      await sleep(page);

      // 사유 창(이전 단계)
      const back = page.locator('button.c-step[data-stage-id="st-qualify"]');
      await back.click();
      await page.waitForSelector('.p-modal');
      await page.fill('.p-modal textarea', '요구 사양 재확인');
      await scan(page, theme, '사유 창', contrast);
      await page.screenshot({ path: path.join(SHOTS, `detail-reason-1440-${theme}.png`) });
      await page.keyboard.press('Escape');
      await sleep(page);
      a = await active(page);
      record('사유 창(이전 단계)', 'Esc', a, '누른 단계 `자격 확인`', a.key === 'step-st-qualify');

      // 이동 확정 → 단계·토스트, 닫은 뒤 초점은 새 현재 단계로
      await step.click();
      await page.waitForSelector('.p-modal.confirm');
      await page.click('[data-action="move-confirm"]');
      await page.waitForSelector('.p-toast');
      await sleep(page, 300);
      a = await active(page);
      const cur = await page.textContent('.c-path [aria-current="step"]');
      const toast = await page.textContent('.p-toast');
      const okMove = cur.includes('협상') && toast.includes("'협상' 단계로 이동했습니다.");
      flows.push({ theme, name: '단계 이동(제안 → 협상)', detail: `현재 단계 "${cur.replace(/\s+/g, ' ').trim()}", 토스트 "${toast.trim()}", 초점 ${a.desc}` });
      if (!okMove) fail(`${theme} 단계 이동 결과: ${cur} / ${toast}`);
      record('확인 창 → 이동 확정', '이동', a, '이동한 단계 `협상`(새 현재)', a.key === 'step-st-negotiate');
      await scan(page, theme, '이동 후(토스트)', contrast);

      // 서버 오류 → 헤더 아래 한 줄
      await page.evaluate(() => window.__chzDevServer.setScenario('error500'));
      await page.locator('button.c-step[data-stage-id="st-propose"]').click(); // 이전 단계 → 사유
      await page.waitForSelector('.p-modal');
      await page.fill('.p-modal textarea', '재검토');
      await page.click('[data-action="move-confirm"]');
      await page.waitForSelector('.c-err-line');
      const err = await page.evaluate(() => {
        const e = document.querySelector('.c-err-line');
        const r = e.getBoundingClientRect();
        const fields = document.querySelector('.c-fields').getBoundingClientRect();
        return { text: e.textContent.trim(), role: e.getAttribute('role'), below: r.top >= fields.bottom - 1, inHeader: !!e.closest('.c-rec > .c-rh') };
      });
      flows.push({ theme, name: '서버 오류(500) → 헤더 아래 한 줄', detail: JSON.stringify(err) });
      if (!/요청 참조 [0-9a-f]{32}/.test(err.text) || err.role !== 'alert' || !err.below || !err.inHeader) fail(`${theme} 오류 한 줄: ${JSON.stringify(err)}`);
      await scan(page, theme, '오류 한 줄', contrast);
      await page.screenshot({ path: path.join(SHOTS, `detail-error-1440-${theme}.png`) });
      await page.evaluate(() => window.__chzDevServer.setScenario('normal'));
      await ctx.close();
    }

    // 3. 키보드(탭·진행 바)
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/keys`);
      const steps = [];
      try {
        await openDetail(page, base);
        await page.locator('[role="tab"][aria-selected="true"]').focus();
        await page.keyboard.press('ArrowRight');
        await sleep(page);
        steps.push(`→ ${new URL(page.url()).search}`);
        // 빠르게 연달아 눌러도 초점이 있는 탭 기준으로 움직인다(대기 없음)
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        await sleep(page);
        const urlLog = new URL(page.url()).search;
        steps.push(`→→ ${urlLog}`);
        if (urlLog !== '?tab=log') throw new Error(`탭 → ×3 URL ${urlLog}`);
        await page.keyboard.press('Home');
        await sleep(page);
        const urlHome = new URL(page.url()).search;
        steps.push(`Home ${urlHome || '(기본)'}`);
        if (urlHome !== '') throw new Error(`Home URL ${urlHome}`);
        await page.keyboard.press('End');
        await sleep(page);
        const selected = await page.textContent('[role="tab"][aria-selected="true"]');
        steps.push(`End → ${selected.trim()}`);
        if (!selected.includes('변경 이력')) throw new Error(`End 선택 탭 ${selected}`);
        // 선택 탭만 탭 순서
        const tabIdx = await page.$$eval('[role="tab"]', (ts) => ts.map((t) => t.tabIndex));
        if (tabIdx.join(',') !== '-1,-1,-1,0') throw new Error(`tabindex ${tabIdx}`);
        // 새로고침해도 같은 탭
        await page.reload({ waitUntil: 'networkidle' });
        await page.waitForSelector('.c-rh-title h2');
        const after = await page.textContent('[role="tab"][aria-selected="true"]');
        steps.push(`새로고침 → ${after.trim()}`);
        if (!after.includes('변경 이력')) throw new Error(`새로고침 후 탭 ${after}`);

        // 진행 바: 현재 단계에 초점 → → → ... Home End
        await page.locator('.c-step[aria-current="step"]').focus();
        await page.keyboard.press('ArrowRight');
        let d = (await active(page)).key;
        steps.push(`진행 바 → ${d}`);
        if (d !== 'step-st-negotiate') throw new Error(`진행 바 → ${d}`);
        await page.keyboard.press('End');
        d = (await active(page)).key;
        if (d !== 'step-st-won') throw new Error(`진행 바 End ${d}`);
        await page.keyboard.press('Home');
        d = (await active(page)).key;
        if (d !== 'step-st-qualify') throw new Error(`진행 바 Home ${d}`);
        steps.push('진행 바 End/Home 통과');
        // Enter로 누르면 확인 창(다음 단계) → Esc → 초점 복귀
        await page.locator('button.c-step[data-stage-id="st-negotiate"]').focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector('.p-modal.confirm');
        await page.keyboard.press('Escape');
        await sleep(page);
        d = (await active(page)).key;
        if (d !== 'step-st-negotiate') throw new Error(`Enter → 확인 창 → Esc 초점 ${d}`);
        steps.push('Enter → 확인 창 → Esc → 단계로 복귀');
        keyboard.push({ theme, ok: true, steps });
      } catch (e) {
        keyboard.push({ theme, ok: false, steps: [...steps, `실패: ${e.message}`] });
        fail(`${theme} 키보드: ${e.message}`);
      }
      await ctx.close();
    }

    // 5. 이름 줄 고정
    for (const theme of THEMES) {
      for (const width of [1440, 1024, 390]) {
        const { ctx, page } = await newPage(browser, theme, width, consoleMsgs, `${theme}/sticky-${width}`, 600);
        await openDetail(page, base);
        const before = await page.evaluate(() => ({ top: document.querySelector('.c-rh-title').getBoundingClientRect().top, stuck: document.querySelector('.c-rh-title').dataset.stuck, scrollable: document.querySelector('.p-body').scrollHeight > document.querySelector('.p-body').clientHeight }));
        await page.evaluate(() => (document.querySelector('.p-body').scrollTop = 400));
        await sleep(page, 200);
        const after = await page.evaluate(() => {
          const t = document.querySelector('.c-rh-title');
          const b = document.querySelector('.p-body');
          const r = t.getBoundingClientRect();
          return { top: Math.round(r.top), bodyTop: Math.round(b.getBoundingClientRect().top), stuck: t.dataset.stuck, scrollTop: b.scrollTop, borderBottom: getComputedStyle(t).borderBottomWidth, position: getComputedStyle(t).position, bottom: Math.round(r.bottom) };
        });
        const expectSticky = width > 720;
        const ok = expectSticky ? Math.abs(after.top - after.bodyTop) <= 1 && after.stuck === 'true' && after.borderBottom === '1px' : after.top < after.bodyTop && after.position === 'static';
        sticky.push({ theme, width, before: `top ${Math.round(before.top)} stuck ${before.stuck}`, after: `top ${after.top} / 스크롤 영역 top ${after.bodyTop}, data-stuck ${after.stuck}, 아래 선 ${after.borderBottom}, scrollTop ${after.scrollTop}`, ok });
        if (!ok) fail(`${theme}/${width} 이름 줄 고정: ${JSON.stringify(after)}`);
        if (width === 1440 || width === 390) {
          await scan(page, theme, `스크롤된 상세 ${width}`, contrast);
          await page.screenshot({ path: path.join(SHOTS, `detail-sticky-${width}-${theme}.png`) });
        }
        await ctx.close();
      }
    }

    // 7. 목업 대조(1440)
    const mock = await staticServer(MOCKUPS);
    const mockBase = `http://127.0.0.1:${mock.address().port}`;
    const compare = [];
    for (const theme of THEMES) {
      const specApp = COMPARE.map(([n, sel, , props]) => [n, sel, props]);
      const specMock = COMPARE.map(([n, sel, mSel, props]) => [n, mSel ?? sel, props]);
      const { ctx, page } = await newPage(browser, theme, 1440, consoleMsgs, `${theme}/compare-app`);
      await openDetail(page, base);
      const app = await page.evaluate(measureStyles, specApp);
      // 서랍(앱): Task 서랍 열기
      await page.locator('.c-tasklink').first().click();
      await page.waitForSelector('.c-drawer');
      const appDrawer = await page.evaluate(measureStyles, DRAWER_COMPARE);
      await ctx.close();
      const m = await newPage(browser, theme, 1440, [], `${theme}/compare-mock`);
      await m.page.goto(`${mockBase}/opportunity-detail.html?id=OP-0412`, { waitUntil: 'networkidle' });
      await m.page.mouse.move(2, 2);
      const mk = await m.page.evaluate(measureStyles, specMock);
      await m.ctx.close();
      const q = await newPage(browser, theme, 1440, [], `${theme}/compare-mock-drawer`);
      await q.page.goto(`${mockBase}/quotation.html?state=draft`, { waitUntil: 'networkidle' });
      await q.page.click('#catBtn');
      await q.page.waitForSelector('.c-drawer-ov:not([hidden])');
      const mkDrawer = await q.page.evaluate(measureStyles, DRAWER_COMPARE);
      await q.ctx.close();
      for (const [name, , props] of specApp) {
        for (const p of props) {
          const a = app[name]?.[p] ?? '(없음)';
          const b = mk[name]?.[p] ?? '(없음)';
          compare.push({ theme, name, prop: p, app: a, mock: b, same: a === b });
        }
      }
      for (const [name, , props] of DRAWER_COMPARE) {
        for (const p of props) {
          const a = appDrawer[name]?.[p] ?? '(없음)';
          const b = mkDrawer[name]?.[p] ?? '(없음)';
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
    const esc = (t) => String(t).replace(/\|/g, '\\|');
    const L = [];
    L.push('# FE-03d 레코드 상세 브라우저 확인', '');
    L.push(`- 실행: \`npm run detail-check\` (devtools 모드 빌드 \`.compare-tmp/dist-detail\`, vite preview, Playwright Chromium ${browser.version()})`);
    L.push(`- 대상: 개발 전용 예시 \`${DETAIL}\`(영업기회 OP-0412 — 발송된 견적, 활동 12건, Task 3건)`);
    L.push(`- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}건 중 4.5(큰 글자 3) 미달 ${below.length}건(예외 아닌 것 ${realFail.length}건)`, '');
    if (failures.length) L.push('## 실패', '', ...failures.map((f) => `- ${esc(f)}`), '');
    L.push('## 폭 × 테마 (QA D01: 페이지 가로 스크롤 · 패널 위치 · 핵심 필드 · 진행 바)', '');
    L.push('| 테마 | 폭 | 페이지 가로 스크롤 | 본문(x·폭) | 탭 본문(x·폭) | 관련 패널(x·y·폭) | 패널 위치 | 묶음 열 수 | 핵심 필드 줄 수 | 진행 바 | 이름 줄 |', '|---|---|---|---|---|---|---|---|---|---|---|');
    for (const r of layout.filter((x) => x.main !== undefined)) {
      const pos = r.panelRight ? '본문 오른쪽' : r.panelBelow ? '본문 아래' : '?';
      const bar = r.pathOverflowX === 'auto' && r.pathOverflow ? '가로 스크롤' : r.pathOneRow ? '한 줄' : '여러 줄';
      L.push(`| ${r.theme} | ${r.width} | ${r.pageHScroll} | ${r.bodyX}·${r.bodyW} | ${r.main?.x}·${r.main?.w} | ${r.panel ? `${r.panel.x}·${r.panel.y}·${r.panel.w}` : '-'} | ${pos} | ${r.relColumns} | ${r.fieldRows} | ${bar} | ${r.titlePosition} |`);
    }
    L.push('', '## 좁은 화면 안내(견적 탭, 1099 이하에서만 보임)', '', '| 테마 | 폭 | 보임 |', '|---|---|---|');
    for (const r of layout.filter((x) => x.narrowNote !== undefined)) L.push(`| ${r.theme} | ${r.width} | ${r.narrowNote} |`);
    L.push('', '## 닫은 뒤 초점 복귀 · 초점 가둠', '');
    L.push('| 테마 | 대상 | 방법 | 초점 | 기대 | 결과 |', '|---|---|---|---|---|---|');
    for (const f of focus) L.push(`| ${f.theme} | ${esc(f.name)} | ${esc(f.how)} | ${esc(f.active)} | ${esc(f.expected)} | ${f.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 키보드 (탭 ←→Home End + URL · 진행 바 ←→Home End · Enter → 확인 창)', '');
    for (const k of keyboard) L.push(`- ${k.theme}: ${k.ok ? '통과' : '**실패**'} — ${k.steps.join(' → ')}`);
    L.push('', '## 이름 줄 고정(sticky)', '', '| 테마 | 폭 | 스크롤 전 | 400 스크롤 후 | 결과 |', '|---|---|---|---|---|');
    for (const s of sticky) L.push(`| ${s.theme} | ${s.width} | ${s.before} | ${esc(s.after)} | ${s.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 흐름 결과', '');
    for (const f of flows) L.push(`- ${f.theme} · ${f.name}: ${esc(f.detail)}`);
    L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${esc(c)}`).join('\n') : '- 오류·경고 0건');
    writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

    const C = ['# FE-03d 대비 전수 검사 (그려진 값 기준)', '', `검사 ${contrast.length}건. 기준 4.5:1(24px 이상 또는 18.66px 이상 굵게는 3:1, 장식 글리프 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤(design-system-mapping §11.2).`, ''];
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

    const M = ['# FE-03d 목업 대조 — 계산 스타일', '', '앱 `/dev/list/opportunities/OP-0412`(devtools 빌드)와 승인 목업 `mockups/opportunity-detail.html?id=OP-0412`을 1440×900, 두 테마에서 열어 같은 요소의 계산 스타일을 비교했다(첫 번째 일치 요소, 마우스는 화면 밖). 서랍은 목업 `opportunity-detail.html`에 없어 `quotation.html`의 `카탈로그에서 추가` 서랍과 비교했다(앱은 Task 서랍). 단계 상태 클래스는 목업 `is-*` → 앱 `c-*`(확장 CSS 접두사 규칙)라 셀렉터만 다르다.', ''];
    const diffs = compare.filter((c) => !c.same);
    M.push(`비교 ${compare.length}건 중 다름 ${diffs.length}건.`, '', '| 테마 | 요소 | 속성 | 앱 | 목업 |', '|---|---|---|---|---|');
    for (const d of diffs) M.push(`| ${d.theme} | ${d.name} | ${d.prop} | ${esc(d.app)} | ${esc(d.mock)} |`);
    M.push('', '## 같은 항목', '', [...new Set(compare.filter((c) => c.same).map((c) => `${c.name}.${c.prop}`))].join(' · '));
    writeFileSync(path.join(OUT, 'mockup-compare.md'), M.join('\n') + '\n');
    console.log(L.slice(0, 4).join('\n'));
    console.log(`목업 대조: ${compare.length}건 중 다름 ${diffs.length}건 → docs/detail-check/mockup-compare.md`);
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
