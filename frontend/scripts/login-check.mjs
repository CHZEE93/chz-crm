// FE-04 로그인·세션 만료 모달 확인 — devtools 모드로 따로 빌드해(운영 dist는 건드리지 않는다) 실제 브라우저(Playwright Chromium)로 연다.
// 백엔드 대신 Playwright route가 `/api/v1/auth/*`(scripts/mock-auth.mjs)를 답한다. 실제 백엔드 대조는 tests/live-backend.test.ts(ci.sh live).
//
// 사용: npm run login-check
// 결과: docs/login-check/summary.md · contrast.md, 스크린샷 docs/screenshots/login-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1440·390: 로그인 화면(미인증 /accounts → /login), 로그인 실패(401)·계정 잠금(429)·IP 제한(429) 안내, 세션 만료 모달(활동 기록 모달 위)
//     — 콘솔 오류·경고 0, 페이지 가로 스크롤 없음, 그려진 값 기준 대비 전수 검사(4.5:1, 승인 예외만 남는지)
//  2. 키보드만으로 로그인(이메일 초점 → 입력 → Tab → 비밀번호 → Enter) → 원래 가려던 경로로 복귀
//  3. 세션 만료: 입력 중이던 내용 유지, 초점이 비밀번호 칸, 키보드로 재로그인 → 모달 닫힘·입력 유지·초점 복귀, 원 요청 자동 재전송 없음
//  4. 로그인 화면(.p-app 밖)에도 대비 보정 규칙이 적용되는지(오류 글자·링크색)
// 실패(콘솔 오류·가로 스크롤·예외 아닌 대비 미달·초점·키보드 실패)가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { jsonResponse, mockAuth, problem } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/login-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 390];
const THEMES = ['light', 'dark'];
const FORMS = '/dev/forms';
// 검사용 가짜 비밀번호(저장소·로그에 남겨도 되는 값이 아니라 이 스크립트 안에서만 쓰는 임의 문자열)
const PASSWORD = 'check-only-pw-1';

const failures = [];
const fail = (m) => failures.push(m);
const consoleMsgs = [];
const contrast = [];
const rows = [];

async function newPage(browser, theme, width, label, auth = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: theme });
  const state = await mockAuth(ctx, auth);
  const probe = { status: 401, calls: 0 };
  await ctx.route('**/api/v1/probe', (route) => {
    probe.calls += 1;
    return route.fulfill(jsonResponse(probe.status, problem(probe.status, 'SESSION_EXPIRED', '세션이 만료되었습니다.')));
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    // 모의 응답의 4xx는 브라우저가 자원 오류로 콘솔에 남긴다(의도한 401·429) — 앱 오류가 아니다
    if (/Failed to load resource: the server responded with a status of (401|429)/.test(m.text())) return;
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page, state, probe };
}

const scan = async (page, theme, screen) => {
  const rs = await page.evaluate(contrastInPage);
  for (const r of rs) contrast.push({ theme, screen, ...r });
};
const shot = (page, name, width, theme) => page.screenshot({ path: path.join(SHOTS, `login-${name}-${width}-${theme}.png`) });
const noHScroll = async (page, label) => {
  if (await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)) fail(`${label}: 페이지 가로 스크롤`);
};
const active = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a && a !== document.body ? { tag: a.tagName.toLowerCase(), type: a.getAttribute('type'), label: a.id ? document.querySelector(`label[for="${a.id}"]`)?.textContent ?? '' : a.textContent?.trim().slice(0, 20), inLayer: !!a.closest('.c-layer') } : { tag: 'body' };
  });
const row = (screen, theme, width, ok, note = '') => rows.push({ screen, theme, width, ok, note });

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-login');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4796, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  try {
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;

        // ---------------------------------------------- 1·2. 로그인 화면, 실패 안내, 키보드 로그인
        {
          const { ctx, page, state } = await newPage(browser, theme, width, label, {});
          state.authenticated = false;
          await page.goto(`${base}/accounts?x=1`, { waitUntil: 'networkidle' });
          await page.waitForSelector('[data-slot="login-form"]');
          if (new URL(page.url()).pathname !== '/login') fail(`${label} 미인증 /accounts가 /login으로 가지 않음: ${page.url()}`);
          await noHScroll(page, `${label} 로그인`);
          await scan(page, theme, `로그인 ${width}`);
          await shot(page, 'page', width, theme);
          // FE-05: 로그인 전에도 화면 테마 3선택지(ThemeSetting) — 바꾸면 저장되고, 바꾼 테마에서 다시 대비를 잰다
          {
            const grp = page.getByRole('radiogroup', { name: '화면 테마' });
            const names = await grp.locator('[role=radio]').allInnerTexts();
            if (JSON.stringify(names) !== JSON.stringify(['시스템 설정 따름', '라이트', '다크'])) fail(`${label} 로그인 화면 테마 선택지: ${names}`);
            const other = theme === 'dark' ? '라이트' : '다크';
            await grp.getByRole('radio', { name: other, exact: true }).click();
            const got = await page.evaluate(() => [document.documentElement.dataset.theme, localStorage.getItem('chz-crm-theme')]);
            if (got[0] !== (theme === 'dark' ? 'light' : 'dark') || got[1] !== (theme === 'dark' ? 'light' : 'dark')) fail(`${label} 로그인 화면 테마 전환/저장: ${got}`);
            await noHScroll(page, `${label} 로그인(테마 전환 뒤)`);
            await scan(page, got[0], `로그인 ${width} (화면에서 ${other}로 전환)`);
            await grp.getByRole('radio', { name: '시스템 설정 따름', exact: true }).click();
            await page.getByLabel('이메일').focus();
          }
          const a0 = await active(page);
          if (!(a0.tag === 'input' && a0.type === 'email')) fail(`${label} 로그인 화면 첫 초점이 이메일 칸이 아님: ${JSON.stringify(a0)}`);
          const btn = page.getByRole('button', { name: '로그인', exact: true });
          if (!(await btn.isDisabled())) fail(`${label} 빈 입력인데 로그인 버튼이 비활성이 아님`);

          // 실패 3종: 이메일은 남고 비밀번호는 비워지며 안내가 보인다
          const modes = [
            ['bad', '이메일 또는 비밀번호가 올바르지 않습니다.', 'fail-401'],
            ['lock', '로그인 시도가 많아 잠시 잠겼습니다.', 'fail-lock'],
            ['ip', '요청이 많습니다. 잠시 후 다시 시도하세요.', 'fail-ip'],
          ];
          for (const [mode, text, shotName] of modes) {
            state.loginMode = mode;
            const email = page.getByLabel('이메일');
            await email.fill('rep@example.invalid');
            await page.getByLabel('비밀번호').fill(PASSWORD);
            await page.keyboard.press('Enter');
            await page.waitForSelector('[data-slot="form-banner"]');
            const banner = (await page.locator('[data-slot="form-banner"]').innerText()).replace(/\s+/g, ' ');
            if (!banner.includes(text)) fail(`${label} ${mode}: 안내 문구가 다름 — ${banner}`);
            if (mode !== 'bad' && !(await page.locator('[data-slot="login-retry"]').innerText()).includes('45초')) fail(`${label} ${mode}: 남은 시간 표시 없음`);
            if (/20회|1분/.test(banner)) fail(`${label} ${mode}: 문구에 수치 고정`);
            if ((await page.getByLabel('비밀번호').inputValue()) !== '') fail(`${label} ${mode}: 실패 뒤 비밀번호가 비워지지 않음`);
            if ((await page.getByLabel('이메일').inputValue()) !== 'rep@example.invalid') fail(`${label} ${mode}: 이메일이 유지되지 않음`);
            const f = await active(page);
            if (!(await page.evaluate(() => document.activeElement?.getAttribute('data-slot') === 'form-banner'))) fail(`${label} ${mode}: 오류 뒤 초점이 안내 배너가 아님 — ${JSON.stringify(f)}`);
            await noHScroll(page, `${label} ${mode}`);
            await scan(page, theme, `로그인 실패(${mode}) ${width}`);
            await shot(page, shotName, width, theme);
            row(`로그인 ${mode}`, theme, width, true, banner.slice(0, 60));
          }

          // 키보드만으로 로그인: 이메일에서 시작 → Tab → 비밀번호 → Enter
          state.loginMode = 'ok';
          await page.getByLabel('이메일').focus();
          await page.keyboard.press('Control+A');
          await page.keyboard.type('rep@example.invalid');
          await page.keyboard.press('Tab');
          const a1 = await active(page);
          if (!(a1.tag === 'input' && a1.type === 'password')) fail(`${label} Tab 뒤 초점이 비밀번호 칸이 아님: ${JSON.stringify(a1)}`);
          await page.keyboard.type(PASSWORD);
          await page.keyboard.press('Enter');
          await page.waitForSelector('nav[aria-label="주 메뉴"]');
          const after = new URL(page.url());
          if (after.pathname + after.search !== '/accounts?x=1') fail(`${label} 로그인 뒤 원래 경로로 돌아오지 않음: ${after.pathname}${after.search}`);
          row('키보드만으로 로그인 → 원래 경로 복귀', theme, width, after.pathname + after.search === '/accounts?x=1', after.pathname + after.search);
          await ctx.close();
        }

        // ---------------------------------------------- 3. 세션 만료 모달 (활동 기록 모달 위, 입력 유지)
        {
          const { ctx, page, probe } = await newPage(browser, theme, width, `${label}/expired`, {});
          await page.goto(base + FORMS, { waitUntil: 'networkidle' });
          await page.waitForSelector('[data-dev-forms]', { timeout: 15000 });
          await page.getByRole('button', { name: '활동 기록', exact: true }).click();
          await page.waitForSelector('.p-modal');
          const title = page.getByLabel('제목', { exact: true });
          await title.fill('요구 사양 확인');
          await page.evaluate(() => window.__chzDevApi.get('/probe').catch(() => {}));
          const dialog = page.getByRole('dialog', { name: '로그인이 필요합니다. 다시 로그인해주세요.' });
          await dialog.waitFor();
          await page.mouse.move(2, 2);
          const f1 = await active(page);
          if (!(f1.tag === 'input' && f1.type === 'password' && f1.inLayer)) fail(`${label} 만료 모달 첫 초점이 비밀번호 칸이 아님: ${JSON.stringify(f1)}`);
          if ((await dialog.getByLabel('이메일').inputValue()) !== 'sales_rep@example.invalid') fail(`${label} 만료 모달에 이메일이 채워지지 않음`);
          if (new URL(page.url()).pathname !== FORMS) fail(`${label} 만료 뒤 경로가 바뀜: ${page.url()}`);
          if ((await title.inputValue()) !== '요구 사양 확인') fail(`${label} 만료 모달이 뜬 뒤 입력이 사라짐`);
          // 모달이 화면 안, 본문 가로 넘침 없음
          const box = await dialog.boundingBox();
          const vw = await page.evaluate(() => window.innerWidth);
          if (!box || box.x < -0.5 || box.x + box.width > vw + 0.5) fail(`${label} 만료 모달이 화면을 벗어남: ${JSON.stringify(box)}`);
          await noHScroll(page, `${label} 만료 모달`);
          if ((await dialog.getByRole('radiogroup', { name: '화면 테마' }).count()) !== 0) fail(`${label} 세션 만료 모달에 테마 선택이 있음`);
          await scan(page, theme, `세션 만료 모달 ${width}`);
          await shot(page, 'expired', width, theme);
          // Esc로 닫히지 않는다
          await page.keyboard.press('Escape');
          if (!(await dialog.isVisible())) fail(`${label} Esc로 만료 모달이 닫힘`);
          // 키보드로 재로그인
          await page.keyboard.type(PASSWORD);
          await page.keyboard.press('Enter');
          await dialog.waitFor({ state: 'detached' });
          if ((await title.inputValue()) !== '요구 사양 확인') fail(`${label} 재로그인 뒤 입력이 사라짐`);
          const f2 = await active(page);
          if (!(f2.tag === 'input' && f2.label.startsWith('제목'))) fail(`${label} 재로그인 뒤 초점이 열기 전 칸(제목)으로 돌아오지 않음: ${JSON.stringify(f2)}`);
          if (probe.calls !== 1) fail(`${label} 원 요청이 자동 재전송됨(호출 ${probe.calls}회)`);
          row('세션 만료 → 모달 → 키보드 재로그인 → 입력·초점 유지', theme, width, true, `probe ${probe.calls}회`);
          await ctx.close();
        }
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }

  // 대비: 승인 예외(비활성 컨트롤·Primary 버튼 글자·placeholder 등)만 남아야 한다
  const bad = contrast.filter((r) => !r.exception && r.ratio !== null && r.ratio < r.need);
  for (const r of bad) fail(`대비 미달 ${r.theme}/${r.screen}: ${String(r.text).slice(0, 30)} ${r.fg} on ${r.bg} = ${r.ratio} (필요 ${r.need})`);
  for (const m of consoleMsgs) fail(`콘솔: ${m}`);

  const exceptions = new Map();
  for (const r of contrast.filter((x) => x.exception)) exceptions.set(r.exception, (exceptions.get(r.exception) ?? 0) + 1);
  const md = [
    '# FE-04 로그인·세션 만료 확인',
    '',
    `- 실행 ${new Date().toISOString()} · Chromium ${chromium.name()} · 라이트·다크 × 1440·390 · 모의 응답(scripts/mock-auth.mjs)`,
    `- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}개 텍스트 중 미달(예외 제외) ${bad.length}건`,
    '',
    '## 흐름',
    '',
    '| 화면 | 테마 | 폭 | 결과 | 비고 |',
    '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.screen} | ${r.theme} | ${r.width} | ${r.ok ? '통과' : '실패'} | ${r.note.replace(/\|/g, '/')} |`),
    '',
    '## 승인 예외(대비)',
    '',
    ...(exceptions.size ? [...exceptions].map(([k, n]) => `- ${k}: ${n}개`) : ['- 없음']),
    '',
    ...(failures.length ? ['## 실패', '', ...failures.map((f) => `- ${f}`)] : []),
  ].join('\n');
  writeFileSync(path.join(OUT, 'summary.md'), md + '\n');
  writeFileSync(
    path.join(OUT, 'contrast.md'),
    ['# 대비 전수 검사 (그려진 값 기준)', '', '| 테마 | 화면 | 글자 | 글자색 | 배경 | 비율 | 예외 |', '|---|---|---|---|---|---|---|', ...contrast.map((r) => `| ${r.theme} | ${r.screen} | ${String(r.text ?? '').slice(0, 24).replace(/\|/g, '/')} | ${r.fg} | ${r.bg} | ${r.ratio} | ${r.exception ?? ''} |`)].join('\n') + '\n',
  );
  if (failures.length) {
    console.error(`✗ login-check 실패 ${failures.length}건\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`✓ login-check 통과 — ${rows.length}개 흐름, 대비 ${contrast.length}개 텍스트, 콘솔 오류 0 (docs/login-check/summary.md)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
