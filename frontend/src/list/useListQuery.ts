/**
 * 목록 조회 + 그리드 상태 (FE-03c).
 *
 * - 조회는 FE-03b의 `listQuery`(캐시 키 = 정규화된 목록 파라미터)를 쓰고, **재조회 중에는 이전 결과를 유지**한다
 *   (`keepPreviousData`). 필터·정렬·페이지를 바꾸면 새 결과가 올 때까지 이전 행이 보이고 영역이 `aria-busy`가 된다.
 * - 응답 형태는 api-conventions §4: `{ items, page, pageSize, total }`(백엔드 `shared/listing.py` Page). 항목에 `version`.
 */
import { keepPreviousData, useQuery, type UseQueryResult } from '@tanstack/react-query';
import type { ApiClient, ApiResponse } from '../api/client';
import type { ListParams } from '../api/list';
import { listQuery } from '../api/query';

/** api-conventions §4 offset 목록 응답 */
export interface ListPage<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

/**
 * 그리드 영역 상태. `data-state` 값(screen-spec §1 상태 식별)과의 관계:
 *   loading(첫 조회·오류 뒤 다시 시도 — 행 없음) → `loading`
 *   refetching(이전 결과를 보이며 재조회) → `loading` + 이전 행 유지
 *   ready → 속성 없음, empty → `empty`, no-results → `no-results`, error → `error`
 */
export type GridStatus = 'loading' | 'refetching' | 'ready' | 'empty' | 'no-results' | 'error';

export function gridStatusOf(
  q: Pick<UseQueryResult<unknown>, 'status' | 'isFetching'> & { itemCount: number | undefined },
  filtered: boolean,
): GridStatus {
  if (q.status === 'error') return q.isFetching ? 'loading' : 'error';
  if (q.itemCount === undefined) return 'loading';
  if (q.isFetching) return 'refetching';
  if (q.itemCount === 0) return filtered ? 'no-results' : 'empty';
  return 'ready';
}

export function useListQuery<T>(api: ApiClient, resource: string, params: ListParams<undefined>) {
  return useQuery<ApiResponse<ListPage<T>>>({
    ...listQuery<ListPage<T>>(api, resource, params),
    placeholderData: keepPreviousData,
  });
}
