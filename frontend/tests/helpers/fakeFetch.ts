/**
 * fetch 대역 (FE-03b). 백엔드 없이 클라이언트를 시험한다.
 * 요청을 기록하고, 등록한 응답을 순서대로 돌려준다. 응답 자리에 Error를 넣으면 네트워크 오류처럼 throw.
 */
export interface Recorded {
  url: string;
  method: string;
  headers: Headers;
  body: string | undefined;
  credentials: RequestCredentials | undefined;
}

export type Reply = Response | Error | ((req: Recorded) => Response | Promise<Response>);

export const TRACE = '4bf92f3577b34da6a3ce929d0e0e4736';

export function fakeFetch(...replies: Reply[]) {
  const calls: Recorded[] = [];
  const queue = [...replies];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req: Recorded = {
      url: String(input),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? init.body : undefined,
      credentials: init?.credentials,
    };
    calls.push(req);
    if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (next === undefined) throw new Error('fakeFetch: 등록된 응답이 없습니다');
    if (next instanceof Error) throw next;
    const res = typeof next === 'function' ? await next(req) : next.clone();
    return res;
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Trace-Id': TRACE, ...headers },
  });
}

/** 백엔드 오류 본문과 같은 형태(api §6: 필드 항상 포함) */
export function problem(
  status: number,
  code: string,
  extra: Partial<{ detail: string | null; nextAction: string | null; errors: unknown[]; related: unknown[]; traceId: string; [k: string]: unknown }> = {},
  headers: Record<string, string> = {},
): Response {
  const body = {
    type: `https://chz-crm.invalid/problems/${code.toLowerCase().replace(/_/g, '-')}`,
    title: 'T',
    status,
    code,
    detail: null,
    traceId: TRACE,
    errors: [],
    nextAction: null,
    related: [],
    ...extra,
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json', 'X-Trace-Id': body.traceId as string, ...headers },
  });
}
