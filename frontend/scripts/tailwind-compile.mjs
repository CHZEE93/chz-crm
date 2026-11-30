// Tailwind 컴파일러를 직접 불러 CSS를 만든다 — 테스트(충돌 검사)와 scripts/compare.mjs(변형 비교)에서 쓴다.
// 앱 빌드는 @tailwindcss/vite 가 한다. 여기서는 같은 tailwindcss 패키지의 compile()을 쓴다.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compile } from 'tailwindcss';

const require = createRequire(import.meta.url);
export const FRONTEND_DIR = fileURLToPath(new URL('..', import.meta.url));
export const APP_CSS = path.join(FRONTEND_DIR, 'src/styles/app.css');

async function loadStylesheet(id, base) {
  const file = id.startsWith('.') || path.isAbsolute(id) ? path.resolve(base, id) : require.resolve(id);
  return { path: file, base: path.dirname(file), content: await readFile(file, 'utf8') };
}

/**
 * @param {string} css   진입 CSS 내용
 * @param {string[]} candidates  유틸리티 후보(클래스 이름)
 * @param {string} [from] 진입 CSS 경로(상대 import 기준)
 */
export async function compileCss(css, candidates, from = APP_CSS) {
  const compiler = await compile(css, { base: path.dirname(from), from, loadStylesheet });
  return compiler.build(candidates);
}

export async function readAppCss() {
  return readFile(APP_CSS, 'utf8');
}

/** CSS 문자열에서 `@layer <name> { ... }` 블록 본문을 모두 꺼낸다. */
export function extractLayer(css, name) {
  const out = [];
  const re = new RegExp(`@layer\\s+${name}\\s*\\{`, 'g');
  while (re.exec(css) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < css.length && depth > 0; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
    }
    out.push(css.slice(re.lastIndex, i - 1));
  }
  return out.join('\n');
}

/** pallet.css 셀렉터에 나오는 클래스 이름 전부(p- 접두사 포함). */
export function classNamesInCss(css) {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const names = new Set();
  // 선언 블록 밖(셀렉터)만 본다
  for (const sel of noComments.split(/\{[^{}]*\}/)) {
    for (const m of sel.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) names.add(m[1]);
  }
  return [...names].sort();
}
