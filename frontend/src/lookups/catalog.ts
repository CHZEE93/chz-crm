/**
 * 상품 등록·수정의 선택지 조회 (V5-FE-b) — `queries.ts`와 같은 방식(5분 신선, 창 초점 재조회 끔, 키 `['lookups', …]`).
 * 계약: `GET /lookups/units-of-measure`(전체 `{items:[{id,code,name,decimalPlaces}]}`), `GET /lookups/tax-rates`(활성만, 기본 세율이 먼저).
 * 둘 다 로그인만 하면 읽을 수 있다. 기존 `queries.ts`·`LookupSelect.tsx`는 고치지 않고 이 파일만 더한다.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ApiClient } from '../api/client';
import type { TaxRateList, TaxRateOut, UnitOfMeasureList, UnitOfMeasureOut } from '../api/generated';
import { formatDecimal } from '../api/decimal';
import type { Option } from '../forms';
import { LOOKUP_STALE_MS } from './queries';

export type { TaxRateOut, UnitOfMeasureOut };

export const catalogLookupKeys = {
  units: ['lookups', 'units-of-measure'] as const,
  taxRates: ['lookups', 'tax-rates'] as const,
};

export function unitsOfMeasureQuery(api: ApiClient) {
  return {
    queryKey: catalogLookupKeys.units,
    staleTime: LOOKUP_STALE_MS,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<UnitOfMeasureOut[]> => (await api.get<UnitOfMeasureList>('/lookups/units-of-measure', { signal })).data.items,
  };
}

export function taxRatesQuery(api: ApiClient) {
  return {
    queryKey: catalogLookupKeys.taxRates,
    staleTime: LOOKUP_STALE_MS,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<TaxRateOut[]> => (await api.get<TaxRateList>('/lookups/tax-rates', { signal })).data.items,
  };
}

/** 판매 단위 전체(이름 순은 서버 순서 그대로) */
export function useUnitsOfMeasure(api: ApiClient): UseQueryResult<UnitOfMeasureOut[]> {
  return useQuery(unitsOfMeasureQuery(api));
}

/** 활성 세율(기본 세율이 먼저) */
export function useTaxRates(api: ApiClient): UseQueryResult<TaxRateOut[]> {
  return useQuery(taxRatesQuery(api));
}

/** 단위 → 선택지 `이름 (코드)` */
export function uomOption(u: UnitOfMeasureOut): Option {
  return { value: u.id, label: `${u.name} (${u.code})` };
}

/** 세율 표시: 문자열 그대로 뒤 0만 뺀다(`10.0000` → `10%`, `10.5000` → `10.5%`). 숫자로 바꾸지 않는다 */
export function formatTaxRate(rate: string): string {
  const out = formatDecimal(rate, { scale: 0, grouping: false });
  return (/^-?\d+\.\d+$/.test(out) ? out.replace(/\.?0+$/, '') : out) + '%';
}

/** 세율 → 선택지 `코드 10%` */
export function taxRateLabel(t: Pick<TaxRateOut, 'code' | 'rate'>): string {
  return `${t.code} ${formatTaxRate(t.rate)}`;
}

export function taxRateOption(t: TaxRateOut): Option {
  return { value: t.id, label: taxRateLabel(t) };
}
