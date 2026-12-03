/**
 * 오류 응답 해석 (api-conventions §6 RFC 9457 Problem Details).
 *
 * 모든 실패는 `ApiError` 하나로 던진다. 화면은 `err.problem.kind`로 분기하고(구분된 합 타입),
 * 어떤 종류든 `traceId`(요청 참조)를 잃지 않는다 — 본문 `traceId` → 응답 헤더 `X-Trace-Id` 순.
 *
 * | kind                  | 언제                                                         |
 * |-----------------------|--------------------------------------------------------------|
 * | unauthenticated       | 401 (세션 없음·만료) — 세션 만료 신호도 같이 낸다(session.ts)   |
 * | forbidden             | 403 (권한 없음, CSRF_FAILED)                                  |
 * | notFound              | 404 (없음·범위 밖·다른 기업 — 구분하지 않는다)                   |
 * | conflict              | 409 업무 규칙 (`code`, `nextAction`, `related[]`)              |
 * | versionConflict       | 412 (`currentVersion`, null 가능)                             |
 * | validation            | 422 (`errors[]` 필드 경로·코드, IDEMPOTENCY_KEY_REUSED)         |
 * | preconditionRequired  | 428 (`If-Match` 없음 — 클라이언트 버그)                          |
 * | rateLimited           | 429                                                          |
 * | badRequest            | 400 (형식·필터·정렬·페이지 크기·멱등 키)                          |
 * | client                | 그 밖의 4xx problem+json (405·406·413·415 …)                  |
 * | server                | 5xx problem+json (500 INTERNAL_ERROR, 503 SERVICE_UNAVAILABLE) |
 * | network               | 응답을 받지 못함(fetch 실패). 상태 코드 없음                     |
 * | nonProblem            | 응답은 왔지만 problem+json이 아님(프록시 HTML 502 등) 또는 성공 응답 본문 해석 실패 |
 */
import type { FieldError, Problem, RelatedRef } from './generated';

export type { FieldError, Problem, RelatedRef };

export const PROBLEM_JSON = 'application/problem+json';
export const TRACE_HEADER = 'X-Trace-Id';

interface Base {
  /** HTTP 상태. network는 null */
  status: number | null;
  /** 최상위 오류 코드(problem.code). problem+json이 아니면 null */
  code: string | null;
  /** 요청 참조(32자리 16진). 서버가 준 값이 없으면 null */
  traceId: string | null;
  /** 서버가 준 한국어 안내(detail). 없으면 null */
  detail: string | null;
  nextAction: string | null;
  errors: FieldError[];
  related: RelatedRef[];
  /** 원본 problem 본문(있을 때) */
  body: Problem | null;
}

export type ApiProblem =
  | (Base & { kind: 'unauthenticated'; status: 401 })
  | (Base & { kind: 'forbidden'; status: 403 })
  | (Base & { kind: 'notFound'; status: 404 })
  | (Base & { kind: 'conflict'; status: 409; code: string })
  | (Base & { kind: 'versionConflict'; status: 412; currentVersion: number | null })
  | (Base & { kind: 'validation'; status: 422; code: string })
  | (Base & { kind: 'preconditionRequired'; status: 428 })
  | (Base & { kind: 'rateLimited'; status: 429; /** `Retry-After` 헤더(초). 없거나 해석할 수 없으면 null — 로그인 잠금·IP 제한의 남은 시간(FE-04) */ retryAfterSeconds: number | null })
  | (Base & { kind: 'badRequest'; status: 400 })
  | (Base & { kind: 'client'; status: number })
  | (Base & { kind: 'server'; status: number })
  | (Base & { kind: 'network'; status: null; cause: unknown })
  | (Base & { kind: 'nonProblem'; status: number });

export type ApiProblemKind = ApiProblem['kind'];

/** 요청 정보(로그·화면용). 본문은 넣지 않는다 */
export interface RequestInfo {
  method: string;
  url: string;
}

export class ApiError extends Error {
  readonly problem: ApiProblem;
  readonly request: RequestInfo;

  constructor(problem: ApiProblem, request: RequestInfo) {
    super(`${request.method} ${request.url} → ${problem.status ?? 'network'} ${problem.code ?? problem.kind}`);
    this.name = 'ApiError';
    this.problem = problem;
    this.request = request;
  }

  get kind(): ApiProblemKind {
    return this.problem.kind;
  }
  get status(): number | null {
    return this.problem.status;
  }
  get code(): string | null {
    return this.problem.code;
  }
  get traceId(): string | null {
    return this.problem.traceId;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

/** kind로 좁힌 ApiError인지 */
export function isApiErrorOf<K extends ApiProblemKind>(
  e: unknown,
  kind: K,
): e is ApiError & { problem: Extract<ApiProblem, { kind: K }> } {
  return e instanceof ApiError && e.problem.kind === kind;
}

// ------------------------------------------------------------------ 해석

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);

function fieldErrors(v: unknown): FieldError[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObj).map((e) => ({
    field: str(e.field) ?? '',
    // 서버가 새 코드를 먼저 내도 깨지지 않게 런타임 문자열로 둔다(생성 타입은 리터럴 유니온)
    code: (str(e.code) ?? 'INVALID_VALUE') as FieldError['code'],
    message: str(e.message) ?? '',
  }));
}

function relatedRefs(v: unknown): RelatedRef[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter(isObj)
    .filter((r) => typeof r.type === 'string' && typeof r.id === 'string')
    .map((r) => ({ type: r.type as string, id: r.id as string, label: str(r.label) ?? '' }));
}

/** 본문이 problem+json 형태인지(필수 멤버 status·code) */
export function looksLikeProblem(v: unknown): v is Problem {
  return isObj(v) && typeof v.status === 'number' && typeof v.code === 'string';
}

export function isProblemContentType(contentType: string | null): boolean {
  return !!contentType && contentType.split(';')[0]!.trim().toLowerCase() === PROBLEM_JSON;
}

/**
 * problem+json 본문 → ApiProblem. 상태 코드는 HTTP 응답 상태를 믿는다(본문 status가 달라도).
 * 서버는 해당 없는 필드도 항상 보내지만(api §6), 빠져 있어도 깨지지 않게 기본값을 채운다.
 */
export function problemFromBody(status: number, body: Problem, headerTraceId: string | null, retryAfter: string | null = null): ApiProblem {
  const raw = body as unknown as Record<string, unknown>;
  const base: Base = {
    status,
    code: str(raw.code),
    traceId: str(raw.traceId) ?? headerTraceId,
    detail: str(raw.detail),
    nextAction: str(raw.nextAction),
    errors: fieldErrors(raw.errors),
    related: relatedRefs(raw.related),
    body,
  };
  const code = base.code ?? '';
  switch (status) {
    case 400:
      return { ...base, kind: 'badRequest', status };
    case 401:
      return { ...base, kind: 'unauthenticated', status };
    case 403:
      return { ...base, kind: 'forbidden', status };
    case 404:
      return { ...base, kind: 'notFound', status };
    case 409:
      return { ...base, kind: 'conflict', status, code };
    case 412: {
      const cv = raw.currentVersion;
      return { ...base, kind: 'versionConflict', status, currentVersion: typeof cv === 'number' ? cv : null };
    }
    case 422:
      return { ...base, kind: 'validation', status, code };
    case 428:
      return { ...base, kind: 'preconditionRequired', status };
    case 429:
      return { ...base, kind: 'rateLimited', status, retryAfterSeconds: parseRetryAfter(retryAfter) };
  }
  if (status >= 500) return { ...base, kind: 'server', status };
  return { ...base, kind: 'client', status };
}

/** `Retry-After`는 초 단위 정수만 쓴다(서버: str(int)). HTTP 날짜 형식은 해석하지 않는다 → null */
export function parseRetryAfter(v: string | null): number | null {
  if (v === null || !/^[0-9]{1,6}$/.test(v.trim())) return null;
  return Number(v.trim());
}

const EMPTY: Omit<Base, 'status'> = {
  code: null,
  traceId: null,
  detail: null,
  nextAction: null,
  errors: [],
  related: [],
  body: null,
};

export function networkProblem(cause: unknown): ApiProblem {
  return { ...EMPTY, kind: 'network', status: null, cause };
}

export function nonProblem(status: number, headerTraceId: string | null): ApiProblem {
  return { ...EMPTY, kind: 'nonProblem', status, traceId: headerTraceId };
}

/**
 * 실패 응답 → ApiError. problem+json이 아니거나 본문 해석에 실패하면 nonProblem(요청 참조는 헤더에서).
 */
export async function errorFromResponse(res: Response, request: RequestInfo): Promise<ApiError> {
  const headerTrace = res.headers.get(TRACE_HEADER);
  if (isProblemContentType(res.headers.get('Content-Type'))) {
    try {
      const body: unknown = await res.json();
      if (looksLikeProblem(body)) return new ApiError(problemFromBody(res.status, body, headerTrace, res.headers.get('Retry-After')), request);
    } catch {
      // 아래 nonProblem
    }
  }
  return new ApiError(nonProblem(res.status, headerTrace), request);
}

/** 재시도해도 되는 실패인지(조회에만 쓴다): 네트워크, 502·503·504, 응답이 problem+json이 아닌 5xx */
export function isTransient(p: ApiProblem): boolean {
  if (p.kind === 'network') return true;
  if (p.status === 502 || p.status === 503 || p.status === 504) return true;
  return p.kind === 'nonProblem' && p.status >= 500;
}
