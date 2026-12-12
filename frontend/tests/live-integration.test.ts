/**
 * 실제 백엔드 — ERP 연동 요청 (V7-FE, 계약 16e8b50·구현 7734c23 = V7-BE C-11·C-12). ci.sh live 단계가 돌린다.
 * 역할: 영업 담당자(sales-rep: 작성·제출·발송·수락 기록) · 영업 관리자(sales-manager: 승인) = `CRM_LIVE_DEV_PASSWORD`,
 *       연동 운영자(integration-operator: 목록·상세·매핑 정정·재개) = `CRM_LIVE_DEV_PASSWORD`, 운영 관리자 = `CRM_LIVE_ADMIN_*`(상품 만들기).
 * 로그인은 `liveSignIn`의 세션 공유로 역할마다 한 번.
 *
 * **전달 Worker 없이 돈다**(ci.sh live 단계는 api만 띄운다) — 수락으로 만든 요청은 PENDING에 머문다. 그래서 이 파일은 비동기 전달 결과(성공·조치 필요·재시도 대기)에
 * 기대지 않는다: 요청 생성·목록·건수·상세·권한·매핑 정정(PENDING에서 허용)·재개 거부(PENDING은 재개 불가)를 대조하고, 전달 뒤의 화면은 브라우저 흐름에서 확인한다.
 *
 *   CRM_LIVE_API=… CRM_LIVE_ADMIN_EMAIL=… CRM_LIVE_ADMIN_PASSWORD=… CRM_LIVE_DEV_PASSWORD=… npx vitest run tests/live-integration.test.ts
 *
 * 반복 실행 가능: 실행마다 고유한 고객·기회·상품·ERP ID를 만든다. 값은 가상이다.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { IntegrationRequestDetail, IntegrationRequestSummaryOut, CursorPageIntegrationRequestItem, OpportunityDetail, PipelineStageList, QuotationDetail } from '../src/api/generated';
import { prepareAcceptQuotation } from '../src/quotation-accept/api';
import { prepareQuotationAction } from '../src/quotation-flow/api';
import { prepareOpportunityAction } from '../src/opportunity/api';
import { prepareRetry, prepareMappings } from '../src/integration/api';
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
const FAR = '2099-12-31';
/** 모의 ERP가 유효로 보는 ID 형식(backend/README "ERP 연동"): 고객 ERP-C-<숫자 4~8자리>. 실행마다 다른 값 */
const erpCustomerId = () => `ERP-C-${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;

describe.skipIf(!base || !adminEmail || !adminPassword || !devPassword)('실제 백엔드 — ERP 연동 요청 (V7-FE)', () => {
  const tag = tagOf();
  let rep: Client;
  let mgr: Client;
  let admin: Client;
  let op: Client;
  let productId: string;
  let stages: PipelineStageList['items'];
  let made: { quoteId: string; requestId: string; quoteNumber: string; revisionId: string; accountId: string }[] = [];

  /** 고객 → 기회 → 견적(품목 1행) → 제출 → 승인 → 발송 → 수락(= 연동 요청 생성). 영업 담당자가 작성·수락, 영업 관리자가 승인 */
  async function acceptedQuote(label: string) {
    const acc = await makeAccount(rep, `${tag} ${label} 고객`);
    const contact = await makeContact(rep, acc.id, `${tag} ${label} 담당자`);
    const opp = (await rep.api.prepareCreate<OpportunityDetail>('/opportunities', { name: `${tag} ${label}`, accountId: acc.id, primaryContactId: contact.id }).send()).data;
    const proposal = stages.find((s) => s.stageKey === 'PROPOSAL')!;
    await prepareOpportunityAction(rep.api, opp, 'change-stage', { stageId: proposal.id }).send();
    let q = (await prepareCreateQuotation(rep.api, { opportunityId: opp.id, validUntil: FAR }).send()).data;
    await preparePutLines(rep.api, revisionRef(q.id, q.latestRevision), { lines: [{ productId, quantity: '2', unitPrice: '1000', discountRate: '0' }] as never }).send();
    q = (await rep.api.get<QuotationDetail>(`/quotations/${q.id}`)).data;
    const rev = (id: string, c: Client) =>
      c.api.get<{ quotationId: string; revisionNo: number; version: number } & Record<string, never>>(`/quotations/${id}/revisions/1`).then((r) => r.data as never);
    await prepareQuotationAction(rep.api, q.latestRevision, 'submit').send();
    await prepareQuotationAction(mgr.api, await rev(q.id, mgr), 'approve').send();
    const sent = await prepareQuotationAction(rep.api, await rev(q.id, rep), 'send', {}).send();
    const accepted = await prepareAcceptQuotation(rep.api, sent.data, { contactId: contact.id, channel: 'EMAIL', customerAcceptedAt: sent.data.sentAt!, evidenceRef: `DOC-${tag}-${label}` }).send();
    const detail = (await rep.api.get<QuotationDetail>(`/quotations/${q.id}`)).data;
    expect(detail.integration).toMatchObject({ status: 'PENDING' });
    const out = { quoteId: q.id, requestId: detail.integration!.requestId, quoteNumber: detail.quoteNumber, revisionId: accepted.data.id, accountId: acc.id };
    return out;
  }
  const getDetail = async (id: string) => (await op.api.get<IntegrationRequestDetail>(`/integration/requests/${id}`)).data;

  beforeAll(async () => {
    rep = await liveSignIn(base!, repEmail, devPassword!);
    mgr = await liveSignIn(base!, managerEmail, devPassword!);
    op = await liveSignIn(base!, operatorEmail, devPassword!);
    admin = await liveSignIn(base!, adminEmail!, adminPassword!);
    const uomId = (await admin.api.get<{ items: { id: string }[] }>('/lookups/units-of-measure')).data.items[0]!.id;
    productId = (await admin.api.prepareCreate<{ id: string }>('/products', { code: `${tag}-P`, name: `${tag} 품목`, type: 'GOODS', uomId, basePrice: '1000.0000', isSellable: true }).send()).data.id;
    stages = (await rep.api.get<PipelineStageList>('/pipeline-stages')).data.items;
  }, 30_000);

  // 준비(견적 작성·승인·발송·수락까지의 긴 호출)는 시험 본문이 아니라 훅에서 — 한 훅은 견적 두 건(15초 안)까지, 본문은 가볍게(docs/test-load-stability.md)
  describe('조회·건수·단건·권한', () => {
    beforeAll(async () => {
      made = [await acceptedQuote('R-A'), await acceptedQuote('R-B')];
    }, 30_000);

    it('수락 → 견적 단건의 integration 요약에 requestId·PENDING, 연동 운영자 목록에 그 요청(견적 번호+개정·고객·합계·모의 주문 아님)', async () => {
      const a = made[0]!;
      const page = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { q: a.quoteNumber } })).data;
      expect(page.nextCursor).toBeNull();
      const item = page.items.find((i) => i.id === a.requestId)!;
      expect(item).toMatchObject({
        status: 'PENDING',
        requestType: 'SALES_ORDER',
        targetSystem: 'ERP',
        actionCode: null,
        autoAttempts: 0,
        externalOrderRef: null,
        isMock: false,
        currency: 'KRW',
        grandTotal: '2200',
      });
      expect(item.quotation).toMatchObject({ id: a.quoteId, quoteNumber: a.quoteNumber, revisionNo: 1 });
      expect(item.customer.name).toContain(`${tag} R-A 고객`);
      expect(item.version).toBeGreaterThanOrEqual(1);
      // 필터: 개정 id · 상태
      const byRev = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { sourceRevisionId: a.revisionId } })).data;
      expect(byRev.items.map((i) => i.id)).toEqual([a.requestId]);
      const pending = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { status: 'PENDING', q: `${tag} R-` } })).data;
      expect(pending.items.map((i) => i.id)).toEqual(expect.arrayContaining(made.map((m) => m.requestId)));
    });

    it('summary: 상태 5종 고정 순서(0 포함)·같은 q로 건수, status를 보내면 400 INVALID_FILTER', async () => {
      const s = (await op.api.get<IntegrationRequestSummaryOut>('/integration/requests/summary', { query: { q: `${tag} R-` } })).data;
      expect(s.byStatus.map((x) => x.status)).toEqual(['PENDING', 'PROCESSING', 'SUCCEEDED', 'RETRYABLE_FAILURE', 'ACTION_REQUIRED']);
      expect(s.total).toBe(2);
      expect(s.byStatus.reduce((n, x) => n + x.count, 0)).toBe(s.total);
      expect(s.byStatus.find((x) => x.status === 'PENDING')!.count).toBe(2);
      const e = await failure(op.api.get('/integration/requests/summary', { query: { status: 'PENDING' } }));
      expect(e.problem).toMatchObject({ status: 400, code: 'INVALID_FILTER' });
    });

    it('cursor 목록: limit 1이면 nextCursor가 오고 다음 쪽이 이어진다(중복 없음)', async () => {
      const first = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { q: `${tag} R-`, limit: 1 } })).data;
      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).toBeTruthy();
      const second = (await op.api.get<CursorPageIntegrationRequestItem>('/integration/requests', { query: { q: `${tag} R-`, limit: 1, cursor: first.nextCursor! } })).data;
      expect(second.items).toHaveLength(1);
      expect(second.items[0]!.id).not.toBe(first.items[0]!.id);
      expect(second.nextCursor).toBeNull();
    });

    it('단건: ETag = version, 시도 이력 없음, 줄별 매핑 null, 재시도는 비활성(INTEGRATION_NOT_RETRYABLE)·매핑 정정은 활성, 식별자 필드는 있으나 화면에 쓰지 않는다', async () => {
      const a = made[0]!;
      const res = await op.api.get<IntegrationRequestDetail>(`/integration/requests/${a.requestId}`);
      const d = res.data;
      expect(res.etag).toBe(`"${d.version}"`);
      expect(d).toMatchObject({ status: 'PENDING', attempts: [], maxAutoRetries: 3, actionMessage: null, actionDetail: null });
      expect(d.nextAttemptAt).toBeTruthy();
      expect(d.lines).toHaveLength(1);
      expect(d.lines[0]!.mapping).toMatchObject({ lineNo: 1, erpItemId: null });
      expect(d.customerMapping.erpCustomerId).toBeNull();
      const acts = Object.fromEntries(d.availableActions.map((x) => [x.action, [x.enabled, x.reasonCode]]));
      expect(acts.retry).toEqual([false, 'INTEGRATION_NOT_RETRYABLE']);
      expect(acts['update-mappings']).toEqual([true, null]);
      for (const k of ['idempotencyKey', 'eventId', 'commercialHash']) expect(typeof (d as unknown as Record<string, unknown>)[k]).toBe('string');
    });
  });

  describe('매핑 정정·재개', () => {
    beforeAll(async () => {
      made = [await acceptedQuote('M-A'), await acceptedQuote('M-B')];
    }, 30_000);

    let savedId = '';

    it('매핑 정정: If-Match 없으면 428, 낡은 버전은 412 VERSION_CONFLICT', async () => {
      const a = made[0]!;
      const before = await getDetail(a.requestId);
      // If-Match 없이(클라이언트는 막으므로 원시 fetch)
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
      const a = made[0]!;
      const before = await getDetail(a.requestId);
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
      expect(dup.problem.body?.errors?.[0]?.message).toBeTruthy(); // 서버 문구를 칸 아래에 보인다
    });

    it('매핑 정정(품목 행): 없는 lineNo는 422, 정상 저장은 줄 매핑에 반영', async () => {
      const a = made[0]!;
      const d = await getDetail(a.requestId);
      const bad = await failure(prepareMappings(op.api, d, { lines: [{ lineNo: 99, erpItemId: 'ERP-I-EA-0001', erpUom: 'EA' }] }).send());
      expect(bad.problem.status).toBe(422);
      expect(fieldsOf(bad).join()).toContain('lines[0]');
      const item = `ERP-I-EA-${String(Math.floor(10_000_000 + Math.random() * 89_999_999))}`;
      const ok = await prepareMappings(op.api, d, { lines: [{ lineNo: 1, erpItemId: item, erpUom: 'EA' }] }).send();
      expect(ok.data.lines[0]!.mapping).toMatchObject({ lineNo: 1, erpItemId: item, erpUom: 'EA' });
      expect(ok.data.version).toBe(d.version + 1);
    });

    it('재개: PENDING 요청은 409 INTEGRATION_NOT_RETRYABLE(사유 값과 무관) — 멱등 키 없으면 400, If-Match 없으면 428', async () => {
      const a = made[0]!;
      const d = await getDetail(a.requestId);
      const e = await failure(prepareRetry(op.api, d, { reason: '매핑 확인 후 재개' }).send());
      expect(e.problem).toMatchObject({ status: 409, code: 'INTEGRATION_NOT_RETRYABLE' });
      const noKey = await op.fetch(`${base}/api/v1/integration/requests/${a.requestId}/actions/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': `"${d.version}"`, 'X-CSRF-Token': op.csrf()! },
        body: JSON.stringify({ reason: 'x' }),
      });
      expect(noKey.status).toBe(400);
      const noMatch = await op.fetch(`${base}/api/v1/integration/requests/${a.requestId}/actions/retry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'live-nomatch-key', 'X-CSRF-Token': op.csrf()! },
        body: JSON.stringify({ reason: 'x' }),
      });
      expect(noMatch.status).toBe(428);
    });
  });

  describe('권한·영업 담당자 요약', () => {
    beforeAll(async () => {
      made = [await acceptedQuote('P-A')];
    }, 30_000);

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
      expect(q.integration).toEqual({ requestId: a.requestId, status: 'PENDING', actionCode: null, externalOrderRef: null, isMock: false });
    });
  });
});
