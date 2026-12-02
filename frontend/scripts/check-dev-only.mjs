// 운영 빌드(dist)에 개발 전용 코드가 들어가지 않았는지 검사한다 (FE-03a).
//  - /dev/check 확인 페이지(src/check/CheckPage.tsx), FE-03c 목록 뷰 예시(/dev/list, src/dev/list/ — 가짜 응답 계층·FE-03d 영업기회 상세 예시 포함)와 가짜 사용자 전환 장치는
//    import.meta.env.DEV || MODE === 'devtools' 일 때만 들어간다. 운영 빌드에서는 상수로 접혀 빠져야 한다.
// 사용: npm run build 마지막 단계. 다른 outDir을 검사하려면 인자로 넘긴다.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(FRONTEND_DIR, process.argv[2] ?? 'dist');

// 개발 전용 모듈에만 있는 문자열
const MARKERS = ['FE-02 확인 페이지', '/dev/check', 'data-dev-only', '개발용 · 가짜 사용자', '/dev/list', '목록 뷰 예시', 'chz-crm-dev-scenario', '응답 시나리오', '__chzDevServer', '입력 화면은 FE-03e에서 만듭니다', '사양 협의 미팅', '/dev/forms', 'chz-crm-dev-form-scenario', '__chzDevFormServer', '폼 응답 시나리오', '폼·모달 예시'];

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)],
  );
}

const problems = [];
for (const file of walk(dist).filter((f) => /\.(js|html)$/.test(f))) {
  const text = readFileSync(file, 'utf8');
  for (const m of MARKERS) if (text.includes(m)) problems.push(`${path.relative(FRONTEND_DIR, file)}: "${m}"`);
}
if (problems.length) {
  console.error(`✗ 운영 빌드에 개발 전용 코드가 들어갔습니다:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`✓ ${path.relative(FRONTEND_DIR, dist)}: 개발 전용 코드(확인 페이지·목록 뷰 예시·가짜 사용자 전환) 없음`);
