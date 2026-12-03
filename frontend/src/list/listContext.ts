/**
 * 목록 ↔ 상세 맥락 (FE-03c, screen-spec §1 목록 ↔ 상세, crm-layout-principles §2-4·§6, QA D05·N01).
 *
 * 전달 방법:
 *   - 행을 열면 상세로 **기록 상태(history state)** `{ chzList: { path, search, index } }`를 넘긴다
 *     (`path` 목록 경로, `search` 그 목록의 URL 조건, `index` 그 조건에서의 전체 순번 0부터).
 *     기록 상태는 새로고침·뒤로가기·앞으로가기에서 유지되고, 주소를 복사해 연 상세(링크 공유·직접 입력)에는 없다
 *     → 목록 맥락 없는 상세에서는 이전·다음이 비활성이다(FE-03a2 RecordNav 기본 동작).
 *   - 상세의 URL은 `/opportunities/OP-0412` 그대로다(목록 조건을 상세 주소에 섞지 않는다).
 *   - 상세 → 목록 복귀 링크는 `<목록 경로>?<그 조건, 현재 레코드가 있는 페이지>#r=<id>`.
 *     목록은 `#r=`을 보면 스크롤 위치(같은 조건일 때)와 그 행의 초점을 복원하고 행을 잠깐 강조한다.
 *   - 스크롤 위치·마지막으로 연 행은 sessionStorage(탭 단위)에 목록 경로별로 하나 둔다.
 */
import type { ListDefinition } from './listDef';
import { parseListState, serializeListState } from './listState';

export interface ListContext {
  /** 목록 경로(예: `/opportunities`) */
  path: string;
  /** 목록 URL 조건(`?status=won&sort=-amount` 또는 '') */
  search: string;
  /** 그 조건에서의 전체 순번(0부터, 페이지를 넘어 이어진다) */
  index: number;
}

export interface ListContextState {
  chzList: ListContext;
}

export function listContextState(ctx: ListContext): ListContextState {
  return { chzList: ctx };
}

/** 기록 상태에서 목록 맥락 읽기. `path`를 주면 그 목록의 맥락일 때만 */
export function readListContext(state: unknown, path?: string): ListContext | null {
  const c = (state as Partial<ListContextState> | null | undefined)?.chzList;
  if (!c || typeof c.path !== 'string' || typeof c.search !== 'string' || typeof c.index !== 'number') return null;
  if (!Number.isInteger(c.index) || c.index < 0) return null;
  if (path !== undefined && c.path !== path) return null;
  return { path: c.path, search: c.search, index: c.index };
}

// ---------------------------------------------------------------- 복귀 위치(스크롤·마지막 행)

const RETURN_KEY = 'chz-crm-list-return:';

export interface ListPosition {
  search: string;
  scrollTop: number;
  id: string;
}

export function rememberListPosition(path: string, pos: ListPosition): void {
  try {
    sessionStorage.setItem(RETURN_KEY + path, JSON.stringify(pos));
  } catch {
    /* 저장소를 쓸 수 없으면 복원만 못 한다 */
  }
}

export function readListPosition(path: string): ListPosition | null {
  try {
    const raw = sessionStorage.getItem(RETURN_KEY + path);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<ListPosition>;
    if (typeof v.search !== 'string' || typeof v.scrollTop !== 'number' || typeof v.id !== 'string') return null;
    return { search: v.search, scrollTop: v.scrollTop, id: v.id };
  } catch {
    return null;
  }
}

/** `#r=<id>` 복귀 행 */
export function returnRowId(hash: string): string | null {
  const m = /^#r=(.+)$/.exec(hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
}

/** 검색 문자열에서 page만 뺀 것(같은 조건인지 비교 — 선택 맥락은 페이지를 넘어 유지) */
export function withoutPage(search: string): string {
  const sp = new URLSearchParams(search);
  sp.delete('page');
  return sp.toString();
}

/** 상세 → 목록 복귀 링크. def를 주면 현재 레코드가 있는 페이지로 page를 맞춘다 */
export function listReturnHref(ctx: ListContext | null, id: string, fallbackPath: string, def?: ListDefinition<unknown>, index?: number): string {
  if (!ctx) return fallbackPath;
  let search = ctx.search;
  if (def && index !== undefined) {
    const sp = new URLSearchParams(ctx.search);
    const state = parseListState(def.state, sp);
    const ps = def.state.pageSize ?? 50;
    const s = serializeListState(def.state, { ...state, page: Math.floor(index / ps) + 1 }, sp).toString();
    search = s ? `?${s}` : '';
  }
  return `${ctx.path}${search}#r=${encodeURIComponent(id)}`;
}
