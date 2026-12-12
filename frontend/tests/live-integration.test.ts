/**
 * 실제 백엔드 — ERP 연동 요청 (V7-FE, 계약 16e8b50 · V7-BE C-11·C-12). ci.sh live 단계가 돌린다(api + **전달 Worker** + db).
 * 역할: 영업 담당자(sales-rep: 작성·제출·발송·수락 기록) · 영업 관리자(sales-manager: 승인) · 연동 운영자(integration-operator: 목록·상세·매핑 정정·재개) = `CRM_LIVE_DEV_PASSWORD`,
 *       운영 관리자 = `CRM_LIVE_ADMIN_*`(상품 만들기). 로그인은 `liveSignIn`의 세션 공유로 역할마다 한 번(이 파일이 늘리는 로그인 없음).
 *
 * 전달 Worker(compose `worker` 서비스, 모의 ERP `ACCEPT`)가 떠 있다고 본다. 수락으로 만든 요청은 Worker가 처리해 PENDING에서 바뀐다:
 * 매핑 없는 고객은 `ACTION_REQUIRED(UNMAPPED_CUSTOMER)`가 정상이고, 매핑 정정 → 재개 뒤에는 `SUCCEEDED`(모의 주문 참조)다.
 * 상태 변화 대기는 **훅에서 조건 폴링**(고정 sleep 없음, 상태를 읽어 조건이 될 때까지 — 시험 제한 시간은 그대로)이고 본문은 조회·단언만 한다.
 * 자동 재시도 백오프(60·300·900초)를 기다리는 대조는 넣지 않는다. Worker가 죽었거나 전달이 모두 실패하면 훅이 마지막 상태와 함께 실패한다.
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-integration.test.ts
 *
 * 반복 실행 가능: 실행마다 고유한 고객·기회·상품·ERP ID를 만들고, 건수·목록은 그 고유 태그(`q`)로 좁혀 읽는다(전역 건수에 기대지 않는다). 값은 가상이다.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { CursorPageIntegrationRequestItem, IntegrationRequestDetail, IntegrationRequestSummaryOut, OpportunityDetail, PipelineStageList, QuotationDetail } from '../src/api/generated';
import { prepareMappings, prepareRetry } from '../src/integration/api';
import { prepareOpportunityAction } from '../src/opportunity/api';
import { prepareAcceptQuotation } from '../src/quotation-accept/api';
import { prepareQuotationAction } from '../src/quotation-flow/api';
import { prepareCreateQuotation, preparePutLines, revisionRef } from '../src/quotation/api';
import { liveSignIn } from './helpers/liveClient';
import { failure, fieldsOf, makeAccount, makeContact, tagOf } from './helpers/liveRecords';

const base = process.env.CRM_LIVE_API;
const adminEmail = process.env.CRM_LIVE_ADMIN_EMAIL;
const adminPassword = process.env.CRM_LIVE_ADMIN_PASSWORD;
const devPassword = process.env.CRM_LIVE_DEV_PASSWORD;
const repEmail = process.env.CRM_LIVE_REP_EMAIL ?? 'sales-rep@example.invalid';
const managerEmail = process.env.CRM_LIVE_MANAGER_EMAIL ?? 'sales-manager@example.invalid';
const operatorEmail = process.env.CRM_LIVE_OPERATOR_EMAIL ?? 'integration-operator@example.invalid';

type Client = Awaited<ReturnType<typeof liveSignIn>>;
type Made = { quoteId: string; requestId: string; quoteNumber: string; revisionId: string; accountId: string };
const FAR = '2099-12-31';
const digits = () => String(Math.floor(10_000_000 + Math.random() * 89_999_999));
/** 모의 ERP가 유효로 보는 ID 형식(backend/README "ERP 연동"): 고객 ERP-C-<숫자 4~8자리>, 품목 ERP-I-<판매 단위>-<숫자 4~8자리>. 실행마다 다른 값 */
const erpCustomerId = () => `ERP-C-${digits()}`;
const erpItemId = (uom: string) => `ERP-I-${uom}-${digits()}`;

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — ERP 연동 요청 (V7-FE)', () => {
  const tag = tagOf();
  let rep: Client;
  let mgr: Client;
  let admin: Client;
  let op: Client;
  let productId: string;
  let stages: PipelineStageList['items'];

  /** 고객 → 기회 → 견적(품목 1행) → 제출 → 승인 → 발송 → 수락(= 연동 요청 생성). 영업 담당자가 작성·수락, 영업 관리자가 승인 */
  async function acceptedQuote(label: string): Promise<Made> {
    const acc = await makeAccount(rep, `${tag} ${label} 고객`);
    const contact = await makeContact(rep, acc.id, `${tag} ${label} 담당자`);
    const opp = (await rep.api.prepareCreate<OpportunityDetail>('/opportunities', { name: `${tag} ${label}`, accountId: acc.id, primaryContactId: contact.id }).send()).data;
    await prepareOpportunityAction(rep.api, opp, 'change-stage', { stageId: stages.find((s) => s.stageKey === 'PROPOSAL')!.id }).send();
    let q = (await prepareCreateQuotation(rep.api, { opportunityId: opp.id, validUntil: FAR }).send()).data;
    await preparePutLines(rep.api, revisionRef(q.id, q.latestRevision), { lines: [{ productId, quantity: '2', unitPrice: '1000', discountRate: '0' }] as never }).send();
    q = (await rep.api.get<QuotationDetail>(`/quotations/${q.id}`)).data;
    const rev = (c: Client) => c.api.get<{ quotationId: string; revisionNo: number; version: number } & Record<string, never>>(`/quotations/${q.id}/revisions/1`).then((r) => r.data as never);
    await prepareQuotationAction(rep.api, q.latestRevision, 'submit').send();
    await prepareQuotationAction(mgr.api, await rev(mgr), 'approve').send();
    const sent = await prepareQuotationAction(rep.api, await rev(rep), 'send', {}).send();
    const accepted = await prepareAcceptQuotation(rep.api, sent.data, { contactId: contact.id, channel: 'EMAIL', customerAcceptedAt: sent.data.sentAt!, evidenceRef: `DOC-${tag}-${label}` }).send();
    const detail = (await rep.api.get<QuotationDetail>(`/quotations/${q.id}`)).data;
    expect(detail.integration?.requestId).toBeTruthy(); // 수락과 같은 트랜잭션에서 연동 요청이 만들어진다(상태는 Worker가 이미 바꿨을 수 있다)
    return { quoteId: q.id, requestId: detail.integration!.requestId, quoteNumber: detail.quoteNumber, revisionId: accepted.data.id, accountId: acc.id };
  }
  const getDetail = async (id: string) => (await op.api.get<IntegrationRequestDetail>(`/integration/requests/${id}`)).data;

  /** 상태가 조건을 만족할 때까지 읽는다(간격 300ms, 상한 25초 — 훅 제한 30초 안). 끝내 안 되면 마지막 상태를 담아 실패 — Worker가 죽었거나 전달이 실패하는 경우 */
  async function until(id: string, ok: (d: IntegrationRequestDetail) => boolean, what: string): Promise<IntegrationRequestDetail> {
    const deadline = Date.now() + 25_000;
    let last: IntegrationRequestDetail | null = null;
    while (Date.now() < deadline) {
      last = await getDetail(id);
      if (ok(last)) return last;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error(`연동 요청이 ${what} 상태가 되지 않았다(전달 Worker 확인): status=${last?.status} actionCode=${last?.actionCode} 시도=${last?.attempts.length}`);
  }
  /** 매핑 없는 고객의 수락 → Worker가 PENDING에서 조치 필요(UNMAPPED_CUSTOMER)로 */
  const needsAction = (id: string) => until(id, (d) => d.status === 'ACTION_REQUIRED', '조치 필요');

  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
    op = await liveSignIn(base!, operatorEmail, devPassword!);
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    const uomId = (await admin.api.get<{ items: { id: string }[] }>('/lookups/units-of-measure')).data.items[0]!.id;
    productId = (await admin.api.prepareCreate<{ id: string }>('/products', { code: `${tag}-P`, name: `${tag} 품목`, type: 'GOODS', uomId, basePrice: '1000.0000', isSellable: true }).send()).data.id;
    stages = (await rep.api.get<PipelineStageList>('/pipeline-stages')).data.items;
  }, 30_000);

  // 준비(견적 작성·승인·발송·수락 + Worker 처리 대기)는 시험 본문이 아니라 훅에서 — 훅은 describe마다 견적 한두 건까지, 본문은 조회·단언만(docs/test-load-stability.md)
  describe('전달 Worker: 수락 뒤 상태 변화·조회·건수·단건·권한', () => {
    let made: Made[] = [];
    let first: IntegrationRequestDetail;
    beforeAll(async () => {
      made = [await acceptedQuote('R-A'), await acceptedQuote('R-B')];
      first = await needsAction(made[0]!.requestId);
      await needsAction(made[1]!.requestId);
    }, 30_000);

    it('Worker 전달: PENDING에서 ACTION_REQUIRED(UNMAPPED_CUSTOMER)로 바뀌고 시도 이력 1건(AUTO)이 남는다 — 배포 조립 결함 방지', () => {
      expect(first).toMatchObject({ status: 'ACTION_REQUIRED', actionCode: 'UNMAPPED_CUSTOMER', autoAttempts: 0, nextAttemptAt: null, externalOrderRef: null, isMock: false });
      expect(first.attempts).toHaveLength(1);
      expect(first.attempts[0]).toMatchObject({ attemptNo: 1, trigger: 'AUTO', result: 'ACTION_REQUIRED', actionCode: 'UNMAPPED_CUSTOMER' });
      expect(first.actionMessage).toBeTruthy();
      expect(first.actionGuidance).toBeTruthy();
      expect(first.actionDetail?.items.map((i) => i.target)).toContain('CUSTOMER');
    });

    it('목록: 견적 번호 + 개정·고객·합계, 개정 id 필터, 상태 필터', async () => {
      const a = made[0]!;
      const page = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { q: a.quoteNumber } })).data;
      expect(page.nextCursor).toBeNull();
      const item = page.items.find((i) => i.id === a.requestId)!;
      expect(item).toMatchObject({ status: 'ACTION_REQUIRED', requestType: 'SALES_ORDER', targetSystem: 'ERP', actionCode: 'UNMAPPED_CUSTOMER', externalOrderRef: null, isMock: false, currency: 'KRW', grandTotal: '2200' });
      expect(item.quotation).toMatchObject({ id: a.quoteId, quoteNumber: a.quoteNumber, revisionNo: 1 });
      expect(item.customer.name).toContain(`${tag} R-A 고객`);
      const byRev = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { sourceRevisionId: a.revisionId } })).data;
      expect(byRev.items.map((i) => i.id)).toEqual([a.requestId]);
      const byStatus = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { status: 'ACTION_REQUIRED', q: `${tag} R-` } })).data;
      expect(byStatus.items.map((i) => i.id)).toEqual(expect.arrayContaining(made.map((m) => m.requestId)));
    });

    it('summary: 상태 5종 고정 순서(0 포함)·같은 q로 건수, status를 보내면 400 INVALID_FILTER', async () => {
      const s = (await op.api.get<IntegrationRequestSummaryOut>('/integration/requests/summary', { query: { q: `${tag} R-` } })).data;
      expect(s.byStatus.map((x) => x.status)).toEqual(['PENDING', 'PROCESSING', 'SUCCEEDED', 'RETRYABLE_FAILURE', 'ACTION_REQUIRED']);
      expect(s.total).toBe(2);
      expect(s.byStatus.reduce((n, x) => n + x.count, 0)).toBe(s.total);
      expect(s.byStatus.find((x) => x.status === 'ACTION_REQUIRED')!.count).toBe(2);
      const e = await failure(op.api.get('/integration/requests/summary', { query: { status: 'PENDING' } }));
      expect(e.problem).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
    });

    it('cursor 목록: limit 1이면 nextCursor가 오고 다음 쪽이 이어진다(중복 없음)', async () => {
      const q = `${tag} R-`;
      const page1 = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { q, limit: 1 } })).data;
      expect(page1.items).toHaveLength(1);
      expect(page1.nextCursor).toBeTruthy();
      const page2 = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { q, limit: 1, cursor: page1.nextCursor! } })).data;
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0]!.id).not.toBe(page1.items[0]!.id);
      expect(page2.nextCursor).toBeNull();
    });

    it('단건: ETag = version, 줄별 매핑 null, 재시도·매핑 정정 모두 활성, 식별자 필드는 있으나 화면에 쓰지 않는다', async () => {
      const res = await op.api.get<IntegrationRequestDetail>(`/integration/requests/${made[0]!.requestId}`);
      const d = res.data;
      expect(res.etag).toBe(`"${d.version}"`);
      expect(d.maxAutoRetries).toBe(3);
      expect(d.lines).toHaveLength(1);
      expect(d.lines[0]!.mapping).toMatchObject({ lineNo: 1, erpItemId: null });
      expect(d.customerMapping.erpCustomerId).toBeNull();
      const acts = Object.fromEntries(d.availableActions.map((x) => [x.action, [x.enabled, x.reasonCode]]));
      expect(acts.retry).toEqual([true, null]);
      expect(acts['update-mappings']).toEqual([true, null]);
      for (const k of ['idempotencyKey', 'eventId', 'commercialHash']) expect(typeof (d as unknown as Record<string, unknown>)[k]).toBe('string');
    });

    it('권한: 영업 담당자는 연동 요청 목록·건수·상세 모두 403(requestId를 알아도), 연동 운영자는 견적 상세를 읽지 못한다', async () => {
      const a = made[0]!;
      for (const path of ['/integration/requests', '/integration/requests/summary', `/integration/requests/${a.requestId}`]) {
        const e = await failure(rep.api.get(path));
        expect(e.problem.status, path).toBe(403);
      }
      const e = await failure(op.api.get(`/quotations/${a.quoteId}`));
      expect(e.problem.status).toBe(403);
    });

    it('영업 담당자가 보는 요약: 견적 단건의 integration = {requestId, status, actionCode, externalOrderRef, isMock}', async () => {
      const a = made[0]!;
      const q = (await rep.api.get<QuotationDetail>(`/quotations/${a.quoteId}`)).data;
      expect(q.integration).toEqual({ requestId: a.requestId, status: 'ACTION_REQUIRED', actionCode: 'UNMAPPED_CUSTOMER', externalOrderRef: null, isMock: false });
    });
  });

  describe('매핑 정정(조치 필요 요청)·재개 입력 검증', () => {
    let made: Made[] = [];
    let savedId = '';
    beforeAll(async () => {
      made = [await acceptedQuote('M-A'), await acceptedQuote('M-B')];
      await needsAction(made[0]!.requestId); // Worker가 만지는 중에 정정하지 않게 — 조치 필요가 될 때까지
      await needsAction(made[1]!.requestId);
    }, 30_000);

    it('매핑 정정: If-Match 없으면 428, 낡은 버전은 412 VERSION_CONFLICT', async () => {
      const a = made[0]!;
      const before = await getDetail(a.requestId);
      const noMatch = await op.fetch(`${base}/api/v1/integration/requests/${a.requestId}/mappings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': op.csrf()! },
        body: JSON.stringify({ customer: { erpCustomerId: erpCustomerId() } }),
      });
      expect(noMatch.status).toBe(428);
      const stale = await failure(prepareMappings(op.api, { id: a.requestId, version: before.version + 7 }, { customer: { erpCustomerId: erpCustomerId() } }).send());
      expect(stale.problem).toMatchObject({ status: 412, code: 'VERSION_CONFLICT' });
    });

    it('매핑 정정: 고객 매핑 저장 — version +1, 금액·해시 불변', async () => {
      const before = await getDetail(made[0]!.requestId);
      savedId = erpCustomerId();
      const saved = await prepareMappings(op.api, before, { customer: { erpCustomerId: savedId } }).send();
      expect(saved.data.version).toBe(before.version + 1);
      expect(saved.data.customerMapping.erpCustomerId).toBe(savedId);
      expect(saved.data.commercialHash).toBe(before.commercialHash);
      expect(saved.data.grandTotal).toBe(before.grandTotal);
    });

    it('매핑 정정: 같은 ERP ID를 다른 고객에 쓰면 422 EXTERNAL_ID_ALREADY_LINKED(칸 customer.erpCustomerId, 서버 문구 있음)', async () => {
      const other = await getDetail(made[1]!.requestId);
      const dup = await failure(prepareMappings(op.api, other, { customer: { erpCustomerId: savedId } }).send());
      expect(dup.problem).toMatchObject({ status: 422, code: 'VALIDATION_ERROR' });
      expect(fieldsOf(dup)).toContain('customer.erpCustomerId:EXTERNAL_ID_ALREADY_LINKED');
      expect(dup.problem.body?.errors?.[0]?.message).toBeTruthy();
    });

    it('매핑 정정(품목 행): 없는 lineNo는 422, 정상 저장은 줄 매핑에 반영', async () => {
      const d = await getDetail(made[0]!.requestId);
      const bad = await failure(prepareMappings(op.api, d, { lines: [{ lineNo: 99, erpItemId: 'ERP-I-EA-0001', erpUom: 'EA' }] }).send());
      expect(bad.problem.status).toBe(422);
      expect(fieldsOf(bad).join()).toContain('lines[0]');
      const uom = d.lines[0]!.uomCode;
      const item = erpItemId(uom);
      const ok = await prepareMappings(op.api, d, { lines: [{ lineNo: 1, erpItemId: item, erpUom: uom }] }).send();
      expect(ok.data.lines[0]!.mapping).toMatchObject({ lineNo: 1, erpItemId: item, erpUom: uom });
      expect(ok.data.version).toBe(d.version + 1);
    });

    it('재개: 멱등 키 없으면 400, If-Match 없으면 428, 사유가 비면 422 REASON_REQUIRED', async () => {
      const a = made[1]!;
      const d = await getDetail(a.requestId);
      const url = `${base}/api/v1/integration/requests/${a.requestId}/actions/retry`;
      const noKey = await op.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'If-Match': `"${d.version}"`, 'X-CSRF-Token': op.csrf()! }, body: JSON.stringify({ reason: 'x' }) });
      expect(noKey.status).toBe(400);
      const noMatch = await op.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'live-nomatch-key', 'X-CSRF-Token': op.csrf()! }, body: JSON.stringify({ reason: 'x' }) });
      expect(noMatch.status).toBe(428);
      const empty = await failure(prepareRetry(op.api, d, { reason: ' ' }).send());
      expect(empty.problem.status).toBe(422);
      expect(fieldsOf(empty).join()).toContain('reason');
    });
  });

  describe('매핑 정정 → 재개 → 전달 Worker가 성공(모의 주문)', () => {
    let made: Made;
    let done: IntegrationRequestDetail;
    let afterRetry: IntegrationRequestDetail;
    beforeAll(async () => {
      made = await acceptedQuote('S-A');
      const action = await needsAction(made.requestId);
      const uom = action.lines[0]!.uomCode;
      const mapped = await prepareMappings(op.api, action, { customer: { erpCustomerId: erpCustomerId() }, lines: [{ lineNo: 1, erpItemId: erpItemId(uom), erpUom: uom }] }).send();
      afterRetry = (await prepareRetry(op.api, mapped.data, { reason: '매핑 정정 후 재개(live 대조)' }).send()).data;
      done = await until(made.requestId, (d) => d.status === 'SUCCEEDED', '성공');
    }, 30_000);

    it('재개 응답: 같은 요청이 PENDING으로 돌아가고 자동 시도 횟수는 0, 키·상업 스냅샷·금액은 그대로', () => {
      expect(afterRetry).toMatchObject({ id: made.requestId, status: 'PENDING', autoAttempts: 0 });
      expect(afterRetry.version).toBeGreaterThan(1);
    });

    it('성공: 모의 주문 참조(SO-MOCK-…)·isMock, 시도 이력은 AUTO 조치 필요 → MANUAL_RESUME 접수', () => {
      expect(done).toMatchObject({ status: 'SUCCEEDED', isMock: true, actionCode: null, nextAttemptAt: null });
      expect(done.externalOrderRef).toMatch(/^SO-MOCK-/);
      expect(done.attempts.map((a) => `${a.trigger}:${a.result}`)).toEqual(['AUTO:ACTION_REQUIRED', 'MANUAL_RESUME:ACCEPTED']);
      expect(done.commercialHash).toBe(afterRetry.commercialHash);
    });

    it('성공 요청: 재시도 비활성(INTEGRATION_NOT_RETRYABLE), 재개·매핑 정정은 409', async () => {
      const acts = Object.fromEntries(done.availableActions.map((x) => [x.action, [x.enabled, x.reasonCode]]));
      expect(acts.retry).toEqual([false, 'INTEGRATION_NOT_RETRYABLE']);
      expect(acts['update-mappings']).toEqual([false, 'INTEGRATION_NOT_RETRYABLE']);
      const r = await failure(prepareRetry(op.api, done, { reason: '성공 뒤 재개' }).send());
      expect(r.problem).toMatchObject({ status: 409, code: 'INTEGRATION_NOT_RETRYABLE' });
      const m = await failure(prepareMappings(op.api, done, { customer: { erpCustomerId: erpCustomerId() } }).send());
      expect(m.problem).toMatchObject({ status: 409, code: 'INTEGRATION_NOT_RETRYABLE' });
    });

    it('영업 담당자 요약과 목록 건수: 견적 단건 integration = SUCCEEDED + 모의 주문 참조, summary의 성공 1건', async () => {
      const q = (await rep.api.get<QuotationDetail>(`/quotations/${made.quoteId}`)).data;
      expect(q.integration).toEqual({ requestId: made.requestId, status: 'SUCCEEDED', actionCode: null, externalOrderRef: done.externalOrderRef, isMock: true });
      const s = (await op.api.get<IntegrationRequestSummaryOut>('/integration/requests/summary', { query: { q: `${tag} S-A` } })).data;
      expect(s.byStatus.find((x) => x.status === 'SUCCEEDED')!.count).toBe(1);
    });
  });
});
