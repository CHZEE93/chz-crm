/**
 * 공통 API 클라이언트 (api-conventions §1·§7·§8·§9, FE-03b).
 *
 * - 기본 경로 `/api/v1`, 같은 출처, 쿠키 포함(`credentials: 'same-origin'`), 상태 변경 요청에 `X-CSRF-Token`.
 * - **버전 → `If-Match`**: `patch`·`put`·`prepareAction`은 `Versioned`(= `{ version: number }`: 단건 응답 본문,
 *   목록 항목)를 필수 인자로 받는다. 버전 없이 부를 수 있는 변경 함수는 없고, `If-Match`를
 *   직접 넣을 수 있는 헤더 자리도 없다(`SafeHeaders`).
 * - **멱등 키**: 생성·행위 POST는 `prepareCreate`/`prepareAction`이 만든 `Submission`(보내기 한 번)으로만 보낸다.
 *   `Submission`은 만들 때 새 키를 하나 정하고 본문을 문자열로 고정한다 → 본문이 바뀌면 새 `Submission`(새 키)일 수밖에
 *   없다. 같은 키 재전송(`resend`)은 응답을 받지 못했을 때(네트워크 오류·중단·게이트웨이 502~504)와
 *   서버가 같은 키로 다시 시도하라고 한 409 `IDEMPOTENCY_IN_PROGRESS`일 때만 허용한다.
 * - 자동 재시도는 하지 않는다. 조회 재시도는 TanStack Query 설정(query.ts `shouldRetryQuery`)이 GET에만 한다.
 * - 실패는 모두 `ApiError`(problem.ts). 401이면 세션 만료 신호(session.ts)를 낸다.
 */
import { buildSearchParams, type QueryInput } from './list';
import {
  ApiError,
  TRACE_HEADER,
  errorFromResponse,
  networkProblem,
  nonProblem,
  type RequestInfo,
} from './problem';
import { notifySessionExpired } from './session';

export const API_BASE = '/api/v1';
export const IF_MATCH = 'If-Match';
export const IDEMPOTENCY_KEY = 'Idempotency-Key';
export const CSRF_HEADER = 'X-CSRF-Token';

/** 낙관적 잠금 버전을 가진 것: 단건 응답 본문, 목록 항목(api §4 목록 항목에도 version) */
export interface Versioned {
  readonly version: number;
}

/** 클라이언트가 직접 관리하는 헤더는 호출부에서 넣을 수 없다 */
type ReservedHeader = 'If-Match' | 'if-match' | 'Idempotency-Key' | 'idempotency-key' | 'X-CSRF-Token' | 'x-csrf-token';
export type SafeHeaders = Record<string, string> & { [K in ReservedHeader]?: never };

export interface RequestOptions {
  query?: QueryInput;
  signal?: AbortSignal;
  headers?: SafeHeaders;
}

export interface ApiResponse<T> {
  data: T;
  status: number;
  /** `ETag: "<n>"`의 n, 없으면 본문 `version`, 둘 다 없으면 null */
  version: number | null;
  etag: string | null;
  traceId: string | null;
  location: string | null;
  headers: Headers;
}

export interface ApiClientOptions {
  baseUrl?: string;
  /** 테스트에서 fetch 대역을 넣는다 */
  fetch?: typeof fetch;
  /** CSRF 토큰(FE-04가 `/auth/me` 응답에서 채운다). 없으면 헤더를 넣지 않는다 → 서버 403 CSRF_FAILED */
  getCsrfToken?: () => string | null | undefined;
  newIdempotencyKey?: () => string;
  /** 401을 받았을 때(기본: session.ts 신호) */
  onUnauthenticated?: (error: ApiError) => void;
}

const ETAG_RE = /^(?:W\/)?"([0-9]{1,10})"$/;

/** `ETag` 값 → 버전 정수. 형식이 다르면 null */
export function versionFromEtag(etag: string | null): number | null {
  const m = etag ? ETAG_RE.exec(etag.trim()) : null;
  return m ? Number(m[1]) : null;
}

/** `If-Match` 값(강한 형식 `"3"`) */
export function ifMatchValue(target: Versioned): string {
  const v = (target as { version?: unknown } | null | undefined)?.version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    throw new TypeError(`If-Match에 쓸 version이 없습니다(받은 값: ${String(v)}). 단건 응답이나 목록 항목의 version을 넘기세요.`);
  }
  return `"${v}"`;
}

/** 같은 키 재전송이 허용되는 마지막 결과 */
function allowsSameKeyResend(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true; // 중단(AbortError) 등 응답을 받지 못함
  const p = e.problem;
  if (p.kind === 'network') return true;
  if (p.kind === 'conflict' && p.code === 'IDEMPOTENCY_IN_PROGRESS') return true;
  return p.status === 502 || p.status === 503 || p.status === 504;
}

export type SubmissionState = 'ready' | 'sending' | 'succeeded' | 'failed';

/**
 * "보내기" 한 번. 키와 본문이 묶여 있다.
 *
 * ```ts
 * const s = api.prepareAction(`/leads/${id}/actions/convert`, lead, input); // 새 키
 * try { await s.send() } catch (e) { if (s.canResend) showRetry(() => s.resend()) }  // 같은 키·같은 본문
 * // 입력을 고쳤으면: api.prepareAction(...) 으로 새 Submission(새 키)
 * ```
 */
export class Submission<T> {
  readonly key: string;
  readonly method: 'POST';
  readonly path: string;
  /** 고정된 본문(JSON 문자열) */
  readonly body: string | undefined;
  readonly ifMatch: string | null;
  private _state: SubmissionState = 'ready';
  private _canResend = false;
  private _attempts = 0;
  private readonly exec: (s: Submission<T>, signal?: AbortSignal) => Promise<ApiResponse<T>>;

  /** @internal ApiClient.prepareCreate / prepareAction 으로 만든다 */
  constructor(
    init: { key: string; path: string; body: string | undefined; ifMatch: string | null },
    exec: (s: Submission<T>, signal?: AbortSignal) => Promise<ApiResponse<T>>,
  ) {
    this.key = init.key;
    this.method = 'POST';
    this.path = init.path;
    this.body = init.body;
    this.ifMatch = init.ifMatch;
    this.exec = exec;
  }

  get state(): SubmissionState {
    return this._state;
  }
  /** 보낸 횟수(첫 전송 + 재전송) */
  get attempts(): number {
    return this._attempts;
  }
  /** 같은 키로 다시 보낼 수 있는지(응답 유실·처리 중 응답일 때만) */
  get canResend(): boolean {
    return this._state === 'failed' && this._canResend;
  }

  /** 첫 전송. 한 번만 부를 수 있다 */
  send(signal?: AbortSignal): Promise<ApiResponse<T>> {
    if (this._state !== 'ready') {
      return Promise.reject(new Error(`이미 보낸 요청입니다(state=${this._state}). 재전송은 resend(), 내용이 바뀌었으면 새로 prepare 하세요.`));
    }
    return this.run(signal);
  }

  /** 같은 키·같은 본문 재전송. 응답을 받지 못했거나 409 IDEMPOTENCY_IN_PROGRESS 뒤에만 */
  resend(signal?: AbortSignal): Promise<ApiResponse<T>> {
    if (!this.canResend) {
      return Promise.reject(
        new Error(
          `같은 멱등 키로 다시 보낼 수 없습니다(state=${this._state}). 서버가 응답한 요청은 입력을 고쳐 새 요청(새 키)으로 보내세요.`,
        ),
      );
    }
    return this.run(signal);
  }

  private async run(signal?: AbortSignal): Promise<ApiResponse<T>> {
    this._state = 'sending';
    this._attempts += 1;
    try {
      const res = await this.exec(this, signal);
      this._state = 'succeeded';
      this._canResend = false;
      return res;
    } catch (e) {
      this._state = 'failed';
      this._canResend = allowsSameKeyResend(e);
      throw e;
    }
  }
}

function defaultKey(): string {
  return globalThis.crypto.randomUUID();
}

export class ApiClient {
  readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly getCsrfToken: () => string | null | undefined;
  private readonly newKey: () => string;
  private readonly onUnauthenticated: (e: ApiError) => void;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? API_BASE).replace(/\/+$/, '');
    // fetch를 바로 저장하면 브라우저에서 this 바인딩 오류(Illegal invocation)가 난다
    this.fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.getCsrfToken = options.getCsrfToken ?? (() => null);
    this.newKey = options.newIdempotencyKey ?? defaultKey;
    this.onUnauthenticated = options.onUnauthenticated ?? notifySessionExpired;
  }

  /** 조회. 자동 재시도 없음(TanStack Query가 GET에만 재시도) */
  get<T>(path: string, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    return this.request<T>('GET', path, { ...options });
  }

  /** 부분 수정 — `If-Match` 필수(버전 없이는 부를 수 없다). 멱등 키는 보내지 않는다(받지 않는 요청에 보내면 400) */
  patch<T>(path: string, target: Versioned, body: unknown, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    return this.request<T>('PATCH', path, { ...options, body: JSON.stringify(body), ifMatch: ifMatchValue(target) });
  }

  /** 일괄 교체(견적 라인 `PUT …/lines`) — `If-Match` 필수 */
  put<T>(path: string, target: Versioned, body: unknown, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    return this.request<T>('PUT', path, { ...options, body: JSON.stringify(body), ifMatch: ifMatchValue(target) });
  }

  /** 삭제(공통 코드 값) — `If-Match` 필수, 응답 204(본문 없음) */
  delete(path: string, target: Versioned, options: RequestOptions = {}): Promise<ApiResponse<null>> {
    return this.request<null>('DELETE', path, { ...options, ifMatch: ifMatchValue(target) });
  }

  /**
   * 키도 버전도 없는 POST: 저장하지 않는 계산(`/quotations/calculate`), 로그인·로그아웃 등.
   * 생성·행위에는 쓰지 않는다 — `prepareCreate`/`prepareAction`.
   */
  post<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<ApiResponse<T>> {
    return this.request<T>('POST', path, { ...options, body: body === undefined ? undefined : JSON.stringify(body) });
  }

  /** 생성 POST 한 번(새 멱등 키). 응답 201 + Location + ETag */
  prepareCreate<T>(path: string, body: unknown, options: Omit<RequestOptions, 'signal'> = {}): Submission<T> {
    return this.submission<T>(path, body, null, options);
  }

  /** 행위 POST 한 번(`/{resource}/{id}/actions/{verb}`) — `If-Match` 필수 + 새 멱등 키 */
  prepareAction<T>(path: string, target: Versioned, body?: unknown, options: Omit<RequestOptions, 'signal'> = {}): Submission<T> {
    return this.submission<T>(path, body, ifMatchValue(target), options);
  }

  private submission<T>(path: string, body: unknown, ifMatch: string | null, options: Omit<RequestOptions, 'signal'>): Submission<T> {
    const key = this.newKey();
    const frozen = body === undefined ? undefined : JSON.stringify(body);
    return new Submission<T>({ key, path, body: frozen, ifMatch }, (s, signal) =>
      this.request<T>('POST', s.path, { ...options, signal, body: s.body, ifMatch: s.ifMatch, idempotencyKey: s.key }),
    );
  }

  url(path: string, query?: QueryInput): string {
    if (!path.startsWith('/')) throw new TypeError(`경로는 '/'로 시작해야 합니다: ${path}`);
    const qs = query ? buildSearchParams(query).toString() : '';
    return `${this.baseUrl}${path}${qs ? `?${qs}` : ''}`;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    o: RequestOptions & { body?: string; ifMatch?: string | null; idempotencyKey?: string },
  ): Promise<ApiResponse<T>> {
    const url = this.url(path, o.query);
    const info: RequestInfo = { method, url };
    const headers = new Headers(o.headers as Record<string, string> | undefined);
    for (const h of [IF_MATCH, IDEMPOTENCY_KEY, CSRF_HEADER]) headers.delete(h); // 타입을 우회해 넣은 값도 버린다
    headers.set('Accept', 'application/json, application/problem+json');
    if (o.body !== undefined) headers.set('Content-Type', 'application/json');
    if (method !== 'GET') {
      const csrf = this.getCsrfToken();
      if (csrf) headers.set(CSRF_HEADER, csrf);
    }
    if (o.ifMatch) headers.set(IF_MATCH, o.ifMatch);
    if (o.idempotencyKey) headers.set(IDEMPOTENCY_KEY, o.idempotencyKey);

    let res: Response;
    try {
      res = await this.fetchImpl(url, { method, headers, body: o.body, credentials: 'same-origin', signal: o.signal });
    } catch (e) {
      // 호출부가 취소한 요청(TanStack Query 취소 포함)은 오류로 바꾸지 않고 그대로 던진다
      if (o.signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) throw e;
      throw new ApiError(networkProblem(e), info);
    }

    if (!res.ok) {
      const err = await errorFromResponse(res, info);
      if (err.problem.kind === 'unauthenticated') this.onUnauthenticated(err);
      throw err;
    }

    let data: unknown = null;
    const text = res.status === 204 ? '' : await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new ApiError(nonProblem(res.status, res.headers.get(TRACE_HEADER)), info);
      }
    }
    const etag = res.headers.get('ETag');
    const bodyVersion = (data as { version?: unknown } | null)?.version;
    return {
      data: data as T,
      status: res.status,
      version: versionFromEtag(etag) ?? (typeof bodyVersion === 'number' ? bodyVersion : null),
      etag,
      traceId: res.headers.get(TRACE_HEADER),
      location: res.headers.get('Location'),
      headers: res.headers,
    };
  }
}

export function createApiClient(options?: ApiClientOptions): ApiClient {
  return new ApiClient(options);
}
