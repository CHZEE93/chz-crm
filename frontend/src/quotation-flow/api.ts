/**
 * 견적 상태 전이 API 함수 (V6-FE-b). 계약 원천: backend/openapi/openapi.json → src/api/generated (C-09 계약 커밋 fc3849c).
 *
 *   POST /quotations/{id}/revisions/{revNo}/actions/{submit|approve|reject|send|decline|withdraw}
 *        If-Match = **개정 version**(계보 version이 아니다), 멱등 키 = 보내기마다 새 키. 응답 = `QuotationRevisionDetail` + ETag(개정 version)
 *   POST /quotations/{id}/actions/revise   If-Match = **계보 version**, 응답 = `QuotationDetail`
 *        원본이 SENT면 철회 + 새 DRAFT를 한 번에(`reason` = 철회 사유), 만료본은 서버가 만료를 기록한 뒤 복사
 *   GET  /quotations?status=PENDING_APPROVAL   승인함 목록(계보 단위, 최신 개정 기준)
 *
 * 수락(accept)은 `quotation-accept`의 모달이 보낸다(이 폴더는 버튼만 잇는다). 만료·유효기간 판단은 서버의 effectiveStatus·availableActions를 쓴다 — 화면에서 다시 계산하지 않는다.
 */
import type { ApiClient, Submission, Versioned } from '../api/client';
import type {
  QuotationDeclineIn,
  QuotationDetail,
  QuotationItem,
  QuotationRejectIn,
  QuotationRevisionDetail,
  QuotationRevisionSummary,
  QuotationSendIn,
  QuotationWithdrawIn,
  ReviseIn,
  StatusHistoryEntry,
} from '../api/generated';

export type { QuotationDetail, QuotationItem, QuotationRevisionDetail, QuotationRevisionSummary, StatusHistoryEntry, ReviseIn };
export { useApi } from '../customer/api';

export type QuotationStatus = QuotationRevisionDetail['status'];
export type QuotationVerb = 'submit' | 'approve' | 'reject' | 'send' | 'decline' | 'withdraw';

interface VerbBody {
  submit: undefined;
  approve: undefined;
  reject: QuotationRejectIn;
  send: QuotationSendIn;
  decline: QuotationDeclineIn;
  withdraw: QuotationWithdrawIn;
}

/** 전이에 필요한 개정의 최소 모양 — If-Match는 이 `version`이다 */
export type RevisionTarget = Pick<QuotationRevisionDetail, 'quotationId' | 'revisionNo' | 'version'>;

export const quotationPath = (id: string) => `/quotations/${encodeURIComponent(id)}`;
export const revisionPath = (id: string, revisionNo: number) => `${quotationPath(id)}/revisions/${revisionNo}`;
/** 견적 문서 화면 경로(`screens.ts`의 `quotes/:lineageId`) — 개정은 `?rev=n` */
export const quotationHref = (id: string, revisionNo?: number) => `/quotes/${encodeURIComponent(id)}${revisionNo ? `?rev=${revisionNo}` : ''}`;

/** 전이 행위 — If-Match(= 지금 보고 있는 개정의 version) + 새 멱등 키. 응답은 최신 `QuotationRevisionDetail` */
export function prepareQuotationAction<V extends QuotationVerb>(api: ApiClient, target: RevisionTarget, verb: V, ...body: VerbBody[V] extends undefined ? [] : [VerbBody[V]]): Submission<QuotationRevisionDetail> {
  return api.prepareAction<QuotationRevisionDetail>(`${revisionPath(target.quotationId, target.revisionNo)}/actions/${verb}`, { version: target.version }, body[0]);
}

/** 개정 작성 — If-Match = 계보 version. SENT에서는 철회 + 새 DRAFT를 한 번에 */
export function prepareRevise(api: ApiClient, lineage: Versioned & { id: string }, body: ReviseIn): Submission<QuotationDetail> {
  return api.prepareAction<QuotationDetail>(`${quotationPath(lineage.id)}/actions/revise`, lineage, body);
}

/** 전이가 성공하면 다시 조회할 것: 견적 목록·승인함·단건 + 영업기회(관련 패널의 견적 요약) */
export const QUOTATION_REFRESH_KEYS = [['quotations'], ['opportunities']] as const;

export const APPROVAL_STATUS = 'PENDING_APPROVAL' as const;
