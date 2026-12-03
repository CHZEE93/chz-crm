/**
 * FE-04 운영 빌드 검사(scripts/check-dev-only.mjs)가 실제로 잡는지 — 위반 예를 만들어 확인한다.
 * 실제 dist 대상 검사는 `npm run build`의 마지막 단계.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(import.meta.dirname, '../scripts/check-dev-only.mjs');
const GOOD = 'fetch("/api/v1/auth/me");fetch("/api/v1/auth/login");fetch("/api/v1/auth/logout");';
const dirs: string[] = [];

function dist(files: Record<string, string>): string {
  const d = mkdtempSync(path.join(tmpdir(), 'chz-dist-'));
  dirs.push(d);
  mkdirSync(path.join(d, 'assets'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(d, name), text);
  return d;
}
const run = (d: string) => spawnSync(process.execPath, [SCRIPT, d], { encoding: 'utf8' });
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('운영 빌드 검사 (check-dev-only)', () => {
  it('깨끗한 번들(실제 세션 경로만)은 통과', () => {
    const r = run(dist({ 'assets/index.js': GOOD }));
    expect(r.status, r.stderr).toBe(0);
  });

  for (const marker of ['fake-sales-rep', 'fake-admin', '데모 기업(가상)', '지은솔', '개발용 · 가짜 사용자', 'data-dev-only']) {
    it(`가짜 사용자 데이터·전환 코드(${marker})가 있으면 실패`, () => {
      const r = run(dist({ 'assets/index.js': `${GOOD}var x="${marker}";` }));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(marker);
    });
  }

  it('실제 세션 경로(/auth/me)가 없으면 실패 — 가짜 사용자만 지운 빈 앱 방지', () => {
    const r = run(dist({ 'assets/index.js': 'fetch("/api/v1/auth/login");fetch("/api/v1/auth/logout");' }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('/auth/me');
  });
});
