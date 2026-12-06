/* global document -- page.evaluate 안의 브라우저 코드가 쓴다(eslint.config.js의 브라우저 전역 목록을 건드리지 않고 이 파일에서만 선언) */
// V4-FE-a 활동 화면 브라우저 확인 — 실제 경로(상세의 활동 탭 4곳 · /activities)를 devtools 모드 빌드로 열어 실제 브라우저(Playwright Chromium)로 본다.
// 백엔드 핸들러는 구현 중이라 `/api/v1/activities*`와 고객·Lead·영업기회 응답은 계약 기준 가짜 응답 계층(src/dev/activity/checkServer.ts)이 준다 —
// 그 파일을 Node용으로 묶어(.compare-tmp/fake-activity) Playwright route에서 호출한다(앱 번들에는 아무것도 들어가지 않는다).
// `/auth/me`는 scripts/mock-auth.mjs. 시각은 고정한다(브라우저 시계 2026-12-01, 가짜 서버 NOW) — 날짜가 바뀌어도 결과가 같다. **실서버 대조가 아니다**.
//
// 사용: npm run activity-check      (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-activity에 빌드)
// 결과: docs/activity-check/summary.md · contrast.md, 스크린샷 docs/screenshots/v4fea-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1440·1100·1024·390 × (고객사·담당자·Lead·영업기회 활동 탭 · /activities · 기록 모달 · 상세 서랍 · 수정 모달):
//     페이지 가로 스크롤 없음, 콘솔 오류·경고 0
//  2. 그려진 값 기준 대비 전수(4.5:1, 승인 예외만 남는지)
//  3. 닫은 뒤 초점 복귀(기록 모달 → `＋ 활동 기록`, 서랍 → 항목, 수정 모달 → 항목)
//  4. 키보드만으로: 탭 → `＋ 활동 기록` → 유형·제목 입력 → 기록 → 새 항목 → 서랍 → 수정 → 저장, 초점 복귀 확인
// 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/activity-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const FIXED_TIME = new Date('2026-12-01T05:00:00Z');
const failures = [];
const fail = (m) => failures.push(m);
const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

async function loadFake() {
  await build({
    root: FRONTEND_DIR,
    configFile: false,
    logLevel: 'warn',
    build: { ssr: 'src/dev/activity/checkServer.ts', outDir: '.compare-tmp/fake-activity', emptyOutDir: true, minify: false, rollupOptions: { output: { entryFileNames: 'fake.mjs', format: 'es' } } },
  });
  return import(pathToFileURL(path.join(FRONTEND_DIR, '.compare-tmp/fake-activity/fake.mjs')).href);
}

/** `/activities`에 더 보기가 보이도록 25건을 더한다(가상 통화) */
function extraActivities(fake) {
  const out = fake.seedActivities();
  for (let i = 1; i <= 22; i += 1) {
    out.push({
      id: `x-${String(i).padStart(2, '0')}`,
      activityType: i % 4 === 0 ? 'NOTE' : 'CALL',
      subject: i % 4 === 0 ? null : `정기 안부 통화 ${i}`,
      body: i % 4 === 0 ? `정기 점검 메모 ${i}` : null,
      durationMin: null,
      occurredAt: new Date(Date.UTC(2026, 9, 1, 5, 0, 0) + i * 86_400_000).toISOString(),
      author: { id: 'u-eunsol', name: '지은솔' },
      account: { id: 'a-0077', accountNumber: 'A-0077', name: '우진어패럴' },
      contact: null,
      lead: null,
      opportunity: null,
      version: 1,
      createdAt: '2026-10-01T01:00:00Z',
      updatedAt: '2026-10-01T01:00:00Z',
    });
  }
  return out;
}

async function newPage(browser, fake, theme, width, consoleMsgs, label, { role = 'SALES_REP', viewer = 'rep', height = 900 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  await ctx.clock.setFixedTime(FIXED_TIME);
  await mockAuth(ctx, { role });
  const server = fake.createCheckServer(viewer, extraActivities(fake));
  await ctx.route(/\/api\/v1\/(opportunities|pipeline-stages|accounts|contacts|leads|lookups|activities|tasks)(\/|\?|$)/, async (route) => {
    const req = route.request();
    const res = await server.fetch(req.url(), { method: req.method(), headers: req.headers(), body: req.postData() ?? undefined });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() });
  });
  await ctx.addInitScript(() => {
    try {
      if (!sessionStorage.getItem('chz-activity-check-init')) {
        sessionStorage.clear();
        sessionStorage.setItem('chz-activity-check-init', '1');
      }
    } catch {
      /* 무시 */
    }
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page, server };
}

async function open(page, base, url, ready) {
  await page.goto(base + url, { waitUntil: 'networkidle' });
  await page.waitForSelector(ready, { timeout: 15000 });
  await page.mouse.move(2, 2);
}

const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
async function scan(page, theme, screen, contrast) {
  const rs = await page.evaluate(contrastInPage);
  for (const r of rs) contrast.push({ theme, screen, ...r });
}
const active = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return { desc: 'body', key: null, action: null, open: null, inLayer: false };
    return {
      desc: `${a.tagName.toLowerCase()}${a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}:${(a.textContent || '').trim().slice(0, 24)}`,
      key: a.getAttribute('data-focus-key'),
      action: a.getAttribute('data-action'),
      open: a.getAttribute('data-activity-open'),
      role: a.getAttribute('role'),
      inLayer: !!a.closest('.c-layer'),
    };
  });

/** Tab으로 `pred(active)`가 될 때까지(최대 n번) — 키보드만으로 도달 */
async function tabTo(page, pred, n = 80) {
  for (let i = 0; i < n; i += 1) {
    const a = await active(page);
    if (pred(a)) return a;
    await page.keyboard.press('Tab');
  }
  const a = await active(page);
  if (pred(a)) return a;
  throw new Error(`Tab ${n}번 안에 도달하지 못함 (마지막 초점 ${a.desc})`);
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, `v4fea-${name}.png`), fullPage: false });
}

async function settled(page) {
  await page.waitForFunction(() => !document.querySelector('.c-layer'), null, { timeout: 8000 });
}

async function main() {
  const fake = await loadFake();
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-activity');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4797, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const consoleMsgs = [];
  const layout = [];
  const contrast = [];
  const focus = [];
  const keyboard = [];

  const ITEM = '[data-activity-id]';
  const SCREENS = [
    { name: '고객사 활동 탭', id: 'account', url: '/accounts/a-0031?tab=activity', ready: ITEM },
    { name: '담당자 활동 탭', id: 'contact', url: '/contacts/c-0001?tab=activity', ready: ITEM },
    { name: 'Lead 활동 탭', id: 'lead', url: '/leads/l-0231?tab=activity', ready: ITEM },
    { name: '영업기회 활동 탭', id: 'opportunity', url: '/opportunities/op-0412?tab=activity', ready: ITEM },
    { name: '활동 기록 화면', id: 'list', url: '/activities', ready: ITEM },
  ];

  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, fake, theme, width, consoleMsgs, label);
        for (const s of SCREENS) {
          await open(page, base, s.url, s.ready);
          const hs = await hScroll(page);
          layout.push({ theme, width, screen: s.name, hScroll: hs });
          if (hs) fail(`${label} ${s.name}: 페이지 가로 스크롤`);
          await scan(page, theme, `${s.name} @${width}`, contrast);
          if (width === 1440 || width === 390) await shot(page, `${s.id}-${theme}-${width}`);
        }

        // /activities: 더 보기 → 필터
        await open(page, base, '/activities', ITEM);
        await page.getByRole('button', { name: '더 보기' }).waitFor();
        await page.getByRole('button', { name: '더 보기' }).click();
        await page.waitForFunction(() => document.querySelectorAll('[data-activity-id]').length > 20);
        layout.push({ theme, width, screen: '활동 기록 화면(더 보기 뒤)', hScroll: await hScroll(page) });
        if (await hScroll(page)) fail(`${label} 활동 기록 화면(더 보기 뒤): 페이지 가로 스크롤`);
        await scan(page, theme, `활동 기록 화면(더 보기 뒤) @${width}`, contrast);
        await page.getByRole('radio', { name: '메모' }).click();
        await page.waitForFunction(() => [...document.querySelectorAll('[data-activity-id]')].every((li) => li.getAttribute('data-type') === 'NOTE'));
        await scan(page, theme, `활동 기록 화면(메모 필터) @${width}`, contrast);

        // 기록 모달 → 서랍 → 수정 모달
        await open(page, base, '/accounts/a-0031?tab=activity', ITEM);
        await page.getByRole('button', { name: '＋ 활동 기록' }).click();
        const dlg = page.getByRole('dialog', { name: '활동을 기록합니다.' });
        await dlg.getByLabel(/제목/).fill('브라우저 확인 통화');
        await dlg.getByLabel('내용').fill('두 줄 이상의 내용도 잘 접힌다.\n둘째 줄');
        await dlg.getByLabel('담당자').selectOption({ label: '김서연 · 구매팀장' });
        layout.push({ theme, width, screen: '기록 모달', hScroll: await hScroll(page) });
        if (await hScroll(page)) fail(`${label} 기록 모달: 페이지 가로 스크롤`);
        await scan(page, theme, `기록 모달 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `form-create-${theme}-${width}`);
        await dlg.getByRole('radio', { name: '메모' }).click();
        await scan(page, theme, `기록 모달(메모) @${width}`, contrast);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: '버리고 닫기' }).click();
        await settled(page);

        await page.locator('[data-activity-open="ac-01"]').click();
        await page.locator('[data-action="edit-activity"]').waitFor();
        layout.push({ theme, width, screen: '상세 서랍', hScroll: await hScroll(page) });
        if (await hScroll(page)) fail(`${label} 상세 서랍: 페이지 가로 스크롤`);
        await scan(page, theme, `상세 서랍 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `drawer-${theme}-${width}`);
        await page.locator('[data-action="edit-activity"]').click();
        await page.getByRole('dialog', { name: '활동을 수정합니다.' }).waitFor();
        layout.push({ theme, width, screen: '수정 모달', hScroll: await hScroll(page) });
        await scan(page, theme, `수정 모달 @${width}`, contrast);
        if (width === 1440 || width === 390) await shot(page, `form-edit-${theme}-${width}`);
        await page.keyboard.press('Escape');
        await settled(page);

        // 보관 고객: 기록 버튼 비활성 + 사유
        await open(page, base, '/accounts/a-0200?tab=activity', '[data-slot="create-blocked"]');
        layout.push({ theme, width, screen: '보관 고객 활동 탭', hScroll: await hScroll(page) });
        await scan(page, theme, `보관 고객 활동 탭 @${width}`, contrast);
        if (width === 1440) await shot(page, `archived-${theme}-${width}`);
        await ctx.close();
      }

      // ---------------------------------------------------------- 3. 초점 복귀 · 4. 키보드만으로
      const label = `${theme}/1440/focus`;
      const { ctx, page } = await newPage(browser, fake, theme, 1440, consoleMsgs, label);
      const note = (name, how, a, expected, ok) => {
        focus.push({ theme, name, how, active: a.desc, expected, ok });
        if (!ok) fail(`${label} 초점 복귀(${name}): ${a.desc} (기대 ${expected})`);
      };
      await open(page, base, '/accounts/a-0031?tab=activity', ITEM);
      // 기록 모달 취소(Esc) → 기록 버튼
      await page.getByRole('button', { name: '＋ 활동 기록' }).focus();
      await page.keyboard.press('Enter');
      await page.getByRole('dialog', { name: '활동을 기록합니다.' }).waitFor();
      await page.keyboard.press('Escape');
      await settled(page);
      let a = await active(page);
      note('기록 모달', 'Esc', a, 'act-create-activity', a.key === 'act-create-activity');
      // 서랍 닫기 → 항목
      await page.locator('[data-activity-open="ac-02"]').focus();
      await page.keyboard.press('Enter');
      await page.locator('[data-action="edit-activity"]').waitFor();
      await page.keyboard.press('Escape');
      await settled(page);
      a = await active(page);
      note('상세 서랍', 'Esc', a, 'activity-ac-02', a.key === 'activity-ac-02');
      await ctx.close();

      const kb = { theme, ok: true, steps: [] };
      const k = await newPage(browser, fake, theme, 1440, consoleMsgs, `${theme}/1440/kbd`);
      const p = k.page;
      try {
        await open(p, base, '/accounts/a-0031', '[role="tab"]');
        // 탭 목록으로: 선택된 탭에 Tab으로 도달 → 방향키로 활동 탭(선택과 동시에 초점)
        await tabTo(p, (x) => x.role === 'tab');
        for (let i = 0; i < 4 && !/활동/.test((await active(p)).desc); i += 1) await p.keyboard.press('ArrowRight');
        if (!/활동/.test((await active(p)).desc)) throw new Error('방향키로 활동 탭에 도달하지 못함');
        kb.steps.push('탭 선택');
        await tabTo(p, (x) => x.action === 'create-activity');
        await p.keyboard.press('Enter');
        await p.getByRole('dialog', { name: '활동을 기록합니다.' }).waitFor();
        kb.steps.push('기록 모달 열림');
        // 유형 → 방향키로 이메일, 제목 입력
        const first = await active(p);
        if (first.role !== 'radio') throw new Error(`모달 첫 초점이 유형이 아님: ${first.desc}`);
        await p.keyboard.press('ArrowRight');
        await tabTo(p, (x) => x.desc.startsWith('input'));
        await p.keyboard.type('키보드로 기록한 이메일');
        await tabTo(p, (x) => x.desc.startsWith('button:기록'));
        await p.keyboard.press('Enter');
        await settled(p);
        a = await active(p);
        if (a.action !== 'create-activity') throw new Error(`기록 뒤 초점이 기록 버튼이 아님: ${a.desc}`);
        kb.steps.push('기록 → 초점 복귀');
        // 새 항목(맨 위) → 서랍 → 수정
        await p.waitForSelector('[data-activity-id="ac-901"]');
        await tabTo(p, (x) => x.open === 'ac-901');
        await p.keyboard.press('Enter');
        await p.waitForSelector('[data-action="edit-activity"]');
        await tabTo(p, (x) => x.action === 'edit-activity');
        await p.keyboard.press('Enter');
        await p.getByRole('dialog', { name: '활동을 수정합니다.' }).waitFor();
        kb.steps.push('서랍 → 수정 모달');
        await p.keyboard.press('Control+A');
        await p.keyboard.type('키보드로 고친 제목');
        await tabTo(p, (x) => x.desc.startsWith('button:저장'));
        await p.keyboard.press('Enter');
        await settled(p);
        a = await active(p);
        if (a.key !== 'activity-ac-901') throw new Error(`수정 뒤 초점이 항목이 아님: ${a.desc}`);
        await p.waitForFunction(() => document.querySelector('[data-activity-id="ac-901"]')?.textContent?.includes('키보드로 고친 제목'));
        kb.steps.push('저장 → 항목으로 초점 복귀');
        await shot(p, `keyboard-done-${theme}-1440`);
      } catch (e) {
        kb.ok = false;
        kb.steps.push(`✗ ${esc(e.message).slice(0, 140)}`);
        fail(`${theme} 키보드만으로: ${e.message}`);
      }
      keyboard.push(kb);
      await k.ctx.close();
    }

    // ------------------------------------------------------------ 결과 문서
    const below = contrast.filter((c) => c.ratio === null || c.ratio < c.need);
    const realFail = below.filter((c) => !c.exception);
    for (const c of realFail) fail(`대비 미달(예외 아님) ${c.theme} ${c.screen}: "${c.text}" ${c.fg}/${c.bg} ${c.ratio}<${c.need} (${c.where})`);
    if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건`);

    const L = ['# V4-FE-a 활동 화면 브라우저 확인', '', '- 실행: `npm run activity-check` (Playwright Chromium, devtools 모드 빌드, 응답은 **계약 기준 가짜 응답 계층** — 실서버 대조 아님, 브라우저 시계는 2026-12-01 고정)', `- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}건 중 미달 ${below.length}건(예외 아닌 것 ${realFail.length}건)`, ''];
    if (failures.length) L.push('## 실패', '', ...failures.map((f) => `- ${esc(f)}`), '');
    L.push('## 폭 × 테마 × 화면 — 페이지 가로 스크롤', '', '| 테마 | 폭 | 화면 | 가로 스크롤 |', '|---|---|---|---|');
    for (const r of layout) L.push(`| ${r.theme} | ${r.width} | ${r.screen} | ${r.hScroll ? '**있음**' : '없음'} |`);
    L.push('', '## 닫은 뒤 초점 복귀', '', '| 테마 | 대상 | 방법 | 초점 | 기대(data-focus-key) | 결과 |', '|---|---|---|---|---|---|');
    for (const f of focus) L.push(`| ${f.theme} | ${esc(f.name)} | ${esc(f.how)} | ${esc(f.active)} | ${esc(f.expected)} | ${f.ok ? '통과' : '**실패**'} |`);
    L.push('', '## 키보드만으로: 탭 → 활동 기록 → 수정', '');
    for (const kbd of keyboard) L.push(`- ${kbd.theme}: ${kbd.ok ? '통과' : '**실패**'} — ${kbd.steps.join(' → ')}`);
    L.push('', '## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${esc(c)}`).join('\n') : '- 오류·경고 0건');
    writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

    const C = ['# V4-FE-a 대비 전수 검사 (그려진 값 기준)', '', `검사 ${contrast.length}건. 기준 4.5:1(24px 이상 또는 18.66px 이상 굵게는 3:1, 장식 글리프 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤(frontend/docs/contrast-exceptions.md).`, ''];
    C.push('## 화면별 요약', '', '| 테마 | 화면 | 검사 | 최소 대비(예외 제외) | 미달 | 예외 아닌 미달 |', '|---|---|---|---|---|---|');
    const keys = [...new Set(contrast.map((c) => `${c.theme}\u0000${c.screen}`))];
    for (const k of keys) {
      const [t, s] = k.split('\u0000');
      const rs = contrast.filter((c) => c.theme === t && c.screen === s);
      const b = rs.filter((c) => c.ratio === null || c.ratio < c.need);
      const min = Math.min(...rs.filter((c) => c.ratio !== null && !c.exception).map((c) => c.ratio));
      C.push(`| ${t} | ${s} | ${rs.length} | ${Number.isFinite(min) ? min : '-'} | ${b.length} | ${b.filter((c) => !c.exception).length} |`);
    }
    C.push('', '## 미달 항목(예외 포함, 같은 글자·색 조합은 한 번만)', '', '| 테마 | 화면 | 글자 | 요소 | 글자색 | 배경 | 크기 | 대비 | 기준 | 판정 |', '|---|---|---|---|---|---|---|---|---|---|');
    const seen = new Set();
    for (const c of below) {
      const key = `${c.theme}|${c.text}|${c.fg}|${c.bg}|${c.exception}`;
      if (seen.has(key)) continue;
      seen.add(key);
      C.push(`| ${c.theme} | ${esc(c.screen)} | ${esc(c.text)} | \`${esc(c.where)}\` | ${c.fg} | ${c.bg} | ${c.size ?? ''} | ${c.ratio} | ${c.need} | ${c.exception ? '예외: ' + c.exception : '**미달**'} |`);
    }
    writeFileSync(path.join(OUT, 'contrast.md'), C.join('\n') + '\n');
    console.log(L.slice(0, 3).join('\n'));
    if (failures.length) {
      console.error(failures.join('\n'));
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await new Promise((r) => server.httpServer.close(r));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
