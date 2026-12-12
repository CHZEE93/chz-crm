// 화면 점검(*-check) 일괄 실행 — scripts/ci.sh 프론트 단계와 로컬 `npm run checks`가 같이 쓴다.
//
// 사용: npm run checks                  # 아래 CHECKS 전부, 순서대로
//       npm run checks -- lead-check    # 이름으로 일부만
// 하나가 실패해도 나머지를 계속 돌리고, 마지막에 결과 표를 찍고 실패가 있으면 종료 코드 1.
// 새 점검(`package.json`의 `<이름>-check` 스크립트)을 만들면 아래 CHECKS 배열에 이름을 더한다 —
// 빠뜨리면 이 스크립트가 실행 처음에 실패한다(조용히 빠지지 않게).
//
// 결과 줄 형식(ci.sh가 읽는다): `[checks] RESULT <PASS|FAIL> <이름> <초>s`
// 점검들은 docs/<이름>-check, docs/screenshots 를 덮어쓴다(로컬 실행 = 문서 갱신). ci.sh는 일회용 컨테이너에서 돌려 작업 트리를 건드리지 않는다.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 점검 목록 — 한 곳. compare(외부 SKILL_EXAMPLE_DIR 필요)와 live-*-flow(실서버 필요)는 대상이 아니다.
export const CHECKS = [
  'shell-check',
  'list-check',
  'detail-check',
  'form-check',
  'login-check',
  'theme-check',
  'customer-check',
  'catalog-check',
  'lead-check',
  'opportunity-check',
  'activity-check',
  'task-check',
  'approval-check',
  'accept-check',
  'quotation-check',
  'dashboard-check',
  'integration-check',
  'admin-check',
];

function fail(msg) {
  console.error(`[checks] ${msg}`);
  process.exit(1);
}

function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: FRONTEND_DIR, stdio: 'inherit', shell: true });
    child.on('error', () => resolve(1));
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

const pkg = JSON.parse(readFileSync(path.join(FRONTEND_DIR, 'package.json'), 'utf8'));
const declared = Object.keys(pkg.scripts).filter((n) => /-check$/.test(n));
const missing = declared.filter((n) => !CHECKS.includes(n));
if (missing.length > 0) fail(`package.json의 점검 ${missing.join(', ')} 가 scripts/run-checks.mjs 의 CHECKS 에 없다 — 목록에 더한다.`);
const unknown = CHECKS.filter((n) => !declared.includes(n));
if (unknown.length > 0) fail(`CHECKS 의 ${unknown.join(', ')} 가 package.json scripts 에 없다.`);

const wanted = process.argv.slice(2);
const bad = wanted.filter((n) => !CHECKS.includes(n));
if (bad.length > 0) fail(`알 수 없는 점검: ${bad.join(', ')} (가능: ${CHECKS.join(', ')})`);
const selected = wanted.length > 0 ? CHECKS.filter((n) => wanted.includes(n)) : CHECKS;

// 브라우저 준비 확인: 없으면 원인 모를 오류 대신 한 줄로 알린다.
const browserPath = chromium.executablePath();
if (!existsSync(browserPath)) {
  fail(`Playwright Chromium이 없다(${browserPath}). 준비: cd frontend && npx playwright install chromium (Linux는 --with-deps 추가). ci.sh는 Playwright 이미지(CRM_CI_PLAYWRIGHT_IMAGE, 태그 = package.json의 @playwright/test 버전)에서 돈다.`);
}

// shell-check는 운영 빌드(dist)를 연다. 없으면 먼저 만든다(나머지는 스스로 devtools 빌드를 한다).
if (selected.includes('shell-check') && !existsSync(path.join(FRONTEND_DIR, 'dist/index.html'))) {
  console.log('[checks] dist 없음 → npm run build');
  const rc = await run('npm', ['run', 'build']);
  if (rc !== 0) fail(`npm run build 실패(종료 코드 ${rc}) — shell-check를 돌릴 수 없다.`);
}

const results = [];
for (const name of selected) {
  console.log(`\n=================================================================== [checks:${name}] npm run ${name}`);
  const start = Date.now();
  const rc = await run('npm', ['run', name]);
  const sec = Math.round((Date.now() - start) / 1000);
  results.push({ name, rc, sec });
  console.log(`[checks] RESULT ${rc === 0 ? 'PASS' : 'FAIL'} ${name} ${sec}s`);
}

console.log('\n[checks] 요약');
for (const r of results) console.log(`  ${r.rc === 0 ? 'PASS' : 'FAIL'}  ${r.name} (${r.sec}s${r.rc === 0 ? '' : `, 종료 코드 ${r.rc}`})`);
const failed = results.filter((r) => r.rc !== 0);
if (failed.length > 0) fail(`실패 ${failed.length}/${results.length}: ${failed.map((r) => r.name).join(', ')}`);
console.log(`[checks] 통과 ${results.length}/${results.length}`);
