/**
 * 개발 전용 폼 가짜 응답 계층 (FE-03e) — FE-03b·03c와 같은 방식(**fetch 대역**을 `createApiClient({ fetch })`에 넣는다).
 * 폼 예시(/dev/forms)·FE-03d 영업기회 상세의 `활동 기록`·`실패 처리`·`고객 수락 기록`·테스트가 함께 쓴다. 운영 빌드에는 들어가지 않는다.
 *
 * 흉내 내는 것(api-conventions §6~§8):
 *   POST /api/v1/opportunities/:id/actions/fail      실패 처리(견적 철회 사유 + 실패 사유를 한 번에) — If-Match + Idempotency-Key
 *   POST /api/v1/opportunities/:id/activities        활동 기록(생성) — Idempotency-Key
 *   POST /api/v1/quotations/:id/actions/accept       고객 수락 기록 — If-Match + Idempotency-Key
 *   POST /api/v1/leads/:id/actions/convert           Lead 전환 — If-Match + Idempotency-Key
 *   POST /api/v1/dev/quotation-lines                 품목 행 입력 예시(배열 경로 오류) — Idempotency-Key
 *   GET  /api/v1/dev/accounts?q= · /dev/contacts?q=  콤보박스 후보(비동기)
 * 멱등성: 같은 키의 두 번째 요청은 **최초 결과를 그대로**(`Idempotency-Replayed: true`) 돌려준다. 키가 다르면 새 요청으로 처리한다(= 두 번 저장됨 — 요청 기록에서 보인다).
 * 낙관적 잠금: 리소스마다 서버 버전을 갖는다(처음 7). `If-Match`가 다르면 412 + `currentVersion`.
 *
 * 시나리오(예시 화면의 `폼 응답 시나리오`): 정상 · 느린 응답 · 422 필드 오류 · 409 · 409 처리 중 · 412 · 네트워크 오류 · 응답 유실 · 500.
 */

export type FormScenario = 'normal' | 'slow' | 'validation' | 'conflict409' | 'inProgress409' | 'version412' | 'network' | 'lost' | 'error500';

export const FORM_SCENARIOS: readonly { value: FormScenario; label: string }[] = [
  { value: 'normal', label: '정상 (지연 0.4초)' },
  { value: 'slow', label: '느린 응답 (3초)' },
  { value: 'validation', label: '422 필드 오류 (필드 경로)' },
  { value: 'conflict409', label: '409 업무 규칙 충돌 (다음 조치)' },
  { value: 'inProgress409', label: '409 처리 중 (같은 키 다시 보내기)' },
  { value: 'version412', label: '412 다른 사용자가 먼저 수정' },
  { value: 'network', label: '네트워크 오류 (요청이 닿지 않음)' },
  { value: 'lost', label: '응답 유실 (처리됐지만 응답이 안 옴)' },
  { value: 'error500', label: '500 서버 오류' },
];

export interface FormLogEntry {
  seq: number;
  method: string;
  path: string;
  key: string | null;
  ifMatch: string | null;
  /** `200`·`422`·`412`… 또는 `응답 없음` */
  outcome: string;
  replayed: boolean;
}

export interface FakeFormOptions {
  initialScenario?: FormScenario;
  /** 기본 지연(ms). 테스트는 0 */
  baseDelay?: number;
  slowDelay?: number;
  /** 응답 직전에 기다릴 약속(테스트가 제출 중 상태를 붙잡을 때) */
  gate?: (req: { method: string; path: string; body: string | undefined }) => Promise<void> | void;
}

const HEX = '0123456789abcdef';
let traceSeq = 0;
function traceId(): string {
  traceSeq += 1;
  let s = '';
  let x = (traceSeq * 2654435761 + 12345) >>> 0;
  for (let i = 0; i < 32; i++) {
    s += HEX[(x + i * 7) % 16];
    x = (x * 1103515245 + 12345) >>> 0;
  }
  return s;
}

interface FieldErr {
  field: string;
  code: string;
  message: string;
}

function problem(status: number, code: string, detail: string | null, extra: Record<string, unknown> = {}): Response {
  const id = traceId();
  const body = {
    type: `https://chz-crm.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`,
    title: code,
    status,
    code,
    detail,
    traceId: id,
    errors: [],
    nextAction: null,
    related: [],
    ...extra,
  };
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': id } });
}

const validation = (errors: FieldErr[]) => problem(422, 'VALIDATION_ERROR', null, { errors, nextAction: 'FIX_FIELDS' });

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('aborted', 'AbortError'));
    });
  });
}

const FAIL_REASONS = ['PRICE', 'COMPETITOR', 'HOLD', 'MISMATCH', 'NO_RESPONSE', 'OTHER'];

/** 후보 데이터(가상) */
export const DEMO_ACCOUNTS = [
  { id: 'A-0102', label: '대성기계(주)', detail: 'A-0102 · 활성' },
  { id: 'A-0103', label: '대성기계 A', detail: 'A-0103 · 활성' },
  { id: 'A-0140', label: '세림전자', detail: 'A-0140 · 활성' },
  { id: 'A-0152', label: '한빛정밀', detail: 'A-0152 · 활성' },
  { id: 'A-0177', label: '동아물산', detail: 'A-0177 · 활성' },
  { id: 'A-0181', label: '미래모터스', detail: 'A-0181 · 활성' },
] as const;
export const DEMO_CONTACTS = [
  { id: 'C-01', label: '김도윤 부장', detail: '세림전자 · 010-0000-0101' },
  { id: 'C-02', label: '이서아 대리', detail: '세림전자 · 010-0000-0102' },
  { id: 'C-03', label: '박서연 과장', detail: '대성기계(주) · 010-0000-0103' },
] as const;

export function createFakeFormServer(options: FakeFormOptions = {}) {
  let current: FormScenario = options.initialScenario ?? 'normal';
  const baseDelay = options.baseDelay ?? 400;
  const log: FormLogEntry[] = [];
  const listeners = new Set<() => void>();
  const versions = new Map<string, number>();
  /** 키 → 최초 결과(멱등 재생) */
  const done = new Map<string, { status: number; body: string; etag?: string }>();
  const inProgressOnce = new Set<string>();
  const lostOnce = new Set<string>();
  let bumped = false;
  /** 저장된 건수(키가 다르면 두 번 저장된다) */
  const saved = { fail: 0, activity: 0, accept: 0, convert: 0, lines: 0 };
  const emit = () => listeners.forEach((l) => l());

  const record = (e: Omit<FormLogEntry, 'seq'>) => {
    log.push({ seq: log.length + 1, ...e });
    if (log.length > 30) log.shift();
    emit();
  };
  const versionOf = (res: string) => versions.get(res) ?? 7;

  const canned = (kind: string): Response => {
    if (current === 'conflict409') {
      if (kind === 'accept') {
        return problem(409, 'NOT_LATEST_REVISION', null, {
          nextAction: 'OPEN_LATEST',
          related: [{ type: 'quotation', id: 'Q-0098-r3', label: 'Q-0098 개정 3 (최신)' }],
        });
      }
      return problem(409, 'INVALID_STATE_TRANSITION', null, { nextAction: 'RELOAD' });
    }
    // validation
    switch (kind) {
      case 'fail':
        return validation([{ field: 'withdrawReason', code: 'REASON_REQUIRED', message: '견적 철회 사유를 구체적으로 입력해주세요.' }]);
      case 'activity':
        return validation([
          { field: 'subject', code: 'TOO_LONG', message: '제목은 100자 이하로 입력해주세요.' },
          { field: 'followUp.dueDate', code: 'OUT_OF_RANGE', message: '기한은 오늘 이후 날짜여야 합니다.' },
          { field: '', code: 'INVALID_VALUE', message: '같은 시각에 같은 제목의 활동이 이미 있습니다.' },
        ]);
      case 'accept':
        return validation([
          { field: 'evidenceRef', code: 'EVIDENCE_REF_REQUIRED', message: '증빙 문서 번호나 URL을 입력해주세요.' },
          { field: 'acceptedAt', code: 'ACCEPTED_AT_OUT_OF_RANGE', message: '발송 시각(11-27 10:00) 이후, 현재 이전이어야 합니다.' },
        ]);
      case 'convert':
        return validation([
          { field: 'account.name', code: 'REQUIRED', message: '고객사 이름을 입력해주세요.' },
          { field: 'opportunity.name', code: 'TOO_LONG', message: '기회명은 80자 이하로 입력해주세요.' },
        ]);
      default:
        return validation([
          { field: 'lines[0].quantity', code: 'DECIMAL_SCALE_EXCEEDED', message: '수량은 소수점 아래 4자리까지 입력할 수 있습니다.' },
          { field: 'lines[1].unitPrice', code: 'OUT_OF_RANGE', message: '단가는 0보다 커야 합니다.' },
          { field: 'lines', code: 'LINE_COUNT_EXCEEDED', message: '품목이 너무 많습니다.' },
        ]);
    }
  };

  /** 실제 서버가 하는 검증(시나리오와 무관) */
  const validate = (kind: string, body: Record<string, unknown>): FieldErr[] => {
    const errs: FieldErr[] = [];
    const blank = (v: unknown) => typeof v !== 'string' || v.trim() === '';
    if (kind === 'fail') {
      if (!FAIL_REASONS.includes(String(body.failReasonCode))) errs.push({ field: 'failReasonCode', code: 'INVALID_CHOICE', message: '실패 사유를 선택해주세요.' });
      if (body.failReasonCode === 'OTHER' && blank(body.failNote)) errs.push({ field: 'failNote', code: 'NOTE_REQUIRED', message: '기타 사유의 메모를 입력해주세요.' });
    } else if (kind === 'activity') {
      if (blank(body.subject)) errs.push({ field: 'subject', code: 'REQUIRED', message: '제목을 입력해주세요.' });
    } else if (kind === 'accept') {
      if (blank(body.evidenceRef)) errs.push({ field: 'evidenceRef', code: 'EVIDENCE_REF_REQUIRED', message: '증빙 문서 번호나 URL을 입력해주세요.' });
      const at = String(body.acceptedAt ?? '');
      if (at && (at < '2026-11-27T10:00' || at > '2026-12-01T23:59')) errs.push({ field: 'acceptedAt', code: 'ACCEPTED_AT_OUT_OF_RANGE', message: '발송 시각(2026-11-27 10:00) 이후, 현재 이전이어야 합니다.' });
    }
    return errs;
  };

  const handle = async (method: string, path: string, headers: Headers, rawBody: string | undefined): Promise<{ res: Response; replayed: boolean; lost: boolean }> => {
    const m = /^\/api\/v1\/(opportunities|quotations|leads)\/([^/]+)\/(actions\/(fail|accept|convert)|activities)$/.exec(path) ?? /^\/api\/v1\/(dev)\/(quotation-lines)$/.exec(path);
    if (!m || method !== 'POST') return { res: problem(404, 'NOT_FOUND', null), replayed: false, lost: false };
    const kind = m[4] ?? (m[3] === 'activities' ? 'activity' : 'lines');
    const resource = `${m[1]}/${m[2]}`;

    const key = headers.get('Idempotency-Key');
    if (!key) return { res: problem(400, 'IDEMPOTENCY_KEY_REQUIRED', null), replayed: false, lost: false };
    const needsVersion = kind === 'fail' || kind === 'accept' || kind === 'convert';
    const ifMatch = headers.get('If-Match');
    if (needsVersion && !ifMatch) return { res: problem(428, 'PRECONDITION_REQUIRED', null, { nextAction: 'RELOAD' }), replayed: false, lost: false };

    // 같은 키 = 최초 결과를 그대로
    const prior = done.get(key);
    if (prior) {
      return { res: new Response(prior.body, { status: prior.status, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': traceId(), 'Idempotency-Replayed': 'true', ...(prior.etag ? { ETag: prior.etag } : {}) } }), replayed: true, lost: false };
    }

    if (current === 'inProgress409' && !inProgressOnce.has(key)) {
      inProgressOnce.add(key);
      return { res: problem(409, 'IDEMPOTENCY_IN_PROGRESS', null, { nextAction: 'RETRY_LATER' }), replayed: false, lost: false };
    }
    if (current === 'error500') return { res: problem(500, 'INTERNAL_ERROR', null), replayed: false, lost: false };

    if (current === 'version412' && needsVersion && !bumped) {
      bumped = true;
      versions.set(resource, versionOf(resource) + 1); // 다른 사용자가 먼저 수정했다
    }
    if (needsVersion && ifMatch !== `"${versionOf(resource)}"`) {
      const v = versionOf(resource);
      return { res: problem(412, 'VERSION_CONFLICT', null, { currentVersion: v, nextAction: 'RELOAD' }), replayed: false, lost: false };
    }

    let body: Record<string, unknown>;
    try {
      body = JSON.parse(rawBody ?? '{}') as Record<string, unknown>;
    } catch {
      return { res: problem(400, 'MALFORMED_JSON', null), replayed: false, lost: false };
    }
    if (current === 'validation' || current === 'conflict409') return { res: canned(kind), replayed: false, lost: false };
    const errs = validate(kind, body);
    if (errs.length) return { res: validation(errs), replayed: false, lost: false };

    // 저장
    saved[kind as keyof typeof saved] += 1;
    if (needsVersion) versions.set(resource, versionOf(resource) + 1);
    const out = { id: `${kind}-${saved[kind as keyof typeof saved]}`, version: versionOf(resource), resource };
    const etag = needsVersion ? `"${versionOf(resource)}"` : undefined;
    const text = JSON.stringify(out);
    done.set(key, { status: kind === 'activity' || kind === 'lines' ? 201 : 200, body: text, etag });
    const res = new Response(text, { status: kind === 'activity' || kind === 'lines' ? 201 : 200, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': traceId(), ...(etag ? { ETag: etag } : {}) } });
    if (current === 'lost' && !lostOnce.has(key)) {
      lostOnce.add(key); // 처리는 됐지만 응답이 오지 않는다 — 같은 키로 다시 보내면 최초 결과가 온다
      return { res, replayed: false, lost: true };
    }
    return { res, replayed: false, lost: false };
  };

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://fake.invalid');
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? init.body : undefined;
    const key = headers.get('Idempotency-Key');
    const ifMatch = headers.get('If-Match');
    const sc = current;
    await wait(sc === 'slow' ? (options.slowDelay ?? 3000) : baseDelay, init?.signal);
    await options.gate?.({ method, path: url.pathname, body });

    const search = /^\/api\/v1\/dev\/(accounts|contacts)$/.exec(url.pathname);
    if (search && method === 'GET') {
      if (sc === 'network') throw new TypeError('Failed to fetch');
      if (sc === 'error500') return problem(500, 'INTERNAL_ERROR', null);
      const q = (url.searchParams.get('q') ?? '').trim();
      const src = search[1] === 'accounts' ? DEMO_ACCOUNTS : DEMO_CONTACTS;
      const items = src.filter((r) => !q || r.label.includes(q) || r.detail.includes(q));
      return new Response(JSON.stringify({ items }), { status: 200, headers: { 'Content-Type': 'application/json', 'X-Trace-Id': traceId() } });
    }

    if (sc === 'network') {
      record({ method, path: url.pathname, key, ifMatch, outcome: '응답 없음(요청이 닿지 않음)', replayed: false });
      throw new TypeError('Failed to fetch');
    }
    const r = await handle(method, url.pathname, headers, body);
    if (r.lost) {
      record({ method, path: url.pathname, key, ifMatch, outcome: '처리됨 · 응답 유실', replayed: false });
      throw new TypeError('Failed to fetch');
    }
    record({ method, path: url.pathname, key, ifMatch, outcome: String(r.res.status), replayed: r.replayed });
    return r.res;
  }) as typeof fetch;

  return {
    fetch: fetchImpl,
    log,
    saved,
    scenario: () => current,
    setScenario: (s: FormScenario) => {
      current = s;
      bumped = false;
      emit();
    },
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** 리소스의 서버 버전(처음 7) */
    versionOf,
    reset: () => {
      log.length = 0;
      done.clear();
      versions.clear();
      inProgressOnce.clear();
      lostOnce.clear();
      bumped = false;
      Object.keys(saved).forEach((k) => (saved[k as keyof typeof saved] = 0));
      emit();
    },
  };
}

export type FakeFormServer = ReturnType<typeof createFakeFormServer>;
