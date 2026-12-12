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

  // 시나리오마다 준비(기회·견적 만들기·전이)는 그 describe의 beforeAll에서 하고, 시험 본문은 조회·단언과 시험 대상 행위만 한다 — 한 훅은 무부하 15초 이내(docs/test-load-stability.md)
  const send = async (c: Client, q: QuotationDetail) => (await prepareQuotationAction(c.api, await getRev(q.id, 1, c), 'send', {}).send()).data;

  it('준비: 단계 목록(allowsQuoteSend)', async () => {
    expect(stages.filter((s) => s.allowsQuoteSend).map((s) => s.stageKey).sort()).toEqual(['NEGOTIATION', 'PROPOSAL']);
    expect(stages.find((s) => s.stageKey === 'QUALIFICATION')!.allowsQuoteSend).toBe(false);
  });

  describe('제출·승인', () => {
    let empty: QuotationDetail;
    let flow: QuotationDetail;
    let pending: QuotationDetail;
    let selfQ: QuotationDetail;
    beforeAll(async () => {
      empty = (await newQuote(rep, '빈 견적', 'PROPOSAL', false)).q;
      flow = (await newQuote(rep, '승인 흐름', 'PROPOSAL')).q;
      pending = (await newQuote(rep, '승인 대기', 'PROPOSAL')).q;
      await act(rep, pending.latestRevision, 'submit');
      selfQ = (await newQuote(mgr, '자기 승인')).q;
      await act(mgr, selfQ.latestRevision, 'submit');
    }, 30_000);

    it('제출: 품목 0건이면 availableActions 사유 QUOTATION_INCOMPLETE(VALIDATION_ERROR가 아니다), 실제 제출 요청은 422 errors[](lines REQUIRED)', async () => {
      const rev = await getRev(empty.id, 1);
      expect(reasons(rev).submit).toEqual([false, 'QUOTATION_INCOMPLETE']);
      const e = await failure(act(rep, rev, 'submit'));
      expect(e.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
      expect(fieldsOf(e)).toContain('lines:REQUIRED');
      expect((await getRev(empty.id, 1)).status).toBe('DRAFT'); // 바뀌지 않았다
    });

    it('제출: If-Match = 개정 version — 어긋나면 412 VERSION_CONFLICT, 없으면 428(또는 400)', async () => {
      const rev = await getRev(flow.id, 1);
      const stale = await failure(prepareQuotationAction(rep.api, { ...rev, version: rev.version + 5 }, 'submit').send());
      expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT' });
      const noMatch = await failure(rep.api.post(`/quotations/${flow.id}/revisions/1/actions/submit`, undefined, { idempotencyKey: 'x-nomatch' } as never));
      expect([428, 400]).toContain(noMatch.problem.status);
    });

    it('제출: 응답으로 개정 version +1·계보 version +1, 상태 이력, 승인대기 availableActions(제출자 본인은 승인·반려 항목 없음)', async () => {
      const rev = await getRev(flow.id, 1);
      const lineageBefore = (await getQuote(flow.id)).version;
      const sub = await act(rep, rev, 'submit');
      expect(sub.etag).toBe(`"${rev.version + 1}"`);
      expect(sub.data).toMatchObject({ status: 'PENDING_APPROVAL', effectiveStatus: 'PENDING_APPROVAL', version: rev.version + 1 });
      expect(sub.data.submittedBy?.id).toBeTruthy();
      expect(sub.data.submittedAt).toBeTruthy();
      expect((await getQuote(flow.id)).version).toBe(lineageBefore + 1); // 계보 version도 +1
      expect(sub.data.statusHistory.map((h) => h.toStatus)).toEqual(['DRAFT', 'PENDING_APPROVAL']);
      expect(Object.keys(reasons(sub.data))).not.toContain('approve');
    });

    it('승인: 영업 관리자에게는 승인·반려가 가능하고, 승인하면 APPROVED·개정 version +1', async () => {
      const asMgr = await getRev(pending.id, 1, mgr);
      expect(reasons(asMgr).approve).toEqual([true, null]);
      expect(reasons(asMgr).reject).toEqual([true, null]);
      const ok = await act(mgr, asMgr, 'approve');
      expect(ok.data).toMatchObject({ status: 'APPROVED', version: asMgr.version + 1 });
    });

    it('제출자 본인 승인·반려: 영업 관리자가 만든 견적을 직접 제출하면 SELF_DECISION_FORBIDDEN(availableActions 사유와 실제 요청)', async () => {
      const rev = await getRev(selfQ.id, 1, mgr);
      expect(reasons(rev).approve).toEqual([false, 'SELF_DECISION_FORBIDDEN']);
      expect(reasons(rev).reject).toEqual([false, 'SELF_DECISION_FORBIDDEN']);
      const e = await failure(act(mgr, rev, 'approve'));
      expect(e.problem).toMatchObject({ status: 409, code: 'SELF_DECISION_FORBIDDEN' });
      const r = await failure(actReason(mgr, rev, 'reject', '내가 낸 것'));
      expect(r.problem).toMatchObject({ status: 409, code: 'SELF_DECISION_FORBIDDEN' });
    });
  });

  describe('반려·개정', () => {
    let toReject: QuotationDetail;
    let rejected: QuotationDetail;
    beforeAll(async () => {
      toReject = (await newQuote(rep, '반려 흐름', 'PROPOSAL')).q;
      await act(rep, toReject.latestRevision, 'submit');
      rejected = (await newQuote(rep, '반려 뒤 개정', 'PROPOSAL')).q;
      await act(rep, rejected.latestRevision, 'submit');
      await actReason(mgr, await getRev(rejected.id, 1, mgr), 'reject', '단가 근거 부족');
    }, 30_000);

    it('반려: 사유 누락 422 REASON_REQUIRED(칸 reason) → 사유와 함께 반려됨(상태 이력 포함)', async () => {
      const rev = await getRev(toReject.id, 1, mgr);
      const empty = await failure(actReason(mgr, rev, 'reject', '  '));
      expect(empty.problem.status).toBe(422);
      expect(fieldsOf(empty)).toEqual(['reason:REASON_REQUIRED']);
      const done = await actReason(mgr, rev, 'reject', '단가 근거 부족');
      expect(done.data).toMatchObject({ status: 'REJECTED', decisionReason: '단가 근거 부족' });
      expect(done.data.statusHistory.at(-1)).toMatchObject({ toStatus: 'REJECTED', reason: '단가 근거 부족' });
    });

    it('개정 작성: 사유 필수 → 새 초안(2번 개정), 이전 개정은 모든 행위가 NOT_LATEST_REVISION', async () => {
      const lineage = await getQuote(rejected.id);
      expect(reasons(await getRev(rejected.id, 1))).toMatchObject({ revise: [true, null] });
      const noReason = await failure(prepareRevise(rep.api, lineageRef(lineage), { fromRevisionNo: 1, reason: ' ' }).send());
      expect(noReason.problem.status).toBe(422);
      expect(fieldsOf(noReason)).toEqual(['reason:REASON_REQUIRED']);
      const revised = await prepareRevise(rep.api, lineageRef(lineage), { fromRevisionNo: 1, reason: '단가 재협의' }).send();
      expect(revised.data).toMatchObject({ latestRevisionNo: 2, status: 'DRAFT' });
      const old = await getRev(rejected.id, 1);
      expect(old.isLatest).toBe(false);
      expect(reasons(old).revise).toEqual([false, 'NOT_LATEST_REVISION']);
      const e = await failure(prepareRevise(rep.api, lineageRef(revised.data), { fromRevisionNo: 1, reason: '다시' }).send());
      expect(e.problem).toMatchObject({ status: 409, code: 'NOT_LATEST_REVISION' });
    });
  });

  describe('발송', () => {
    let qualification: { opp: OpportunityDetail; q: QuotationDetail };
    let ready: QuotationDetail;
    let sentQ: QuotationDetail;
    let sentRev: QuotationRevisionDetail;
    beforeAll(async () => {
      qualification = await approved(rep, '발송 단계', undefined); // 새 기회는 자격 확인 단계
      ready = (await approved(rep, '발송 가능', 'PROPOSAL')).q;
      sentQ = (await approved(rep, '즉시 개정', 'PROPOSAL')).q;
      sentRev = await send(rep, sentQ);
    }, 30_000);

    it('발송: 영업기회가 자격 확인 단계면 STAGE_NOT_ALLOWED(availableActions 사유와 실제 요청)', async () => {
      const rev = await getRev(qualification.q.id, 1);
      expect(reasons(rev).send).toEqual([false, 'STAGE_NOT_ALLOWED']);
      const blocked = await failure(prepareQuotationAction(rep.api, rev, 'send', {}).send());
      expect(blocked.problem).toMatchObject({ status: 409, code: 'STAGE_NOT_ALLOWED' });
    });

    it('발송: 영업기회가 제안 단계면 가능, sentAt 범위·channel 30자 검증 뒤 발송됨', async () => {
      const rev = await getRev(ready.id, 1);
      expect(reasons(rev).send).toEqual([true, null]);
      const future = await failure(prepareQuotationAction(rep.api, rev, 'send', { sentAt: '2099-01-01T00:00:00Z' }).send());
      expect(future.problem.status).toBe(422);
      expect(fieldsOf(future)[0]).toMatch(/^sentAt:/);
      const longChannel = await failure(prepareQuotationAction(rep.api, rev, 'send', { channel: 'x'.repeat(31) }).send());
      expect(longChannel.problem.status).toBe(422);
      expect(fieldsOf(longChannel)[0]).toMatch(/^channel:/);
      const sent = await prepareQuotationAction(rep.api, rev, 'send', { channel: '이메일' }).send();
      expect(sent.data).toMatchObject({ status: 'SENT', sentChannel: '이메일' });
      expect(sent.data.sentAt).toBeTruthy();
      expect(sent.data.sentRecordedBy?.id).toBeTruthy();
    });

    it('발송됨에서 개정 작성: 철회 + 새 초안을 한 번에(reason = 철회 사유), 거절 기록·철회는 사유 필수', async () => {
      expect(Object.keys(reasons(sentRev))).toEqual(expect.arrayContaining(['accept', 'decline', 'withdraw', 'revise']));
      const noReason = await failure(actReason(rep, sentRev, 'decline', ''));
      expect(fieldsOf(noReason)).toEqual(['reason:REASON_REQUIRED']);
      const lineage = await getQuote(sentQ.id);
      const revised = await prepareRevise(rep.api, lineageRef(lineage), { fromRevisionNo: 1, reason: '조건 변경 요청' }).send();
      expect(revised.data.latestRevisionNo).toBe(2);
      const first = await getRev(sentQ.id, 1);
      expect(first).toMatchObject({ status: 'WITHDRAWN', closeReason: '조건 변경 요청' });
      expect(first.statusHistory.at(-1)).toMatchObject({ fromStatus: 'SENT', toStatus: 'WITHDRAWN', reason: '조건 변경 요청' });
      expect((await getRev(sentQ.id, 2)).status).toBe('DRAFT');
    });
  });

  describe('철회·거절', () => {
    let pendingQ: QuotationDetail;
    let sentRev: QuotationRevisionDetail;
    let loseOpp: { opp: OpportunityDetail; q: QuotationDetail };
    let lossReasonId: string;
    beforeAll(async () => {
      pendingQ = (await newQuote(rep, '철회', 'PROPOSAL')).q;
      await act(rep, pendingQ.latestRevision, 'submit');
      const b = await approved(rep, '실패 처리', 'PROPOSAL');
      sentRev = await send(rep, b.q);
      loseOpp = await approved(rep, '실패 처리 철회', 'PROPOSAL');
      lossReasonId = (await rep.api.get<{ items: { id: string; label: string }[] }>('/lookups/code-sets/LOSS_REASON/values')).data.items[0]!.id;
    }, 30_000);

    it('승인대기 철회(제출자): 철회 가능 → 사유와 함께 WITHDRAWN', async () => {
      const sub = await getRev(pendingQ.id, 1);
      expect(reasons(sub).withdraw).toEqual([true, null]);
      const w = await actReason(rep, sub, 'withdraw', '고객 요청');
      expect(w.data).toMatchObject({ status: 'WITHDRAWN', closeReason: '고객 요청' });
    });

    it('거절 기록: 발송됨에서 사유와 함께 DECLINED', async () => {
      const dec = await actReason(rep, sentRev, 'decline', '예산 문제');
      expect(dec.data).toMatchObject({ status: 'DECLINED', closeReason: '예산 문제' });
    });

    it('영업기회 lose + withdrawQuotation(견적 철회 + 실패 처리 한 트랜잭션), 사유 없이 lose는 409 OPEN_QUOTATION_EXISTS', async () => {
      const lose = (o: OpportunityDetail, body: object) => prepareOpportunityAction(rep.api, o, 'lose', body as never).send();
      const opp = (await rep.api.get<OpportunityDetail>(`/opportunities/${loseOpp.opp.id}`)).data;
      const blocked = await failure(lose(opp, { lossReasonCode: lossReasonId }));
      expect(blocked.problem).toMatchObject({ status: 409, code: 'OPEN_QUOTATION_EXISTS' });
      const empty = await failure(lose(opp, { lossReasonCode: lossReasonId, withdrawQuotation: { reason: ' ' } }));
      expect(empty.problem.status).toBe(422);
      expect(fieldsOf(empty).join()).toContain('REASON_REQUIRED');
      const done = await lose(opp, { lossReasonCode: lossReasonId, withdrawQuotation: { reason: '기회 실패' } });
      expect(done.data).toMatchObject({ status: 'LOST' });
      expect(await getRev(loseOpp.q.id, 1)).toMatchObject({ status: 'WITHDRAWN', closeReason: '기회 실패' });
    });
  });

  describe('수락', () => {
    let sentRev: QuotationRevisionDetail;
    let sentQuoteId: string;
    let acceptedOppId: string;
    let acceptedQuoteId: string;
    let body: { contactId: string; channel: 'EMAIL'; customerAcceptedAt: string; evidenceRef: string };
    beforeAll(async () => {
      const a = await approved(rep, '수락', 'PROPOSAL');
      sentQuoteId = a.q.id;
      sentRev = await send(rep, a.q);
      body = { contactId: contactB.id, channel: 'EMAIL', customerAcceptedAt: sentRev.sentAt!, evidenceRef: `DOC-${tag}-001` };
      // 수락 결과(영업기회·계보·증빙 참조 조회) 시험용 — 수락 응답 자체는 위 시험이 다룬다
      const b = await approved(rep, '수락 결과', 'PROPOSAL');
      acceptedOppId = b.opp.id;
      acceptedQuoteId = b.q.id;
      const bSent = await send(rep, b.q);
      await prepareAcceptQuotation(rep.api, bSent, { ...body, customerAcceptedAt: bSent.sentAt! }).send();
    }, 30_000);

    it('수락: 422 검증(증빙 누락·기타 채널 사유 누락) · 멱등 키 없이 보내면 400', async () => {
      const bad = await failure(prepareAcceptQuotation(rep.api, sentRev, { ...body, evidenceRef: ' ', channel: 'OTHER' }).send());
      expect(bad.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
      expect(fieldsOf(bad).length).toBeGreaterThanOrEqual(2);
      const noKey = await failure(rep.api.post(`/quotations/${sentQuoteId}/revisions/1/actions/accept`, body, { ifMatch: sentRev.version } as never));
      expect([400, 428]).toContain(noKey.problem.status);
    });

    it('수락: 성공 · 같은 키·같은 입력 재시도 = 같은 결과 · 다른 입력 = 409 ALREADY_ACCEPTED', async () => {
      const s1 = prepareAcceptQuotation(rep.api, sentRev, body);
      const first = await s1.send();
      expect(first.data).toMatchObject({ status: 'ACCEPTED', acceptanceChannel: 'EMAIL', acceptanceEvidenceRef: `DOC-${tag}-001` });
      expect(first.data.acceptedContact?.id).toBe(contactB.id);
      expect(first.data.acceptedRecordedBy?.id).toBeTruthy();
      // 클라이언트는 성공한 키의 재전송을 막으므로 같은 키·같은 본문을 원시 fetch로 다시 보낸다
      const replay = await rep.fetch(`${base}/api/v1/quotations/${sentQuoteId}/revisions/1/actions/accept`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': s1.ifMatch!, 'Idempotency-Key': s1.key, 'X-CSRF-Token': rep.csrf()! },
        body: s1.body,
      });
      expect(replay.status).toBe(200);
      expect(((await replay.json()) as QuotationRevisionDetail).version).toBe(first.data.version);
      const other = await failure(prepareAcceptQuotation(rep.api, first.data, { ...body, evidenceRef: `DOC-${tag}-002` }).send());
      expect(other.problem).toMatchObject({ status: 409, code: 'ALREADY_ACCEPTED' });
    });

    it('수락 결과: 영업기회 성공(WON) + integration 요약(requestId, 전달 Worker가 이미 처리했을 수 있어 상태는 진행 중인 값), 계보 ACCEPTED', async () => {
      const o = (await rep.api.get<OpportunityDetail>(`/opportunities/${acceptedOppId}`)).data;
      expect(o.status).toBe('WON');
      // ci.sh live 단계에는 전달 Worker가 떠 있어 수락 직후 PENDING이 이미 PROCESSING·ACTION_REQUIRED로 바뀌었을 수 있다 — 요약이 있고 같은 요청을 가리키는 것만 대조한다
      expect(['PENDING', 'PROCESSING', 'ACTION_REQUIRED']).toContain(o.integration?.status);
      const lineage = await getQuote(acceptedQuoteId);
      expect(lineage.integration?.requestId).toBeTruthy();
      expect(lineage.integration?.requestId).toBe(o.integration?.requestId);
      expect(lineage.status).toBe('ACCEPTED');
    });

    it('수락 증빙 참조: quotation.evidence.read(영업 담당자 = 본인 소유만 O, 영업 관리자 = 회사 C)가 있을 때만 값 — 운영 관리자는 견적 읽기 자체가 없다(403)', async () => {
      expect((await getRev(acceptedQuoteId, 1, rep)).acceptanceEvidenceRef).toBe(`DOC-${tag}-001`);
      expect((await getRev(acceptedQuoteId, 1, mgr)).acceptanceEvidenceRef).toBe(`DOC-${tag}-001`);
      expect((await failure(admin.api.get(`/quotations/${acceptedQuoteId}/revisions/1`))).problem.status).toBe(403);
    });
  });

  describe('승인함', () => {
    let a: QuotationDetail;
    let b: QuotationDetail;
    beforeAll(async () => {
      a = (await newQuote(rep, '승인함 가', 'PROPOSAL')).q;
      await act(rep, a.latestRevision, 'submit');
      b = (await newQuote(rep, '승인함 나', 'PROPOSAL')).q;
      await act(rep, b.latestRevision, 'submit');
    }, 30_000);

    it('effectiveStatus=PENDING_APPROVAL & sort=submittedAt — 제출자·제출 시각이 있고 오름차순, 승인대기만', async () => {
      const page = (await mgr.api.get<PageQuotationItem>('/quotations', { query: { 'effectiveStatus': 'PENDING_APPROVAL', sort: 'submittedAt', pageSize: 100 } })).data;
      expect(page.items.every((x) => x.effectiveStatus === 'PENDING_APPROVAL' && x.status === 'PENDING_APPROVAL')).toBe(true);
      const ids = page.items.map((x) => x.id);
      expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
      expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
      const row = page.items.find((x) => x.id === a.id)!;
      expect(row.submittedBy?.id).toBeTruthy();
      expect(row.submittedAt).toBeTruthy();
      const times = page.items.map((x) => x.submittedAt!);
      expect([...times].sort()).toEqual(times);
    });

    it('필터 오류 400 INVALID_FILTER · [in]·[ne] 연산자', async () => {
      const bad = await failure(mgr.api.get('/quotations', { query: { effectiveStatus: 'NOPE' } }));
      expect(bad.problem).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
      const none = (await mgr.api.get<PageQuotationItem>('/quotations', { query: { 'effectiveStatus[in]': 'DRAFT,REJECTED', pageSize: 100 } })).data;
      expect(none.items.every((x) => ['DRAFT', 'REJECTED'].includes(x.effectiveStatus))).toBe(true);
      const ne = (await mgr.api.get<PageQuotationItem>('/quotations', { query: { 'effectiveStatus[ne]': 'PENDING_APPROVAL', pageSize: 100 } })).data;
      expect(ne.items.some((x) => x.effectiveStatus === 'PENDING_APPROVAL')).toBe(false);
    });
  });
});

export type { ApiError };
