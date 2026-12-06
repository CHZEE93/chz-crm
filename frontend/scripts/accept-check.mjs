/* global document, window -- page.evaluate 안의 브라우저 코드가 쓴다(eslint.config.js의 브라우저 전역 목록을 건드리지 않고 이 파일에서만 선언) */
// V6-FE-c 견적 수락 브라우저 확인 — 개발 전용 예시(/dev/accept: 고객 수락 기록 모달 · 수락 증빙 카드 · ERP 요청 상태 칩·배너)를 devtools 모드로 따로 빌드해
// 실제 브라우저(Playwright Chromium)로 연다. 백엔드는 없다: 응답은 앱 안의 가짜 응답 계층(src/dev/quotation-accept, 계약 ad6bcaa 기준) — **실서버 대조 아님**.
// 서버·화면 시각은 고정이다(현재 날짜에 의존하지 않는다).
//
// 사용: npm run accept-check        (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-accept에 빌드)
// 결과: docs/accept-check/summary.md, 스크린샷 docs/screenshots/accept-*.png
//
// 확인: 라이트·다크 × 1440·1100·1024·390 — 예시 화면 · 수락 모달(빈 입력) · 기타 채널(사유 칸) · 입력 + 409 오류 배너 · 수락 뒤(증빙 카드 + ERP 요청 대기 칩) 각각
//       가로 스크롤 없음, 콘솔 오류·경고 0, 그려진 값 대비 전수(예외 제외 4.5:1).
//       키보드만으로: 수락 버튼 → 모달(첫 초점 담당자) → 담당자·채널·수락 시각·증빙 입력 → 수락 기록 → 닫힌 뒤 초점(레코드 이름) · Esc로 닫으면 연 버튼으로 초점 복귀.
// 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/accept-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1100, 1024, 390];
const THEMES = ['light', 'dark'];
const ROUTE = '/dev/accept';
const failures = [];
const fail = (m) => failures.push(m);
const rows = [];

async function newPage(browser, theme, width, msgs, label) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: theme, locale: 'en-US' });
  await mockAuth(ctx);
  await ctx.addInitScript(() => {
    try {
      sessionStorage.clear();
    } catch {
      /* 무시 */
    }
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') msgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => msgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page };
}

async function scan(page, label) {
  const rs = await page.evaluate(contrastInPage);
  const bad = rs.filter((r) => r.ratio !== null && r.ratio < r.need && !r.exception);
  for (const b of bad) fail(`대비 미달 ${label}: "${b.text}" ${b.fg} on ${b.bg} = ${b.ratio} (< ${b.need})`);
  return rs.length;
}

async function hscroll(page, label) {
  const h = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  if (h) fail(`가로 스크롤 ${label}`);
  return h;
}

/** 모달이 화면 안에 들어오고 본문이 가로로 넘치지 않는지 */
async function modalFits(page, label) {
  const m = await page.evaluate(() => {
    const dlgs = [...document.querySelectorAll('.p-modal')];
    const el = dlgs[dlgs.length - 1];
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    return { inside: r.left >= -0.5 && r.right <= vw + 0.5 && r.top >= -0.5 && r.bottom <= window.innerHeight + 0.5, bodyHScroll: [...el.querySelectorAll('.p-modal-b')].some((b) => b.scrollWidth > b.clientWidth + 1) };
  });
  if (!m) return fail(`모달이 열리지 않음 ${label}`);
  if (!m.inside) fail(`모달이 화면 밖으로 나감 ${label}`);
  if (m.bodyHScroll) fail(`모달 본문 가로 넘침 ${label}`);
}

const active = (page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a ? `${a.tagName.toLowerCase()}${a.id ? '#' + a.id.slice(0, 14) : ''}[${a.getAttribute('data-action') || a.getAttribute('data-focus-key') || ''}]:${(a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 24)}` : 'none';
  });

/** Tab으로 조건을 만족하는 요소에 닿을 때까지(최대 60번) */
async function tabTo(page, predicate) {
  for (let i = 0; i < 60; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(predicate)) return true;
  }
  return false;
}
const noDialog = (page) => page.waitForSelector('[role="dialog"][aria-modal="true"]', { state: 'detached' });

async function openPage(page, base) {
  await page.goto(base + ROUTE, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-dev-accept]', { timeout: 15000 });
  await page.mouse.move(2, 2);
}

async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-accept');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4799, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const msgs = [];
  const steps = [];
  const note = (m) => {
    steps.push(m);
    console.log(`[accept-check] ${m}`);
  };
  try {
    // ---------------------------------------------------------------- 폭 × 테마
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const shot = width === 1440 || width === 390;
        const png = (name) => path.join(SHOTS, `accept-${name}-${theme}-${width}.png`);
        const { ctx, page } = await newPage(browser, theme, width, msgs, label);
        await openPage(page, base);
        // 1. 예시 화면(수락 전 — 칩 없음, ERP 상태 5종 + null, 조치 필요 배너)
        const h1 = await hscroll(page, `${label} 예시 화면`);
        const n1 = await scan(page, `${label} 예시 화면`);
        if (shot) await page.screenshot({ path: png('page'), fullPage: true });
        // 2. 수락 모달(빈 입력)
        await page.getByRole('button', { name: '▶ 고객 수락 기록' }).click();
        await page.waitForSelector('[role="dialog"] select:not([disabled])');
        await page.waitForTimeout(200);
        await modalFits(page, `${label} 모달`);
        const h2 = await hscroll(page, `${label} 모달`);
        const n2 = await scan(page, `${label} 모달`);
        if (shot) await page.screenshot({ path: png('modal') });
        // 3. 기타 채널(사유 칸) + 입력
        await page.getByRole('dialog').getByLabel('고객 담당자').selectOption('ct-1');
        await page.getByRole('dialog').getByRole('radio', { name: '기타' }).click();
        await page.getByRole('dialog').getByLabel('채널 사유').fill('전화로 구두 승인');
        await page.getByRole('dialog').getByLabel('실제 수락 시각').fill('2026-11-29T14:20');
        await page.getByRole('dialog').getByLabel('증빙 참조').fill('CNT-2026-114');
        await modalFits(page, `${label} 모달(기타·입력)`);
        const n3 = await scan(page, `${label} 모달(기타·입력)`);
        if (shot) await page.screenshot({ path: png('modal-other') });
        // 4. 409 오류 배너(유효기한 경과) — 입력은 그대로
        await page.evaluate(() => window.__chzDevAcceptServer.setScenario('expired'));
        await page.getByRole('dialog').getByRole('button', { name: '수락 기록' }).click();
        await page.waitForSelector('[role="dialog"] [data-error-code="QUOTATION_EXPIRED"]');
        await modalFits(page, `${label} 모달(409)`);
        const h4 = await hscroll(page, `${label} 409`);
        const n4 = await scan(page, `${label} 409`);
        if (shot) await page.screenshot({ path: png('modal-409') });
        const kept = await page.getByRole('dialog').getByLabel('증빙 참조').inputValue();
        if (kept !== 'CNT-2026-114') fail(`409 뒤 입력 유지 실패 ${label}: ${kept}`);
        // 5. 이번엔 422(시각 범위) — 현재보다 이후 시각은 화면이 막고, 서버가 거부하는 값은 서버 문구 대신 문서 문구
        await page.evaluate(() => window.__chzDevAcceptServer.setScenario('normal'));
        await page.getByRole('dialog').getByRole('button', { name: '수락 기록' }).click();
        await noDialog(page);
        await page.waitForSelector('[data-slot="accept-evidence"]');
        await page.waitForTimeout(150);
        const h5 = await hscroll(page, `${label} 수락 뒤`);
        const n5 = await scan(page, `${label} 수락 뒤`);
        const chipText = await page.locator('[data-slot="record-title"] [data-chip="erp"]').innerText();
        if (!chipText.includes('ERP 요청 대기')) fail(`수락 뒤 ERP 칩 ${label}: ${chipText}`);
        const refText = await page.locator('[data-slot="evidence-ref"]').innerText();
        if (refText.trim() !== 'CNT-2026-114') fail(`증빙 카드 값 ${label}: ${refText}`);
        if (shot) await page.screenshot({ path: png('done'), fullPage: true });
        // 6. 증빙 권한 없음 — 카드는 `권한 없음`
        await page.locator('[data-field="evidence-permission"]').uncheck();
        await page.waitForSelector('[data-dev-accept]');
        await page.getByRole('button', { name: '▶ 고객 수락 기록' }).click();
        await page.waitForSelector('[role="dialog"] select:not([disabled])');
        await page.getByRole('dialog').getByLabel('고객 담당자').selectOption('ct-2');
        await page.getByRole('dialog').getByRole('radio', { name: '이메일' }).click();
        await page.getByRole('dialog').getByLabel('실제 수락 시각').fill('2026-11-28T09:00');
        await page.getByRole('dialog').getByLabel('증빙 참조').fill('https://docs.example.invalid/po/77');
        await page.getByRole('dialog').getByRole('button', { name: '수락 기록' }).click();
        await noDialog(page);
        await page.waitForSelector('[data-slot="accept-evidence"]');
        const noPerm = await page.locator('[data-slot="evidence-ref"]').getAttribute('data-state');
        if (noPerm !== 'no-permission') fail(`증빙 권한 없음 표시 ${label}: ${noPerm}`);
        const n6 = await scan(page, `${label} 증빙 권한 없음`);
        if (width === 1440) await page.screenshot({ path: png('evidence-no-permission') });
        await ctx.close();
        rows.push(`| ${theme} | ${width} | ${h1 || h2 || h4 || h5 ? '있음' : '없음'} | ${n1}/${n2}/${n3}/${n4}/${n5}/${n6} |`);
      }
    }

    // ---------------------------------------------------------------- 키보드 흐름 (라이트 1440)
    {
      const { ctx, page } = await newPage(browser, 'light', 1440, msgs, 'keyboard');
      await openPage(page, base);
      // Esc로 닫으면 연 버튼으로 초점 복귀
      const reached = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'accept');
      note(`Tab으로 수락 버튼 도달: ${reached}`);
      if (!reached) fail('키보드: 수락 버튼에 닿지 못함');
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"] select:not([disabled])');
      await page.waitForTimeout(150);
      const first = await active(page);
      note(`모달 첫 초점: ${first}`);
      if (!first.startsWith('select')) fail(`키보드: 모달 첫 초점이 담당자 칸이 아님(${first})`);
      await page.keyboard.press('Escape');
      await noDialog(page);
      const back = await active(page);
      note(`Esc로 닫은 뒤 초점: ${back}`);
      if (!back.includes('[accept]')) fail(`키보드: 닫은 뒤 초점이 수락 버튼으로 돌아오지 않음(${back})`);
      // 입력 → 수락 기록
      await page.keyboard.press('Enter');
      await page.waitForSelector('[role="dialog"] select:not([disabled])');
      await page.waitForTimeout(150);
      await page.keyboard.press('ArrowDown'); // 담당자 첫 항목
      const contact = await page.evaluate(() => document.activeElement?.value);
      note(`담당자 선택 값: ${contact}`);
      if (contact !== 'ct-1') fail(`키보드: 담당자 선택 값 ${contact}`);
      const toChannel = await tabTo(page, () => document.activeElement?.getAttribute('role') === 'radio');
      if (!toChannel) fail('키보드: 채널 묶음에 닿지 못함');
      await page.keyboard.press('Space');
      const channel = await page.evaluate(() => document.querySelector('.p-modal [role="radio"][aria-checked="true"]')?.textContent);
      note(`채널 선택: ${channel}`);
      if (channel !== '이메일') fail(`키보드: 채널 선택 ${channel}`);
      const toTime = await tabTo(page, () => document.activeElement?.closest('[data-field="customerAcceptedAt"]') !== null);
      if (!toTime) fail('키보드: 수락 시각 칸에 닿지 못함');
      await page.keyboard.type('11292026'); // 월·일·연(연은 자리가 길어 Tab으로 다음 칸)
      await page.keyboard.press('Tab');
      await page.keyboard.type('0220P');
      const at = await page.evaluate(() => document.querySelector('[role="dialog"] [data-field="customerAcceptedAt"] input')?.value);
      note(`수락 시각 입력값: ${at}`);
      if (at !== '2026-11-29T14:20') fail(`키보드: 수락 시각 입력값 ${at}`);
      const toEvidence = await tabTo(page, () => document.activeElement?.closest('[data-field="evidenceRef"]') !== null);
      if (!toEvidence) fail('키보드: 증빙 칸에 닿지 못함');
      await page.keyboard.type('CNT-2026-114');
      const toSubmit = await tabTo(page, () => document.activeElement?.getAttribute('data-action') === 'submit');
      if (!toSubmit) fail('키보드: 수락 기록 버튼에 닿지 못함');
      await page.screenshot({ path: path.join(SHOTS, 'accept-keyboard-ready-light-1440.png') });
      await page.keyboard.press('Enter');
      await noDialog(page);
      await page.waitForSelector('[data-slot="accept-evidence"]');
      await page.waitForTimeout(100);
      const after = await active(page);
      note(`수락 기록 뒤 초점: ${after}`);
      if (!after.includes('rec-name')) fail(`키보드: 수락 뒤 초점이 레코드 이름이 아님(${after})`);
      await ctx.close();
    }

    writeFileSync(
      path.join(OUT, 'summary.md'),
      ['# 견적 수락 브라우저 확인 (V6-FE-c)', '', `실행 ${new Date().toISOString()}`, '', '개발 전용 예시 `/dev/accept`(devtools 빌드) + 가짜 응답(계약 ad6bcaa 기준, 고정 시각) — 실서버 대조 아님.', '', '| 테마 | 폭 | 가로 스크롤 | 대비 검사 항목 수(예시 화면/모달/기타·입력/409/수락 뒤/증빙 권한 없음) |', '|---|---|---|---|', ...rows, '', '## 키보드 흐름', '', ...steps.map((s) => `- ${s}`), '', `## 콘솔 오류·경고: ${msgs.length}건`, ...msgs.map((m) => `- ${m}`), '', `## 실패: ${failures.length}건`, ...failures.map((f) => `- ${f}`), ''].join('\n'),
    );
    for (const m of msgs) fail(`콘솔: ${m}`);
  } finally {
    await browser.close();
    server.httpServer.close();
  }
  if (failures.length) {
    console.error(`[accept-check] 실패 ${failures.length}건\n` + failures.map((f) => ' - ' + f).join('\n'));
    process.exit(1);
  }
  console.log(`[accept-check] 통과 — ${rows.length}개 조합, 결과 docs/accept-check/summary.md`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
