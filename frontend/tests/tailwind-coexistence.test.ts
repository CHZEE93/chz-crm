import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PALLET_PATH } from '../scripts/pallet-integrity.mjs';
import { classNamesInCss, compileCss, extractLayer, readAppCss } from '../scripts/tailwind-compile.mjs';

const appCss = await readAppCss();
const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/i;

describe('Tailwind 설정 — 배치 유틸리티 + var(--p-*) 이름만', () => {
  it('pallet.css의 모든 클래스 이름(.p-* 와 수식 클래스)이 Tailwind 유틸리티를 만들지 않는다', async () => {
    const names = classNamesInCss(readFileSync(PALLET_PATH, 'utf8'));
    expect(names).toContain('outline'); // .p-btn.outline — 실제로 충돌했던 이름
    const utilities = extractLayer(await compileCss(appCss, names), 'utilities').trim();
    expect(utilities).toBe('');
  });

  it('기본 팔레트·radius·그림자가 꺼져 있다', async () => {
    const candidates = ['bg-red-500', 'text-white', 'bg-black', 'border-gray-200', 'text-sky-300', 'rounded-lg', 'shadow-md', 'ring-blue-500'];
    const css = await compileCss(appCss, candidates);
    expect(extractLayer(css, 'utilities').trim()).toBe('');
    expect(extractLayer(css, 'theme')).not.toMatch(/--color-red-500|--radius-lg|--shadow-md/);
  });

  it('색·radius·그림자 이름은 var(--p-*)/var(--c-*)를 직접 가리키고 색 값을 담지 않는다', async () => {
    const css = await compileCss(appCss, [
      'bg-surface', 'text-text-2', 'border-line', 'bg-primary', 'text-c-text-link', 'rounded-card', 'rounded-ctl', 'shadow-float',
    ]);
    const util = extractLayer(css, 'utilities');
    expect(util).toMatch(/\.bg-surface\s*\{\s*background-color:\s*var\(--p-surface\)/);
    expect(util).toMatch(/\.text-text-2\s*\{\s*color:\s*var\(--p-text-2\)/);
    expect(util).toMatch(/\.text-c-text-link\s*\{\s*color:\s*var\(--c-text-link\)/);
    expect(util).toMatch(/\.rounded-card\s*\{\s*border-radius:\s*var\(--p-r-card\)/);
    expect(util).toMatch(/var\(--p-shadow-float\)/);
    expect(util).not.toMatch(COLOR_LITERAL);
    expect(extractLayer(css, 'theme')).not.toMatch(COLOR_LITERAL);
  });

  it('app.css 자체에 색 값이 없다', () => {
    const noComments = appCss.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(noComments).not.toMatch(COLOR_LITERAL);
  });

  it('레이어 순서: theme → base → pallet → components → utilities, pallet.css는 layer(pallet)', async () => {
    expect(appCss).toMatch(/@layer theme, base, pallet, components, utilities;/);
    expect(appCss).toMatch(/@import "\.\/vendor\/web-design-pallet\/pallet\.css" layer\(pallet\);/);
    expect(appCss).toMatch(/@import "\.\/crm-ext\.css" layer\(components\);/);
    const css = await compileCss(appCss, ['p-4']);
    const order = [...css.matchAll(/@layer\s+([a-z]+)\s*[{;]/g)].map((m) => m[1]!);
    const first = (n: string) => order.indexOf(n);
    expect(first('pallet')).toBeGreaterThan(first('theme'));
    expect(first('utilities')).toBeGreaterThan(first('pallet'));
    expect(first('utilities')).toBeGreaterThan(first('components'));
    // pallet 규칙이 레이어 밖으로 새지 않는다
    expect(extractLayer(css, 'pallet')).toContain('.p-btn');
    let outside = css;
    for (const name of ['properties', 'theme', 'base', 'pallet', 'components', 'utilities']) {
      outside = outside.split(extractLayer(css, name)).join('');
    }
    expect(outside).not.toContain('.p-btn');
  });

  it('dark: 변형을 쓰면 prefers-color-scheme 미디어가 생긴다(그래서 린트로 막는다)', async () => {
    const css = await compileCss(appCss, ['dark:bg-surface']);
    expect(css).toMatch(/prefers-color-scheme:\s*dark/);
    const clean = await compileCss(appCss, ['bg-surface', 'grid', 'gap-2']);
    expect(clean).not.toMatch(/prefers-color-scheme/);
  });

  it('Preflight를 불러오지 않는다(결정 근거: docs/fe-02-build-check.md §3)', () => {
    expect(appCss).not.toMatch(/preflight\.css/);
    expect(appCss).not.toMatch(/@import\s+"tailwindcss"\s*;/);
  });
});
