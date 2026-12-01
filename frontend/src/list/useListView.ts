/**
 * 목록 화면 한 벌의 동작 묶음 (FE-03c): URL 조건 → 조회 → 그리드 상태 → 행 열기(목록 맥락 전달) → 복귀 시 스크롤·초점 복원.
 * 화면은 이 훅의 값으로 ListHead · FilterBar · DataGrid · Pager · LiveAnnouncer를 조립한다(dev/list 예시, frontend/docs/fe-03c-list-view.md).
 */
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router';
import type { ApiClient } from '../api/client';
import { formatCount, pageRange } from './ListParts';
import { listContextState, readListPosition, rememberListPosition, returnRowId, withoutPage } from './listContext';
import type { ListDefinition } from './listDef';
import { LIST_PAGE_SIZE, useListState } from './listState';
import { gridStatusOf, useListQuery } from './useListQuery';

export interface ListViewTexts {
  /** `고객사를 불러오는 중입니다.` */
  loadingText: string;
  emptyTitle: string;
  noResultsTitle: string;
}

const FLASH_MS = 2600;

export function useListView<T, F extends string>(def: ListDefinition<T, F>, api: ApiClient, texts: ListViewTexts) {
  const ls = useListState(def.state);
  const pageSize = def.state.pageSize ?? LIST_PAGE_SIZE;
  const params = useMemo(() => def.toParams(ls.state), [def, ls.state]);
  const query = useListQuery<T>(api, def.resource, params);
  const page = query.data?.data;
  const items = page?.items;
  const status = gridStatusOf({ status: query.status, isFetching: query.isFetching, itemCount: items?.length }, ls.filtered);
  // 오류·첫 로딩(행 없음)에서는 건수를 보이지 않는다 — 실패한 재조회 뒤에 남은 이전 응답의 건수를 보이면 틀린 정보가 된다
  const total = status === 'error' || status === 'loading' ? undefined : page?.total;

  // URL의 페이지가 마지막 페이지를 넘으면(조건이 바뀌어 건수가 줄었거나 손으로 고친 주소) 마지막 페이지로 바꾼다
  const { setPage } = ls;
  const lastPage = total !== undefined ? Math.max(1, Math.ceil(total / pageSize)) : undefined;
  const overflow = status === 'empty' || status === 'no-results' ? lastPage !== undefined && total! > 0 && ls.state.page > lastPage : false;
  useEffect(() => {
    if (overflow && lastPage) setPage(lastPage, { replace: true });
  }, [overflow, lastPage, setPage]);

  // ---------------------------------------------------------------- 목록 ↔ 상세
  const containerRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const backId = returnRowId(location.hash);
  const memo = readListPosition(def.path);
  /** 선택 표시: 복귀한 행, 아니면 같은 조건(페이지 무관)에서 마지막으로 연 행 */
  const selectedId = backId ?? (memo && withoutPage(memo.search) === withoutPage(ls.search) ? memo.id : null);

  // 조건(필터·정렬·페이지)이 바뀌면 표를 맨 위로 — 복귀(#r=)는 아래에서 위치를 복원한다
  const prevSearch = useRef(ls.search);
  useLayoutEffect(() => {
    if (prevSearch.current === ls.search) return;
    prevSearch.current = ls.search;
    if (!backId && containerRef.current) containerRef.current.scrollTop = 0;
  }, [ls.search, backId]);

  const restored = useRef<string | null>(null);
  const rowsShown = status === 'ready' || status === 'refetching';
  useLayoutEffect(() => {
    if (!backId || restored.current === location.key) return;
    if (!rowsShown && status !== 'empty' && status !== 'no-results' && status !== 'error') return;
    const box = containerRef.current;
    const tr = box ? [...box.querySelectorAll<HTMLTableRowElement>('tr[data-row-id]')].find((x) => x.dataset.rowId === backId) : undefined;
    if (!tr && status === 'refetching') return; // 새 결과를 기다린다
    restored.current = location.key;
    const pos = readListPosition(def.path);
    const same = !!pos && pos.search === ls.search && pos.id === backId;
    if (same && box) box.scrollTop = pos.scrollTop;
    if (!tr) return;
    tr.querySelector<HTMLElement>('[data-row-link]')?.focus({ preventScroll: same });
    tr.classList.add('c-flash');
    setTimeout(() => tr.classList.remove('c-flash'), FLASH_MS);
  });

  const onRowOpen = (row: T) => {
    rememberListPosition(def.path, { search: ls.search, scrollTop: containerRef.current?.scrollTop ?? 0, id: def.getId(row) });
  };
  const rowTarget = (row: T, index: number) => ({
    to: def.detailPath(def.getId(row)),
    state: listContextState({ path: def.path, search: ls.search, index: (ls.state.page - 1) * pageSize + index }),
  });

  // ---------------------------------------------------------------- 상태 전환 알림(보조 기술)
  let announce = '';
  if (status === 'loading' || status === 'refetching') announce = texts.loadingText;
  else if (status === 'empty') announce = texts.emptyTitle;
  else if (status === 'no-results') announce = texts.noResultsTitle;
  else if (status === 'ready' && total !== undefined) {
    const r = pageRange(total, ls.state.page, pageSize);
    announce = `${def.noun} ${formatCount(total)}건 중 ${formatCount(r.from)}–${formatCount(r.to)}`;
  }

  return {
    ...ls,
    pageSize,
    query,
    items: items ?? NO_ROWS,
    total,
    status,
    error: query.error,
    refresh: () => void query.refetch(),
    containerRef,
    selectedId,
    onRowOpen,
    rowTarget,
    announce,
  };
}

const NO_ROWS: never[] = [];
