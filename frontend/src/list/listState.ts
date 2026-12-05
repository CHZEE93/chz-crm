/**
 * 목록 조건 ↔ URL 검색 파라미터 (FE-03c). **URL이 단일 원천**이다(screen-spec §1 목록 ↔ 상세, design-system-mapping §3.2).
 *
 * - 화면은 조건을 React 상태에 따로 두지 않는다. `useListState`가 `useSearchParams`를 읽어 조건을 만들고,
 *   바꿀 때는 검색 파라미터를 고친다(새 기록 항목) → 새로고침·뒤로가기·링크 공유에서 그대로 복원된다.
 * - 기본값과 같은 값은 URL에 쓰지 않는다(목업 `listQuery`와 같다). 키 순서는 정의 순서로 고정 → 같은 조건 = 같은 문자열.
 * - 정렬은 API 형식 그대로 `sort=-expectedAmount`(내림차순은 `-`). 정렬 키는 열 id = API 정렬 필드 이름.
 * - 필터·검색·정렬이 바뀌면 페이지는 1로 돌아간다. 페이지당 건수는 50 고정(screen-spec §6) — URL에 없다.
 * - 정의에 없는 키(예: `view`)는 그대로 둔다. 잘못된 값(없는 프리셋, 허용하지 않는 정렬 키, 0·음수 페이지)은 기본값으로 읽는다.
 */
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import type { ListParams } from '../api/list';

export const LIST_PAGE_SIZE = 50;

export interface FilterDef {
  /** 허용 값. `''`(빈 문자열)을 넣으면 "선택 없음"을 뜻한다. `null` = 서버가 정하는 값(코드값 id 등) — 목록을 못 박지 않고 `OPEN_VALUE` 모양이면 받는다 */
  values: readonly string[] | null;
  default: string;
}

export interface ListStateDef<F extends string = string> {
  filters: Readonly<Record<F, FilterDef>>;
  sort: {
    /** `-lastActivityAt` 형식 */
    default: string;
    /** 정렬할 수 있는 필드(= 열 id) */
    keys: readonly string[];
  };
  pageSize?: number;
}

export interface ListState<F extends string = string> {
  filters: Readonly<Record<F, string>>;
  q: string;
  /** `-field` 또는 `field` */
  sort: string;
  /** 1부터 */
  page: number;
}

export interface SortValue {
  key: string;
  desc: boolean;
}

export function parseSort(sort: string): SortValue {
  return sort.startsWith('-') ? { key: sort.slice(1), desc: true } : { key: sort, desc: false };
}

export function formatSort(s: SortValue): string {
  return `${s.desc ? '-' : ''}${s.key}`;
}

/** `values: null` 필터가 받는 값 모양(uuid·코드 등 — 길이·문자만 제한) */
export const OPEN_VALUE = /^[A-Za-z0-9_-]{1,64}$/;
const isAllowed = (f: FilterDef, v: string) => (f.values ? f.values.includes(v) : OPEN_VALUE.test(v));

const RESERVED = ['q', 'sort', 'page'] as const;

function ownKeys(def: ListStateDef): string[] {
  return [...Object.keys(def.filters), ...RESERVED];
}

export function defaultListState<F extends string>(def: ListStateDef<F>): ListState<F> {
  const filters = {} as Record<F, string>;
  for (const k of Object.keys(def.filters) as F[]) filters[k] = def.filters[k].default;
  return { filters, q: '', sort: def.sort.default, page: 1 };
}

/** URL → 조건. 잘못된 값은 기본값으로 */
export function parseListState<F extends string>(def: ListStateDef<F>, sp: URLSearchParams): ListState<F> {
  const base = defaultListState(def);
  const filters = { ...base.filters } as Record<F, string>;
  for (const k of Object.keys(def.filters) as F[]) {
    const v = sp.get(k);
    if (v !== null && isAllowed(def.filters[k], v)) filters[k] = v;
  }
  const sortRaw = sp.get('sort');
  const sort = sortRaw && def.sort.keys.includes(parseSort(sortRaw).key) ? sortRaw : base.sort;
  const pageRaw = sp.get('page');
  const page = pageRaw && /^[1-9][0-9]{0,5}$/.test(pageRaw) ? Number(pageRaw) : 1;
  return { filters, q: (sp.get('q') ?? '').trim(), sort, page };
}

/**
 * 조건 → URL 검색 파라미터(기본값 생략, 키 순서 고정). `keep`에 있는 정의 밖 키(예: `view`)는 앞에 그대로 둔다.
 */
export function serializeListState<F extends string>(def: ListStateDef<F>, state: ListState<F>, keep?: URLSearchParams): URLSearchParams {
  const sp = new URLSearchParams();
  if (keep) {
    const own = ownKeys(def);
    for (const [k, v] of keep) if (!own.includes(k)) sp.append(k, v);
  }
  for (const k of Object.keys(def.filters) as F[]) {
    const v = state.filters[k];
    if (v !== def.filters[k].default) sp.set(k, v);
  }
  if (state.q.trim()) sp.set('q', state.q.trim());
  if (state.sort !== def.sort.default) sp.set('sort', state.sort);
  if (state.page > 1) sp.set('page', String(state.page));
  return sp;
}

/** 검색어나 필터가 기본값과 다르면 true — 비어 있을 때 `빈 화면`(최초) 대신 `검색 결과 없음`을 보인다 */
export function isFiltered<F extends string>(def: ListStateDef<F>, state: ListState<F>): boolean {
  if (state.q.trim()) return true;
  return (Object.keys(def.filters) as F[]).some((k) => state.filters[k] !== def.filters[k].default);
}

/** 조건 → API 목록 파라미터의 공통 부분(page·pageSize·sort·q). 필터·범위 매핑은 화면 정의가 더한다 */
export function baseListParams<F extends string>(def: ListStateDef<F>, state: ListState<F>): ListParams {
  return {
    page: state.page,
    pageSize: def.pageSize ?? LIST_PAGE_SIZE,
    sort: state.sort,
    ...(state.q.trim() ? { q: state.q.trim() } : {}),
  };
}

export interface ListStateApi<F extends string> {
  state: ListState<F>;
  /** 지금 조건의 검색 문자열(`?`로 시작, 없으면 '') — 상세로 넘기는 목록 맥락 */
  search: string;
  filtered: boolean;
  setFilter: (key: F, value: string) => void;
  setQ: (q: string) => void;
  setSort: (sort: string) => void;
  setPage: (page: number, options?: { replace?: boolean }) => void;
  /** 필터·검색어를 기본값으로(정렬은 유지) */
  reset: () => void;
  /** 여러 값을 한 번에(예: 상태를 바꾸며 기본 정렬도 바꿈). page를 주지 않으면 1 */
  update: (patch: { filters?: Partial<Record<F, string>>; q?: string; sort?: string; page?: number }) => void;
}

/**
 * 목록 조건 훅. 모든 변경은 검색 파라미터 갱신(새 기록 항목)이라 뒤로가기가 이전 조건으로 돌아간다.
 * 변경하면 해시(`#r=` 복귀 행)는 지워진다.
 */
export function useListState<F extends string>(def: ListStateDef<F>): ListStateApi<F> {
  const [sp, setSp] = useSearchParams();
  const state = useMemo(() => parseListState(def, sp), [def, sp]);
  const search = useMemo(() => {
    const s = serializeListState(def, state, sp).toString();
    return s ? `?${s}` : '';
  }, [def, state, sp]);

  const commit = useCallback(
    (next: ListState<F>, replace = false) => {
      setSp((prev) => serializeListState(def, next, prev), { replace, preventScrollReset: true });
    },
    [def, setSp],
  );

  return {
    state,
    search,
    filtered: isFiltered(def, state),
    setFilter: (key, value) => commit({ ...state, filters: { ...state.filters, [key]: value }, page: 1 }),
    setQ: (q) => {
      if (q.trim() === state.q) return;
      commit({ ...state, q: q.trim(), page: 1 });
    },
    setSort: (sort) => commit({ ...state, sort, page: 1 }),
    setPage: (page, options) => commit({ ...state, page: Math.max(1, Math.floor(page)) }, options?.replace),
    reset: () => commit({ ...defaultListState(def), sort: state.sort }),
    update: (patch) =>
      commit({
        filters: { ...state.filters, ...patch.filters } as Record<F, string>,
        q: patch.q ?? state.q,
        sort: patch.sort ?? state.sort,
        page: patch.page ?? 1,
      }),
  };
}
