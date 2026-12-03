import { describe, expect, it } from 'vitest';
import { findFixedColors } from '../scripts/fixed-colors.mjs';

// pallet.css 고정 색 잔여분 전수 목록 — docs/fe-02-build-check.md §5 와 같아야 한다.
// pallet.css는 해시로 고정되어 있으므로 이 숫자가 바뀌면 원본이 바뀐 것이다(§5 표와 FE-05 인계 목록을 다시 확인).
describe('pallet.css 고정 색 잔여분', () => {
  const all = findFixedColors();
  const direct = all.filter((r) => r.kind === 'direct');

  it('변수 밖에 직접 적힌 색은 40곳(라이트 규칙 30 + 다크 전용 규칙 10)', () => {
    expect(direct).toHaveLength(40);
    expect(direct.filter((r) => r.selector.startsWith(':root[data-theme="dark"]'))).toHaveLength(10);
  });

  it('data URI SVG 안의 색(%23A0A7B4)도 목록에 있다', () => {
    expect(direct.some((r) => r.value === '%23A0A7B4' && r.selector === '.p-input.under')).toBe(true);
  });

  it('라이트 색 토큰(--p-*)은 모두 다크 묶음에도 있다 — 토큰 단위로는 덮이지 않는 것이 없다', () => {
    const light = new Set(all.filter((r) => r.kind === 'token-light').map((r) => r.property));
    const dark = new Set(all.filter((r) => r.kind === 'token-dark').map((r) => r.property));
    expect([...light].filter((p) => !dark.has(p))).toEqual([]);
    expect(light.size).toBe(39);
  });

  it('직접 쓴 색이 있는 행 목록(회귀 방지)', () => {
    const lines = [...new Set(direct.map((r) => r.line))];
    expect(lines).toEqual([84, 85, 86, 94, 96, 108, 110, 117, 139, 141, 148, 164, 168, 176, 196, 208, 216, 250, 253, 260, 265, 266, 324, 325, 326, 327, 328]);
  });
});
