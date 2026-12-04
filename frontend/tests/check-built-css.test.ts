import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

// FE-FU: check-built-css.mjs의 "--c-* 색 정의는 crm-ext.css 출처만" 검사 — 위반 예와 정상 예를 임시 폴더(CHECK_CSS_ROOT)로 실행한다.
const script = fileURLToPath(new URL('../scripts/check-built-css.mjs', import.meta.url));
const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const PALLET = '@layer pallet{.p-btn{color:#2b2f36}:root{--p-x:#fff}}';

function run(opts: { src: Record<string, string>; css: string }) {
  const root = mkdtempSync(path.join(tmpdir(), 'chz-css-'));
  roots.push(root);
  mkdirSync(path.join(root, 'dist/assets'), { recursive: true });
  for (const [f, body] of Object.entries(opts.src)) {
    mkdirSync(path.dirname(path.join(root, 'src', f)), { recursive: true });
    writeFileSync(path.join(root, 'src', f), body);
  }
  writeFileSync(path.join(root, 'dist/assets/a.css'), opts.css);
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, CHECK_CSS_ROOT: root }, encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

const EXT = { 'styles/crm-ext.css': ':root{--c-chart-1:#357EFB;--c-focus-glow:rgba(90,157,252,.25)}' };

describe('check-built-css: --c-* 색 정의 출처 (FE-FU)', () => {
  it('정상: crm-ext.css의 --c-* 색 정의와 같은 이름이 산출물에 있으면 통과', () => {
    const r = run({ src: EXT, css: PALLET + ':root{--c-chart-1:#357efb;--c-focus-glow:#5a9dfc40}.x{color:var(--c-chart-1)}' });
    expect(r.out).toContain('✓');
    expect(r.code).toBe(0);
  });
  it('위반: 컴포넌트 CSS 원본에 --c-* 색 정의 → 실패', () => {
    const r = run({ src: { ...EXT, 'ui/Card.css': '.card{--c-card-bg:#fff}' }, css: PALLET + ':root{--c-chart-1:#357efb}' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('crm-ext.css에만');
  });
  it('위반: 다른 확장 CSS 원본(crm-ext2.css)의 --c-* rgba 정의 → 실패', () => {
    const r = run({ src: { ...EXT, 'styles/crm-ext2.css': ':root{--c-y:rgba(0,0,0,.3)}' }, css: PALLET });
    expect(r.code).toBe(1);
  });
  it('위반: 산출물에 crm-ext.css에 없는 이름의 --c-* 색 정의(인라인 생성 CSS 등) → 실패', () => {
    const r = run({ src: EXT, css: PALLET + '.x{--c-evil:#f00}' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('--c-evil');
  });
  it('정상: --c-* 가 var()·색 없는 값이면 어디서든 통과', () => {
    const r = run({
      src: { ...EXT, 'ui/Card.css': '.card{--c-gap:4px;--c-ink:var(--p-text)}' },
      css: PALLET + '.card{--c-gap:4px;--c-ink:var(--p-text)}',
    });
    expect(r.code).toBe(0);
  });
  it('기존 검사 유지: pallet 밖의 일반 색 값 → 실패', () => {
    const r = run({ src: EXT, css: PALLET + '.x{color:#fff}' });
    expect(r.code).toBe(1);
  });
});
