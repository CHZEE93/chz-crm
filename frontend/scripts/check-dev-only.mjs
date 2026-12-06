// 운영 빌드(dist)에 개발 전용 코드가 들어가지 않았는지 검사한다 (FE-03a).
//  - FE-04: 가짜 사용자 데이터(src/auth/fakeUsers.ts)와 전환 장치도 같은 조건이다. 운영 번들에는 /auth/me·login·logout 경로가 있어야 한다.
//  - /dev/check 확인 페이지(src/check/CheckPage.tsx), FE-03c 목록 뷰 예시(/dev/list, src/dev/list/ — 가짜 응답 계층·FE-03d 영업기회 상세 예시 포함)와 가짜 사용자 전환 장치는
//    import.meta.env.DEV || MODE === 'devtools' 일 때만 들어간다. 운영 빌드에서는 상수로 접혀 빠져야 한다.
// 사용: npm run build 마지막 단계. 다른 outDir을 검사하려면 인자로 넘긴다.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(FRONTEND_DIR, process.argv[2] ?? 'dist');

// 개발 전용 모듈에만 있는 문자열
const MARKERS = ['FE-02 확인 페이지', '/dev/check', 'data-dev-only', '개발용 · 가짜 사용자', '/dev/list', '목록 뷰 예시', 'chz-crm-dev-scenario', '응답 시나리오', '__chzDevServer', '입력 화면은 FE-03e에서 만듭니다', '사양 협의 미팅', '/dev/forms', 'chz-crm-dev-form-scenario', '__chzDevFormServer', '폼 응답 시나리오', '폼·모달 예시', '__chzDevApi', '오프라인 개발 세션',
  // FE-04: 가짜 사용자 데이터·전환 코드(src/auth/fakeUsers.ts, AvatarMenu DevUserSwitch). 운영 사용자는 /auth/me 응답뿐이다
  'fake-sales-rep', 'fake-sales-manager', 'fake-admin', 'fake-integration-operator', 'fake-user', '데모 기업(가상)', '지은솔', '한도윤', '서하린', '문재희',
  // V1-FE: 고객사·담당자 가짜 응답 계층(src/dev/customer — 시험·브라우저 확인 전용, 앱 번들에 들어가지 않는다)
  '세림전자', '비공개상사', 'fake.invalid',
  // V6-FE-b: 견적 전이 예시(/dev/quotation-flow)와 가짜 응답 계층(src/dev/quotation) — 개발 전용
  '견적 전이 예시', 'dev/quotation-flow', 'data-dev-quotation', '냉각 설비', '창고 확장',
  // V6-FE-c: 견적 수락 예시(/dev/accept)와 가짜 응답 계층(src/dev/quotation-accept)
  '/dev/accept', '__chzDevAcceptServer', '수락 응답 시나리오', '견적 수락 예시', 'SO-2026-0412', 'CNT-2026-114'];
// 운영 번들에 있어야 하는 것: 실제 세션 경로(없으면 가짜 사용자만 지운 빈 앱일 수 있다)
const REQUIRED = ['/auth/me', '/auth/login', '/auth/logout'];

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
const all = walk(dist)
  .filter((f) => /\.(js|html)$/.test(f))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
for (const r of REQUIRED) if (!all.includes(r)) problems.push(`운영 번들에 실제 세션 경로가 없음: "${r}"`);
if (problems.length) {
  console.error(`✗ 운영 빌드 검사 실패(개발 전용 코드 포함 또는 실제 세션 경로 누락):\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`✓ ${path.relative(FRONTEND_DIR, dist)}: 개발 전용 코드(확인 페이지·목록 뷰 예시·폼 예시·가짜 사용자 데이터·전환) 없음, 실제 세션 경로(/auth/me·login·logout) 있음`);
