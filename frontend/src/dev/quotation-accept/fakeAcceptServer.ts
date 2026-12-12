/**
 * 견적 수락 가짜 응답 계층 — **개발 전용**(V6-FE-c). `fetch` 대역으로 수락 POST·개정 단건·담당자 조회·견적 목록(영업기회 필터)을
 * 계약(backend/openapi/openapi.json, Backend C-10 계약 커밋 ad6bcaa)대로 흉내 낸다. **실서버 대조 아님** — 수락 핸들러는 ad6bcaa 시점에 미구현(500)이다.
 *
 * 흉내 내는 것: Idempotency-Key 필수(400 IDEMPOTENCY_KEY_REQUIRED) · 같은 키·같은 요청은 첫 결과 재생 · 같은 키·다른 요청 422 IDEMPOTENCY_KEY_REUSED ·
 * If-Match(428·412) · SENT가 아니면 409 INVALID_STATE_TRANSITION · 이미 수락됨(같은 입력 → 200 첫 결과, 다른 입력 → 409 ALREADY_ACCEPTED) ·
 * 422 errors[] 한 번에(contactId INVALID_CHOICE · channelNote REQUIRED · customerAcceptedAt ACCEPTED_AT_OUT_OF_RANGE · evidenceRef EVIDENCE_REF_REQUIRED/INVALID_FORMAT) ·
 * 수락 뒤 `integration`(PENDING) · `quotation.evidence.read` 없으면 acceptanceEvidenceRef null.
 * 시나리오(`setScenario`): normal · lostResponse(서버는 처리하지만 응답을 못 받음 — 같은 키 재전송은 첫 결과를 받는다) · expired(409 QUOTATION_EXPIRED) · notLatest · invalidState · alreadyAccepted(다른 사람이 먼저 수락).
 * **서버 시각은 고정**(`SERVER_NOW`) — 현재 날짜에 의존하지 않는다. 가상 데이터만 쓴다.
 */
import type { AvailableAction, IntegrationSummary, QuotationRevisionDetail } from '../../api/generated';

export const SERVER_NOW = '2026-11-29T06:00:00.000Z'; // 15:00 KST
export const SENT_AT = '2026-11-27T01:00:00.000Z'; // 10:00 KST
export const QUOTATION_ID = 'q-0098';
export const OPPORTUNITY_ID = 'op-0412';
export const ACCOUNT = { id: 'ac-1', name: '세림전자' };
export const CONTACTS = [
  { id: 'ct-1', name: '김도윤', jobTitle: '부장' },
  { id: 'ct-2', name: '박서연', jobTitle: '과장' },
];
const REPRESENTATIVE = { id: 'u-eunsol', name: '지은솔' };
const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

export type AcceptScenario = 'normal' | 'lostResponse' | 'expired' | 'notLatest' | 'invalidState' | 'alreadyAccepted';
export const ACCEPT_SCENARIOS: ReadonlyArray<{ value: AcceptScenario; label: string }> = [
  { value: 'normal', label: '정상' },
  { value: 'lostResponse', label: '응답 유실(처리는 됨)' },
  { value: 'expired', label: '409 유효기한 경과' },
  { value: 'notLatest', label: '409 최신 개정 아님' },
  { value: 'invalidState', label: '409 상태 변경됨' },
  { value: 'alreadyAccepted', label: '409 이미 수락됨' },
];

export interface AcceptLogEntry {
  method: string;
  path: string;
  key: string | null;
  ifMatch: string | null;
  /** 본문(시험이 입력 전달을 검사한다. 화면에는 보이지 않는다) */
  body: Record<string, unknown> | null;
  status: number | 'network';
}

export interface FakeAcceptServer {
  fetch: typeof fetch;
  log: AcceptLogEntry[];
  revision: () => QuotationRevisionDetail;
  setScenario: (s: AcceptScenario) => void;
  scenario: () => AcceptScenario;
  /** 다음 수락 POST(If-Match 통과 뒤)에 이 응답을 준다 — 서버가 실제로는 만들기 어려운 오류 조합(422 네 필드 동시 등) 시험용 */
  forceNext: (status: number, body: unknown) => void;
  /** 수락 뒤 ERP 요청 상태를 바꾼다(화면 점검용) */
  setIntegration: (i: IntegrationSummary | null) => void;
  integration: () => IntegrationSummary | null;
  reset: () => void;
  /** 수락 POST를 받은 횟수(처리된 것 = 상태를 바꾼 것은 `accepted`) */
  posts: () => AcceptLogEntry[];
  subscribe: (fn: () => void) => () => void;
}

export interface FakeAcceptOptions {
  scenario?: AcceptScenario;
  /** `quotation.evidence.read` 권한 — 없으면 증빙 참조가 null로 온다 */
  canReadEvidence?: boolean;
  /** 응답 지연(ms) — 이중 제출·진행 표시 확인용 */
  latencyMs?: number;
}

const available = (status: string, accepted: boolean): AvailableAction[] => [
  { action: 'accept', enabled: status === 'SENT' && !accepted, reasonCode: status === 'SENT' ? null : 'INVALID_STATE_TRANSITION' },
];

function seedRevision(): QuotationRevisionDetail {
  return {
    id: 'rev-0098-2',
    quotationId: QUOTATION_ID,
    quoteNumber: 'Q-0098',
    revisionNo: 2,
    isLatest: true,
    status: 'SENT',
    effectiveStatus: 'SENT',
    version: 5,
    currency: 'KRW',
    subtotal: '76000000',
    taxTotal: '7600000',
    grandTotal: '83600000',
    validUntil: '2026-12-15',
    expiresAt: '2026-12-15T14:59:59.000Z',
    sentAt: SENT_AT,
    sentChannel: 'EMAIL',
    sentRecordedBy: REPRESENTATIVE,
    availableActions: available('SENT', false),
    acceptanceChannel: null,
    acceptanceChannelNote: null,
    acceptanceEvidenceRef: null,
    acceptedContact: null,
    acceptedRecordedAt: null,
    acceptedRecordedBy: null,
    customerAcceptedAt: null,
    lines: [],
    statusHistory: [],
  } as unknown as QuotationRevisionDetail;
}

export const problemBody = (status: number, code: string, extra: Record<string, unknown> = {}) => ({
  type: `https://chz-crm.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`,
  title: 'T',
  status,
  code,
  detail: null,
  traceId: TRACE,
  errors: [],
  related: [],
  nextAction: null,
  ...extra,
});

export function createFakeAcceptServer(options: FakeAcceptOptions = {}): FakeAcceptServer {
  const canReadEvidence = options.canReadEvidence ?? true;
  let scenario: AcceptScenario = options.scenario ?? 'normal';
  let rev = seedRevision();
  let integration: IntegrationSummary | null = null;
  const log: AcceptLogEntry[] = [];
  /** 멱등 키 → 첫 결과 */
  const byKey = new Map<string, { fingerprint: string; status: number; body: unknown }>();
  /** 수락 입력(정규화) — 같은 입력의 재요청은 첫 결과 */
  let acceptedFingerprint: string | null = null;
  let lostOnce = new Set<string>();
  let forced: { status: number; body: unknown } | null = null;
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());

  const view = (): QuotationRevisionDetail => (canReadEvidence ? rev : { ...rev, acceptanceEvidenceRef: null });
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': status >= 400 ? 'application/problem+json' : 'application/json', 'X-Trace-Id': TRACE, ...headers } });

  function validate(b: Record<string, unknown>) {
    const errors: Array<{ field: string; code: string; message: string }> = [];
    const contact = CONTACTS.find((c) => c.id === b.contactId);
    if (!contact) errors.push({ field: 'contactId', code: 'INVALID_CHOICE', message: 'invalid contact' });
    if (b.channel === 'OTHER' && !String(b.channelNote ?? '').trim()) errors.push({ field: 'channelNote', code: 'REQUIRED', message: 'note required' });
    const at = Date.parse(String(b.customerAcceptedAt ?? ''));
    if (Number.isNaN(at) || at < Date.parse(SENT_AT) || at > Date.parse(SERVER_NOW)) errors.push({ field: 'customerAcceptedAt', code: 'ACCEPTED_AT_OUT_OF_RANGE', message: 'out of range' });
    const ref = String(b.evidenceRef ?? '');
    if (!ref.trim()) errors.push({ field: 'evidenceRef', code: 'EVIDENCE_REF_REQUIRED', message: 'evidence required' });
    // eslint-disable-next-line no-control-regex
    else if (/[\u0000-\u001f\u007f]/.test(ref.trim()) || (/^https?:/i.test(ref.trim()) && !/^https?:\/\/[^\s/]+/i.test(ref.trim()))) errors.push({ field: 'evidenceRef', code: 'INVALID_FORMAT', message: 'bad format' });
    return { errors, contact };
  }

  const fingerprintOf = (b: Record<string, unknown>) =>
    JSON.stringify({ c: b.contactId, ch: b.channel, n: b.channel === 'OTHER' ? String(b.channelNote ?? '').trim() : null, at: Date.parse(String(b.customerAcceptedAt)), e: String(b.evidenceRef ?? '').trim() });

  async function handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input), 'http://fake.invalid');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    const entry: AcceptLogEntry = { method, path, key: headers.get('Idempotency-Key'), ifMatch: headers.get('If-Match'), body, status: 0 };
    const done = (res: Response) => {
      entry.status = res.status;
      if (method === 'POST') {
        log.push(entry);
        emit();
      }
      return res;
    };
    if (options.latencyMs) await new Promise((r) => setTimeout(r, options.latencyMs));

    if (method === 'GET' && path === '/contacts') return json(200, { items: CONTACTS.map((c) => ({ ...c, accessLevel: 'FULL', status: 'ACTIVE', accountId: ACCOUNT.id })), page: 1, pageSize: 100, total: CONTACTS.length });
    if (method === 'GET' && path === '/quotations')
      return json(200, { items: url.searchParams.get('opportunityId') === OPPORTUNITY_ID ? [{ id: QUOTATION_ID, quoteNumber: rev.quoteNumber, latestRevisionNo: rev.revisionNo, effectiveStatus: rev.effectiveStatus }] : [], page: 1, pageSize: 2, total: 1 });
    const rm = /^\/quotations\/([^/]+)\/revisions\/(\d+)(\/actions\/accept)?$/.exec(path);
    if (!rm || rm[1] !== QUOTATION_ID || Number(rm[2]) !== rev.revisionNo) return json(404, problemBody(404, 'NOT_FOUND'));
    if (method === 'GET' && !rm[3]) return json(200, view(), { ETag: `"${rev.version}"` });
    if (method !== 'POST' || !rm[3] || !body) return json(405, problemBody(405, 'METHOD_NOT_ALLOWED'));

    const key = entry.key;
    if (!key) return done(json(400, problemBody(400, 'IDEMPOTENCY_KEY_REQUIRED')));
    const fp = JSON.stringify(body);
    const prior = byKey.get(key);
    if (prior) {
      if (prior.fingerprint !== fp) return done(json(422, problemBody(422, 'IDEMPOTENCY_KEY_REUSED')));
      return done(json(prior.status, prior.body, prior.status < 400 ? { ETag: `"${rev.version}"` } : {}));
    }
    const answer = (status: number, resBody: unknown, headers: Record<string, string> = {}) => {
      byKey.set(key, { fingerprint: fp, status, body: resBody });
      return done(json(status, resBody, headers));
    };

    if (!entry.ifMatch) return done(json(428, problemBody(428, 'PRECONDITION_REQUIRED')));
    if (entry.ifMatch !== `"${rev.version}"`) return done(json(412, problemBody(412, 'VERSION_CONFLICT', { currentVersion: rev.version, nextAction: 'RELOAD' })));
    if (forced) {
      const f = forced;
      forced = null;
      return answer(f.status, f.body);
    }
    if (scenario === 'expired') return answer(409, problemBody(409, 'QUOTATION_EXPIRED', { nextAction: 'REVISE' }));
    if (scenario === 'notLatest') return answer(409, problemBody(409, 'NOT_LATEST_REVISION', { nextAction: 'OPEN_LATEST' }));
    if (scenario === 'invalidState') return answer(409, problemBody(409, 'INVALID_STATE_TRANSITION', { nextAction: 'RELOAD' }));
    if (scenario === 'alreadyAccepted') return answer(409, problemBody(409, 'ALREADY_ACCEPTED', { nextAction: 'RELOAD', related: [{ type: 'quotation', id: QUOTATION_ID, label: 'Q-0098' }] }));
    if (rev.status === 'ACCEPTED') {
      return fingerprintOf(body) === acceptedFingerprint ? answer(200, view(), { ETag: `"${rev.version}"` }) : answer(409, problemBody(409, 'ALREADY_ACCEPTED', { nextAction: 'RELOAD' }));
    }
    if (rev.status !== 'SENT') return answer(409, problemBody(409, 'INVALID_STATE_TRANSITION', { nextAction: 'RELOAD' }));

    const { errors, contact } = validate(body);
    if (errors.length) return answer(422, problemBody(422, 'VALIDATION_ERROR', { errors, nextAction: 'FIX_FIELDS' }));

    // 처리 — 응답 유실 시나리오는 상태를 바꾸고도 응답을 돌려주지 않는다(같은 키 재전송은 첫 결과)
    rev = {
      ...rev,
      status: 'ACCEPTED',
      effectiveStatus: 'ACCEPTED',
      version: rev.version + 1,
      acceptedContact: contact ? { id: contact.id, name: contact.name } : null,
      acceptanceChannel: body.channel as QuotationRevisionDetail['acceptanceChannel'],
      acceptanceChannelNote: body.channel === 'OTHER' ? String(body.channelNote ?? '').trim() : null,
      customerAcceptedAt: String(body.customerAcceptedAt),
      acceptedRecordedAt: SERVER_NOW,
      acceptedRecordedBy: REPRESENTATIVE,
      acceptanceEvidenceRef: String(body.evidenceRef ?? '').trim(),
      availableActions: available('ACCEPTED', true),
    };
    acceptedFingerprint = fingerprintOf(body);
    integration = { requestId: 'dev-request-0001', status: 'PENDING', actionCode: null, externalOrderRef: null, isMock: false };
    byKey.set(key, { fingerprint: fp, status: 200, body: view() });
    if (scenario === 'lostResponse' && !lostOnce.has(key)) {
      lostOnce.add(key);
      entry.status = 'network';
      log.push(entry);
      emit();
      throw new TypeError('network lost');
    }
    return done(json(200, view(), { ETag: `"${rev.version}"` }));
  }

  return {
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => handle(input, init)) as typeof fetch,
    log,
    revision: view,
    setScenario: (s) => {
      scenario = s;
      emit();
    },
    scenario: () => scenario,
    forceNext: (status, body) => {
      forced = { status, body };
    },
    setIntegration: (i) => {
      integration = i;
      emit();
    },
    integration: () => integration,
    reset: () => {
      rev = seedRevision();
      integration = null;
      acceptedFingerprint = null;
      byKey.clear();
      lostOnce = new Set();
      forced = null;
      log.length = 0;
      emit();
    },
    posts: () => log.filter((e) => e.method === 'POST'),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
