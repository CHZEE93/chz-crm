/**
 * V6-FE-a 견적 API 함수·행 도우미 — If-Match에 쓰는 version이 둘(계보 / 개정)임을 타입과 요청으로 확인하고,
 * calculate는 멱등 키·If-Match 없이 보내며, 요청 행에 taxRate가 들어가지 않고 Decimal 문자열이 그대로 가는지 본다.
 */
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../src/api/client';
import { LINE_IN_FIELDS, calculate, lineageRef, prepareCreateQuotation, preparePutLines, prepareRevise, prepareUpdateRevision, quotationHref, revisionRef, toLineIn, type EditLine } from '../src/quotation/api';
import { blankLine, changedCount, linesSignature, sameDecimal, trimZeros } from '../src/quotation/lineLogic';
import { fakeFetch, json } from './helpers/fakeFetch';

const line = (over: Partial<EditLine> = {}): EditLine => ({ key: 'k1', id: 'L1', product: { value: 'P1', label: 'P-1 상품' }, description: '', quantity: '10.0000', unitPrice: '5200000.0000', discountRate: '', meta: null, ...over });

describe('If-Match: 계보 version과 개정 version', () => {
  it('개정 작성은 계보 version, 조건 수정·행 교체는 개정 version', async () => {
    const f = fakeFetch(json({}));
    const api = createApiClient({ fetch: f.fetch });
    const lineage = lineageRef({ id: 'Q1', version: 3 });
    const rev = revisionRef('Q1', { revisionNo: 2, version: 9 });
    await prepareRevise(api, lineage, { fromRevisionNo: 2, reason: '재협의' }).send();
    await prepareUpdateRevision(api, rev, { terms: null }).send();
    await preparePutLines(api, rev, { lines: [] }).send();
    expect(f.calls.map((c) => [c.method, new URL(c.url, 'http://x').pathname, c.headers.get('If-Match')])).toEqual([
      ['POST', '/api/v1/quotations/Q1/actions/revise', '"3"'],
      ['PATCH', '/api/v1/quotations/Q1/revisions/2', '"9"'],
      ['PUT', '/api/v1/quotations/Q1/revisions/2/lines', '"9"'],
    ]);
    expect(f.calls[0]!.headers.get('Idempotency-Key')).toBeTruthy(); // 행위 POST는 새 멱등 키
    expect(f.calls[1]!.headers.get('Idempotency-Key')).toBeNull(); // PATCH·PUT은 멱등 키를 받지 않는다
    expect(f.calls[2]!.headers.get('Idempotency-Key')).toBeNull();
    expect(JSON.parse(f.calls[2]!.body!)).toEqual({ lines: [] }); // 빈 목록도 그대로(전체 교체)
  });

  it('타입: 계보 ref를 개정 호출에, 개정 ref를 계보 호출에 넘기면 컴파일 오류', () => {
    const api = createApiClient({ fetch: fakeFetch(json({})).fetch });
    const lineage = lineageRef({ id: 'Q1', version: 3 });
    const rev = revisionRef('Q1', { revisionNo: 1, version: 2 });
    // @ts-expect-error 계보 version으로 개정 PATCH를 보낼 수 없다
    void (() => prepareUpdateRevision(api, lineage, {}));
    // @ts-expect-error 개정 version으로 개정 만들기를 보낼 수 없다
    void (() => prepareRevise(api, rev, { fromRevisionNo: 1, reason: 'x' }));
    // @ts-expect-error 단건 응답(version만 있는 객체)을 그대로 넘길 수 없다
    void (() => preparePutLines(api, { id: 'Q1', version: 1 }, { lines: [] }));
    expect(lineage.kind).toBe('lineage');
    expect(rev.kind).toBe('revision');
  });

  it('생성은 If-Match 없이 새 멱등 키', async () => {
    const f = fakeFetch(json({}, 201, { ETag: '"1"' }));
    await prepareCreateQuotation(createApiClient({ fetch: f.fetch }), { opportunityId: 'O1', validUntil: '2027-01-01' }).send();
    expect(f.calls[0]!.headers.get('If-Match')).toBeNull();
    expect(f.calls[0]!.headers.get('Idempotency-Key')).toBeTruthy();
  });

  it('calculate: 항상 POST, 멱등 키·If-Match 없음, 본문 그대로', async () => {
    const f = fakeFetch(json({ errors: [], lines: [], subtotal: null, taxTotal: null, grandTotal: null, currency: 'KRW' }));
    const api = createApiClient({ fetch: f.fetch, getCsrfToken: () => 'csrf-1' });
    await calculate(api, { lines: [{ productId: 'P1', quantity: '1', unitPrice: '1' }], quotationId: 'Q1', revisionNo: 2 });
    const c = f.calls[0]!;
    expect(c.method).toBe('POST');
    expect(new URL(c.url, 'http://x').pathname).toBe('/api/v1/quotations/calculate');
    expect(c.headers.get('Idempotency-Key')).toBeNull();
    expect(c.headers.get('If-Match')).toBeNull();
    expect(c.headers.get('X-CSRF-Token')).toBe('csrf-1'); // CSRF는 필요
  });
});

describe('요청 행', () => {
  it('taxRate는 어떤 행에서도 요청에 들어가지 않는다(편집 행에 세율이 있어도)', () => {
    const l = line({ meta: { productCode: 'P-1', productName: '상품', uomCode: 'EA', type: 'GOODS', isActive: true, isSellable: true, basePrice: '1', taxRate: '10.00' } });
    const body = toLineIn(l);
    expect(JSON.stringify(body)).not.toContain('taxRate');
    expect(Object.keys(body).sort()).toEqual(['id', 'productId', 'quantity', 'unitPrice']);
  });

  it('화면 상태 객체를 펼쳐 보내지 않는다 — 금액·세율·품목 정보 등 선언 밖 값이 행에 붙어 있어도 QuotationLineIn 필드만 나간다', () => {
    const dirty = { ...line({ discountRate: '5', description: '메모' }), lineNet: '1', lineTax: '2', lineTotal: '3', taxRate: '10.00', productCode: 'P-1', meta: { taxRate: '10.00' }, rid: 'x' } as unknown as EditLine;
    const body = toLineIn(dirty);
    expect(Object.keys(body).every((k) => (LINE_IN_FIELDS as readonly string[]).includes(k))).toBe(true);
    expect(Object.keys(body).sort()).toEqual(['description', 'discountRate', 'id', 'productId', 'quantity', 'unitPrice']);
  });

  it('기존 행은 id를 유지, 새 행은 id 없음, 빈 할인율·설명은 생략, Decimal은 문자열 그대로', () => {
    expect(toLineIn(line())).toEqual({ id: 'L1', productId: 'P1', quantity: '10.0000', unitPrice: '5200000.0000' });
    expect('id' in toLineIn(line({ id: null }))).toBe(false);
    expect(toLineIn(line({ discountRate: '12.50', description: '  설명  ', unitPrice: '999999999.9999' }))).toEqual({ id: 'L1', productId: 'P1', quantity: '10.0000', unitPrice: '999999999.9999', discountRate: '12.50', description: '설명' });
    expect(typeof toLineIn(line()).quantity).toBe('string');
  });

  it('서명: 품목 없는 행은 요청에서 빠지고, 같은 입력이면 같은 서명', () => {
    const a = [line(), line({ key: 'k2', id: null, product: null })];
    expect(linesSignature(a)).toBe(linesSignature([line()]));
    expect(linesSignature([line({ quantity: '11' })])).not.toBe(linesSignature([line()]));
  });
});

describe('문자열 Decimal 도우미·변경 수', () => {
  it('끝 0 정리와 같은 값 비교(Number 변환 없음)', () => {
    expect(trimZeros('5200000.0000')).toBe('5200000');
    expect(trimZeros('12.50')).toBe('12.5');
    expect(trimZeros('100')).toBe('100');
    expect(trimZeros('0.0000')).toBe('0');
    expect(sameDecimal('5200000.0000', '5200000')).toBe(true);
    expect(sameDecimal('1.10', '1.2')).toBe(false);
    expect(sameDecimal(null, '1')).toBe(false);
  });

  it('저장되지 않은 변경 수: 바뀐 행 + 추가 + 삭제, 순서만 바뀌면 1', () => {
    const base = [line(), line({ key: 'k2', id: 'L2' }), line({ key: 'k3', id: 'L3' })];
    expect(changedCount(base, base)).toBe(0);
    expect(changedCount(base, [base[0]!, { ...base[1]!, quantity: '2' }, base[2]!])).toBe(1);
    expect(changedCount(base, [...base, blankLine()])).toBe(1);
    expect(changedCount(base, [base[0]!, base[1]!])).toBe(1);
    expect(changedCount(base, [base[1]!, base[0]!, base[2]!])).toBe(1);
    expect(changedCount(base, [base[0]!, { ...base[1]!, quantity: '2' }, blankLine()])).toBe(3); // 바뀐 행 1 + 추가 1 + 삭제 1
  });

  it('화면 경로: 최신 개정은 ?rev 없음', () => {
    expect(quotationHref('Q1')).toBe('/quotes/Q1');
    expect(quotationHref('Q1', { rev: 2 })).toBe('/quotes/Q1?rev=2');
    expect(quotationHref('Q 1', { rev: null, tab: 'history' })).toBe('/quotes/Q%201?tab=history');
  });
});
