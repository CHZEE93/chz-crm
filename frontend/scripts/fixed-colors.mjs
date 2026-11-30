// pallet.css에서 변수가 아닌 곳에 직접 적힌 색(hex, rgb/rgba, data URI SVG 안의 %23hex, 색 이름)을 전부 찾는다.
// 사용: node scripts/fixed-colors.mjs [--json]
// 결과는 frontend/docs/fe-02-build-check.md §5 표의 원자료다. pallet.css는 해시로 고정돼 있어 결과도 고정이다.
import { readFileSync } from 'node:fs';
import { PALLET_PATH } from './pallet-integrity.mjs';

const NAMED = 'white|black|red|blue|green|gray|grey|orange|yellow|purple|pink|silver|navy|teal|maroon|olive|lime|aqua|fuchsia';
const COLOR = new RegExp(
  String.raw`(%23[0-9a-fA-F]{3,8}\b)|(#[0-9a-fA-F]{3,8}\b)|(\brgba?\([^)]*\))|(\bhsla?\([^)]*\))|(?<=:\s*|\s)(${NAMED})(?=\s*[;}!])`,
  'g',
);

/**
 * @returns {{ line: number, selector: string, property: string, value: string, kind: 'token-light'|'token-dark'|'direct', scope: string }[]}
 */
export function findFixedColors(css = readFileSync(PALLET_PATH, 'utf8')) {
  const out = [];
  // 간단한 CSS 걷기: 블록 스택으로 현재 셀렉터를 추적
  const stack = [];
  let buf = '';
  let line = 1;
  let declStartLine = 1;
  let inComment = false;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (inComment) {
      if (ch === '*' && css[i + 1] === '/') {
        inComment = false;
        i++;
      }
      if (ch === '\n') line++;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      inComment = true;
      i++;
      continue;
    }
    if (ch === '\n') line++;
    if (ch === '{') {
      stack.push(buf.trim().replace(/\s+/g, ' '));
      buf = '';
      declStartLine = line;
      continue;
    }
    if (ch === ';' || ch === '}') {
      const decl = buf.trim();
      if (decl.includes(':') && stack.length) {
        const idx = decl.indexOf(':');
        const property = decl.slice(0, idx).trim();
        const value = decl.slice(idx + 1).trim();
        const selector = stack[stack.length - 1];
        const scope = stack.slice(0, -1).join(' › ');
        for (const m of value.matchAll(COLOR)) {
          const kind = !property.startsWith('--')
            ? 'direct'
            : /data-theme="dark"/.test(selector)
              ? 'token-dark'
              : selector === ':root'
                ? 'token-light'
                : 'direct';
          out.push({ line: declStartLine, selector, property, value: m[0], kind, scope });
        }
      }
      buf = '';
      declStartLine = line;
      if (ch === '}') stack.pop();
      continue;
    }
    if (buf.trim() === '') declStartLine = line;
    buf += ch;
  }
  return out;
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('fixed-colors.mjs')) {
  const all = findFixedColors();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(all, null, 2));
  } else {
    const direct = all.filter((r) => r.kind === 'direct');
    console.log(`전체 ${all.length}건 — 라이트 토큰 ${all.filter((r) => r.kind === 'token-light').length}, 다크 토큰 ${all.filter((r) => r.kind === 'token-dark').length}, 직접 쓴 곳 ${direct.length}`);
    console.log('| 행 | 셀렉터 | 속성 | 값 | 범위 |');
    console.log('|---|---|---|---|---|');
    for (const r of direct) console.log(`| ${r.line} | \`${r.selector}\` | \`${r.property}\` | \`${r.value}\` | ${r.scope || '—'} |`);
  }
}
