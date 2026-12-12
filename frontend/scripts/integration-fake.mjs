// V7-FE 연동 요청 가짜 응답 계층 — 계약(c202731) 모양. 단위 시험(tests/integration-*.test.tsx)과 브라우저 확인(scripts/integration-check.mjs)이 같이 쓴다.
// 서버가 아니다: 실서버 대조는 결합 단계에서 한다. 규칙(상태 전이·If-Match·Idempotency-Key·오류 코드)은 계약 요지를 그대로 흉내 낸다.
//
// handle({ method, url, headers, body }) → { status, headers, body(JSON 문자열) }

export const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';
export const NOW = '2026-12-12T03:00:00.000Z';
const NEXT_ATTEMPT = '2026-12-12T03:05:00.000Z';

const CUSTOMER = { id: 'acc-1', accountNumber: 'C-0001', name: '한빛정밀' };
const MESSAGES = {
  UNMAPPED_CUSTOMER: ['ERP에서 이 고객을 찾을 수 없습니다.', '요청 상세에서 대상 ERP 고객 ID를 확인하고 매핑을 등록·정정한 뒤 같은 요청을 재시도합니다.'],
  UNMAPPED_ITEM: ['ERP에서 견적 품목을 찾을 수 없습니다.', '요청 상세의 문제 행에서 대상 Item과 동등한 판매 단위 매핑을 확인·정정하고 같은 요청을 재시도합니다.'],
  UOM_MISMATCH: ['견적의 판매 단위와 ERP 품목 단위가 일치하지 않습니다.', '계약 단위와 매핑 단위를 비교해 동등한 ERP 단위로 정정합니다.'],
  REJECTED: ['ERP가 수주 요청을 거부했습니다.', '요청 상세에서 거부 사유를 확인하고 ERP 담당자와 원인을 해소합니다.'],
  RETRY_EXHAUSTED: ['자동 재시도 3회 후에도 ERP 수주 처리를 완료하지 못했습니다.', '연결 상태와 마지막 시도 이력을 확인합니다. 원인 해소 후 같은 요청을 수동 재개합니다.'],
};

function line(no, code, name, uom, itemId, erpUom) {
  return {
    lineNo: no,
    productId: `p-${no}`,
    productCode: code,
    productName: name,
    uomCode: uom,
    quantity: '2.0000',
    unitPrice: '500000.0000',
    discountRate: '0.00',
    lineNet: '1000000',
    taxRate: '10.00',
    lineTax: '100000',
    mapping: { lineNo: no, erpItemId: itemId, erpUom },
  };
}

function attempt(no, trigger, result, extra = {}) {
  return { attemptNo: no, trigger, startedAt: `2026-12-11T0${no}:00:00.000Z`, finishedAt: `2026-12-11T0${no}:00:05.000Z`, result, actionCode: null, error: null, resolvedMapping: null, ...extra };
}

/** 기본 시드: 상태 5종 + (`more`개의) 성공 요청(cursor 더 보기 시험용) */
export function seedRequests({ more = 0 } = {}) {
  const base = (id, n, status, over = {}) => ({
    id,
    version: 1,
    requestType: 'SALES_ORDER',
    targetSystem: 'ERP',
    targetId: 'erp-main',
    status,
    actionCode: null,
    autoAttempts: 0,
    nextAttemptAt: null,
    externalOrderRef: null,
    isMock: false,
    quotation: { id: `q-${n}`, quoteNumber: `Q-${String(n).padStart(4, '0')}`, revisionId: `rev-${n}`, revisionNo: 1 },
    customer: CUSTOMER,
    currency: 'KRW',
    grandTotal: '2200000',
    createdAt: `2026-12-${String(10 + (n % 2)).padStart(2, '0')}T0${n % 9}:00:00.000Z`,
    updatedAt: '2026-12-11T09:00:00.000Z',
    lines: [line(1, 'P-1001', '모터 A', 'EA', 'ITM-1', 'EA'), line(2, 'P-1002', '감속기 B', 'SET', null, null)],
    customerMapping: { erpCustomerId: 'CUST-9' },
    attempts: [],
    actionDetail: null,
    claimExpiresAt: null,
    ...over,
  });
  const out = [
    base('ir-31', 1, 'ACTION_REQUIRED', {
      actionCode: 'UNMAPPED_ITEM',
      autoAttempts: 1,
      version: 4,
      createdAt: '2026-12-11T05:00:00.000Z',
      attempts: [attempt(1, 'AUTO', 'ACTION_REQUIRED', { actionCode: 'UNMAPPED_ITEM' })],
      actionDetail: { message: null, items: [{ target: 'LINE', lineNo: 2, code: 'UNMAPPED_ITEM', message: '품목 P-1002가 ERP에 없습니다.' }] },
    }),
    base('ir-30', 2, 'SUCCEEDED', {
      externalOrderRef: 'M-77',
      isMock: true,
      autoAttempts: 1,
      createdAt: '2026-12-11T04:00:00.000Z',
      attempts: [attempt(1, 'AUTO', 'ACCEPTED')],
      lines: [line(1, 'P-1001', '모터 A', 'EA', 'ITM-1', 'EA')],
    }),
    base('ir-29', 3, 'RETRYABLE_FAILURE', {
      autoAttempts: 2,
      nextAttemptAt: NEXT_ATTEMPT,
      createdAt: '2026-12-11T03:00:00.000Z',
      attempts: [attempt(1, 'AUTO', 'RETRYABLE_ERROR', { error: '연결 시간 초과' }), attempt(2, 'AUTO', 'RETRYABLE_ERROR', { error: '연결 시간 초과' })],
    }),
    base('ir-28', 4, 'PROCESSING', { autoAttempts: 0, claimExpiresAt: '2026-12-12T03:05:00.000Z', createdAt: '2026-12-11T02:00:00.000Z', attempts: [{ ...attempt(1, 'AUTO', null), finishedAt: null }] }),
    base('ir-27', 5, 'PENDING', { nextAttemptAt: NEXT_ATTEMPT, createdAt: '2026-12-11T01:00:00.000Z' }),
    base('ir-26', 6, 'ACTION_REQUIRED', {
      actionCode: 'UNMAPPED_CUSTOMER',
      version: 2,
      createdAt: '2026-12-10T05:00:00.000Z',
      customerMapping: { erpCustomerId: null },
      attempts: [attempt(1, 'AUTO', 'ACTION_REQUIRED', { actionCode: 'UNMAPPED_CUSTOMER' })],
      actionDetail: { message: null, items: [{ target: 'CUSTOMER', lineNo: null, code: 'UNMAPPED_CUSTOMER', message: null }] },
    }),
  ];
  for (let i = 0; i < more; i++) out.push(base(`ir-m${String(i).padStart(2, '0')}`, 10 + i, 'SUCCEEDED', { externalOrderRef: `E-${i}`, createdAt: `2026-12-09T00:${String(59 - (i % 60)).padStart(2, '0')}:00.000Z`, attempts: [attempt(1, 'AUTO', 'ACCEPTED')] }));
  return out;
}

const problemBody = (status, code, extra = {}) => ({ type: `https://chz-crm.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`, title: 'T', status, code, detail: null, traceId: TRACE, errors: [], nextAction: null, related: [], ...extra });

/**
 * @param {{ requests?: any[], canRetry?: boolean, canMap?: boolean }} [opts]
 *   canRetry·canMap: false면 availableActions에 그 행위 항목이 없다(권한 없음 = 버튼 없음)
 */
export function createIntegrationFake({ requests = seedRequests(), canRetry = true, canMap = true } = {}) {
  const log = [];
  const replays = new Map();
  /** 다음 요청 하나를 이 응답으로(경로 정규식 일치 시) */
  const failures = [];
  const state = { requests, canRetry, canMap, log, failures };

  const retryable = (r) => r.status === 'ACTION_REQUIRED' || r.status === 'RETRYABLE_FAILURE';
  const mappable = (r) => r.status !== 'PROCESSING' && r.status !== 'SUCCEEDED';
  const actions = (r) => [
    ...(state.canRetry ? [{ action: 'retry', enabled: retryable(r), reasonCode: retryable(r) ? null : 'INTEGRATION_NOT_RETRYABLE' }] : []),
    ...(state.canMap ? [{ action: 'update-mappings', enabled: mappable(r), reasonCode: mappable(r) ? null : 'INTEGRATION_NOT_RETRYABLE' }] : []),
  ];
  const item = (r) => ({
    id: r.id,
    version: r.version,
    requestType: r.requestType,
    targetSystem: r.targetSystem,
    targetId: r.targetId,
    status: r.status,
    actionCode: r.actionCode,
    autoAttempts: r.autoAttempts,
    nextAttemptAt: r.nextAttemptAt,
    externalOrderRef: r.externalOrderRef,
    isMock: r.isMock,
    quotation: r.quotation,
    customer: r.customer,
    currency: r.currency,
    grandTotal: r.grandTotal,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  });
  const detail = (r) => {
    const [message, guidance] = r.actionCode ? (MESSAGES[r.actionCode] ?? [null, null]) : [null, null];
    return {
      ...item(r),
      actionMessage: message,
      actionGuidance: guidance,
      actionDetail: r.actionDetail,
      maxAutoRetries: 3,
      idempotencyKey: 'key-hidden-from-ui',
      eventId: 'event-hidden-from-ui',
      commercialHash: 'hash-hidden-from-ui',
      claimExpiresAt: r.claimExpiresAt,
      totals: { subtotal: '2000000', taxTotal: '200000', grandTotal: r.grandTotal },
      customerMapping: r.customerMapping,
      lines: r.lines,
      lastResolvedMapping: null,
      attempts: r.attempts,
      availableActions: actions(r),
    };
  };
  const reply = (status, body, headers = {}) => ({ status, headers: { 'X-Trace-Id': TRACE, ...headers }, body: JSON.stringify(body) });
  const ok = (r, status = 200) => reply(status, detail(r), { ETag: `"${r.version}"` });
  const bad = (status, code, extra) => reply(status, problemBody(status, code, extra));
  const touch = (r) => {
    r.version += 1;
    r.updatedAt = NOW;
  };

  function filtered(sp, { withStatus }) {
    let rows = [...state.requests];
    const status = sp.getAll('status');
    if (withStatus && status.length) rows = rows.filter((r) => status.includes(r.status));
    const codes = sp.getAll('actionCode');
    if (codes.length) rows = rows.filter((r) => r.actionCode && codes.includes(r.actionCode));
    const rev = sp.getAll('sourceRevisionId');
    if (rev.length) rows = rows.filter((r) => rev.includes(r.quotation.revisionId));
    const q = (sp.get('q') ?? '').trim().toLowerCase();
    if (q) rows = rows.filter((r) => [r.quotation.quoteNumber, r.customer.name, r.customer.accountNumber, r.externalOrderRef ?? ''].some((s) => s.toLowerCase().includes(q)));
    return rows;
  }

  /** 상태별 건수 — 목록과 같은 조건에서 상태만 뺀다. status를 보내면 400 INVALID_FILTER(계약 16e8b50) */
  function summary(url) {
    if (url.searchParams.has('status') || [...url.searchParams.keys()].some((k) => k.startsWith('status['))) return bad(400, 'INVALID_FILTER');
    const rows = filtered(url.searchParams, { withStatus: false });
    const ORDER = ['PENDING', 'PROCESSING', 'SUCCEEDED', 'RETRYABLE_FAILURE', 'ACTION_REQUIRED'];
    return reply(200, { total: rows.length, byStatus: ORDER.map((status) => ({ status, count: rows.filter((r) => r.status === status).length })) });
  }

  function list(url) {
    const sp = url.searchParams;
    const rows = filtered(sp, { withStatus: true });
    const sort = sp.get('sort') ?? '-createdAt';
    const desc = sort.startsWith('-');
    const key = sort.replace(/^-/, '');
    rows.sort((a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : a.id < b.id ? -1 : 1) * (desc ? -1 : 1));
    const limit = Number(sp.get('limit') ?? 50);
    const from = Number(sp.get('cursor') ?? 0);
    const page = rows.slice(from, from + limit);
    return reply(200, { items: page.map(item), nextCursor: from + limit < rows.length ? String(from + limit) : null });
  }

  function handle({ method, url: raw, headers = {}, body }) {
    const url = new URL(raw, 'http://localhost');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const h = (n) => headers[n] ?? headers[n.toLowerCase()] ?? null;
    log.push({ method, path, query: url.searchParams, headers: { ifMatch: h('If-Match'), idempotencyKey: h('Idempotency-Key') }, body: body ? JSON.parse(body) : undefined });
    const fi = failures.findIndex((f) => f.match.test(`${method} ${path}`));
    if (fi >= 0) return failures.splice(fi, 1)[0].response;
    if (method === 'GET' && path === '/integration/requests') return list(url);
    if (method === 'GET' && path === '/integration/requests/summary') return summary(url);
    const m = /^\/integration\/requests\/([^/]+)(\/actions\/retry|\/mappings)?$/.exec(path);
    if (!m) return bad(404, 'NOT_FOUND');
    const r = state.requests.find((x) => x.id === decodeURIComponent(m[1]));
    if (!r) return bad(404, 'NOT_FOUND');
    if (method === 'GET' && !m[2]) return ok(r);
    const ifMatch = h('If-Match');
    if (!ifMatch) return bad(428, 'PRECONDITION_REQUIRED');
    const want = Number(String(ifMatch).replace(/[^0-9]/g, ''));
    const input = body ? JSON.parse(body) : {};

    if (method === 'POST' && m[2] === '/actions/retry') {
      const key = h('Idempotency-Key');
      if (!key) return bad(400, 'IDEMPOTENCY_KEY_REQUIRED');
      const replay = replays.get(key);
      if (replay) return replay;
      if (want !== r.version) return bad(412, 'VERSION_CONFLICT', { currentVersion: r.version });
      if (!input.reason?.trim()) return bad(422, 'VALIDATION_ERROR', { errors: [{ field: 'reason', code: 'REASON_REQUIRED', message: '사유를 입력해주세요.' }] });
      if (!retryable(r)) return bad(409, 'INTEGRATION_NOT_RETRYABLE');
      r.status = 'PENDING';
      r.autoAttempts = 0;
      r.nextAttemptAt = NEXT_ATTEMPT;
      r.actionCode = null;
      r.actionDetail = null;
      touch(r);
      const res = ok(r);
      replays.set(key, res);
      return res;
    }
    if (method === 'PUT' && m[2] === '/mappings') {
      if (want !== r.version) return bad(412, 'VERSION_CONFLICT', { currentVersion: r.version });
      if (!mappable(r)) return bad(409, 'INTEGRATION_NOT_RETRYABLE');
      const errors = [];
      if (input.customer) {
        if (input.customer.erpCustomerId === 'C-TAKEN') errors.push({ field: 'customer.erpCustomerId', code: 'EXTERNAL_ID_ALREADY_LINKED', message: '이미 다른 고객에 연결된 ERP ID입니다.' });
      }
      (input.lines ?? []).forEach((l, i) => {
        if (!r.lines.some((x) => x.lineNo === l.lineNo)) errors.push({ field: `lines[${i}].lineNo`, code: 'INVALID_VALUE', message: '견적에 없는 행입니다.' });
        else if (l.erpItemId === 'ITM-TAKEN') errors.push({ field: `lines[${i}].erpItemId`, code: 'EXTERNAL_ID_ALREADY_LINKED', message: '이미 다른 품목에 연결된 ERP ID입니다.' });
      });
      if (errors.length) return bad(422, 'VALIDATION_ERROR', { errors });
      if (input.customer) {
        r.customerMapping = { erpCustomerId: input.customer.erpCustomerId };
        if (r.actionDetail) r.actionDetail = { ...r.actionDetail, items: r.actionDetail.items.filter((i) => i.target !== 'CUSTOMER') };
      }
      for (const l of input.lines ?? []) {
        const target = r.lines.find((x) => x.lineNo === l.lineNo);
        target.mapping = { lineNo: l.lineNo, erpItemId: l.erpItemId, erpUom: l.erpUom ?? null };
        if (r.actionDetail) r.actionDetail = { ...r.actionDetail, items: r.actionDetail.items.filter((i) => !(i.target === 'LINE' && i.lineNo === l.lineNo)) };
      }
      touch(r);
      return ok(r);
    }
    return bad(404, 'NOT_FOUND');
  }

  return { ...state, state, handle, detail, item, requestById: (id) => state.requests.find((r) => r.id === id) };
}
