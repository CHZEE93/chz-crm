// 토큰 조합 × 두 테마 대비 계산 (FE-05, design-system-mapping §11.3 ①) — 브라우저 없이 CSS 파일만 읽는다. CI 프론트 단계에서 실행한다.
//
// 입력
//   src/styles/vendor/web-design-pallet/pallet.css  --p-* 토큰(라이트 :root, 다크 :root[data-theme="dark"])
//   src/styles/crm-ext.css                          --c-* 토큰(var(--p-*) 참조 또는 색 값)
//   scripts/contrast-pairs.json                     허용 조합표: 글자색(또는 그래픽) × 배경 × 필요 대비
//   scripts/contrast-exceptions.json                예외 목록: 근거(오너 결정/PM 결정/Frontend 결정)와 측정 하한
// 실패 조건 (종료 코드 1)
//   - 조합이 필요 대비에 못 미치는데 그 테마의 예외가 없다
//   - 예외가 붙은 조합이 실제로는 통과한다(낡은 예외) 또는 예외의 측정 하한(min)보다 더 나빠졌다
//   - 조합표가 참조하는 토큰이 없다 / 예외 목록에 쓰이지 않는 항목이 있다
// 사용: node scripts/contrast-tokens.mjs [--json]   (npm run check:contrast)
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FRONTEND_DIR = path.resolve(HERE, '..');
const PALLET = path.join(FRONTEND_DIR, 'src/styles/vendor/web-design-pallet/pallet.css');
const EXT = path.join(FRONTEND_DIR, 'src/styles/crm-ext.css');

/** 최상위 규칙을 걸어 `:root`·`:root[data-theme="dark"]` 선언만 모은다. */
export function parseRootVars(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = { light: {}, dark: {} };
  const re = /(?<=^|\})\s*(:root(?:\[data-theme="dark"\])?)\s*\{([^{}]*)\}/g;
  for (const m of text.matchAll(re)) {
    const target = m[1] === ':root' ? out.light : out.dark;
    for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);?/g)) target[d[1]] = d[2].trim();
  }
  return out;
}

export function loadTokens(palletCss = readFileSync(PALLET, 'utf8'), extCss = readFileSync(EXT, 'utf8')) {
  const p = parseRootVars(palletCss);
  const c = parseRootVars(extCss);
  const light = { ...p.light, ...c.light };
  const dark = { ...light, ...p.dark, ...c.dark }; // 다크 = 라이트 위에 다크 묶음(--p-* 다음 --c-*)
  return { light, dark };
}

function parseColor(v) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = [...h].map((x) => x + x).join('');
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(v);
  if (rgb) {
    const p = rgb[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  throw new Error(`색을 읽지 못했습니다: ${v}`);
}

export function resolveToken(tokens, name, seen = []) {
  const raw = tokens[name];
  if (raw === undefined) throw new Error(`토큰 없음: ${name}`);
  const ref = /^var\((--[\w-]+)\)$/.exec(raw);
  if (ref) {
    if (seen.includes(ref[1])) throw new Error(`순환 참조: ${[...seen, ref[1]].join(' → ')}`);
    return resolveToken(tokens, ref[1], [...seen, name]);
  }
  return parseColor(raw);
}

const lum = ({ r, g, b }) => {
  const f = (v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
export function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export const hexOf = ({ r, g, b }) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase();

const THEMES = ['light', 'dark'];

/**
 * @param {{ pairs: any[] }} pairsFile
 * @param {{ exceptions: Record<string, any> }} excFile
 * @returns {{ rows: any[], violations: string[] }}
 */
export function evaluate(tokens, pairsFile, excFile) {
  const rows = [];
  const violations = [];
  const usedExc = new Set();
  const ids = new Set();
  for (const pair of pairsFile.pairs) {
    if (ids.has(pair.id)) violations.push(`조합 id 중복: ${pair.id}`);
    ids.add(pair.id);
    for (const theme of THEMES) {
      let fg, bg;
      try {
        fg = resolveToken(tokens[theme], pair.fg);
        bg = resolveToken(tokens[theme], pair.bg);
      } catch (e) {
        violations.push(`[${pair.id}/${theme}] ${e.message}`);
        continue;
      }
      if (fg.a < 1 || bg.a < 1) {
        violations.push(`[${pair.id}/${theme}] 투명도가 있는 색은 조합표에 쓸 수 없습니다(${pair.fg} × ${pair.bg})`);
        continue;
      }
      const r = ratio(fg, bg);
      const need = pair.need;
      const pass = r >= need;
      const excKey = pair.exception;
      const exc = excKey ? excFile.exceptions[excKey] : undefined;
      if (excKey && !exc) violations.push(`[${pair.id}] 예외 목록에 없는 키: ${excKey}`);
      const covered = !!exc && exc.themes.includes(theme);
      if (exc) usedExc.add(excKey);
      let status = pass ? 'pass' : covered ? 'exception' : 'FAIL';
      if (!pass && !covered) violations.push(`[${pair.id}/${theme}] ${pair.fg} × ${pair.bg} = ${r.toFixed(2)} < ${need} — 예외 목록에 없다(예외: ${excKey ?? '없음'})`);
      if (pass && covered) {
        status = 'stale-exception';
        violations.push(`[${pair.id}/${theme}] ${r.toFixed(2)} ≥ ${need}로 통과하는데 예외(${excKey})가 이 테마에 걸려 있다 — 예외 목록을 줄인다`);
      }
      if (!pass && covered) {
        const floor = exc.min?.[`${pair.id}/${theme}`];
        if (floor === undefined) violations.push(`[${pair.id}/${theme}] 예외 ${excKey}에 측정 하한 min["${pair.id}/${theme}"]이 없다(측정값 ${r.toFixed(2)})`);
        else if (r < floor - 0.005) violations.push(`[${pair.id}/${theme}] ${r.toFixed(2)} < 예외에 적은 측정값 ${floor} — 예외 안에서도 더 나빠졌다`);
      }
      rows.push({ id: pair.id, theme, fg: pair.fg, bg: pair.bg, fgHex: hexOf(fg), bgHex: hexOf(bg), ratio: r, need, status, exception: excKey ?? '' });
    }
  }
  for (const k of Object.keys(excFile.exceptions)) if (!usedExc.has(k)) violations.push(`예외 목록에 있으나 조합표에서 쓰이지 않는 항목: ${k}`);
  return { rows, violations };
}

export function loadFiles() {
  const pairs = JSON.parse(readFileSync(path.join(HERE, 'contrast-pairs.json'), 'utf8'));
  const exceptions = JSON.parse(readFileSync(path.join(HERE, 'contrast-exceptions.json'), 'utf8'));
  return { pairs, exceptions };
}

function main() {
  const { pairs, exceptions } = loadFiles();
  const { rows, violations } = evaluate(loadTokens(), pairs, exceptions);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ rows, violations }, null, 2));
  } else {
    for (const r of rows) {
      const mark = r.status === 'pass' ? '  ' : r.status === 'exception' ? 'EX' : '!!';
      console.log(`${mark} ${r.theme.padEnd(5)} ${r.ratio.toFixed(2).padStart(5)} / ${r.need}  ${r.id}  (${r.fg} ${r.fgHex} × ${r.bg} ${r.bgHex})${r.exception ? ' [' + r.exception + ']' : ''}`);
    }
    const n = (s) => rows.filter((r) => r.status === s).length;
    console.log(`\n조합 ${pairs.pairs.length}개 × 2테마 = ${rows.length}건: 통과 ${n('pass')} · 예외 ${n('exception')} · 실패 ${violations.length}`);
    for (const v of violations) console.error('✗ ' + v);
  }
  process.exit(violations.length ? 1 : 0);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
