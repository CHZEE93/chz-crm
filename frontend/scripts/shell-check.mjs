// FE-03a 셸 확인 — 운영 빌드(dist)를 실제 브라우저(Playwright Chromium)로 열어 라이트·다크 × 폭별로 찍고 잰다.
//
// 사용: npm run build && npm run shell-check
// 결과: docs/screenshots/shell-<폭>-<테마>.png, docs/screenshots/shell-avatar-menu-<테마>.png,
//       docs/shell-check/summary.md (콘솔 오류, 내비 폭, 활성 내비·아웃라인 버튼 글자색, 가로 스크롤, 키보드 이동)
// 차이·콘솔 오류·키보드 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/shell-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

// 1920·1440·1280 + 경계 확인용 1439·1281·721·720
const WIDTHS = [1920, 1440, 1439, 1281, 1280, 721, 720];
const SHOT_WIDTHS = new Set([1920, 1440, 1280]);
const THEMES = ['light', 'dark'];
const PAGE = '/accounts'; // 고객 묶음 펼침 + 아웃라인 버튼(신규 고객사)이 있는 화면

function measure() {
  const cs = (el) => (el ? getComputedStyle(el) : null);
  const v = (name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  };
  const nav = document.querySelector('.p-nav');
  const active = document.querySelector('.p-nav a[aria-current="page"]');
  const outline = document.querySelector('.p-top .p-btn.outline');
  const navRect = nav.getBoundingClientRect();
  return {
    'data-theme': document.documentElement.dataset.theme,
    '내비 폭': `${Math.round(navRect.width)}x${Math.round(navRect.height)}`,
    '내비 방향': cs(nav).flexDirection,
    '활성 내비 글자': active ? `${active.getAttribute('aria-label')} ${cs(active).color}` : '(없음)',
    '--c-text-selected': v('--c-text-selected'),
    '활성 내비 글자 = --c-text-selected': active ? String(cs(active).color === v('--c-text-selected')) : 'n/a',
    '아웃라인 버튼 글자': outline ? cs(outline).color : '(없음)',
    '아웃라인 = --c-text-outline': outline ? String(cs(outline).color === v('--c-text-outline')) : 'n/a',
    '메뉴 이름 보임': String([...document.querySelectorAll('.p-nav a span')].some((s) => s.getClientRects().length > 0)),
    '상단바 높이': String(Math.round(document.querySelector('.p-top').getBoundingClientRect().height)),
    '가로 스크롤': String(document.documentElement.scrollWidth > document.documentElement.clientWidth),
  };
}

async function main() {
  if (!existsSync(path.join(FRONTEND_DIR, 'dist/index.html'))) {
    console.error('dist가 없습니다. 먼저 npm run build 를 실행하세요.');
    process.exit(1);
  }
  const server = await preview({ root: FRONTEND_DIR, preview: { port: 4792, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0];
  const browser = await chromium.launch();
  const rows = [];
  const consoleMsgs = [];
  const keyboard = [];
  let failed = false;
  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme });
        const page = await ctx.newPage();
        page.on('console', (m) => {
          if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${theme} ${width}] ${m.type()}: ${m.text()}`);
        });
        page.on('pageerror', (e) => consoleMsgs.push(`[${theme} ${width}] pageerror: ${e}`));
        await page.goto(new URL(PAGE, base).href, { waitUntil: 'networkidle' });
        const m = await page.evaluate(measure);
        rows.push({ theme, width, ...m });
        if (SHOT_WIDTHS.has(width)) await page.screenshot({ path: path.join(SHOTS, `shell-${width}-${theme}.png`) });

        if (width === 1440) {
          // 아바타 메뉴(화면 테마 자리)
          await page.getByRole('button', { name: /사용자 메뉴/ }).click();
          await page.screenshot({ path: path.join(SHOTS, `shell-avatar-menu-${theme}.png`) });
          await page.keyboard.press('Escape');
          // 없는 경로·권한 없음
          await page.goto(new URL('/no-such-page', base).href, { waitUntil: 'networkidle' });
          await page.screenshot({ path: path.join(SHOTS, `shell-not-found-${theme}.png`) });
          await page.goto(new URL('/admin/users', base).href, { waitUntil: 'networkidle' });
          await page.screenshot({ path: path.join(SHOTS, `shell-forbidden-${theme}.png`) });
        }

        if (width === 1920 || width === 1280) {
          // 키보드: 처음부터 Tab으로 내비 항목을 지나고, 포커스 링이 보이는지, Enter로 이동하는지
          await page.goto(new URL('/', base).href, { waitUntil: 'networkidle' });
          const seen = [];
          for (let i = 0; i < 6; i++) {
            await page.keyboard.press('Tab');
            seen.push(
              await page.evaluate(() => {
                const a = document.activeElement;
                const s = getComputedStyle(a);
                return { name: a.getAttribute('aria-label') ?? a.textContent.trim(), inNav: !!a.closest('.p-nav'), ring: `${s.outlineStyle} ${s.outlineWidth}` };
              }),
            );
          }
          // 6번째(활동)에서 Shift+Tab 4번 → 2번째(대시보드)에서 Enter로 이동하는지 확인
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Enter');
          await page.waitForURL(/\/dashboard$/);
          // pushState 직후 React 렌더가 끝날 때까지 기다린다(최대 2초)
          await page
            .waitForFunction(() => document.querySelector('.p-nav [aria-current="page"]')?.getAttribute('aria-label') === '대시보드', null, { timeout: 2000 })
            .catch(() => {});
          const current = await page.evaluate(() => document.querySelector('.p-nav [aria-current="page"]')?.getAttribute('aria-label'));
          const ok = seen.every((s) => s.inNav && s.ring === 'solid 2px') && current === '대시보드';
          if (!ok) failed = true;
          keyboard.push({ theme, width, order: seen.map((s) => `${s.name}(${s.ring})`).join(' → '), 'Enter 후 활성': current, ok });
        }
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  for (const r of rows) {
    if (r['가로 스크롤'] !== 'false') failed = true;
    if (r['활성 내비 글자 = --c-text-selected'] === 'false' || r['아웃라인 = --c-text-outline'] === 'false') failed = true;
    const expectWide = r.width >= 1440;
    const expectRow = r.width <= 720;
    const w = Number(r['내비 폭'].split('x')[0]);
    if (expectRow ? r['내비 방향'] !== 'row' : expectWide ? w !== 160 : w !== 56) failed = true;
  }
  if (consoleMsgs.length) failed = true;

  const cols = Object.keys(rows[0]);
  const L = [
    '# FE-03a 셸 확인 (자동 생성 — scripts/shell-check.mjs)',
    '',
    `- 생성: ${new Date().toISOString()} · 운영 빌드(dist) · 경로 ${PAGE} · 높이 900`,
    `- 콘솔 오류·경고: ${consoleMsgs.length}건${consoleMsgs.length ? '\n' + consoleMsgs.map((c) => `  - ${c}`).join('\n') : ''}`,
    `- 기대: ≥1440 내비 160, 721–1439 내비 56(아이콘), ≤720 상단 가로 메뉴(pallet.css). 가로 스크롤 없음. 활성 내비·아웃라인 버튼 글자 = --c-text-*`,
    `- 판정: ${failed ? '실패 있음' : '모두 통과'}`,
    '',
    '## 폭 × 테마',
    '',
    `| ${cols.join(' | ')} |`,
    `|${cols.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${cols.map((c) => r[c]).join(' | ')} |`),
    '',
    '## 키보드 (처음부터 Tab 6번 → Shift+Tab 4번 → Enter)',
    '',
    '| 테마 | 폭 | 포커스 순서(포커스 링) | Enter 후 활성 메뉴 | 통과 |',
    '|---|---|---|---|---|',
    ...keyboard.map((k) => `| ${k.theme} | ${k.width} | ${k.order} | ${k['Enter 후 활성']} | ${k.ok} |`),
    '',
  ];
  writeFileSync(path.join(OUT, 'summary.md'), L.join('\n'));
  console.log(`셸 확인: ${failed ? '실패 있음' : '모두 통과'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 결과 docs/shell-check/summary.md`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
