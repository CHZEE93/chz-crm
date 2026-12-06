/**
 * 견적 상태 전이 가짜 응답 계층 — **개발 전용**(V6-FE-b). `fetch` 대역으로 `/api/v1/quotations*`·`/pipeline-stages`를
 * 계약(backend/openapi/openapi.json, C-09 계약 커밋 fc3849c)대로 흉내 낸다. 실서버 대조 아님 — Backend 구현 병합 뒤 따로 한다.
 *
 * **현재 날짜에 의존하지 않는다**: 서버 시계는 `NOW`(고정)이고 유효 상태(`effectiveStatus`)·`availableActions`는 서버처럼 이 시계로 정해 응답에 박는다
 * (화면이 날짜를 비교하면 시험이 잡는다). 흉내 내는 것: 개정 version If-Match(412·428) · 계보 version(개정 작성) · 전이표(INVALID_STATE_TRANSITION) ·
 * 최신 개정만(NOT_LATEST_REVISION) · 유효기간 경과(QUOTATION_EXPIRED, nextAction REVISE) · 자기 제출본 승인·반려 금지(SELF_DECISION_FORBIDDEN) ·
 * 발송 단계 제한(STAGE_NOT_ALLOWED) · 사유 필수(422 REASON_REQUIRED) · 제출 검증(422 errors[]) · availableActions 불가 사유 순서 · 상태 이력.
 * 가상 데이터만 쓴다.
 */
import type { AvailableAction, QuotationDetail, QuotationItem, QuotationRevisionDetail, QuotationRevisionSummary, StatusHistoryEntry } from '../../api/generated';

export type QuotationViewerRole = 'rep' | 'manager';
type Status = QuotationRevisionDetail['status'];

export const NOW = '2026-11-29T03:00:00.000Z';
export const ME = { id: 'u-eunsol', name: '지은솔' };
export const OTHER = { id: 'u-minjae', name: '한민재' };
export const MGR = { id: 'u-manager', name: '한도윤' };
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

export const STAGES = [
  { id: 'st-1', pipelineId: 'pl-1', stageKey: 'QUALIFICATION', label: '자격 확인', category: 'OPEN', allowsQuoteSend: false, isActive: true, sortOrder: 10 },
  { id: 'st-2', pipelineId: 'pl-1', stageKey: 'PROPOSAL', label: '제안', category: 'OPEN', allowsQuoteSend: true, isActive: true, sortOrder: 20 },
  { id: 'st-3', pipelineId: 'pl-1', stageKey: 'NEGOTIATION', label: '협상', category: 'OPEN', allowsQuoteSend: true, isActive: true, sortOrder: 30 },
  { id: 'st-4', pipelineId: 'pl-1', stageKey: 'WON', label: '성공', category: 'WON', allowsQuoteSend: false, isActive: true, sortOrder: 40 },
  { id: 'st-5', pipelineId: 'pl-1', stageKey: 'LOST', label: '실패', category: 'LOST', allowsQuoteSend: false, isActive: true, sortOrder: 50 },
];

export interface FakeRevision {
  revisionNo: number;
  status: Status;
  version: number;
  createdAt: string;
  createdBy: { id: string; name: string };
  validUntil: string;
  expiresAt: string;
  subtotal: string;
  taxTotal: string;
  grandTotal: string;
  lineCount: number;
  submittedBy: { id: string; name: string } | null;
  submittedAt: string | null;
  sentAt: string | null;
  sentChannel: string | null;
  history: StatusHistoryEntry[];
  decisionReason: string | null;
  closeReason: string | null;
  /** 검증 시나리오: 제출 불가 사유(서버 availableActions의 첫 사유) */
  submitBlock?: 'INACTIVE_PRODUCT' | 'QUOTATION_INCOMPLETE';
}

export interface FakeLineage {
  id: string;
  quoteNumber: string;
  version: number;
  account: { id: string; accountNumber: string; name: string };
  opportunity: { id: string; name: string; opportunityNumber: string; status: 'OPEN' | 'WON' | 'LOST' };
  /** 영업기회 단계가 발송을 허용하는가(allowsQuoteSend) */
  stageAllowsSend: boolean;
  owner: { id: string; name: string };
  revisions: FakeRevision[];
}

export interface Recorded {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Headers;
  body: unknown;
  status: number;
}

export interface Failure {
  match: RegExp;
  status: number;
  code?: string;
  nextAction?: string;
  errors?: { field: string; code: string; message?: string }[];
  times?: number;
}

export interface FakeQuotationServer {
  fetch: typeof fetch;
  lineages: FakeLineage[];
  log: Recorded[];
  failNext: (f: Failure) => void;
  /** 다른 사용자가 먼저 바꾼 것처럼 개정 version을 올린다 */
  concurrentEdit: (id: string, revisionNo: number) => void;
  setLatency: (ms: number) => void;
}

const hist = (id: string, from: Status | null, to: Status, actor: { id: string; name: string }, at: string, reason: string | null = null): StatusHistoryEntry => ({
  id,
  fromStatus: from,
  toStatus: to,
  actor,
  effectiveAt: at,
  recordedAt: at,
  reason,
});

function rev(over: Partial<FakeRevision> & Pick<FakeRevision, 'revisionNo' | 'status'>): FakeRevision {
  return {
    version: 2,
    createdAt: '2026-11-20T01:00:00.000Z',
    createdBy: ME,
    validUntil: '2026-12-15',
    expiresAt: '2026-12-15T14:59:59.000Z',
    subtotal: '76000000',
    taxTotal: '7600000',
    grandTotal: '83600000',
    lineCount: 3,
    submittedBy: null,
    submittedAt: null,
    sentAt: null,
    sentChannel: null,
    history: [],
    decisionReason: null,
    closeReason: null,
    ...over,
  };
}

const ACC = { id: 'ac-1', accountNumber: 'AC-0001', name: '세림전자' };
const opp = (n: string, name: string, status: 'OPEN' | 'WON' | 'LOST' = 'OPEN') => ({ id: `op-${n}`, name, opportunityNumber: `OP-${n}`, status });

export function seedLineages(): FakeLineage[] {
  const base = (id: string, no: string, revisions: FakeRevision[], over: Partial<FakeLineage> = {}): FakeLineage => ({
    id,
    quoteNumber: `Q-${no}`,
    version: 3,
    account: ACC,
    opportunity: opp(no, '라인 증설'),
    stageAllowsSend: true,
    owner: ME,
    revisions,
    ...over,
  });
  return [
    // 승인대기 — 한민재가 제출(영업 관리자 한도윤이 승인·반려할 수 있다)
    base('q-1', '0098', [
      rev({ revisionNo: 1, status: 'REJECTED', version: 4, decisionReason: '단가 근거가 부족합니다.', history: [hist('h-1', null, 'DRAFT', OTHER, '2026-11-10T01:00:00.000Z'), hist('h-2', 'DRAFT', 'PENDING_APPROVAL', OTHER, '2026-11-11T01:00:00.000Z'), hist('h-3', 'PENDING_APPROVAL', 'REJECTED', MGR, '2026-11-12T01:00:00.000Z', '단가 근거가 부족합니다.')] }),
      rev({ revisionNo: 2, status: 'PENDING_APPROVAL', createdBy: OTHER, submittedBy: OTHER, submittedAt: '2026-11-27T01:00:00.000Z', history: [hist('h-4', null, 'DRAFT', OTHER, '2026-11-26T01:00:00.000Z'), hist('h-5', 'DRAFT', 'PENDING_APPROVAL', OTHER, '2026-11-27T01:00:00.000Z')] }),
    ], { owner: OTHER }),
    // 승인대기 — 한도윤 본인이 제출(자기 승인 금지)
    base('q-2', '0099', [rev({ revisionNo: 1, status: 'PENDING_APPROVAL', createdBy: MGR, submittedBy: MGR, submittedAt: '2026-11-28T01:00:00.000Z', grandTotal: '12100000', subtotal: '11000000', taxTotal: '1100000', history: [hist('h-6', null, 'DRAFT', MGR, '2026-11-28T00:00:00.000Z'), hist('h-7', 'DRAFT', 'PENDING_APPROVAL', MGR, '2026-11-28T01:00:00.000Z')] })], { owner: MGR, opportunity: opp('0099', '신규 설비 도입') }),
    // 작성중
    base('q-3', '0100', [rev({ revisionNo: 1, status: 'DRAFT', history: [hist('h-8', null, 'DRAFT', ME, '2026-11-20T01:00:00.000Z')] })], { opportunity: opp('0100', '물류 자동화') }),
    // 작성중 — 유효기한 경과(상태는 작성중 그대로)
    base('q-4', '0101', [rev({ revisionNo: 1, status: 'DRAFT', validUntil: '2026-11-20', expiresAt: '2026-11-20T14:59:59.000Z', history: [hist('h-9', null, 'DRAFT', ME, '2026-11-01T01:00:00.000Z')] })], { opportunity: opp('0101', '공장 이전') }),
    // 승인됨 — 발송 가능 단계
    base('q-5', '0102', [rev({ revisionNo: 1, status: 'APPROVED', submittedBy: ME, history: [hist('h-10', null, 'DRAFT', ME, '2026-11-20T01:00:00.000Z'), hist('h-11', 'DRAFT', 'PENDING_APPROVAL', ME, '2026-11-21T01:00:00.000Z'), hist('h-12', 'PENDING_APPROVAL', 'APPROVED', MGR, '2026-11-22T01:00:00.000Z')] })], { opportunity: opp('0102', '품질 검사 설비') }),
    // 승인됨 — 영업기회 단계가 발송 불가(자격 확인)
    base('q-6', '0103', [rev({ revisionNo: 1, status: 'APPROVED', submittedBy: ME, history: [hist('h-13', 'PENDING_APPROVAL', 'APPROVED', MGR, '2026-11-22T01:00:00.000Z')] })], { opportunity: opp('0103', '포장 라인'), stageAllowsSend: false }),
    // 발송됨
    base('q-7', '0104', [rev({ revisionNo: 1, status: 'SENT', submittedBy: ME, sentAt: '2026-11-25T01:00:00.000Z', sentChannel: '이메일', history: [hist('h-14', 'APPROVED', 'SENT', ME, '2026-11-25T01:00:00.000Z')] })], { opportunity: opp('0104', '냉각 설비') }),
    // 유효기간이 지난 승인대기 — 서버가 만료됨으로 보여 준다
    base('q-8', '0105', [rev({ revisionNo: 1, status: 'PENDING_APPROVAL', validUntil: '2026-11-25', expiresAt: '2026-11-25T14:59:59.000Z', createdBy: OTHER, submittedBy: OTHER, history: [hist('h-15', 'DRAFT', 'PENDING_APPROVAL', OTHER, '2026-11-20T01:00:00.000Z')] })], { opportunity: opp('0105', '창고 확장'), owner: OTHER }),
    // 철회됨
    base('q-9', '0106', [rev({ revisionNo: 1, status: 'WITHDRAWN', closeReason: '고객 요청', history: [hist('h-16', 'SENT', 'WITHDRAWN', ME, '2026-11-26T01:00:00.000Z', '고객 요청')] })], { opportunity: opp('0106', '포장재 교체') }),
    // 제출 검증 — 비활성 품목
    base('q-10', '0107', [rev({ revisionNo: 1, status: 'DRAFT', submitBlock: 'INACTIVE_PRODUCT', history: [hist('h-17', null, 'DRAFT', ME, '2026-11-20T01:00:00.000Z')] })], { opportunity: opp('0107', '센서 교체') }),
    // 이전 개정 보기(최신이 아님)
    base('q-11', '0108', [
      rev({ revisionNo: 1, status: 'WITHDRAWN', closeReason: '개정 작성', history: [hist('h-18', 'SENT', 'WITHDRAWN', ME, '2026-11-26T01:00:00.000Z', '개정 작성')] }),
      rev({ revisionNo: 2, status: 'DRAFT', history: [hist('h-19', null, 'DRAFT', ME, '2026-11-26T01:00:00.000Z')] }),
    ], { opportunity: opp('0108', '컨베이어 교체') }),
  ];
}

function problem(status: number, code: string, extra: Record<string, unknown> = {}): Response {
  const body = { type: `https://chz-crm.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`, title: 'T', status, code, detail: null, traceId: TRACE, errors: [], nextAction: null, related: [], ...extra };
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': TRACE } });
}
const json = (status: number, body: unknown, etag?: string) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': TRACE, ...(etag ? { ETag: etag } : {}) } });

export function createFakeQuotationServer({ role = 'rep', lineages = seedLineages() }: { role?: QuotationViewerRole; lineages?: FakeLineage[] } = {}): FakeQuotationServer {
  const log: Recorded[] = [];
  const failures: (Failure & { times: number })[] = [];
  let latency = 0;
  let seq = 100;
  const me = role === 'manager' ? MGR : ME;
  const etag = (v: number) => `"${v}"`;
  const latest = (l: FakeLineage) => l.revisions[l.revisions.length - 1]!;

  /** 서버 시계 기준 유효 상태: 유효기간이 지난 승인대기·승인됨·발송됨은 만료됨(작성중은 그대로) */
  const effective = (r: FakeRevision): Status => (['PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(r.status) && r.expiresAt < NOW ? 'EXPIRED' : r.status);

  const actionsOf = (l: FakeLineage, r: FakeRevision): AvailableAction[] => {
    const isLatest = r === latest(l);
    const st = r.status;
    const eff = effective(r);
    const A = (action: string, reasons: (string | null)[]): AvailableAction => {
      const first = reasons.find((x) => x);
      return { action, enabled: !first, reasonCode: first ?? null };
    };
    const base = (): (string | null)[] => [!isLatest ? 'NOT_LATEST_REVISION' : null, eff === 'EXPIRED' && st !== 'DRAFT' ? 'QUOTATION_EXPIRED' : null];
    const out: AvailableAction[] = [];
    out.push(A('submit', [...base(), st !== 'DRAFT' ? 'INVALID_STATE_TRANSITION' : null, st === 'DRAFT' && r.expiresAt < NOW ? 'VALID_UNTIL_PASSED' : null, st === 'DRAFT' ? (r.submitBlock ?? null) : null]));
    if (role === 'manager') {
      const self = r.submittedBy?.id === me.id ? 'SELF_DECISION_FORBIDDEN' : null;
      out.push(A('approve', [...base(), st !== 'PENDING_APPROVAL' ? 'INVALID_STATE_TRANSITION' : null, self]));
      out.push(A('reject', [...base(), st !== 'PENDING_APPROVAL' ? 'INVALID_STATE_TRANSITION' : null, self]));
    }
    out.push(A('send', [...base(), st !== 'APPROVED' ? 'INVALID_STATE_TRANSITION' : null, st === 'APPROVED' && !l.stageAllowsSend ? 'STAGE_NOT_ALLOWED' : null]));
    out.push(A('accept', [...base(), st !== 'SENT' ? 'INVALID_STATE_TRANSITION' : null]));
    out.push(A('decline', [st !== 'SENT' ? 'INVALID_STATE_TRANSITION' : null]));
    out.push(A('withdraw', [!['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(st) ? 'INVALID_STATE_TRANSITION' : null]));
    const canRevise = ['REJECTED', 'WITHDRAWN', 'DECLINED', 'EXPIRED', 'SENT'].includes(st) || (eff === 'EXPIRED' && st !== 'DRAFT');
    out.push(A('revise', [!isLatest ? 'NOT_LATEST_REVISION' : null, !canRevise ? 'INVALID_STATE_TRANSITION' : null]));
    return out;
  };

  const user = (u: { id: string; name: string }) => ({ id: u.id, name: u.name });
  const lineOut = (r: FakeRevision) =>
    Array.from({ length: r.lineCount }, (_, i) => ({
      id: `ln-${i + 1}`,
      lineNo: i + 1,
      productId: `p-${i + 1}`,
      productCode: `P-100${i + 1}`,
      productName: `품목 ${i + 1}`,
      description: null,
      uomCode: 'EA',
      quantity: '1.0000',
      unitPrice: '1000.0000',
      discountRate: '0.00',
      taxRate: '10.00',
      lineNet: '1000',
      lineTax: '100',
      lineTotal: '1100',
      product: { id: `p-${i + 1}`, type: 'GOODS', isActive: true, isSellable: true, basePrice: '1000.0000' },
    })) as unknown as QuotationRevisionDetail['lines'];

  const revDetail = (l: FakeLineage, r: FakeRevision): QuotationRevisionDetail => ({
    id: `${l.id}-r${r.revisionNo}`,
    quotationId: l.id,
    quoteNumber: l.quoteNumber,
    revisionNo: r.revisionNo,
    isLatest: r === latest(l),
    status: r.status,
    effectiveStatus: effective(r),
    version: r.version,
    createdAt: r.createdAt,
    createdBy: user(r.createdBy),
    updatedAt: r.history[r.history.length - 1]?.recordedAt ?? r.createdAt,
    updatedBy: user(r.createdBy),
    currency: 'KRW',
    roundingMode: 'HALF_UP',
    taxCalcMode: 'LINE',
    validUntil: r.validUntil,
    expiresAt: r.expiresAt,
    subtotal: r.subtotal,
    taxTotal: r.taxTotal,
    grandTotal: r.grandTotal,
    terms: null,
    copiedFromRevisionNo: r.revisionNo > 1 ? r.revisionNo - 1 : null,
    lines: lineOut(r),
    statusHistory: r.history,
    submittedAt: r.submittedAt,
    submittedBy: r.submittedBy ? user(r.submittedBy) : null,
    decidedAt: null,
    decidedBy: null,
    decisionReason: r.decisionReason,
    closeReason: r.closeReason,
    sentAt: r.sentAt,
    sentChannel: r.sentChannel,
    sentRecordedBy: r.sentAt ? user(ME) : null,
    expiredEffectiveAt: effective(r) === 'EXPIRED' && r.status !== 'EXPIRED' ? r.expiresAt : null,
    expiredRecordedAt: null,
    acceptanceChannel: null,
    customerAcceptedAt: null,
    acceptanceChannelNote: null,
    acceptanceEvidenceRef: null,
    acceptedContact: null,
    acceptedRecordedAt: null,
    acceptedRecordedBy: null,
    availableActions: actionsOf(l, r),
  });
  const summary = (l: FakeLineage, r: FakeRevision): QuotationRevisionSummary => ({
    id: `${l.id}-r${r.revisionNo}`,
    revisionNo: r.revisionNo,
    isLatest: r === latest(l),
    status: r.status,
    effectiveStatus: effective(r),
    version: r.version,
    createdAt: r.createdAt,
    createdBy: user(r.createdBy),
    validUntil: r.validUntil,
    expiresAt: r.expiresAt,
    subtotal: r.subtotal,
    grandTotal: r.grandTotal,
  });
  const lineageDetail = (l: FakeLineage): QuotationDetail => {
    const r = latest(l);
    return {
      id: l.id,
      quoteNumber: l.quoteNumber,
      version: l.version,
      account: l.account,
      contact: { id: 'ct-1', name: '김도윤' },
      opportunity: l.opportunity,
      owner: user(l.owner),
      createdAt: l.revisions[0]!.createdAt,
      createdBy: user(l.revisions[0]!.createdBy),
      updatedAt: NOW,
      currency: 'KRW',
      status: r.status,
      effectiveStatus: effective(r),
      validUntil: r.validUntil,
      expiresAt: r.expiresAt,
      acceptedRevisionId: null,
      integration: null,
      submittedAt: r.submittedAt,
      submittedBy: r.submittedBy ? user(r.submittedBy) : null,
      latestRevisionNo: r.revisionNo,
      latestRevision: revDetail(l, r),
      latestSubtotal: r.subtotal,
      latestGrandTotal: r.grandTotal,
      availableActions: actionsOf(l, r),
      revisions: [...l.revisions].reverse().map((x) => summary(l, x)),
    };
  };
  const item = (l: FakeLineage): QuotationItem => {
    const r = latest(l);
    return {
      id: l.id,
      quoteNumber: l.quoteNumber,
      version: l.version,
      account: l.account,
      opportunity: l.opportunity,
      owner: user(l.owner),
      createdAt: l.revisions[0]!.createdAt,
      createdBy: user(l.revisions[0]!.createdBy),
      updatedAt: r.history[r.history.length - 1]?.recordedAt ?? r.createdAt,
      currency: 'KRW',
      status: r.status,
      effectiveStatus: effective(r),
      validUntil: r.validUntil,
      expiresAt: r.expiresAt,
      latestRevisionNo: r.revisionNo,
      latestSubtotal: r.subtotal,
      latestGrandTotal: r.grandTotal,
      submittedAt: r.submittedAt,
      submittedBy: r.submittedBy ? user(r.submittedBy) : null,
    };
  };

  function list(q: URLSearchParams): Response {
    const pageSize = Number(q.get('pageSize') ?? 50);
    if (pageSize > 200) return problem(400, 'PAGE_SIZE_EXCEEDED');
    const sort = q.get('sort') ?? 'updatedAt';
    const keys = ['createdAt', 'expiresAt', 'latestGrandTotal', 'latestSubtotal', 'quoteNumber', 'submittedAt', 'updatedAt'];
    for (const k of sort.split(',')) if (!keys.includes(k.replace(/^-/, ''))) return problem(400, 'INVALID_SORT');
    let rows = lineages.map(item);
    const STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SENT', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED'];
    const values = (name: string) => q.getAll(name).flatMap((v) => v.split(','));
    for (const name of ['status', 'status[in]', 'status[ne]', 'effectiveStatus', 'effectiveStatus[in]', 'effectiveStatus[ne]']) {
      if (values(name).some((v) => !STATUSES.includes(v))) return problem(400, 'INVALID_FILTER', { detail: name + ' 값이 올바르지 않습니다.' });
    }
    const filterBy = (field: 'status' | 'effectiveStatus') => {
      const inn = [...values(field), ...values(field + '[in]')];
      if (inn.length) rows = rows.filter((x) => inn.includes(x[field]));
      const ne = values(field + '[ne]');
      if (ne.length) rows = rows.filter((x) => !ne.includes(x[field]));
    };
    filterBy('status');
    filterBy('effectiveStatus');
    const text = q.get('q')?.trim();
    if (text) rows = rows.filter((x) => x.quoteNumber.includes(text));
    const key = sort.replace(/^-/, '') as keyof QuotationItem;
    const dir = sort.startsWith('-') ? -1 : 1;
    const num = key === 'latestGrandTotal' || key === 'latestSubtotal';
    rows = [...rows].sort((a, b) => {
      if (key === 'submittedAt') {
        // 미제출(null)은 오름차순에서 마지막, 내림차순에서 처음
        const x = a.submittedAt;
        const y = b.submittedAt;
        if (x !== y) return x === null ? dir : y === null ? -dir : x < y ? -dir : dir;
        return a.id < b.id ? -1 : 1;
      }
      const av = num ? Number(a[key]) : String(a[key]);
      const bv = num ? Number(b[key]) : String(b[key]);
      return av < bv ? -dir : av > bv ? dir : a.id < b.id ? -1 : 1;
    });
    const page = Number(q.get('page') ?? 1);
    return json(200, { items: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: rows.length });
  }

  const validation = (errors: { field: string; code: string; message?: string }[]) => problem(422, 'VALIDATION_ERROR', { errors: errors.map((e) => ({ message: e.code, ...e })), nextAction: 'FIX_FIELDS' });
  const precondition = (current: number, headers: Headers): Response | null => {
    const v = headers.get('If-Match');
    if (!v) return problem(428, 'PRECONDITION_REQUIRED');
    if (v !== etag(current)) return problem(412, 'VERSION_CONFLICT', { currentVersion: current });
    return null;
  };
  const record = (l: FakeLineage, r: FakeRevision, to: Status, reason: string | null = null) => {
    r.history.push(hist(`h-${++seq}`, r.status, to, me, NOW, reason));
    r.status = to;
    r.version += 1;
    l.version += 1;
  };

  type Body = Record<string, unknown>;
  async function handle(method: string, path: string, q: URLSearchParams, headers: Headers, body: Body): Promise<Response> {
    if (method === 'GET' && path === '/pipeline-stages') return json(200, { items: STAGES });
    if (method === 'GET' && path === '/quotations') return list(q);
    const m = /^\/quotations\/([^/]+)(?:\/(actions\/revise)|\/revisions(?:\/(\d+)(?:\/actions\/(submit|approve|reject|send|decline|withdraw))?)?)?$/.exec(path);
    if (!m) return problem(404, 'NOT_FOUND', { detail: `fake: ${method} ${path}` });
    const l = lineages.find((x) => x.id === m[1]);
    if (!l) return problem(404, 'NOT_FOUND');
    if (method === 'GET') {
      if (m[3]) {
        const r = l.revisions.find((x) => x.revisionNo === Number(m[3]));
        return r ? json(200, revDetail(l, r), etag(r.version)) : problem(404, 'NOT_FOUND');
      }
      if (path.endsWith('/revisions')) return json(200, { currency: 'KRW', items: [...l.revisions].reverse().map((x) => summary(l, x)) });
      return json(200, lineageDetail(l), etag(l.version));
    }
    if (m[2]) {
      // 개정 작성 — If-Match = 계보 version
      const pre = precondition(l.version, headers);
      if (pre) return pre;
      if (!String(body.reason ?? '').trim()) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
      const from = l.revisions.find((x) => x.revisionNo === Number(body.fromRevisionNo));
      if (!from || from !== latest(l)) return problem(409, 'NOT_LATEST_REVISION', { nextAction: 'OPEN_LATEST' });
      const ok = ['REJECTED', 'WITHDRAWN', 'DECLINED', 'EXPIRED', 'SENT'].includes(from.status) || effective(from) === 'EXPIRED';
      if (!ok) return problem(409, 'INVALID_STATE_TRANSITION', { nextAction: 'RELOAD' });
      if (from.status === 'SENT') record(l, from, 'WITHDRAWN', String(body.reason));
      l.revisions.push(rev({ revisionNo: from.revisionNo + 1, status: 'DRAFT', version: 1, createdBy: me, createdAt: NOW, history: [hist(`h-${++seq}`, null, 'DRAFT', me, NOW, String(body.reason))] }));
      l.version += 1;
      return json(200, lineageDetail(l), etag(l.version));
    }
    const verb = m[4] as 'submit' | 'approve' | 'reject' | 'send' | 'decline' | 'withdraw' | undefined;
    if (!verb) return problem(405, 'METHOD_NOT_ALLOWED');
    const r = l.revisions.find((x) => x.revisionNo === Number(m[3]));
    if (!r) return problem(404, 'NOT_FOUND');
    const pre = precondition(r.version, headers);
    if (pre) return pre;
    const entry = actionsOf(l, r).find((a) => a.action === verb);
    if (!entry) return problem(403, 'FORBIDDEN');
    if (!entry.enabled) {
      const code = entry.reasonCode!;
      const next: Record<string, string> = { QUOTATION_EXPIRED: 'REVISE', NOT_LATEST_REVISION: 'OPEN_LATEST', STAGE_NOT_ALLOWED: 'CHANGE_STAGE', INVALID_STATE_TRANSITION: 'RELOAD' };
      if (code === 'VALID_UNTIL_PASSED') return validation([{ field: 'validUntil', code: 'VALID_UNTIL_PASSED' }]);
      if (code === 'INACTIVE_PRODUCT') return validation([{ field: 'lines[0].productId', code: 'INACTIVE_PRODUCT' }]);
      if (code === 'QUOTATION_INCOMPLETE') return validation([{ field: 'lines', code: 'REQUIRED' }]);
      return problem(409, code, next[code] ? { nextAction: next[code] } : {});
    }
    const reason = String(body.reason ?? '').trim();
    switch (verb) {
      case 'submit':
        r.submittedBy = me;
        r.submittedAt = NOW;
        record(l, r, 'PENDING_APPROVAL');
        break;
      case 'approve':
        record(l, r, 'APPROVED');
        break;
      case 'reject':
        if (!reason) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
        r.decisionReason = reason;
        record(l, r, 'REJECTED', reason);
        break;
      case 'send': {
        const at = body.sentAt ? String(body.sentAt) : NOW;
        if (at > NOW) return validation([{ field: 'sentAt', code: 'INVALID_VALUE', message: '발송 일시는 현재 이전이어야 합니다.' }]);
        if (body.channel && String(body.channel).length > 30) return validation([{ field: 'channel', code: 'TOO_LONG' }]);
        r.sentAt = at;
        r.sentChannel = body.channel ? String(body.channel) : null;
        record(l, r, 'SENT');
        break;
      }
      case 'decline':
        if (!reason) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
        r.closeReason = reason;
        record(l, r, 'DECLINED', reason);
        break;
      case 'withdraw':
        if (!reason) return validation([{ field: 'reason', code: 'REASON_REQUIRED' }]);
        r.closeReason = reason;
        record(l, r, 'WITHDRAWN', reason);
        break;
    }
    return json(200, revDetail(l, r), etag(r.version));
  }

  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://fake.invalid');
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const headers = new Headers(init?.headers);
    const body = (typeof init?.body === 'string' && init.body ? JSON.parse(init.body) : {}) as Body;
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    if (latency) await new Promise((r) => setTimeout(r, latency));
    const key = `${method} ${path}${url.search}`;
    const fi = failures.findIndex((f) => f.match.test(key) && f.times > 0);
    let res: Response;
    if (fi >= 0) {
      const f = failures[fi]!;
      f.times -= 1;
      res = f.code ? problem(f.status, f.code, { ...(f.nextAction ? { nextAction: f.nextAction } : {}), ...(f.errors ? { errors: f.errors.map((e) => ({ message: e.code, ...e })) } : {}) }) : problem(f.status, 'INTERNAL_ERROR');
    } else res = await handle(method, path, url.searchParams, headers, body);
    log.push({ method, path, query: url.searchParams, headers, body, status: res.status });
    return res;
  }) as typeof fetch;

  return {
    fetch: fakeFetch,
    lineages,
    log,
    failNext: (f) => failures.push({ times: 1, ...f } as Failure & { times: number }),
    concurrentEdit: (id, revisionNo) => {
      const l = lineages.find((x) => x.id === id)!;
      const r = l.revisions.find((x) => x.revisionNo === revisionNo)!;
      r.version += 1;
      l.version += 1;
    },
    setLatency: (ms) => {
      latency = ms;
    },
  };
}
