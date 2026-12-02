// 빌드 결과 CSS 검사 (npm run build 마지막 단계)
//  1. prefers-color-scheme 이 없다 — 테마 전환 경로는 data-theme 하나 (dark: 변형이 새어 들어오면 여기서 걸린다)
//  2. 색 값(hex·rgb·hsl·oklch 등)은 @layer pallet(스킬 원본) 안에만 있다 — Tailwind·crm-ext 쪽에 색 값이 없다.
//     예외(FE-05): crm-ext의 `--c-*` 변수 정의 줄(스킬에 같은 색 토큰이 없는 차트 팔레트·리소스 색·알파 값). 사용하는 쪽 규칙은 var(--c-*)여야 한다.
//  3. pallet.css 규칙이 레이어 밖으로 새지 않았다
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { FRONTEND_DIR, extractLayer } from './tailwind-compile.mjs';

const COLOR_LITERAL = /#[0-9a-f]{3,8}(?![0-9a-z_-])|(?<![a-z0-9-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/gi;

const assets = path.join(FRONTEND_DIR, 'dist/assets');
const files = readdirSync(assets).filter((f) => f.endsWith('.css'));
if (files.length === 0) {
  console.error('dist/assets에 CSS가 없습니다. vite build 뒤에 실행하세요.');
  process.exit(1);
}

let failed = false;
for (const f of files) {
  const css = readFileSync(path.join(assets, f), 'utf8');
  const problems = [];

  if (/prefers-color-scheme/.test(css)) problems.push('prefers-color-scheme 미디어 쿼리가 있습니다(dark: 변형 사용 의심).');

  const pallet = extractLayer(css, 'pallet');
  if (!pallet.includes('.p-btn')) problems.push('@layer pallet 블록을 찾지 못했습니다.');

  const outside = css
    .split(pallet)
    .join('')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    // --c-* 변수 정의의 값은 색 값을 둘 수 있다(FE-05) — 사용하는 쪽은 var(--c-*)
    .replace(/--c-[\w-]+\s*:[^;}]*/g, '--c-x:v')
    // @supports 조건식(Tailwind의 브라우저 기능 탐지: color:rgb(from red r g b))은 색 사용이 아니다
    .replace(/@supports[^{]*\{/g, '@supports{');
  const colors = [...outside.matchAll(COLOR_LITERAL)].map((m) => {
    const s = Math.max(0, m.index - 40);
    return `…${outside.slice(s, m.index + 30)}…`;
  });
  if (colors.length) problems.push(`@layer pallet 밖에 색 값 ${colors.length}건:\n    ${colors.join('\n    ')}`);

  if (/(^|[}\s])\.p-btn\s*\{/.test(outside)) problems.push('.p-btn 규칙이 @layer pallet 밖에 있습니다.');

  if (problems.length) {
    failed = true;
    console.error(`✗ ${f}`);
    for (const p of problems) console.error(`  - ${p}`);
  } else {
    console.log(`✓ ${f}: prefers-color-scheme 없음, 색 값은 @layer pallet 안에만, pallet 규칙 레이어 밖 유출 없음`);
  }
}
process.exit(failed ? 1 : 0);
