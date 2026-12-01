/**
 * 상세 화면 쪽 목록 맥락 (FE-03c): 브레드크럼 목록 링크(복귀) + `‹ n / m ›` 이전·다음.
 *
 * - 기록 상태의 `chzList`(listContext.ts)가 있으면 그 조건으로 목록 API를 다시 불러(같은 캐시 키 — 목록에서 본 페이지는
 *   캐시에서 바로 나온다) 현재 순번의 앞뒤 레코드를 찾는다. 앞뒤가 다른 페이지에 있으면 그 페이지도 불러온다(페이지 경계).
 * - 현재 순번의 레코드가 이 레코드가 아니면(그 사이 목록이 바뀜) 불러온 페이지에서 id로 다시 찾고,
 *   그래도 없으면 `목록(진행중)에 없는 영업기회입니다` 안내만 둔다(목업 opportunity-detail.html과 같은 문구).
 * - 목록 맥락이 없으면(직접 연 주소) 이전·다음은 비활성 버튼(위치 숫자 없음), 목록 링크는 기본 목록 경로.
 */
import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useLocation } from 'react-router';
import type { ApiClient, ApiResponse } from '../api/client';
import { listQuery } from '../api/query';
import type { RecordNavState } from '../shell/Crumbs';
import { listContextState, listReturnHref, readListContext } from './listContext';
import type { ListDefinition } from './listDef';
import { LIST_PAGE_SIZE, parseListState } from './listState';
import type { ListPage } from './useListQuery';

export interface RecordNavResult {
  /** 브레드크럼 목록 링크(목록 조건 + `#r=<id>`, 맥락이 없으면 기본 목록 경로) */
  listTo: string;
  /** 이전·다음(목록 맥락이 있고 찾았을 때). 없으면 RecordNav가 비활성 버튼을 그린다 */
  nav?: RecordNavState;
  /** 목록 맥락은 있으나 그 목록에 이 레코드가 없을 때의 안내 */
  notice?: string;
  hasContext: boolean;
}

export function useRecordNav<T, F extends string>(def: ListDefinition<T, F>, api: ApiClient, id: string): RecordNavResult {
  const location = useLocation();
  const ctx = readListContext(location.state, def.path);
  const ps = def.state.pageSize ?? LIST_PAGE_SIZE;
  const state = useMemo(() => (ctx ? parseListState(def.state, new URLSearchParams(ctx.search)) : null), [ctx?.search, def]); // eslint-disable-line react-hooks/exhaustive-deps

  const pageOf = (i: number) => Math.floor(i / ps) + 1;
  const pages = ctx ? [...new Set([ctx.index - 1, ctx.index, ctx.index + 1].filter((i) => i >= 0).map(pageOf))] : [];
  const results = useQueries({
    queries: pages.map((p) => listQuery<ListPage<T>>(api, def.resource, def.toParams({ ...state!, page: p }))),
  });

  if (!ctx || !state) return { listTo: def.path, hasContext: false };
  if (results.some((r) => !r.data)) {
    // 불러오는 중(또는 실패): 버튼은 비활성, 복귀 링크는 넘겨받은 순번 기준
    return { listTo: listReturnHref(ctx, id, def.path, def as ListDefinition<unknown>, ctx.index), hasContext: true };
  }
  const byPage = new Map<number, ApiResponse<ListPage<T>>>();
  pages.forEach((p, i) => byPage.set(p, results[i]!.data!));
  const at = (i: number): T | undefined => (i < 0 ? undefined : byPage.get(pageOf(i))?.data.items[i % ps]);
  const total = byPage.get(pageOf(ctx.index))?.data.total ?? 0;

  let index = ctx.index;
  const cur = at(index);
  if (!cur || def.getId(cur) !== id) {
    // 순번이 어긋났으면 불러온 페이지에서 id로 찾는다
    index = -1;
    for (const [p, res] of byPage) {
      const k = res.data.items.findIndex((row) => def.getId(row) === id);
      if (k >= 0) index = (p - 1) * ps + k;
    }
  }
  if (index < 0) {
    const name = def.describe ? `목록(${def.describe(state)})` : '목록';
    return { listTo: listReturnHref(ctx, id, def.path), notice: `${name}에 없는 ${def.noun}입니다`, hasContext: true };
  }
  const target = (i: number) => {
    const row = at(i);
    if (!row) return undefined;
    return { to: def.detailPath(def.getId(row)), label: def.getLabel(row), state: listContextState({ ...ctx, index: i }) };
  };
  return {
    listTo: listReturnHref(ctx, id, def.path, def as ListDefinition<unknown>, index),
    nav: { index, total, prev: target(index - 1), next: index + 1 < total ? target(index + 1) : undefined },
    hasContext: true,
  };
}
