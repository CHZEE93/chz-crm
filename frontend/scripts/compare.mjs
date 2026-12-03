// FE-02 비교 하네스 — 확인 페이지(React + 레이어드 pallet.css + Tailwind)를 "스킬 조건"과 나란히 비교한다.
//
// 사용: npm run compare
//   FE-03a부터 확인 페이지는 개발 전용 경로 /dev/check 에 있다(운영 빌드에는 없음). 이 스크립트가 devtools 모드로
//   따로 빌드(.compare-tmp/dist-devtools — CSS·CSP는 운영 빌드와 같다)해서 그 경로를 연다.
//   선택: SKILL_EXAMPLE_DIR=<Web_Design_Pallet 폴더> — 스킬 예제 index.html도 라이트·다크로 찍는다
//         (받는 방법: frontend/docs/fe-02-build-check.md §1)
//
// 하는 일
//  1. devtools 모드로 빌드해 vite preview 로 띄우고 /dev/check 확인 페이지를 라이트·다크로 연다(콘솔 오류·CSP 위반 수집, 스크린샷).
//  2. 모달·토스트를 연 뒤 DOM 스냅숏을 떠서 같은 마크업을 아래 CSS 변형으로 다시 그린다.
//       skill       pallet.css 원본을 레이어 없이(= 스킬 예제 index.html 조건) + 감싸는 요소용 배치 유�λ리티 — 기준
//                   ([data-cmp] 요소에는 Tailwind 클래스가 없으므로 이 요소들의 스타일은 pallet.css·브라우저 기본값만으로 정해진다.
//                    배치 유틸리티를 넣는 이유: 부모가 flex/grid 이면 자식 display 가 blockify 되므로 같은 배치 조건에서 비교해야 한다)
//       skill-only  pallet.css 원본만(유틸리티 없음) — 스크린샷용
//       app         실제 빌드(라이브 페이지)
//       preflight   app + Tailwind Preflight(layer base)
//       unlayered   app 에서 pallet.css 를 레이어 밖으로
//       no-guard    app 에서 @source not inline("outline") 제거
//  3. [data-cmp] 요소의 계산 스타일(포커스 링 포함)을 기준과 비교하고, [data-tw] 요소로 유틸리티 동작을 확인한다.
//  4. 테마 전환(세그먼트 클릭) 시 data-theme·color-scheme·pallet 색·유틸리티 색이 함께 바뀌는지 확인한다.
//  5. pallet.css 고정 색 잔여분이 라이트·다크에서 실제로 어떤 값으로 그려지는지 잰다.
// 결과: docs/compare/results.json, docs/compare/summary.md, docs/screenshots/*.png
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { build, preview } from 'vite';
import { mockAuth } from './mock-auth.mjs';
import { PALLET_PATH } from './pallet-integrity.mjs';
import { FRONTEND_DIR, compileCss, readAppCss } from './tailwind-compile.mjs';

const OUT = path.join(FRONTEND_DIR, 'docs/compare');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const VIEWPORT = { width: 1440, height: 900 };
const THEMES = ['light', 'dark'];

const PROPS = [
  'display', 'box-sizing', 'height', 'min-height',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-bottom-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-bottom-right-radius',
  'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing',
  'color', 'background-color', 'background-image', 'box-shadow',
  'outline-style', 'outline-width', 'outline-color', 'outline-offset',
  'gap', 'cursor', 'text-align', 'text-decoration-line', 'vertical-align', 'appearance', 'opacity', 'list-style-type',
];

// ---------------------------------------------------------------- 브라우저 쪽 측정 함수
function measureInPage(props) {
  const out = {};
  for (const el of document.querySelectorAll('[data-cmp]')) {
    const key = el.getAttribute('data-cmp');
    const cs = getComputedStyle(el);
    const rec = {};
    for (const p of props) rec[p] = cs.getPropertyValue(p);
    for (const pseudo of ['::before', '::after']) {
      const ps = getComputedStyle(el, pseudo);
      if (ps.content && ps.content !== 'none' && ps.content !== 'normal') {
        rec[`${pseudo} content`] = ps.content;
        rec[`${pseudo} color`] = ps.color;
        rec[`${pseudo} background-color`] = ps.backgroundColor;
      }
    }
    out[key] = rec;
  }
  return out;
}

async function measureFocus(page) {
  await page.keyboard.press('Tab'); // 키보드 상호작용 직후로 만들어 :focus-visible 휴리스틱을 켠다
  return page.evaluate(() => {
    const out = {};
    const els = [...document.querySelectorAll('[data-cmp]')].filter(
      (el) => el.matches('button, input, select, textarea, a[href]') && !el.disabled,
    );
    for (const el of els) {
      el.focus();
      const cs = getComputedStyle(el);
      out[el.getAttribute('data-cmp')] = {
        'focus-visible': String(el.matches(':focus-visible')),
        'outline-style': cs.outlineStyle,
        'outline-width': cs.outlineWidth,
        'outline-color': cs.outlineColor,
        'outline-offset': cs.outlineOffset,
        'box-shadow': cs.boxShadow,
        'border-bottom-color': cs.borderBottomColor,
      };
      el.blur();
    }
    return out;
  });
}

function twChecks() {
  const q = (k) => document.querySelector(`[data-tw="${k}"]`);
  const cs = (el) => getComputedStyle(el);
  const rootVar = (name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.appendChild(probe);
    const v = getComputedStyle(probe).color;
    probe.remove();
    return v;
  };
  const card = q('card-grid');
  const box = q('box-padding');
  const flex = q('btn-flex-parent');
  const wfull = q('btn-wfull');
  const color = q('theme-color');
  const link = q('c-text-link');
  const checks = [];
  const add = (id, what, actual, expected) => checks.push({ id, what, actual, expected, ok: actual === expected });
  add('card-grid', '.p-card + grid: display', cs(card).display, 'grid');
  add('card-grid', '.p-card + grid-cols-3: 열 수', String(cs(card).gridTemplateColumns.split(' ').length), '3');
  add('card-grid', '.p-card + gap-3', cs(card).rowGap, '12px');
  add('card-grid', '.p-card + p-3 (pallet은 padding 없음)', cs(card).paddingTop, '12px');
  add('card-grid', '.p-card 테두리 유지(1px)', cs(card).borderTopWidth, '1px');
  add('box-padding', '.p-box(10px 12px) + p-4 → 유틸리티 승', `${cs(box).paddingTop} ${cs(box).paddingLeft}`, '16px 16px');
  add('btn-flex-parent', '부모 flex + gap-2', `${cs(flex).display} ${cs(flex).columnGap}`, 'flex 8px');
  {
    const last = flex.lastElementChild.getBoundingClientRect().right;
    add('btn-flex-parent', '부모 justify-end: 마지막 .p-btn 오른쪽 끝 = 부모 오른쪽 끝', String(Math.round(last)), String(Math.round(flex.getBoundingClientRect().right)));
  }
  add('btn-flex-parent', '자식 .p-btn 높이 유지', cs(flex.querySelector('.p-btn')).height, '32px');
  add('btn-wfull', '.p-btn + w-full: 폭 = 부모 폭', String(Math.round(wfull.getBoundingClientRect().width)), String(Math.round(wfull.parentElement.clientWidth - parseFloat(cs(wfull.parentElement).paddingLeft) - parseFloat(cs(wfull.parentElement).paddingRight))));
  add('btn-wfull', '.p-btn + justify-center', cs(wfull).justifyContent, 'center');
  add('btn-wfull', '.p-btn 높이 유지', cs(wfull).height, '32px');
  add('theme-color', 'bg-surface-box = var(--p-surface-box)', cs(color).backgroundColor, (() => {
    const p = document.createElement('span');
    p.style.backgroundColor = 'var(--p-surface-box)';
    document.body.appendChild(p);
    const v = getComputedStyle(p).backgroundColor;
    p.remove();
    return v;
  })());
  add('theme-color', 'text-text-2 = var(--p-text-2)', cs(color).color, rootVar('--p-text-2'));
  add('theme-color', 'border-line = var(--p-line)', cs(color).borderTopColor, rootVar('--p-line'));
  add('theme-color', 'rounded-card = 8px', cs(color).borderTopLeftRadius, '8px');
  add('c-text-link', 'text-c-text-link = var(--c-text-link)', cs(link).color, rootVar('--c-text-link'));
  return checks;
}

// ---------------------------------------------------------------- 스킬 예제 index.html ↔ 앱 대응 요소
const P_CTL = ['height', 'padding-left', 'padding-right', 'border-top-width', 'border-top-style', 'border-top-color', 'border-top-left-radius', 'font-family', 'font-size', 'font-weight', 'line-height', 'color', 'background-color', 'box-shadow'];
// [라벨, 예제 셀렉터, 앱 셀렉터, 속성] — 예제 첫 화면(차트)·신규환자 모달에서
const EQUIV = [
  ['p-btn 기본 (#theme-toggle)', '#theme-toggle', '[data-cmp="btn"]', P_CTL],
  ['p-btn outline (#newPt)', '#newPt', '[data-cmp="btn-outline"]', P_CTL],
  ['p-input fill (상단 검색)', '.p-top .p-input.fill', '[data-cmp="input-fill"]', P_CTL],
  ['p-avatar', '.p-top .p-avatar', '[data-cmp="avatar"]', ['width', 'height', 'font-size', 'font-weight', 'color', 'background-color', 'border-top-left-radius']],
  ['p-modal', '.p-modal', '[data-cmp="modal"]', ['width', 'border-top-left-radius', 'box-shadow', 'background-color']],
  ['p-modal-h h2', '.p-modal-h h2', '[data-cmp="modal-title"]', ['font-size', 'font-weight', 'line-height', 'margin-top', 'margin-bottom', 'color']],
  ['p-btn ghost icon (모달 닫기)', '.p-modal .p-btn.ghost.icon', '[data-cmp="modal-close"]', [...P_CTL, 'width']],
  ['p-field label (모달)', '.p-modal .p-field > label', '.p-modal .p-field > label', ['font-size', 'font-weight', 'color']],
  ['p-input (모달)', '.p-modal .p-input', '[data-cmp="modal-input"]', P_CTL],
  ['p-select (모달)', '.p-modal .p-select', '.p-modal .p-select', P_CTL],
  ['p-seg (모달)', '.p-modal .p-seg', '.p-modal .p-seg', ['height', 'padding-top', 'border-top-left-radius', 'background-color']],
  ['p-seg button 눌림 (모달)', '.p-modal .p-seg button[aria-pressed="true"]', '.p-modal .p-seg button[aria-pressed="true"]', P_CTL],
  ['p-seg button 안 눌림 (모달)', '.p-modal .p-seg button[aria-pressed="false"]', '.p-modal .p-seg button[aria-pressed="false"]', P_CTL],
  ['p-btn strong 비활성 (모달)', '.p-modal .p-btn.strong:disabled', '[data-cmp="btn-strong-disabled"]', P_CTL],
];
// 예약 화면(표·토스트)
const EQUIV_RES = [
  ['p-table th', '.p-table th', '[data-cmp="th"]', ['height', 'padding-left', 'font-size', 'font-weight', 'color', 'border-bottom-width', 'border-bottom-color']],
  ['p-table td', '.p-table td', '[data-cmp="td"]', ['height', 'padding-left', 'font-size', 'font-weight', 'color']],
  ['p-toast', '.p-toast:not([hidden])', '[data-cmp="toast"]', ['height', 'padding-left', 'border-top-left-radius', 'font-size', 'color', 'background-color', 'box-shadow']],
];

function pickEquivalents(list) {
  const out = {};
  for (const [label, sel, props] of list) {
    const el = document.querySelector(sel);
    if (!el) continue;
    const cs = getComputedStyle(el);
    out[label] = Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
  }
  return out;
}

// ---------------------------------------------------------------- 고정 색 잔여분 실측
const FIXED_PROBES = [
  { id: 'avatar', line: 84, sel: '[data-cmp="avatar"]', props: ['background-color', 'color'] },
  { id: 'avatar-blue', line: 85, sel: '[data-cmp="avatar-blue"]', props: ['background-color', 'color'] },
  { id: 'avatar-pink', line: 86, sel: '[data-cmp="avatar-pink"]', props: ['background-color', 'color'] },
  { id: 'btn-primary', line: 94, sel: '[data-cmp="btn-primary"]', props: ['color', 'background-color'] },
  { id: 'btn-strong', line: 96, sel: '[data-cmp="btn-strong"]', props: ['color', 'background-color'] },
  { id: 'input-focus', line: 108, sel: '[data-cmp="input"]', state: 'focus', props: ['box-shadow', 'border-top-color'] },
  { id: 'select-focus', line: 108, sel: '[data-cmp="select"]', state: 'focus', props: ['box-shadow'] },
  { id: 'input-under', line: 110, sel: '[data-cmp="input-under"]', props: ['background-image'] },
  { id: 'seg-pressed', line: 117, sel: '[data-cmp="seg-카드"]', props: ['box-shadow', 'background-color'] },
  { id: 'chip-done', line: 139, sel: '[data-cmp="chip-done"]', props: ['background-color', 'color'] },
  { id: 'chip-check', line: 141, sel: '[data-cmp="chip-check"]', props: ['background-color', 'color'] },
  { id: 'st-doing', line: 148, sel: '[data-cmp="st-doing"]', props: ['border-top-color'] },
  { id: 'group-h', line: 164, sel: '[data-cmp="group-h"]', props: ['background-color'] },
  { id: 'row2-hover', line: 168, sel: '[data-cmp="row2"]', state: 'hover', props: ['background-color'] },
  { id: 'row2-flash', line: 176, sel: '[data-cmp="row2"]', state: 'flash', props: [] },
  { id: 'order-hover', line: 196, sel: '[data-cmp="order"]', state: 'hover', props: ['background-color'] },
  { id: 'dl-sub', line: 208, sel: '[data-cmp="dl-sub"]', props: ['background-color'] },
  { id: 'tr-hover', line: 216, sel: '[data-cmp="tr"]', state: 'hover', props: ['background-color'] },
  { id: 'toast', line: 250, sel: '[data-cmp="toast"]', props: ['color', 'background-color'] },
  { id: 'toast-btn', line: 253, sel: '[data-cmp="toast-btn"]', props: ['color'] },
  { id: 'slot', line: 260, sel: '[data-cmp="slot"]', props: ['border-top-color', 'background-color'] },
  { id: 'slot-full', line: 265, sel: '[data-cmp="slot-full"]', props: ['background-image'] },
  { id: 'slot-red', line: 266, sel: '[data-cmp="slot-red"]', props: ['border-top-color', 'background-color'] },
];

async function measureFixed(page) {
  const out = {};
  for (const probe of FIXED_PROBES) {
    const loc = page.locator(probe.sel).first();
    if (probe.state === 'hover') await loc.hover();
    if (probe.state === 'focus') await loc.focus();
    if (probe.state === 'flash') {
      out[probe.id] = await loc.evaluate((el) => {
        el.classList.add('flash');
        const anim = el.getAnimations().find((a) => a.animationName === 'p-flash');
        const kf = anim ? anim.effect.getKeyframes().map((k) => k.background || k.backgroundColor).filter(Boolean) : [];
        // 50% 지점 실제 색
        if (anim) {
          anim.pause();
          anim.currentTime = 600;
        }
        const mid = getComputedStyle(el).backgroundColor;
        el.classList.remove('flash');
        return { keyframes: kf.join(' | '), 'background-color@50%': mid };
      });
      continue;
    }
    out[probe.id] = await loc.evaluate((el, props) => {
      const cs = getComputedStyle(el);
      return Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
    }, probe.props);
    if (probe.state) await page.mouse.move(0, 0);
    if (probe.state === 'focus') await loc.blur();
  }
  // 대비 계산용 배경: 표면
  out._surface = await page.evaluate(() => {
    const p = document.createElement('span');
    p.style.backgroundColor = 'var(--p-surface)';
    document.body.appendChild(p);
    const v = getComputedStyle(p).backgroundColor;
    p.remove();
    return v;
  });
  return out;
}

// ---------------------------------------------------------------- 대비
function parseRgb(s) {
  const m = /rgba?\(([^)]+)\)/.exec(s);
  if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return { r, g, b, a };
}
function hexToRgb(h) {
  const x = h.replace('#', '');
  const n = x.length === 3 ? x.split('').map((c) => c + c).join('') : x;
  return { r: parseInt(n.slice(0, 2), 16), g: parseInt(n.slice(2, 4), 16), b: parseInt(n.slice(4, 6), 16), a: 1 };
}
function lum({ r, g, b }) {
  const f = (c) => {
    c /= 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrast(a, b) {
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}

// ---------------------------------------------------------------- 정적 서버(스킬 예제용)
function staticServer(dir) {
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png' };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let file = path.join(dir, decodeURIComponent(url.pathname));
    if (!file.startsWith(dir)) return res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!existsSync(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// ---------------------------------------------------------------- 비교
function diff(base, other) {
  const rows = [];
  for (const [key, rec] of Object.entries(base)) {
    const o = other[key];
    if (!o) {
      rows.push({ el: key, prop: '(요소 없음)', skill: '', variant: '' });
      continue;
    }
    for (const [prop, v] of Object.entries(rec)) {
      if (prop === 'height' && /^(table|tr|modal|modal-b|field|group|banner-err)$/.test(key)) continue; // 폭에 따라 줄바꿈되는 컨테이너
      if (o[prop] !== v) rows.push({ el: key, prop, skill: v, variant: o[prop] ?? '(없음)' });
    }
  }
  return rows;
}

function htmlDoc(theme, css, body) {
  return `<!doctype html><html lang="ko" data-theme="${theme}" style="color-scheme:${theme}"><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`;
}

async function main() {
  // 확인 페이지가 든 빌드(devtools 모드). 운영 빌드(dist)와 CSS·CSP meta가 같고 /dev/check 경로만 더 있다.
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-devtools');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  if (!existsSync(path.join(outDir, 'index.html'))) {
    console.error('devtools 빌드에 실패했습니다.');
    process.exit(1);
  }
  const palletRaw = readFileSync(PALLET_PATH, 'utf8');
  const appCss = await readAppCss();
  const variantCss = {
    preflight: appCss.replace(
      '@import "tailwindcss/theme.css" layer(theme);',
      '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/preflight.css" layer(base);',
    ),
    unlayered: appCss.replace('pallet.css" layer(pallet);', 'pallet.css";'),
    'no-guard': appCss.replace('@source not inline("outline");', ''),
  };
  for (const [k, v] of Object.entries(variantCss)) if (v === appCss) throw new Error(`변형 ${k} 치환 실패`);

  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4791, strictPort: false, open: false }, logLevel: 'silent' });
  const base = new URL('dev/check', server.resolvedUrls.local[0]).href; // 개발 전용 경로(FE-03a에서 옮김)
  const browser = await chromium.launch();
  const appEquiv = {};
  const results = { generatedAt: new Date().toISOString(), browser: browser.version(), viewport: VIEWPORT, themes: {}, console: [], themeSwitch: [], skillExample: null };

  try {
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: VIEWPORT, colorScheme: theme });
      await mockAuth(ctx); // FE-04: 앱은 시작할 때 /auth/me를 부른다(백엔드 없음)
      const page = await ctx.newPage();
      page.on('console', (m) => {
        if (m.type() === 'error' || m.type() === 'warning') results.console.push({ theme, type: m.type(), text: m.text() });
      });
      page.on('pageerror', (e) => results.console.push({ theme, type: 'pageerror', text: String(e) }));
      await page.goto(base, { waitUntil: 'networkidle' }); // OS 설정(에뮬레이션)으로 테마 결정
      await page.screenshot({ path: path.join(SHOTS, `app-${theme}.png`), fullPage: true });

      const live = {};
      await page.getByTestId('open-toast').click();
      live.fixed = await measureFixed(page);
      await page.getByTestId('open-modal').click();
      await page.screenshot({ path: path.join(SHOTS, `app-${theme}-modal-toast.png`) });
      live.focus = await measureFocus(page);
      live.styles = await page.evaluate(measureInPage, PROPS);
      appEquiv[theme] = await page.evaluate(
        pickEquivalents,
        [...EQUIV, ...EQUIV_RES].map(([label, , appSel, props]) => [label, appSel, props]),
      );
      live.tw = await page.evaluate(twChecks);
      const snapshot = await page.evaluate(() => document.body.innerHTML.replace(/<script[\s\S]*?<\/script>/g, ''));
      const candidates = await page.evaluate(() => [...new Set([...document.querySelectorAll('[class]')].flatMap((e) => [...e.classList]))]);
      await ctx.close();

      const variants = { app: live };
      const renderVariant = async (name, css) => {
        const vctx = await browser.newContext({ viewport: VIEWPORT });
        await mockAuth(vctx); // FE-04: 앱은 시작할 때 /auth/me를 부른다(백엔드 없음)
        const vp = await vctx.newPage();
        await vp.setContent(htmlDoc(theme, css, snapshot), { waitUntil: 'load' });
        const r = { styles: await vp.evaluate(measureInPage, PROPS) };
        try {
          r.tw = await vp.evaluate(twChecks);
        } catch (e) {
          r.tw = [{ id: 'error', what: String(e), ok: false }];
        }
        // 포커스는 모달·토스트가 열린 스냅숏에서 재므로 오버레이가 덮는다 — 포커스 측정은 focus()로 하므로 영향 없음
        r.focus = await measureFocus(vp);
        if (name === 'skill-only') await vp.screenshot({ path: path.join(SHOTS, `skill-condition-${theme}.png`), fullPage: true });
        await vctx.close();
        return r;
      };
      // 기준: pallet.css 원본(레이어 없음) + 같은 배치 유틸리티. 유틸리티는 감싸는 요소에만 붙어 있다.
      const layoutOnly = await compileCss(
        appCss
          .replace('@import "./vendor/web-design-pallet/pallet.css" layer(pallet);', '')
          .replace('@import "./crm-ext.css" layer(components);', '')
          .replace('@import "./crm-base.css" layer(base);', ''), // 기준은 스킬 조건 그대로 — CRM 기본값 정리(FE-03a)도 빼고 비교한다
        candidates,
      );
      variants.skill = await renderVariant('skill', [palletRaw, layoutOnly].join(String.fromCharCode(10)));
      await renderVariant('skill-only', palletRaw);
      for (const [name, css] of Object.entries(variantCss)) {
        variants[name] = await renderVariant(name, await compileCss(css, candidates));
      }

      const t = { variants: {} };
      for (const [name, v] of Object.entries(variants)) {
        if (name === 'skill') continue;
        t.variants[name] = {
          styleDiffs: diff(variants.skill.styles, v.styles),
          focusDiffs: diff(variants.skill.focus, v.focus),
          tw: v.tw,
        };
      }
      t.fixed = live.fixed;
      results.themes[theme] = t;
    }

    // ---------------- 테마 전환 (세그먼트 클릭)
    {
      const ctx = await browser.newContext({ viewport: VIEWPORT, colorScheme: 'light' });
      await mockAuth(ctx); // FE-04: 앱은 시작할 때 /auth/me를 부른다(백엔드 없음)
      const page = await ctx.newPage();
      await page.goto(base, { waitUntil: 'networkidle' });
      const snap = () =>
        page.evaluate(() => {
          const h = document.documentElement;
          const q = (s) => getComputedStyle(document.querySelector(s));
          return {
            'data-theme': h.dataset.theme,
            'style.colorScheme': h.style.colorScheme,
            'computed color-scheme': getComputedStyle(h).colorScheme,
            'body background (pallet 전역)': getComputedStyle(document.body).backgroundColor,
            '.p-btn.primary background (pallet 레이어)': q('[data-cmp="btn-primary"]').backgroundColor,
            '.p-btn.primary color (pallet 레이어)': q('[data-cmp="btn-primary"]').color,
            'bg-surface-box (utilities 레이어)': q('[data-tw="theme-color"]').backgroundColor,
            'text-text-2 (utilities 레이어)': q('[data-tw="theme-color"]').color,
            'text-c-text-link (utilities → --c-*)': q('[data-tw="c-text-link"]').color,
          };
        });
      const click = (label) => page.getByTestId('theme-switch').getByRole('button', { name: label, exact: true }).click();
      const steps = [];
      steps.push({ step: '초기 (OS 라이트)', ...(await snap()) });
      await click('다크');
      steps.push({ step: '다크 클릭', ...(await snap()) });
      await click('라이트');
      steps.push({ step: '라이트 클릭', ...(await snap()) });
      await page.emulateMedia({ colorScheme: 'dark' });
      await click('시스템 설정 따름');
      steps.push({ step: 'OS 다크 + 시스템 설정 따름', ...(await snap()) });
      results.themeSwitch = steps;

      // 첫 그리기 전 적용: ?theme 없이 OS 다크로 열면 첫 프레임부터 dark
      const ctx2 = await browser.newContext({ viewport: VIEWPORT, colorScheme: 'dark' });
      await mockAuth(ctx2); // FE-04: 앱은 시작할 때 /auth/me를 부른다(백엔드 없음)
      const p2 = await ctx2.newPage();
      await p2.addInitScript(() => {
        // DOMContentLoaded 이전(CSS 적용 시점)의 상태를 기록
        document.addEventListener('readystatechange', () => {
          if (document.readyState === 'interactive') window.__themeAtInteractive = document.documentElement.dataset.theme;
        });
      });
      await p2.goto(base, { waitUntil: 'networkidle' });
      results.firstPaint = {
        'OS 다크, 저장값·쿼리 없음 → readyState=interactive 시점 data-theme': await p2.evaluate(() => window.__themeAtInteractive),
      };
      await ctx2.close();
      await ctx.close();
    }

    // ---------------- 스킬 예제 index.html (선택)
    const skillDir = process.env.SKILL_EXAMPLE_DIR;
    if (skillDir && existsSync(path.join(skillDir, 'index.html'))) {
      const srv = await staticServer(path.resolve(skillDir));
      const url = `http://127.0.0.1:${srv.address().port}/index.html`;
      results.skillExample = { dir: '(SKILL_EXAMPLE_DIR)', console: [] };
      for (const theme of THEMES) {
        const ctx = await browser.newContext({ viewport: VIEWPORT });
        await mockAuth(ctx); // FE-04: 앱은 시작할 때 /auth/me를 부른다(백엔드 없음)
        const page = await ctx.newPage();
        page.on('console', (m) => m.type() === 'error' && results.skillExample.console.push({ theme, text: m.text() }));
        await page.goto(`${url}?theme=${theme}`, { waitUntil: 'networkidle' });
        await page.screenshot({ path: path.join(SHOTS, `skill-example-${theme}.png`) });
        await page.click('#newPt');
        await page.waitForTimeout(100);
        await page.screenshot({ path: path.join(SHOTS, `skill-example-${theme}-modal.png`) });
        // 예제의 같은 컴포넌트 계산 스타일을 확인 페이지(앱)와 대조
        // 예제 openModal()은 첫 입력에 포커스를 준다 — 앱 쪽과 상태를 맞추려고 포커스를 뺀다(포커스 링은 별도 비교)
        await page.evaluate(() => document.activeElement?.blur());
        const ex = await page.evaluate(pickEquivalents, EQUIV.map(([label, exSel, , props]) => [label, exSel, props]));
        // 예약 화면으로 가서 표·토스트도 잰다
        await page.keyboard.press('Escape');
        await page.click('a[data-view="res"]');
        await page.waitForTimeout(150);
        const toastBtn = page.locator('[data-toast]').first();
        if (await toastBtn.count()) await toastBtn.click();
        Object.assign(ex, await page.evaluate(pickEquivalents, EQUIV_RES.map(([label, exSel, , props]) => [label, exSel, props])));
        await page.screenshot({ path: path.join(SHOTS, `skill-example-${theme}-res-toast.png`) });
        const app = appEquiv[theme];
        const rows = [];
        for (const [label, , , props] of [...EQUIV, ...EQUIV_RES]) {
          for (const prop of props) {
            const e = ex[label]?.[prop] ?? '(없음)';
            const a = app[label]?.[prop] ?? '(없음)';
            rows.push({ label, prop, example: e, app: a, same: e === a });
          }
        }
        results.skillExample[theme] = rows;
        await ctx.close();
      }
      srv.close();
    }
  } finally {
    await browser.close();
    await new Promise((r) => server.httpServer.close(r));
  }

  // 대비(라이브 측정값 기준)
  for (const theme of THEMES) {
    const f = results.themes[theme].fixed;
    const surface = parseRgb(f._surface);
    const toastBg = parseRgb(f.toast['background-color']);
    f._contrast = {
      'toast 글자(#fff) / toast 배경': contrast(parseRgb(f.toast.color), toastBg),
      'toast 버튼(#9CC4FF) / toast 배경': contrast(parseRgb(f['toast-btn'].color), toastBg),
      '돋보기 SVG 선(#A0A7B4) / 표면': contrast(hexToRgb('#A0A7B4'), surface),
      'chip.done 글자 / 배경': contrast(parseRgb(f['chip-done'].color), parseRgb(f['chip-done']['background-color'])),
      'chip.check 글자 / 배경': contrast(parseRgb(f['chip-check'].color), parseRgb(f['chip-check']['background-color'])),
      'avatar 글자 / 배경': contrast(parseRgb(f.avatar.color), parseRgb(f.avatar['background-color'])),
    };
  }

  writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  writeFileSync(path.join(OUT, 'summary.md'), summarize(results));
  const fails = Object.values(results.themes).flatMap((t) => t.variants.app.tw.filter((c) => !c.ok));
  const appDiffs = Object.values(results.themes).reduce((n, t) => n + t.variants.app.styleDiffs.length + t.variants.app.focusDiffs.length, 0);
  console.log(`app: 스킬 조건 대비 계산 스타일 차이 ${appDiffs}건, Tailwind 확인 실패 ${fails.length}건, 콘솔 오류·경고 ${results.console.length}건`);
  console.log(`결과: ${path.relative(FRONTEND_DIR, OUT)}/summary.md`);
  process.exit(appDiffs === 0 && fails.length === 0 && results.console.length === 0 ? 0 : 1);
}

function summarize(r) {
  const L = [];
  L.push('# FE-02 비교 결과 (자동 생성 — scripts/compare.mjs)', '');
  L.push(`- 생성: ${r.generatedAt} · Chromium ${r.browser} · 뷰포트 ${r.viewport.width}×${r.viewport.height}`);
  L.push('- 기준(skill): 같은 DOM 스냅숏 + pallet.css 원본을 레이어 없이(= 스킬 예제 index.html 조건) + 감싸는 요소의 배치 유틸리티. [data-cmp] 요소에는 Tailwind 클래스가 없다');
  L.push(`- 콘솔 오류·경고(확인 페이지, 라이트·다크): ${r.console.length}건${r.console.length ? '' : ' — 없음'}`);
  for (const c of r.console) L.push(`  - [${c.theme}] ${c.type}: ${c.text}`);
  L.push('');
  for (const theme of Object.keys(r.themes)) {
    L.push(`## ${theme}`, '');
    L.push('| 변형 | 계산 스타일 차이 | 포커스 차이 | Tailwind 확인 통과 |', '|---|---|---|---|');
    for (const [name, v] of Object.entries(r.themes[theme].variants)) {
      const ok = v.tw.filter((c) => c.ok).length;
      L.push(`| ${name} | ${v.styleDiffs.length} | ${v.focusDiffs.length} | ${ok}/${v.tw.length} |`);
    }
    L.push('');
    for (const [name, v] of Object.entries(r.themes[theme].variants)) {
      if (v.styleDiffs.length + v.focusDiffs.length) {
        L.push(`### ${theme} · ${name} — 스킬 조건과 다른 곳`, '', '| 요소(data-cmp) | 속성 | skill | ' + name + ' |', '|---|---|---|---|');
        for (const d of v.styleDiffs) L.push(`| ${d.el} | ${d.prop} | \`${d.skill}\` | \`${d.variant}\` |`);
        for (const d of v.focusDiffs) L.push(`| ${d.el} (focus) | ${d.prop} | \`${d.skill}\` | \`${d.variant}\` |`);
        L.push('');
      }
      const bad = v.tw.filter((c) => !c.ok);
      if (bad.length) {
        L.push(`### ${theme} · ${name} — Tailwind 확인 실패`, '', '| 확인 | 실제 | 기대 |', '|---|---|---|');
        for (const c of bad) L.push(`| ${c.what} | \`${c.actual}\` | \`${c.expected}\` |`);
        L.push('');
      }
    }
    L.push(`### ${theme} · app — Tailwind 확인 항목`, '', '| 확인 | 실제 | 기대 | 결과 |', '|---|---|---|---|');
    for (const c of r.themes[theme].variants.app.tw) L.push(`| ${c.what} | \`${c.actual}\` | \`${c.expected}\` | ${c.ok ? '통과' : '**실패**'} |`);
    L.push('');
  }
  L.push('## 테마 전환 (세그먼트 클릭, 라이브 페이지)', '');
  const keys = Object.keys(r.themeSwitch[0]);
  L.push(`| ${keys.join(' | ')} |`, `|${keys.map(() => '---').join('|')}|`);
  for (const s of r.themeSwitch) L.push(`| ${keys.map((k) => `\`${s[k]}\``).join(' | ')} |`);
  L.push('');
  if (r.firstPaint) for (const [k, v] of Object.entries(r.firstPaint)) L.push(`- ${k}: \`${v}\``);
  L.push('', '## 고정 색 잔여분 실측 (라이브 페이지)', '');
  L.push('| probe | 속성 | light | dark |', '|---|---|---|---|');
  const lf = r.themes.light.fixed;
  const df = r.themes.dark.fixed;
  for (const id of Object.keys(lf)) {
    if (id.startsWith('_')) continue;
    for (const prop of Object.keys(lf[id])) L.push(`| ${id} | ${prop} | \`${String(lf[id][prop]).slice(0, 120)}\` | \`${String(df[id][prop]).slice(0, 120)}\` |`);
  }
  L.push('', '| 대비 | light | dark |', '|---|---|---|');
  for (const k of Object.keys(lf._contrast)) L.push(`| ${k} | ${lf._contrast[k]} | ${df._contrast[k]} |`);
  if (r.skillExample) {
    L.push('', '## 스킬 예제 index.html 실측 (SKILL_EXAMPLE_DIR)', '');
    L.push(`- 콘솔 오류: ${r.skillExample.console.length}건`);
    L.push('- 예제(index.html + preview.js, pallet.css 레이어 없음)의 실제 요소와 확인 페이지(앱)의 대응 요소를 같은 속성으로 잰 결과.');
    for (const theme of ['light', 'dark']) {
      const rows = r.skillExample[theme];
      const differ = rows.filter((x) => !x.same);
      L.push('', `### ${theme} — ${rows.length}개 값 중 같음 ${rows.length - differ.length}, 다름 ${differ.length}`, '');
      L.push('| 요소 | 속성 | 스킬 예제 | 앱 | 같음 |', '|---|---|---|---|---|');
      for (const x of rows) L.push(`| ${x.label} | ${x.prop} | \`${x.example}\` | \`${x.app}\` | ${x.same ? '✓' : '**다름**'} |`);
    }
  }
  return L.join('\n') + '\n';
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
