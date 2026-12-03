import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/styles/crm-ext.css', import.meta.url), 'utf8');
const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
const pallet = readFileSync(new URL('../src/styles/vendor/web-design-pallet/pallet.css', import.meta.url), 'utf8');
const palletClasses = new Set(
  [...pallet.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]!),
);

function block(selector: string): string {
  const escaped = selector.replace(/[[\]().*"]/g, '\\$&');
  const re = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`);
  return re.exec(body.replace(/\r\n/g, '\n'))?.[1] ?? '';
}

// design-system-mapping §11.2: 글자색 변수는 모두 7개
const TEXT_VARS = [
  '--c-text-link',
  '--c-text-selected',
  '--c-text-outline',
  '--c-text-error',
  '--c-text-danger-action',
  '--c-text-accent',
  '--c-text-tint',
];

describe('crm-ext.css — c- 확장 구조', () => {
  it('--p-* 를 재정의하지 않는다', () => {
    expect(body).not.toMatch(/(^|[\s;{])--p-[\w-]+\s*:/);
  });

  it('색 값(hex·rgb 등)은 --c-* 변수 정의 줄에만 쓴다(FE-05) — 사용하는 규칙은 var()만', () => {
    const withoutDefs = body.replace(/--c-[\w-]+\s*:[^;}]*;/g, '');
    expect(withoutDefs).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/i);
  });

  it('§11.2 글자색 변수 7개를 라이트(:root)·다크 두 벌로 정의하고, 값은 var(--p-*)만 가리킨다', () => {
    const light = block(':root');
    const dark = block(':root[data-theme="dark"]');
    expect(light).not.toBe('');
    expect(dark).not.toBe('');
    for (const v of TEXT_VARS) {
      expect(light).toMatch(new RegExp(`${v}:\\s*var\\(--p-[\\w-]+\\)`));
      expect(dark).toMatch(new RegExp(`${v}:\\s*var\\(--p-[\\w-]+\\)`));
    }
    const defined = [...body.matchAll(/(--c-text-[\w-]+)\s*:/g)].map((m) => m[1]!);
    expect([...new Set(defined)].sort()).toEqual([...TEXT_VARS].sort());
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
    expectVar(light, '--c-text-accent', '--p-focus');
    expectVar(light, '--c-text-tint', '--p-text');
    expectVar(dark, '--c-text-link', '--p-link');
    expectVar(dark, '--c-text-selected', '--p-primary-strong');
    expectVar(dark, '--c-text-outline', '--p-primary-strong');
    expectVar(dark, '--c-text-error', '--p-danger');
    expectVar(dark, '--c-text-danger-action', '--p-danger');
    expectVar(dark, '--c-text-accent', '--p-primary-strong');
    expectVar(dark, '--c-text-tint', '--p-primary-strong');
  });

  it('글자색 변수 적용: 셸(활성 내비·아웃라인 버튼·링크, FE-03a) + 목록(메뉴 위험 항목·아웃라인 버튼, FE-03c) + 상세(위험 행위 버튼·링크, 오류 한 줄, FE-03d)만', () => {
    expect(body).toMatch(/\.p-app \.p-nav a\[aria-current="page"\]\s*\{\s*color:\s*var\(--c-text-selected\)/);
    expect(body).toMatch(/\.p-app \.p-link\s*\{\s*color:\s*var\(--c-text-link\)/);
    // FE-03c: 위험 메뉴 항목은 본문 색 글자 + 앞 빨강 ⚠(§11.2 C), 목록의 아웃라인 버튼(결과 없음 CTA)도 --c-text-outline
    expect(body).toMatch(/\.p-app \.p-pop \.p-menu-item\.danger\s*\{\s*color:\s*var\(--c-text-danger-action\)/);
    expect(body).toMatch(/\.p-app \.p-pop \.p-menu-item\.danger::before\s*\{[^}]*color:\s*var\(--p-danger\)/);
    expect(body).toMatch(/\.p-app \.p-btn\.outline\s*\{\s*color:\s*var\(--c-text-outline\)/);
    // FE-03d: 위험 행위 버튼·링크는 본문 색 + 빨강 테두리·앞 ⚠, 헤더 아래 오류 한 줄은 --c-text-error(라이트 본문 색 + 앞 빨강 ⚠)
    expect(body).toMatch(/\.p-app \.p-btn\.danger\s*\{\s*color:\s*var\(--c-text-danger-action\)/);
    expect(body).toMatch(/\.c-err-line\s*\{[^}]*color:\s*var\(--c-text-error\)/);
    const used = [...body.matchAll(/color:\s*var\((--c-text-[\w-]+)\)/g)].map((m) => m[1]!);
    expect([...new Set(used)].sort()).toEqual(['--c-text-danger-action', '--c-text-error', '--c-text-link', '--c-text-outline', '--c-text-selected']);
  });

  it('셸의 읽는 글자 대비 보정: 내비 하단 문구·빈 상태 보조 글·세그먼트 글자, 아바타 이니셜(라이트만)', () => {
    expect(body).toMatch(/\.p-app \.p-nav \.p-nav-foot\s*\{\s*color:\s*var\(--p-text-2\)/);
    expect(body).toMatch(/\.p-app \.p-empty span\s*\{\s*color:\s*var\(--p-text-2\)/);
    expect(body).toMatch(/\.p-app \.p-seg button\s*\{\s*color:\s*var\(--p-text\)/);
    expect(body).toMatch(/:root\[data-theme="light"\] \.p-app \.p-avatar\s*\{\s*color:\s*var\(--c-avatar-ink\)/);
  });

  it('내비 폭은 스킬 기본(≤1280 접힘)만 — 1281–1439 접힘 확장은 없다(FE-03a2, 2차 목업)', () => {
    expect(body).not.toMatch(/1439px/);
    expect(body).not.toMatch(/1440px/);
    // 그리드 열을 바꾸는 규칙은 `메뉴 접기`(c-nav-collapsed, 1281 이상) 하나뿐 — 폭 구간으로 내비를 접지 않는다
    const gridRules = [...body.matchAll(/([^{}]+)\{[^{}]*grid-template-columns[^{}]*\}/g)].map((m) => m[1]!.trim());
    // 셸(.p-app) 그리드를 바꾸는 규칙만 본다 — 본문 안 c-page·c-rec(FE-03c) 그리드는 내비와 무관
    expect(gridRules.filter((r) => r.includes('.p-app'))).toEqual(['.p-app.c-nav-collapsed']);
    expect(body).toMatch(/@media \(min-width: 1281px\)\s*\{\s*\.p-app\.c-nav-collapsed/);
  });

  it('스킬이 모르는 내비 요소의 이름 숨김은 721–1280에서만 — 720 이하 상단 가로 메뉴(pallet.css)를 덮지 않는다', () => {
    expect(body).toMatch(/@media \(min-width: 721px\) and \(max-width: 1280px\)\s*\{\s*\.c-nav-btn span, \.c-nav-btn \.c-chev \{ display: none; \}/);
  });

  it('브레드크럼(2차 목업 c-crumb/c-recnav): 링크는 .p-app 범위에서 --c-text-link, 현재 항목은 본문 글자색', () => {
    expect(body).toMatch(/\.p-app \.c-crumb a\s*\{\s*color:\s*var\(--c-text-link\)/);
    expect(block('.c-crumb [aria-current="page"]')).toMatch(/color:\s*var\(--p-text\)/);
    expect(block('.c-recnav .p-btn.icon')).toMatch(/width: 28px/);
  });

  it('테마 분기는 data-theme 하나뿐이다(prefers-color-scheme 없음)', () => {
    expect(body).not.toMatch(/prefers-color-scheme/);
  });

  it('새 클래스는 c- 접두사만 쓴다(스킬 클래스는 pallet.css에 있는 이름을 셀렉터로 참조만)', () => {
    const classes = [...body.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1]!);
    expect(classes.filter((c) => !c.startsWith('c-') && !palletClasses.has(c))).toEqual([]);
  });
});

describe('crm-base.css — 브라우저 기본 여백 정리(FE-03a)', () => {
  const base = readFileSync(new URL('../src/styles/crm-base.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('margin만 0으로, 특이도 0(:where)으로 둔다', () => {
    const decls = [...base.matchAll(/([\w-]+)\s*:\s*([^;}]+)/g)].map((m) => `${m[1]}: ${m[2]!.trim()}`);
    expect(decls).toEqual(['margin: 0']);
    expect(base.trim()).toMatch(/^:where\(/);
  });
});
