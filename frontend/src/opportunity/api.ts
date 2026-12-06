/**
 * 영업기회 도메인 API 함수 (V3-FE). 계약 원천: backend/openapi/openapi.json → src/api/generated (계약 커밋 71d648d).
 *
 * FE-03b 클라이언트로만 보낸다 — 변경은 버전(If-Match)·`Submission`(멱등 키)을 거치고, 오류는 `ApiError`다.
 *   GET   /pipeline-stages                          단계 목록(캐시: `usePipelineStages`)
 *   GET   /opportunities  ·  /opportunities/stage-summary  ·  /opportunities/{id}  ·  /opportunities/{id}/stage-history
 *   POST  /opportunities  ·  PATCH /opportunities/{id}(If-Match)
 *   POST  /opportunities/{id}/actions/{change-stage|lose|reopen|transfer}   (If-Match 필수, 멱등 키 선택 — 새 키를 보낸다)
 * **win 행위는 없다**: 성공(Won)은 견적 수락의 결과다. `withdrawQuotation`은 서버가 409 OPEN_QUOTATION_EXISTS를 준 뒤 견적 철회 사유 칸으로만 보낸다(quotation-flow/WithdrawOnLose).
 * 금액(`Money.amount`)은 Decimal 문자열 — 숫자로 바꾸지 않는다.
 */
import { useQuery } from '@tanstack/react-query';
import type { ApiClient } from '../api/client';
import type { Submission, Versioned } from '../api/client';
import type {
  ChangeStageIn,
  LoseIn,
  Money,
  OpportunityCreateIn,
  OpportunityDetail,
  OpportunityItem,
  OpportunityPatchIn,
  OpportunityTransferIn,
  PipelineStageList,
  PipelineStageOut,
  ReopenIn,
  StageHistoryEntry,
  StageHistoryList,
  StageRef,
  StageSummaryOut,
} from '../api/generated';
import { LOOKUP_STALE_MS } from '../lookups';
import { prepareUpdate } from '../customer/api';

export type {
  ChangeStageIn,
  LoseIn,
  Money,
  OpportunityCreateIn,
  OpportunityDetail,
  OpportunityItem,
  OpportunityPatchIn,
  OpportunityTransferIn,
  PipelineStageOut,
  ReopenIn,
  StageHistoryEntry,
  StageRef,
  StageSummaryOut,
};
export { useApi } from '../customer/api';

export const opportunityPath = (id: string) => `/opportunities/${encodeURIComponent(id)}`;

/** 실패 사유 코드셋 이름(계약: `POST …/lose` 설명, 백엔드 상수 `LOSS_REASON_CODE_SET`) */
export const LOSS_REASON = 'LOSS_REASON';

// ---------------------------------------------------------------- 단계 목록 (조회 계층 방식 캐시)

export const stageKeys = { all: ['lookups', 'pipeline-stages'] as const };

export function pipelineStagesQuery(api: ApiClient) {
  return {
    queryKey: stageKeys.all,
    staleTime: LOOKUP_STALE_MS,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<PipelineStageOut[]> => {
      const items = (await api.get<PipelineStageList>('/pipeline-stages', { signal })).data.items;
      return [...items].sort((a, b) => a.sortOrder - b.sortOrder);
    },
  };
}

/** 기본 파이프라인의 단계(순서대로, 비활성 포함). 5분 캐시 — 화면·모달마다 다시 부르지 않는다 */
export function usePipelineStages(api: ApiClient) {
  return useQuery(pipelineStagesQuery(api));
}

/** 진행(OPEN) 범주의 단계 */
export const openStages = (stages: readonly PipelineStageOut[]) => stages.filter((s) => s.category === 'OPEN');

// ---------------------------------------------------------------- 조회

export function fetchStageHistory(api: ApiClient, id: string, signal?: AbortSignal) {
  return api.get<StageHistoryList>(`${opportunityPath(id)}/stage-history`, { signal });
}

// ---------------------------------------------------------------- 변경

/** 등록 — If-Match 없음, 새 멱등 키. 201 + `Location` + `ETag` */
export function prepareCreateOpportunity(api: ApiClient, body: OpportunityCreateIn): Submission<OpportunityDetail> {
  return api.prepareCreate<OpportunityDetail>('/opportunities', body);
}

/** 수정(보낸 필드만, `null` = 지우기). If-Match = `target.version`, 멱등 키는 보내지 않는다(PATCH는 받지 않는다) */
export function prepareUpdateOpportunity(api: ApiClient, target: Versioned & { id: string }, body: OpportunityPatchIn): Submission<OpportunityDetail> {
  return prepareUpdate<OpportunityDetail>(api, opportunityPath(target.id), target, body);
}

export type OpportunityVerb = 'change-stage' | 'lose' | 'reopen' | 'transfer';
type VerbBody = { 'change-stage': ChangeStageIn; lose: LoseIn; reopen: ReopenIn; transfer: OpportunityTransferIn };

/** 행위 — If-Match(= 지금 보고 있는 상세의 version) + 새 멱등 키. 응답은 최신 `OpportunityDetail` */
export function prepareOpportunityAction<V extends OpportunityVerb>(api: ApiClient, target: Versioned & { id: string }, verb: V, body: VerbBody[V]): Submission<OpportunityDetail> {
  return api.prepareAction<OpportunityDetail>(`${opportunityPath(target.id)}/actions/${verb}`, target, body);
}

// ---------------------------------------------------------------- 표시 보조

/** 진행 중이면 현재 단계 표시명, 아니면 `성공`·`실패` */
export const STATUS_LABEL = { OPEN: '진행 중', WON: '성공', LOST: '실패' } as const;

export function stageOrderIndex(stages: readonly PipelineStageOut[], id: string): number {
  return openStages(stages).findIndex((s) => s.id === id);
}
