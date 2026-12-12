/* global document -- page.evaluate 안의 브라우저 코드가 쓴다 */
// V7-FE 실서버 브라우저 대조 — 개발 서버(vite, `/api` 프록시)로 **실제 백엔드 + 전달 Worker(모의 ERP)**에 붙어 연동 흐름을 한 번 통과한다(수동 실행, CI 아님).
//
//   (백엔드: compose api + worker(CRM_ERP_MOCK_SCENARIO=ACCEPT) + 시드 사용자, CRM_AUTH_ALLOWED_ORIGINS='["http://localhost:5199"]')
//   CRM_DEV_API=http://127.0.0.1:18161 CRM_LIVE_DEV_PASSWORD=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… node scripts/live-integration-flow.mjs
//
// 흐름: 영업 담당자가 견적 → 영업 관리자 승인 → 발송 → 수락(API 시드) → Worker가 매핑 없음으로 `조치 필요(고객 미매핑)` →
//   영업 담당자 견적 화면: 칩·배너(조치 사유 문구·요청 참조 = 견적 번호 + 개정·링크 없음 + 문의 안내) /
//   연동 운영자: 목록·건수·검색·서랍 → 잘못된 고객 ID 저장 → 재시도 → 여전히 조치 필요 → (412 확인) 고객 매핑 정정 → 재시도 → 품목 미매핑 → 행 매핑 등록 → 재시도 → 성공 + 모의 주문 참조 /
//   영업 담당자: 칩이 `ERP 성공` + 참조 + `모의 주문`, 영업기회 상세 패널 / 권한 없는 역할의 메뉴·주소 직접 접근.
// 로그인(UI): 운영 관리자·영업 담당자·영업 관리자·연동 운영자 각 1회 = 4회. 비밀번호·ID 값은 환경 변수로만(출력하지 않는다).
// 결과: docs/integration-check/live-flow.md, 스크린샷 docs/screenshots/integration-live-*.png. 실패가 하나라도 있으면 종료 코드 1.
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(FRONTEND_DIR, 'docs/integration-check');
const SHOTS = path.join(FRONTEND_DIR, 'docs/screenshots');
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const API = process.env.CRM_DEV_API ?? 'http://127.0.0.1:8000';
process.env.CRM_DEV_API = API;
const PASS = process.env.CRM_LIVE_DEV_PASSWORD;
const ADMIN = process.env.CRM_LIVE_ADMIN_EMAIL;
const ADMIN_PASS = process.env.CRM_LIVE_ADMIN_PASSWORD;
const REP = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const MGR = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';
const OPER = process.env.CRM_LIVE_OPERATOR_EMAIL ?? 'integration-operator@example.invalid';
const PORT = Number(process.env.CRM_FLOW_PORT ?? 5199);
if (!PASS || !ADMIN || !ADMIN_PASS) throw new Error('CRM_LIVE_DEV_PASSWORD·CRM_LIVE_ADMIN_EMAIL·CRM_LIVE_ADMIN_PASSWORD가 필요하다');

const steps = [];
const consoleMsgs = [];
const urls = [];
const ok = (m) => steps.push({ ok: true, text: m });
const bad = (m) => steps.push({ ok: false, text: m });
const check = (cond, m) => (cond ? ok(m) : bad(m));
const tag = Date.now().toString(36);
const document_has_focus_on_input = (tagName) => tagName === 'INPUT';
const digits = () => String(Math.floor(10_000_000 + Math.random() * 89_999_999));

async function login(page, base, email, password) {
  await page.goto(`${base}/login`, { waitUntil: 'networkidle' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}

const call = (page, method, p, body, ifMatchFrom) =>
  page.evaluate(
    async ([method, p, body, ifMatchFrom]) => {
      const me = await (await fetch('/api/v1/auth/me')).json();
      const headers = { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrfToken };
      if (method === 'POST') headers['Idempotency-Key'] = crypto.randomUUID();
      if (ifMatchFrom) headers['If-Match'] = (await fetch(`/api/v1${ifMatchFrom}`)).headers.get('ETag');
      const res = await fetch(`/api/v1${p}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    [method, p, body, ifMatchFrom],
  );

const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(SHOTS, `integration-live-${name}.png`), ...opts });
const dialog = (page) => page.getByRole('dialog');

async function newContext(browser, base, email) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    // 의도한 403(권한 없는 역할)·422·412·409 응답(필드 오류·최신 내용·처리 불가 확인)이 브라우저가 남기는 '리소스 로드 실패' 줄은 제외 — 그 밖의 오류·경고는 실패
    if (/Failed to load resource: the server responded with a status of (403|409|412|422)/.test(m.text())) return;
    if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleMsgs.push(`[pageerror] ${e.message}`));
  page.on('request', (r) => urls.push(r.url()));
  await login(page, base, email, PASS);
  consoleMsgs.length = 0;
  return { ctx, page };
}

/** 조건이 될 때까지 서버 값을 읽는다(고정 sleep 없음 — 간격 1초, 상한 90초) */
async function until(fn, what, limit = 90) {
  for (let i = 0; i < limit; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`시간 초과: ${what}`);
}

async function main() {
  const server = await createServer({ root: FRONTEND_DIR, logLevel: 'error', server: { port: PORT, strictPort: true, host: 'localhost' } });
  await server.listen();
  const base = `http://localhost:${PORT}`;
  const browser = await chromium.launch();
  try {
    // ---------------------------------------------------------------- 시드
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();
    await login(adminPage, base, ADMIN, ADMIN_PASS);
    const uom = (await call(adminPage, 'GET', '/lookups/units-of-measure')).body.items[0].id;
    const product = (await call(adminPage, 'POST', '/products', { code: `IF${tag}G`, name: `연동흐름 모터 ${tag}`, type: 'GOODS', uomId: uom, basePrice: '1000', isSellable: true })).body;
    await adminCtx.close();

    const mgr = await newContext(browser, base, MGR);
    const rep = await newContext(browser, base, REP);
    const op = await newContext(browser, base, OPER);
    const [p, m, o] = [rep.page, mgr.page, op.page];
    ok('역할별 로그인(UI) 4회: 운영 관리자·영업 관리자·영업 담당자·연동 운영자');
    const stages = (await call(p, 'GET', '/pipeline-stages')).body.items;
    const proposal = stages.find((s) => s.stageKey === 'PROPOSAL');
    const acc = (await call(p, 'POST', '/accounts', { name: `연동흐름 고객 ${tag}` })).body;
    const contact = (await call(p, 'POST', '/contacts', { accountId: acc.id, name: `연동담당 ${tag}` })).body;
    const opp = (await call(p, 'POST', '/opportunities', { name: `연동흐름 기회 ${tag}`, accountId: acc.id, primaryContactId: contact.id })).body;
    await call(p, 'POST', `/opportunities/${opp.id}/actions/change-stage`, { stageId: proposal.id }, `/opportunities/${opp.id}`);
    const q = (await call(p, 'POST', '/quotations', { opportunityId: opp.id, validUntil: '2099-12-31' })).body;
    const rev = `/quotations/${q.id}/revisions/1`;
    const lines = await call(p, 'PUT', `${rev}/lines`, { lines: [{ productId: product.id, quantity: '2', unitPrice: '1000', discountRate: '0' }] }, rev);
    if (lines.status !== 200) throw new Error(`품목 저장 실패 ${lines.status}`);
    for (const [pg, verb] of [[p, 'submit'], [m, 'approve'], [p, 'send']]) {
      const r = await call(pg, 'POST', `${rev}/actions/${verb}`, verb === 'send' ? {} : undefined, rev);
      if (r.status !== 200) throw new Error(`${verb} 실패 ${r.status}`);
    }
    const sent = (await call(p, 'GET', rev)).body;
    const acc2 = await call(p, 'POST', `${rev}/actions/accept`, { contactId: contact.id, channel: 'EMAIL', customerAcceptedAt: sent.sentAt, evidenceRef: `DOC-LIVE-${tag}` }, rev);
    if (acc2.status !== 200) throw new Error(`수락 실패 ${acc2.status}`);
    const quote = (await call(p, 'GET', `/quotations/${q.id}`)).body;
    const requestId = quote.integration.requestId;
    const ref = `${quote.quoteNumber} 개정 1`;
    ok(`시드: 견적 ${ref} 수락 → integration 요약 ${quote.integration.status}, requestId ${requestId ? '있음' : '없음'}`);

    const detailOf = async () => (await call(o, 'GET', `/integration/requests/${requestId}`)).body;
    // 전달 Worker가 매핑 없음으로 조치 필요로 보낸다
    const first = await until(async () => {
      const d = await detailOf();
      return d.status === 'ACTION_REQUIRED' ? d : null;
    }, '조치 필요(고객 매핑 없음)');
    check(first.actionCode === 'UNMAPPED_CUSTOMER', `Worker 처리: ACTION_REQUIRED · ${first.actionCode} · 시도 ${first.attempts.length}회`);

    // ---------------------------------------------------------------- 영업 담당자: 견적 화면
    await p.goto(`${base}/quotes/${q.id}`, { waitUntil: 'networkidle' });
    await p.waitForSelector('[data-slot="erp-status"]');
    const chipText = await p.locator('[data-slot="erp-status"] [data-chip="erp"]').first().textContent();
    check(chipText?.includes('ERP 조치 필요'), `영업 담당자 견적 헤더 칩: ${chipText}`);
    const banner = await p.locator('[data-slot="erp-action-banner"]').textContent();
    check(banner?.includes(`(요청 참조 ${ref})`), `배너 요청 참조 = 견적 번호 + 개정: ${ref}`);
    check(banner?.includes('조치 사유: ERP에서 이 고객을 찾을 수 없습니다.'), '배너 조치 사유 = integration-contract §5.0 표 문구(코드 문자열 아님)');
    check(banner?.includes('연동 운영자에게 문의해주세요.'), '권한 없는 영업 담당자: 문의 안내');
    check((await p.locator('[data-slot="erp-link"], [data-action="open-integration"]').count()) === 0, '칩·배너 링크 없음(integration.read 없음 — 글자만)');
    check(!(banner ?? '').includes('UNMAPPED_CUSTOMER'), '코드 문자열이 화면에 나오지 않음');
    await shot(p, '1-rep-quote-action-required');

    // ---------------------------------------------------------------- 연동 운영자: 목록·건수·검색·서랍
    await o.goto(`${base}/admin/integrations`, { waitUntil: 'networkidle' });
    check(await o.getByRole('link', { name: 'ERP 연동 요청' }).first().isVisible(), '연동 운영자: 메뉴 `ERP 연동 요청` 보임');
    await o.waitForSelector('tr[data-row-id]');
    const total = await o.locator('[data-slot="count"]').textContent();
    check(/\d+건/.test(total ?? ''), `머리 총 건수(summary): ${total}`);
    check((await o.locator('[data-slot="action-required-count"]').textContent())?.includes('조치 필요'), '머리 `조치 필요 n건`');
    await o.getByRole('textbox', { name: '연동 요청 검색' }).fill(quote.quoteNumber);
    await o.keyboard.press('Enter');
    await o.waitForFunction((id) => document.querySelectorAll('tr[data-row-id]').length === 1 && document.querySelector(`tr[data-row-id="${id}"]`), requestId);
    check(true, `검색 ${quote.quoteNumber} → 1행, 첫 열 ${await o.locator(`tr[data-row-id="${requestId}"] td`).first().textContent()}`);
    await o.locator(`tr[data-row-id="${requestId}"] [data-row-link]`).click();
    await o.waitForSelector('[data-slot="integration-banner"]');
    const ob = await o.locator('[data-slot="integration-banner"]').textContent();
    check(ob?.includes('ERP에서 이 고객을 찾을 수 없습니다.') && ob?.includes('같은 요청을 재시도합니다.'), '서랍 배너: 서버 actionMessage + actionGuidance');
    check(ob?.includes('고객') && ob?.includes(`요청 참조 ${ref}`), `서랍 배너 세부 항목·요청 참조(${ref})`);
    check((await o.locator('[role="dialog"]').first().textContent())?.includes(requestId) === false, '서랍에 요청 uuid가 글자로 나오지 않음');
    check((await o.locator('[data-attempt]').count()) >= 1, '시도 이력 표시');
    await shot(o, '2-operator-drawer-action-required');

    // 잘못된 고객 ID 저장(형식 밖) → 재시도 → 같은 사유로 다시 조치 필요
    const mapCustomer = async (id) => {
      await o.locator('[data-action="map-customer"]').click();
      await dialog(o).getByLabel(/대상 고객 ID/).fill(id);
      await o.locator('[data-action="submit"]').click();
    };
    const retryUi = async (reason) => {
      await o.locator('[data-action="retry"]').click();
      await dialog(o).getByLabel('재시도 사유').fill(reason);
      await o.locator('[data-action="confirm-retry"]').click();
      await o.waitForFunction(() => !document.querySelector('[data-action="confirm-retry"]'));
    };
    // 다른 고객에 이미 연결된 ERP ID → 422 EXTERNAL_ID_ALREADY_LINKED, 서버 문구가 칸 아래에(다른 고객의 ACTION_REQUIRED 요청이 있을 때만 재현 가능)
    const others = (await call(o, 'GET', '/integration/requests?status=ACTION_REQUIRED&limit=50')).body.items.filter((i) => i.id !== requestId && i.customer.id !== acc.id);
    const dupId = `DUP-${tag}`;
    if (others.length) {
      const od = (await call(o, 'GET', `/integration/requests/${others[0].id}`)).body;
      const put = await call(o, 'PUT', `/integration/requests/${others[0].id}/mappings`, { customer: { erpCustomerId: dupId } }, `/integration/requests/${others[0].id}`);
      check(put.status === 200, `다른 고객(${od.customer.name})의 요청에 ERP ID 연결(준비) → ${put.status}`);
      await o.locator('[data-action="map-customer"]').click();
      await dialog(o).getByLabel(/대상 고객 ID/).fill(dupId);
      await o.locator('[data-action="submit"]').click();
      await o.waitForFunction(() => document.querySelector('[role="dialog"] [aria-invalid="true"]'));
      const err = await o.locator('[role="dialog"] [data-field-error]').first().textContent();
      check(!!err, `422 EXTERNAL_ID_ALREADY_LINKED — 칸 아래 서버 문구: ${err}`);
      check(document_has_focus_on_input(await o.evaluate(() => document.activeElement?.tagName)), '초점이 오류 칸으로');
      await shot(o, '2b-operator-external-id-linked');
      await dialog(o).getByLabel(/대상 고객 ID/).fill(`BAD-${tag}`);
      await o.locator('[data-action="submit"]').click();
    } else {
      ok('(다른 고객의 조치 필요 요청이 없어 EXTERNAL_ID_ALREADY_LINKED 화면 재현은 건너뜀 — 단위 시험·live 시험이 대조)');
      await mapCustomer(`BAD-${tag}`);
    }
    await o.waitForFunction(() => !document.querySelector('[role="dialog"] input'), null, { timeout: 10000 }).catch(async () => {
      bad(`고객 매핑 저장 창이 닫히지 않음: ${(await o.locator('[role="dialog"]').last().textContent())?.slice(0, 300)}`);
      await shot(o, 'x-mapping-dialog-stuck');
      throw new Error('매핑 저장 실패');
    });
    check((await o.locator('[data-slot="customer-mapping"]').textContent())?.includes(`BAD-${tag}`), '고객 매핑 저장(형식 밖 ID도 저장됨 — 전달 때 판정)');
    const afterMap = (await detailOf()).attempts.length;
    await retryUi('잘못된 ID 확인용');
    await until(async () => {
      const d = await detailOf();
      return d.attempts.length > afterMap && d.status === 'ACTION_REQUIRED' ? d : null;
    }, '재시도 뒤 다시 조치 필요');
    const rt = (await detailOf()).attempts.at(-1);
    check(rt.trigger === 'MANUAL_RESUME', `재시도 시도 구분 = 수동 재개(${rt.trigger}), 결과 ${rt.result}`);
    await o.reload({ waitUntil: 'networkidle' }); // 자동 폴링은 없다 — 화면 재진입(딥링크라 서랍이 다시 열린다)으로 갱신
    await o.waitForSelector('[data-slot="integration-body"]');
    await o.waitForFunction(() => document.querySelector('[data-attempt="2"]'), null, { timeout: 15000 }).catch(() => {});
    await shot(o, '3-operator-after-bad-id-retry');

    // 412: 다른 곳에서 먼저 정정 → 내 창은 412 → 최신 내용 불러오기 → 다시 저장
    const good = `ERP-C-${digits()}`;
    await o.locator('[data-action="map-customer"]').click();
    await dialog(o).getByLabel(/대상 고객 ID/).fill(good);
    const cur = await detailOf();
    await call(o, 'PUT', `/integration/requests/${requestId}/mappings`, { customer: { erpCustomerId: `ERP-C-${digits()}` } }, `/integration/requests/${requestId}`);
    await o.locator('[data-action="submit"]').click();
    await dialog(o).getByRole('button', { name: '최신 내용 불러오기' }).waitFor();
    check(true, `412(다른 곳에서 먼저 정정, 서버 version ${cur.version} → 이후): 창 안 배너 + 최신 내용 불러오기`);
    await dialog(o).getByRole('button', { name: '최신 내용 불러오기' }).click();
    await o.locator('[data-action="submit"]').click();
    await o.waitForFunction(() => !document.querySelector('[role="dialog"] input'));
    check((await o.locator('[data-slot="customer-mapping"]').textContent())?.includes(good), '412 뒤 같은 입력으로 저장 성공(입력 유지)');
    await retryUi('고객 매핑 정정 후 재개');
    const second = await until(async () => {
      const d = await detailOf();
      return d.status === 'ACTION_REQUIRED' && d.actionCode === 'UNMAPPED_ITEM' ? d : null;
    }, '품목 미매핑 조치 필요');
    check(true, `고객 매핑 후: ${second.actionCode} · 시도 ${second.attempts.length}회`);
    await o.reload({ waitUntil: 'networkidle' }); // 자동 폴링은 없다 — 화면 재진입(딥링크라 서랍이 다시 열린다)으로 갱신
    await o.waitForSelector('[data-slot="integration-body"]');
    await o.waitForFunction(() => document.querySelector('[data-slot="action-message"]')?.textContent?.includes('견적 품목'), null, { timeout: 15000 });
    check(true, `서랍 배너가 품목 사유로 갱신: ${(await o.locator('[data-slot="action-message"]').textContent())?.slice(0, 30)}`);
    await shot(o, '4-operator-item-unmapped');

    // 품목 행 매핑 등록(품목 ID 형식 ERP-I-<단위>-<숫자>)
    const line = second.lines[0];
    await o.locator('[data-action="map-line"]').first().click();
    await dialog(o).getByLabel(/대상 Item/).fill(`ERP-I-${line.uomCode}-${digits()}`);
    await dialog(o).getByLabel(/동등 단위/).fill(line.uomCode);
    await o.locator('[data-action="submit"]').click();
    await o.waitForFunction(() => !document.querySelector('[role="dialog"] input'));
    check(true, '행 매핑 등록 저장');
    await retryUi('품목 매핑 후 재개');
    const done = await until(async () => {
      const d = await detailOf();
      return d.status === 'SUCCEEDED' ? d : null;
    }, '성공');
    check(done.isMock && !!done.externalOrderRef, `Worker 전달 → SUCCEEDED, 외부 주문 참조 ${done.externalOrderRef}, 모의 주문 ${done.isMock}`);
    await o.reload({ waitUntil: 'networkidle' }); // 자동 폴링은 없다 — 화면 재진입(딥링크라 서랍이 다시 열린다)으로 갱신
    await o.waitForSelector('[data-slot="integration-body"]');
    await o.waitForFunction(() => document.querySelector('[data-slot="integration-body"] [data-chip="mock"]'), null, { timeout: 15000 });
    const sd = await o.locator('[data-slot="integration-summary"]').textContent();
    check(sd?.includes(done.externalOrderRef) && sd?.includes('모의 주문'), '서랍: 외부 주문 참조 + 모의 주문');
    const retryDisabled = await o.locator('[data-action="retry"]').isDisabled();
    check(retryDisabled && (await o.locator('[data-slot="retry-reason"]').textContent())?.includes('지금은 재시도할 수 없는'), '성공 요청: 재시도 비활성 + 사유');
    check((await o.locator('[data-action="map-line"]').count()) === 0, '성공 요청: 매핑 버튼 없음(INTEGRATION_NOT_RETRYABLE 사유)');
    // 409: 성공 요청 정정은 API에서도 409
    const put409 = await call(o, 'PUT', `/integration/requests/${requestId}/mappings`, { customer: { erpCustomerId: `ERP-C-${digits()}` } }, `/integration/requests/${requestId}`);
    check(put409.status === 409 && put409.body?.code === 'INTEGRATION_NOT_RETRYABLE', `성공 요청 매핑 정정 → ${put409.status} ${put409.body?.code}`);
    await shot(o, '5-operator-succeeded-mock');

    // ---------------------------------------------------------------- 영업 담당자: 칩 변화, 영업기회 패널
    await p.reload({ waitUntil: 'networkidle' });
    await p.waitForSelector('[data-slot="erp-status"]');
    const chip2 = await p.locator('[data-slot="erp-status"]').first().textContent();
    check(chip2?.includes('ERP 성공') && chip2?.includes(done.externalOrderRef) && chip2?.includes('모의 주문'), `영업 담당자 견적 칩: ${chip2}`);
    check((await p.locator('[data-slot="erp-action-banner"]').count()) === 0, '조치 필요 배너 사라짐');
    await shot(p, '6-rep-quote-succeeded');
    await p.goto(`${base}/opportunities/${opp.id}`, { waitUntil: 'networkidle' });
    await p.waitForSelector('[data-slot="erp-status"]');
    const oppChip = await p.locator('[data-slot="erp-status"]').first().textContent();
    check(oppChip?.includes('ERP 성공') && oppChip?.includes('모의 주문'), `영업기회 상세 견적 패널: ${oppChip}`);
    await shot(p, '7-rep-opportunity-panel');

    // ---------------------------------------------------------------- 권한
    await p.goto(`${base}/`, { waitUntil: 'networkidle' });
    check((await p.getByRole('link', { name: 'ERP 연동 요청' }).count()) === 0, '영업 담당자: 메뉴 `ERP 연동 요청` 숨김');
    await p.goto(`${base}/admin/integrations`, { waitUntil: 'networkidle' });
    check(((await p.locator('main, body').first().textContent()) ?? '').includes('권한'), '영업 담당자 주소 직접 접근: 권한 없음 화면');
    await p.goto(`${base}/admin/integrations?request=${requestId}`, { waitUntil: 'networkidle' });
    check(((await p.locator('body').textContent()) ?? '').includes('권한'), 'requestId 딥링크도 권한 없음');
    const forbidden = await call(p, 'GET', `/integration/requests/${requestId}`);
    check(forbidden.status === 403, `영업 담당자 requestId 단건 API → ${forbidden.status}`);
    await shot(p, '8-rep-forbidden');
    // 연동 운영자 화면에 견적 본문으로 가는 링크가 없다
    await o.goto(`${base}/admin/integrations?request=${requestId}`, { waitUntil: 'networkidle' });
    await o.waitForSelector('[data-slot="integration-body"]');
    const hrefs = await o.$$eval('.c-drawer-b a, tr[data-row-id] a', (as) => as.map((a) => a.getAttribute('href')));
    check(hrefs.every((h) => !h || h.startsWith('/admin/integrations')), `연동 운영자 서랍·목록 링크는 연동 화면 안으로만: ${JSON.stringify([...new Set(hrefs)])}`);

    // 식별자가 URL·콘솔에 남지 않는다(요청 id는 딥링크 경로에만)
    check(consoleMsgs.length === 0, `콘솔 오류·경고 ${consoleMsgs.length}건 ${consoleMsgs.slice(0, 3).join(' | ')}`);
    check(!urls.some((u) => /idempotency|commercial|event/i.test(u)), 'URL에 키·해시·이벤트 식별자 없음');
  } finally {
    await browser.close();
    await server.close();
  }
  const failed = steps.filter((s) => !s.ok);
  writeFileSync(path.join(OUT, 'live-flow.md'), ['# V7-FE 실서버 브라우저 흐름(개발 프록시 → 실제 백엔드 + 전달 Worker)', '', `실행 ${new Date().toISOString()}`, '', ...steps.map((s) => `- ${s.ok ? '확인' : '**실패**'}: ${s.text}`), ''].join('\n'));
  console.log(steps.map((s) => `${s.ok ? 'OK  ' : 'FAIL'} ${s.text}`).join('\n'));
  if (failed.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  console.log(steps.map((s) => `${s.ok ? 'OK  ' : 'FAIL'} ${s.text}`).join('\n'));
  process.exit(1);
});
