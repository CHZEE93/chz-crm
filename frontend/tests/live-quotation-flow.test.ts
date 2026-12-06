/**
 * 실제 백엔드 — 견적 상태 전이·수락·승인함 (V6-FE-b, 계약 641f104 = V6-BE C-09·C-10). ci.sh live 단계가 돌린다.
 * 역할: 영업 담당자(sales-rep: 작성·제출·발송·수락 기록) · 영업 관리자(sales-manager: 승인·반려·그 밖은 같은 권한) = `CRM_LIVE_DEV_PASSWORD`, 운영 관리자 = `CRM_LIVE_ADMIN_*`(상품 만들기·견적 권한 없음).
 * 로그인은 `liveSignIn`의 세션 공유로 역할마다 한 번(이 파일이 새로 만드는 로그인 = 최대 3회, 다른 live 파일이 먼저 했으면 0회).
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-quotation-flow.test.ts
 *
 * 반복 실행 가능: 실행마다 고유한 고객·기회·상품을 만든다. 시계를 조작하지 않는다 — 유효기간 경과(QUOTATION_EXPIRED)는 만들 수 없어 대조하지 않는다.
 * 증빙 참조 등 입력은 가상 값이다.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { ApiError } from '../src/api';
import type { OpportunityDetail, PageQuotationItem, PipelineStageList, QuotationDetail, QuotationRevisionDetail } from '../src/api/generated';
import { prepareOpportunityAction } from '../src/opportunity/api';
import { prepareAcceptQuotation } from '../src/quotation-accept/api';
import { prepareQuotationAction, prepareRevise } from '../src/quotation-flow/api';
import { lineageRef, prepareCreateQuotation, preparePutLines, revisionRef } from '../src/quotation/api';
import { liveSignIn } from './helpers/liveClient';
import { failure, fieldsOf, makeAccount, makeContact, tagOf } from './helpers/liveRecords';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;
const FAR = '2099-12-31';

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — 견적 상태 전이·수락 (V6-FE-b)', () => {
  const tag = tagOf();
  let rep: Client;
  let mgr: Client;
  let admin: Client;
  let acc: { id: string; version: number };
  let contactA: { id: string; name: string };
  let contactB: { id: string; name: string };
  let productId: string;
  let stages: PipelineStageList['items'];

  const getQuote = async (id: string, c = rep) => (await c.api.get<QuotationDetail>(`/quotations/${id}`)).data;
  const getRev = async (id: string, no: number, c = rep) => (await c.api.get<QuotationRevisionDetail>(`/quotations/${id}/revisions/${no}`)).data;
  const act = (c: Client, r: Pick<QuotationRevisionDetail, 'quotationId' | 'revisionNo' | 'version'>, verb: 'submit' | 'approve', ) => prepareQuotationAction(c.api, r, verb).send();
  const actReason = (c: Client, r: Pick<QuotationRevisionDetail, 'quotationId' | 'revisionNo' | 'version'>, verb: 'reject' | 'decline' | 'withdraw', reason: string) => prepareQuotationAction(c.api, r, verb, { reason }).send();
  const reasons = (rev: QuotationRevisionDetail) => Object.fromEntries(rev.availableActions.map((a) => [a.action, [a.enabled, a.reasonCode]]));

  /** 기회 → 견적(품목 1행) 만들기. stage 지정이 있으면 그 단계로 옮긴다 */
  async function newQuote(c: Client, name: string, stageKey?: string, withLines = true) {
    const opp = (await c.api.prepareCreate<OpportunityDetail>('/opportunities', { name: `${tag} ${name}`, accountId: acc.id, primaryContactId: contactA.id }).send()).data;
    if (stageKey) {
      const target = stages.find((s) => s.stageKey === stageKey)!;
      await prepareOpportunityAction(c.api, opp, 'change-stage', { stageId: target.id }).send();
    }
    let q = (await prepareCreateQuotation(c.api, { opportunityId: opp.id, validUntil: FAR }).send()).data;
    if (withLines) {
      const put = await preparePutLines(c.api, revisionRef(q.id, q.latestRevision), { lines: [{ productId, quantity: '2', unitPrice: '1000', discountRate: '0' }] as never }).send();
      q = await getQuote(q.id, c);
      expect(put.data.lines).toHaveLength(1);
    }
    return { opp, q };
  }
  /** 제출 → (관리자) 승인 */
  async function approved(c: Client, name: string, stageKey?: string) {
    const { opp, q } = await newQuote(c, name, stageKey);
    await act(c, q.latestRevision, 'submit');
    const sub = await getRev(q.id, 1, c);
    await act(mgr, sub, 'approve');
    return { opp, q: await getQuote(q.id, c) };
  }

  // 준비(로그인·데이터 생성 호출 여러 개)는 시험 본문 5초 제한이 아니라 훅에서 한다 — 같은 컨테이너에서 파일들이 병렬로 돌아 무부하에서도 2~4.4초가 걸렸다(docs/test-load-stability.md)
  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    acc = await makeAccount(rep, `${tag} 고객`);
    contactA = await makeContact(rep, acc.id, `${tag} 담당자A`);
    contactB = await makeContact(rep, acc.id, `${tag} 담당자B`);
    const uomId = (await admin.api.get<{ items: { id: string }[] }>('/lookups/units-of-measure')).data.items[0]!.id;
    productId = (await admin.api.prepareCreate<{ id: string }>('/products', { code: `${tag}-P`, name: `${tag} 품목`, type: 'GOODS', uomId, basePrice: '1000.0000', isSellable: true }).send()).data.id;
    stages = (await rep.api.get<PipelineStageList>('/pipeline-stages')).data.items;
  }, 30_000);

  it('준비: 단계 목록(allowsQuoteSend)', async () => {
    expect(stages.filter((s) => s.allowsQuoteSend).map((s) => s.stageKey).sort()).toEqual(['NEGOTIATION', 'PROPOSAL']);
    expect(stages.find((s) => s.stageKey === 'QUALIFICATION')!.allowsQuoteSend).toBe(false);
  });

  it('제출: 품목 0건이면 availableActions 사유 QUOTATION_INCOMPLETE(VALIDATION_ERROR가 아니다), 실제 제출 요청은 422 errors[](lines REQUIRED)', async () => {
    const { q } = await newQuote(rep, '빈 견적', 'PROPOSAL', false);
    const rev = await getRev(q.id, 1);
    expect(reasons(rev).submit).toEqual([false, 'QUOTATION_INCOMPLETE']);
    const e = await failure(act(rep, rev, 'submit'));
    expect(e.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(fieldsOf(e)).toContain('lines:REQUIRED');
    expect((await getRev(q.id, 1)).status).toBe('DRAFT'); // 바뀌지 않았다
  });

  it('제출 → 승인: If-Match = 개정 version(412·428), 응답으로 개정 version +1·계보 version +1, 상태 이력, 승인대기 availableActions', async () => {
    const { q } = await newQuote(rep, '승인 흐름', 'PROPOSAL');
    const rev = await getRev(q.id, 1);
    const stale = await failure(prepareQuotationAction(rep.api, { ...rev, version: rev.version + 5 }, 'submit').send());
    expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT' });
    const noMatch = await failure(rep.api.post(`/quotations/${q.id}/revisions/1/actions/submit`, undefined, { idempotencyKey: 'x-nomatch' } as never));
    expect([428, 400]).toContain(noMatch.problem.status);
    const lineageBefore = (await getQuote(q.id)).version;
    const sub = await act(rep, rev, 'submit');
    expect(sub.etag).toBe(`"${rev.version + 1}"`);
    expect(sub.data).toMatchObject({ status: 'PENDING_APPROVAL', effectiveStatus: 'PENDING_APPROVAL', version: rev.version + 1 });
    expect(sub.data.submittedBy?.id).toBeTruthy();
    expect(sub.data.submittedAt).toBeTruthy();
    expect((await getQuote(q.id)).version).toBe(lineageBefore + 1); // 계보 version도 +1
    expect(sub.data.statusHistory.map((h) => h.toStatus)).toEqual(['DRAFT', 'PENDING_APPROVAL']);
    // 제출자 본인(영업 담당자)은 승인·반려 항목이 없다(권한 없음 = 항목 없음), 영업 관리자에게는 있다
    expect(Object.keys(reasons(sub.data))).not.toContain('approve');
    const asMgr = await getRev(q.id, 1, mgr);
    expect(reasons(asMgr).approve).toEqual([true, null]);
    expect(reasons(asMgr).reject).toEqual([true, null]);
    const ok = await act(mgr, asMgr, 'approve');
    expect(ok.data).toMatchObject({ status: 'APPROVED', version: asMgr.version + 1 });
  });

  it('제출자 본인 승인·반려: 영업 관리자가 만든 견적을 직접 제출하면 SELF_DECISION_FORBIDDEN(availableActions 사유와 실제 요청)', async () => {
    const { q } = await newQuote(mgr, '자기 승인');
    await act(mgr, q.latestRevision, 'submit');
    const rev = await getRev(q.id, 1, mgr);
    expect(reasons(rev).approve).toEqual([false, 'SELF_DECISION_FORBIDDEN']);
    expect(reasons(rev).reject).toEqual([false, 'SELF_DECISION_FORBIDDEN']);
    for (const verb of ['approve'] as const) {
      const e = await failure(act(mgr, rev, verb));
      expect(e.problem).toMatchObject({ status: 409, code: 'SELF_DECISION_FORBIDDEN' });
    }
    const r = await failure(actReason(mgr, rev, 'reject', '내가 낸 것'));
    expect(r.problem).toMatchObject({ status: 409, code: 'SELF_DECISION_FORBIDDEN' });
  });

  it('반려: 사유 누락 422 REASON_REQUIRED(칸 reason) → 사유와 함께 반려됨 → 개정 작성(사유 필수)으로 새 초안', async () => {
    const { q } = await newQuote(rep, '반려 흐름', 'PROPOSAL');
    await act(rep, q.latestRevision, 'submit');
    const rev = await getRev(q.id, 1, mgr);
    const empty = await failure(actReason(mgr, rev, 'reject', '  '));
    expect(empty.problem.status).toBe(422);
    expect(fieldsOf(empty)).toEqual(['reason:REASON_REQUIRED']);
    const rejected = await actReason(mgr, rev, 'reject', '단가 근거 부족');
    expect(rejected.data).toMatchObject({ status: 'REJECTED', decisionReason: '단가 근거 부족' });
    expect(rejected.data.statusHistory.at(-1)).toMatchObject({ toStatus: 'REJECTED', reason: '단가 근거 부족' });
    const lineage = await getQuote(q.id);
    expect(reasons(await getRev(q.id, 1))).toMatchObject({ revise: [true, null] });
    const noReason = await failure(prepareRevise(rep.api, lineageRef(lineage), { fromRevisionNo: 1, reason: ' ' }).send());
    expect(noReason.problem.status).toBe(422);
    expect(fieldsOf(noReason)).toEqual(['reason:REASON_REQUIRED']);
    const revised = await prepareRevise(rep.api, lineageRef(lineage), { fromRevisionNo: 1, reason: '단가 재협의' }).send();
    expect(revised.data).toMatchObject({ latestRevisionNo: 2, status: 'DRAFT' });
    // 이전 개정에서는 모든 행위가 NOT_LATEST_REVISION(사유 우선순위 첫 번째)
    const old = await getRev(q.id, 1);
    expect(old.isLatest).toBe(false);
    expect(reasons(old).revise).toEqual([false, 'NOT_LATEST_REVISION']);
    const e = await failure(prepareRevise(rep.api, lineageRef(revised.data), { fromRevisionNo: 1, reason: '다시' }).send());
    expect(e.problem).toMatchObject({ status: 409, code: 'NOT_LATEST_REVISION' });
  });

  it('발송: 영업기회가 자격 확인 단계면 STAGE_NOT_ALLOWED(availableActions 사유와 실제 요청) → 제안 단계로 옮기면 가능, sentAt 범위·channel 30자', async () => {
    const { opp, q } = await approved(rep, '발송 단계', undefined); // 새 기회는 자격 확인 단계
    const rev = await getRev(q.id, 1);
    expect(reasons(rev).send).toEqual([false, 'STAGE_NOT_ALLOWED']);
    const blocked = await failure(prepareQuotationAction(rep.api, rev, 'send', {}).send());
    expect(blocked.problem).toMatchObject({ status: 409, code: 'STAGE_NOT_ALLOWED' });
    const target = stages.find((s) => s.stageKey === 'PROPOSAL')!;
    const o = (await rep.api.get<OpportunityDetail>(`/opportunities/${opp.id}`)).data;
    await prepareOpportunityAction(rep.api, o, 'change-stage', { stageId: target.id }).send();
    const ready = await getRev(q.id, 1);
    expect(reasons(ready).send).toEqual([true, null]);
    const future = await failure(prepareQuotationAction(rep.api, ready, 'send', { sentAt: '2099-01-01T00:00:00Z' }).send());
    expect(future.problem.status).toBe(422);
    expect(fieldsOf(future)[0]).toMatch(/^sentAt:/);
    const longChannel = await failure(prepareQuotationAction(rep.api, ready, 'send', { channel: 'x'.repeat(31) }).send());
    expect(longChannel.problem.status).toBe(422);
    expect(fieldsOf(longChannel)[0]).toMatch(/^channel:/);
    const sent = await prepareQuotationAction(rep.api, ready, 'send', { channel: '이메일' }).send();
    expect(sent.data).toMatchObject({ status: 'SENT', sentChannel: '이메일' });
    expect(sent.data.sentAt).toBeTruthy();
    expect(sent.data.sentRecordedBy?.id).toBeTruthy();
  });

  it('발송됨에서 개정 작성: 철회 + 새 초안을 한 번에(reason = 철회 사유), 거절 기록·철회는 사유 필수', async () => {
    const { q } = await approved(rep, '즉시 개정', 'PROPOSAL');
    const rev = await getRev(q.id, 1);
    const sent = await prepareQuotationAction(rep.api, rev, 'send', {}).send();
    expect(Object.keys(reasons(sent.data))).toEqual(expect.arrayContaining(['accept', 'decline', 'withdraw', 'revise']));
    const noReason = await failure(actReason(rep, sent.data, 'decline', ''));
    expect(fieldsOf(noReason)).toEqual(['reason:REASON_REQUIRED']);
    const lineage = await getQuote(q.id);
    const revised = await prepareRevise(rep.api, lineageRef(lineage), { fromRevisionNo: 1, reason: '조건 변경 요청' }).send();
    expect(revised.data.latestRevisionNo).toBe(2);
    const first = await getRev(q.id, 1);
    expect(first).toMatchObject({ status: 'WITHDRAWN', closeReason: '조건 변경 요청' });
    expect(first.statusHistory.at(-1)).toMatchObject({ fromStatus: 'SENT', toStatus: 'WITHDRAWN', reason: '조건 변경 요청' });
    expect((await getRev(q.id, 2)).status).toBe('DRAFT');
  });

  it('철회·거절: 승인대기 철회(제출자) · 거절 기록 후 상태 · 영업기회 lose + withdrawQuotation(견적 철회 + 실패 처리 한 트랜잭션), 사유 없이 lose는 409 OPEN_QUOTATION_EXISTS', async () => {
    const a = await newQuote(rep, '철회', 'PROPOSAL');
    await act(rep, a.q.latestRevision, 'submit');
    const sub = await getRev(a.q.id, 1);
    expect(reasons(sub).withdraw).toEqual([true, null]);
    const w = await actReason(rep, sub, 'withdraw', '고객 요청');
    expect(w.data).toMatchObject({ status: 'WITHDRAWN', closeReason: '고객 요청' });

    const b = await approved(rep, '실패 처리', 'PROPOSAL');
    const rev = await getRev(b.q.id, 1);
    const sent = await prepareQuotationAction(rep.api, rev, 'send', {}).send();
    const dec = await actReason(rep, sent.data, 'decline', '예산 문제');
    expect(dec.data).toMatchObject({ status: 'DECLINED', closeReason: '예산 문제' });

    const c = await approved(rep, '실패 처리 철회', 'PROPOSAL');
    const lose = (o: OpportunityDetail, body: object) => prepareOpportunityAction(rep.api, o, 'lose', body as never).send();
    const lr = (await rep.api.get<{ items: { id: string; label: string }[] }>('/lookups/code-sets/LOSS_REASON/values')).data.items[0]!;
    const opp = (await rep.api.get<OpportunityDetail>(`/opportunities/${c.opp.id}`)).data;
    const blocked = await failure(lose(opp, { lossReasonCode: lr.id }));
    expect(blocked.problem).toMatchObject({ status: 409, code: 'OPEN_QUOTATION_EXISTS' });
    const empty = await failure(lose(opp, { lossReasonCode: lr.id, withdrawQuotation: { reason: ' ' } }));
    expect(empty.problem.status).toBe(422);
    expect(fieldsOf(empty).join()).toContain('REASON_REQUIRED');
    const done = await lose(opp, { lossReasonCode: lr.id, withdrawQuotation: { reason: '기회 실패' } });
    expect(done.data).toMatchObject({ status: 'LOST' });
    expect(await getRev(c.q.id, 1)).toMatchObject({ status: 'WITHDRAWN', closeReason: '기회 실패' });
  });

  it('수락: 멱등 키 필수(없으면 400) · 같은 입력 재시도 = 같은 결과 · 다른 입력 = 409 ALREADY_ACCEPTED · 성공하면 영업기회 성공 + integration PENDING · 422 errors[]', async () => {
    const { opp, q } = await approved(rep, '수락', 'PROPOSAL');
    const sent = await prepareQuotationAction(rep.api, await getRev(q.id, 1), 'send', {}).send();
    const body = { contactId: contactB.id, channel: 'EMAIL' as const, customerAcceptedAt: sent.data.sentAt!, evidenceRef: `DOC-${tag}-001` };
    // 422 검증: 증빙 누락·기타 채널 사유 누락·타 담당자
    const bad = await failure(prepareAcceptQuotation(rep.api, sent.data, { ...body, evidenceRef: ' ', channel: 'OTHER' }).send());
    expect(bad.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
    expect(fieldsOf(bad).length).toBeGreaterThanOrEqual(2);
    // 멱등 키 없이 보내면 400
    const noKey = await failure(rep.api.post(`/quotations/${q.id}/revisions/1/actions/accept`, body, { ifMatch: sent.data.version } as never));
    expect([400, 428]).toContain(noKey.problem.status);
    const s1 = prepareAcceptQuotation(rep.api, sent.data, body);
    const first = await s1.send();
    expect(first.data).toMatchObject({ status: 'ACCEPTED', acceptanceChannel: 'EMAIL', acceptanceEvidenceRef: `DOC-${tag}-001` });
    expect(first.data.acceptedContact?.id).toBe(contactB.id);
    expect(first.data.acceptedRecordedBy?.id).toBeTruthy();
    // 같은 키·같은 입력 재시도 = 기존 결과
    // (클라이언트는 성공한 키의 재전송을 막으므로 같은 키·같은 본문을 원시 fetch로 다시 보낸다)
    const replay = await rep.fetch(`${base}/api/v1/quotations/${q.id}/revisions/1/actions/accept`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': s1.ifMatch!, 'Idempotency-Key': s1.key, 'X-CSRF-Token': rep.csrf()! },
      body: s1.body,
    });
    expect(replay.status).toBe(200);
    expect(((await replay.json()) as QuotationRevisionDetail).version).toBe(first.data.version);
    // 다른 입력 = 409 ALREADY_ACCEPTED
    const other = await failure(prepareAcceptQuotation(rep.api, first.data, { ...body, evidenceRef: `DOC-${tag}-002` }).send());
    expect(other.problem).toMatchObject({ status: 409, code: 'ALREADY_ACCEPTED' });
    const o = (await rep.api.get<OpportunityDetail>(`/opportunities/${opp.id}`)).data;
    expect(o.status).toBe('WON');
    expect(o.integration).toMatchObject({ status: 'PENDING' });
    const lineage = await getQuote(q.id);
    expect(lineage.integration).toMatchObject({ status: 'PENDING' });
    expect(lineage.status).toBe('ACCEPTED');
    // 수락 증빙 참조는 quotation.evidence.read(영업 담당자 = 본인 소유만 O, 영업 관리자 = 회사 C)가 있을 때만 값이다 — 운영 관리자는 견적 읽기 자체가 없다(403)
    expect((await getRev(q.id, 1, rep)).acceptanceEvidenceRef).toBe(`DOC-${tag}-001`);
    expect((await getRev(q.id, 1, mgr)).acceptanceEvidenceRef).toBe(`DOC-${tag}-001`);
    expect((await failure(admin.api.get(`/quotations/${q.id}/revisions/1`))).problem.status).toBe(403);
  });

  it('승인함: effectiveStatus=PENDING_APPROVAL & sort=submittedAt — 제출자·제출 시각이 있고 오름차순, 승인대기만', async () => {
    const a = await newQuote(rep, '승인함 가', 'PROPOSAL');
    await act(rep, a.q.latestRevision, 'submit');
    const b = await newQuote(rep, '승인함 나', 'PROPOSAL');
    await act(rep, b.q.latestRevision, 'submit');
    const page = (await mgr.api.get<PageQuotationItem>('/quotations', { query: { 'effectiveStatus': 'PENDING_APPROVAL', sort: 'submittedAt', pageSize: 100 } })).data;
    expect(page.items.every((x) => x.effectiveStatus === 'PENDING_APPROVAL' && x.status === 'PENDING_APPROVAL')).toBe(true);
    const ids = page.items.map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining([a.q.id, b.q.id]));
    expect(ids.indexOf(a.q.id)).toBeLessThan(ids.indexOf(b.q.id));
    const row = page.items.find((x) => x.id === a.q.id)!;
    expect(row.submittedBy?.id).toBeTruthy();
    expect(row.submittedAt).toBeTruthy();
    const times = page.items.map((x) => x.submittedAt!);
    expect([...times].sort()).toEqual(times);
    const bad = await failure(mgr.api.get('/quotations', { query: { effectiveStatus: 'NOPE' } }));
    expect(bad.problem).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
    const none = (await mgr.api.get<PageQuotationItem>('/quotations', { query: { 'effectiveStatus[in]': 'DRAFT,REJECTED', pageSize: 100 } })).data;
    expect(none.items.every((x) => ['DRAFT', 'REJECTED'].includes(x.effectiveStatus))).toBe(true);
    const ne = (await mgr.api.get<PageQuotationItem>('/quotations', { query: { 'effectiveStatus[ne]': 'PENDING_APPROVAL', pageSize: 100 } })).data;
    expect(ne.items.some((x) => x.effectiveStatus === 'PENDING_APPROVAL')).toBe(false);
  });
});

export type { ApiError };
