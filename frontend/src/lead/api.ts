/**
 * Lead 도메인 API 함수 (V2-FE). 계약 원천: backend/openapi/openapi.json → src/api/generated (9bb136f).
 *
 * FE-03b 클라이언트로만 보낸다 — 변경은 버전(If-Match)·`Submission`(멱등 키), 오류는 `ApiError`.
 * 행위 경로는 `POST /leads/{id}/actions/<verb>`. 전환(`convert`)은 멱등 키가 필수라 `prepareAction`(항상 새 키를 만든다)만 쓰고,
 * 같은 제출의 재시도는 폼의 `Submission.resend()`가 같은 키로 보낸다(forms/core).
 */
import type { ApiClient, Submission, Versioned } from '../api/client';
import type {
  LeadConvertIn,
  LeadCreateIn,
  LeadDetail,
  LeadDisqualifyIn,
  LeadItem,
  LeadPatchIn,
  LeadReopenIn,
  LeadTransferIn,
} from '../api/generated';
import { prepareUpdate } from '../customer/api';

export { ApiProvider, useApi } from '../customer/api';
export type { LeadConvertIn, LeadCreateIn, LeadDetail, LeadDisqualifyIn, LeadItem, LeadPatchIn, LeadReopenIn, LeadTransferIn };

/** 코드셋 이름(조회 API `/lookups/code-sets/{codeSet}/values`) — 유입 경로·부적격 사유 */
export const LEAD_SOURCE = 'LEAD_SOURCE';
export const DISQUALIFY_REASON = 'DISQUALIFY_REASON';

export type LeadStatus = LeadDetail['status'];

export const leadPath = (id: string) => `/leads/${encodeURIComponent(id)}`;

/** 행위 이름 = `availableActions[].action` = 경로 조각 */
export type LeadVerb = 'start-contact' | 'qualify' | 'disqualify' | 'reopen' | 'convert' | 'transfer';

type Target = Versioned & { id: string };

export function prepareCreateLead(api: ApiClient, body: LeadCreateIn): Submission<LeadDetail> {
  return api.prepareCreate<LeadDetail>('/leads', body);
}

/** 수정(보낸 필드만) — 멱등 키 없음(PATCH), If-Match = `target.version` */
export function prepareUpdateLead(api: ApiClient, target: Target, body: LeadPatchIn): Submission<LeadDetail> {
  return prepareUpdate<LeadDetail>(api, leadPath(target.id), target, body);
}

const action = <B,>(api: ApiClient, target: Target, verb: LeadVerb, body?: B): Submission<LeadDetail> =>
  api.prepareAction<LeadDetail>(`${leadPath(target.id)}/actions/${verb}`, target, body);

export const prepareStartContact = (api: ApiClient, t: Target) => action(api, t, 'start-contact');
export const prepareQualify = (api: ApiClient, t: Target) => action(api, t, 'qualify');
export const prepareDisqualify = (api: ApiClient, t: Target, body: LeadDisqualifyIn) => action(api, t, 'disqualify', body);
export const prepareReopen = (api: ApiClient, t: Target, body: LeadReopenIn) => action(api, t, 'reopen', body);
export const prepareLeadTransfer = (api: ApiClient, t: Target, body: LeadTransferIn) => action(api, t, 'transfer', body);
/** 전환 — Idempotency-Key 필수(없으면 400): `prepareAction`은 항상 키를 만든다 */
export const prepareConvert = (api: ApiClient, t: Target, body: LeadConvertIn) => action(api, t, 'convert', body);

/** 단계 이동 행위(진행 바) */
export const MOVE_VERB: Partial<Record<LeadStatus, LeadVerb>> = { CONTACTING: 'start-contact', QUALIFIED: 'qualify' };
export function prepareMove(api: ApiClient, t: Target, to: 'CONTACTING' | 'QUALIFIED'): Submission<LeadDetail> {
  return to === 'CONTACTING' ? prepareStartContact(api, t) : prepareQualify(api, t);
}
