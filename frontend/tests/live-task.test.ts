/**
 * 실제 백엔드 — Task (V4-FE 실서버 대조, Backend 구현 2a1fedd). ci.sh live 단계가 돌린다(환경 변수가 없으면 건너뛴다 — 건너뛰면 ci.sh가 실패시킨다).
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-task.test.ts
 * 시드 사용자: 영업 담당자(sales-rep)·영업 관리자(sales-manager) = `CRM_LIVE_DEV_PASSWORD`, 운영 관리자 = `CRM_LIVE_ADMIN_*`(Task 권한 없음).
 * 현재 날짜에 의존하지 않는다: 기한은 아주 먼 과거(2001-01-01 = 지연)·먼 미래(2099-…)로 정해, 오늘·이번 주 경계는 건드리지 않는다.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { describeError } from '../src/api';
import type { TaskDetail, TaskItem } from '../src/api/generated';
import { liveSignIn } from './helpers/liveClient';
import { convertLead, disqualifyLead, failure, fieldsOf, loseOpportunity, makeAccount, makeLead, makeOpportunity, registrationNo, tagOf } from './helpers/liveRecords';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;
interface Page {
  items: TaskItem[];
  page: number;
  pageSize: number;
  total: number;
}
const create = (c: Client, body: Record<string, unknown>) => c.api.prepareCreate<TaskDetail>('/tasks', body).send();
const list = async (c: Client, query: Record<string, string | string[]>) => (await c.api.get<Page>('/tasks', { query })).data;
const one = async (c: Client, id: string) => (await c.api.get<TaskDetail>(`/tasks/${id}`)).data;
const act = (c: Client, t: { id: string; version: number }, verb: string, body?: unknown) => c.api.prepareAction<TaskDetail>(`/tasks/${t.id}/actions/${verb}`, t, body).send();
const actions = (t: TaskDetail) => Object.fromEntries(t.availableActions.map((a) => [a.action, a]));

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — Task (V4-FE)', () => {
  const tag = tagOf();
  let rep: Client;
  let mgr: Client;
  let admin: Client;
  let repId: string;
  let mgrId: string;
  let acc: { id: string; version: number; name: string };
  let opp: { id: string; version: number; name: string };
  let lead: Awaited<ReturnType<typeof makeLead>>;
  let convLead: Awaited<ReturnType<typeof convertLead>>;
  let convOppId: string;
  let t1: TaskDetail; // 연체 기한(날짜만), 영업기회 연결
  let t2: TaskDetail; // 미래 기한(시각 포함), Lead 연결

  // 준비(로그인·데이터 생성 호출 여러 개)는 시험 본문 5초 제한이 아니라 훅에서 한다 — 같은 컨테이너에서 파일들이 병렬로 돌아 무부하에서도 2~4.4초가 걸렸다(docs/test-load-stability.md)
  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    repId = (await rep.api.get<{ user: { id: string } }>('/auth/me')).data.user.id;
    mgrId = (await mgr.api.get<{ user: { id: string } }>('/auth/me')).data.user.id;
    acc = await makeAccount(rep, `${tag} 고객`);
    opp = await makeOpportunity(rep, acc.id, `${tag} 기회`);
    lead = await makeLead(rep, `${tag} Lead`);
    convLead = await convertLead(rep, await makeLead(rep, `${tag} 전환Lead`, true), repId, tag, registrationNo());
    convOppId = convLead.conversion!.opportunity!.id;
  }, 30_000);

  it('준비: 운영 관리자는 Task 권한이 없다(403)', async () => {
    expect((await failure(admin.api.get('/tasks'))).problem.status).toBe(403);
  });

  it('등록 — 기한은 정확히 하나: 둘 다·둘 다 없음 422(필드 경로) / 제목 필수 / dueDate = 날짜만, dueAt = 시각 포함', async () => {
    const both = await failure(create(rep, { title: `${tag} 둘 다`, dueDate: '2099-01-01', dueAt: '2099-01-01T00:00:00Z' }));
    expect(both.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    const none = await failure(create(rep, { title: `${tag} 없음` }));
    expect(none.problem.status).toBe(422);
    // 필드 경로 기록 — 화면은 `dueDate`·`dueAt` 중 하나를 기한 칸으로 매핑한다
    for (const e of [both, none]) expect(fieldsOf(e).every((f: string) => /^due(Date|At):/.test(f)), fieldsOf(e).join()).toBe(true);
    expect(fieldsOf(await failure(create(rep, { title: ' ', dueDate: '2099-01-01' })))).toEqual(['title:REQUIRED']);
    t1 = (await create(rep, { title: `${tag} 연체`, dueDate: '2001-01-01', opportunityId: opp.id })).data;
    t2 = (await create(rep, { title: `${tag} 미래`, dueAt: '2099-06-01T05:30:00Z', leadId: lead.id, description: '메모' })).data;
    expect(t1).toMatchObject({ status: 'OPEN', dueDateOnly: true, dueDate: '2001-01-01', version: 1 });
    expect(t1.owner.id).toBe(repId); // 담당 생략 = 나
    expect(t1.opportunity).toMatchObject({ id: opp.id });
    expect(t2).toMatchObject({ dueDateOnly: false, dueDate: null, description: '메모' });
    expect(new Date(t2.dueAt).toISOString()).toBe('2099-06-01T05:30:00.000Z');
    expect(t2.lead).toMatchObject({ id: lead.id });
  });

  it('isOverdue·dueBucket 실제 값: 먼 과거 = 지연(OVERDUE), 먼 미래 = LATER, 종결 Task는 둘 다 없다(false·null)', async () => {
    expect(t1).toMatchObject({ isOverdue: true, dueBucket: 'OVERDUE' });
    expect(t2).toMatchObject({ isOverdue: false, dueBucket: 'LATER' });
    const g = await one(rep, t1.id);
    expect(g.isOverdue).toBe(true);
  });

  it('단건 availableActions: 열린 Task = update·complete·cancel·change-due(영업 담당자는 reassign 없음), 영업 관리자는 reassign 포함', async () => {
    const r = await one(rep, t1.id);
    expect(r.availableActions.map((a) => a.action).sort()).toEqual(['cancel', 'change-due', 'complete', 'update']);
    expect(r.availableActions.every((a) => a.enabled && a.reasonCode === null)).toBe(true);
    const m = await one(mgr, t1.id);
    expect(m.availableActions.map((a) => a.action).sort()).toEqual(['cancel', 'change-due', 'complete', 'reassign', 'update']);
  });

  it('목록: Page 형태(page·pageSize·total)·q 필터·기한 정렬(오름·내림)·status·dueBucket 조합', async () => {
    const p = await list(rep, { q: tag, sort: 'dueAt' });
    expect(Object.keys(p).sort()).toEqual(['items', 'page', 'pageSize', 'total']);
    expect(p.items.map((i) => i.id)).toEqual([t1.id, t2.id]); // 기한 오름차순
    expect(p.total).toBe(2);
    expect((await list(rep, { q: tag, sort: '-dueAt' })).items.map((i) => i.id)).toEqual([t2.id, t1.id]);
    expect((await list(rep, { q: tag, status: 'OPEN', dueBucket: 'OVERDUE' })).items.map((i) => i.id)).toEqual([t1.id]);
    expect((await list(rep, { q: tag, status: 'OPEN', dueBucket: 'LATER' })).items.map((i) => i.id)).toEqual([t2.id]);
  });

  it('목록: ownerUserId·status·opportunityId·leadId 필터와 페이지 나누기', async () => {
    expect((await list(rep, { q: tag, ownerUserId: repId })).total).toBe(2);
    expect((await list(rep, { q: tag, ownerUserId: mgrId })).total).toBe(0);
    expect((await list(rep, { q: tag, status: 'DONE' })).total).toBe(0);
    expect((await list(rep, { q: tag, opportunityId: opp.id })).items.map((i) => i.id)).toEqual([t1.id]);
    expect((await list(rep, { q: tag, leadId: lead.id })).items.map((i) => i.id)).toEqual([t2.id]);
    expect((await list(rep, { q: tag, pageSize: '1', page: '2', sort: 'dueAt' })).items.map((i) => i.id)).toEqual([t2.id]);
  });

  it('목록: dueBucket 단독 200·비열림 status와는 400 INVALID_FILTER(Backend 4a2ff3a), 허용 밖 정렬 400, 200 초과 400', async () => {
    // dueBucket은 열린 Task로 한정한다: status 없이는 열린 Task만(200), 열림이 아닌 status와 함께면 400
    expect((await rep.api.get('/tasks', { query: { dueBucket: 'OVERDUE' } })).status).toBe(200);
    expect((await failure(rep.api.get('/tasks', { query: { dueBucket: 'OVERDUE', status: 'DONE' } }))).problem).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
    expect((await failure(rep.api.get('/tasks', { query: { sort: 'owner' } }))).problem).toMatchObject({ status: 400, code: 'INVALID_SORT' });
    expect((await failure(rep.api.get('/tasks', { query: { pageSize: '500' } }))).problem).toMatchObject({ status: 400, code: 'PAGE_SIZE_EXCEEDED' });
  });

  it('영업 담당자가 타인에게 배정해 생성 → 403(응답 모양 기록), 영업 관리자는 다른 사람에게 배정할 수 있다', async () => {
    const e = await failure(create(rep, { title: `${tag} 타인 배정`, dueDate: '2099-01-01', ownerUserId: mgrId }));
    expect(e.problem).toMatchObject({ status: 403 });
    expect(typeof e.problem.code).toBe('string'); // 코드는 기록용 — 화면은 담당 칸(본인 고정)으로 막아 이 응답이 오지 않는다
    expect(describeError(e).message.length).toBeGreaterThan(0);
    const m = (await create(mgr, { title: `${tag} 관리자 배정`, dueDate: '2099-01-01', ownerUserId: repId })).data;
    expect(m.owner.id).toBe(repId);
  });

  it('수정(PATCH): If-Match 필수(428)·옛 버전 412·제목/메모만 — 기한은 change-due로', async () => {
    const raw = await rep.fetch(`${base}/api/v1/tasks/${t2.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': rep.csrf()! }, body: JSON.stringify({ title: 'x' }) });
    expect(raw.status).toBe(428);
    const p = await rep.api.patch<TaskDetail>(`/tasks/${t2.id}`, t2, { title: `${tag} 미래 수정`, description: null });
    expect(p.data).toMatchObject({ title: `${tag} 미래 수정`, description: null, version: 2 });
    t2 = p.data;
    const stale = await failure(rep.api.patch(`/tasks/${t2.id}`, { version: 1 }, { title: '옛' }));
    expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', currentVersion: 2 });
  });

  it('기한 변경: 정확히 하나(둘 다 422), 날짜만 → 시각 포함으로 바뀌고 isOverdue·dueBucket을 서버가 다시 판정한다', async () => {
    const bad = await failure(act(rep, t2, 'change-due', { dueDate: '2099-02-02', dueAt: '2099-02-02T00:00:00Z' }));
    expect(bad.problem.status).toBe(422);
    const r = await act(rep, t2, 'change-due', { dueDate: '2001-02-02' });
    expect(r.data).toMatchObject({ dueDate: '2001-02-02', dueDateOnly: true, isOverdue: true, dueBucket: 'OVERDUE' });
    const back = await act(rep, r.data, 'change-due', { dueAt: '2099-07-01T00:00:00Z' });
    expect(back.data).toMatchObject({ dueDateOnly: false, isOverdue: false, dueBucket: 'LATER' });
    t2 = back.data;
  });

  it('재배정: 영업 담당자 403 / 영업 관리자 200(소유자 바뀜)·없는 구성원 422', async () => {
    const e = await failure(act(rep, t2, 'reassign', { ownerUserId: mgrId }));
    expect(e.problem.status).toBe(403);
    const r = await act(mgr, await one(mgr, t2.id), 'reassign', { ownerUserId: mgrId });
    expect(r.data.owner.id).toBe(mgrId);
    const e2 = await failure(act(mgr, r.data, 'reassign', { ownerUserId: '01a00000-0000-7000-8000-000000000000' }));
    expect([404, 409, 422]).toContain(e2.problem.status);
    // 되돌려 놓는다(영업 담당자가 다시 본다)
    t2 = (await act(mgr, r.data, 'reassign', { ownerUserId: repId })).data;
    expect(t2.owner.id).toBe(repId);
  });

  it('완료: 200 → DONE·completedAt, isOverdue false·dueBucket null, 종결 뒤 availableActions 모두 enabled=false(TASK_CLOSED), 다시 행위하면 409 TASK_CLOSED + CREATE_FOLLOW_UP', async () => {
    const done = await act(rep, t1, 'complete');
    expect(done.data).toMatchObject({ status: 'DONE', isOverdue: false, dueBucket: null });
    expect(done.data.completedAt).toBeTruthy();
    expect(done.data.availableActions.every((a) => !a.enabled && a.reasonCode === 'TASK_CLOSED')).toBe(true);
    const again = await failure(act(rep, done.data, 'complete'));
    expect(again.problem).toMatchObject({ status: 409, code: 'TASK_CLOSED', nextAction: 'CREATE_FOLLOW_UP' });
    expect(describeError(again).action?.label).toBe('후속 Task 만들기');
    const edit = await failure(rep.api.patch(`/tasks/${t1.id}`, done.data, { title: '종결 뒤' }));
    expect(edit.problem).toMatchObject({ status: 409, code: 'TASK_CLOSED' });
    // 후속 Task: 원본 참조를 남긴다
    const follow = (await create(rep, { title: `${tag} 후속`, dueDate: '2099-01-01', opportunityId: opp.id, reopenedFromTaskId: t1.id })).data;
    expect(follow.reopenedFromTaskId).toBe(t1.id);
    // 종결된 Task가 목록 `열림`에서 빠진다
    expect((await list(rep, { q: tag, status: 'OPEN' })).items.map((i) => i.id)).not.toContain(t1.id);
  });

  it('취소: 사유 누락·null·빈 문자열·공백 모두 422 reason:REASON_REQUIRED → 사유가 있으면 CANCELLED + cancelReason, 종결 뒤 TASK_CLOSED', async () => {
    const e = await failure(act(rep, t2, 'cancel', {}));
    expect(e.problem.status).toBe(422);
    expect(fieldsOf(e)).toEqual(['reason:REASON_REQUIRED']); // 키 누락
    expect(fieldsOf(await failure(act(rep, t2, 'cancel', { reason: null })))).toEqual(['reason:REASON_REQUIRED']); // null
    expect(fieldsOf(await failure(act(rep, t2, 'cancel', { reason: '' })))).toEqual(['reason:REASON_REQUIRED']); // 빈 문자열
    const blank = await failure(act(rep, t2, 'cancel', { reason: '   ' }));
    expect(fieldsOf(blank)).toEqual(['reason:REASON_REQUIRED']); // 공백 — 어느 경우든 REASON_REQUIRED 하나(화면은 필드 경로로 사유 칸에 붙인다)
    const c = await act(rep, t2, 'cancel', { reason: '고객 요청으로 중단' });
    expect(c.data).toMatchObject({ status: 'CANCELLED', cancelReason: '고객 요청으로 중단', isOverdue: false, dueBucket: null });
    expect((await failure(act(rep, c.data, 'change-due', { dueDate: '2099-01-01' }))).problem).toMatchObject({ status: 409, code: 'TASK_CLOSED' });
    expect((await failure(act(rep, c.data, 'reassign', { ownerUserId: repId }))).problem.status).toBeGreaterThanOrEqual(400);
  });

  describe('TASK_TARGET_CLOSED', () => {
    let dq: Awaited<ReturnType<typeof disqualifyLead>>;
    let lost: Awaited<ReturnType<typeof loseOpportunity>>;
    let own: { id: string; version: number; name: string };
    let tk: TaskDetail;
    beforeAll(async () => {
      dq = await disqualifyLead(rep, await makeLead(rep, `${tag} 부적격`));
      lost = await loseOpportunity(rep, await makeOpportunity(rep, acc.id, `${tag} 실패기회`));
      // 이미 있던 Task의 완료는 대상이 종결돼도 된다: 연결을 만든 뒤 대상을 종결
      own = await makeOpportunity(rep, acc.id, `${tag} 곧 실패`);
      tk = (await create(rep, { title: `${tag} 종결 전 Task`, dueDate: '2099-01-01', opportunityId: own.id })).data;
      await loseOpportunity(rep, own);
    }, 30_000);

    it('전환 완료 Lead → related에 진행 중 영업기회(링크로 바꿔 다시 저장 가능)', async () => {
      const e1 = await failure(create(rep, { title: `${tag} 전환 Lead에`, dueDate: '2099-01-01', leadId: convLead.id }));
      expect(e1.problem).toMatchObject({ status: 409, code: 'TASK_TARGET_CLOSED', nextAction: 'CHOOSE_OPEN_TARGET' });
      expect(e1.problem.related).toEqual([{ type: 'opportunity', id: convOppId, label: expect.any(String) }]);
      expect(describeError(e1).message).toContain('종결된 대상에는 새 Task를 만들 수 없습니다');
      // related의 영업기회로 연결을 바꿔 다시 저장
      const ok = (await create(rep, { title: `${tag} 전환 Lead에`, dueDate: '2099-01-01', opportunityId: convOppId })).data;
      expect(ok.opportunity?.id).toBe(convOppId);
    });

    it('부적격 Lead·실패한 영업기회 → 빈 related, 연결 대상이 여럿이면 하나라도 종결이면 거부', async () => {
      const e2 = await failure(create(rep, { title: 'x', dueDate: '2099-01-01', leadId: dq.id }));
      expect(e2.problem).toMatchObject({ status: 409, code: 'TASK_TARGET_CLOSED' });
      expect(e2.problem.related).toEqual([]);
      const e3 = await failure(create(rep, { title: 'x', dueDate: '2099-01-01', opportunityId: lost.id }));
      expect(e3.problem).toMatchObject({ status: 409, code: 'TASK_TARGET_CLOSED' });
      expect(e3.problem.related).toEqual([]);
      const e4 = await failure(create(rep, { title: 'x', dueDate: '2099-01-01', opportunityId: opp.id, leadId: dq.id }));
      expect(e4.problem.code).toBe('TASK_TARGET_CLOSED');
    });

    it('이미 있던 Task의 완료는 대상이 종결돼도 되고, 활동은 종결 대상에 된다(활동 시험이 이미 다룸 — 여기서는 대조만)', async () => {
      expect((await act(rep, tk, 'complete')).data.status).toBe('DONE');
      expect((await rep.api.prepareCreate('/activities', { activityType: 'CALL', opportunityId: lost.id, subject: `${tag} 종결 뒤 활동` }).send()).status).toBe(201);
    });
  });

  it('보관 고객 → 409 ACCOUNT_ARCHIVED, 비활성 담당자 배정 409 INACTIVE_ASSIGNEE는 만들 수 있을 때만(시드에 비활성 구성원 없음 — 미대조)', async () => {
    const a = await makeAccount(rep, `${tag} 보관`);
    await rep.api.prepareAction(`/accounts/${a.id}/actions/archive`, a).send();
    const e = await failure(create(rep, { title: 'x', dueDate: '2099-01-01', accountId: a.id }));
    expect(e.problem).toMatchObject({ status: 409, code: 'ACCOUNT_ARCHIVED' });
  });

  describe('단건 availableActions의 add-task(235b84c)', () => {
    const addOf = async (path: string, c: Client = rep) => (await c.api.get<{ availableActions: { action: string; enabled: boolean; reasonCode: string | null }[] }>(path)).data.availableActions.find((a) => a.action === 'add-task');
    const ok = { action: 'add-task', enabled: true, reasonCode: null };
    const closed = { action: 'add-task', enabled: false, reasonCode: 'TASK_TARGET_CLOSED' };
    const archived = { action: 'add-task', enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' };
    let dq: Awaited<ReturnType<typeof disqualifyLead>>;
    let lost: Awaited<ReturnType<typeof loseOpportunity>>;
    let contactId: string;
    let archivedAcc: { id: string; version: number };
    let archivedOpp: { id: string };
    beforeAll(async () => {
      dq = await disqualifyLead(rep, await makeLead(rep, `${tag} 단건 부적격`));
      lost = await loseOpportunity(rep, await makeOpportunity(rep, acc.id, `${tag} 단건 실패기회`));
      contactId = (await rep.api.prepareCreate<{ id: string }>('/contacts', { accountId: acc.id, name: `${tag} 단건 담당자` }).send()).data.id;
      // 보관 고객: 종결된 영업기회가 있는 고객을 보관한다
      const a = await makeAccount(rep, `${tag} 단건 보관`);
      const o = await makeOpportunity(rep, a.id, `${tag} 단건 보관 기회`);
      await loseOpportunity(rep, o);
      await rep.api.prepareAction(`/accounts/${a.id}/actions/archive`, a).send();
      archivedAcc = a;
      archivedOpp = o;
    }, 30_000);

    it('가능: 고객·Lead·영업기회 / Lead 종결(CONVERTED·DISQUALIFIED)·영업기회 LOST는 TASK_TARGET_CLOSED', async () => {
      expect(await addOf(`/accounts/${acc.id}`)).toEqual(ok);
      expect(await addOf(`/leads/${lead.id}`)).toEqual(ok);
      expect(await addOf(`/opportunities/${opp.id}`)).toEqual(ok);
      expect(await addOf(`/leads/${convLead.id}`)).toEqual(closed);
      expect(await addOf(`/leads/${dq.id}`)).toEqual(closed);
      expect(await addOf(`/opportunities/${lost.id}`)).toEqual(closed);
    });

    it('가능은 요청도 통과, 불가는 같은 코드(TASK_TARGET_CLOSED)로 거부', async () => {
      expect((await create(rep, { title: `${tag} 단건 확인`, dueDate: '2099-01-01', leadId: lead.id })).status).toBe(201);
      expect((await failure(create(rep, { title: 'x', dueDate: '2099-01-01', opportunityId: lost.id }))).problem.code).toBe('TASK_TARGET_CLOSED');
    });

    it('담당자에는 항목 없음(Task는 담당자에 직접 연결되지 않는다) · 권한 없는 역할(운영 관리자: 고객 조회만)도 항목 없음', async () => {
      expect(await addOf(`/contacts/${contactId}`)).toBeUndefined();
      expect(await addOf(`/accounts/${acc.id}`, admin)).toBeUndefined();
    });

    it('보관 고객은 ACCOUNT_ARCHIVED — 고객 보관이 종결보다 우선(종결된 영업기회도)', async () => {
      expect(await addOf(`/accounts/${archivedAcc.id}`)).toEqual(archived);
      expect(await addOf(`/opportunities/${archivedOpp.id}`)).toEqual(archived);
    });
  });

  it('relatedCounts.openTasks: 고객사·Lead·영업기회 단건의 열린 Task 수(목록과 같다), Task를 만들면 는다', async () => {
    const n = async (query: Record<string, string>) => (await list(rep, { ...query, status: 'OPEN' })).total;
    const o = (await rep.api.get<{ relatedCounts: { openTasks: number | null } }>(`/opportunities/${opp.id}`)).data.relatedCounts.openTasks;
    expect(o).toBe(await n({ opportunityId: opp.id }));
    expect(o).toBeGreaterThanOrEqual(1); // 후속 Task
    const l = (await rep.api.get<{ relatedCounts: { openTasks: number | null } }>(`/leads/${lead.id}`)).data.relatedCounts.openTasks;
    expect(l).toBe(await n({ leadId: lead.id }));
    const a = (await rep.api.get<{ relatedCounts: { openTasks: number | null } }>(`/accounts/${acc.id}`)).data.relatedCounts.openTasks;
    expect(typeof a === 'number').toBe(true);
    await create(rep, { title: `${tag} 건수 확인`, dueDate: '2099-01-01', opportunityId: opp.id });
    expect((await rep.api.get<{ relatedCounts: { openTasks: number } }>(`/opportunities/${opp.id}`)).data.relatedCounts.openTasks).toBe(o! + 1);
    void actions;
  });
});
