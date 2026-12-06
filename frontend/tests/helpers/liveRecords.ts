// 실서버 대조 시험 공통 — 활동·Task 대조가 쓰는 고객·담당자·Lead·영업기회(진행 중·종결) 준비. 실행마다 고유 꼬리표로 만들어 서로 겹치지 않는다.
import { ApiError, type ApiClient } from '../../src/api';
import type { LeadDetail } from '../../src/lead/api';

type Client = { api: ApiClient };
interface Ref {
  id: string;
  version: number;
}
interface Code {
  id: string;
  code: string;
  requiresNote: boolean;
}

export async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('실패해야 하는데 성공했습니다');
}
export const fieldsOf = (e: ApiError) => (e.problem.body?.errors ?? []).map((x: { field: string; code: string }) => `${x.field}:${x.code}`);

export const tagOf = () => `L${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

export async function makeAccount(c: Client, name: string) {
  return (await c.api.prepareCreate<{ id: string; version: number; name: string }>('/accounts', { name }).send()).data;
}
export async function makeContact(c: Client, accountId: string, name: string) {
  return (await c.api.prepareCreate<{ id: string; version: number; name: string }>('/contacts', { accountId, name }).send()).data;
}
export async function makeOpportunity(c: Client, accountId: string, name: string) {
  return (await c.api.prepareCreate<{ id: string; version: number; name: string; status: string }>('/opportunities', { name, accountId }).send()).data;
}

/** 진행 중 Lead(신규) / 적격 Lead */
export async function makeLead(c: Client, name: string, qualify = false) {
  let l = (await c.api.prepareCreate<LeadDetail>('/leads', { companyName: name, contactName: '송하준' }).send()).data;
  if (qualify) {
    l = (await c.api.prepareAction<LeadDetail>(`/leads/${l.id}/actions/start-contact`, l).send()).data;
    l = (await c.api.prepareAction<LeadDetail>(`/leads/${l.id}/actions/qualify`, l).send()).data;
  }
  return l;
}

/** 적격 Lead를 새 고객·담당자·영업기회로 전환 — 전환 완료 Lead(+ 그 영업기회) */
export async function convertLead(c: Client, lead: LeadDetail, ownerUserId: string, tag: string, registrationNo: string) {
  const body = {
    account: { mode: 'NEW', name: `전환고객${tag}`, registrationNo, registrationType: 'BRN', jurisdiction: 'KR' },
    contact: { mode: 'NEW', name: '송하준', businessPhone: '010-1111-2222', businessEmail: `hj${tag}@example.invalid` },
    opportunity: { name: `전환기회${tag}`, ownerUserId, expectedAmount: { amount: '1000000', currency: 'KRW' }, expectedCloseDate: '2099-12-31' },
  };
  return (await c.api.prepareAction<LeadDetail>(`/leads/${lead.id}/actions/convert`, lead, body).send()).data;
}

/** 부적격 Lead */
export async function disqualifyLead(c: Client, lead: LeadDetail) {
  const reasons = (await c.api.get<{ items: Code[] }>('/lookups/code-sets/DISQUALIFY_REASON/values')).data.items;
  const r = reasons.find((x) => !x.requiresNote)!;
  return (await c.api.prepareAction<LeadDetail>(`/leads/${lead.id}/actions/disqualify`, lead, { reasonCode: r.id }).send()).data;
}

/** 실패한(LOST) 영업기회 */
export async function loseOpportunity(c: Client, o: Ref & { id: string }) {
  const reasons = (await c.api.get<{ items: Code[] }>('/lookups/code-sets/LOSS_REASON/values')).data.items;
  const r = reasons.find((x) => !x.requiresNote)!;
  return (await c.api.prepareAction<{ id: string; version: number; status: string }>(`/opportunities/${o.id}/actions/lose`, o, { lossReasonCode: r.id }).send()).data;
}

/** 9자리 무작위 + 끝 0 → 사업자등록번호 */
export function registrationNo() {
  const n = String(Math.floor(Math.random() * 9e8) + 1e8);
  return `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5, 9)}0`;
}
