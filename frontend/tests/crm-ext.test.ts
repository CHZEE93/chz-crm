import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles/crm-ext.css', import.meta.url), 'utf8');
const body = css.replace(/\/\*[\s\S]*?\*\//g, '');

function block(selector: string): string {
  const escaped = selector.replace(/[[\]().*"]/g, '\\$&');
  const re = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`);
  return re.exec(body)?.[1] ?? '';
}

const TEXT_VARS = ['--c-text-link', '--c-text-selected', '--c-text-outline', '--c-text-error', '--c-text-danger-action'];

describe('crm-ext.css — c- 확장 구조', () => {
  it('--p-* 를 재정의하지 않는다', () => {
    expect(body).not.toMatch(/(^|[\s;{])--p-[\w-]+\s*:/);
  });

  it('색 값(hex·rgb 등)을 직접 쓰지 않는다', () => {
    expect(body).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/i);
  });

  it('§11.2 글자색 변수 5개를 라이트(:root)·다크 두 벌로 정의하고, 값은 var(--p-*)만 가리킨다', () => {
    const light = block(':root');
    const dark = block(':root[data-theme="dark"]');
    expect(light).not.toBe('');
    expect(dark).not.toBe('');
    for (const v of TEXT_VARS) {
      expect(light).toMatch(new RegExp(`${v}:\\s*var\\(--p-[\\w-]+\\)`));
      expect(dark).toMatch(new RegExp(`${v}:\\s*var\\(--p-[\\w-]+\\)`));
    }
  });

  it('설계 표(design-system-mapping §11.2)의 값과 같다', () => {
    const light = block(':root');
    const dark = block(':root[data-theme="dark"]');
    const expectVar = (b: string, name: string, token: string) =>
      expect(b).toMatch(new RegExp(`${name}:\\s*var\\(${token}\\)`));
    expectVar(light, '--c-text-link', '--p-focus');
    expectVar(light, '--c-text-selected', '--p-focus');
    expectVar(light, '--c-text-outline', '--p-focus');
    expectVar(light, '--c-text-error', '--p-text');
    expectVar(light, '--c-text-danger-action', '--p-text');
    expectVar(dark, '--c-text-link', '--p-link');
    expectVar(dark, '--c-text-selected', '--p-primary-strong');
    expectVar(dark, '--c-text-outline', '--p-primary-strong');
    expectVar(dark, '--c-text-error', '--p-danger');
    expectVar(dark, '--c-text-danger-action', '--p-danger');
  });

  it('테마 분기는 data-theme 하나뿐이다(prefers-color-scheme 없음)', () => {
    expect(body).not.toMatch(/prefers-color-scheme/);
  });

  it('새 클래스는 c- 접두사만 쓴다', () => {
    const classes = [...body.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]!);
    expect(classes.filter((c) => !c.startsWith('c-'))).toEqual([]);
  });
});
