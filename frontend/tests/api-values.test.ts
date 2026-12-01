/**
 * FE-03b — Decimal 문자열 불변·표시 포맷, 목록 파라미터 생성, calculate 200 + errors[].
 */
import { describe, expect, it } from 'vitest';
import {
  DASH,
  MAX_PAGE_SIZE,
  buildListParams,
  calculateQuotation,
  createApiClient,
  filterKey,
  formatDecimal,
  formatMoney,
  formatRate,
  isDecimalString,
  normalizeListParams,
  parseDecimalInput,
  parseFieldPath,
  viewCalculation,
  type CalculateResponse,
  type ListParams,
} from '../src/api';
import type { HealthApiV1HealthGetData } from '../src/api/generated';
import { fakeFetch, json } from './helpers/fakeFetch';

describe('Decimal 문자열', () => {
  it('응답의 Decimal은 문자열 그대로(number로 바뀌지 않음, 자릿수 유지)', async () => {
    const body = { amount: { currency: 'USD', amount: '0.10' }, quantity: '1.2500', rate: '10.00', big: '123456789012345.6789' };
    const f = fakeFetch(json(body));
    const res = await createApiClient({ fetch: f.fetch }).get<typeof body>('/x');
    expect(res.data).toEqual(body);
    expect(typeof res.data.quantity).toBe('string');
    expect(res.data.big).toBe('123456789012345.6789'); // number였다면 123456789012345.67
  });

  it('요청 본문의 Decimal도 문자열 그대로 직렬화', async () => {
    const f = fakeFetch(json({}));
    await createApiClient({ fetch: f.fetch }).post('/quotations/calculate', { lines: [{ quantity: '1.25', unitPrice: '1000.0000' }] });
    expect(f.calls[0]!.body).toBe('{"lines":[{"quantity":"1.25","unitPrice":"1000.0000"}]}');
  });

  it.each([
    ['0', {}, '0'],
    ['1126', {}, '1,126'],
    ['85000000', {}, '85,000,000'],
    ['1234567.8', { scale: 2 }, '1,234,567.80'],
    ['0.12', { scale: 2 }, '0.12'],
    ['1.2500', { scale: 4 }, '1.2500'],
    ['1.23456', { scale: 2 }, '1.23456'], // 넘치는 자릿수는 자르거나 반올림하지 않는다
    ['999999999999999.9999', { scale: 4 }, '999,999,999,999,999.9999'], // 부동소수점이면 1000000000000000
    ['-1500', {}, '-1,500'],
    ['1234', { grouping: false }, '1234'],
  ] as const)('formatDecimal(%s, %o) = %s', (v, o, want) => {
    expect(formatDecimal(v, o)).toBe(want);
  });

  it('null·undefined → —, 형식이 아닌 값은 그대로', () => {
    expect(formatDecimal(null)).toBe(DASH);
    expect(formatDecimal(undefined)).toBe(DASH);
    expect(formatDecimal('1e3')).toBe('1e3');
    expect(formatDecimal('abc')).toBe('abc');
  });

  it('통화 자릿수(KRW 0, USD 2)와 율', () => {
    expect(formatMoney('83600000', 'KRW')).toBe('83,600,000');
    expect(formatMoney('1234.5', 'USD')).toBe('1,234.50');
    expect(formatMoney(null, 'KRW')).toBe(DASH);
    expect(formatMoney('10', 'XYZ', { XYZ: 3 })).toBe('10.000');
    expect(formatRate('10.00')).toBe('10.00');
  });

  it('입력 정리: 서버 규칙(부호·지수·앞자리 0 없음)과 같은 실패 코드', () => {
    expect(parseDecimalInput('1,234.5', 4)).toEqual({ ok: true, value: '1234.5' });
    expect(parseDecimalInput('1.23456', 4)).toEqual({ ok: false, code: 'DECIMAL_SCALE_EXCEEDED' });
    expect(parseDecimalInput('1.5', 0)).toEqual({ ok: false, code: 'DECIMAL_SCALE_EXCEEDED' });
    expect(parseDecimalInput('-1', 4)).toEqual({ ok: false, code: 'INVALID_DECIMAL' });
    expect(parseDecimalInput('1e3', 4)).toEqual({ ok: false, code: 'INVALID_DECIMAL' });
    expect(parseDecimalInput('01', 4)).toEqual({ ok: false, code: 'INVALID_DECIMAL' });
    expect(parseDecimalInput('1'.repeat(16), 4)).toEqual({ ok: false, code: 'DECIMAL_PRECISION_EXCEEDED' });
    expect(isDecimalString('10.00')).toBe(true);
    expect(isDecimalString(10)).toBe(false);
  });

  it('decimal 모듈은 부동소수점 변환을 쓰지 않는다', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('../src/api/decimal.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(src).not.toMatch(/parseFloat|Number\(|toFixed|\bMath\./);
  });
});

describe('목록 파라미터', () => {
  it('page·pageSize·sort·q·scope·필터(field[op], 같은 키 반복, in 쉼표)', () => {
    const sp = buildListParams({
      page: 2,
      pageSize: 200,
      sort: ['-expectedAmount', 'name'],
      q: ' 세림 ',
      scope: 'mine',
      filters: {
        status: ['OPEN', 'WON'],
        'expectedAmount[gte]': '1000000.00',
        'stageId[in]': ['s1', 's2'],
        'closedAt[isNull]': true,
        ownerId: undefined,
      },
    });
    expect(sp.toString()).toBe(
      'page=2&pageSize=200&sort=-expectedAmount%2Cname&q=%EC%84%B8%EB%A6%BC&scope=mine' +
        '&closedAt%5BisNull%5D=true&expectedAmount%5Bgte%5D=1000000.00&stageId%5Bin%5D=s1%2Cs2&status=OPEN&status=WON',
    );
    expect(sp.getAll('status')).toEqual(['OPEN', 'WON']);
    expect(sp.get('expectedAmount[gte]')).toBe('1000000.00');
  });

  it('pageSize 200 초과·0·소수는 보내기 전에 거부(잘라내지 않음)', () => {
    expect(MAX_PAGE_SIZE).toBe(200);
    expect(() => buildListParams({ pageSize: 201 })).toThrow(/PAGE_SIZE_EXCEEDED/);
    expect(() => buildListParams({ page: 0 })).toThrow(RangeError);
    expect(() => buildListParams({ pageSize: 1.5 })).toThrow(RangeError);
    expect(() => buildListParams({ limit: 300 })).toThrow(RangeError);
    expect(() => buildListParams({ page: 1, limit: 10 })).toThrow(TypeError);
  });

  it('잘못된 정렬·필터 키·연산자는 거부', () => {
    expect(() => buildListParams({ sort: 'name;drop' })).toThrow(TypeError);
    expect(() => buildListParams({ filters: { 'amount[between]': '1' } })).toThrow(/연산자/);
    expect(() => buildListParams({ filters: { 'a b': '1' } })).toThrow(TypeError);
  });

  it('cursor 목록: limit·cursor', () => {
    expect(buildListParams({ limit: 50, cursor: 'eyJ2IjoxfQ' }).toString()).toBe('limit=50&cursor=eyJ2IjoxfQ');
  });

  it('정규화: 필터 순서가 달라도 같은 결과(캐시 키 안정)', () => {
    const a = normalizeListParams({ filters: { b: '1', a: '2' }, page: 1 });
    const b = normalizeListParams({ page: 1, filters: { a: '2', b: '1' } });
    expect(a).toEqual(b);
  });

  it('filterKey 헬퍼와 생성 타입 기반 필터(화이트리스트 밖은 컴파일 오류)', () => {
    expect(filterKey('createdAt', 'gte')).toBe('createdAt[gte]');
    type Q = { page?: number; status?: Array<'ACTIVE' | 'ARCHIVED'>; 'createdAt[gte]'?: string };
    const ok: ListParams<Q> = { filters: { status: ['ACTIVE'], 'createdAt[gte]': '2026-01-01' } };
    // @ts-expect-error 선언 밖 필터
    const bad: ListParams<Q> = { filters: { 'name[contains]': 'x' } };
    // @ts-expect-error 열거 밖 값
    const bad2: ListParams<Q> = { filters: { status: ['OPEN'] } };
    // 생성 타입이 query 없는 엔드포인트여도 동작
    const none: ListParams<HealthApiV1HealthGetData['query']> = { page: 1 };
    expect([ok, bad, bad2, none].length).toBe(4);
  });
});

describe('calculate 200 + errors[]', () => {
  const res: CalculateResponse = {
    currency: 'KRW',
    lines: [
      { lineNet: '1000000', lineTax: '100000' },
      { lineNet: null, lineTax: null },
      { lineNet: '500', lineTax: '50' },
    ],
    subtotal: null,
    taxTotal: null,
    grandTotal: null,
    errors: [
      { field: 'lines[1].quantity', code: 'DECIMAL_SCALE_EXCEEDED', message: '소수점 이하 4자리까지 입력할 수 있습니다.' },
      { field: 'lines[1].discountRate', code: 'OUT_OF_RANGE', message: '허용 범위를 벗어났습니다.' },
      { field: 'totals', code: 'AMOUNT_LIMIT_EXCEEDED', message: '합계 금액 한도를 넘었습니다.' },
    ],
  };

  it('200 응답이어도 errors[]가 있으면 잘못된 행·합계는 —, 유효 행 값은 그대로', async () => {
    const f = fakeFetch(json(res));
    const out = await calculateQuotation(createApiClient({ fetch: f.fetch }), { lines: [] });
    expect(out.status).toBe(200);
    expect(f.calls[0]!.headers.has('Idempotency-Key')).toBe(false);
    const v = viewCalculation(out.data);
    expect(v.totalsAvailable).toBe(false);
    expect(formatMoney(out.data.grandTotal, 'KRW')).toBe(DASH);
    expect(v.isLineInvalid(0)).toBe(false);
    expect(v.isLineInvalid(1)).toBe(true);
    expect(formatMoney(out.data.lines[1]!.lineNet, 'KRW')).toBe(DASH);
    expect(formatMoney(out.data.lines[0]!.lineNet, 'KRW')).toBe('1,000,000');
    expect(v.lineErrors.get(1)!.map((e) => [e.lineField, e.code])).toEqual([
      ['quantity', 'DECIMAL_SCALE_EXCEEDED'],
      ['discountRate', 'OUT_OF_RANGE'],
    ]);
    expect(v.documentErrors.map((e) => e.field)).toEqual(['totals']);
  });

  it('오류 없음 → 합계 표시', () => {
    const v = viewCalculation({ ...res, lines: [res.lines[0]!], subtotal: '1000000', taxTotal: '100000', grandTotal: '1100000', errors: [] });
    expect(v.totalsAvailable).toBe(true);
    expect(v.lineErrors.size).toBe(0);
  });

  it('필드 경로 해석', () => {
    expect(parseFieldPath('lines[2].quantity')).toEqual(['lines', 2, 'quantity']);
    expect(parseFieldPath('withdrawQuotation.reason')).toEqual(['withdrawQuotation', 'reason']);
    expect(parseFieldPath('')).toEqual([]);
    expect(parseFieldPath("meta['a-b']")).toEqual(['meta', 'a-b']);
  });
});
