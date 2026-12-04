// 빌드 결과 CSS 검사 (npm run build 마지막 단계)
//  1. prefers-color-scheme 이 없다 — 테마 전환 경로는 data-theme 하나 (dark: 변형이 새어 들어오면 여기서 걸린다)
//  2. 색 값(hex·rgb·hsl·oklch 등)은 @layer pallet(스킬 원본) 안에만 있다 — Tailwind·crm-ext 쪽에 색 값이 없다.
//     예외(FE-05): crm-ext의 `--c-*` 변수 정의 줄(스킬에 같은 색 토큰이 없는 차트 팔레트·리소스 색·알파 값). 사용하는 쪽 규칙은 var(--c-*)여야 한다.
//     예외 범위(FE-FU): `crm-ext.css`에서 온 정의로만 한정한다. 빌드 산출물은 하나로 합쳐지고 압축돼 출처 파일을 알 수 없으므로 두 단계로 막는다.
//       a. 원본 소스 검사: src/**/*.css 중 crm-ext.css(와 vendor 스킬 원본)가 아닌 파일에 색 값이 든 `--c-*` 정의가 있으면 실패.
//       b. 빌드 산출물 검사: 색 값이 든 `--c-*` 정의의 변수 이름이 crm-ext.css 원본에서 색 값으로 정의한 이름이 아니면 실패
//          (원본 값 문자열 비교는 압축기가 hex 길이·소수 표기를 바꿔 깨지므로 이름으로 비교. 인라인 style·Tailwind 임의 값으로 생기는 정의는 이 검사와 ESLint가 막는다).
//  3. pallet.css 규칙이 레이어 밖으로 새지 않았다
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { FRONTEND_DIR as REPO_FRONTEND_DIR, extractLayer } from './tailwind-compile.mjs';

// 테스트(tests/check-built-css.test.ts)가 위반 예 폴더(src/·dist/assets/)를 만들어 가리킬 때만 쓴다
const FRONTEND_DIR = process.env.CHECK_CSS_ROOT ?? REPO_FRONTEND_DIR;

const COLOR_LITERAL = /#[0-9a-f]{3,8}(?![0-9a-z_-])|(?<![a-z0-9-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/gi;

// --c-* 정의(이름: 값) — 값에 색 리터럴이 있는지 본다
const C_DEF = /(--c-[\w-]+)\s*:([^;}]*)/g;
const hasColor = (v) => new RegExp(COLOR_LITERAL.source, 'i').test(v);
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '');

function listCss(dir) {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) {
      if (e !== 'vendor') out.push(...listCss(p)); // vendor = 스킬 원본(@layer pallet) — 별도 검증(verify:pallet)
    } else if (e.endsWith('.css')) out.push(p);
  }
  return out;
}

let failed = false;
const srcRoot = path.join(FRONTEND_DIR, 'src');
const extNames = new Set();
for (const f of listCss(srcRoot)) {
  const isExt = path.basename(f) === 'crm-ext.css';
  for (const m of stripComments(readFileSync(f, 'utf8')).matchAll(C_DEF)) {
    if (!hasColor(m[2])) continue;
    if (isExt) extNames.add(m[1]);
    else {
      failed = true;
      console.error(`✗ ${path.relative(FRONTEND_DIR, f)}: ${m[1]} 정의에 색 값 — --c-* 색 정의는 crm-ext.css에만 둘 수 있습니다.`);
    }
  }
}

const assets = path.join(FRONTEND_DIR, 'dist/assets');
const files = readdirSync(assets).filter((f) => f.endsWith('.css'));
if (files.length === 0) {
  console.error('dist/assets에 CSS가 없습니다. vite build 뒤에 실행하세요.');
  process.exit(1);
}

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
  for (const m of stripComments(css.split(pallet).join('')).matchAll(C_DEF)) {
    if (hasColor(m[2]) && !extNames.has(m[1])) problems.push(`${m[1]} 색 값 정의가 crm-ext.css 원본에 없습니다(다른 출처의 --c-* 색 정의).`);
  }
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
