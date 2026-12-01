#!/usr/bin/env node
/**
 * OpenAPI → TypeScript 타입 생성 (FE-03b).
 *
 *   npm run gen:api            # ../backend/openapi/openapi.json → src/api/generated/ 다시 생성
 *   npm run check:api          # 임시 폴더에 다시 생성해 커밋된 src/api/generated/ 와 비교. 다르면 종료 코드 1 (CI 단계)
 *
 * - 입력은 백엔드 OpenAPI 기준 스냅샷 하나뿐이다(backend/openapi/openapi.json — 백엔드 CI의 openapi_check가
 *   실제 앱과 같은지 검사한다). 프론트에 사본을 두지 않는다.
 * - 도구: @hey-api/openapi-ts, 플러그인 `@hey-api/typescript`만(타입만 생성, SDK·클라이언트 코드 없음).
 * - 생성물은 커밋한다. 비교는 줄 끝(CRLF/LF)만 정규화한다.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SPEC = resolve(root, '../backend/openapi/openapi.json');
export const OUT = resolve(root, 'src/api/generated');
const BIN = resolve(root, 'node_modules/@hey-api/openapi-ts/bin/run.js');

function generate(outDir) {
  if (!existsSync(SPEC)) {
    console.error(`[gen:api] OpenAPI 스냅샷이 없습니다: ${SPEC}\n  저장소 루트에서 실행하거나(backend/ 필요) scripts/ci.sh 의 프론트 단계로 실행하세요.`);
    process.exit(2);
  }
  const r = spawnSync(
    process.execPath,
    [BIN, '-i', SPEC, '-o', outDir, '-p', '@hey-api/typescript', '--no-log-file', '-s'],
    { cwd: root, stdio: 'inherit' },
  );
  if (r.status !== 0) {
    console.error(`[gen:api] 생성 실패 (exit ${r.status})`);
    process.exit(r.status ?? 1);
  }
}

const norm = (s) => s.replace(/\r\n/g, '\n');
const files = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.ts')).sort() : []);

if (process.argv.includes('--check')) {
  const tmp = mkdtempSync(join(tmpdir(), 'chz-gen-api-'));
  try {
    generate(tmp);
    const want = files(tmp);
    const have = files(OUT);
    const problems = [];
    for (const f of new Set([...want, ...have])) {
      if (!want.includes(f)) problems.push(`남는 파일: src/api/generated/${f}`);
      else if (!have.includes(f)) problems.push(`없는 파일: src/api/generated/${f}`);
      else if (norm(readFileSync(join(tmp, f), 'utf8')) !== norm(readFileSync(join(OUT, f), 'utf8')))
        problems.push(`내용 다름: src/api/generated/${f}`);
    }
    if (problems.length) {
      console.error('[check:api] 생성된 API 타입이 OpenAPI 스냅샷과 어긋납니다. `npm run gen:api` 후 커밋하세요.');
      for (const p of problems) console.error('  - ' + p);
      process.exit(1);
    }
    console.log(`[check:api] 일치: ${want.join(', ')} ← backend/openapi/openapi.json`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
} else {
  generate(OUT);
  console.log(`[gen:api] 생성: src/api/generated/ (${files(OUT).join(', ')})`);
}
