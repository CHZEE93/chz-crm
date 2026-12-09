/**
 * 대시보드 조회 API 함수 (V8-FE). 계약 원천: backend/openapi/openapi.json → src/api/generated (C-13 계약 커밋 2333c5c).
 * 모두 GET·읽기 전용, 권한 `report.read`(영업 담당자 OWN · 영업 관리자 COMPANY — 범위는 서버가 정한다).
 *
 *   /reports/pipeline-summary?from&to      기준일 = 예상 수주일
 *   /reports/close-performance?from&to     기준일 = 종료일
 *   /reports/owner-performance?from&to     기준일 = 종료일
 *   /reports/quotation-summary             기간 없음(현재 시점)
 * from·to = YYYY-MM-DD(기업 시간대, 양끝 포함, 둘 다 선택). 금액은 통화별 배열 — 통화 간 합산은 없다.
 */
import { useQuery } from '@tanstack/react-query';
import type { ApiClient } from '../api/client';
import type { CloseSummary, OwnerSummary, PipelineSummary, QuotationSummary } from '../api/generated';

export type { CloseSummary, OwnerSummary, PipelineSummary, QuotationSummary };

export type ReportKey = 'pipeline-summary' | 'close-performance' | 'owner-performance' | 'quotation-summary';
export interface ReportRange {
  from: string;
  to: string;
}

const hasPeriod = (k: ReportKey) => k !== 'quotation-summary';

export function reportQuery<T>(api: ApiClient, key: ReportKey, range: ReportRange) {
  const query: Record<string, string> = {};
  if (hasPeriod(key)) {
    if (range.from) query.from = range.from;
    if (range.to) query.to = range.to;
  }
  return {
    // 견적 상태 카운트는 기간과 무관하다 — 키에 기간을 넣지 않는다
    queryKey: ['reports', key, hasPeriod(key) ? query : null] as const,
    queryFn: async ({ signal }: { signal?: AbortSignal }) => (await api.get<T>(`/reports/${key}`, { signal, query })).data,
  };
}

export function useReport<T>(api: ApiClient, key: ReportKey, range: ReportRange, enabled = true) {
  return useQuery({ ...reportQuery<T>(api, key, range), enabled });
}
