// 그려진 값 기준 대비 전수 검사를 한 명령으로 — 셸·목록·상세·폼 예시·테마(FE-05) 확인을 차례로 돌린다. 각 확인은 라이트·다크 두 테마로
// 화면에 보이는 모든 글자의 계산된 글자색 × 실효 배경색 대비를 재서 승인 예외(frontend/docs/contrast-exceptions.md) 밖의 미달이 있으면 실패한다.
//
// 사용: npm run contrast-all
// 왜 CI(scripts/ci.sh)가 아니라 로컬 명령인가: Playwright Chromium이 필요한데 CI 프론트 이미지(node:slim)에는 브라우저가 없다.
//   CI에는 브라우저가 필요 없는 토큰 조합 검사(npm run check:contrast)만 넣었다. 이 명령은 PR 전에 로컬에서 돌리고 결과를 문서에 남긴다.
// 순서: 운영 빌드(dist, shell-check용) → shell-check → list-check → detail-check → form-check → theme-check (각자 devtools 빌드는 .compare-tmp 에 따로)
// 결과: 각 확인의 docs/*-check/contrast.md · summary.md. 하나라도 실패하면 종료 코드 1(나머지는 끝까지 돈다).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STEPS = ['shell-check', 'list-check', 'detail-check', 'form-check', 'login-check', 'theme-check'];

const results = [];
console.log('[contrast-all] 운영 빌드(dist)');
await build({ root: FRONTEND_DIR, logLevel: 'warn' });

for (const step of STEPS) {
  console.log(`\n[contrast-all] ${step}`);
  const r = spawnSync(process.execPath, [path.join(FRONTEND_DIR, 'scripts', `${step}.mjs`)], { cwd: FRONTEND_DIR, stdio: 'inherit' });
  results.push({ step, code: r.status ?? 1 });
}

console.log('\n[contrast-all] 요약 (각 확인이 라이트·다크 두 테마로 그려진 값 대비를 전수 검사)');
for (const r of results) console.log(`${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.step}${r.code === 0 ? '' : ` (exit ${r.code})`}`);
process.exit(results.some((r) => r.code !== 0) ? 1 : 0);
