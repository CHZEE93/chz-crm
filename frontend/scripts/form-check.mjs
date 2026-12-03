// FE-03e 폼·모달 확인 — 개발 전용 예시(/dev/forms, FE-03d 상세의 활동 기록·실패 처리·고객 수락 기록)를 devtools 모드로 따로 빌드해 실제 브라우저(Playwright Chromium)로 연다.
//
// 사용: npm run form-check          (운영 빌드 dist는 건드리지 않는다 — .compare-tmp/dist-forms에 빌드)
// 결과: docs/form-check/summary.md · contrast.md · mockup-compare.md, 스크린샷 docs/screenshots/form-*.png
//
// 확인하는 것
//  1. 라이트·다크 × 1440·1024·390: 활동 기록·고객 수락 기록·실패 처리 다이얼로그·Lead 전환(wide 분할)·변경 확인(2단)·콤보박스 목록·오류 상태(422·409·412)를 열어
//     콘솔 오류·경고 0, 페이지 가로 스크롤 없음, 모달이 화면 안에 들어오고 본문이 가로로 넘치지 않음
//  2. 그려진 값 기준 대비 전수 검사(4.5:1, 승인 예외만 남는지) — 위 화면 전부
//  3. 키보드만으로 열기 → 입력 → 오류 → 수정 → 제출, 닫은 뒤 초점 복귀(Esc·취소·제출 성공), 초점 가둠, 딤 클릭 규칙(입력이 있으면 안 닫힘)
//  4. FE-03d 영업기회 상세 연결: 헤더 `활동 기록`·`고객 수락 기록`, 진행 바 `실패 처리`가 같은 모달을 열고 닫으면 연 버튼으로 초점
//  5. 목업(opportunity-detail.html 활동 기록 모달·quotation.html 수락 모달·사유 확인)과 계산 스타일 대조
// 실패(가로 스크롤·콘솔 오류·예외 아닌 대비 미달·초점·키보드·배치 실패)가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { contrastInPage } from './contrast-in-page.mjs';
import { mockAuth } from './mock-auth.mjs';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MOCKUPS = path.resolve(FRONTEND_DIR, '../mockups');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
const OUT = path.join(FRONTEND_DIR, 'docs/form-check');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(OUT, { recursive: true });

const WIDTHS = [1440, 1024, 390];
const THEMES = ['light', 'dark'];
const FORMS = '/dev/forms';
const DETAIL = '/dev/list/opportunities/OP-0412';

const failures = [];
const fail = (msg) => failures.push(msg);
const consoleMsgs = [];
const contrast = [];
const layout = [];
const flows = [];

async function newPage(browser, theme, width, label, height = 860) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  await mockAuth(ctx);
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`${label} [${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`${label} [pageerror] ${e.message}`));
  return { ctx, page };
}

const scan = async (page, theme, screen) => {
  const rs = await page.evaluate(contrastInPage);
  for (const r of rs) contrast.push({ theme, screen, ...r });
};
const shot = (page, name, width, theme) => page.screenshot({ path: path.join(SHOTS, `form-${name}-${width}-${theme}.png`) });
const setScenario = (page, s) => page.evaluate((v) => window.__chzDevFormServer.setScenario(v), s);
const sleep = (page, ms = 150) => page.waitForTimeout(ms);

async function openForms(page, base) {
  await page.goto(base + FORMS, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-dev-forms]', { timeout: 15000 });
  await page.evaluate(() => window.__chzDevFormServer?.reset());
  await page.mouse.move(2, 2);
}

async function active(page) {
  return page.evaluate(() => {
    const a = document.activeElement;
    if (!a || a === document.body) return { desc: 'body', key: null, inLayer: false };
    return { desc: `${a.tagName.toLowerCase()}${a.getAttribute('aria-label') ? `[${a.getAttribute('aria-label')}]` : ''}${a.id ? '#' + a.id.slice(0, 12) : ''}:${(a.textContent || '').trim().slice(0, 16)}`, key: a.getAttribute('data-focus-key'), action: a.getAttribute('data-action'), inLayer: !!a.closest('.c-layer'), invalid: a.getAttribute('aria-invalid') };
  });
}

/** 모달 배치: 화면 안, 본문 가로 넘침 없음, 맨 위 레이어 폭 */
function measureModal() {
  const dlgs = [...document.querySelectorAll('.p-modal')];
  const m = dlgs[dlgs.length - 1];
  if (!m) return null;
  const r = m.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const bodies = [...m.querySelectorAll('.p-modal-b')];
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    w: Math.round(r.width),
    h: Math.round(r.height),
    inside: r.left >= -0.5 && r.right <= vw + 0.5 && r.top >= -0.5 && r.bottom <= vh + 0.5,
    bodyHScroll: bodies.some((b) => b.scrollWidth > b.clientWidth + 1),
    pageHScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    split: !!m.querySelector('.p-modal-split'),
    splitCols: m.querySelector('.p-modal-split') ? getComputedStyle(m.querySelector('.p-modal-split')).gridTemplateColumns : null,
    layers: document.querySelectorAll('.c-layer[role="dialog"]').length,
  };
}

async function checkModal(page, theme, width, name, expectW) {
  const m = await page.evaluate(measureModal);
  layout.push({ theme, width, name, ...m });
  const tag = `${theme}/${width} ${name}`;
  if (!m) return fail(`${tag}: 모달이 열리지 않음`);
  if (!m.inside) fail(`${tag}: 모달이 화면 밖으로 나감 ${JSON.stringify(m)}`);
  if (m.bodyHScroll) fail(`${tag}: 모달 본문이 가로로 넘침`);
  if (m.pageHScroll) fail(`${tag}: 페이지 가로 스크롤`);
  if (expectW && width >= expectW + 32 && m.w !== expectW) fail(`${tag}: 폭 ${m.w} (기대 ${expectW})`);
  await scan(page, theme, `${name} ${width}`);
}

// ---------------------------------------------------------------- 목업 대조
const MODAL_COMPARE = [
  ['딤', '.p-overlay', ['position', 'z-index', 'background-color', 'display', 'padding-left']],
  ['모달', '.p-modal', ['width', 'background-color', 'border-top-left-radius', 'box-shadow', 'display', 'flex-direction', 'overflow-x', 'max-height']],
  ['머리', '.p-modal-h', ['display', 'gap', 'padding-top', 'padding-left', 'padding-right', 'padding-bottom']],
  ['제목', '.p-modal-h h2', ['font-size', 'font-weight', 'color', 'margin-top', 'flex-grow']],
  ['✕ 버튼', '.p-modal-h .p-btn.icon', ['width', 'height', 'color', 'background-color', 'border-top-color']],
  ['본문', '.p-modal-b', ['padding-top', 'padding-left', 'padding-right', 'padding-bottom', 'display', 'row-gap', 'overflow-y']],
  ['필드', '.p-modal-b .p-field', ['display', 'row-gap']],
  ['라벨', '.p-modal-b .p-field > label, .p-modal-b .p-field > .p-label', ['font-size', 'font-weight', 'color']],
  ['입력', '.p-modal-b .p-input:not(textarea)', ['height', 'font-size', 'color', 'background-color', 'border-top-color', 'border-top-left-radius', 'padding-left']],
  ['셀렉트', '.p-modal-b .p-select', ['height', 'font-size', 'color', 'background-color', 'border-top-color', 'padding-left']],
  ['세그먼트', '.p-modal-b .p-seg', ['display', 'background-color', 'border-top-left-radius', 'padding-top', 'gap']],
  ['세그먼트 선택', '.p-modal-b .p-seg button[aria-checked="true"]', ['height', 'font-weight', 'color', 'background-color', 'border-top-left-radius', 'padding-left']],
  ['도움말', '.p-modal-b .p-hint', ['font-size', 'color']],
  ['푸터', '.p-modal-f', ['display', 'gap', 'align-items', 'padding-top', 'padding-left', 'padding-right', 'padding-bottom']],
  ['취소 버튼', '.p-modal-f .p-btn.ghost', ['height', 'font-weight', 'color', 'background-color', 'border-top-color', 'padding-left']],
  ['주 버튼(비활성)', '.p-modal-f .p-btn.strong', ['height', 'font-weight', 'color', 'background-color', 'border-top-color', 'padding-left', 'cursor']],
];
const BOX_COMPARE = [['기준값 박스', '.p-box', ['background-color', 'border-top-left-radius', 'padding-top', 'padding-left']]];

function measureStyles(spec) {
  const out = {};
  for (const [name, sel, props] of spec) {
    const el = [...document.querySelectorAll(sel)].find((e) => e.closest('.p-overlay:not([hidden])') && e.getClientRects().length);
    if (!el) {
      out[name] = null;
      continue;
    }
    const cs = getComputedStyle(el);
    out[name] = Object.fromEntries(props.map((p) => [p, cs.getPropertyValue(p)]));
  }
  return out;
}

function staticServer(dir) {
  return new Promise((resolve) => {
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };
    const server = createServer((req, res) => {
      const p = path.join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (!p.startsWith(dir) || !existsSync(p)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'Content-Type': types[path.extname(p)] ?? 'application/octet-stream' });
      res.end(readFileSync(p));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ---------------------------------------------------------------- main
async function main() {
  const outDir = path.join(FRONTEND_DIR, '.compare-tmp/dist-forms');
  await build({ root: FRONTEND_DIR, mode: 'devtools', logLevel: 'warn', build: { outDir, emptyOutDir: true } });
  const server = await preview({ root: FRONTEND_DIR, build: { outDir }, preview: { port: 4795, strictPort: false, open: false }, logLevel: 'silent' });
  const base = server.resolvedUrls.local[0].replace(/\/$/, '');
  const browser = await chromium.launch();
  const compare = [];
  try {
    // ------------------------------------------------ 1·2. 폭 × 테마
    for (const theme of THEMES) {
      for (const width of WIDTHS) {
        const label = `${theme}/${width}`;
        const { ctx, page } = await newPage(browser, theme, width, label);
        await openForms(page, base);
        const h = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
        if (h) fail(`${label} /dev/forms: 페이지 가로 스크롤`);
        await scan(page, theme, `예시 화면 ${width}`);
        if (width === 1440) await shot(page, 'page', width, theme);

        // 활동 기록 — 기본 / 후속 Task / 422 오류
        await page.getByRole('button', { name: '활동 기록', exact: true }).click();
        await page.waitForSelector('.p-modal');
        await checkModal(page, theme, width, '활동 기록 모달', 520);
        await shot(page, 'activity', width, theme);
        await page.getByLabel('제목', { exact: true }).fill('요구 사양 확인');
        await page.getByLabel('후속 Task 만들기').check();
        await checkModal(page, theme, width, '활동 기록 모달(후속 Task 켬)', 520);
        await page.getByLabel('후속 Task 만들기').uncheck();
        await setScenario(page, 'validation');
        await page.locator('.p-modal [data-action="submit"]').click();
        await page.waitForSelector('[data-slot="form-banner"]');
        await checkModal(page, theme, width, '활동 기록 모달(422 오류)', 520);
        await shot(page, 'activity-error', width, theme);
        const inv = await active(page);
        if (inv.invalid !== 'true') fail(`${label} 422 뒤 초점이 첫 오류 칸이 아님: ${JSON.stringify(inv)}`);
        // 변경 확인(2단)
        await page.keyboard.press('Escape');
        await page.waitForSelector('[role="dialog"].confirm');
        await checkModal(page, theme, width, '변경 확인(2단 겹침)', 360);
        if (width === 1440) await shot(page, 'discard', width, theme);
        await page.getByRole('button', { name: '버리고 닫기' }).click();
        await sleep(page);
        await setScenario(page, 'normal');

        // 고객 수락 기록 — 기본 / 기타 채널 / 409
        await page.getByRole('button', { name: '고객 수락 기록', exact: true }).click();
        await page.waitForSelector('.p-modal');
        await checkModal(page, theme, width, '고객 수락 기록 모달', 520);
        await shot(page, 'accept', width, theme);
        await page.getByRole('radio', { name: '기타' }).click();
        await checkModal(page, theme, width, '고객 수락 기록(기타 채널)', 520);
        await page.getByLabel('고객 담당자').selectOption('C-01');
        await page.getByLabel('기타 채널 사유').fill('전화 구두');
        await page.getByLabel('증빙 참조').fill('PO-2026-1129-07');
        await setScenario(page, 'conflict409');
        await page.locator('.p-modal [data-action="submit"]').click();
        await page.waitForSelector('[data-slot="form-banner"]');
        await checkModal(page, theme, width, '고객 수락 기록(409)', 520);
        if (width === 1440) await shot(page, 'accept-409', width, theme);
        await page.keyboard.press('Escape'); // 변경 있음 → 확인
        await page.getByRole('button', { name: '버리고 닫기' }).click();
        await sleep(page);
        await setScenario(page, 'normal');

        // 실패 처리 다이얼로그 — 기본 / 기타 / 412
        await page.getByRole('button', { name: '실패 처리 (유효한 견적 있음)' }).click();
        await page.waitForSelector('.p-modal.confirm');
        await checkModal(page, theme, width, '실패 처리 다이얼로그', 360);
        await shot(page, 'fail', width, theme);
        await page.getByLabel('견적 철회 사유').fill('고객 요청으로 철회');
        await page.getByLabel('기회 실패 사유').selectOption('OTHER');
        await checkModal(page, theme, width, '실패 처리(기타 — 메모 필수)', 360);
        await page.getByLabel('메모').fill('내부 사정으로 중단');
        await setScenario(page, 'version412');
        await page.locator('.p-modal [data-action="submit"]').click();
        await page.waitForSelector('[data-slot="form-banner"]');
        await checkModal(page, theme, width, '실패 처리(412)', 360);
        if (width === 1440) await shot(page, 'fail-412', width, theme);
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: '버리고 닫기' }).click();
        await sleep(page);
        await setScenario(page, 'normal');

        // Lead 전환 wide 분할 + 콤보박스
        await page.getByRole('button', { name: 'Lead 전환 (wide 분할)' }).click();
        await page.waitForSelector('.p-modal.wide');
        await checkModal(page, theme, width, 'Lead 전환 wide 분할 모달', 860);
        const lay = layout[layout.length - 1];
        if (width >= 892 && !(lay.split && /^260px /.test(lay.splitCols ?? ''))) fail(`${label} wide 분할 열: ${lay.splitCols}`);
        if (width <= 720 && lay.splitCols && lay.splitCols.split(' ').length !== 1) fail(`${label} 좁은 화면에서 분할이 한 열이 아님: ${lay.splitCols}`);
        await shot(page, 'convert', width, theme);
        await page.getByRole('radio', { name: '기존 고객사 연결' }).click();
        const combo = page.getByRole('combobox', { name: '기존 고객사' });
        await combo.focus();
        await page.keyboard.press('ArrowDown');
        await page.waitForSelector('[role="option"]');
        await checkModal(page, theme, width, 'Lead 전환(콤보박스 목록 열림)', 860);
        if (width === 1440) await shot(page, 'combobox', width, theme);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        const comboVal = await combo.inputValue();
        if (!comboVal) fail(`${label} 콤보박스 Enter 선택이 입력에 반영되지 않음`);
        await page.keyboard.press('Escape'); // 변경 있음
        await page.getByRole('button', { name: '버리고 닫기' }).click();
        await sleep(page);

        // 품목 행 입력: Decimal 입력 제한 · 배열 경로 422
        const q0 = page.getByLabel('품목 1 수량');
        await q0.fill('');
        await q0.pressSequentially('12.34567');
        const typed = await q0.inputValue();
        if (typed !== '12.3456') fail(`${label} Decimal 소수 자릿수 제한: 입력값 ${typed} (기대 12.3456)`);
        await page.getByLabel('품목 1 단가').fill('1000');
        await page.getByLabel('품목 2 수량').fill('1');
        await page.getByLabel('품목 2 단가').fill('500');
        await q0.fill('');
        await q0.pressSequentially('2');
        await setScenario(page, 'validation');
        await page.getByRole('button', { name: '저장', exact: true }).click();
        await page.waitForSelector('[data-slot="form-banner"]');
        await sleep(page);
        await scan(page, theme, `품목 행 입력(배열 경로 422) ${width}`);
        const af = await active(page);
        if (af.invalid !== 'true') fail(`${label} 배열 경로 422 뒤 초점이 첫 오류 칸이 아님: ${JSON.stringify(af)}`);
        if (width === 1440) await shot(page, 'lines-error', width, theme);
        await ctx.close();
      }
    }

    // ------------------------------------------------ 3. 키보드만으로 열기 → 입력 → 오류 → 수정 → 제출
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, `${theme}/kbd`);
      await openForms(page, base);
      const steps = [];
      let ok = true;
      const expect = (cond, msg) => {
        steps.push(`${cond ? '✓' : '✗'} ${msg}`);
        if (!cond) {
          ok = false;
          fail(`${theme} 키보드 흐름: ${msg}`);
        }
      };
      await page.locator('[data-focus-key="open-activity"]').focus();
      await page.keyboard.press('Enter');
      await page.waitForSelector('.p-modal');
      let a = await active(page);
      expect(a.inLayer && a.desc.startsWith('button') && a.desc.includes('통화'), `열면 첫 입력 칸(유형 세그먼트)에 초점 — ${a.desc}`);
      // 초점 가둠: 30번 Tab해도 모달 안
      let stayed = true;
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press('Tab');
        if (!(await active(page)).inLayer) stayed = false;
      }
      expect(stayed, 'Tab 30번 — 초점이 모달 밖으로 나가지 않음');
      // 제목 칸으로 이동해 입력(라벨로 찾아 초점은 키보드로 맞춘다)
      await page.getByLabel('제목', { exact: true }).focus();
      await page.keyboard.type('요구 사양 확인');
      await setScenario(page, 'validation');
      await page.keyboard.press('Enter'); // Enter = 제출
      await page.waitForSelector('[data-slot="form-banner"]');
      await sleep(page);
      a = await active(page);
      expect(a.invalid === 'true' && a.desc.startsWith('input'), `422 → 첫 오류 칸에 초점 — ${a.desc}`);
      const summary = await page.locator('[data-slot="form-banner"]').innerText();
      expect(/3개 항목을 확인해주세요\./.test(summary), `상단 요약 — ${summary.split('\n')[0]}`);
      await setScenario(page, 'normal');
      await page.keyboard.type('!'); // 수정
      await page.keyboard.press('Enter');
      await page.waitForSelector('.p-modal', { state: 'detached', timeout: 5000 });
      await sleep(page, 250);
      a = await active(page);
      expect(a.key === 'open-activity', `제출 성공 → 모달 닫힘, 초점이 연 버튼으로 — ${a.desc} (${a.key})`);
      const toast = await page.locator('.p-toast').innerText().catch(() => '');
      expect(toast.includes('활동을 기록했습니다.'), `토스트 — ${toast}`);
      // 입력 없이 Esc → 바로 닫힘 + 복귀
      await page.keyboard.press('Enter');
      await page.waitForSelector('.p-modal');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.p-modal', { state: 'detached' });
      a = await active(page);
      expect(a.key === 'open-activity', `입력 없는 Esc → 닫힘, 초점 복귀 — ${a.key}`);
      // 입력이 있으면: 딤 클릭으로 안 닫힘, Esc → 변경 확인, 계속 입력 → 입력하던 칸으로
      await page.keyboard.press('Enter');
      await page.waitForSelector('.p-modal');
      await page.getByLabel('제목', { exact: true }).fill('입력 중');
      await page.mouse.click(8, 8);
      await sleep(page);
      expect((await page.locator('.p-modal').count()) === 1, '입력이 있는 모달은 딤(바깥) 클릭으로 닫히지 않음');
      await page.getByLabel('제목', { exact: true }).focus();
      await page.keyboard.press('Escape');
      await page.waitForSelector('.p-modal.confirm');
      expect((await page.locator('.c-layer[role="dialog"]').count()) === 2, 'Esc → 변경 확인(2단 겹침)');
      await page.keyboard.press('Escape');
      await sleep(page);
      a = await active(page);
      expect((await page.locator('.c-layer[role="dialog"]').count()) === 1 && a.desc.startsWith('input'), `확인 창 Esc → 확인 창만 닫힘, 입력하던 칸으로 — ${a.desc}`);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: '버리고 닫기' }).press('Enter');
      await sleep(page, 250);
      a = await active(page);
      expect(a.key === 'open-activity', `버리고 닫기 → 연 버튼으로 초점 — ${a.key}`);
      // 입력 없는 확인 창(견적 없는 실패 처리는 입력이 있어 딤으로 안 닫힘 확인)
      flows.push({ theme, name: '키보드만으로 열기 → 입력 → 오류 → 수정 → 제출', ok, steps });
      await ctx.close();
    }

    // ------------------------------------------------ 4. FE-03d 상세 연결
    for (const theme of THEMES) {
      const { ctx, page } = await newPage(browser, theme, 1440, `${theme}/detail`);
      await page.goto(base + DETAIL, { waitUntil: 'networkidle' });
      await page.waitForSelector('.c-rh-title h2');
      await page.mouse.move(2, 2);
      const steps = [];
      let ok = true;
      const expect = (cond, msg) => {
        steps.push(`${cond ? '✓' : '✗'} ${msg}`);
        if (!cond) {
          ok = false;
          fail(`${theme} 상세 연결: ${msg}`);
        }
      };
      const header = page.locator('.c-rh-title');
      for (const [btn, title] of [
        ['활동 기록', '활동을 기록합니다.'],
        ['고객 수락 기록', '고객 수락을 기록합니다.'],
      ]) {
        const b = header.getByRole('button', { name: btn, exact: true });
        await b.click();
        await page.waitForSelector('.p-modal');
        expect((await page.getByRole('dialog', { name: title }).count()) === 1, `헤더 \`${btn}\` → 모달 \`${title}\``);
        if (btn === '활동 기록') {
          await scan(page, theme, '상세 활동 기록 모달 1440');
          await shot(page, 'detail-activity', 1440, theme);
        }
        await page.keyboard.press('Escape');
        await page.waitForSelector('.p-modal', { state: 'detached' });
        await sleep(page);
        const a = await active(page);
        expect(a.key === `act-${btn === '활동 기록' ? 'logActivity' : 'acceptLatestQuotation'}`, `닫으면 \`${btn}\` 버튼으로 초점 — ${a.key}`);
      }
      await page.locator('.c-pathrow').getByRole('button', { name: '실패 처리' }).click();
      await page.waitForSelector('.p-modal.confirm');
      expect((await page.getByRole('dialog', { name: '이 영업기회를 실패로 처리합니다.' }).count()) === 1, '진행 바 `실패 처리` → 다이얼로그');
      const box = await page.locator('[data-slot="withdraw-target"]').innerText();
      expect(box.includes('Q-') && box.includes('발송됨'), `철회 대상 표시 — ${box.replace(/\n/g, ' ')}`);
      await scan(page, theme, '상세 실패 처리 다이얼로그 1440');
      await shot(page, 'detail-fail', 1440, theme);
      await page.getByRole('button', { name: '취소' }).click();
      await page.waitForSelector('.p-modal', { state: 'detached' });
      await sleep(page);
      const a2 = await active(page);
      expect(/step-|act-fail/.test(a2.key ?? '') || a2.desc.includes('실패 처리'), `취소하면 \`실패 처리\` 버튼으로 초점 — ${a2.desc}`);
      // 다음 단계 확인 창(교체된 StageMoveDialogs)
      await page.locator('.c-path').getByRole('button', { name: /협상/ }).click();
      await page.waitForSelector('.p-modal.confirm');
      expect((await page.getByRole('dialog', { name: "'협상' 단계로 이동합니다." }).count()) === 1, '다음 단계 확인 창(공통 ConfirmDialog)');
      await scan(page, theme, '상세 다음 단계 확인 창 1440');
      await page.mouse.click(8, 8); // 입력 없는 확인 창은 딤 클릭으로 닫힘
      await page.waitForSelector('.p-modal', { state: 'detached' });
      expect(true, '입력 없는 확인 창 딤 클릭 → 닫힘');
      await page.locator('.c-path').getByRole('button', { name: /자격 확인/ }).click();
      await page.waitForSelector('.p-modal.confirm');
      await page.getByLabel('역행 사유').fill('요구 사양 재확인');
      await page.mouse.click(8, 8);
      await sleep(page);
      expect((await page.locator('.p-modal').count()) === 1, '사유가 있는 확인 창은 딤 클릭으로 닫히지 않음');
      await scan(page, theme, '상세 역행 사유 창 1440');
      await shot(page, 'detail-reason', 1440, theme);
      flows.push({ theme, name: 'FE-03d 상세 연결', ok, steps });
      await ctx.close();
    }

    // ------------------------------------------------ 5. 목업 대조(1440)
    const mock = await staticServer(MOCKUPS);
    const mockBase = `http://127.0.0.1:${mock.address().port}`;
    const cases = [
      { name: '활동 기록 모달', mockUrl: '/opportunity-detail.html?id=OP-0412', mockOpen: '[data-modal="actModal"]', appOpen: { role: '활동 기록', exact: true }, spec: MODAL_COMPARE },
      { name: '고객 수락 기록 모달', mockUrl: '/quotation.html?state=sent', mockOpen: '[data-modal="acceptModal"]', appOpen: { role: '고객 수락 기록', exact: true }, spec: [...MODAL_COMPARE, ...BOX_COMPARE] },
    ];
    for (const theme of THEMES) {
      for (const c of cases) {
        const { ctx, page } = await newPage(browser, theme, 1440, `${theme}/cmp-app`);
        await openForms(page, base);
        await page.getByRole('button', { name: c.appOpen.role, exact: true }).click();
        await page.waitForSelector('.p-modal');
        await sleep(page, 200);
        const app = await page.evaluate(measureStyles, c.spec);
        await ctx.close();
        const m = await newPage(browser, theme, 1440, `${theme}/cmp-mock`);
        await m.page.goto(mockBase + c.mockUrl, { waitUntil: 'networkidle' });
        await m.page.click(c.mockOpen);
        await m.page.waitForSelector('.p-overlay:not([hidden])');
        await sleep(m.page, 200);
        const mk = await m.page.evaluate(measureStyles, c.spec);
        await m.ctx.close();
        for (const [name, , props] of c.spec) {
          for (const p of props) {
            const x = app[name]?.[p] ?? '(없음)';
            const y = mk[name]?.[p] ?? '(없음)';
            if (x === '(없음)' && y === '(없음)') continue; // 양쪽에 없는 요소(해당 모달에 그 요소가 없음)
            compare.push({ theme, c: c.name, name, prop: p, app: x, mock: y, same: x === y });
          }
        }
      }
      // 사유 확인(목업 reasonModal) ↔ 앱 사유 입력이 있는 확인 창(실패 처리)
      const { ctx, page } = await newPage(browser, theme, 1440, `${theme}/cmp-app2`);
      await openForms(page, base);
      await page.getByRole('button', { name: '실패 처리 (견적 없음)' }).click();
      await page.waitForSelector('.p-modal.confirm');
      await sleep(page, 200);
      const spec = MODAL_COMPARE.filter(([n]) => ['딤', '모달', '머리', '제목', '본문', '필드', '라벨', '푸터', '취소 버튼', '주 버튼(비활성)'].includes(n));
      const app = await page.evaluate(measureStyles, spec);
      await ctx.close();
      const m = await newPage(browser, theme, 1440, `${theme}/cmp-mock2`);
      await m.page.goto(mockBase + '/quotation.html?state=sent', { waitUntil: 'networkidle' });
      await m.page.click('[data-reason="withdraw"]');
      await m.page.waitForSelector('#reasonModal:not([hidden])');
      await sleep(m.page, 200);
      const mk = await m.page.evaluate(measureStyles, spec);
      await m.ctx.close();
      for (const [name, , props] of spec) {
        for (const p of props) {
          const x = app[name]?.[p] ?? '(없음)';
          const y = mk[name]?.[p] ?? '(없음)';
          if (x === '(없음)' && y === '(없음)') continue;
          compare.push({ theme, c: '확인 다이얼로그(사유)', name, prop: p, app: x, mock: y, same: x === y });
        }
      }
    }
    mock.close();

    // ------------------------------------------------ 결과
    const below = contrast.filter((c) => c.ratio === null || c.ratio < c.need);
    const realFail = below.filter((c) => !c.exception);
    for (const c of realFail) fail(`대비 미달 ${c.theme} ${c.screen}: "${c.text}" ${c.fg}/${c.bg} ${c.ratio}`);
    if (consoleMsgs.length) fail(`콘솔 오류·경고 ${consoleMsgs.length}건`);
    const esc = (t) => String(t).replace(/\|/g, '\\|');
    const L = ['# FE-03e 폼·모달 브라우저 확인', ''];
    L.push(`- 실행: \`npm run form-check\` (devtools 모드 빌드 \`.compare-tmp/dist-forms\`, vite preview, Playwright Chromium ${browser.version()})`);
    L.push(`- 대상: 개발 전용 예시 \`${FORMS}\`와 FE-03d 상세 \`${DETAIL}\``);
    L.push(`- 결과: ${failures.length ? `**실패 ${failures.length}건**` : '**통과**'} · 콘솔 오류·경고 ${consoleMsgs.length}건 · 대비 검사 ${contrast.length}건 중 4.5(큰 글자·장식 3) 미달 ${below.length}건(예외 아닌 것 ${realFail.length}건)`, '');
    if (failures.length) L.push('## 실패', '', ...failures.map((f) => `- ${esc(f)}`), '');
    L.push('## 모달 배치 (폭 × 테마)', '', '| 테마 | 폭 | 화면 | 모달 x·y·폭·높이 | 화면 안 | 본문 가로 넘침 | 겹친 레이어 | 분할 열 |', '|---|---|---|---|---|---|---|---|');
    for (const r of layout) L.push(`| ${r.theme} | ${r.width} | ${esc(r.name)} | ${r.x}·${r.y}·${r.w}·${r.h} | ${r.inside} | ${r.bodyHScroll} | ${r.layers} | ${r.split ? esc(r.splitCols) : '-'} |`);
    L.push('', '## 흐름', '');
    for (const f of flows) {
      L.push(`### ${f.theme} · ${f.name} — ${f.ok ? '통과' : '**실패**'}`, '', ...f.steps.map((s) => `- ${esc(s)}`), '');
    }
    L.push('## 콘솔', '', consoleMsgs.length ? consoleMsgs.map((c) => `- ${esc(c)}`).join('\n') : '- 오류·경고 0건');
    writeFileSync(path.join(OUT, 'summary.md'), L.join('\n') + '\n');

    const C = ['# FE-03e 대비 전수 검사 (그려진 값 기준)', '', `검사 ${contrast.length}건. 기준 4.5:1(24px 이상 또는 18.66px 이상 굵게는 3:1, 장식 글리프 3:1). 승인 예외: Primary 버튼 글자, 상태 글자, 상태 칩, placeholder, 비활성 컨트롤(design-system-mapping §11.2).`, ''];
    C.push('## 화면별 요약', '', '| 테마 | 화면 | 검사 | 최소 대비(예외 제외) | 미달 | 예외 아닌 미달 |', '|---|---|---|---|---|---|');
    for (const k of [...new Set(contrast.map((c) => `${c.theme}\u0000${c.screen}`))]) {
      const [t, s] = k.split('\u0000');
      const rs = contrast.filter((c) => c.theme === t && c.screen === s);
      const b = rs.filter((c) => c.ratio === null || c.ratio < c.need);
      const min = Math.min(...rs.filter((c) => c.ratio !== null && !c.exception).map((c) => c.ratio));
      C.push(`| ${t} | ${esc(s)} | ${rs.length} | ${Number.isFinite(min) ? min : '-'} | ${b.length} | ${b.filter((c) => !c.exception).length} |`);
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

    const diffs = compare.filter((c) => !c.same);
    const M = ['# FE-03e 목업 대조 — 계산 스타일', '', '앱 `/dev/forms`(devtools 빌드)의 모달과 승인 목업의 같은 모달을 1440×860, 두 테마에서 열어 같은 요소의 계산 스타일을 비교했다(모달 안 첫 번째 보이는 일치 요소). 활동 기록 ↔ `opportunity-detail.html` 활동 기록 모달, 고객 수락 기록 ↔ `quotation.html` 수락 모달, 사유 입력이 있는 확인 창(앱 실패 처리·견적 없음) ↔ `quotation.html` 사유 확인 모달(목업은 `p-modal confirm` 안에 ⚠ 아이콘·질문·사유 입력).', ''];
    M.push(`비교 ${compare.length}건 중 다름 ${diffs.length}건.`, '', '| 테마 | 화면 | 요소 | 속성 | 앱 | 목업 |', '|---|---|---|---|---|---|');
    for (const d of diffs) M.push(`| ${d.theme} | ${esc(d.c)} | ${esc(d.name)} | ${d.prop} | ${esc(d.app)} | ${esc(d.mock)} |`);
    M.push('', '## 같은 항목', '', [...new Set(compare.filter((c) => c.same).map((c) => `${c.c}.${c.name}.${c.prop}`))].join(' · '));
    writeFileSync(path.join(OUT, 'mockup-compare.md'), M.join('\n') + '\n');
    console.log(L.slice(0, 5).join('\n'));
    console.log(`목업 대조: ${compare.length}건 중 다름 ${diffs.length}건 → docs/form-check/mockup-compare.md`);
    if (failures.length) {
      console.error(failures.slice(0, 40).join('\n'));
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
