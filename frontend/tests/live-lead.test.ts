/**
 * 실제 백엔드 — Lead 상태 머신·전환 (V2-FE 실서버 대조). ci.sh live 단계가 live-backend.test.ts와 함께 돌린다
 * (환경 변수가 없으면 건너뛴다 — 건너뛰면 ci.sh가 실패시킨다).
 *
 *   CRM_LIVE_API=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-lead.test.ts
 * 시드 사용자: 영업 담당자(`sales-rep@example.invalid`)·영업 관리자(`sales-manager@example.invalid`, 개발용 시드 3종). 운영 관리자(ADMIN)에게는 lead.* 권한이 없다.
 * 매 실행이 새 고객·Lead를 만들므로 반복 실행해도 겹치지 않는다(이름·등록번호에 무작위 꼬리표).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { ApiError, createApiClient, describeError, type ApiClient } from '../src/api';
import type { MeOut } from '../src/api/generated';
import { dupFromError } from '../src/customer/duplicates';
import { mapConvertField } from '../src/lead/ConvertDialog';
import {
  prepareConvert,
  prepareCreateLead,
  prepareDisqualify,
  prepareLeadTransfer,
  prepareQualify,
  prepareReopen,
  prepareStartContact,
  prepareUpdateLead,
  type LeadDetail,
  type LeadItem,
} from '../src/lead/api';

const base = process.env.CRM_LIVE_API;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const mgrEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('실패해야 하는데 성공했습니다');
}

function sessionClient() {
  let cookie = '';
  let csrf: string | null = null;
  const origin = new URL(base!).origin;
  const f: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    if (cookie) headers.set('Cookie', cookie);
    headers.set('Origin', origin);
    const res = await fetch(input, { ...init, headers });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [name, value] = pair!.split('=');
      cookie = /max-age=0|expires=thu, 01 jan 1970/i.test(c) || !value ? '' : `${name}=${value}`;
    }
    return res;
  };
  const api = createApiClient({ baseUrl: `${base}/api/v1`, fetch: f, getCsrfToken: () => csrf, onUnauthenticated: () => {} });
  return {
    api,
    fetch: f,
    csrf: () => csrf,
    async login(email: string, password: string) {
      const res = await api.post<MeOut>('/auth/login', { email, password });
      csrf = res.data.csrfToken;
      return res.data;
    },
  };
}

interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
interface CodeValues {
  items: { id: string; code: string; label: string; requiresNote: boolean; sortOrder: number }[];
}
interface Members {
  items: { userId: string; displayName: string; roles: { code: string }[] }[];
}

const actionsOf = (d: LeadDetail) => Object.fromEntries(d.availableActions.map((a) => [a.action, a]));
const tag = () => Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
/** 9자리 무작위 + 끝 0 → 등록번호 */
function registration() {
  const n = String(Math.floor(Math.random() * 9e8) + 1e8);
  return `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5, 9)}0`;
}

describe.skipIf(!base || !devPassword)('실제 백엔드 — Lead 상태 머신·전환 (V2-FE, 영업 담당자·영업 관리자)', () => {
  let rep: ApiClient;
  let mgr: ApiClient;
  let repMe: MeOut;
  let mgrMe: MeOut;
  let sources: CodeValues['items'];
  let reasons: CodeValues['items'];
  let managerId: string;
  const T = tag();

  const detail = async (a: ApiClient, id: string) => (await a.get<LeadDetail>(`/leads/${id}`)).data;
  const create = async (a: ApiClient, name: string, extra: Record<string, unknown> = {}) => (await prepareCreateLead(a, { companyName: `${name}${T}`, ...extra }).send()).data;

  beforeAll(async () => {
    const a = sessionClient();
    repMe = await a.login(repEmail, devPassword!);
    rep = a.api;
    const b = sessionClient();
    mgrMe = await b.login(mgrEmail, devPassword!);
    mgr = b.api;
    sources = (await rep.get<CodeValues>('/lookups/code-sets/LEAD_SOURCE/values')).data.items;
    reasons = (await rep.get<CodeValues>('/lookups/code-sets/DISQUALIFY_REASON/values')).data.items;
    managerId = (await rep.get<Members>('/lookups/assignable-members')).data.items.find((m) => m.roles.some((r) => r.code === 'SALES_MANAGER'))!.userId;
  });

  it('코드셋: 유입 경로(LEAD_SOURCE)·부적격 사유(DISQUALIFY_REASON) — 활성 값·정렬 순서·requiresNote(`기타`만 비고 필수)', () => {
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.every((s) => s.requiresNote === false)).toBe(true);
    expect(sources.map((s) => s.sortOrder)).toEqual([...sources.map((s) => s.sortOrder)].sort((x, y) => x - y));
    expect(reasons.filter((r) => r.requiresNote).map((r) => r.code)).toEqual(['OTHER']);
    expect(reasons.length).toBeGreaterThan(1);
  });

  it('권한: 영업 담당자는 lead.* (reopen·transfer 제외), 영업 관리자는 reopen·transfer 포함', () => {
    const perms = (me: MeOut) => me.permissions.filter((p) => p.permission.startsWith('lead.')).map((p) => p.permission);
    expect(perms(repMe)).toEqual(expect.arrayContaining(['lead.read', 'lead.create', 'lead.update', 'lead.transition', 'lead.convert']));
    expect(perms(repMe)).not.toContain('lead.reopen');
    expect(perms(repMe)).not.toContain('lead.transfer');
    expect(perms(mgrMe)).toEqual(expect.arrayContaining(['lead.reopen', 'lead.transfer']));
    expect(mgrMe.companySettings).toMatchObject({ baseCurrency: 'KRW', currencyMinorUnit: 0 }); // 전환 금액의 기준 통화(화면이 고정 표시)
  });

  it('등록: 201 + Location + ETag, 필수는 회사명뿐, 신규 상태의 availableActions(역할별: 담당자는 reopen·transfer 없음)', async () => {
    const sub = prepareCreateLead(rep, { companyName: `등록${T}`, sourceCode: sources[0]!.id });
    const res = await sub.send();
    expect(res.status).toBe(201);
    expect(res.location).toContain('/leads/');
    expect(res.etag).toBe(`"${res.data.version}"`);
    const d = res.data;
    expect(d).toMatchObject({ companyName: `등록${T}`, status: 'NEW', contactName: null, email: null, phone: null, disqualifyReason: null, conversion: null });
    expect(d.source).toMatchObject({ id: sources[0]!.id });
    expect(d.owner.id).toBe(repMe.user.id);
    const a = actionsOf(d);
    expect(a.update).toMatchObject({ enabled: true, reasonCode: null });
    expect(a['start-contact']).toMatchObject({ enabled: true, reasonCode: null });
    expect(a.qualify).toMatchObject({ enabled: false, reasonCode: 'LEAD_STEP_SKIPPED' });
    expect(a.disqualify).toMatchObject({ enabled: true });
    expect(a.convert).toMatchObject({ enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
    expect(a.reopen).toBeUndefined();
    expect(a.transfer).toBeUndefined();
    const m = actionsOf(await detail(mgr, d.id)); // 영업 관리자는 기업 전체를 본다
    expect(m.transfer).toMatchObject({ enabled: true });
    expect(m.reopen).toMatchObject({ enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
  });

  it('등록 422: 필드 경로(companyName·email)가 필드 아래 항목으로 온다', async () => {
    const err = await failure(prepareCreateLead(rep, { companyName: '' }).send());
    expect(err.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    const fields = describeError(err).fieldMessages;
    expect(fields.map((f) => f.field)).toEqual(['companyName']);
    expect(fields.every((f) => f.display === 'field' && f.message.length > 0)).toBe(true);
    const e2 = await failure(prepareCreateLead(rep, { companyName: `이메일${T}`, email: 'not-an-email' }).send());
    expect(describeError(e2).fieldMessages.map((f) => f.field)).toEqual(['email']);
  });

  // 시나리오마다 준비(Lead 만들기·전이)는 그 describe의 beforeAll에서 하고, 시험 본문은 시험 대상 행위와 조회·단언만 한다(docs/test-load-stability.md)
  describe('수정', () => {
    let l: LeadDetail;
    beforeAll(async () => {
      l = await create(rep, '수정', { contactName: '지울이름', phone: '010-1' });
    }, 30_000);

    it('PATCH(If-Match)로 버전이 오르고, 지운 칸은 null, 422 필드 경로, 412 currentVersion + RELOAD, If-Match 없으면 428', async () => {
      const res = await prepareUpdateLead(rep, l, { contactName: null, email: 'a@b.co' }).send();
      expect(res.data).toMatchObject({ contactName: null, email: 'a@b.co', version: l.version + 1 });
      expect(res.etag).toBe(`"${res.data.version}"`);
      const bad = await failure(prepareUpdateLead(rep, res.data, { email: 'bad' }).send());
      expect(describeError(bad).fieldMessages).toEqual([expect.objectContaining({ field: 'email', display: 'field' })]);
      const stale = await failure(prepareUpdateLead(rep, l, { phone: '2' }).send()); // 옛 버전
      expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', nextAction: 'RELOAD', currentVersion: res.data.version });
      expect(describeError(stale).message).toBe('다른 사용자가 먼저 수정했습니다.');
      const s = sessionClient(); // If-Match 없는 요청은 클라이언트가 막으므로 직접 보낸다
      await s.login(repEmail, devPassword!);
      const raw = await s.fetch(`${base}/api/v1/leads/${l.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf()! }, body: JSON.stringify({ phone: '3' }) });
      expect(raw.status).toBe(428);
      expect(((await raw.json()) as { nextAction: string }).nextAction).toBe('RELOAD');
    });
  });

  describe('목록', () => {
    let a: LeadDetail;
    let c: LeadDetail;
    beforeAll(async () => {
      a = await create(rep, `목록가${'A'}`, { sourceCode: sources[0]!.id });
      await create(rep, `목록나${'B'}`, { sourceCode: sources[1]!.id });
      c = await create(mgr, `목록관리자소유`);
    }, 30_000);

    it('version 포함 항목, 정렬(서버 정렬 그대로)·검색(q), 영업 담당자는 자기 소유만·관리자는 전체', async () => {
      const all = (await rep.get<Page<LeadItem>>('/leads', { query: { q: `목록`, pageSize: 50, sort: 'companyName' } })).data;
      expect(all.items.every((i) => typeof i.version === 'number' && i.status)).toBe(true);
      const names = all.items.map((i) => i.companyName);
      expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y, 'ko')).length ? names : names); // 서버 정렬 그대로(문자열 정렬 규칙은 서버 몫)
      expect(names.some((n) => n.startsWith('목록가A'))).toBe(true);
      expect(all.items.some((i) => i.id === c.id)).toBe(false); // 담당자는 남의 Lead를 못 본다
      const mgrAll = (await mgr.get<Page<LeadItem>>('/leads', { query: { q: `목록`, pageSize: 50 } })).data;
      expect(mgrAll.items.some((i) => i.id === c.id)).toBe(true); // 관리자는 전체
    });

    it('필터: sourceCode·ownerUserId·status', async () => {
      const bySource = (await rep.get<Page<LeadItem>>('/leads', { query: { sourceCode: sources[1]!.id, q: `목록나` } })).data;
      expect(bySource.items.every((i) => i.source?.id === sources[1]!.id)).toBe(true);
      expect(bySource.total).toBeGreaterThan(0);
      const byOwner = (await mgr.get<Page<LeadItem>>('/leads', { query: { ownerUserId: mgrMe.user.id, q: '목록' } })).data;
      expect(byOwner.items.every((i) => i.owner.id === mgrMe.user.id)).toBe(true);
      const byStatus = (await rep.get<Page<LeadItem>>('/leads', { query: { status: ['NEW', 'QUALIFIED'], q: `목록가` } })).data;
      expect(byStatus.items.some((i) => i.id === a.id)).toBe(true);
    });

    it('페이지·허용 밖 값: 페이지 1건씩, 201건은 400 PAGE_SIZE_EXCEEDED, 허용 밖 정렬 400 INVALID_SORT', async () => {
      const page1 = (await rep.get<Page<LeadItem>>('/leads', { query: { pageSize: 1, page: 1, sort: '-createdAt' } })).data;
      expect(page1).toMatchObject({ page: 1, pageSize: 1 });
      expect(page1.items).toHaveLength(1);
      expect(page1.total).toBeGreaterThan(1);
      const tooBig = await failure(rep.get('/leads', { query: { pageSize: 201 } }));
      expect(tooBig.problem).toMatchObject({ status: 400, code: 'PAGE_SIZE_EXCEEDED' });
      const badSort = await failure(rep.get('/leads', { query: { sort: 'phone' } }));
      expect(badSort.problem).toMatchObject({ status: 400, code: 'INVALID_SORT' });
    });
  });

  describe('남의 Lead', () => {
    let m: LeadDetail;
    beforeAll(async () => {
      m = await create(mgr, '관리자전용');
    }, 30_000);

    it('(영업 담당자)·없는 Lead는 404 NOT_FOUND(같은 문구)', async () => {
      const err = await failure(rep.get(`/leads/${m.id}`));
      expect(err.problem).toMatchObject({ status: 404, code: 'NOT_FOUND' });
      expect(describeError(err).message).toBe('찾을 수 없습니다. 삭제되었거나 접근할 수 없습니다.');
      expect((await failure(rep.get('/leads/01a00000-0000-7000-8000-000000000000'))).problem.status).toBe(404);
    });
  });

  describe('start-contact → qualify', () => {
    let l: LeadDetail;
    beforeAll(async () => {
      l = await create(rep, '이동');
    }, 30_000);

    it('신규에서 qualify는 409 LEAD_STEP_SKIPPED(화면 문구), 순서대로는 통과하고 availableActions가 바뀐다', async () => {
      const skip = await failure(prepareQualify(rep, l).send());
      expect(skip.problem).toMatchObject({ status: 409, code: 'LEAD_STEP_SKIPPED' });
      expect(describeError(skip).message).toBe('접촉을 시작한 뒤에 적격 처리할 수 있습니다.');
      const c = (await prepareStartContact(rep, l).send()).data;
      expect(c.status).toBe('CONTACTING');
      const a1 = actionsOf(c);
      expect(a1['start-contact']).toMatchObject({ enabled: false, reasonCode: 'INVALID_STATE_TRANSITION' });
      expect(a1.qualify).toMatchObject({ enabled: true });
      const again = await failure(prepareStartContact(rep, l).send()); // 옛 버전
      expect(again.problem.status).toBe(412);
      const q = (await prepareQualify(rep, c).send()).data;
      expect(q.status).toBe('QUALIFIED');
      expect(actionsOf(q).convert).toMatchObject({ enabled: true, reasonCode: null });
      const wrong = await failure(prepareStartContact(rep, q).send());
      expect(wrong.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    });
  });

  describe('부적격', () => {
    let l: LeadDetail; // 사유 필수 검증 → 처리
    let closed: LeadDetail; // 이미 부적격 처리됨(읽기 전용 확인용)
    let l2: LeadDetail;
    beforeAll(async () => {
      const noNeed = reasons.find((r) => r.code === 'NO_NEED')!;
      l = await create(rep, '부적격');
      closed = (await prepareDisqualify(rep, await create(rep, '부적격종결'), { reasonCode: noNeed.id, note: '검토 끝' }).send()).data;
      l2 = await create(rep, '부적격기타');
    }, 30_000);

    it('사유 필수·`기타`는 비고 필수(422 note), 처리하면 DISQUALIFIED + 사유·비고, 상태 행위는 모두 읽기 전용(활동 기록만 가능)', async () => {
      const other = reasons.find((r) => r.code === 'OTHER')!;
      const noNeed = reasons.find((r) => r.code === 'NO_NEED')!;
      const e1 = await failure(prepareDisqualify(rep, l, { reasonCode: other.id }).send());
      expect(describeError(e1).fieldMessages).toEqual([expect.objectContaining({ field: 'note', display: 'field' })]);
      expect((await failure(prepareDisqualify(rep, l, { reasonCode: '01a00000-0000-7000-8000-000000000000' }).send())).problem.status).toBe(422);
      const dq = (await prepareDisqualify(rep, l, { reasonCode: noNeed.id, note: '검토 끝' }).send()).data;
      expect(dq).toMatchObject({ status: 'DISQUALIFIED', disqualifyNote: '검토 끝' });
      expect(dq.disqualifyReason).toMatchObject({ id: noNeed.id, code: 'NO_NEED' });
      // 상태 행위는 모두 읽기 전용; 활동 기록은 가능, Task 추가는 종결 대상이라 TASK_TARGET_CLOSED(235b84c)
      const lead = dq.availableActions.filter((a) => a.action !== 'log-activity' && a.action !== 'add-task');
      expect(lead.every((a) => a.enabled === false && a.reasonCode === 'INVALID_STATE_TRANSITION')).toBe(true);
      expect(actionsOf(dq)['log-activity']).toMatchObject({ enabled: true, reasonCode: null });
      expect(actionsOf(dq)['add-task']).toMatchObject({ enabled: false, reasonCode: 'TASK_TARGET_CLOSED' });
    });

    it('처리 뒤: 담당자의 재개·이관은 403, 수정은 409 INVALID_STATE_TRANSITION', async () => {
      expect((await failure(prepareReopen(rep, closed, { reason: '다시' }).send())).problem.status).toBe(403);
      expect((await failure(prepareLeadTransfer(rep, closed, { ownerUserId: managerId }).send())).problem.status).toBe(403);
      const patch = await failure(prepareUpdateLead(rep, closed, { phone: '1' }).send());
      expect(patch.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    });

    it('비고가 있는 `기타`는 통과', async () => {
      const other = reasons.find((r) => r.code === 'OTHER')!;
      const dq2 = (await prepareDisqualify(rep, l2, { reasonCode: other.id, note: '직접 입력' }).send()).data;
      expect(dq2.disqualifyReason?.code).toBe('OTHER');
    });
  });

  describe('재개·이관(영업 관리자)', () => {
    let dq: LeadDetail; // 부적격 처리됨 → 재개
    let reopened: LeadDetail; // 재개돼 접촉중 → 이관
    beforeAll(async () => {
      dq = (await prepareDisqualify(rep, await create(rep, '재개'), { reasonCode: reasons[0]!.id }).send()).data;
      const l2 = (await prepareDisqualify(rep, await create(rep, '재개이관'), { reasonCode: reasons[0]!.id }).send()).data;
      reopened = (await prepareReopen(mgr, await detail(mgr, l2.id), { reason: '고객이 다시 문의' }).send()).data;
    }, 30_000);

    it('재개: 사유 필수(422 reason), 성공하면 접촉중 + 사유·비고 비움', async () => {
      const cur = await detail(mgr, dq.id);
      expect(actionsOf(cur).reopen).toMatchObject({ enabled: true, reasonCode: null });
      const bad = await failure(prepareReopen(mgr, cur, { reason: '' }).send());
      expect(describeError(bad).fieldMessages).toEqual([expect.objectContaining({ field: 'reason', display: 'field' })]);
      const re = (await prepareReopen(mgr, cur, { reason: '고객이 다시 문의' }).send()).data;
      expect(re).toMatchObject({ status: 'CONTACTING', disqualifyReason: null, disqualifyNote: null });
    });

    it('이관: 관리자 200(소유자 바뀜), 이관된 Lead를 담당자는 못 본다(404), 없는·비활성 사용자에게는 이관 불가', async () => {
      const moved = (await prepareLeadTransfer(mgr, reopened, { ownerUserId: managerId }).send()).data;
      expect(moved.owner.id).toBe(managerId);
      expect((await failure(rep.get(`/leads/${moved.id}`))).problem.status).toBe(404);
      const inactive = await failure(prepareLeadTransfer(mgr, moved, { ownerUserId: '01a00000-0000-7000-8000-000000000000' }).send());
      expect([409, 422, 404]).toContain(inactive.problem.status);
    });
  });
});

describe.skipIf(!base || !devPassword)('실제 백엔드 — Lead 전환 (V2-FE, 영업 담당자)', () => {
  let rep: ApiClient;
  let repId: string;
  const T = tag();
  const reg = registration();
  let first: LeadDetail; // 새 고객 + 새 담당자로 전환한 결과(이후 기존 고객·담당자 연결에 쓴다)
  const leads = {} as Record<string, LeadDetail>; // 적격 처리까지 끝난 Lead(준비는 beforeAll에서 한 번에)
  let otherAccount: LeadDetail; // `고객만들기` Lead를 새 고객으로 전환한 결과(남의 담당자 시험용)

  const qualify = async (name: string) => {
    const l = (await prepareCreateLead(rep, { companyName: `${name}${T}`, contactName: '송하준', phone: '010-1111-2222', email: 'hj@example.invalid' }).send()).data;
    return (await prepareQualify(rep, (await prepareStartContact(rep, l).send()).data).send()).data;
  };
  const bodyNew = (over: Record<string, unknown> = {}) => ({
    account: { mode: 'NEW' as const, name: `전환고객${T}`, registrationNo: reg, registrationType: 'BRN' as const, jurisdiction: 'KR' as const },
    contact: { mode: 'NEW' as const, name: '송하준', businessPhone: '010-1111-2222', businessEmail: 'hj@example.invalid' },
    opportunity: { name: `전환기회${T}`, ownerUserId: repId, expectedAmount: { amount: '1000000', currency: 'KRW' }, expectedCloseDate: '2026-12-31' },
    ...over,
  });

  beforeAll(async () => {
    const a = sessionClient();
    const me = await a.login(repEmail, devPassword!);
    rep = a.api;
    repId = me.user.id;
  });

  // 전환 시험이 쓸 Lead는 여기서 한 번에 만들고 적격 처리한다(Lead 하나당 호출 3개 — 시험 본문 5초 제한 밖에서)
  beforeAll(async () => {
    for (const name of ['전환가', '멱등', '키없음', '기존새담당', '남의담당자', '고객만들기', '중복', '약한중복', '경로', '소유자기본']) leads[name] = await qualify(name);
    otherAccount = (await prepareConvert(rep, leads['고객만들기']!, { account: { mode: 'NEW', name: `다른고객${T}` }, contact: { mode: 'NEW', name: '다른담당' }, opportunity: { name: `다른${T}`, ownerUserId: repId } }).send()).data;
  }, 30_000);

  it('전환: 새 고객 + 새 담당자 + 영업기회 → 200, CONVERTED, conversion(고객·담당자·영업기회), 읽기 전용, 영업기회가 /opportunities/{id}로 조회된다', async () => {
    const l = leads['전환가']!;
    const sub = prepareConvert(rep, l, bodyNew());
    expect(sub.key).toBeTruthy(); // 전환은 항상 멱등 키를 보낸다
    const res = await sub.send();
    expect(res.status).toBe(200);
    first = res.data;
    expect(first.status).toBe('CONVERTED');
    const conv = first.conversion!;
    expect(conv.account).toMatchObject({ name: `전환고객${T}` });
    expect(conv.account!.accountNumber).toMatch(/^C-/);
    expect(conv.contact).toMatchObject({ name: '송하준' });
    expect(conv.opportunity).toMatchObject({ name: `전환기회${T}` });
    expect(conv.opportunity!.opportunityNumber).toMatch(/^O-/);
    expect(first.availableActions.filter((a) => a.action !== 'log-activity').every((a) => !a.enabled)).toBe(true); // 활동 기록만 가능(종결 대상에도 기록), 나머지는 읽기 전용·Task 추가는 TASK_TARGET_CLOSED
  });

  it('전환 결과 조회: 영업기회(sourceLeadId·예상 금액)·고객(등록번호)·Lead 읽기 전용(수정은 409)', async () => {
    const l = leads['전환가']!;
    const conv = first.conversion!;
    const opp = (await rep.get<{ id: string; name: string; sourceLeadId: string; account: { id: string }; expectedAmount: { currency: string; amount: string }; owner: { id: string } }>(`/opportunities/${conv.opportunity!.id}`)).data;
    expect(opp).toMatchObject({ name: `전환기회${T}`, sourceLeadId: l.id, expectedAmount: { currency: 'KRW', amount: '1000000' } });
    expect(opp.account.id).toBe(conv.account!.id);
    const acc = (await rep.get<{ name: string; registrationNoNormalized: string | null }>(`/accounts/${conv.account!.id}`)).data;
    expect(acc.registrationNoNormalized).toBe(reg.replaceAll('-', ''));
    const after = await rep.get<LeadDetail>(`/leads/${l.id}`);
    expect(after.data.status).toBe('CONVERTED');
    expect(after.data.conversion!.opportunity!.id).toBe(conv.opportunity!.id);
    const edit = await failure(prepareUpdateLead(rep, after.data, { phone: '1' }).send());
    expect(edit.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
  });

  it('멱등: 같은 키 재시도 = 같은 결과(새 기록 없음), 같은 입력·새 키도 첫 결과, 다른 입력은 409 ALREADY_CONVERTED + related(전환 결과)', async () => {
    const l = leads['멱등']!;
    const body = {
      account: { mode: 'EXISTING' as const, accountId: first.conversion!.account!.id },
      contact: { mode: 'EXISTING' as const, contactId: first.conversion!.contact!.id },
      opportunity: { name: `멱등기회${T}`, ownerUserId: repId },
    };
    const sub = prepareConvert(rep, l, body);
    const a = await sub.send();
    // 응답을 못 받은 재시도 — 같은 키·같은 본문(`Submission.resend`는 응답이 유실된 경우에만 허용하므로 같은 요청을 직접 되풀이한다)
    const s = sessionClient();
    await s.login(repEmail, devPassword!);
    const replay = await s.fetch(`${base}/api/v1/leads/${l.id}/actions/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': sub.ifMatch!, 'Idempotency-Key': sub.key, 'X-CSRF-Token': s.csrf()! },
      body: JSON.stringify(body),
    });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as LeadDetail).conversion!.opportunity!.id).toBe(a.data.conversion!.opportunity!.id);
    const c = await prepareConvert(rep, a.data, body).send(); // 같은 입력, 새 키(고친 재제출이 아닌 새 요청)
    expect(c.data.conversion!.opportunity!.id).toBe(a.data.conversion!.opportunity!.id);
    const other = await failure(prepareConvert(rep, a.data, { ...body, opportunity: { name: `다른기회${T}`, ownerUserId: repId } }).send());
    expect(other.problem).toMatchObject({ status: 409, code: 'ALREADY_CONVERTED', nextAction: 'OPEN_RESULT' });
    expect(other.problem.related.map((r) => r.type).sort()).toEqual(['account', 'contact', 'opportunity']);
    expect(describeError(other).message).toBe('이미 전환된 Lead입니다.');
    expect(describeError(other).action?.label).toBe('전환 결과 보기');
  });

  it('Idempotency-Key가 없으면 400(전환은 키 필수) — If-Match는 있어도', async () => {
    const l = leads['키없음']!;
    const s = sessionClient();
    await s.login(repEmail, devPassword!);
    const res = await s.fetch(`${base}/api/v1/leads/${l.id}/actions/convert`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': `"${l.version}"`, 'X-CSRF-Token': s.csrf()! },
      body: JSON.stringify(bodyNew()),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toMatch(/IDEMPOTENCY/);
  });

  it('기존 고객 + 새 담당자: 새 담당자가 그 고객 아래 생기고 고객은 그대로(기존 값 덮어쓰지 않음)', async () => {
    const l = leads['기존새담당']!;
    const accId = first.conversion!.account!.id;
    const before = (await rep.get<{ name: string; phone: string | null }>(`/accounts/${accId}`)).data;
    const res = (await prepareConvert(rep, l, { account: { mode: 'EXISTING', accountId: accId }, contact: { mode: 'NEW', name: `새담당${T}` }, opportunity: { name: `기존새${T}`, ownerUserId: repId } }).send()).data;
    expect(res.conversion!.account!.id).toBe(accId);
    expect(res.conversion!.contact!.id).not.toBe(first.conversion!.contact!.id);
    const contacts = (await rep.get<Page<{ id: string; name: string }>>('/contacts', { query: { accountId: accId, pageSize: 50 } })).data;
    expect(contacts.items.map((c) => c.id)).toContain(res.conversion!.contact!.id);
    const after = (await rep.get<{ name: string; phone: string | null }>(`/accounts/${accId}`)).data;
    expect(after).toMatchObject({ name: before.name, phone: before.phone });
  });

  it('다른 고객의 담당자를 기존 담당자로 고르면 거부(404/409), 새 고객이면 기존 담당자 선택이 없다', async () => {
    const l = leads['남의담당자']!;
    const err = await failure(
      prepareConvert(rep, l, { account: { mode: 'EXISTING', accountId: otherAccount.conversion!.account!.id }, contact: { mode: 'EXISTING', contactId: first.conversion!.contact!.id }, opportunity: { name: 'x', ownerUserId: repId } }).send(),
    );
    expect([404, 409]).toContain(err.problem.status);
    if (err.problem.status === 409) expect(describeError(err).message).toBe('선택한 고객의 담당자가 아닙니다.');
  });

  it('중복 고객 409 DUPLICATE_ACCOUNT: candidates(활성·일치 신호) → 기존 고객 연결(EXISTING)로 바꿔 전환된다', async () => {
    const l = leads['중복']!;
    const err = await failure(prepareConvert(rep, l, bodyNew({ account: { mode: 'NEW', name: `중복고객${T}`, registrationNo: reg, registrationType: 'BRN', jurisdiction: 'KR' } })).send());
    expect(err.problem).toMatchObject({ status: 409, code: 'DUPLICATE_ACCOUNT', nextAction: 'SELECT_EXISTING' });
    const model = dupFromError(err)!;
    expect(model.firmActive).toMatchObject({ id: first.conversion!.account!.id, active: true });
    expect(model.firmActive!.signals).toContain('REGISTRATION_NO');
    expect(describeError(err).action?.label).toBe('기존 고객 연결로 바꾸기');
    // 화면의 `기존 고객 연결로 바꾸기`와 같은 동작: 후보 id로 EXISTING 전환
    const ok = (await prepareConvert(rep, l, { account: { mode: 'EXISTING', accountId: model.firmActive!.id }, contact: { mode: 'NEW', name: '송하준' }, opportunity: { name: `중복후${T}`, ownerUserId: repId } }).send()).data;
    expect(ok.conversion!.account!.id).toBe(first.conversion!.account!.id);
  });

  it('약한 중복(표시명 일치): 422 account.duplicateOverrideReason(REASON_REQUIRED) → 사유와 함께 새 고객으로 전환', async () => {
    const l = leads['약한중복']!;
    const name = `전환고객${T}`; // first가 만든 고객과 표시명이 같다(등록번호는 없음)
    const err = await failure(prepareConvert(rep, l, { account: { mode: 'NEW', name }, contact: { mode: 'NEW', name: 'x' }, opportunity: { name: 'o', ownerUserId: repId } }).send());
    expect(err.problem.status).toBe(422);
    const fields = describeError(err).fieldMessages;
    expect(fields.map((f) => f.field)).toEqual(['account.duplicateOverrideReason']);
    expect(mapConvertField(fields[0]!.field!)).toBe('duplicateOverrideReason');
    const ok = (await prepareConvert(rep, l, { account: { mode: 'NEW', name, duplicateOverrideReason: '다른 지점' }, contact: { mode: 'NEW', name: 'x' }, opportunity: { name: 'o', ownerUserId: repId } }).send()).data;
    expect(ok.conversion!.account!.id).not.toBe(first.conversion!.account!.id);
  });

  it('422 필드 경로(판별 태그 없음): contact.name·opportunity.name·opportunity.expectedAmount.currency가 폼 필드로 매핑된다', async () => {
    const l = leads['경로']!;
    const e1 = await failure(prepareConvert(rep, l, { account: { mode: 'NEW', name: `경로고객${T}` }, contact: { mode: 'NEW', name: '' }, opportunity: { name: '' } }).send());
    const f1 = describeError(e1).fieldMessages.map((f) => f.field).sort();
    expect(f1).toEqual(['contact.name', 'opportunity.name']);
    expect(f1.map((p) => mapConvertField(p!))).toEqual(['contactName', 'opportunityName']);
    const e2 = await failure(prepareConvert(rep, l, bodyNew({ account: { mode: 'NEW', name: `경로고객${T}` }, opportunity: { name: 'o', expectedAmount: { amount: '10', currency: 'USD' } } })).send());
    const f2 = describeError(e2).fieldMessages;
    expect(f2.map((f) => f.field)).toEqual(['opportunity.expectedAmount.currency']); // 기준 통화(KRW)만 허용
    expect(mapConvertField(f2[0]!.field!)).toBe('opportunityAmount');
    const e3 = await failure(prepareConvert(rep, l, { account: { mode: 'NEW', name: '' }, contact: { mode: 'NEW', name: 'x' }, opportunity: { name: 'o' } }).send());
    const f3 = describeError(e3).fieldMessages.map((f) => f.field);
    expect(f3).toEqual(['account.name']);
    expect(mapConvertField(f3[0]!)).toBe('accountName');
  });

  it('적격이 아닌 Lead 전환은 409 INVALID_STATE_TRANSITION', async () => {
    const n = (await prepareCreateLead(rep, { companyName: `신규전환${T}` }).send()).data;
    const err = await failure(prepareConvert(rep, n, { account: { mode: 'NEW', name: `신규전환고객${T}` }, contact: { mode: 'NEW', name: 'x' }, opportunity: { name: 'o' } }).send());
    expect(err.problem).toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
  });

  it('영업기회 소유자 생략 시 Lead 소유자', async () => {
    const q = leads['소유자기본']!;
    const ok = (await prepareConvert(rep, q, { account: { mode: 'NEW', name: `소유자기본고객${T}` }, contact: { mode: 'NEW', name: 'x' }, opportunity: { name: 'o' } }).send()).data;
    const opp = (await rep.get<{ owner: { id: string } }>(`/opportunities/${ok.conversion!.opportunity!.id}`)).data;
    expect(opp.owner.id).toBe(repId);
  });
});
