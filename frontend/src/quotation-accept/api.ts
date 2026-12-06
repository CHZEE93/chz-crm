/**
 * 견적 수락 API (V6-FE-c) — 계약: backend/openapi/openapi.json `…/revisions/{revNo}/actions/accept` (Backend C-10 계약 커밋 ad6bcaa).
 *
 * - 수락 POST는 `Idempotency-Key` 필수 + `If-Match` = **개정** version. `prepareAction`이 새 키를 만들고, 같은 제출의 재시도는 `resend()`(같은 키), 입력을 고친 재제출은 새 `prepare`(새 키).
 * - 증빙은 참조 문자열만이다(파일 업로드 없음). 이 모듈은 증빙·수락 정보를 로그·URL·저장소에 남기지 않는다.
 * - 영업기회 `수락 바로가기`(acceptLatestQuotation)는 대상 개정 참조가 없다 → `findLatestRevisionRef`가 `GET /quotations?opportunityId=`로 유일한 계보의 최신 개정을 찾는다.
 */
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ApiClient, ApiResponse, Submission } from '../api/client';
import type { IntegrationSummary, PageQuotationItem, QuotationAcceptIn, QuotationRevisionDetail } from '../api/generated';
import { listQuery } from '../api/query';
import type { ListPage } from '../list/useListQuery';
import type { ContactRow } from '../customer/api';

export type { IntegrationSummary, QuotationAcceptIn, QuotationRevisionDetail };
export type AcceptChannel = QuotationAcceptIn['channel'];
export type IntegrationStatus = IntegrationSummary['status'];

export const QUOTATION_RESOURCE = 'quotations';

/** 수락 뒤(또는 409로 상태가 어긋난 걸 안 뒤) 다시 조회할 것: 견적(헤더·이력)·영업기회(성공 처리·관련 패널)·목록 */
export const ACCEPT_REFRESH_KEYS = [[QUOTATION_RESOURCE], ['opportunities']] as const;

export const CHANNEL_OPTIONS: ReadonlyArray<{ value: AcceptChannel; label: string }> = [
  { value: 'EMAIL', label: '이메일' },
  { value: 'SIGNED_DOCUMENT', label: '서명문서' },
  { value: 'PURCHASE_ORDER', label: '구매주문서' },
  { value: 'OTHER', label: '기타' },
];
export const CHANNEL_LABEL: Record<AcceptChannel, string> = { EMAIL: '이메일', SIGNED_DOCUMENT: '서명문서', PURCHASE_ORDER: '구매주문서', OTHER: '기타' };

const revisionPath = (quotationId: string, revisionNo: number) => `/${QUOTATION_RESOURCE}/${encodeURIComponent(quotationId)}/revisions/${revisionNo}`;

/** 개정 단건(ETag = 개정 version). 412 뒤 최신 버전을 읽을 때 쓴다 */
export function getRevision(api: ApiClient, quotationId: string, revisionNo: number, signal?: AbortSignal): Promise<ApiResponse<QuotationRevisionDetail>> {
  return api.get<QuotationRevisionDetail>(revisionPath(quotationId, revisionNo), { signal });
}

export interface AcceptTarget {
  quotationId: string;
  revisionNo: number;
  /** If-Match — 개정의 version(계보 version 아님) */
  version: number;
}

/** 수락 POST 한 번(새 멱등 키). 본문은 만들 때 고정된다 */
export function prepareAcceptQuotation(api: ApiClient, target: AcceptTarget, body: QuotationAcceptIn): Submission<QuotationRevisionDetail> {
  return api.prepareAction<QuotationRevisionDetail>(`${revisionPath(target.quotationId, target.revisionNo)}/actions/accept`, { version: target.version }, body);
}

/** 그 고객의 활성 담당자(수락 모달의 선택지). 서버가 한 번 더 검증한다(422 INVALID_CHOICE) */
export function useAcceptContacts(api: ApiClient, accountId: string): UseQueryResult<ContactRow[]> {
  return useQuery({
    ...listQuery<ListPage<ContactRow>>(api, 'contacts', { page: 1, pageSize: 100, sort: 'name', filters: { accountId, status: 'ACTIVE' } }),
    select: (r) => r.data.items,
  });
}

export interface LatestRevisionRef {
  quotationId: string;
  revisionNo: number;
  quoteNumber: string;
  effectiveStatus: PageQuotationItem['items'][number]['effectiveStatus'];
}

/**
 * 영업기회의 견적(계보는 기회당 하나) → 최신 개정 참조. 견적이 없으면 null.
 * 영업기회 헤더의 `고객 수락 기록`(acceptLatestQuotation)이 모달을 열기 전에 부른다 — 이어서 `getRevision`으로 개정 단건을 읽어 모달에 넘긴다.
 */
export async function findLatestRevisionRef(api: ApiClient, opportunityId: string, signal?: AbortSignal): Promise<LatestRevisionRef | null> {
  const res = await api.get<PageQuotationItem>(`/${QUOTATION_RESOURCE}`, { query: { opportunityId, page: 1, pageSize: 2 }, signal });
  const q = res.data.items[0];
  return q ? { quotationId: q.id, revisionNo: q.latestRevisionNo, quoteNumber: q.quoteNumber, effectiveStatus: q.effectiveStatus } : null;
}
