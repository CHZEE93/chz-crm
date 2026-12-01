/**
 * 목록 파라미터 생성 (api-conventions §4, 백엔드 `shared/listing.py` ListSpec).
 *
 * - 페이지: `page`(1부터)·`pageSize`(1~200). 200 초과는 서버가 잘라내지 않고 400 `PAGE_SIZE_EXCEEDED`이므로
 *   여기서도 보내기 전에 `RangeError`로 막는다(조용히 줄이지 않음). 피드형은 `limit`·`cursor`.
 * - 정렬: `sort=-expectedAmount,name`. 동률 기준 `id`는 서버가 마지막에 붙인다(여기서는 붙이지 않는다).
 * - 필터: 단순 일치 `status=OPEN`(배열 = 같은 키 반복 = IN), 연산자 `field[op]=value`
 *   (`eq ne gt gte lt lte in contains isNull`). `in`은 쉼표로 묶는다. 값은 문자열 그대로(Decimal 포함).
 * - 검색어 `q`, 범위 `scope=mine|all`(`team`은 P1).
 *
 * 필터 타입: OpenAPI 필터 파라미터는 백엔드 ListSpec 선언에서 자동 생성된다(api §1 v1.0.6 — 수동 보강 없음).
 * 그래서 생성된 목록 조회의 `query` 타입(예: `ListAccountsData['query']`)을 `ListParams<Q>`의 Q로 넘기면
 * 화이트리스트 밖 필드·연산자가 컴파일 오류가 된다. 아직 생성 타입이 없는 목록은 Q를 생략(느슨한 타입)한다.
 */

export const MAX_PAGE_SIZE = 200;
export const FILTER_OPS = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'isNull'] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

type Scalar = string | number | boolean;
export type QueryValue = Scalar | readonly Scalar[] | null | undefined;
/** 일반 쿼리 입력: 배열은 같은 키 반복, null·undefined는 생략 */
export type QueryInput = URLSearchParams | Readonly<Record<string, QueryValue>>;

/** 목록 예약 파라미터(필터가 아닌 것) */
type Reserved = 'page' | 'pageSize' | 'limit' | 'cursor' | 'sort' | 'q' | 'scope';
type LooseFilters = Record<string, QueryValue>;
/** 생성된 query 타입 Q에서 필터 키만(`status`, `createdAt[gte]` …) */
export type FiltersOf<Q> = [Q] extends [undefined] ? LooseFilters : Omit<NonNullable<Q>, Reserved>;

export type Scope = 'mine' | 'all';
export type SortKey<F extends string = string> = F | `-${F}`;

export interface ListParams<Q = undefined> {
  page?: number;
  pageSize?: number;
  /** 피드형(cursor) 목록 */
  limit?: number;
  cursor?: string | null;
  /** `['-expectedAmount', 'name']` 또는 `'-expectedAmount,name'` */
  sort?: readonly SortKey[] | string;
  q?: string;
  scope?: Scope;
  filters?: Partial<FiltersOf<Q>>;
}

/** `field[op]` 키 */
export function filterKey<F extends string, O extends FilterOp>(field: F, op: O): `${F}[${O}]` {
  return `${field}[${op}]`;
}

function str(v: Scalar): string {
  if (typeof v === 'number' && !Number.isFinite(v)) throw new RangeError(`유한한 숫자가 아닙니다: ${v}`);
  return String(v);
}

function appendValue(sp: URLSearchParams, key: string, v: QueryValue): void {
  if (v === null || v === undefined) return;
  if (Array.isArray(v)) {
    const vals = (v as readonly Scalar[]).map(str);
    if (vals.length === 0) return;
    if (key.endsWith('[in]')) sp.append(key, vals.join(','));
    else for (const x of vals) sp.append(key, x);
    return;
  }
  sp.append(key, str(v as Scalar));
}

export function buildSearchParams(input: QueryInput): URLSearchParams {
  if (input instanceof URLSearchParams) return new URLSearchParams(input);
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(input)) appendValue(sp, k, v);
  return sp;
}

function positiveInt(name: string, v: number | undefined, max?: number): void {
  if (v === undefined) return;
  if (!Number.isInteger(v) || v < 1) throw new RangeError(`${name}는 1 이상의 정수여야 합니다: ${v}`);
  if (max !== undefined && v > max) throw new RangeError(`${name}는 최대 ${max}입니다(받은 값 ${v}). 서버는 잘라내지 않고 400 PAGE_SIZE_EXCEEDED로 거부합니다.`);
}

const SORT_RE = /^-?[A-Za-z][A-Za-z0-9]*$/;
const FILTER_KEY_RE = /^[A-Za-z][A-Za-z0-9]*(\[([A-Za-z]+)\])?$/;

/**
 * 목록 파라미터 → URLSearchParams. 키 순서는 고정(page, pageSize, limit, cursor, sort, q, scope, 필터 키 정렬순)이라
 * 같은 조건이면 같은 문자열 → 같은 캐시 키가 된다.
 */
export function buildListParams<Q = undefined>(p: ListParams<Q>): URLSearchParams {
  positiveInt('page', p.page);
  positiveInt('pageSize', p.pageSize, MAX_PAGE_SIZE);
  positiveInt('limit', p.limit, MAX_PAGE_SIZE);
  if (p.page !== undefined && p.limit !== undefined) throw new TypeError('page와 limit(cursor)은 함께 쓸 수 없습니다.');
  const sp = new URLSearchParams();
  if (p.page !== undefined) sp.set('page', String(p.page));
  if (p.pageSize !== undefined) sp.set('pageSize', String(p.pageSize));
  if (p.limit !== undefined) sp.set('limit', String(p.limit));
  if (p.cursor) sp.set('cursor', p.cursor);
  const sort = typeof p.sort === 'string' ? p.sort.split(',').filter(Boolean) : (p.sort ?? []);
  if (sort.length) {
    for (const s of sort) if (!SORT_RE.test(s)) throw new TypeError(`정렬 키 형식이 아닙니다: ${s}`);
    sp.set('sort', sort.join(','));
  }
  if (p.q !== undefined && p.q.trim() !== '') sp.set('q', p.q.trim());
  if (p.scope) sp.set('scope', p.scope);
  const filters = (p.filters ?? {}) as Record<string, QueryValue>;
  for (const key of Object.keys(filters).sort()) {
    const m = FILTER_KEY_RE.exec(key);
    if (!m) throw new TypeError(`필터 키 형식이 아닙니다: ${key}`);
    if (m[2] !== undefined && !(FILTER_OPS as readonly string[]).includes(m[2])) throw new TypeError(`알 수 없는 연산자: ${key}`);
    appendValue(sp, key, filters[key]);
  }
  return sp;
}

/** 목록 파라미터의 정규화된 형태(캐시 키용): 생략값을 빼고 키를 정렬한 [키, 값][] */
export function normalizeListParams<Q = undefined>(p: ListParams<Q>): ReadonlyArray<readonly [string, string]> {
  return [...buildListParams(p).entries()];
}
