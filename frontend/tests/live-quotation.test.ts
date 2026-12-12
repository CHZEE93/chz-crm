/**
 * 실제 백엔드 — 견적 (V6-FE-a, 계약 64158ac = V6-BE C-08 최종 0bdddeb). ci.sh live 단계가 돌린다(live-backend.test.ts와 같이).
 * 역할별 시드: 영업 담당자(sales-rep)·영업 관리자(sales-manager) = `CRM_LIVE_DEV_PASSWORD`, 운영 관리자 = `CRM_LIVE_ADMIN_*`(견적 권한 없음, 상품 관리 권한 있음).
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-quotation.test.ts
 *
 * 반복 실행 가능: 실행마다 고유한 고객·기회·상품을 만들고 그 id로만 판정한다.
 * **만들 수 없어 대조하지 않은 것**: 작성중이 아닌 개정(승인 대기·반려·철회·발송·수락 — 상태 전이 API는 다음 단위(C-09)라 라이브로 만들 수 없다)에서의
 * `revise` 성공·`QUOTATION_NOT_EDITABLE`·`NOT_LATEST_REVISION`, `quotation.create` 권한이 없는 역할의 `create-quotation` 항목 없음(그런 역할이 영업기회를 읽을 수 없다).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import type { OpportunityDetail, PageQuotationItem, QuotationCalculateOut, QuotationDetail, QuotationRevisionDetail, QuotationRevisionList } from '../src/api/generated';
import { calculate, lineageRef, prepareCreateQuotation, preparePutLines, prepareRevise, prepareUpdateRevision, revisionRef } from '../src/quotation/api';
import { liveSignIn } from './helpers/liveClient';
import { failure, fieldsOf, makeAccount, makeContact, tagOf } from './helpers/liveRecords';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;
interface LiveProduct {
  id: string;
  code: string;
  name: string;
  version: number;
  isActive: boolean;
  basePrice: string;
}

/** 오늘(기업 시간대 Asia/Seoul)보다 확실히 뒤인 날짜 — 현재 날짜에 의존하지 않는다 */
const FAR = '2099-12-31';
const PAST = '2000-01-01';

async function makeOpportunity(c: Client, accountId: string, name: string, primaryContactId?: string) {
  return (await c.api.prepareCreate<OpportunityDetail>('/opportunities', { name, accountId, ...(primaryContactId ? { primaryContactId } : {}) }).send()).data;
}

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — 견적 (V6-FE-a)', () => {
  const tag = tagOf();
  let rep: Client;
  let mgr: Client;
  let admin: Client;
  let acc: { id: string; version: number };
  let contactA: { id: string; name: string };
  let contactB: { id: string; name: string };
  let opp: OpportunityDetail; // 담당자 있는 기회(견적 A의 기회)
  let uomId: string;
  let goods: LiveProduct;
  let service: LiveProduct;
  let quote: QuotationDetail; // 견적 A(개정 1, 작성중)

  const product = async (code: string, type: 'GOODS' | 'SERVICE', basePrice: string) =>
    (await admin.api.prepareCreate<LiveProduct>('/products', { code: `${tag}-${code}`, name: `${tag} ${code}`, type, uomId, basePrice, isSellable: true }).send()).data;
  const getQuote = async (id: string, c = rep) => c.api.get<QuotationDetail>(`/quotations/${id}`);
  const getRev = async (id: string, no: number, c = rep) => c.api.get<QuotationRevisionDetail>(`/quotations/${id}/revisions/${no}`);
  const putLines = (c: Client, q: QuotationDetail | { id: string }, rev: { revisionNo: number; version: number }, lines: unknown[]) =>
    preparePutLines(c.api, revisionRef(q.id, rev), { lines: lines as never }).send();

  // 준비(로그인·데이터 생성 호출 여러 개)는 시험 본문 5초 제한이 아니라 훅에서 한다 — 같은 컨테이너에서 파일들이 병렬로 돌아 무부하에서도 2~4.4초가 걸렸다(docs/test-load-stability.md)
  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    acc = await makeAccount(rep, `${tag} 고객`);
    contactA = await makeContact(rep, acc.id, `${tag} 담당자A`);
    contactB = await makeContact(rep, acc.id, `${tag} 담당자B`);
    opp = await makeOpportunity(rep, acc.id, `${tag} 기회`, contactA.id);
    uomId = (await admin.api.get<{ items: { id: string }[] }>('/lookups/units-of-measure')).data.items[0]!.id;
    goods = await product('G', 'GOODS', '1001.0000');
    service = await product('S', 'SERVICE', '2500.5000');
  }, 30_000);

  it('준비: 운영 관리자는 견적 권한이 없다(목록·생성 403)', async () => {
    expect((await failure(admin.api.get('/quotations'))).problem.status).toBe(403);
    expect((await failure(prepareCreateQuotation(admin.api, { opportunityId: opp.id, validUntil: FAR }).send())).problem.status).toBe(403);
  });

  it('생성: validUntil 과거는 422 OUT_OF_RANGE(칸 validUntil), 필수 누락 REQUIRED / 201 + Location + ETag(계보 version) / 담당자 기본값 = 영업기회의 고객 담당자 / 행 없는 개정 1', async () => {
    const past = await failure(prepareCreateQuotation(rep.api, { opportunityId: opp.id, validUntil: PAST }).send());
    expect(past.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(fieldsOf(past)).toEqual(['validUntil:OUT_OF_RANGE']);
    expect(past.problem.body?.errors?.[0]?.message).toContain('유효일');
    expect(fieldsOf(await failure(rep.api.prepareCreate('/quotations', { opportunityId: opp.id }).send()))).toEqual(['validUntil:REQUIRED']);
    const res = await prepareCreateQuotation(rep.api, { opportunityId: opp.id, validUntil: FAR, terms: '  납품 후 30일  ' }).send();
    expect(res.status).toBe(201);
    quote = res.data;
    expect(res.location).toContain(`/quotations/${quote.id}`);
    expect(res.etag).toBe(`"${quote.version}"`); // 계보 version
    expect(quote).toMatchObject({ latestRevisionNo: 1, status: 'DRAFT', effectiveStatus: 'DRAFT', validUntil: FAR, currency: 'KRW', latestSubtotal: '0', latestGrandTotal: '0' });
    expect(quote.quoteNumber).toMatch(/^Q-\d{4}-/);
    expect(quote.contact).toEqual({ id: contactA.id, name: contactA.name }); // 기본값
    expect(quote.opportunity).toMatchObject({ id: opp.id, status: 'OPEN' });
    expect(quote.account.id).toBe(acc.id);
    expect(quote.latestRevision.terms).toBe('납품 후 30일');
    expect(quote.latestRevision.lines).toEqual([]);
  });

  it('단건·개정 단건: ETag가 각각 계보 version·개정 version, 개정 목록, 단건 availableActions(update·save-lines enabled / revise INVALID_STATE_TRANSITION)', async () => {
    const d = await getQuote(quote.id);
    expect(d.etag).toBe(`"${d.data.version}"`);
    expect(d.data).toEqual(quote);
    const r = await getRev(quote.id, 1);
    expect(r.etag).toBe(`"${r.data.version}"`);
    expect(r.data).toEqual(quote.latestRevision);
    const list = (await rep.api.get<QuotationRevisionList>(`/quotations/${quote.id}/revisions`)).data;
    expect(list.items.map((x) => [x.revisionNo, x.status, x.isLatest])).toEqual([[1, 'DRAFT', true]]);
    expect(list.items[0]!.version).toBe(r.data.version);
    const actions = (a: { action: string; enabled: boolean; reasonCode: string | null }[]) => Object.fromEntries(a.map((x) => [x.action, [x.enabled, x.reasonCode]]));
    // C-09·C-10 이후: 작성중 개정의 전이 행위도 함께 내려온다(제출 불가 사유 = 품목 0건 QUOTATION_INCOMPLETE, 나머지는 상태가 맞지 않음)
    expect(actions(d.data.availableActions)).toEqual({
      update: [true, null],
      'save-lines': [true, null],
      submit: [false, 'QUOTATION_INCOMPLETE'],
      withdraw: [true, null],
      send: [false, 'INVALID_STATE_TRANSITION'],
      accept: [false, 'INVALID_STATE_TRANSITION'],
      decline: [false, 'INVALID_STATE_TRANSITION'],
      revise: [false, 'INVALID_STATE_TRANSITION'],
    });
    expect(d.data.availableActions).toEqual(r.data.availableActions); // 계보 단건 = 최신 개정의 행위
    expect((await failure(rep.api.get('/quotations/00000000-0000-4000-8000-000000000000'))).problem.status).toBe(404);
    expect((await failure(rep.api.get(`/quotations/${quote.id}/revisions/9`))).problem.status).toBe(404);
  });

  describe('조건 수정(PATCH)', () => {
    let foreign: { id: string };
    beforeAll(async () => {
      const other = await makeAccount(rep, `${tag} 다른고객`);
      foreign = await makeContact(rep, other.id, `${tag} 남의 담당자`);
    }, 30_000);

    it('보낸 필드만 / If-Match는 개정 version(계보 version이면 412) / validUntil 과거 OUT_OF_RANGE·null은 REQUIRED', async () => {
      let rev = (await getRev(quote.id, 1)).data;
      const ok = await prepareUpdateRevision(rep.api, revisionRef(quote.id, rev), { terms: '결제 월말' }).send();
      expect(ok.data).toMatchObject({ terms: '결제 월말', validUntil: FAR, version: rev.version + 1 });
      expect(ok.etag).toBe(`"${rev.version + 1}"`);
      expect((await getQuote(quote.id)).data.contact?.id).toBe(contactA.id); // 보내지 않은 담당자는 그대로
      rev = ok.data;
      const lineage = (await getQuote(quote.id)).data;
      expect(lineage.version).not.toBe(rev.version); // 두 version이 달라야 아래 검사가 의미가 있다
      const wrong = await failure(rep.api.patch(`/quotations/${quote.id}/revisions/1`, { version: lineage.version }, { terms: 'x' })); // 계보 version을 개정에 보냄
      expect(wrong.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', currentVersion: rev.version });
      expect(fieldsOf(await failure(prepareUpdateRevision(rep.api, revisionRef(quote.id, rev), { validUntil: PAST }).send()))).toEqual(['validUntil:OUT_OF_RANGE']);
      expect(fieldsOf(await failure(rep.api.patch(`/quotations/${quote.id}/revisions/1`, rev, { validUntil: null })))).toEqual(['validUntil:REQUIRED']);
    });

    it('contactId null로 지우기 / 다른 고객의 담당자 409 CONTACT_NOT_IN_ACCOUNT / 되돌리기', async () => {
      const rev = (await getRev(quote.id, 1)).data;
      const cleared = await prepareUpdateRevision(rep.api, revisionRef(quote.id, rev), { contactId: null, terms: null, validUntil: '2099-11-30' }).send();
      expect(cleared.data).toMatchObject({ terms: null, validUntil: '2099-11-30', version: rev.version + 1 });
      expect((await getQuote(quote.id)).data.contact).toBeNull();
      const e409 = await failure(prepareUpdateRevision(rep.api, revisionRef(quote.id, cleared.data), { contactId: foreign.id }).send());
      expect(e409.problem).toMatchObject({ status: 409, code: 'CONTACT_NOT_IN_ACCOUNT' });
      const back = await prepareUpdateRevision(rep.api, revisionRef(quote.id, cleared.data), { contactId: contactB.id, validUntil: FAR }).send();
      expect(back.data.validUntil).toBe(FAR);
      expect((await getQuote(quote.id)).data.contact?.id).toBe(contactB.id);
    });
  });

  describe('행 저장(PUT lines)', () => {
    const g = (extra: object = {}) => ({ productId: goods.id, quantity: '1.25', unitPrice: '1001', discountRate: '10', ...extra });

    it('금액·세율을 보내면 거부(UNKNOWN_FIELD · TAX_RATE_READ_ONLY)', async () => {
      const rev = (await getRev(quote.id, 1)).data;
      const forged = await failure(putLines(rep, quote, rev, [g({ lineNet: '1', lineTax: '0', lineTotal: '1' })]));
      expect(forged.problem.status).toBe(422);
      expect(fieldsOf(forged).sort()).toEqual(['lines[0].lineNet:UNKNOWN_FIELD', 'lines[0].lineTax:UNKNOWN_FIELD', 'lines[0].lineTotal:UNKNOWN_FIELD']);
      expect(fieldsOf(await failure(putLines(rep, quote, rev, [g({ taxRate: '5' })])))).toEqual(['lines[0].taxRate:TAX_RATE_READ_ONLY']);
    });

    it('전체 교체·서버 계산(행별 반올림 후 합)', async () => {
      const rev = (await getRev(quote.id, 1)).data;
      const saved = await putLines(rep, quote, rev, [g({ description: '첫 행' }), { productId: service.id, quantity: '2', unitPrice: '2500.5' }]);
      expect(saved.etag).toBe(`"${rev.version + 1}"`);
      const s = saved.data;
      // 1.25 × 1001 × 0.9 = 1126.1…→1126, 세액 113 / 2 × 2500.5 = 5001, 세액 500 (행 세율 10%, 행별 반올림 후 합)
      expect(s.lines.map((l) => [l.lineNo, l.quantity, l.unitPrice, l.discountRate, l.taxRate, l.lineNet, l.lineTax, l.lineTotal])).toEqual([
        [1, '1.2500', '1001.0000', '10.00', '10.00', '1126', '113', '1239'],
        [2, '2.0000', '2500.5000', '0.00', '10.00', '5001', '500', '5501'],
      ]);
      expect([s.subtotal, s.taxTotal, s.grandTotal]).toEqual(['6127', '613', '6740']);
      expect(s.lines[0]!.description).toBe('첫 행');
      expect(s.lines[0]!.product).toMatchObject({ id: goods.id, type: 'GOODS', isActive: true, isSellable: true, basePrice: '1001.0000' });
      expect(s.lines[1]!.product.type).toBe('SERVICE');
      expect((await getQuote(quote.id)).data).toMatchObject({ latestSubtotal: '6127', latestGrandTotal: '6740' });
    });

    it('빈 목록 허용(전체 교체 — 같은 내용도 version은 오른다) / 옛 version 412 / If-Match 없이는 428', async () => {
      const rev = (await getRev(quote.id, 1)).data;
      const empty = await putLines(rep, quote, rev, []);
      expect(empty.data).toMatchObject({ lines: [], subtotal: '0', taxTotal: '0', grandTotal: '0', version: rev.version + 1 });
      const stale = await failure(putLines(rep, quote, rev, [g()]));
      expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', currentVersion: rev.version + 1 });
      // If-Match 없이는 428 — 우리 클라이언트는 버전 없이 보낼 수 없으므로 원시 요청으로만 확인한다
      const raw = await rep.fetch(`${base}/api/v1/quotations/${quote.id}/revisions/1/lines`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': rep.csrf() ?? '' }, body: JSON.stringify({ lines: [] }) });
      expect(raw.status).toBe(428);
    });
  });

  it('행 id 유지 = 스냅샷 유지: 상품 이름·기준가가 바뀌어도 id를 보낸 행은 그대로, id 없는 새 행은 새 값', async () => {
    let rev = (await getRev(quote.id, 1)).data;
    rev = (await putLines(rep, quote, rev, [{ productId: goods.id, quantity: '1', unitPrice: '1001' }])).data;
    const old = rev.lines[0]!;
    const renamed = await admin.api.patch<LiveProduct>(`/products/${goods.id}`, goods, { name: `${tag} G 바뀐이름`, basePrice: '9999' });
    goods = renamed.data;
    const kept = (await putLines(rep, quote, rev, [{ id: old.id, productId: goods.id, quantity: '3', unitPrice: '1001' }, { productId: goods.id, quantity: '1', unitPrice: '1001' }])).data;
    expect(kept.lines[0]).toMatchObject({ id: old.id, productName: old.productName, quantity: '3.0000' }); // 스냅샷 유지
    expect(kept.lines[1]!.productName).toBe(`${tag} G 바뀐이름`); // 새 행은 지금 상품 이름
    expect(kept.lines[1]!.id).not.toBe(old.id);
    expect(kept.lines[0]!.product.basePrice).toBe('9999.0000'); // 지금 카탈로그 기준가(단가 수정됨 표시용)
    expect(kept.lines[0]!.unitPrice).toBe('1001.0000');
  });

  describe('calculate', () => {
    const rows = () => [{ productId: goods.id, quantity: '1.25', unitPrice: '1001', discountRate: '10' }];
    const badRows = () => [rows()[0]!, { productId: goods.id, quantity: '', unitPrice: '1.23456' }, { productId: goods.id, quantity: '0', unitPrice: '1' }, { ...rows()[0]!, taxRate: '5' }];
    const big = () => [{ productId: goods.id, quantity: '500000', unitPrice: '1000000' }, { productId: goods.id, quantity: '500000', unitPrice: '1000000' }];

    it('정상: 저장과 같은 값(멱등 키·If-Match 없이), 빈 목록 허용', async () => {
      const ok = await calculate(rep.api, { lines: rows() });
      expect(ok.status).toBe(200);
      expect(ok.data).toMatchObject({ currency: 'KRW', errors: [], subtotal: '1126', taxTotal: '113', grandTotal: '1239' });
      expect(ok.data.lines[0]).toMatchObject({ lineNet: '1126', lineTax: '113', lineTotal: '1239', taxRate: '10.00', quantity: '1.2500' });
      expect((await calculate(rep.api, { lines: [] })).data).toMatchObject({ errors: [], lines: [], subtotal: '0', grandTotal: '0' }); // 빈 목록 허용
    });

    it('잘못된 행 = 금액 null + errors[] 경로, 같은 본문을 저장하면 같은 경로·코드의 422(같은 검증 함수)', async () => {
      const bad = (await calculate(rep.api, { lines: badRows() as never })).data;
      expect(bad.lines[0]!.lineNet).toBe('1126'); // 유효한 행은 값이 온다
      expect(bad.lines[1]).toMatchObject({ lineNet: null, lineTax: null, lineTotal: null });
      expect([bad.subtotal, bad.taxTotal, bad.grandTotal]).toEqual([null, null, null]);
      const codes = bad.errors.map((e) => `${e.field}:${e.code}`);
      expect(codes).toContain('lines[1].quantity:REQUIRED');
      expect(codes).toContain('lines[1].unitPrice:DECIMAL_SCALE_EXCEEDED');
      expect(codes).toContain('lines[3].taxRate:TAX_RATE_READ_ONLY');
      expect(codes.some((c) => c.startsWith('lines[2].quantity:'))).toBe(true);
      const rev = (await getRev(quote.id, 1)).data;
      const saveErr = await failure(putLines(rep, quote, rev, badRows()));
      expect(fieldsOf(saveErr).sort()).toEqual([...codes].sort());
    });

    it('문서 한도: 합이 넘으면 totals(응답은 200 + 합계 null, 저장은 422 마지막 오류)', async () => {
      const rev = (await getRev(quote.id, 1)).data;
      const over = (await calculate(rep.api, { lines: big() })).data;
      expect(over.lines[0]!.lineNet).toBe('500000000000');
      expect(over.grandTotal).toBeNull();
      expect(over.errors.at(-1)).toMatchObject({ field: 'totals', code: 'AMOUNT_LIMIT_EXCEEDED' });
      expect(fieldsOf(await failure(putLines(rep, quote, rev, big()))).at(-1)).toBe('totals:AMOUNT_LIMIT_EXCEEDED');
    });

    it('행 수 한도(200) — 201행은 lines 오류 / 서버가 모르는 최상위 필드는 거부', async () => {
      const many = Array.from({ length: 201 }, () => ({ productId: goods.id, quantity: '1', unitPrice: '1' }));
      const tooMany = (await calculate(rep.api, { lines: many })).data;
      expect(tooMany.grandTotal).toBeNull();
      expect(tooMany.errors.map((e) => `${e.field}:${e.code}`)).toContain('lines:LINE_COUNT_EXCEEDED');
      expect(((await calculate(rep.api, { lines: [], subtotal: '1' } as never)).data as QuotationCalculateOut).errors.map((e) => `${e.field}:${e.code}`)).toContain('subtotal:UNKNOWN_FIELD');
    });
  });

  describe('비활성이 된 품목', () => {
    let gone: LiveProduct;
    let row: { id: string; productId: string; quantity: string; unitPrice: string };
    beforeAll(async () => {
      gone = await product('X', 'GOODS', '700');
      const rev0 = (await getRev(quote.id, 1)).data;
      const saved = await putLines(rep, quote, rev0, [{ productId: gone.id, quantity: '2', unitPrice: '700' }]);
      const off = await admin.api.prepareAction<LiveProduct>(`/products/${gone.id}/actions/deactivate`, gone).send();
      expect(off.data.isActive).toBe(false);
      row = { id: saved.data.lines[0]!.id, productId: gone.id, quantity: '2', unitPrice: '700' };
    }, 30_000);

    it('기존 행(id + 같은 품목)은 그대로 계산(편집 중인 개정을 지정할 때) / 개정을 지정하지 않으면 새 행으로 보아 INACTIVE_PRODUCT', async () => {
      const rev = (await getRev(quote.id, 1)).data;
      expect(rev.lines[0]!.product).toMatchObject({ isActive: false, isSellable: true }); // 화면의 `비활성 품목` 경고 근거
      const withCtx = (await calculate(rep.api, { lines: [row], quotationId: quote.id, revisionNo: 1 })).data;
      expect(withCtx.errors).toEqual([]);
      expect(withCtx.lines[0]!.lineNet).toBe('1400');
      const noCtx = (await calculate(rep.api, { lines: [row] })).data;
      expect(noCtx.errors.map((e) => `${e.field}:${e.code}`)).toEqual(['lines[0].productId:INACTIVE_PRODUCT']);
    });

    it('기존 행은 그대로 저장 / 새 행·id 없는 같은 품목은 INACTIVE_PRODUCT / 모르는 품목은 INVALID_VALUE', async () => {
      const rev = (await getRev(quote.id, 1)).data;
      const old = rev.lines[0]!;
      const kept = await putLines(rep, quote, rev, [{ ...row, quantity: '3' }]);
      expect(kept.data.lines[0]).toMatchObject({ id: old.id, quantity: '3.0000', productName: old.productName });
      expect(fieldsOf(await failure(putLines(rep, quote, kept.data, [{ productId: gone.id, quantity: '1', unitPrice: '700' }])))).toEqual(['lines[0].productId:INACTIVE_PRODUCT']);
      expect(fieldsOf(await failure(putLines(rep, quote, kept.data, [{ productId: gone.id, quantity: '3', unitPrice: '700' }])))).toEqual(['lines[0].productId:INACTIVE_PRODUCT']); // id 없이 같은 품목
      const unknown = (await calculate(rep.api, { lines: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: '1', unitPrice: '1' }] })).data;
      expect(unknown.errors[0]).toMatchObject({ field: 'lines[0].productId', code: 'INVALID_VALUE' });
    });
  });

  describe('목록', () => {
    let q2: QuotationDetail;
    beforeAll(async () => {
      const opp2 = await makeOpportunity(rep, acc.id, `${tag} 기회2`);
      q2 = (await prepareCreateQuotation(rep.api, { opportunityId: opp2.id, validUntil: '2099-06-30' }).send()).data;
    }, 30_000);

    it('필터(opportunityId·accountId)·항목 모양(availableActions 없음)·정렬(견적 번호 오름·내림, 유효기한)', async () => {
      const byOpp = (await rep.api.get<PageQuotationItem>('/quotations', { query: { opportunityId: opp.id } })).data;
      expect(byOpp.items.map((x) => x.id)).toEqual([quote.id]);
      const item = byOpp.items[0]!;
      expect(item).toMatchObject({ status: 'DRAFT', effectiveStatus: 'DRAFT', latestRevisionNo: 1, currency: 'KRW', quoteNumber: quote.quoteNumber });
      expect(item.version).toBe((await getQuote(quote.id)).data.version); // 목록 항목의 version = 계보 version
      expect('availableActions' in item).toBe(false);
      expect('latestRevision' in item).toBe(false);
      const both = (await rep.api.get<PageQuotationItem>('/quotations', { query: { accountId: acc.id, sort: 'quoteNumber' } })).data;
      expect(both.items.map((x) => x.id)).toEqual([quote.id, q2.id].sort((a, b) => (both.items.find((x) => x.id === a)!.quoteNumber < both.items.find((x) => x.id === b)!.quoteNumber ? -1 : 1)));
      const desc = (await rep.api.get<PageQuotationItem>('/quotations', { query: { accountId: acc.id, sort: '-quoteNumber' } })).data;
      expect(desc.items.map((x) => x.id)).toEqual([...both.items].reverse().map((x) => x.id));
      const byExpiry = (await rep.api.get<PageQuotationItem>('/quotations', { query: { accountId: acc.id, sort: 'expiresAt' } })).data;
      expect(byExpiry.items[0]!.id).toBe(q2.id); // 유효기한이 더 빠른 견적이 먼저(2099-06-30 < 2099-12-31)
    });

    it('q = 견적 번호·status 필터·허용 밖 정렬 400·페이지 크기 400, 영업 관리자는 같은 기업의 견적을 본다', async () => {
      expect((await rep.api.get<PageQuotationItem>('/quotations', { query: { accountId: acc.id, q: quote.quoteNumber } })).data.items.map((x) => x.id)).toEqual([quote.id]);
      expect((await rep.api.get<PageQuotationItem>('/quotations', { query: { accountId: acc.id, status: 'DRAFT' } })).data.total).toBe(2);
      expect((await rep.api.get<PageQuotationItem>('/quotations', { query: { accountId: acc.id, status: 'SENT' } })).data.total).toBe(0);
      expect((await failure(rep.api.get('/quotations', { query: { sort: 'status' } }))).problem).toMatchObject({ status: 400, code: 'INVALID_SORT' });
      expect((await failure(rep.api.get('/quotations', { query: { pageSize: 201 } }))).problem.status).toBe(400);
      expect((await mgr.api.get<PageQuotationItem>('/quotations', { query: { accountId: acc.id } })).data.total).toBe(2);
    });
  });

  it('두 번째 계보는 409 SECOND_QUOTATION_LINEAGE(related = 기존 견적, nextAction OPEN_EXISTING) / 작성중에서 개정 작성은 409 INVALID_STATE_TRANSITION(사유 없이도 상태가 먼저)', async () => {
    const dup = await failure(prepareCreateQuotation(rep.api, { opportunityId: opp.id, validUntil: FAR }).send());
    expect(dup.problem).toMatchObject({ status: 409, code: 'SECOND_QUOTATION_LINEAGE', nextAction: 'OPEN_EXISTING' });
    expect(dup.problem.related[0]).toMatchObject({ type: 'quotation', id: quote.id });
    const d = (await getQuote(quote.id)).data;
    const rv = await failure(prepareRevise(rep.api, lineageRef(d), { fromRevisionNo: 1, reason: '가격 조정' }).send());
    expect(rv.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    expect(fieldsOf(await failure(prepareRevise(rep.api, lineageRef(d), { fromRevisionNo: 1, reason: '   ' }).send()))).toEqual(['reason:REASON_REQUIRED']);
    const stale = await failure(prepareRevise(rep.api, { ...lineageRef(d), version: d.version + 7 }, { fromRevisionNo: 1, reason: 'x' }).send());
    expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', currentVersion: d.version });
  });

  describe('영업기회 단건 — create-quotation', () => {
    const createOf = (a: { action: string }[]) => a.find((x) => x.action === 'create-quotation'); // 마지막 항목은 acceptLatestQuotation(C-10)이 될 수 있어 이름으로 찾는다
    let fresh: OpportunityDetail;
    let closedOpp: OpportunityDetail;
    let oppC: OpportunityDetail;
    beforeAll(async () => {
      const reasons = (await rep.api.get<{ items: { id: string; requiresNote: boolean }[] }>('/lookups/code-sets/LOSS_REASON/values')).data.items;
      const lossReasonCode = reasons.find((r) => !r.requiresNote)!.id;
      fresh = await makeOpportunity(rep, acc.id, `${tag} 기회3`);
      // 종결 → INVALID_STATE_TRANSITION
      closedOpp = await makeOpportunity(rep, acc.id, `${tag} 기회3 종결`);
      await rep.api.prepareAction(`/opportunities/${closedOpp.id}/actions/lose`, closedOpp, { lossReasonCode }).send();
      // 고객 보관 → ACCOUNT_ARCHIVED(보관이 종결보다 우선)
      const own = await makeAccount(rep, `${tag} 보관고객`);
      oppC = await makeOpportunity(rep, own.id, `${tag} 보관기회`);
      await rep.api.prepareAction(`/opportunities/${oppC.id}/actions/lose`, oppC, { lossReasonCode }).send();
      await rep.api.prepareAction(`/accounts/${own.id}/actions/archive`, own).send();
    }, 30_000);

    it('relatedCounts.quotations가 숫자, create-quotation = SECOND_QUOTATION_LINEAGE(계보 있음) / 새 기회는 enabled', async () => {
      const o = (await rep.api.get<OpportunityDetail>(`/opportunities/${opp.id}`)).data;
      expect(o.relatedCounts.quotations).toBe(1);
      expect(createOf(o.availableActions)).toEqual({ action: 'create-quotation', enabled: false, reasonCode: 'SECOND_QUOTATION_LINEAGE' });
      const f = (await rep.api.get<OpportunityDetail>(`/opportunities/${fresh.id}`)).data;
      expect(f.relatedCounts.quotations).toBe(0);
      expect(createOf(f.availableActions)).toEqual({ action: 'create-quotation', enabled: true, reasonCode: null });
    });

    it('종결된 영업기회는 INVALID_STATE_TRANSITION, 그 견적은 만들 수 없다(409)', async () => {
      const closed = (await rep.api.get<OpportunityDetail>(`/opportunities/${closedOpp.id}`)).data;
      expect(closed.availableActions.at(-1)).toEqual({ action: 'create-quotation', enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
      expect((await failure(prepareCreateQuotation(rep.api, { opportunityId: closedOpp.id, validUntil: FAR }).send())).problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    });

    it('고객 보관은 ACCOUNT_ARCHIVED(종결보다 우선) — 요청도 409, 고객 단건 건수도 숫자', async () => {
      const arch = (await rep.api.get<OpportunityDetail>(`/opportunities/${oppC.id}`)).data;
      expect(createOf(arch.availableActions)).toEqual({ action: 'create-quotation', enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' });
      expect((await failure(prepareCreateQuotation(rep.api, { opportunityId: oppC.id, validUntil: FAR }).send())).problem).toMatchObject({ status: 409 });
      const a = (await rep.api.get<{ relatedCounts: { quotations: number | null } }>(`/accounts/${acc.id}`)).data;
      expect(a.relatedCounts.quotations).toBe(2);
    });
  });

  describe('종결된 영업기회의 기존 견적', () => {
    let q4: QuotationDetail;
    beforeAll(async () => {
      const o2 = await makeOpportunity(rep, acc.id, `${tag} 기회4`);
      q4 = (await prepareCreateQuotation(rep.api, { opportunityId: o2.id, validUntil: FAR }).send()).data;
      const reasons = (await rep.api.get<{ items: { id: string; requiresNote: boolean }[] }>('/lookups/code-sets/LOSS_REASON/values')).data.items;
      await rep.api.prepareAction(`/opportunities/${o2.id}/actions/lose`, o2, { lossReasonCode: reasons.find((r) => !r.requiresNote)!.id }).send();
    }, 30_000);

    it('읽기만: update·save-lines enabled:false QUOTATION_NOT_EDITABLE(실패 처리가 작성중 견적을 철회했다 — C-09), 저장은 409', async () => {
      const d = (await getQuote(q4.id)).data;
      expect(d.opportunity.status).toBe('LOST');
      const acts = Object.fromEntries(d.availableActions.map((x) => [x.action, [x.enabled, x.reasonCode]]));
      // 영업기회 실패 처리는 유효한 작성중 견적을 자동 철회한다(사유 "기회 Lost") — 그래서 이유는 철회된 개정의 QUOTATION_NOT_EDITABLE
      expect(d.status).toBe('WITHDRAWN');
      expect(acts['update']).toEqual([false, 'QUOTATION_NOT_EDITABLE']);
      expect(acts['save-lines']).toEqual([false, 'QUOTATION_NOT_EDITABLE']);
      const rev = (await getRev(q4.id, 1)).data;
      const err = await failure(putLines(rep, q4, rev, []));
      expect(err.problem.status).toBe(409);
      expect(err).toBeInstanceOf(ApiError);
    });
  });
});
