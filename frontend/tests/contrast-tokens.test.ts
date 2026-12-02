import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluate, loadFiles, loadTokens, parseRootVars, ratio, resolveToken } from '../scripts/contrast-tokens.mjs';

type Pair = { id: string; fg: string; bg: string; need: number; exception?: string };
type Exc = { themes: string[]; basis: string; scope: string; reason: string; min: Record<string, number> };
type Tokens = { light: Record<string, string>; dark: Record<string, string> };

const { pairs, exceptions } = loadFiles() as { pairs: { pairs: Pair[] }; exceptions: { exceptions: Record<string, Exc> } };
const tokens = loadTokens() as Tokens;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const violationsOf = (p: { pairs: Pair[] }, e: { exceptions: Record<string, Exc> }) => (evaluate(tokens, p, e) as { violations: string[] }).violations;

describe('토큰 조합 × 두 테마 대비 (scripts/contrast-tokens.mjs)', () => {
  it('실제 조합표·예외 목록이 위반 0건이다(CI 단계 npm run check:contrast 와 같다)', () => {
    const { rows, violations } = evaluate(tokens, pairs, exceptions) as { rows: unknown[]; violations: string[] };
    expect(violations).toEqual([]);
    expect(rows.length).toBe(pairs.pairs.length * 2);
  });

  it('토큰 해석: 라이트·다크 값과 --c-* 참조(var)를 따라간다', () => {
    expect(resolveToken(tokens.light, '--p-surface')).toMatchObject({ r: 255, g: 255, b: 255 });
    expect(resolveToken(tokens.dark, '--p-surface')).toMatchObject({ r: 0x19, g: 0x25, b: 0x32 });
    // --c-text-link: 라이트 --p-focus(#256BCB), 다크 --p-link(#97C5FF)
    expect(resolveToken(tokens.light, '--c-text-link')).toMatchObject({ r: 0x25, g: 0x6b, b: 0xcb });
    expect(resolveToken(tokens.dark, '--c-text-link')).toMatchObject({ r: 0x97, g: 0xc5, b: 0xff });
  });

  it('설계 문서의 계산값과 같다(§11.1: 링크 대체 5.19, 라이트 Primary 2.74/3.98, 다크 Primary 8 이상)', () => {
    const r = (t: 'light' | 'dark', f: string, b: string) => ratio(resolveToken(tokens[t], f), resolveToken(tokens[t], b)) as number;
    expect(r('light', '--c-text-link', '--p-surface')).toBeCloseTo(5.19, 1);
    expect(r('light', '--p-on-primary', '--p-primary')).toBeCloseTo(2.74, 1);
    expect(r('light', '--p-on-primary', '--p-primary-strong')).toBeCloseTo(3.98, 1);
    expect(r('dark', '--p-on-primary', '--p-primary')).toBeGreaterThan(8);
    expect(r('light', '--p-text-2', '--p-track')).toBeLessThan(4.5); // 보조 글자는 트랙 위에서 쓰지 않는 규칙의 근거
  });

  it('예외 없는 미달 조합을 넣으면 실패한다(위반 예)', () => {
    const bad = clone(pairs);
    bad.pairs.push({ id: 'bad.text2-on-track', fg: '--p-text-2', bg: '--p-track', need: 4.5 });
    expect(violationsOf(bad, exceptions).some((v) => v.startsWith('[bad.text2-on-track/light]'))).toBe(true);
  });

  it('다크에서도 미달인 조합에 라이트 전용 예외를 붙이면 다크에서 실패한다(테마별 예외)', () => {
    const bad = clone(pairs);
    bad.pairs.push({ id: 'bad.line-dark', fg: '--p-line', bg: '--p-surface', need: 3, exception: 'primary-button' });
    expect(violationsOf(bad, exceptions).some((v) => v.startsWith('[bad.line-dark/dark]'))).toBe(true);
  });

  it('통과하는데 예외가 남아 있으면(낡은 예외) 실패한다', () => {
    const stale = clone(pairs);
    stale.pairs.push({ id: 'stale.text', fg: '--p-text', bg: '--p-surface', need: 4.5, exception: 'primary-button' });
    expect(violationsOf(stale, exceptions).some((v) => v.includes('stale.text') && v.includes('통과하는데'))).toBe(true);
  });

  it('예외 안에서도 기록한 측정값보다 나빠지면 실패한다', () => {
    const worse = clone(exceptions);
    worse.exceptions['primary-button']!.min['primary-btn.primary/light'] = 3.5; // 실제 2.74 < 3.5
    expect(violationsOf(pairs, worse).some((v) => v.startsWith('[primary-btn.primary/light]') && v.includes('더 나빠졌다'))).toBe(true);
  });

  it('사용하지 않는 예외·없는 토큰·없는 예외 키는 실패한다', () => {
    const extra = clone(exceptions);
    extra.exceptions['unused-one'] = { themes: ['light'], basis: 'x', scope: 'x', reason: 'x', min: {} };
    expect(violationsOf(pairs, extra).some((v) => v.includes('unused-one'))).toBe(true);
    const p2 = clone(pairs);
    p2.pairs.push({ id: 'bad.token', fg: '--c-nope', bg: '--p-surface', need: 4.5 });
    p2.pairs.push({ id: 'bad.key', fg: '--p-text', bg: '--p-surface', need: 4.5, exception: 'no-such' });
    const v = violationsOf(p2, exceptions);
    expect(v.some((x) => x.includes('bad.token') && x.includes('토큰 없음'))).toBe(true);
    expect(v.some((x) => x.includes('no-such'))).toBe(true);
  });

  it('모든 예외에 근거(오너 결정 / PM 결정 / Frontend 결정)와 사유가 있다', () => {
    for (const [k, e] of Object.entries(exceptions.exceptions)) {
      expect(e.basis, k).toMatch(/오너 결정|PM 결정|Frontend 결정/);
      expect(e.reason.length, k).toBeGreaterThan(10);
      expect(e.themes.length, k).toBeGreaterThan(0);
    }
  });

  it('승인 예외 네 가지 + 비활성·장식 아이콘·입력 테두리가 모두 목록에 있다', () => {
    expect(Object.keys(exceptions.exceptions)).toEqual(
      expect.arrayContaining(['primary-button', 'status-text', 'status-chip', 'placeholder', 'disabled-control', 'decorative-icon', 'input-border']),
    );
  });

  it('다크 테마는 예외가 입력 테두리(--p-line 1.79) 하나뿐이다 — 다크 묶음·다크 보충 값은 모두 통과', () => {
    const { rows } = evaluate(tokens, pairs, exceptions) as { rows: { theme: string; status: string; id: string }[] };
    expect(rows.filter((r) => r.theme === 'dark' && r.status !== 'pass').map((r) => r.id)).toEqual(['control.border']);
  });
});

describe('다크 보충(--c-*) 구조', () => {
  const css = readFileSync(new URL('../src/styles/crm-ext.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const vars = parseRootVars(css) as Tokens;
  const SUPPLEMENT = ['--c-focus-glow', '--c-search-icon', '--c-seg-shadow', '--c-toast-text', '--c-toast-action', '--c-avatar-ink'];
  const CHART = [...Array.from({ length: 7 }, (_, i) => `--c-chart-${i + 1}`), '--c-chart-alt'];
  const RES = ['green', 'violet', 'amber'].flatMap((n) => ['fill', 'chip', 'ink'].map((k) => `--c-res-${n}-${k}`));

  it('FE-02 §5 미덮임 4곳 + 차트 8 + 리소스 색 9가 라이트(:root)·다크 두 벌로 정의된다', () => {
    for (const n of [...SUPPLEMENT, ...CHART, ...RES]) {
      expect(vars.light[n], `${n} light`).toBeTruthy();
      expect(vars.dark[n], `${n} dark`).toBeTruthy();
    }
  });

  it('차트·리소스 다크 값은 라이트와 다르다(시안·노랑 제외) — 다크 표면 대비는 check:contrast가 3:1/4.5:1로 검사', () => {
    for (const n of [...CHART, ...RES]) {
      if (n === '--c-chart-4' || n === '--c-chart-7') continue;
      expect(vars.dark[n], n).not.toBe(vars.light[n]);
    }
  });

  it('보정 규칙은 .p-app 범위 — 셸 밖 확인 페이지(스킬 원본 비교)는 건드리지 않는다', () => {
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [
      /\.p-app \.p-input:focus, \.p-app \.p-select:focus\s*\{[^}]*--c-focus-glow/,
      /\.p-app \.p-seg button\[aria-pressed="true"\]\s*\{[^}]*--c-seg-shadow/,
      /\.p-app \.p-toast\s*\{\s*color:\s*var\(--c-toast-text\)/,
      /\.p-app \.p-toast button\s*\{\s*color:\s*var\(--c-toast-action\)/,
      /\.c-search-under::before\s*\{[^}]*var\(--c-search-icon\)[^}]*mask:/,
    ];
    for (const re of rules) expect(body).toMatch(re);
  });

  it('돋보기는 mask-image 방식이다 — data URI 안에 색 값(hex)이 없다', () => {
    const m = /\.c-search-under::before\s*\{[^}]*?url\("(data:image\/svg\+xml,[^"]+)"\)/.exec(css);
    expect(m).toBeTruthy();
    expect(decodeURIComponent(m![1]!)).not.toMatch(/#[0-9a-f]{3,8}/i);
  });

  it('--p-* 를 재정의하지 않는다(어느 테마에서도)', () => {
    expect(Object.keys(vars.light).filter((k) => k.startsWith('--p-'))).toEqual([]);
    expect(Object.keys(vars.dark).filter((k) => k.startsWith('--p-'))).toEqual([]);
  });
});
