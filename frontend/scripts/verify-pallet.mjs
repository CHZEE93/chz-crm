// 사용: node scripts/verify-pallet.mjs [--remote]
//   기본: 로컬 pallet.css 해시를 source.json과 비교
//   --remote: source.json의 커밋에서 원본을 gh api로 받아 바이트 비교(gh 로그인 필요)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PALLET_PATH, checkLocal, readSource } from './pallet-integrity.mjs';

const local = checkLocal();
if (!local.ok) {
  console.error('pallet.css 해시 불일치 — 원본을 수정하지 마세요.');
  for (const p of local.problems) console.error(`  ${p}`);
  process.exit(1);
}
console.log(`pallet.css OK  sha256=${local.actual.sha256}  blob=${local.actual.gitBlobSha1}  (${local.actual.bytes} bytes)`);

if (process.argv.includes('--remote')) {
  const src = readSource();
  const remote = execFileSync(
    'gh',
    ['api', `repos/${src.repository}/contents/${src.path}?ref=${src.commit}`, '-H', 'Accept: application/vnd.github.raw'],
    { maxBuffer: 10 * 1024 * 1024 },
  );
  const mine = readFileSync(PALLET_PATH);
  if (!remote.equals(mine)) {
    console.error(`원격 원본(${src.commit})과 바이트가 다릅니다.`);
    process.exit(1);
  }
  console.log(`원격 원본 ${src.repository}@${src.commit.slice(0, 7)} 와 바이트 일치`);
}
