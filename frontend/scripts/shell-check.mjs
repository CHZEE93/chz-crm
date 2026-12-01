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

// 1920·1440·1280 + 경계 확인용 1439·1281·721·720 (FE-03a2: 내비는 스킬 기본 — ≥1281 160 / 721–1280 56 / ≤720 상단 가로 메뉴)
const WIDTHS = [1920, 1440, 1439, 1281, 1280, 721, 720];
const SHOT_WIDTHS = new Set([1920, 1440, 1281, 1280, 720]);
// 브레드크럼 자리(FE-03a2): 상세 자리 표시 경로에서 폭·테마별로 재고 찍는다
const CRUMB_PAGE = '/opportunities/OP-0412';
const CRUMB_SHOT_WIDTHS = new Set([1440, 1281, 1280, 720]);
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
    '메뉴 접기 보임': String(!!document.querySelector('.c-nav-collapse')?.getClientRects().length),
    '상단바 높이': String(Math.round(document.querySelector('.p-top').getBoundingClientRect().height)),
    '가로 스크롤': String(document.documentElement.scrollWidth > document.documentElement.clientWidth),
  };
}

// 브레드크럼 + 이전·다음 자리 (FE-03a2, 2차 목업 c-crumb/c-recnav)
function measureCrumb() {
  const v = (name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  };
  const body = document.querySelector('main.p-body');
  const row = document.querySelector('[data-slot="crumbs"]');
  const nav = document.querySelector('nav[aria-label="위치"]');
  const link = nav?.querySelector('a');
  const current = nav?.querySelector('[aria-current="page"]');
  const btns = [...document.querySelectorAll('[data-slot="record-nav"] button')];
  const rr = row?.getBoundingClientRect();
  const br = body?.getBoundingClientRect();
  return {
    '브레드크럼': nav ? nav.textContent : '(없음)',
    '본문 첫 요소': String(body?.firstElementChild === row),
    '줄 x·폭·높이': rr ? `${Math.round(rr.x)}·${Math.round(rr.width)}·${Math.round(rr.height)}` : '-',
    '본문 안쪽 폭': br ? String(Math.round(br.width - 24)) : '-',
    '링크 글자': link ? getComputedStyle(link).color : '-',
    '링크 = --c-text-link': link ? String(getComputedStyle(link).color === v('--c-text-link')) : 'n/a',
    '현재 항목 = --p-text': current ? String(getComputedStyle(current).color === v('--p-text')) : 'n/a',
    '이전·다음 비활성': `${btns.filter((b) => b.disabled).length}/${btns.length}`,
    '가로 스크롤': String(document.documentElement.scrollWidth > document.documentElement.clientWidth),
  };
}

// ---------------------------------------------------------------- 렌더링 값 기반 대비 전수 검사
// 화면에 보이는 모든 텍스트 노드의 계산된 글자색과 실효 배경색(조상의 배경을 겹쳐 합성)을 재서 WCAG 대비를 낸다.
// 토큰 조합이 아니라 실제 그려진 값이라 pallet.css의 고정 색(hex)도 잡힌다.
// 승인 예외(design-system-mapping §11.2 B·D + 비활성): Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤.
// placeholder는 텍스트 노드가 아니라 아래 따로 잰다(예외로 기록).
function contrastInPage() {
  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c);
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const over = (top, bottom) => ({
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  });
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const hex = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();
  const bgOf = (el) => {
    const layers = [];
    let image = false;
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') image = true;
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (const l of layers.reverse()) bg = over(l, bg);
    return { bg, image };
  };
  const opacityOf = (el) => {
    let o = 1;
    for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return o;
  };
  const exceptionOf = (el) => {
    if (el.closest(':disabled, [aria-disabled="true"]')) return '비활성 컨트롤';
    if (el.closest('.p-btn.primary')) return 'Primary 버튼 글자';
    if (el.closest('.p-chip')) return '상태 칩';
    if (el.closest('.p-st, [class*="p-tag"]')) return '상태 글자';
    return '';
  };
  const describe = (el) => {
    const cls = [...el.classList].slice(0, 3).join('.');
    const p = el.parentElement;
    const pc = p ? `${p.tagName.toLowerCase()}${p.classList.length ? '.' + [...p.classList].slice(0, 2).join('.') : ''} > ` : '';
    return `${pc}${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}`;
  };
  const measureEl = (el, text, kind) => {
    const cs = getComputedStyle(el);
    const fg0 = parse(kind === 'placeholder' ? getComputedStyle(el, '::placeholder').color : cs.color);
    const { bg, image } = bgOf(el);
    if (!fg0) return { text, where: describe(el), fg: cs.color, bg: hex(bg), ratio: null, need: 4.5, exception: 'unparsed' };
    const fg = over({ ...fg0, a: fg0.a * opacityOf(el) }, bg);
    const size = parseFloat(cs.fontSize);
    const bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    return {
      text,
      where: describe(el),
      fg: hex(fg),
      bg: hex(bg) + (image ? ' (+배경 이미지)' : ''),
      size: `${size}px/${cs.fontWeight}`,
      ratio: Math.round(ratio(fg, bg) * 100) / 100,
      need,
      exception: kind === 'placeholder' ? 'placeholder' : exceptionOf(el),
    };
  };
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const el = n.parentElement;
    if (!el || el.closest('[hidden], script, style')) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== 'visible' || Number(cs.opacity) === 0) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
    if (!rects.length) continue; // display:none, 접힌 내비의 숨긴 이름, 시각적으로 숨긴 글자
    out.push(measureEl(el, text.slice(0, 40), 'text'));
  }
  for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder]')) {
    if (!el.getClientRects().length || el.value) continue;
    out.push(measureEl(el, `(placeholder) ${el.placeholder}`, 'placeholder'));
  }
  return out;
}

async function scanScreen(page, theme, screen) {
  const rows = await page.evaluate(contrastInPage);
  return rows.map((r) => ({ theme, screen, ...r }));
}

// ---------------------------------------------------------------- 닫은 뒤 초점 복귀 (FE-01 QA D06과 같은 유형)
async function checkFocusReturn(page, base, theme) {
  const out = [];
  const active = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      return a ? a.getAttribute('aria-label') ?? a.textContent.trim().slice(0, 20) : null;
    });
  const popHidden = () => page.evaluate(() => document.querySelector('.c-user-menu')?.hidden ?? null);
  const avatar = page.getByRole('button', { name: /사용자 메뉴/ });
  const avatarName = await avatar.getAttribute('aria-label');
  const add = (menu, how, act, expected, extra = true) =>
    out.push({ theme, menu, how, active: act, expected, ok: act === expected && extra });

  // 아바타 메뉴: 키보드로 열고 Esc
  await page.goto(new URL(PAGE, base).href, { waitUntil: 'networkidle' });
  await avatar.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  add('아바타 메뉴', 'Esc', await active(), avatarName, (await popHidden()) === true);

  // 아바타 메뉴: 바깥(포커스 받지 않는 본문 빈 곳) 클릭
  await avatar.click();
  await page.mouse.click(1100, 700);
  await page.waitForTimeout(50);
  add('아바타 메뉴', '바깥 클릭(빈 본문)', await active(), avatarName, (await popHidden()) === true);

  // 아바타 메뉴: 항목 선택(개인 환경설정 → 이동)
  await avatar.click();
  await page.locator('.c-user-menu').getByText('개인 환경설정').click();
  await page.waitForURL(/\/settings$/);
  await page.waitForTimeout(50);
  add('아바타 메뉴', '항목 선택(개인 환경설정)', await active(), avatarName, (await popHidden()) === true);

  // 내비 하위 메뉴: 하위 항목에서 Esc → 묶음 접힘 + 펼침 버튼으로
  await page.goto(new URL(PAGE, base).href, { waitUntil: 'networkidle' });
  await page.locator('.p-nav a[aria-label="고객사"]').focus();
  await page.keyboard.press('Escape');
  const expanded = await page.locator('.p-nav button[aria-label="고객"]').getAttribute('aria-expanded');
  add('내비 하위 메뉴(고객)', 'Esc(하위 항목에서)', await active(), '고객', expanded === 'false');

  // 내비 하위 메뉴: 펼침 버튼으로 닫기(Enter)
  await page.keyboard.press('Enter'); // 다시 펼침
  await page.keyboard.press('Enter'); // 닫기
  const expanded2 = await page.locator('.p-nav button[aria-label="고객"]').getAttribute('aria-expanded');
  add('내비 하위 메뉴(고객)', '펼침 버튼으로 닫기', await active(), '고객', expanded2 === 'false');

  // 내비 하위 메뉴: 항목 선택(담당자) → 이동 후 초점은 고른 항목에(하위 메뉴는 활성 항목을 담아 펼친 채)
  await page.keyboard.press('Enter');
  await page.locator('.p-nav a[aria-label="담당자"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/contacts$/);
  await page.waitForTimeout(50);
  add('내비 하위 메뉴(고객)', '항목 선택(담당자, Enter)', await active(), '담당자');
  return out;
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
  const contrast = [];
  const focusChecks = [];
  const collapsed = [];
  const crumbs = [];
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

        // 브레드크럼 자리: 상세 경로에만 있고 목록 경로에는 없다
        await page.goto(new URL(CRUMB_PAGE, base).href, { waitUntil: 'networkidle' });
        const cm = await page.evaluate(measureCrumb);
        crumbs.push({ theme, width, '내비 폭': String(Math.round(await page.evaluate(() => document.querySelector('.p-nav').getBoundingClientRect().width))), ...cm });
        if (CRUMB_SHOT_WIDTHS.has(width)) await page.screenshot({ path: path.join(SHOTS, `shell-crumb-${width}-${theme}.png`) });
        if (width === 1440 || width === 1280 || width === 720) contrast.push(...(await scanScreen(page, theme, `브레드크럼(${CRUMB_PAGE}, ${width})`)));
        await page.goto(new URL('/opportunities', base).href, { waitUntil: 'networkidle' });
        const listCrumb = await page.evaluate(() => !!document.querySelector('nav[aria-label="위치"], [data-slot="record-nav"]'));
        crumbs[crumbs.length - 1]['목록 경로에 없음'] = String(!listCrumb);

        if (width === 1440) {
          contrast.push(...(await scanScreen(page, theme, `기본(${PAGE}, 1440)`)));
          // 아바타 메뉴(화면 테마 자리)
          await page.getByRole('button', { name: /사용자 메뉴/ }).click();
          await page.screenshot({ path: path.join(SHOTS, `shell-avatar-menu-${theme}.png`) });
          contrast.push(...(await scanScreen(page, theme, '아바타 메뉴')));
          await page.keyboard.press('Escape');
          // 없는 경로·권한 없음
          await page.goto(new URL('/no-such-page', base).href, { waitUntil: 'networkidle' });
          await page.screenshot({ path: path.join(SHOTS, `shell-not-found-${theme}.png`) });
          contrast.push(...(await scanScreen(page, theme, '없는 경로')));
          await page.goto(new URL('/admin/users', base).href, { waitUntil: 'networkidle' });
          await page.screenshot({ path: path.join(SHOTS, `shell-forbidden-${theme}.png`) });
          contrast.push(...(await scanScreen(page, theme, '권한 없음')));
          focusChecks.push(...(await checkFocusReturn(page, base, theme)));
        }

        if (width === 1280) {
          // 접힌 내비: 모든 항목의 보조 기술 이름, 마우스·키보드 포커스 때 이름 툴팁
          await page.goto(new URL(PAGE, base).href, { waitUntil: 'networkidle' });
          contrast.push(...(await scanScreen(page, theme, `접힌 내비(${PAGE}, 1280)`)));
          const names = await page.evaluate(() =>
            [...document.querySelectorAll('.p-nav a, .p-nav button')]
              .filter((el) => el.getClientRects().length)
              .map((el) => ({ name: el.getAttribute('aria-label') ?? '', visibleText: [...el.querySelectorAll('span')].some((s) => s.getClientRects().length) })),
          );
          const noName = names.filter((n) => !n.name);
          collapsed.push({ theme, check: '보이는 항목 수 / 이름(aria-label) 없는 항목', result: `${names.length} / ${noName.length}`, ok: names.length > 0 && noName.length === 0 });
          collapsed.push({ theme, check: '아이콘만(글자 숨김) 항목', result: String(names.filter((n) => !n.visibleText).length), ok: names.every((n) => !n.visibleText) });
          const tip = () => page.evaluate(() => {
            const t = document.querySelector('[data-testid="nav-tip"]');
            return t && !t.hidden && t.getClientRects().length ? t.textContent : null;
          });
          await page.locator('.p-nav a[aria-label="대시보드"]').hover();
          const hoverTip = await tip();
          collapsed.push({ theme, check: '마우스 올림 → 툴팁', result: String(hoverTip), ok: hoverTip === '대시보드' });
          await page.screenshot({ path: path.join(SHOTS, `shell-collapsed-tooltip-${theme}.png`) });
          contrast.push(...(await scanScreen(page, theme, '접힌 내비 툴팁(마우스)')));
          await page.mouse.move(900, 600);
          collapsed.push({ theme, check: '벗어남 → 툴팁 사라짐', result: String(await tip()), ok: (await tip()) === null });
          await page.locator('.p-nav a[aria-label="Lead"]').focus();
          const focusTip = await tip();
          collapsed.push({ theme, check: '키보드 포커스 → 툴팁', result: String(focusTip), ok: focusTip === 'Lead' });
          await page.keyboard.press('Escape');
          collapsed.push({ theme, check: 'Esc → 툴팁 사라짐(초점 유지)', result: String(await tip()), ok: (await tip()) === null && (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'Lead' });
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
    const expectWide = r.width >= 1281;
    const expectRow = r.width <= 720;
    const w = Number(r['내비 폭'].split('x')[0]);
    if (expectRow ? r['내비 방향'] !== 'row' : expectWide ? w !== 160 : w !== 56) failed = true;
    // `메뉴 접기`는 내비가 160일 때(≥1281)만 보인다
    if (r['메뉴 접기 보임'] !== String(expectWide)) failed = true;
  }
  for (const c of crumbs) {
    const ok =
      c['브레드크럼'] === '영업기회›OP-0412' &&
      c['본문 첫 요소'] === 'true' &&
      c['링크 = --c-text-link'] === 'true' &&
      c['현재 항목 = --p-text'] === 'true' &&
      c['이전·다음 비활성'] === '2/2' &&
      c['가로 스크롤'] === 'false' &&
      c['목록 경로에 없음'] === 'true';
    c['통과'] = String(ok);
    if (!ok) failed = true;
  }
  if (consoleMsgs.length) failed = true;
  const contrastFail = contrast.filter((c) => (c.ratio === null || c.ratio < c.need) && !c.exception);
  if (contrastFail.length || !contrast.length) failed = true;
  if (focusChecks.some((f) => !f.ok) || collapsed.some((c) => !c.ok)) failed = true;

  const cols = Object.keys(rows[0]);
  const L = [
    '# FE-03a 셸 확인 (자동 생성 — scripts/shell-check.mjs)',
    '',
    `- 생성: ${new Date().toISOString()} · 운영 빌드(dist) · 경로 ${PAGE} · 높이 900`,
    `- 콘솔 오류·경고: ${consoleMsgs.length}건${consoleMsgs.length ? '\n' + consoleMsgs.map((c) => `  - ${c}`).join('\n') : ''}`,
    '- 기대: ≥1281 내비 160(`메뉴 접기` 보임), 721–1280 내비 56(아이콘, `메뉴 접기` 숨김), ≤720 상단 가로 메뉴 — 모두 스킬 pallet.css 기본(FE-03a2에서 1281–1439 접힘 확장 제거). 가로 스크롤 없음. 활성 내비·아웃라인 버튼 글자 = --c-text-*',
    `- 판정: ${failed ? '실패 있음' : '모두 통과'}`,
    '',
    '## 폭 × 테마',
    '',
    `| ${cols.join(' | ')} |`,
    `|${cols.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${cols.map((c) => r[c]).join(' | ')} |`),
    '',
    `## 브레드크럼 자리 (${CRUMB_PAGE}, FE-03a2)`,
    '',
    '기대: 본문 첫 요소로 `영업기회 › OP-0412`(목록 링크 = --c-text-link, 현재 항목 = --p-text), 이전·다음 비활성 2개, 목록 경로(/opportunities)에는 없음.',
    '',
    `| ${Object.keys(crumbs[0]).join(' | ')} |`,
    `|${Object.keys(crumbs[0]).map(() => '---').join('|')}|`,
    ...crumbs.map((c) => `| ${Object.values(c).join(' | ')} |`),
    '',
    '## 키보드 (처음부터 Tab 6번 → Shift+Tab 4번 → Enter)',
    '',
    '| 테마 | 폭 | 포커스 순서(포커스 링) | Enter 후 활성 메뉴 | 통과 |',
    '|---|---|---|---|---|',
    ...keyboard.map((k) => `| ${k.theme} | ${k.width} | ${k.order} | ${k['Enter 후 활성']} | ${k.ok} |`),
    '',
    '## 접힌 내비 (1280): 이름·툴팁',
    '',
    '| 테마 | 확인 | 결과 | 통과 |',
    '|---|---|---|---|',
    ...collapsed.map((c) => `| ${c.theme} | ${c.check} | ${c.result} | ${c.ok} |`),
    '',
    '## 닫은 뒤 초점 복귀 (1440)',
    '',
    '| 테마 | 메뉴 | 닫는 방법 | 닫은 뒤 초점 | 기대 | 통과 |',
    '|---|---|---|---|---|---|',
    ...focusChecks.map((f) => `| ${f.theme} | ${f.menu} | ${f.how} | ${f.active} | ${f.expected} | ${f.ok} |`),
    '',
    `대비 전수 검사: [contrast.md](contrast.md) — 미달(예외 아님) ${contrastFail.length}건`,
    '',
  ];
  writeFileSync(path.join(OUT, 'summary.md'), L.join('\n'));

  // 대비 전수 검사 결과
  const below = contrast.filter((c) => c.ratio === null || c.ratio < c.need);
  const screens = [...new Set(contrast.map((c) => `${c.theme}\u0000${c.screen}`))].map((k) => k.split('\u0000'));
  const esc = (s) => String(s).replace(/\|/g, '\\|');
  const C = [
    '# 셸 글자 대비 전수 검사 (자동 생성 — scripts/shell-check.mjs)',
    '',
    `- 생성: ${new Date().toISOString()} · 운영 빌드(dist) · Chromium`,
    '- 방법: 화면에 그려진 모든 텍스트 노드(+ 빈 입력의 placeholder)의 **계산된 글자색**과 **실효 배경색**(조상 배경을 겹쳐 합성, 글자 불투명도·조상 opacity 반영)으로 WCAG 2 대비를 낸다. 토큰 조합 계산이 아니라 렌더링 값이라 `pallet.css` 고정 색도 잡힌다.',
    '- 기준: 4.5:1 (24px 이상 또는 18.66px 이상 굵게는 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤.',
    `- 결과: 검사 ${contrast.length}건 · 기준 미달 ${below.length}건 중 **예외 아님 ${contrastFail.length}건**`,
    '',
    '## 화면별 요약',
    '',
    '| 테마 | 화면 | 검사한 글자 | 최저 대비 | 기준 미달 | 그중 예외 아님 |',
    '|---|---|---|---|---|---|',
    ...screens.map(([t, s]) => {
      const rs = contrast.filter((c) => c.theme === t && c.screen === s);
      const b = rs.filter((c) => c.ratio === null || c.ratio < c.need);
      const min = Math.min(...rs.map((c) => c.ratio ?? 0));
      return `| ${t} | ${s} | ${rs.length} | ${min} | ${b.length} | ${b.filter((c) => !c.exception).length} |`;
    }),
    '',
    '## 기준 미달 목록 (예외 포함)',
    '',
    '| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 크기/굵기 | 대비 | 기준 | 판정 |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...below.map((c) => `| ${c.theme} | ${c.screen} | ${esc(c.text)} | \`${esc(c.where)}\` | ${c.fg} | ${c.bg} | ${c.size ?? ''} | ${c.ratio} | ${c.need} | ${c.exception ? '예외: ' + c.exception : '**미달**'} |`),
    '',
    '## 전체 측정값',
    '',
    '| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 대비 |',
    '|---|---|---|---|---|---|---|',
    ...contrast.map((c) => `| ${c.theme} | ${c.screen} | ${esc(c.text)} | \`${esc(c.where)}\` | ${c.fg} | ${c.bg} | ${c.ratio} |`),
    '',
  ];
  writeFileSync(path.join(OUT, 'contrast.md'), C.join('\n'));
  console.log(`셸 확인: ${failed ? '실패 있음' : '모두 통과'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 미달(예외 아님) ${contrastFail.length}건 · 결과 docs/shell-check/summary.md, contrast.md`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
