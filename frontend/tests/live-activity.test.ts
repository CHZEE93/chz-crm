/**
 * 실제 백엔드 — 활동 (V4-FE 실서버 대조, Backend 구현 2a1fedd). ci.sh live 단계가 돌린다(환경 변수가 없으면 건너뛴다 — 건너뛰면 ci.sh가 실패시킨다).
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-activity.test.ts
 * 시드 사용자: 영업 담당자(sales-rep)·영업 관리자(sales-manager) = `CRM_LIVE_DEV_PASSWORD`, 운영 관리자 = `CRM_LIVE_ADMIN_*`(활동 권한 없음).
 * 실행마다 고유한 꼬리표로 고객·담당자·Lead·영업기회를 만들고, 결과는 그 id로만 판정한다(남의 데이터 건수에 기대지 않음).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ActivityDetail, ActivityItem, CursorPageActivityItem } from '../src/api/generated';
import { liveSignIn } from './helpers/liveClient';
import { convertLead, disqualifyLead, failure, fieldsOf, loseOpportunity, makeAccount, makeContact, makeLead, makeOpportunity, registrationNo, tagOf } from './helpers/liveRecords';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;
const act = (c: Client, body: Record<string, unknown>) => c.api.prepareCreate<ActivityDetail>('/activities', body).send();
const feed = async (c: Client, query: Record<string, string | string[]>) => (await c.api.get<CursorPageActivityItem>('/activities', { query })).data;
const one = async (c: Client, id: string) => (await c.api.get<ActivityDetail>(`/activities/${id}`)).data;
const patch = (c: Client, a: { id: string; version: number }, body: Record<string, unknown>) => c.api.patch<ActivityDetail>(`/activities/${a.id}`, a, body);

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — 활동 (V4-FE)', () => {
  const tag = tagOf();
  let rep: Client;
  let mgr: Client;
  let admin: Client;
  let acc: { id: string; version: number; name: string };
  let accB: { id: string; version: number; name: string };
  let contact: { id: string; name: string; version: number };
  let contactB: { id: string; name: string; version: number };
  let opp: { id: string; version: number; name: string };
  let lead: Awaited<ReturnType<typeof makeLead>>;
  let convLead: Awaited<ReturnType<typeof convertLead>>;
  let convOppId: string;

  // 준비(로그인·데이터 생성 호출 여러 개)는 시험 본문 5초 제한이 아니라 훅에서 한다 — 같은 컨테이너에서 파일들이 병렬로 돌아 무부하에서도 2~4.4초가 걸렸다(docs/test-load-stability.md)
  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    acc = await makeAccount(rep, `${tag} 고객`);
    accB = await makeAccount(rep, `${tag} 다른고객`);
    contact = await makeContact(rep, acc.id, `${tag} 담당자`);
    contactB = await makeContact(rep, accB.id, `${tag} 다른담당자`);
    opp = await makeOpportunity(rep, acc.id, `${tag} 기회`);
    lead = await makeLead(rep, `${tag} Lead`);
    const q = await makeLead(rep, `${tag} 전환Lead`, true);
    const me = (await rep.api.get<{ user: { id: string } }>('/auth/me')).data.user.id;
    convLead = await convertLead(rep, q, me, tag, registrationNo());
    convOppId = convLead.conversion!.opportunity!.id;
  }, 30_000);

  it('준비: 운영 관리자는 활동 권한이 없다(403)', async () => {
    expect((await failure(admin.api.get('/activities'))).problem.status).toBe(403);
  });

  it('기록 — 유형별 필수: 메모는 body, 그 외는 subject / 연결 없음 422 REQUIRED(field accountId) / 모르는 유형 422', async () => {
    const e1 = await failure(act(rep, { activityType: 'CALL', accountId: acc.id }));
    expect(e1.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(fieldsOf(e1)).toEqual(['subject:REQUIRED']);
    const e2 = await failure(act(rep, { activityType: 'NOTE', accountId: acc.id, subject: '제목만' }));
    expect(fieldsOf(e2)).toEqual(['body:REQUIRED']);
    const e3 = await failure(act(rep, { activityType: 'CALL', subject: '연결 없음' }));
    expect(fieldsOf(e3)).toEqual(['accountId:REQUIRED']);
    const e4 = await failure(act(rep, { activityType: 'FAX', accountId: acc.id, subject: 'x' }));
    expect(e4.problem.status).toBe(422);
    // 공백만 있는 제목도 비어 있는 것
    expect(fieldsOf(await failure(act(rep, { activityType: 'CALL', accountId: acc.id, subject: '   ' })))).toEqual(['subject:REQUIRED']);
  });

  it('기록 — 201 + Location + ETag, 서버가 발생 시각(지금)·작성자를 채우고 단건 availableActions는 [update]', async () => {
    const before = Date.now();
    const res = await act(rep, { activityType: 'CALL', accountId: acc.id, subject: `${tag} 통화`, body: '첫 통화' });
    expect(res.status).toBe(201);
    expect(res.etag).toBe(`"${res.data.version}"`);
    expect(res.data).toMatchObject({ activityType: 'CALL', subject: `${tag} 통화`, body: '첫 통화', fromLead: false, version: 1 });
    expect(res.data.account).toMatchObject({ id: acc.id, name: `${tag} 고객` });
    expect(res.data.contact).toBeNull();
    expect(Math.abs(new Date(res.data.occurredAt).getTime() - before)).toBeLessThan(60_000);
    expect(res.data.author.name).toBeTruthy();
    expect(res.data.availableActions).toEqual([{ action: 'update', enabled: true, reasonCode: null }]);
    const got = await rep.api.get<ActivityDetail>(`/activities/${res.data.id}`);
    expect(got.etag).toBe(`"1"`);
    expect(got.data.id).toBe(res.data.id);
  });

  it('기록 — 연결 자동 채움: 영업기회만 → 고객, 담당자만 → 고객, Lead만 → 고객 없음', async () => {
    const byOpp = (await act(rep, { activityType: 'EMAIL', opportunityId: opp.id, subject: `${tag} 기회 메일` })).data;
    expect(byOpp.opportunity).toMatchObject({ id: opp.id, name: `${tag} 기회` });
    expect(byOpp.account?.id).toBe(acc.id);
    const byContact = (await act(rep, { activityType: 'VISIT', contactId: contact.id, subject: `${tag} 담당자 방문` })).data;
    expect(byContact.contact).toMatchObject({ id: contact.id });
    expect(byContact.account?.id).toBe(acc.id);
    const byLead = (await act(rep, { activityType: 'MEETING', leadId: lead.id, subject: `${tag} Lead 미팅` })).data;
    expect(byLead.lead).toMatchObject({ id: lead.id, companyName: `${tag} Lead` });
    expect(byLead.account).toBeNull();
    const note = (await act(rep, { activityType: 'NOTE', accountId: acc.id, body: `${tag} 메모 내용` })).data;
    expect(note.subject).toBeNull();
  });

  it('기록 — 409: 다른 고객의 담당자 CONTACT_NOT_IN_ACCOUNT(errors[] 여부 기록), 비활성 담당자, 없는 대상 404', async () => {
    const e1 = await failure(act(rep, { activityType: 'CALL', accountId: acc.id, contactId: contactB.id, subject: '불일치' }));
    expect(e1.problem).toMatchObject({ status: 409, code: 'CONTACT_NOT_IN_ACCOUNT' });
    // 계약 확인: 필드 오류 목록(errors[])은 배열이다(비어 있을 수 있다) — 화면은 배너로 처리한다
    expect(Array.isArray(e1.problem.body?.errors)).toBe(true);
    const mine = await makeContact(rep, acc.id, `${tag} 비활성 담당자`);
    await rep.api.prepareAction(`/contacts/${mine.id}/actions/deactivate`, mine, { reason: '퇴사' }).send();
    const e2 = await failure(act(rep, { activityType: 'CALL', contactId: mine.id, subject: '비활성' }));
    expect(e2.problem).toMatchObject({ status: 409, code: 'CONTACT_NOT_IN_ACCOUNT' });
    expect((await failure(act(rep, { activityType: 'CALL', accountId: '01a00000-0000-7000-8000-000000000000', subject: 'x' }))).problem.status).toBe(404);
  });

  describe('보관 고객', () => {
    let a: { id: string; version: number };
    let c: { id: string };
    let o: { id: string; version: number };
    let kept: ActivityDetail;
    beforeAll(async () => {
      a = await makeAccount(rep, `${tag} 보관고객`);
      c = await makeContact(rep, a.id, `${tag} 보관담당자`);
      o = await makeOpportunity(rep, a.id, `${tag} 보관기회`);
      await loseOpportunity(rep, o); // 보관하려면 진행 중 거래가 없어야 한다
      kept = (await act(rep, { activityType: 'CALL', accountId: a.id, subject: `${tag} 보관 전` })).data;
      await rep.api.prepareAction(`/accounts/${a.id}/actions/archive`, a).send();
    }, 30_000);

    it('기록 — 보관 고객 409 ACCOUNT_ARCHIVED(고객·그 고객의 담당자·영업기회 연결 모두)', async () => {
      for (const body of [{ accountId: a.id }, { contactId: c.id }, { opportunityId: o.id }]) {
        const e = await failure(act(rep, { activityType: 'CALL', subject: '보관 뒤', ...body }));
        expect(e.problem, JSON.stringify(body)).toMatchObject({ status: 409, code: 'ACCOUNT_ARCHIVED' });
      }
    });

    it('보관 전 활동은 그대로 조회된다(단건·목록)', async () => {
      expect((await one(rep, kept.id)).subject).toBe(`${tag} 보관 전`);
      const list = await feed(rep, { accountId: a.id });
      expect(list.items.map((i) => i.id)).toContain(kept.id);
    });
  });

  describe('목록 — cursor', () => {
    let a: { id: string };
    beforeAll(async () => {
      a = await makeAccount(rep, `${tag} 목록고객`);
      const stamp = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + n * 60_000).toISOString();
      for (let i = 0; i < 5; i += 1) {
        // 같은 발생 시각 둘(동률) + 나머지
        await act(rep, { activityType: 'CALL', accountId: a.id, subject: `${tag} 목록 ${i}`, occurredAt: stamp(i === 1 ? 2 : i) });
      }
    }, 30_000);

    it('limit·nextCursor·정렬(-occurredAt, 동률은 id), 끝에서 nextCursor null, 같은 요청은 같은 순서', async () => {
      const p1 = await feed(rep, { accountId: a.id, limit: '2', sort: '-occurredAt' });
      expect(Object.keys(p1).sort()).toEqual(['items', 'nextCursor']);
      expect(p1.items).toHaveLength(2);
      expect(p1.nextCursor).toBeTruthy();
      const p2 = await feed(rep, { accountId: a.id, limit: '2', sort: '-occurredAt', cursor: p1.nextCursor! });
      const p3 = await feed(rep, { accountId: a.id, limit: '2', sort: '-occurredAt', cursor: p2.nextCursor! });
      expect(p3.items).toHaveLength(1);
      expect(p3.nextCursor).toBeNull();
      const all = [...p1.items, ...p2.items, ...p3.items];
      expect(new Set(all.map((i) => i.id)).size).toBe(5); // 중복·누락 없음
      const times = all.map((i) => new Date(i.occurredAt).getTime());
      expect(times).toEqual([...times].sort((x, y) => y - x)); // 내림차순
      // 동률(2분)은 안정 순서: 같은 요청을 다시 해도 같은 순서
      const again = await feed(rep, { accountId: a.id, limit: '5', sort: '-occurredAt' });
      expect(again.items.map((i) => i.id)).toEqual(all.map((i) => i.id));
    });

    it('허용 밖 정렬 400 INVALID_SORT, 200 초과 400 PAGE_SIZE_EXCEEDED, 깨진 cursor 400', async () => {
      expect((await failure(rep.api.get('/activities', { query: { sort: 'subject' } }))).problem).toMatchObject({ status: 400, code: 'INVALID_SORT' });
      expect((await failure(rep.api.get('/activities', { query: { limit: '500' } }))).problem).toMatchObject({ status: 400, code: 'PAGE_SIZE_EXCEEDED' });
      expect((await failure(rep.api.get('/activities', { query: { cursor: 'garbage' } }))).problem.status).toBe(400);
    });
  });

  it('목록 — 필터: accountId·contactId·leadId·activityType·q', async () => {
    const byAcc = await feed(rep, { accountId: acc.id, limit: '200' });
    expect(byAcc.items.every((i) => i.account?.id === acc.id)).toBe(true);
    expect(byAcc.items.length).toBeGreaterThanOrEqual(4);
    const byContact = await feed(rep, { contactId: contact.id });
    expect(byContact.items.map((i) => i.subject)).toEqual([`${tag} 담당자 방문`]);
    const byLead = await feed(rep, { leadId: lead.id });
    expect(byLead.items.map((i) => i.subject)).toEqual([`${tag} Lead 미팅`]);
    const calls = await feed(rep, { accountId: acc.id, activityType: 'NOTE', limit: '200' });
    expect(calls.items.length).toBeGreaterThanOrEqual(1);
    expect(calls.items.every((i) => i.activityType === 'NOTE')).toBe(true);
    const q = await feed(rep, { q: `${tag} 메모 내용` });
    expect(q.items).toHaveLength(1);
  });

  it('목록 — 필터: ownerUserId·occurredAt[gte|lt], 허용 밖 필터 400', async () => {
    const byAcc = await feed(rep, { accountId: acc.id, limit: '200' });
    const meId = (await rep.api.get<{ user: { id: string } }>('/auth/me')).data.user.id;
    const mine = await feed(rep, { accountId: acc.id, ownerUserId: meId, limit: '200' });
    expect(mine.items.length).toBe(byAcc.items.length);
    const future = await feed(rep, { accountId: acc.id, 'occurredAt[gte]': '2099-01-01T00:00:00Z' });
    expect(future.items).toEqual([]);
    const past = await feed(rep, { accountId: acc.id, 'occurredAt[lt]': '2000-01-01T00:00:00Z' });
    expect(past.items).toEqual([]);
    expect((await failure(rep.api.get('/activities', { query: { subject: 'x' } }))).problem.status).toBe(400); // 허용 밖 필터
  });

  describe('영업기회 타임라인', () => {
    let own: ActivityDetail;
    let old: ActivityDetail;
    beforeAll(async () => {
      own = (await act(rep, { activityType: 'CALL', opportunityId: convOppId, subject: `${tag} 전환 뒤 통화` })).data;
      old = (await act(rep, { activityType: 'CALL', leadId: convLead.id, subject: `${tag} 전환 전 통화(종결 Lead)` })).data; // 종결 대상에도 기록 허용
    }, 30_000);

    it('원본 Lead의 활동이 fromLead=true로 섞여 오고, Lead 타임라인에서는 fromLead=false', async () => {
      expect(old.lead?.id).toBe(convLead.id);
      const oppFeed = await feed(rep, { opportunityId: convOppId, limit: '50' });
      const byId = new Map(oppFeed.items.map((i) => [i.id, i] as const));
      expect(byId.get(own.id)?.fromLead).toBe(false);
      expect(byId.get(old.id)?.fromLead).toBe(true);
      const leadFeed = await feed(rep, { leadId: convLead.id });
      expect(leadFeed.items.find((i) => i.id === old.id)?.fromLead).toBe(false);
      expect(leadFeed.items.some((i) => i.id === own.id)).toBe(false);
    });
  });

  describe('수정', () => {
    let a: ActivityDetail;
    let b: ActivityDetail;
    let n: ActivityDetail;
    beforeAll(async () => {
      a = (await act(rep, { activityType: 'CALL', accountId: acc.id, subject: `${tag} 수정 전`, body: '내용' })).data;
      b = (await act(rep, { activityType: 'CALL', accountId: acc.id, subject: `${tag} 수정 유형`, body: '내용' })).data;
      n = (await act(rep, { activityType: 'NOTE', accountId: acc.id, subject: '메모 제목', body: '메모 내용 본문' })).data;
    }, 30_000);

    it('If-Match 필수(428)·옛 버전 412(currentVersion)·제목/내용/발생 시각만, 통화는 제목 필수', async () => {
      const raw = await rep.fetch(`${base}/api/v1/activities/${a.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': rep.csrf()! }, body: JSON.stringify({ subject: 'x' }) });
      expect(raw.status).toBe(428); // If-Match 없음
      const p = await patch(rep, a, { subject: `${tag} 수정 후` });
      expect(p.status).toBe(200);
      expect(p.data).toMatchObject({ subject: `${tag} 수정 후`, body: '내용', version: 2 });
      expect(p.etag).toBe('"2"');
      const stale = await failure(patch(rep, a, { subject: '옛 버전' })); // version 1 = 옛 버전
      expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT', currentVersion: 2 });
      const when = '2026-01-02T03:04:05Z';
      const t = await patch(rep, p.data, { occurredAt: when, body: null });
      expect(new Date(t.data.occurredAt).toISOString()).toBe('2026-01-02T03:04:05.000Z');
      expect(t.data.body).toBeNull();
      const noSubject = await failure(patch(rep, t.data, { subject: null }));
      expect(fieldsOf(noSubject)).toEqual(['subject:REQUIRED']); // 통화는 제목 필수
    });

    it('유형·연결은 PATCH 본문에 있어도 바뀌지 않는다(거부 또는 무시 — 어느 쪽이든 값은 그대로)', async () => {
      try {
        await patch(rep, b, { activityType: 'NOTE', accountId: accB.id } as Record<string, unknown>);
      } catch (e) {
        expect((e as { problem?: { status: number } }).problem?.status).toBeGreaterThanOrEqual(400);
      }
      const after = await one(rep, b.id);
      expect(after.activityType).toBe('CALL');
      expect(after.account?.id).toBe(acc.id);
    });

    it('메모는 제목을 지울 수 있고 내용은 지울 수 없다', async () => {
      const n2 = await patch(rep, n, { subject: null });
      expect(n2.data.subject).toBeNull();
      expect(fieldsOf(await failure(patch(rep, n2.data, { body: null })))).toEqual(['body:REQUIRED']);
    });
  });

  describe('수정 권한', () => {
    let m: ActivityDetail;
    let mine: ActivityDetail;
    beforeAll(async () => {
      m = (await act(mgr, { activityType: 'CALL', accountId: acc.id, subject: `${tag} 관리자 기록` })).data;
      mine = (await act(rep, { activityType: 'CALL', accountId: acc.id, subject: `${tag} 담당자 기록` })).data;
    }, 30_000);

    it('다른 영업 담당자의 활동은 보이지 않는다 — 공유 고객 근거로는 404 또는 403, 목록에도 없다', async () => {
      const asRep = await failure(rep.api.get(`/activities/${m.id}`));
      expect([403, 404]).toContain(asRep.problem.status);
      expect((await feed(rep, { accountId: acc.id, limit: '200' })).items.some((i) => i.id === m.id)).toBe(false);
    });

    it('영업 관리자는 영업 담당자의 활동을 보고 수정한다', async () => {
      const asMgr = await mgr.api.get<ActivityDetail>(`/activities/${mine.id}`);
      expect(asMgr.data.availableActions).toEqual([{ action: 'update', enabled: true, reasonCode: null }]);
      const edited = await patch(mgr, asMgr.data, { subject: `${tag} 관리자가 고침` });
      expect(edited.data.subject).toBe(`${tag} 관리자가 고침`);
    });
  });

  describe('종결 대상', () => {
    let dq: Awaited<ReturnType<typeof disqualifyLead>>;
    let lost: Awaited<ReturnType<typeof loseOpportunity>>;
    beforeAll(async () => {
      dq = await disqualifyLead(rep, await makeLead(rep, `${tag} 부적격Lead`));
      lost = await loseOpportunity(rep, await makeOpportunity(rep, acc.id, `${tag} 실패기회`));
    }, 30_000);

    it('종결 대상에도 활동을 기록한다: 전환 완료·부적격 Lead, 실패한 영업기회 — 대상 상태는 바뀌지 않는다', async () => {
      for (const [body, kind] of [
        [{ leadId: dq.id }, 'DISQUALIFIED Lead'],
        [{ leadId: convLead.id }, 'CONVERTED Lead'],
        [{ opportunityId: lost.id }, 'LOST 영업기회'],
      ] as const) {
        const r = await act(rep, { activityType: 'CALL', subject: `${tag} 종결 뒤 ${kind}`, ...body });
        expect(r.status, kind).toBe(201);
      }
      expect((await rep.api.get<{ status: string }>(`/leads/${dq.id}`)).data.status).toBe('DISQUALIFIED');
      expect((await rep.api.get<{ status: string }>(`/opportunities/${lost.id}`)).data.status).toBe('LOST');
    });
  });

  describe('relatedCounts.activities', () => {
    it('고객사·담당자·Lead·영업기회 단건에 숫자(목록 건수와 같다)', async () => {
      const n = async (query: Record<string, string>) => (await feed(rep, { ...query, limit: '200' })).items.length;
      const a = (await rep.api.get<{ relatedCounts: { activities: number | null; openTasks: number | null } }>(`/accounts/${acc.id}`)).data;
      expect(a.relatedCounts.activities).toBe(await n({ accountId: acc.id }));
      const c = (await rep.api.get<{ relatedCounts: { activities: number | null } }>(`/contacts/${contact.id}`)).data;
      expect(c.relatedCounts.activities).toBe(await n({ contactId: contact.id }));
    });

    it('Lead·영업기회 단건 건수(원본 Lead 활동 포함), 새 활동을 기록하면 건수가 하나 는다', async () => {
      const n = async (query: Record<string, string>) => (await feed(rep, { ...query, limit: '200' })).items.length;
      const l = (await rep.api.get<{ relatedCounts: { activities: number | null; openTasks: number | null } }>(`/leads/${lead.id}`)).data;
      expect(l.relatedCounts.activities).toBe(await n({ leadId: lead.id }));
      const o = (await rep.api.get<{ relatedCounts: { activities: number | null; openTasks: number | null; quotations: number | null } }>(`/opportunities/${convOppId}`)).data;
      expect(o.relatedCounts.activities).toBe(await n({ opportunityId: convOppId })); // 원본 Lead 활동 포함
      for (const rc of [l.relatedCounts, o.relatedCounts]) expect(typeof rc.openTasks === 'number' || rc.openTasks === null).toBe(true);
      const before = (await rep.api.get<{ relatedCounts: { activities: number } }>(`/contacts/${contact.id}`)).data.relatedCounts.activities;
      await act(rep, { activityType: 'CALL', contactId: contact.id, subject: `${tag} 건수 확인` });
      expect((await rep.api.get<{ relatedCounts: { activities: number } }>(`/contacts/${contact.id}`)).data.relatedCounts.activities).toBe(before + 1);
    });
  });

  describe('단건 availableActions의 log-activity(235b84c)', () => {
    const logOf = async (path: string, c: Client = rep) => (await c.api.get<{ availableActions: { action: string; enabled: boolean; reasonCode: string | null }[] }>(path)).data.availableActions.find((a) => a.action === 'log-activity');
    const ok = { action: 'log-activity', enabled: true, reasonCode: null };
    const archived = { action: 'log-activity', enabled: false, reasonCode: 'ACCOUNT_ARCHIVED' };
    let lost: { id: string };
    let gone: { id: string };
    let a: { id: string };
    let c: { id: string };
    let o: { id: string; version: number };
    beforeAll(async () => {
      lost = await loseOpportunity(rep, await makeOpportunity(rep, acc.id, `${tag} 단건 실패기회`));
      gone = await makeContact(rep, acc.id, `${tag} 단건 비활성`);
      await rep.api.prepareAction(`/contacts/${gone.id}/actions/deactivate`, gone as { id: string; version: number }, { reason: '퇴사' }).send();
      // 보관 고객: 고객·그 담당자·(종결된) 영업기회
      const acct = await makeAccount(rep, `${tag} 단건 보관`);
      a = acct;
      c = await makeContact(rep, acct.id, `${tag} 단건 보관 담당자`);
      o = await makeOpportunity(rep, acct.id, `${tag} 단건 보관 기회`);
      await loseOpportunity(rep, o as { id: string; version: number });
      await rep.api.prepareAction(`/accounts/${acct.id}/actions/archive`, acct).send();
    }, 30_000);

    it('가능: 고객·담당자·Lead·영업기회, 종결 대상도 가능(활동은 사후 기록 허용)', async () => {
      expect(await logOf(`/accounts/${acc.id}`)).toEqual(ok);
      expect(await logOf(`/contacts/${contact.id}`)).toEqual(ok);
      expect(await logOf(`/leads/${lead.id}`)).toEqual(ok);
      expect(await logOf(`/opportunities/${opp.id}`)).toEqual(ok);
      expect(await logOf(`/leads/${convLead.id}`)).toEqual(ok);
      expect(await logOf(`/opportunities/${lost.id}`)).toEqual(ok);
    });

    it('비활성 담당자는 CONTACT_NOT_IN_ACCOUNT, 권한 없는 역할(운영 관리자: activity.create 없음)은 항목 자체가 없다', async () => {
      expect(await logOf(`/contacts/${gone.id}`)).toEqual({ action: 'log-activity', enabled: false, reasonCode: 'CONTACT_NOT_IN_ACCOUNT' });
      expect(await logOf(`/accounts/${acc.id}`, admin)).toBeUndefined();
    });

    it('보관 고객: 고객·그 담당자·(종결된) 영업기회 모두 ACCOUNT_ARCHIVED, 같은 판단으로 요청도 거부된다', async () => {
      expect(await logOf(`/accounts/${a.id}`)).toEqual(archived);
      expect(await logOf(`/contacts/${c.id}`)).toEqual(archived);
      expect(await logOf(`/opportunities/${o.id}`)).toEqual(archived);
      expect((await failure(act(rep, { activityType: 'CALL', subject: 'x', opportunityId: o.id }))).problem.code).toBe('ACCOUNT_ARCHIVED');
    });
  });

  it('멱등: 같은 Idempotency-Key로 다시 보내면 같은 활동(새 기록 없음)', async () => {
    const sub = rep.api.prepareCreate<ActivityDetail>('/activities', { activityType: 'CALL', accountId: acc.id, subject: `${tag} 멱등` });
    const first = await sub.send();
    const replay = (subject: string) => rep.fetch(`${base}/api/v1/activities`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': sub.key, 'X-CSRF-Token': rep.csrf()! }, body: JSON.stringify({ activityType: 'CALL', accountId: acc.id, subject }) });
    const again = await replay(`${tag} 멱등`);
    expect(again.status).toBe(201);
    expect(((await again.json()) as ActivityDetail).id).toBe(first.data.id);
    const q = await feed(rep, { q: `${tag} 멱등` });
    expect(q.items).toHaveLength(1);
    // 같은 키 + 다른 본문 = 422 IDEMPOTENCY_KEY_REUSED
    const reuse = await replay(`${tag} 다른 본문`);
    expect(reuse.status).toBe(422);
  });
});

void (null as unknown as ActivityItem);
