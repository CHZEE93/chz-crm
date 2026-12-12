/**
 * ERP 연동 요청 도메인 (V7-FE, screen-spec §9.3) — 계약: backend/openapi/openapi.json `/api/v1/integration/requests` (Backend 계약 커밋 c202731).
 *
 *   GET  /integration/requests                      **cursor 목록**(limit·cursor → nextCursor). 무한 조회 + `더 보기` 버튼. 목록 항목에는 availableActions가 없다
 *   GET  /integration/requests/{id}                 ETag(요청 version), 시도 이력·조치 항목·매핑·availableActions [retry, update-mappings]
 *   POST /integration/requests/{id}/actions/retry   If-Match + **Idempotency-Key 필수**, 본문 {reason}
 *   PUT  /integration/requests/{id}/mappings        If-Match 필수, Idempotency-Key 선택(보내지 않는다), 본문 {customer?, lines?}
 *
 * 값은 서버가 준 것만 쓴다 — 상태·조치 사유 문구·재시도 가능 여부를 화면에서 추측하지 않는다.
 * 식별자(idempotencyKey·eventId·commercialHash)와 요청 id(uuid)는 화면 글자로 내지 않는다(요청 = 견적 번호 + 개정, id는 딥링크 경로에만).
 */
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { ApiClient, ApiResponse, Submission as PostSubmission, Versioned } from '../api/client';
import { buildListParams, type ListParams } from '../api/list';
import { queryKeys } from '../api/query';
import type { CursorPageIntegrationRequestItem, IntegrationRequestSummaryOut, IntegrationMappingsIn, IntegrationRequestDetail, IntegrationRequestItem, IntegrationRetryIn } from '../api/generated';
import type { Submission } from '../forms/core';
export { useApi } from '../customer/api';

export type { IntegrationMappingsIn, IntegrationRequestDetail, IntegrationRequestItem, IntegrationRetryIn };
export type IntegrationStatus = IntegrationRequestItem['status'];
export type ActionCode = NonNullable<IntegrationRequestItem['actionCode']>;

export const INTEGRATION_RESOURCE = 'integration/requests';
/** 연동 요청 화면(메뉴 `ERP 연동 요청`). 견적 화면의 칩·배너 링크도 이 경로다 */
export const INTEGRATION_LIST_PATH = '/admin/integrations';
export const REGION_LIST = 'integration-list';
export const REGION_DRAWER = 'integration-detail';

export const requestPath = (id: string) => `/${INTEGRATION_RESOURCE}/${encodeURIComponent(id)}`;

/** 요청 id 딥링크 — 목록 위에 그 요청의 서랍이 열린다(`?request=`). 견적 화면의 연동 칩·배너가 요청 id를 알 때 쓴다 */
export const integrationRequestPath = (id: string) => `${INTEGRATION_LIST_PATH}?request=${encodeURIComponent(id)}`;
/** 견적 개정 하나의 연동 요청 목록(`?revision=`, 서버 필터 sourceRevisionId). 요청 id를 모를 때 */
export const integrationRevisionPath = (revisionId: string) => `${INTEGRATION_LIST_PATH}?revision=${encodeURIComponent(revisionId)}`;

export const DASH = '—';

/** 요청을 가리키는 이름 = 견적 번호 + 개정 번호(PM 결정 — 별도 요청 번호·uuid는 화면에 내지 않는다). 형식은 견적 화면의 개정 표기와 같다 */
export const requestLabel = (q: { quoteNumber: string; revisionNo: number }) => `${q.quoteNumber} 개정 ${q.revisionNo}`;

// ---------------------------------------------------------------- 문구

export const STATUS_TABS: readonly {
  value: '' | IntegrationStatus;
  label: string;
}[] = [
  { value: '', label: '전체' },
  { value: 'PENDING', label: '대기' },
  { value: 'PROCESSING', label: '처리중' },
  { value: 'SUCCEEDED', label: '성공' },
  { value: 'RETRYABLE_FAILURE', label: '재시도 대기' },
  { value: 'ACTION_REQUIRED', label: '조치 필요' },
];

/** 조치 사유 코드 이름(필터·문제 표시용 짧은 이름). 사용자 문구·할 일은 서버의 actionMessage·actionGuidance를 쓴다(integration-contract §5.0) */
export const ACTION_CODE_LABEL: Record<ActionCode, string> = {
  UNMAPPED_CUSTOMER: '고객 미매핑',
  UNMAPPED_ITEM: '품목 미매핑',
  UOM_MISMATCH: '단위 불일치',
  AMOUNT_MISMATCH: '금액 불일치',
  REJECTED: 'ERP 거부',
  RETRY_EXHAUSTED: '자동 재시도 소진',
};

export const RESULT_LABEL: Record<NonNullable<IntegrationRequestDetail['attempts'][number]['result']>, string> = {
  ACCEPTED: '접수됨',
  DUPLICATE: '기존 주문 확인',
  RETRYABLE_ERROR: '일시 오류',
  PERMANENT_ERROR: '영구 오류',
  ACTION_REQUIRED: '조치 필요',
  CLAIM_EXPIRED: '점유 만료',
};
export const TRIGGER_LABEL = {
  AUTO: '자동',
  MANUAL_RESUME: '수동 재개',
} as const;

export const INTEGRATION_TEXT = {
  loading: '연동 요청을 불러오는 중입니다.',
  empty: '연동 요청이 없습니다.',
  emptyHint: '견적 수락 시 ERP 수주 요청이 만들어집니다.',
  noResults: '조건에 맞는 연동 요청이 없습니다.',
  more: '더 보기',
  moreBusy: '불러오는 중…',
  moreError: '다음 연동 요청을 불러오지 못했습니다.',
  genericAction: '수주 요청에 조치가 필요합니다. 요청 참조로 연동 운영자에게 문의해주세요.',
  autoRetry: '자동으로 다시 시도합니다.',
  mappingNote: '이 매핑은 이후 다른 요청에도 적용됩니다.',
  mappingKept: '요청 키·상업 스냅샷·금액은 바뀌지 않습니다.',
  uomNote: '수량 환산이 필요한 매핑은 여기서 처리할 수 없습니다.',
  retryNote: '같은 요청을 다시 보냅니다. 요청 키·상업 스냅샷·금액은 바뀌지 않고, 자동 재시도 횟수는 0으로 돌아갑니다.',
  retryHint: '감사 기록에 남습니다.',
  retried: '재시도를 요청했습니다.',
  mappingSaved: '매핑을 저장했습니다.',
} as const;

// ---------------------------------------------------------------- 목록(cursor 무한 조회)

export const FEED_PAGE = 30;
export const DEFAULT_SORT = '-createdAt';
export const SORT_KEYS = ['createdAt', 'updatedAt', 'nextAttemptAt'] as const;

export interface IntegrationQuery {
  status?: IntegrationStatus | '';
  actionCode?: ActionCode | '';
  /** 견적 개정 id(서버 필터 sourceRevisionId) */
  revisionId?: string;
  q?: string;
  sort?: string;
}

export function integrationParams(p: IntegrationQuery): ListParams {
  const filters: Record<string, string> = {};
  if (p.status) filters.status = p.status;
  if (p.actionCode) filters.actionCode = p.actionCode;
  if (p.revisionId) filters.sourceRevisionId = p.revisionId;
  return {
    limit: FEED_PAGE,
    sort: p.sort || DEFAULT_SORT,
    q: p.q || undefined,
    filters,
  };
}

/** 최신순 이어 불러오기. 키 `['integration/requests','list',…]`는 재개·매핑 정정 뒤 무효화 대상 */
export function useIntegrationFeed(api: ApiClient, p: IntegrationQuery) {
  const params = integrationParams(p);
  return useInfiniteQuery({
    queryKey: queryKeys.list(INTEGRATION_RESOURCE, params),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      api.get<CursorPageIntegrationRequestItem>(`/${INTEGRATION_RESOURCE}`, {
        signal,
        query: buildListParams({ ...params, cursor: pageParam }),
      }),
    getNextPageParam: (last) => last.data.nextCursor ?? undefined,
  });
}

/**
 * 상태별 건수(`GET /integration/requests/summary`) — 목록과 같은 조건 중 **상태만 뺀 것**(status를 보내면 400 INVALID_FILTER).
 * 검색어·조치 사유·개정 필터가 바뀌면 같은 값으로 다시 조회한다. 실패해도 목록은 보이고 건수 자리만 빈다(호출부가 `data` 없음으로 처리).
 */
export function useIntegrationSummary(api: ApiClient, p: Omit<IntegrationQuery, 'status' | 'sort'>) {
  const params: ListParams = { q: p.q || undefined, filters: { ...(p.actionCode ? { actionCode: p.actionCode } : {}), ...(p.revisionId ? { sourceRevisionId: p.revisionId } : {}) } };
  return useQuery({
    queryKey: [INTEGRATION_RESOURCE, 'summary', ...queryKeys.list(INTEGRATION_RESOURCE, params).slice(2)],
    queryFn: ({ signal }) => api.get<IntegrationRequestSummaryOut>(`/${INTEGRATION_RESOURCE}/summary`, { signal, query: buildListParams(params) }),
    placeholderData: keepPreviousData,
  });
}

export const detailKey = (id: string) => queryKeys.detail(INTEGRATION_RESOURCE, id);

// ---------------------------------------------------------------- 변경

/** 수동 재개 — If-Match = 요청 version, 멱등 키 필수(새 키; 같은 제출의 재전송만 같은 키 — `Submission`이 쥔다) */
export function prepareRetry(api: ApiClient, target: Versioned & { id: string }, body: IntegrationRetryIn): PostSubmission<IntegrationRequestDetail> {
  return api.prepareAction<IntegrationRequestDetail>(`${requestPath(target.id)}/actions/retry`, target, body);
}

/** 매핑 등록·정정(PUT) — If-Match 필수, 멱등 키는 보내지 않는다(선택 헤더). 응답은 최신 상세 */
export function prepareMappings(api: ApiClient, target: Versioned & { id: string }, body: IntegrationMappingsIn): Submission<IntegrationRequestDetail> {
  const send = () => api.put<IntegrationRequestDetail>(`${requestPath(target.id)}/mappings`, target, body);
  return { send, resend: send, canResend: false };
}

export type DetailResponse = ApiResponse<IntegrationRequestDetail>;

/** 서버 availableActions에서 한 행위(없으면 undefined = 버튼 없음) */
export function findAction(d: Pick<IntegrationRequestDetail, 'availableActions'> | undefined, name: 'retry' | 'update-mappings') {
  return d?.availableActions.find((a) => a.action === name);
}

/** 가장 최근 시도(번호가 가장 큰 것) */
export function lastAttempt(d: Pick<IntegrationRequestDetail, 'attempts'>) {
  return d.attempts.reduce<IntegrationRequestDetail['attempts'][number] | null>((best, a) => (!best || a.attemptNo > best.attemptNo ? a : best), null);
}
