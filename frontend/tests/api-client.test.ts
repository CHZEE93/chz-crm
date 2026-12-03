/**
 * FE-03b 공통 API 클라이언트 — 기본 경로·쿠키·CSRF, If-Match 부착·누락 방지, 멱등 키 규칙,
 * 오류 변환 전 종류와 traceId 보존, 변경 요청 자동 재시도 없음.
 */
import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApiClient, isApiErrorOf, onSessionExpired, type ApiProblem, type Versioned } from '../src/api';
import { TRACE, fakeFetch, json, problem } from './helpers/fakeFetch';

const keys = () => {
  let n = 0;
  return () => `key-${++n}`;
};

function client(...replies: Parameters<typeof fakeFetch>) {
  const f = fakeFetch(...replies);
  const api = createApiClient({ fetch: f.fetch, getCsrfToken: () => 'csrf-1', newIdempotencyKey: keys(), onUnauthenticated: () => {} });
  return { api, calls: f.calls };
}

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('실패해야 하는데 성공했습니다');
}

describe('기본 요청', () => {
  it('기본 경로 /api/v1, 같은 출처 쿠키, Accept, GET에는 CSRF 없음', async () => {
    const { api, calls } = client(json({ status: 'ok', database: 'ok' }));
    const res = await api.get<{ status: string }>('/health');
    expect(res.data.status).toBe('ok');
    expect(res.traceId).toBe(TRACE);
    expect(calls[0]!.url).toBe('/api/v1/health');
    expect(calls[0]!.credentials).toBe('same-origin');
    expect(calls[0]!.headers.get('Accept')).toContain('application/problem+json');
    expect(calls[0]!.headers.has('X-CSRF-Token')).toBe(false);
  });

  it('상태 변경 요청에는 X-CSRF-Token, JSON 본문', async () => {
    const { api, calls } = client(json({ id: 'a', version: 4 }));
    await api.patch('/accounts/a', { version: 3 }, { name: 'x' });
    expect(calls[0]!.headers.get('X-CSRF-Token')).toBe('csrf-1');
    expect(calls[0]!.headers.get('Content-Type')).toBe('application/json');
    expect(calls[0]!.body).toBe('{"name":"x"}');
  });

  it('쿼리: 배열은 같은 키 반복, null·undefined는 생략', async () => {
    const { api, calls } = client(json({}));
    await api.get('/accounts', { query: { status: ['OPEN', 'WON'], q: undefined, x: null, page: 2 } });
    expect(calls[0]!.url).toBe('/api/v1/accounts?status=OPEN&status=WON&page=2');
  });

  it('단건 응답의 강한 ETag → version (본문 version보다 우선), 생성 응답의 Location', async () => {
    const { api } = client(json({ id: 'a', version: 1 }, 201, { ETag: '"7"', Location: '/api/v1/accounts/a' }));
    const res = await api.prepareCreate('/accounts', { name: 'a' }).send();
    expect(res.version).toBe(7);
    expect(res.etag).toBe('"7"');
    expect(res.location).toBe('/api/v1/accounts/a');
  });

  it('ETag가 없으면 본문 version', async () => {
    const { api } = client(json({ id: 'a', version: 5 }));
    expect((await api.get('/accounts/a')).version).toBe(5);
  });

  it('204·빈 본문 → data null', async () => {
    const { api } = client(new Response(null, { status: 204 }));
    expect((await api.post('/auth/logout', undefined)).data).toBeNull();
  });

  it('호출부 헤더로 If-Match·Idempotency-Key·CSRF를 넣을 수 없다(타입 + 실행 시 제거)', async () => {
    const { api, calls } = client(json({}));
    // @ts-expect-error If-Match는 예약 헤더
    await api.get('/x', { headers: { 'If-Match': '"1"', 'X-Custom': 'y' } });
    expect(calls[0]!.headers.has('If-Match')).toBe(false);
    expect(calls[0]!.headers.get('X-Custom')).toBe('y');
  });
});

describe('버전 → If-Match', () => {
  it('PATCH·PUT·행위에 If-Match: "<version>" (강한 형식)', async () => {
    const { api, calls } = client(json({ version: 4 }));
    const listItem = { id: 'q1', name: '세림전자', version: 3 };
    await api.patch('/accounts/q1', listItem, { name: 'a' });
    await api.put('/quotations/q1/revisions/2/lines', { version: 9 }, { lines: [] });
    await api.prepareAction('/leads/l1/actions/qualify', { version: 12 }).send();
    expect(calls.map((c) => c.headers.get('If-Match'))).toEqual(['"3"', '"9"', '"12"']);
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'PUT', 'POST']);
  });

  it('버전 없이는 변경 함수를 부를 수 없다(타입 오류) — 실행 시에도 보내기 전에 막는다', async () => {
    const { api, calls } = client(json({}));
    // @ts-expect-error 대상(version)이 없다
    expect(() => api.patch('/accounts/a', { name: 'x' })).toThrow(TypeError);
    // @ts-expect-error version 없는 객체는 Versioned가 아니다
    expect(() => api.patch('/accounts/a', { id: 'a' }, { name: 'x' })).toThrow(/version/);
    // @ts-expect-error version이 문자열
    expect(() => api.prepareAction('/leads/a/actions/qualify', { version: '3' })).toThrow(TypeError);
    const untyped = JSON.parse('{"version":null}') as Versioned; // 서버 값이 이상해도
    expect(() => api.put('/x', untyped, {})).toThrow(TypeError);
    expect(calls).toHaveLength(0);
  });

  it('PATCH·PUT에는 멱등 키를 보내지 않는다(키를 받지 않는 요청에 보내면 400)', async () => {
    const { api, calls } = client(json({}));
    await api.patch('/a/1', { version: 1 }, {});
    await api.put('/a/1', { version: 1 }, {});
    await api.post('/quotations/calculate', { lines: [] });
    expect(calls.every((c) => !c.headers.has('Idempotency-Key') )).toBe(true);
    expect(calls[2]!.headers.has('If-Match')).toBe(false);
  });
});

describe('멱등 키', () => {
  it('생성·행위 보내기마다 새 키', async () => {
    const { api, calls } = client(json({ version: 1 }, 201));
    await api.prepareCreate('/accounts', { name: 'a' }).send();
    await api.prepareCreate('/accounts', { name: 'a' }).send(); // 같은 본문이어도 새 "보내기"면 새 키
    await api.prepareAction('/leads/1/actions/convert', { version: 2 }, { x: 1 }).send();
    expect(calls.map((c) => c.headers.get('Idempotency-Key'))).toEqual(['key-1', 'key-2', 'key-3']);
  });

  it('응답을 받지 못한 같은 본문 재전송만 같은 키', async () => {
    const { api, calls } = client(new TypeError('Failed to fetch'), json({ id: 'l1', version: 3 }));
    const body = { accountId: 'a', amount: '1000.50' };
    const s = api.prepareAction('/leads/l1/actions/convert', { version: 2 }, body);
    const err = await failure(s.send());
    expect(err.kind).toBe('network');
    expect(s.canResend).toBe(true);
    body.amount = '9999'; // 원본 객체를 바꿔도 고정된 본문은 그대로
    await s.resend();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.headers.get('Idempotency-Key')).toBe(calls[0]!.headers.get('Idempotency-Key'));
    expect(calls[1]!.body).toBe(calls[0]!.body);
    expect(calls[1]!.body).toContain('"1000.50"');
    expect(calls[1]!.headers.get('If-Match')).toBe('"2"');
    expect(s.state).toBe('succeeded');
    expect(s.attempts).toBe(2);
  });

  it('본문이 바뀌면 새 Submission → 새 키 (서버가 응답한 실패는 같은 키 재전송 불가)', async () => {
    const { api, calls } = client(
      problem(422, 'VALIDATION_ERROR', { errors: [{ field: 'name', code: 'REQUIRED', message: '필수 항목입니다.' }] }),
      json({ version: 1 }, 201),
    );
    const first = api.prepareCreate('/accounts', { name: '' });
    await failure(first.send());
    expect(first.canResend).toBe(false);
    await expect(first.resend()).rejects.toThrow(/새 요청/);
    const fixed = api.prepareCreate('/accounts', { name: '세림전자' });
    await fixed.send();
    expect(calls.map((c) => c.headers.get('Idempotency-Key'))).toEqual(['key-1', 'key-2']);
  });

  it('409 IDEMPOTENCY_IN_PROGRESS·502~504 뒤에는 같은 키 재전송 허용', async () => {
    const { api, calls } = client(problem(409, 'IDEMPOTENCY_IN_PROGRESS', { nextAction: 'RETRY_LATER' }), new Response('bad gateway', { status: 502 }), json({}));
    const s = api.prepareAction('/quotations/q/revisions/1/actions/accept', { version: 5 }, { channel: 'EMAIL' });
    await failure(s.send());
    expect(s.canResend).toBe(true);
    await failure(s.resend());
    expect(s.canResend).toBe(true);
    await s.resend();
    expect(new Set(calls.map((c) => c.headers.get('Idempotency-Key')))).toEqual(new Set(['key-1']));
  });

  it('사용자가 중단한 요청(AbortError)도 응답을 받지 못한 것 — 같은 키 재전송 가능, ApiError로 바꾸지 않는다', async () => {
    const { api } = client(json({}));
    const ac = new AbortController();
    ac.abort();
    const s = api.prepareCreate('/tasks', { title: 't' });
    await expect(s.send(ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(s.canResend).toBe(true);
  });

  it('send는 한 번만(더블 클릭 방지), 성공 뒤에는 재전송 불가', async () => {
    const { api, calls } = client(json({}, 201));
    const s = api.prepareCreate('/tasks', { title: 't' });
    const p1 = s.send();
    await expect(s.send()).rejects.toThrow(/이미 보낸/);
    await p1;
    expect(s.canResend).toBe(false);
    await expect(s.resend()).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('변경 요청은 자동 재시도하지 않는다(네트워크 오류·503에도 fetch 1번)', async () => {
    for (const reply of [new TypeError('offline'), problem(503, 'SERVICE_UNAVAILABLE')]) {
      const { api, calls } = client(reply);
      await failure(api.prepareCreate('/tasks', {}).send());
      await failure(api.patch('/tasks/1', { version: 1 }, {}));
      expect(calls).toHaveLength(2);
    }
  });

  it('클라이언트 GET도 스스로 재시도하지 않는다(재시도는 TanStack Query 설정)', async () => {
    const { api, calls } = client(new TypeError('offline'), json({}));
    await failure(api.get('/x'));
    expect(calls).toHaveLength(1);
  });
});

describe('오류 변환', () => {
  type Case = [string, Response, ApiProblem['kind'], (p: ApiProblem) => void];
  const cases: Case[] = [
    ['400', problem(400, 'PAGE_SIZE_EXCEEDED', { errors: [{ field: 'pageSize', code: 'PAGE_SIZE_EXCEEDED', message: 'm' }] }), 'badRequest', (p) => expect(p.errors[0]!.code).toBe('PAGE_SIZE_EXCEEDED')],
    ['401', problem(401, 'UNAUTHENTICATED', { nextAction: 'LOGIN' }), 'unauthenticated', (p) => expect(p.nextAction).toBe('LOGIN')],
    ['403', problem(403, 'FORBIDDEN'), 'forbidden', () => {}],
    ['404', problem(404, 'NOT_FOUND'), 'notFound', (p) => expect(p.code).toBe('NOT_FOUND')],
    [
      '409',
      problem(409, 'OPEN_QUOTATION_EXISTS', { nextAction: 'WITHDRAW_QUOTATION', detail: '유효한 견적이 있습니다.', related: [{ type: 'quotation', id: 'q1', label: 'Q-2026-000123 v2' }] }),
      'conflict',
      (p) => {
        expect(p.code).toBe('OPEN_QUOTATION_EXISTS');
        expect(p.nextAction).toBe('WITHDRAW_QUOTATION');
        expect(p.related).toEqual([{ type: 'quotation', id: 'q1', label: 'Q-2026-000123 v2' }]);
      },
    ],
    ['412', problem(412, 'VERSION_CONFLICT', { nextAction: 'RELOAD', currentVersion: 8 }, { ETag: '"8"' }), 'versionConflict', (p) => p.kind === 'versionConflict' && expect(p.currentVersion).toBe(8)],
    ['412 null', problem(412, 'VERSION_CONFLICT', { currentVersion: null }), 'versionConflict', (p) => p.kind === 'versionConflict' && expect(p.currentVersion).toBeNull()],
    [
      '422',
      problem(422, 'VALIDATION_ERROR', {
        nextAction: 'FIX_FIELDS',
        errors: [
          { field: 'lines[0].quantity', code: 'DECIMAL_SCALE_EXCEEDED', message: '소수점 이하 4자리까지 입력할 수 있습니다.' },
          { field: 'expectedCloseDate', code: 'REQUIRED', message: '필수 항목입니다.' },
        ],
      }),
      'validation',
      (p) => expect(p.errors.map((e) => [e.field, e.code])).toEqual([['lines[0].quantity', 'DECIMAL_SCALE_EXCEEDED'], ['expectedCloseDate', 'REQUIRED']]),
    ],
    ['428', problem(428, 'PRECONDITION_REQUIRED', { nextAction: 'RELOAD' }), 'preconditionRequired', () => {}],
    ['429', problem(429, 'RATE_LIMITED'), 'rateLimited', () => {}],
    ['405', problem(405, 'METHOD_NOT_ALLOWED'), 'client', (p) => expect(p.status).toBe(405)],
    ['500', problem(500, 'INTERNAL_ERROR', { detail: '요청을 처리하지 못했습니다. 문의 시 요청 참조(traceId)를 알려 주세요.' }), 'server', (p) => expect(p.code).toBe('INTERNAL_ERROR')],
    ['503', problem(503, 'SERVICE_UNAVAILABLE'), 'server', (p) => expect(p.status).toBe(503)],
  ];

  it.each(cases)('%s → %s, traceId 보존', async (_n, res, kind, check) => {
    const { api } = client(res);
    const err = await failure(api.patch('/x/1', { version: 1 }, {}));
    expect(err.kind).toBe(kind);
    expect(err.traceId).toBe(TRACE);
    expect(err.request).toEqual({ method: 'PATCH', url: '/api/v1/x/1' });
    check(err.problem);
  });

  it('네트워크 오류 → network(상태 없음, 원인 보존)', async () => {
    const cause = new TypeError('Failed to fetch');
    const { api } = client(cause);
    const err = await failure(api.get('/x'));
    expect(err.problem).toMatchObject({ kind: 'network', status: null, traceId: null });
    expect(err.problem.kind === 'network' && err.problem.cause).toBe(cause);
  });

  it('problem+json이 아닌 응답(프록시 HTML 502) → nonProblem, 헤더의 X-Trace-Id 보존', async () => {
    const { api } = client(new Response('<html>Bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html', 'X-Trace-Id': 'abc' } }));
    const err = await failure(api.get('/x'));
    expect(err.problem).toMatchObject({ kind: 'nonProblem', status: 502, traceId: 'abc', code: null });
  });

  it('problem+json이라고 했지만 본문이 깨짐 → nonProblem', async () => {
    const { api } = client(new Response('{oops', { status: 500, headers: { 'Content-Type': 'application/problem+json' } }));
    expect((await failure(api.get('/x'))).kind).toBe('nonProblem');
  });

  it('성공 응답 본문이 JSON이 아님 → nonProblem', async () => {
    const { api } = client(new Response('<html>', { status: 200, headers: { 'X-Trace-Id': 't1' } }));
    expect((await failure(api.get('/x'))).problem).toMatchObject({ kind: 'nonProblem', status: 200, traceId: 't1' });
  });

  it('본문 traceId가 없으면 응답 헤더 X-Trace-Id', async () => {
    const { api } = client(problem(404, 'NOT_FOUND', { traceId: undefined as unknown as string }, { 'X-Trace-Id': 'from-header' }));
    expect((await failure(api.get('/x'))).traceId).toBe('from-header');
  });

  it('필드가 빠진 problem도 깨지지 않는다(errors·related 빈 배열)', async () => {
    const res = new Response(JSON.stringify({ status: 409, code: 'SOMETHING_NEW' }), { status: 409, headers: { 'Content-Type': 'application/problem+json; charset=utf-8' } });
    const { api } = client(res);
    const err = await failure(api.get('/x'));
    expect(err.problem).toMatchObject({ kind: 'conflict', code: 'SOMETHING_NEW', errors: [], related: [], nextAction: null, detail: null });
  });

  it('isApiErrorOf로 좁히기', async () => {
    const { api } = client(problem(412, 'VERSION_CONFLICT', { currentVersion: 2 }));
    const err = await failure(api.get('/x'));
    expect(isApiErrorOf(err, 'versionConflict') && err.problem.currentVersion).toBe(2);
    expect(isApiErrorOf(err, 'conflict')).toBe(false);
  });

  it('401 → 세션 만료 신호(기본 구독 경로) — 요청은 그대로 실패', async () => {
    const f = fakeFetch(problem(401, 'UNAUTHENTICATED', { nextAction: 'LOGIN' }));
    const api = createApiClient({ fetch: f.fetch });
    const seen = vi.fn();
    const off = onSessionExpired(seen);
    const err = await failure(api.get('/accounts'));
    off();
    expect(err.kind).toBe('unauthenticated');
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0]![0]).toBe(err);
    await failure(api.get('/accounts'));
    expect(seen).toHaveBeenCalledTimes(1); // 해제 후에는 받지 않는다
  });
});
